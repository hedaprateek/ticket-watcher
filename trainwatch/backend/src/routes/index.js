const express = require('express');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const { body, query, param, validationResult } = require('express-validator');
const db = require('../database');
const { signToken, authenticate } = require('../middleware/auth');
const { searchTrains, scrapeAvailability, searchStations, sourceHealth } = require('../scrapers/trainScraper');
const { runPollCycle } = require('../workers/pollWorker');
const logger = require('../utils/logger');

const router = express.Router();

const validate = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    const msgs = errors.array().map(e => e.msg);
    return res.status(400).json({ success: false, message: msgs[0], errors: msgs });
  }
  next();
};

// ── Health ────────────────────────────────────────────────────────────────────
router.get('/health', (req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString(), version: '1.0.0' });
});

// ── AUTH ──────────────────────────────────────────────────────────────────────
router.post('/auth/register',
  [body('email').isEmail().withMessage('Valid email required'), body('password').isLength({ min: 4 }).withMessage('Password must be at least 4 characters'), body('name').trim().notEmpty().withMessage('Name is required')],
  validate,
  async (req, res) => {
    try {
      const { email, name, password } = req.body;
      const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
      if (existing) return res.status(409).json({ success: false, message: 'Email already registered' });

      const hash = await bcrypt.hash(password, 10);
      const id = uuidv4();
      db.prepare('INSERT INTO users (id, email, name, password) VALUES (?, ?, ?, ?)').run(id, email, name, hash);

      const user = { id, email, name };
      res.status(201).json({ success: true, data: { user, token: signToken(user) } });
    } catch (err) {
      logger.error(`Register error: ${err.message}`);
      res.status(500).json({ success: false, message: 'Registration failed' });
    }
  }
);

router.post('/auth/login',
  [body('email').isEmail().withMessage('Valid email required'), body('password').notEmpty().withMessage('Password required')],
  validate,
  async (req, res) => {
    try {
      const { email, password } = req.body;
      const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
      if (!user) return res.status(401).json({ success: false, message: 'Invalid credentials' });

      const ok = await bcrypt.compare(password, user.password);
      if (!ok) return res.status(401).json({ success: false, message: 'Invalid credentials' });

      const safe = { id: user.id, email: user.email, name: user.name };
      res.json({ success: true, data: { user: safe, token: signToken(safe) } });
    } catch (err) {
      res.status(500).json({ success: false, message: 'Login failed' });
    }
  }
);

router.get('/auth/me', authenticate, (req, res) => {
  const user = db.prepare('SELECT id, email, name, created_at FROM users WHERE id = ?').get(req.user.id);
  res.json({ success: true, data: user });
});

// ── STATIONS ──────────────────────────────────────────────────────────────────
router.get('/stations/search', async (req, res) => {
  const { q } = req.query;
  if (!q || q.length < 1) return res.json({ success: true, data: [] });
  try {
    const stations = await searchStations(q);
    res.json({ success: true, data: stations });
  } catch (err) {
    logger.warn(`Station search error: ${err.message}`);
    res.status(503).json({ success: false, message: err.message, data: [] });
  }
});

// ── TRAINS SEARCH ─────────────────────────────────────────────────────────────
router.get('/trains/search',
  [query('from').notEmpty(), query('to').notEmpty(), query('date').isDate()],
  validate,
  async (req, res) => {
    try {
      const { from, to, date } = req.query;
      const cacheKey = `trains:${from}:${to}:${date}`;

      // Check cache (valid for 10 minutes)
      const cached = db.prepare(`
        SELECT data FROM train_cache WHERE cache_key = ? AND expires_at > datetime('now')
      `).get(cacheKey);

      if (cached) {
        return res.json({ success: true, data: JSON.parse(cached.data), cached: true });
      }

      const trains = await searchTrains(from, to, date);

      // Cache results
      db.prepare(`
        INSERT OR REPLACE INTO train_cache (cache_key, data, expires_at)
        VALUES (?, ?, datetime('now', '+10 minutes'))
      `).run(cacheKey, JSON.stringify(trains));

      res.json({ success: true, data: trains, cached: false });
    } catch (err) {
      // No trains on this route is a valid empty result, not a server fault.
      if (err.code === 'NO_ROUTE') {
        return res.json({ success: true, data: [], cached: false, message: err.message });
      }
      logger.error(`Train search error: ${err.message}`);
      res.status(503).json({ success: false, message: 'All train data sources are unavailable', error: err.message });
    }
  }
);

