/**
 * Erail provider — free, keyless, no signup.
 *
 * erail.in renders its results client-side, but the page's own AJAX feed
 * (getTrains.aspx) still returns a tilde/caret-delimited payload we can parse.
 * Verified working Aug 2026: NDLS→BCT returns 32 trains.
 *
 * Scope: schedules and route search ONLY. Erail exposes no seat-availability
 * endpoint (getSeatAvailability.aspx returns 404), so availability is handled
 * by the RapidAPI provider instead.
 *
 * Feed shape — blocks split on '^', fields on '~'. The chunk before the first
 * '^' is route metadata, not a train. Verified field offsets:
 *   0 train number   1 train name
 *   2/3 origin name/code        4/5 destination name/code
 *   6/7 boarding name/code      8/9 alighting name/code
 *   10 departure     11 arrival     12 duration     13 running-days bitmask
 * Times use '.' as the separator (17.00), so we normalise to '17:00'.
 */

const { client, describeError } = require('../httpClient');
const logger = require('../../utils/logger');

const BASE = 'https://erail.in/rail/getTrains.aspx';

// NOTE: Erail's running-days bitmask ordering is not documented. This mapping
// is carried over from the original implementation and is NOT verified against
// a known-schedule train — a daily train (1111111) renders correctly either
// way, so the ambiguity only shows on part-week trains. Treat displayed
// running days as advisory until confirmed. See README "Known limitations".
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function formatDays(bits) {
  if (!bits || bits.length !== 7) return 'Daily';
  if (bits === '1111111') return 'Daily';
  const days = [];
  for (let i = 0; i < 7; i++) if (bits[i] === '1') days.push(DAYS[i]);
  return days.length ? days.join(', ') : 'Daily';
}

const time = v => (v || '').replace('.', ':');

function parseFeed(raw, fromCode, toCode) {
  const trains = [];
  const blocks = String(raw).split('^').slice(1);

  for (const block of blocks) {
    const f = block.split('~');
    if (f.length < 14 || !f[0]) continue;

    trains.push({
      number:      f[0],
      name:        f[1] || `Train ${f[0]}`,
      originName:  f[2] || '',
      originCode:  f[3] || '',
      destName:    f[4] || '',
      destCode:    f[5] || '',
      departure:   time(f[10]),
      arrival:     time(f[11]),
      duration:    time(f[12]),
      runningDays: formatDays(f[13]),
      fromCode:    f[7] || fromCode,
      toCode:      f[9] || toCode,
      source:      'erail',
    });
  }
  return trains;
}

async function searchTrains(fromCode, toCode) {
  try {
    const { data } = await client.get(BASE, {
      params: {
        Station_From: fromCode,
        Station_To:   toCode,
        DataSource:   0,
        Language:     0,
        Cache:        true,
      },
      headers: { Referer: 'https://erail.in/' },
    });

    const trains = parseFeed(data, fromCode, toCode);
    if (!trains.length) {
      // Erail answered correctly; this pairing just has no direct trains (or a
      // station code is wrong). Tagged so it isn't counted as a source fault.
      const e = new Error(`No direct trains found for ${fromCode}→${toCode}. Check both station codes.`);
      e.code = 'NO_ROUTE';
      throw e;
    }
    logger.info(`[Erail] ${trains.length} trains for ${fromCode}→${toCode}`);
    return trains;
  } catch (err) {
    if (err.code === 'NO_ROUTE') throw err;
    const e = new Error(err.response || err.code ? describeError(err) : err.message);
    e.code = 'UPSTREAM_ERROR';
    throw e;
  }
}

/** Schedule/metadata for a single train number. */
async function trainInfo(trainNumber) {
  try {
    const { data } = await client.get(BASE, {
      params: { TrainNo: trainNumber, DataSource: 0, Language: 0, Cache: true },
      headers: { Referer: 'https://erail.in/' },
    });
    const [train] = parseFeed(data, null, null);
    if (!train) {
      const e = new Error(`No schedule found for train ${trainNumber}`);
      e.code = 'NO_DATA';
      throw e;
    }
    return train;
  } catch (err) {
    if (err.code === 'NO_DATA') throw err;
    const e = new Error(err.response || err.code ? describeError(err) : err.message);
    e.code = 'UPSTREAM_ERROR';
    throw e;
  }
}

module.exports = { searchTrains, trainInfo, parseFeed, formatDays };
