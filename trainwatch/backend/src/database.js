const path = require('path');
const fs   = require('fs');

const DB_PATH = process.env.DB_PATH || './data/trainwatch.db';
const DB_DIR  = path.dirname(DB_PATH);
if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });

// ── Shared state ──────────────────────────────────────────────────────────────
let _db     = null;   // the wrapped db object
let _initP  = null;   // the single init promise (so we only init once)

// ── Persist to disk after every write ────────────────────────────────────────
function persist() {
  try {
    const data = _db._raw.export();
    fs.writeFileSync(DB_PATH, Buffer.from(data));
  } catch (e) {
    console.error('[DB] persist error:', e.message);
  }
}

// ── Wrap a sql.js Database into a better-sqlite3-style API ───────────────────
function makeDB(sqliteDb) {
  const wrapped = {
    _raw: sqliteDb,

    exec(sql) {
      sqliteDb.run(sql);
      persist();
      return this;
    },

    run(sql, ...params) {
      sqliteDb.run(sql, params.flat());
      persist();
      return { changes: sqliteDb.getRowsModified() };
    },

    get(sql, ...params) {
      const stmt = sqliteDb.prepare(sql);
      stmt.bind(params.flat());
      const row = stmt.step() ? stmt.getAsObject() : undefined;
      stmt.free();
      return row;
    },

    all(sql, ...params) {
      const stmt = sqliteDb.prepare(sql);
      stmt.bind(params.flat());
      const rows = [];
      while (stmt.step()) rows.push(stmt.getAsObject());
      stmt.free();
      return rows;
    },

    prepare(sql) {
      const self = this;
      return {
        run(...args)  { return self.run(sql, ...args); },
        get(...args)  { return self.get(sql, ...args); },
        all(...args)  { return self.all(sql, ...args); },
      };
    },

    pragma() { return this; },
  };
  return wrapped;
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL, password TEXT NOT NULL,
    created_at TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS alerts (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL,
    from_station TEXT NOT NULL, from_code TEXT NOT NULL,
    to_station TEXT NOT NULL, to_code TEXT NOT NULL,
    travel_date TEXT NOT NULL, train_number TEXT, train_name TEXT,
    class_code TEXT NOT NULL, threshold_seats INTEGER DEFAULT 10,
    threshold_type TEXT DEFAULT 'lte',
    notify_channels TEXT DEFAULT '["email"]',
    poll_interval_min INTEGER DEFAULT 5, status TEXT DEFAULT 'active',
    cooldown_minutes INTEGER DEFAULT 30, last_checked TEXT,
    last_notified TEXT, trigger_count INTEGER DEFAULT 0,
    expires_at TEXT, created_at TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS snapshots (
    id TEXT PRIMARY KEY, alert_id TEXT NOT NULL,
    train_number TEXT NOT NULL, train_name TEXT, class_code TEXT NOT NULL,
    available_seats INTEGER, total_seats INTEGER, waitlist INTEGER,
    status_text TEXT, price REAL,
    scraped_at TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS notification_logs (
    id TEXT PRIMARY KEY, alert_id TEXT NOT NULL, user_id TEXT NOT NULL,
    channel TEXT NOT NULL, subject TEXT, body TEXT,
    status TEXT DEFAULT 'sent', sent_at TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS train_cache (
    cache_key TEXT PRIMARY KEY, data TEXT NOT NULL,
    expires_at TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now'))
  );
  -- Metered API usage, persisted so a restart cannot reset the month's count.
  -- An in-memory counter under-reports after every restart, which defeats the
  -- purpose of a quota guard on a 500-request monthly tier.
  CREATE TABLE IF NOT EXISTS api_quota (
    provider TEXT PRIMARY KEY, month TEXT NOT NULL,
    used INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_alerts_user     ON alerts(user_id);
  CREATE INDEX IF NOT EXISTS idx_alerts_status   ON alerts(status);
  CREATE INDEX IF NOT EXISTS idx_snapshots_alert ON snapshots(alert_id, scraped_at);
  CREATE INDEX IF NOT EXISTS idx_notif_alert     ON notification_logs(alert_id);
`;

// ── Single init function — safe to call multiple times ────────────────────────
function init() {
  if (_initP) return _initP;            // already started — return same promise
  _initP = (async () => {
    const initSqlJs = require('sql.js');
    const SQL = await initSqlJs();

    const raw = fs.existsSync(DB_PATH)
      ? new SQL.Database(fs.readFileSync(DB_PATH))
      : new SQL.Database();

    _db = makeDB(raw);
    _db.exec(SCHEMA);

    console.log('[DB] Ready —', DB_PATH);
    return _db;
  })();
  return _initP;
}

// ── Proxy: every method call awaits init first ────────────────────────────────
// This means routes/workers can do:
//   const db = require('./database');
//   db.prepare('...').get(...)    ← works only after init resolves
//
// BUT we also expose db.ready() so index.js can await startup cleanly.

const METHODS = ['exec','run','get','all','prepare','pragma'];

const proxy = {};

// Synchronous passthrough (works once _db is set)
for (const m of METHODS) {
  proxy[m] = (...args) => {
    if (!_db) throw new Error(`[DB] Not initialised yet — await db.init() in bootstrap first. (called: ${m})`);
    return _db[m](...args);
  };
}

proxy.init  = init;
proxy.ready = () => !!_db;

module.exports = proxy;