// ── AVAILABILITY CHECK ────────────────────────────────────────────────────────
router.get('/trains/availability',
  [query('train').notEmpty(), query('from').notEmpty(), query('to').notEmpty(),
   query('date').isDate(), query('class').notEmpty()],
  validate,
  async (req, res) => {
    try {
      const { train, from, to, date, class: cls } = req.query;
      const availability = await scrapeAvailability(train, from, to, date, cls, 'user');

      // A source we could not reach is a 503, not a 200 with empty seats — the
      // client must be able to tell "unknown" apart from "no seats left".
      if (availability.available === false) {
        return res.status(503).json({
          success: false,
          degraded: true,
          reasonCode: availability.reason_code,
          message: availability.reason,
          data: availability,
        });
      }
      res.json({ success: true, data: availability });
    } catch (err) {
      res.status(500).json({ success: false, message: err.message });
    }
  }
);

// ── SOURCE HEALTH ─────────────────────────────────────────────────────────────
// Shows which upstreams are live, which circuit breakers are open, and how much
// of the monthly API quota is left. Check this first when data looks wrong.
router.get('/health/sources', (req, res) => {
  res.json({ success: true, data: sourceHealth() });
});

// ── ALERTS CRUD ───────────────────────────────────────────────────────────────
router.get('/alerts', authenticate, (req, res) => {
  const alerts = db.prepare(`
    SELECT a.*,
      (SELECT json_object(
        'available_seats', s.available_seats,
        'waitlist', s.waitlist,
        'status_text', s.status_text,
        'price', s.price,
        'scraped_at', s.scraped_at
      )
      FROM snapshots s WHERE s.alert_id = a.id ORDER BY s.scraped_at DESC LIMIT 1)
      AS last_snapshot
    FROM alerts a
    WHERE a.user_id = ?
    ORDER BY a.created_at DESC
  `).all(req.user.id);

  const parsed = alerts.map(a => ({
    ...a,
    notify_channels: JSON.parse(a.notify_channels || '["email"]'),
    last_snapshot: a.last_snapshot ? JSON.parse(a.last_snapshot) : null,
  }));

  res.json({ success: true, data: parsed });
});

