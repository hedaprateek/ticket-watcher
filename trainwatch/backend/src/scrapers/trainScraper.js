/**
 * TrainWatch scraper orchestrator.
 *
 * Source strategy, after an Aug 2026 live audit of every candidate:
 *
 *   Station search  → bundled offline list. No network, cannot fail.
 *   Train search    → Erail (free, keyless, verified working) with RapidAPI
 *                     preferred when a key exists, since it also returns
 *                     class lists that Erail's feed does not expose.
 *   Availability    → RapidAPI only. There is NO free seat-availability
 *                     source: erail's getSeatAvailability.aspx 404s, every
 *                     ConfirmTkt API path 404s, RailYatri/NTES serve only
 *                     HTML, and api.trainman.in no longer resolves.
 *
 * ConfirmTkt was removed outright rather than left as a fallback. Every one of
 * its endpoints returns 404, so keeping it in the chain spent three doomed
 * requests plus exponential backoff on every single call before reaching the
 * source that actually works.
 *
 * Availability returns a tagged result — { available: false, reason_code } —
 * instead of a null seat count, so callers can distinguish "we could not find
 * out" from "there are no seats". Those mean opposite things to an alert.
 */

const { STATIONS } = require('../data/stations');
const erail = require('./providers/erail');
const rapid = require('./providers/rapidapi');
const { withBreaker, cacheGet, cacheSet, breakerStates, quotaState } = require('./resilience');
const logger = require('../utils/logger');

const SEARCH_TTL = Number(process.env.SEARCH_CACHE_TTL_MS) || 10 * 60 * 1000;
const AVAIL_TTL  = Number(process.env.AVAIL_CACHE_TTL_MS)  || 60 * 1000;

// ── Stations (offline, ~9k entries) ──────────────────────────────────────────
/**
 * Ranking carries real weight here. Against 8,989 stations a naive filter
 * buries the station the user meant: "PUN" matches dozens of obscure codes,
 * and Pune Junction is not obviously one of them. So matches are scored by
 * how the query matched, then major stations are lifted within each tier.
 */
function searchStations(query, limit = 10) {
  if (!query || !query.trim()) return [];
  const q = query.toUpperCase().trim();

  const scored = [];
  for (const s of STATIONS) {
    const score = rank(s, q);
    if (score !== null) scored.push({ s, score });
  }

  scored.sort((a, b) =>
    a.score - b.score ||
    // Major stations win ties — NDLS should outrank a namesake halt.
    (b.s.major === true) - (a.s.major === true) ||
    a.s.name.length - b.s.name.length ||
    a.s.code.localeCompare(b.s.code)
  );

  return scored.slice(0, limit).map(({ s }) => ({
    code: s.code,
    name: s.name,
    city: s.city,
    state: s.state,
  }));
}

/** Lower is better; null means no match. */
function rank(s, q) {
  const name = s.name.toUpperCase();
  const city = (s.city || '').toUpperCase();

  if (s.code === q) return 0;                       // exact code
  if (name === q) return 1;                         // exact name
  if (s.code.startsWith(q)) return 2;               // code prefix
  if (name.startsWith(q)) return 3;                 // name prefix
  if (city.startsWith(q)) return 4;                 // city prefix ("Mumbai")
  if (wordStart(name, q)) return 5;                 // matches a word in the name
  if (name.includes(q)) return 6;
  if (city.includes(q)) return 7;
  return null;
}

/** True when q starts any whitespace-delimited word of text. */
function wordStart(text, q) {
  let i = text.indexOf(q);
  while (i > 0) {
    if (text[i - 1] === ' ') return true;
    i = text.indexOf(q, i + 1);
  }
  return false;
}

