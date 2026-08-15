/**
 * Station data — full Indian Railways station list, offline.
 *
 * Two layers:
 *
 *  1. stations.json — ~8,989 stations generated from the DataMeet railways
 *     dataset by `npm run build:stations`. Complete, but flat: it has no
 *     notion of which stations matter, and no city grouping.
 *
 *  2. MAJOR — a hand-curated list of ~146 busy stations, each tagged with its
 *     city. This does two jobs the raw dataset cannot:
 *       • Ranking. Typing "PUN" against 9,000 stations otherwise buries Pune
 *         Junction under obscure codes that happen to start with PUN.
 *       • City search. The raw data has state and address but no city field,
 *         so "Mumbai" would not find CSTM/BCT/LTT without this.
 *     Codes here were validated against Erail's route feed: a code returning
 *     zero trains for a busy pairing is not a real station code. That pass
 *     removed or corrected SWV, EDN, HDAP, DUND and VDLR (all zero trains),
 *     de-duplicated AF, and fixed Ghaziabad to GZB and Patiala to PTA.
 *     Re-validate the same way before adding entries here.
 *
 * Autocomplete stays fully offline: no API call, no quota, cannot fail.
 */

const fs = require('fs');
const path = require('path');

// ── Curated major stations (ranking boost + city aliases) ────────────────────
const MAJOR = [
  // Mumbai
  { code: 'CSTM', city: 'Mumbai' },      { code: 'BCT',  city: 'Mumbai' },
  { code: 'LTT',  city: 'Mumbai' },      { code: 'DDR',  city: 'Mumbai' },
  { code: 'PNVL', city: 'Navi Mumbai' }, { code: 'TNA',  city: 'Thane' },
  { code: 'KYN',  city: 'Kalyan' },      { code: 'BVI',  city: 'Mumbai' },
  { code: 'ADH',  city: 'Mumbai' },
  { code: 'BDTS', city: 'Mumbai' },
  // Delhi
  { code: 'NDLS', city: 'New Delhi' },   { code: 'DLI',  city: 'Delhi' },
  { code: 'NZM',  city: 'Delhi' },       { code: 'DEE',  city: 'Delhi' },
  { code: 'ANVT', city: 'Delhi' },       { code: 'DEC',  city: 'Delhi' },
  { code: 'SSB',  city: 'Delhi' },       { code: 'GZB',  city: 'Ghaziabad' },
  // Pune
  // HDP, not HDAP — the latter returns zero trains from Erail. Daund is DD,
  // listed under Maharashtra below; the old "DUND" entry was not a real code.
  { code: 'PUNE', city: 'Pune' },        { code: 'HDP',  city: 'Pune' },
  { code: 'KHED', city: 'Pune' },
  // Bangalore
  { code: 'SBC',  city: 'Bangalore' },   { code: 'YPR',  city: 'Bangalore' },
  { code: 'BNC',  city: 'Bangalore' },   { code: 'BWT',  city: 'Bangalore' },
  { code: 'KJM',  city: 'Bangalore' },   { code: 'BYPL', city: 'Bangalore' },
  // Chennai
  { code: 'MAS',  city: 'Chennai' },     { code: 'MS',   city: 'Chennai' },
  { code: 'MSB',  city: 'Chennai' },     { code: 'TBM',  city: 'Chennai' },
  { code: 'AVD',  city: 'Chennai' },
  // Hyderabad
  { code: 'SC',   city: 'Hyderabad' },   { code: 'HYB',  city: 'Hyderabad' },
  { code: 'KCG',  city: 'Hyderabad' },   { code: 'LPI',  city: 'Hyderabad' },
  { code: 'NED',  city: 'Nanded' },      { code: 'BIDR', city: 'Bidar' },
  // Kolkata
  { code: 'HWH',  city: 'Kolkata' },     { code: 'KOAA', city: 'Kolkata' },
  { code: 'SDAH', city: 'Kolkata' },     { code: 'SHM',  city: 'Kolkata' },
  { code: 'BWN',  city: 'Burdwan' },
  // Gujarat / West
  { code: 'ADI',  city: 'Ahmedabad' },   { code: 'ST',   city: 'Surat' },
  { code: 'BRC',  city: 'Vadodara' },    { code: 'RTM',  city: 'Ratlam' },
  { code: 'RJT',  city: 'Rajkot' },      { code: 'BVC',  city: 'Bhavnagar' },
  { code: 'INDB', city: 'Indore' },
  // Central India
  { code: 'NGP',  city: 'Nagpur' },      { code: 'BSL',  city: 'Bhusaval' },
  { code: 'ET',   city: 'Itarsi' },      { code: 'JBP',  city: 'Jabalpur' },
  { code: 'BPL',  city: 'Bhopal' },      { code: 'HBJ',  city: 'Bhopal' },
  { code: 'KOTA', city: 'Kota' },
  // Rajasthan
  { code: 'AII',  city: 'Ajmer' },       { code: 'JP',   city: 'Jaipur' },
  { code: 'JU',   city: 'Jodhpur' },     { code: 'UDZ',  city: 'Udaipur' },
  { code: 'BKN',  city: 'Bikaner' },     { code: 'AWR',  city: 'Alwar' },
  // UP / Bihar / Jharkhand
  { code: 'LKO',  city: 'Lucknow' },     { code: 'LJN',  city: 'Lucknow' },
  { code: 'CNB',  city: 'Kanpur' },
  // PRYJ and DDU postdate the DataMeet snapshot (Allahabad→Prayagraj,
  // Mughalsarai→Pt. Deen Dayal Upadhyaya), so they carry names explicitly.
  { code: 'PRYJ', city: 'Prayagraj', name: 'Prayagraj Junction' },
  { code: 'BSB',  city: 'Varanasi' },
  { code: 'DDU',  city: 'Chandauli', name: 'Pt. Deen Dayal Upadhyaya Jn' },
  { code: 'GKP',  city: 'Gorakhpur' },   { code: 'MFP',  city: 'Muzaffarpur' },
  { code: 'PNBE', city: 'Patna' },       { code: 'DNR',  city: 'Danapur' },
  { code: 'GAYA', city: 'Gaya' },        { code: 'DHN',  city: 'Dhanbad' },
  { code: 'AGC',  city: 'Agra' },        { code: 'AF',   city: 'Agra' },
  { code: 'MTJ',  city: 'Mathura' },     { code: 'MB',   city: 'Moradabad' },
  { code: 'BE',   city: 'Bareilly' },    { code: 'ALJN', city: 'Aligarh' },
  // Punjab / Haryana / Chandigarh
  { code: 'ASR',  city: 'Amritsar' },    { code: 'LDH',  city: 'Ludhiana' },
  { code: 'UMB',  city: 'Ambala' },      { code: 'CDG',  city: 'Chandigarh' },
  { code: 'FZR',  city: 'Firozpur' },    { code: 'JRC',  city: 'Jalandhar' },
  { code: 'PTA',  city: 'Patiala' },     { code: 'PTK',  city: 'Pathankot' },
  { code: 'ROK',  city: 'Rohtak' },      { code: 'HSR',  city: 'Hisar' },
  // J&K / HP
  { code: 'JAT',  city: 'Jammu' },       { code: 'SVDK', city: 'Katra' },
  { code: 'UHL',  city: 'Una' },
  // Odisha / Jharkhand
  { code: 'BBS',  city: 'Bhubaneswar' }, { code: 'CTC',  city: 'Cuttack' },
  { code: 'PURI', city: 'Puri' },        { code: 'RNC',  city: 'Ranchi' },
  { code: 'HTE',  city: 'Ranchi' },      { code: 'BKSC', city: 'Bokaro' },
  // Kerala
  { code: 'TVC',  city: 'Thiruvananthapuram' }, { code: 'ERS', city: 'Kochi' },
  { code: 'CLT',  city: 'Kozhikode' },   { code: 'SRR',  city: 'Shoranur' },
  { code: 'QLN',  city: 'Kollam' },      { code: 'ALLP', city: 'Alappuzha' },
  { code: 'TCR',  city: 'Thrissur' },    { code: 'PGT',  city: 'Palakkad' },
  // Tamil Nadu
  { code: 'MDU',  city: 'Madurai' },     { code: 'SA',   city: 'Salem' },
  { code: 'CBE',  city: 'Coimbatore' },  { code: 'TPJ',  city: 'Tiruchirappalli' },
  { code: 'NCJ',  city: 'Nagercoil' },   { code: 'ED',   city: 'Erode' },
  { code: 'TEN',  city: 'Tirunelveli' }, { code: 'VM',   city: 'Villupuram' },
  // Goa / Konkan
  { code: 'MAO',  city: 'Goa' },         { code: 'THVM', city: 'Goa' },
  { code: 'LD',   city: 'Londa' },
  // North East
  { code: 'GHY',  city: 'Guwahati' },    { code: 'KYQ',  city: 'Guwahati' },
  { code: 'AGTL', city: 'Agartala' },    { code: 'DBRG', city: 'Dibrugarh' },
  // Maharashtra / Karnataka / Andhra / Telangana
  { code: 'AWB',  city: 'Aurangabad' },  { code: 'KOP',  city: 'Kolhapur' },
  { code: 'MRJ',  city: 'Miraj' },       { code: 'SUR',  city: 'Solapur' },
  { code: 'DD',   city: 'Daund' },       { code: 'WL',   city: 'Warangal' },
  { code: 'GTL',  city: 'Guntakal' },    { code: 'GNT',  city: 'Guntur' },
  { code: 'BZA',  city: 'Vijayawada' },  { code: 'VSKP', city: 'Visakhapatnam' },
  { code: 'RJY',  city: 'Rajahmundry' }, { code: 'GDR',  city: 'Gudur' },
  { code: 'TPTY', city: 'Tirupati' },    { code: 'HPT',  city: 'Hospet' },
  { code: 'UBL',  city: 'Hubballi' },    { code: 'GR',   city: 'Kalaburagi' },
  { code: 'BGM',  city: 'Belagavi' },    { code: 'MYS',  city: 'Mysuru' },
  { code: 'ASK',  city: 'Arsikere' },    { code: 'HAS',  city: 'Hassan' },
  { code: 'SME',  city: 'Shivamogga' },
];

