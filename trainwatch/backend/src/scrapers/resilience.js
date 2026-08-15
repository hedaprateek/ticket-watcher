/**
 * Circuit breaker + TTL cache + monthly quota budget.
 *
 * Why a breaker: when an upstream dies (ConfirmTkt's API returned 404 on every
 * path as of Aug 2026), every poll cycle kept paying full timeout + retry cost
 * for a call that could not succeed. After N consecutive failures we stop
 * calling it for a cooldown window and fail fast, then probe once to see if it
 * recovered.
 *
 * Why a quota budget: the RapidAPI free tier is 500 requests/month. A single
 * alert polled every 5 minutes is ~8,600 calls/month. Without a hard ceiling
 * you exhaust the month's quota in about two days without noticing.
 */

const logger = require('../utils/logger');
const db = require('../database');

// ── Circuit breaker ───────────────────────────────────────────────────────────
const FAIL_THRESHOLD = Number(process.env.BREAKER_FAIL_THRESHOLD) || 3;
const COOLDOWN_MS    = Number(process.env.BREAKER_COOLDOWN_MS) || 10 * 60 * 1000;

const breakers = new Map(); // name -> { failures, openedAt, lastError, calls, successes }

function getBreaker(name) {
  if (!breakers.has(name)) {
    breakers.set(name, { failures: 0, openedAt: 0, lastError: null, calls: 0, successes: 0 });
  }
  return breakers.get(name);
}

function isOpen(name) {
  const b = getBreaker(name);
  if (!b.openedAt) return false;
  if (Date.now() - b.openedAt >= COOLDOWN_MS) {
    // Half-open: allow one probe through.
    b.openedAt = 0;
    b.failures = FAIL_THRESHOLD - 1;
    logger.info(`[Breaker] ${name} half-open — probing`);
    return false;
  }
  return true;
}

function recordSuccess(name) {
  const b = getBreaker(name);
  b.failures = 0;
  b.openedAt = 0;
  b.lastError = null;
  b.successes++;
}

function recordFailure(name, err) {
  const b = getBreaker(name);
  b.failures++;
  b.lastError = err;
  if (b.failures >= FAIL_THRESHOLD && !b.openedAt) {
    b.openedAt = Date.now();
    logger.warn(`[Breaker] ${name} OPEN for ${COOLDOWN_MS / 60000}m after ${b.failures} failures — last: ${err}`);
  }
}

/**
 * Errors that mean "this request had no answer", not "this source is broken".
 * Counting these would trip the breaker on a healthy upstream — e.g. three
 * searches for a route that doesn't exist would disable Erail for 10 minutes,
 * and a missing API key would disable RapidAPI on an install that simply
 * hasn't been configured yet.
 */
const NOT_A_SOURCE_FAULT = new Set(['NO_ROUTE', 'NO_DATA', 'NOT_CONFIGURED', 'QUOTA_EXCEEDED']);

/** Run fn under the named breaker. Throws BREAKER_OPEN without calling fn if tripped. */
async function withBreaker(name, fn) {
  if (isOpen(name)) {
    const b = getBreaker(name);
    const err = new Error(`${name} circuit open (last error: ${b.lastError})`);
    err.code = 'BREAKER_OPEN';
    throw err;
  }
  getBreaker(name).calls++;
  try {
    const out = await fn();
    recordSuccess(name);
    return out;
  } catch (e) {
    // An unanswerable request is not evidence the source is unhealthy, so it
    // must not count toward tripping the breaker.
    if (!NOT_A_SOURCE_FAULT.has(e.code)) recordFailure(name, e.message);
    throw e;
  }
}

function breakerStates() {
  const out = {};
  for (const [name, b] of breakers) {
    out[name] = {
      state: b.openedAt ? 'open' : 'closed',
      failures: b.failures,
      calls: b.calls,
      successes: b.successes,
      lastError: b.lastError,
      reopensIn: b.openedAt ? Math.max(0, COOLDOWN_MS - (Date.now() - b.openedAt)) : 0,
    };
  }
  return out;
}

