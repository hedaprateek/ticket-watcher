import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { searchStations, searchTrains, checkAvailability, useAlerts } from '../store';
import { Station, Train, Snapshot, CLASS_OPTIONS, THRESHOLD_OPTIONS } from '../types';
import { Search as SearchIcon, Bell, Loader2, RefreshCw, Info, Clock, ChevronRight, AlertTriangle, ExternalLink } from 'lucide-react';
import dayjs from 'dayjs';

// ── API key warning banner ────────────────────────────────────────────────────
function ApiKeyBanner({ error }: { error: string }) {
  const isKeyError = error.toLowerCase().includes('rapidapi') ||
                     error.toLowerCase().includes('all sources failed') ||
                     error.toLowerCase().includes('key');
  if (!isKeyError) return null;
  return (
    <div className="bg-amber-900/30 border border-amber-700/40 rounded-xl p-4 mb-6 flex gap-3">
      <AlertTriangle size={18} className="text-amber-400 flex-shrink-0 mt-0.5" />
      <div>
        <p className="text-amber-300 font-medium text-sm mb-1">Add a free RapidAPI key for reliable live data</p>
        <p className="text-amber-400/80 text-xs leading-relaxed mb-3">
          The app tries multiple sources automatically but they may be blocked. A free RapidAPI key
          gives you 500 reliable requests/month from Indian Railways directly.
        </p>
        <ol className="text-xs text-amber-400/70 space-y-1.5 list-decimal list-inside mb-3">
          <li>Go to <strong className="text-amber-300">rapidapi.com/signup</strong> — free, no credit card</li>
          <li>Search <strong className="text-amber-300">"IRCTC"</strong> → subscribe to "Indian Railways" (free plan)</li>
          <li>Copy your <strong className="text-amber-300">X-RapidAPI-Key</strong> from the endpoint page</li>
          <li>Add to <code className="bg-amber-900/50 px-1 rounded text-amber-200">backend/.env</code>: <code className="bg-amber-900/50 px-1 rounded text-amber-200">RAPIDAPI_KEY=your_key</code></li>
          <li>Restart backend: <code className="bg-amber-900/50 px-1 rounded text-amber-200">npm run dev</code></li>
        </ol>
        <a href="https://rapidapi.com/ntnsid123/api/irctc1/" target="_blank" rel="noreferrer"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-300 hover:text-white transition-colors border border-amber-700/50 px-3 py-1.5 rounded-lg hover:bg-amber-900/30">
          Open RapidAPI → IRCTC <ExternalLink size={11} />
        </a>
      </div>
    </div>
  );
}

