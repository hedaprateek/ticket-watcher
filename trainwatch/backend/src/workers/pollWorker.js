const cron = require('node-cron');
const { v4: uuidv4 } = require('uuid');
const db = require('../database');
const { scrapeAvailability } = require('../scrapers/trainScraper');
const { isConfigured: isAvailabilityConfigured } = require('../scrapers/providers/rapidapi');
const { sendAlertEmail } = require('../services/emailService');
const logger = require('../utils/logger');

// ── Evaluate if a rule is triggered ──────────────────────────────────────────
function isTriggered(snapshot, alert) {
  const seats = snapshot.seats_available;
  const threshold = alert.threshold_seats;
  const type = alert.threshold_type;

  // A snapshot we could not resolve tells us nothing. Never fire a rule off it:
  // "unknown" and "zero seats" are opposite conclusions, and firing here would
  // send a "fully booked!" email every poll cycle while the source is down.
  if (snapshot.available === false) return false;
  if (seats === null || seats === undefined) return false;

  switch (type) {
    case 'lte':       return seats <= threshold;
    case 'lt':        return seats < threshold;
    case 'gte':       return seats >= threshold;
    case 'gt':        return seats > threshold;
    case 'eq':        return seats === threshold;
    case 'any':       return seats > 0;
    case 'full':      return seats === 0;
    case 'waitlist':  return snapshot.waitlist > 0;
    default:          return seats <= threshold;
  }
}

// ── Check cooldown ────────────────────────────────────────────────────────────
function inCooldown(alert) {
  if (!alert.last_notified) return false;
  const last = new Date(alert.last_notified).getTime();
  const cooldownMs = (alert.cooldown_minutes || 30) * 60 * 1000;
  return Date.now() - last < cooldownMs;
}

// ── Process a single alert ────────────────────────────────────────────────────
async function processAlert(alert) {
  logger.info(`[Poll] Alert ${alert.id} — Train ${alert.train_number} ${alert.class_code}`);

  try {
    // Scrape current availability. caller='poll' makes the quota budget reserve
    // headroom for interactive searches rather than letting polling drain it.
    const snapshot = await scrapeAvailability(
      alert.train_number,
      alert.from_code,
      alert.to_code,
      alert.travel_date,
      alert.class_code,
      'poll'
    );

    // Availability could not be resolved — record that we tried, tell the UI
    // why, and stop. Writing a null-seat snapshot would pollute the history
    // chart with phantom "0 seats" points.
    if (snapshot.available === false) {
      db.prepare(`UPDATE alerts SET last_checked = datetime('now') WHERE id = ?`).run(alert.id);
      logger.warn(`[Poll] Alert ${alert.id} degraded: ${snapshot.reason_code} — ${snapshot.reason}`);
      global.wsBroadcast?.({
        type: 'SOURCE_DEGRADED',
        alertId: alert.id,
        reasonCode: snapshot.reason_code,
        reason: snapshot.reason,
        statusText: snapshot.status_text,
        checkedAt: new Date().toISOString(),
      });
      return;
    }

    // Save snapshot
    const snapId = uuidv4();
    db.prepare(`
      INSERT INTO snapshots (id, alert_id, train_number, train_name, class_code,
        available_seats, total_seats, waitlist, status_text, price)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      snapId, alert.id, alert.train_number, alert.train_name,
      alert.class_code, snapshot.seats_available, snapshot.total_seats ?? null,
      snapshot.waitlist ?? 0, snapshot.status_text, snapshot.price ?? null
    );

    // Update last_checked
    db.prepare(`UPDATE alerts SET last_checked = datetime('now') WHERE id = ?`).run(alert.id);

    // Check if rule is triggered
    if (isTriggered(snapshot, alert) && !inCooldown(alert)) {
      logger.info(`[Poll] TRIGGERED: Alert ${alert.id} — ${snapshot.status_text}`);

      // Get user for notification
      const user = db.prepare('SELECT * FROM users WHERE id = ?').get(alert.user_id);
      if (!user) return;

      const channels = JSON.parse(alert.notify_channels || '["email"]');

      if (channels.includes('email')) {
        // A broken SMTP config must not abort the trigger: the WebSocket push
        // and the cooldown update below are what stop this alert from firing
        // again every minute. Record the failure and carry on.
        let status = 'sent', failure = null;
        try {
          await sendAlertEmail({ to: user.email, userName: user.name, alert, snapshot });
        } catch (mailErr) {
          status = 'failed';
          failure = mailErr.message;
          logger.error(`[Poll] Email failed for alert ${alert.id}: ${mailErr.message}`);
        }

        db.prepare(`
          INSERT INTO notification_logs (id, alert_id, user_id, channel, subject, body, status)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(
          uuidv4(), alert.id, user.id, 'email',
          `Availability Alert: ${alert.train_number}`,
          failure ? `${snapshot.status_text} (delivery failed: ${failure})` : snapshot.status_text,
          status
        );
      }

      // Update trigger stats
      db.prepare(`
        UPDATE alerts 
        SET last_notified = datetime('now'), trigger_count = trigger_count + 1
        WHERE id = ?
      `).run(alert.id);

      // Broadcast to WebSocket clients
      global.wsBroadcast?.({
        type: 'ALERT_TRIGGERED',
        alertId: alert.id,
        snapshot,
        triggeredAt: new Date().toISOString(),
      });
    }

    // Broadcast snapshot update
    global.wsBroadcast?.({
      type: 'SNAPSHOT_UPDATE',
      alertId: alert.id,
      snapshot: { ...snapshot, scraped_at: new Date().toISOString() },
    });

  } catch (err) {
    logger.error(`[Poll] Alert ${alert.id} failed: ${err.message}`);
  }
}

// ── Main poll loop ────────────────────────────────────────────────────────────
let warnedUnconfigured = false;

async function runPollCycle() {
  // Availability has exactly one source. With no key there is nothing to poll,
  // so skip the whole cycle instead of walking every alert to fail identically.
  if (!isAvailabilityConfigured()) {
    if (!warnedUnconfigured) {
      logger.warn('[Poll] RAPIDAPI_KEY not set — availability polling disabled. ' +
                  'Alerts stay saved and resume automatically once a key is configured.');
      warnedUnconfigured = true;
    }
    return;
  }
  warnedUnconfigured = false;

  const now = new Date().toISOString();

  const alerts = db.prepare(`
    SELECT * FROM alerts
    WHERE status = 'active'
      AND (expires_at IS NULL OR expires_at > ?)
      AND (
        last_checked IS NULL
        OR datetime(last_checked, '+' || poll_interval_min || ' minutes') <= datetime('now')
      )
  `).all(now);

  if (alerts.length === 0) {
    logger.debug('[Poll] No alerts due');
    return;
  }

  logger.info(`[Poll] Processing ${alerts.length} alert(s)`);

  // Process alerts with a small delay between each to avoid rate limiting
  for (const alert of alerts) {
    await processAlert(alert);
    await new Promise(r => setTimeout(r, parseInt(process.env.SCRAPER_DELAY_MS) || 2000));
  }
}

// ── Schedule: check every minute, process alerts per their own interval ───────
function startWorker() {
  logger.info('[Worker] Poll worker started — checking every minute');

  // Run immediately on start
  runPollCycle().catch(e => logger.error(`[Poll] Cycle error: ${e.message}`));

  // Then run every minute
  cron.schedule('* * * * *', () => {
    runPollCycle().catch(e => logger.error(`[Poll] Cycle error: ${e.message}`));
  });
}

module.exports = { startWorker, runPollCycle, processAlert };
