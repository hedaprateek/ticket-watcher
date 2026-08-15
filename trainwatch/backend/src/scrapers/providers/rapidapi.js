/**
 * RapidAPI (irctc1) provider — the only working source for seat availability.
 *
 * Requires RAPIDAPI_KEY. The free tier is 500 requests/month, which is small
 * enough that every call goes through the quota budget in ../resilience.
 *
 * When no key is configured this module reports NOT_CONFIGURED rather than
 * throwing a generic error, so callers can degrade honestly instead of
 * presenting a failure as "no seats found".
 */

const { client, describeError } = require('../httpClient');
const { quotaAllows, quotaConsume } = require('../resilience');
const logger = require('../../utils/logger');

const HOST = 'irctc1.p.rapidapi.com';

function isConfigured() {
  return Boolean(process.env.RAPIDAPI_KEY);
}

function headers() {
  return { 'X-RapidAPI-Key': process.env.RAPIDAPI_KEY, 'X-RapidAPI-Host': HOST };
}

function reject(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

/** @param {'poll'|'user'} caller */
function preflight(caller) {
  if (!isConfigured()) {
    throw reject('NOT_CONFIGURED', 'RapidAPI key not configured — live seat availability is unavailable.');
  }
  if (!quotaAllows(caller)) {
    throw reject('QUOTA_EXCEEDED',
      caller === 'poll'
        ? 'Monthly RapidAPI quota reserve reached — background polling paused to preserve quota for interactive searches.'
        : 'Monthly RapidAPI quota exhausted.');
  }
}

// ── Availability ──────────────────────────────────────────────────────────────
async function checkAvailability(trainNumber, fromCode, toCode, date, classCode, caller = 'user') {
  preflight(caller);

  let data;
  try {
    quotaConsume();
    ({ data } = await client.get(`https://${HOST}/api/v1/checkSeatAvailability`, {
      params: {
        classType: classCode,
        fromStationCode: fromCode,
        toStationCode: toCode,
        quota: 'GN',
        trainNo: trainNumber,
        date,
      },
      headers: headers(),
    }));
  } catch (err) {
    throw reject('UPSTREAM_ERROR', describeError(err));
  }

  if (!data?.status || !Array.isArray(data.data) || !data.data.length) {
    throw reject('NO_DATA', 'RapidAPI returned no availability rows for this train/class/date.');
  }

  return parseAvailability(data.data[0], classCode);
}

function parseAvailability(row, classCode) {
  const status = String(row.current_status || row.availability || '').toUpperCase();
  const fare   = parseFloat(row.fare ?? row.total_fare) || null;

  let seats = null, waitlist = 0, statusText = status || 'Unknown';

  const availM = status.match(/AVAILABLE[-\s]*(\d+)/);
  const wlM    = status.match(/WL[#/\s]*(\d+)/);
  const racM   = status.match(/RAC[#\s]*(\d+)?/);

  if (availM)      { seats = parseInt(availM[1], 10); statusText = `${seats} Available`; }
  else if (wlM)    { waitlist = parseInt(wlM[1], 10); seats = 0; statusText = `WL${waitlist}`; }
  else if (racM)   { seats = parseInt(racM[1] || '0', 10); statusText = `RAC${racM[1] || ''}`; }
  else if (/REGRET|NOT.*AVAIL|FULL/.test(status)) { seats = 0; statusText = 'Fully Booked'; }

  return {
    available: true,
    seats_available: seats,
    waitlist,
    status_text: statusText,
    price: fare,
    class_code: classCode,
    source: 'rapidapi',
  };
}

// ── Train search (optional richer source when a key exists) ───────────────────
async function searchTrains(fromCode, toCode, date, caller = 'user') {
  preflight(caller);
  try {
    quotaConsume();
    const { data } = await client.get(`https://${HOST}/api/v3/trainBetweenStations`, {
      params: { fromStationCode: fromCode, toStationCode: toCode, dateOfJourney: date },
      headers: headers(),
    });
    if (!data?.status || !Array.isArray(data.data)) throw reject('NO_DATA', 'Bad response from RapidAPI');

    logger.info(`[RapidAPI] ${data.data.length} trains for ${fromCode}→${toCode}`);
    return data.data.map(t => ({
      number: t.train_no,
      name: t.train_name,
      departure: t.from_std,
      arrival: t.to_std,
      duration: t.duration,
      runningDays: Array.isArray(t.run_days)
        ? (t.run_days.length === 7 ? 'Daily' : t.run_days.join(', '))
        : String(t.run_days || 'Daily'),
      distance: t.distance,
      classes: t.class_type || [],
      fromCode,
      toCode,
      source: 'rapidapi',
    }));
  } catch (err) {
    if (err.code === 'NO_DATA') throw err;
    throw reject('UPSTREAM_ERROR', describeError(err));
  }
}

module.exports = { isConfigured, checkAvailability, searchTrains, parseAvailability };