// ── Station autocomplete ──────────────────────────────────────────────────────
function StationInput({ label, value, code, onChange }: {
  label: string; value: string; code: string; onChange: (s: Station) => void;
}) {
  const [query,   setQuery]   = useState(value);
  const [options, setOptions] = useState<Station[]>([]);
  const [open,    setOpen]    = useState(false);
  const [loading, setLoading] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => { setQuery(value); }, [value]);

  useEffect(() => {
    if (!open || query.length < 2) { setOptions([]); return; }
    const t = setTimeout(async () => {
      setLoading(true);
      const r = await searchStations(query).catch(() => []);
      setOptions(r);
      setLoading(false);
    }, 300);
    return () => clearTimeout(t);
  }, [query, open]);

  useEffect(() => {
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);

  return (
    <div className="relative" ref={ref}>
      <label className="block text-xs font-medium text-rail-400 mb-1.5">{label}</label>
      <input
        className="input-base"
        placeholder="Type station name or code…"
        value={query}
        onChange={e => { setQuery(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
      />
      {code && <div className="text-xs text-rail-500 mt-1">Code: <span className="font-mono text-rail-400">{code}</span></div>}
      {open && (query.length >= 2) && (
        <div className="absolute z-50 top-full left-0 right-0 mt-1 bg-rail-800 border border-rail-600 rounded-lg shadow-xl overflow-hidden">
          {loading && (
            <div className="px-4 py-3 flex items-center gap-2 text-rail-400 text-sm">
              <Loader2 size={13} className="animate-spin" /> Searching stations…
            </div>
          )}
          {!loading && options.length === 0 && query.length >= 2 && (
            <div className="px-4 py-3 text-rail-500 text-sm">No stations found for "{query}"</div>
          )}
          {options.map(s => (
            <button key={s.code} type="button"
              className="w-full text-left px-4 py-3 hover:bg-rail-700 transition-colors flex items-center justify-between"
              onClick={() => { onChange(s); setQuery(s.name); setOpen(false); }}>
              <div>
                <div className="text-white text-sm font-medium">{s.name}</div>
                {s.city !== s.name && <div className="text-rail-400 text-xs">{s.city}</div>}
              </div>
              <span className="text-rail-400 text-xs font-mono bg-rail-700 px-2 py-0.5 rounded">{s.code}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Availability pill ─────────────────────────────────────────────────────────
function AvailPill({ snap }: { snap: Snapshot | null }) {
  if (!snap) return <span className="badge-blue">Not checked</span>;
  const s = snap.available_seats;
  if (snap.status_text.startsWith('WL'))  return <span className="badge-red">🕐 {snap.status_text}</span>;
  if (snap.status_text.includes('Full'))  return <span className="badge-red">Fully Booked</span>;
  if (snap.status_text.startsWith('RAC')) return <span className="badge-amber">RAC</span>;
  if (s !== null && s === 0)              return <span className="badge-red">No seats</span>;
  if (s !== null && s <= 5)              return <span className="badge-red">⚠ {s} seats</span>;
  if (s !== null && s <= 15)             return <span className="badge-amber">🟡 {s} seats</span>;
  if (s !== null && s > 15)             return <span className="badge-green">✓ {s} seats</span>;
  return <span className="badge-blue">{snap.status_text}</span>;
}

// ── Alert modal ───────────────────────────────────────────────────────────────
function AlertModal({ train, from, to, date, onClose }: {
  train: Train; from: Station; to: Station; date: string; onClose: () => void;
}) {
  const { createAlert } = useAlerts();
  const navigate = useNavigate();
  const [cls,           setCls]           = useState('SL');
  const [threshold,     setThreshold]     = useState(10);
  const [thresholdType, setThresholdType] = useState('lte');
  const [pollMin,       setPollMin]       = useState(5);
  const [cooldown,      setCooldown]      = useState(30);
  const [channels,      setChannels]      = useState(['email']);
  const [snap,          setSnap]          = useState<Snapshot | null>(null);
  const [checking,      setChecking]      = useState(false);
  const [saving,        setSaving]        = useState(false);
  const [error,         setError]         = useState('');

  async function handleCheck() {
    setChecking(true);
    try {
      const r = await checkAvailability(train.number, from.code, to.code, date, cls);
      setSnap(r);
    } catch (e: any) {
      setError(e?.response?.data?.message || 'Availability check failed');
    } finally { setChecking(false); }
  }

  async function handleSave() {
    setSaving(true); setError('');
    try {
      await createAlert({
        from_station: from.name, from_code: from.code,
        to_station:   to.name,   to_code:   to.code,
        travel_date:  date,
        train_number: train.number, train_name: train.name,
        class_code:   cls,
        threshold_seats:   threshold,
        threshold_type:    thresholdType,
        notify_channels:   channels,
        poll_interval_min: pollMin,
        cooldown_minutes:  cooldown,
      });
      onClose();
      navigate('/alerts');
    } catch (e: any) {
      setError(e?.response?.data?.message || 'Failed to create alert');
    } finally { setSaving(false); }
  }

  const showThreshold = ['lte','lt','gte','gt','eq'].includes(thresholdType);

  return (
    <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center z-50 p-4">
      <div className="bg-rail-800 border border-rail-700 rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
        <div className="p-5 border-b border-rail-700 flex items-start justify-between gap-3">
          <div>
            <div className="font-semibold text-white">{train.name}</div>
            <div className="text-rail-400 text-sm flex items-center gap-1 mt-0.5 flex-wrap">
              <span className="font-mono text-rail-500">#{train.number}</span>
              <span className="text-rail-600">·</span>
              <span>{from.name}</span><ChevronRight size={11} className="text-rail-500" /><span>{to.name}</span>
              <span className="text-rail-600">·</span><span>{date}</span>
            </div>
          </div>
          <button onClick={onClose} className="text-rail-400 hover:text-white text-2xl leading-none mt-0.5">×</button>
        </div>

        <div className="p-5 space-y-5">
          {/* Class */}
          <div>
            <label className="block text-xs font-medium text-rail-400 mb-2">Travel Class</label>
            <div className="grid grid-cols-4 gap-2">
              {CLASS_OPTIONS.map(c => (
                <button key={c.code} type="button"
                  onClick={() => { setCls(c.code); setSnap(null); }}
                  className={`py-2 rounded-lg text-sm font-medium transition-colors border
                    ${cls === c.code
                      ? 'bg-rail-500 border-rail-400 text-white'
                      : 'bg-rail-900 border-rail-700 text-rail-400 hover:border-rail-500 hover:text-white'}`}>
                  {c.code}
                </button>
              ))}
            </div>
            <p className="text-xs text-rail-500 mt-1.5">{CLASS_OPTIONS.find(c => c.code === cls)?.label}</p>
          </div>

          {/* Live availability */}
          <div className="bg-rail-900 rounded-xl p-4">
            <div className="flex items-center justify-between mb-3">
              <span className="text-sm font-medium text-white">Live Availability</span>
              <button type="button" onClick={handleCheck} disabled={checking}
                className="flex items-center gap-1.5 text-xs text-rail-300 hover:text-white transition-colors">
                <RefreshCw size={13} className={checking ? 'animate-spin' : ''} />
                {checking ? 'Fetching…' : 'Check live'}
              </button>
            </div>
            {snap ? (
              <div className="space-y-2">
                <div className="flex items-center gap-3 flex-wrap">
                  <AvailPill snap={snap} />
                  {snap.price && <span className="text-rail-300 text-sm font-medium">₹{snap.price}</span>}
                </div>
                {snap.waitlist > 0 && (
                  <p className="text-xs text-red-400">Waitlist: {snap.waitlist} passengers</p>
                )}
              </div>
            ) : (
              <p className="text-rail-500 text-sm">Click "Check live" to fetch real-time seat count from Indian Railways</p>
            )}
          </div>

          {/* Alert rule */}
          <div>
            <label className="block text-xs font-medium text-rail-400 mb-2">Notify me when…</label>
            <select className="input-base mb-3" value={thresholdType} onChange={e => setThresholdType(e.target.value)}>
              {THRESHOLD_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            {showThreshold && (
              <div className="flex items-center gap-3">
                <input type="number" min={0} max={500} className="input-base w-24"
                  value={threshold} onChange={e => setThreshold(Number(e.target.value))} />
                <span className="text-rail-400 text-sm">seats</span>
              </div>
            )}
          </div>

          {/* Frequency */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-rail-400 mb-1.5">Check every</label>
              <select className="input-base" value={pollMin} onChange={e => setPollMin(Number(e.target.value))}>
                {[1,2,5,10,15,30,60].map(m => (
                  <option key={m} value={m}>{m < 60 ? `${m} minute${m > 1 ? 's' : ''}` : '1 hour'}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-rail-400 mb-1.5">Cooldown</label>
              <select className="input-base" value={cooldown} onChange={e => setCooldown(Number(e.target.value))}>
                {[[10,'10 min'],[30,'30 min'],[60,'1 hour'],[120,'2 hours'],[360,'6 hours']].map(([v,l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </select>
            </div>
          </div>

          {/* Channels */}
          <div>
            <label className="block text-xs font-medium text-rail-400 mb-2">Notify via</label>
            <div className="flex gap-2 flex-wrap">
              {[['email','✉ Email'],['browser','🔔 Browser']].map(([ch, label]) => (
                <button key={ch} type="button"
                  onClick={() => setChannels(p => p.includes(ch) ? p.filter(x => x !== ch) : [...p, ch])}
                  className={`px-3 py-1.5 rounded-lg text-sm border transition-colors
                    ${channels.includes(ch)
                      ? 'bg-rail-500 border-rail-400 text-white'
                      : 'bg-rail-900 border-rail-700 text-rail-400 hover:border-rail-500 hover:text-white'}`}>
                  {label}
                </button>
              ))}
            </div>
          </div>

          {error && (
            <div className="bg-red-900/30 border border-red-700/40 rounded-lg p-3 text-red-400 text-sm">{error}</div>
          )}
        </div>

        <div className="p-5 border-t border-rail-700 flex gap-3">
          <button type="button" onClick={onClose} className="btn-ghost flex-1">Cancel</button>
          <button type="button" onClick={handleSave} disabled={saving} className="btn-primary flex-1 flex items-center justify-center gap-2">
            {saving ? <Loader2 size={15} className="animate-spin" /> : <Bell size={15} />}
            {saving ? 'Creating…' : 'Create Alert'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Train card ────────────────────────────────────────────────────────────────
function TrainCard({ train, onAlert }: { train: Train; onAlert: (t: Train) => void }) {
  return (
    <div className="card hover:border-rail-500 transition-colors">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="flex-1 min-w-0">
          <div className="font-semibold text-white text-sm">{train.name}</div>
          <div className="text-rail-500 text-xs font-mono mt-0.5">#{train.number}</div>
        </div>
        <div className="flex items-center gap-4 text-center flex-shrink-0">
          <div>
            <div className="text-white font-semibold">{train.departure || '—'}</div>
            <div className="text-rail-500 text-xs">Dep</div>
          </div>
          {train.duration && (
            <div className="text-center">
              <div className="text-rail-500 text-xs">{train.duration}</div>
              <div className="border-t border-rail-600 w-10 mt-1" />
            </div>
          )}
          <div>
            <div className="text-white font-semibold">{train.arrival || '—'}</div>
            <div className="text-rail-500 text-xs">Arr</div>
          </div>
        </div>
      </div>
      <div className="mt-4 flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          {train.runningDays && (
            <span className="text-xs text-rail-500 flex items-center gap-1">
              <Clock size={11} /> {train.runningDays}
            </span>
          )}
          {train.distance && (
            <span className="text-xs text-rail-500">{train.distance} km</span>
          )}
        </div>
        <button type="button" onClick={() => onAlert(train)} className="btn-primary flex items-center gap-1.5">
          <Bell size={14} /> Set Alert
        </button>
      </div>
    </div>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────
export default function SearchPage() {
  const [from,     setFrom]     = useState<Station | null>(null);
  const [to,       setTo]       = useState<Station | null>(null);
  const [date,     setDate]     = useState(dayjs().add(7, 'day').format('YYYY-MM-DD'));
  const [trains,   setTrains]   = useState<Train[]>([]);
  const [loading,  setLoading]  = useState(false);
  const [error,    setError]    = useState('');
  const [searched, setSearched] = useState(false);
  const [alertFor, setAlertFor] = useState<Train | null>(null);

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!from || !to) { setError('Please select both From and To stations'); return; }
    if (from.code === to.code) { setError('From and To stations cannot be the same'); return; }
    setLoading(true); setError(''); setSearched(true); setTrains([]);
    try {
      const results = await searchTrains(from.code, to.code, date);
      setTrains(results);
      if (results.length === 0) setError('No trains found for this route and date. Try a different date.');
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || 'Search failed';
      setError(msg);
    } finally { setLoading(false); }
  }

  return (
    <div className="max-w-2xl mx-auto">
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-white mb-1">Search Trains</h1>
        <p className="text-rail-400 text-sm">Live data from Indian Railways via indianrailapi.com</p>
      </div>

      <ApiKeyBanner error={error} />

      <div className="card mb-6">
        <form onSubmit={handleSearch} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <StationInput label="From station" value={from?.name || ''} code={from?.code || ''} onChange={setFrom} />
            <StationInput label="To station"   value={to?.name   || ''} code={to?.code   || ''} onChange={setTo}   />
          </div>
          <div>
            <label className="block text-xs font-medium text-rail-400 mb-1.5">Travel Date</label>
            <input type="date" className="input-base" value={date}
              min={dayjs().format('YYYY-MM-DD')}
              onChange={e => setDate(e.target.value)} />
          </div>
          <button type="submit" disabled={!from || !to || loading}
            className="btn-primary w-full flex items-center justify-center gap-2">
            {loading ? <Loader2 size={16} className="animate-spin" /> : <SearchIcon size={16} />}
            {loading ? 'Searching live trains…' : 'Search Trains'}
          </button>
        </form>
      </div>

      {error && !error.toLowerCase().includes('api') && !error.toLowerCase().includes('key') && (
        <div className="bg-red-900/30 border border-red-700/50 rounded-xl p-4 text-red-400 text-sm mb-4 flex items-start gap-2">
          <Info size={15} className="flex-shrink-0 mt-0.5" />{error}
        </div>
      )}

      {searched && !loading && trains.length > 0 && (
        <div>
          <p className="text-rail-400 text-sm mb-4">
            {trains.length} train{trains.length !== 1 ? 's' : ''} found
            <span className="text-rail-600 ml-2">·</span>
            <span className="text-rail-500 ml-2 text-xs">Live data from Indian Railways</span>
          </p>
          <div className="space-y-3">
            {trains.map(t => <TrainCard key={t.number} train={t} onAlert={setAlertFor} />)}
          </div>
        </div>
      )}

      {alertFor && from && to && (
        <AlertModal train={alertFor} from={from} to={to} date={date} onClose={() => setAlertFor(null)} />
      )}
    </div>
  );
}