// ── Train search ──────────────────────────────────────────────────────────────
async function searchTrains(fromCode, toCode, date, caller = 'user') {
  const key = `trains:${fromCode}:${toCode}:${date}`;
  const cached = cacheGet(key);
  if (cached) return cached;

  const errors = [];

  // Prefer RapidAPI only when configured — it adds class lists Erail lacks.
  if (rapid.isConfigured()) {
    try {
      const trains = await withBreaker('rapidapi', () => rapid.searchTrains(fromCode, toCode, date, caller));
      cacheSet(key, trains, SEARCH_TTL);
      return trains;
    } catch (e) {
      if (e.code !== 'QUOTA_EXCEEDED') logger.warn(`[Search] RapidAPI: ${e.message}`);
      errors.push(`RapidAPI: ${e.message}`);
    }
  }

  try {
    const trains = await withBreaker('erail', () => erail.searchTrains(fromCode, toCode));
    cacheSet(key, trains, SEARCH_TTL);
    return trains;
  } catch (e) {
    // "No such route" is a definitive answer from a healthy source, so surface
    // it as-is rather than burying it in an "all sources failed" message.
    if (e.code === 'NO_ROUTE') throw e;
    logger.warn(`[Search] Erail: ${e.message}`);
    errors.push(`Erail: ${e.message}`);
  }

  const err = new Error(`No source could return trains for ${fromCode}→${toCode}. ${errors.join(' | ')}`);
  err.code = 'ALL_SOURCES_FAILED';
  throw err;
}

// ── Availability ──────────────────────────────────────────────────────────────
/**
 * Resolves to either
 *   { available: true,  seats_available, waitlist, status_text, price, ... }
 *   { available: false, reason_code, reason, class_code }
 * and only throws on programmer error — an unreachable upstream is a normal,
 * reportable outcome, not an exception.
 *
 * @param {'poll'|'user'} caller
 */
async function scrapeAvailability(trainNumber, fromCode, toCode, date, classCode, caller = 'user') {
  const key = `avail:${trainNumber}:${fromCode}:${toCode}:${date}:${classCode}`;
  const cached = cacheGet(key);
  if (cached) return cached;

  try {
    const result = await withBreaker('rapidapi', () =>
      rapid.checkAvailability(trainNumber, fromCode, toCode, date, classCode, caller));
    cacheSet(key, result, AVAIL_TTL);
    return result;
  } catch (e) {
    const reasonCode = e.code || 'UPSTREAM_ERROR';
    const result = {
      available: false,
      reason_code: reasonCode,
      reason: e.message,
      class_code: classCode,
      // Explicitly null, never 0 — "unknown" must not read as "fully booked".
      seats_available: null,
      waitlist: null,
      status_text: reasonLabel(reasonCode),
      price: null,
      source: null,
    };
    // Don't cache a misconfiguration; do briefly cache upstream failures so a
    // burst of alerts doesn't hammer a source that just told us it's unhappy.
    if (reasonCode !== 'NOT_CONFIGURED') cacheSet(key, result, AVAIL_TTL);
    return result;
  }
}

function reasonLabel(code) {
  switch (code) {
    case 'NOT_CONFIGURED':  return 'Availability unavailable — no API key configured';
    case 'QUOTA_EXCEEDED':  return 'Availability paused — monthly API quota reached';
    case 'BREAKER_OPEN':    return 'Availability unavailable — source temporarily disabled';
    case 'NO_DATA':         return 'No availability data for this train/class/date';
    default:                return 'Availability check failed';
  }
}

// ── Health ────────────────────────────────────────────────────────────────────
function sourceHealth() {
  return {
    stations:     { source: 'bundled', count: STATIONS.length, status: 'ok' },
    trainSearch:  { primary: rapid.isConfigured() ? 'rapidapi' : 'erail', fallback: 'erail' },
    availability: rapid.isConfigured()
      ? { status: 'ok', source: 'rapidapi' }
      : { status: 'unconfigured', source: null,
          detail: 'Set RAPIDAPI_KEY to enable seat availability. No free source exists.' },
    breakers: breakerStates(),
    quota: rapid.isConfigured() ? quotaState() : null,
  };
}

module.exports = {
  searchStations,
  searchTrains,
  scrapeAvailability,
  trainInfo: erail.trainInfo,
  sourceHealth,
};