// ── TTL cache ─────────────────────────────────────────────────────────────────
const cacheStore = new Map(); // key -> { value, expiresAt }

function cacheGet(key) {
  const hit = cacheStore.get(key);
  if (!hit) return undefined;
  if (Date.now() > hit.expiresAt) { cacheStore.delete(key); return undefined; }
  return hit.value;
}

function cacheSet(key, value, ttlMs) {
  cacheStore.set(key, { value, expiresAt: Date.now() + ttlMs });
  // Opportunistic sweep so the map can't grow unbounded in a long-lived process.
  if (cacheStore.size > 500) {
    const now = Date.now();
    for (const [k, v] of cacheStore) if (now > v.expiresAt) cacheStore.delete(k);
  }
}

// ── Monthly quota budget (persisted) ─────────────────────────────────────────
// Backed by the api_quota table so the count survives restarts. A purely
// in-memory counter resets to zero every boot, so on a 500/month tier a few
// restarts would let real usage drift far past what the guard believes.
//
// RapidAPI's own dashboard remains the authority — this is a local ceiling to
// stop runaway polling, not an exact mirror of their meter.
const QUOTA_LIMIT = Number(process.env.RAPIDAPI_MONTHLY_QUOTA) || 500;
// Reserve headroom so interactive user searches aren't starved by the poller.
const QUOTA_POLLER_SHARE = Number(process.env.RAPIDAPI_POLLER_SHARE) || 0.8;
const PROVIDER = 'rapidapi';

let quota = { month: currentMonth(), used: 0, loaded: false };

function currentMonth() {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function load() {
  if (quota.loaded || !db.ready()) return;
  try {
    const row = db.prepare('SELECT month, used FROM api_quota WHERE provider = ?').get(PROVIDER);
    if (row && row.month === currentMonth()) {
      quota = { month: row.month, used: Number(row.used) || 0, loaded: true };
      logger.info(`[Quota] Restored ${quota.used}/${QUOTA_LIMIT} used for ${quota.month}`);
    } else {
      quota = { month: currentMonth(), used: 0, loaded: true };
      save();
    }
  } catch (e) {
    // Never let quota bookkeeping take down a request path.
    logger.warn(`[Quota] Could not load persisted counter: ${e.message}`);
  }
}

function save() {
  if (!db.ready()) return;
  try {
    db.prepare(`
      INSERT OR REPLACE INTO api_quota (provider, month, used, updated_at)
      VALUES (?, ?, ?, datetime('now'))
    `).run(PROVIDER, quota.month, quota.used);
  } catch (e) {
    logger.warn(`[Quota] Could not persist counter: ${e.message}`);
  }
}

function sync() {
  load();
  if (quota.month !== currentMonth()) {
    quota = { month: currentMonth(), used: 0, loaded: true };
    logger.info(`[Quota] New month (${quota.month}) — counter reset`);
    save();
  }
}

/** @param {'poll'|'user'} caller */
function quotaAllows(caller) {
  sync();
  const ceiling = caller === 'poll' ? Math.floor(QUOTA_LIMIT * QUOTA_POLLER_SHARE) : QUOTA_LIMIT;
  return quota.used < ceiling;
}

function quotaConsume() {
  sync();
  quota.used++;
  save();
  if (quota.used === QUOTA_LIMIT) logger.warn('[Quota] RapidAPI monthly quota exhausted');
}

function quotaState() {
  sync();
  return {
    month: quota.month,
    used: quota.used,
    limit: QUOTA_LIMIT,
    remaining: Math.max(0, QUOTA_LIMIT - quota.used),
    pollerCeiling: Math.floor(QUOTA_LIMIT * QUOTA_POLLER_SHARE),
    persisted: db.ready(),
  };
}

module.exports = {
  withBreaker, breakerStates,
  cacheGet, cacheSet,
  quotaAllows, quotaConsume, quotaState,
};