router.post('/alerts', authenticate,
  [body('from_station').notEmpty(), body('from_code').notEmpty(),
   body('to_station').notEmpty(), body('to_code').notEmpty(),
   body('travel_date').isDate(), body('train_number').notEmpty(),
   body('class_code').notEmpty(), body('threshold_seats').isInt({ min: 0 }),
   body('poll_interval_min').isInt({ min: 1, max: 60 })],
  validate,
  (req, res) => {
    try {
      const { user } = req;
      const count = db.prepare('SELECT COUNT(*) as c FROM alerts WHERE user_id = ? AND status = ?').get(user.id, 'active');
      if (count.c >= 20) {
        return res.status(429).json({ success: false, message: 'Maximum 20 active alerts allowed' });
      }

      const id = uuidv4();
      db.prepare(`
        INSERT INTO alerts (
          id, user_id, from_station, from_code, to_station, to_code,
          travel_date, train_number, train_name, class_code,
          threshold_seats, threshold_type, notify_channels,
          poll_interval_min, cooldown_minutes, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id, user.id,
        req.body.from_station, req.body.from_code,
        req.body.to_station, req.body.to_code,
        req.body.travel_date, req.body.train_number,
        req.body.train_name || null, req.body.class_code,
        req.body.threshold_seats, req.body.threshold_type || 'lte',
        JSON.stringify(req.body.notify_channels || ['email']),
        req.body.poll_interval_min || 5,
        req.body.cooldown_minutes || 30,
        req.body.expires_at || null
      );

      const alert = db.prepare('SELECT * FROM alerts WHERE id = ?').get(id);
      logger.info(`[Alert] Created: ${id} for user ${user.id}`);
      res.status(201).json({ success: true, data: alert });

      // Trigger immediate check
      setTimeout(() => runPollCycle().catch(() => {}), 1000);
    } catch (err) {
      logger.error(`Create alert error: ${err.message}`);
      res.status(500).json({ success: false, message: 'Failed to create alert' });
    }
  }
);

router.get('/alerts/:id', authenticate, (req, res) => {
  const alert = db.prepare('SELECT * FROM alerts WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!alert) return res.status(404).json({ success: false, message: 'Alert not found' });
  res.json({ success: true, data: { ...alert, notify_channels: JSON.parse(alert.notify_channels) } });
});

router.patch('/alerts/:id', authenticate, (req, res) => {
  const alert = db.prepare('SELECT * FROM alerts WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!alert) return res.status(404).json({ success: false, message: 'Alert not found' });

  const { status, poll_interval_min, threshold_seats, threshold_type, cooldown_minutes } = req.body;
  const updates = [];
  const params = [];

  if (status !== undefined)           { updates.push('status = ?');             params.push(status); }
  if (poll_interval_min !== undefined){ updates.push('poll_interval_min = ?');  params.push(poll_interval_min); }
  if (threshold_seats !== undefined)  { updates.push('threshold_seats = ?');    params.push(threshold_seats); }
  if (threshold_type !== undefined)   { updates.push('threshold_type = ?');     params.push(threshold_type); }
  if (cooldown_minutes !== undefined) { updates.push('cooldown_minutes = ?');   params.push(cooldown_minutes); }

  if (!updates.length) return res.json({ success: true, data: alert });

  params.push(req.params.id);
  db.prepare(`UPDATE alerts SET ${updates.join(', ')} WHERE id = ?`).run(...params);

  const updated = db.prepare('SELECT * FROM alerts WHERE id = ?').get(req.params.id);
  res.json({ success: true, data: { ...updated, notify_channels: JSON.parse(updated.notify_channels) } });
});

router.delete('/alerts/:id', authenticate, (req, res) => {
  const alert = db.prepare('SELECT id FROM alerts WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!alert) return res.status(404).json({ success: false, message: 'Alert not found' });
  db.prepare('DELETE FROM alerts WHERE id = ?').run(req.params.id);
  res.json({ success: true, message: 'Alert deleted' });
});

// ── SNAPSHOTS (history) ───────────────────────────────────────────────────────
router.get('/alerts/:id/history', authenticate, (req, res) => {
  const alert = db.prepare('SELECT id FROM alerts WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!alert) return res.status(404).json({ success: false, message: 'Alert not found' });

  const snapshots = db.prepare(`
    SELECT * FROM snapshots WHERE alert_id = ?
    ORDER BY scraped_at DESC LIMIT 100
  `).all(req.params.id);

  res.json({ success: true, data: snapshots });
});

// ── NOTIFICATIONS ─────────────────────────────────────────────────────────────
router.get('/notifications', authenticate, (req, res) => {
  const logs = db.prepare(`
    SELECT nl.*, a.train_name, a.from_station, a.to_station
    FROM notification_logs nl
    JOIN alerts a ON a.id = nl.alert_id
    WHERE nl.user_id = ?
    ORDER BY nl.sent_at DESC
    LIMIT 50
  `).all(req.user.id);
  res.json({ success: true, data: logs });
});

// ── MANUAL POLL ───────────────────────────────────────────────────────────────
router.post('/alerts/:id/check-now', authenticate, async (req, res) => {
  const alert = db.prepare('SELECT * FROM alerts WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!alert) return res.status(404).json({ success: false, message: 'Alert not found' });

  try {
    const { processAlert } = require('../workers/pollWorker');
    await processAlert(alert);
    const snap = db.prepare('SELECT * FROM snapshots WHERE alert_id = ? ORDER BY scraped_at DESC LIMIT 1').get(alert.id);
    res.json({ success: true, data: snap });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
