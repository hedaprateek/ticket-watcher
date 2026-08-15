#!/usr/bin/env node
/**
 * Regenerates src/data/stations.json from the DataMeet railways dataset.
 *
 *   npm run build:stations
 *
 * Source: https://github.com/datameet/railways (community-maintained, open
 * data, no API key). ~8,990 stations with code, name, state and zone.
 *
 * We bundle the result rather than fetching at runtime: the station list
 * changes a few times a year, so a network call per autocomplete keystroke
 * would add latency and a failure mode for no benefit. Re-run this script
 * occasionally to refresh.
 *
 * Behind a TLS-inspecting proxy, set TRAINWATCH_CA_FILE or NODE_EXTRA_CA_CERTS
 * first — see .env.example.
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { client } = require('../src/scrapers/httpClient');

const SRC = 'https://raw.githubusercontent.com/datameet/railways/master/stations.json';
const OUT = path.join(__dirname, '..', 'src', 'data', 'stations.json');

(async () => {
  console.log(`Fetching ${SRC} ...`);
  const { data } = await client.get(SRC, { timeout: 60000, maxContentLength: 50e6 });

  const features = Array.isArray(data) ? data : data.features;
  if (!Array.isArray(features)) throw new Error('Unexpected dataset shape — expected a feature array');

  const seen = new Map();
  let skipped = 0;

  for (const f of features) {
    const p = f?.properties || {};
    const code = String(p.code || '').trim().toUpperCase();
    const name = String(p.name || '').trim();
    if (!code || !name) { skipped++; continue; }
    // Duplicate codes exist in the raw data; first occurrence wins.
    if (seen.has(code)) continue;
    seen.set(code, {
      code,
      name,
      state: String(p.state || '').trim() || null,
      zone: String(p.zone || '').trim() || null,
    });
  }

  const stations = [...seen.values()].sort((a, b) => a.code.localeCompare(b.code));

  fs.writeFileSync(OUT, JSON.stringify(stations));
  const kb = (fs.statSync(OUT).size / 1024).toFixed(0);
  console.log(`Wrote ${stations.length} stations → ${path.relative(process.cwd(), OUT)} (${kb} KB)`);
  if (skipped) console.log(`Skipped ${skipped} entries with no code/name.`);
})().catch(e => {
  console.error(`build:stations failed — ${e.message}`);
  process.exit(1);
});