const MAJOR_CITY = new Map(MAJOR.map(m => [m.code, m.city]));

// ── Load the generated full dataset ──────────────────────────────────────────
const JSON_PATH = path.join(__dirname, 'stations.json');

function loadStations() {
  let full = [];
  try {
    full = JSON.parse(fs.readFileSync(JSON_PATH, 'utf8'));
  } catch (e) {
    // Fall back to the curated set alone. Autocomplete degrades to ~146 major
    // stations rather than failing; `npm run build:stations` regenerates it.
    console.warn(`[Stations] ${JSON_PATH} missing or unreadable (${e.message}). ` +
                 `Falling back to ${MAJOR.length} major stations — run "npm run build:stations".`);
    return MAJOR.map(m => ({ code: m.code, name: m.name || m.city, city: m.city, major: true }));
  }

  const byCode = new Map();
  for (const s of full) {
    byCode.set(s.code, {
      code: s.code,
      name: s.name,
      city: MAJOR_CITY.get(s.code) || s.state || '',
      state: s.state || null,
      zone: s.zone || null,
      major: MAJOR_CITY.has(s.code),
    });
  }

  // Any curated code absent from the dataset still has to be searchable.
  for (const m of MAJOR) {
    if (!byCode.has(m.code)) {
      byCode.set(m.code, { code: m.code, name: m.name || m.city, city: m.city, state: null, zone: null, major: true });
    }
  }

  return [...byCode.values()];
}

const STATIONS = loadStations();

module.exports = { STATIONS, MAJOR_CITY };
