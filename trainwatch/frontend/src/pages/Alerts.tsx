import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAlerts, fetchHistory } from '../store';
import { Alert, Snapshot } from '../types';
import { Bell, BellOff, Trash2, RefreshCw, Clock, Train, ChevronRight, TrendingDown, Search, Loader2, Info } from 'lucide-react';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';

dayjs.extend(relativeTime);

// ── Availability badge ─────────────────────────────────────────────────────────
function AvailBadge({ snap }: { snap: Snapshot | null }) {
  if (!snap) return <span className="badge-blue">Pending check</span>;
  const s = snap.available_seats;
  if (snap.status_text.toLowerCase().includes('full')) return <span className="badge-red">Full</span>;
  if (snap.status_text.startsWith('WL')) return <span className="badge-red">🕐 {snap.status_text}</span>;
  if (s !== null && s <= 5)  return <span className="badge-red">⚠ {s} seats</span>;
  if (s !== null && s <= 15) return <span className="badge-amber">🟡 {s} seats</span>;
  if (s !== null && s > 15)  return <span className="badge-green">✓ {s} seats</span>;
  return <span className="badge-blue">{snap.status_text}</span>;
}

// ── History chart ─────────────────────────────────────────────────────────────
function HistoryChart({ alertId }: { alertId: string }) {
  const [data, setData] = useState<{ time: string; seats: number }[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchHistory(alertId).then(snaps => {
      const chartData = snaps
        .filter(s => s.available_seats !== null)
        .slice(0, 20)
        .reverse()
        .map(s => ({
          time: dayjs(s.scraped_at).format('HH:mm'),
          seats: s.available_seats!,
        }));
      setData(chartData);
    }).finally(() => setLoading(false));
  }, [alertId]);

  if (loading) return <div className="h-20 flex items-center justify-center"><Loader2 size={16} className="animate-spin text-rail-500" /></div>;
  if (data.length < 2) return <p className="text-xs text-rail-500 py-4 text-center">Not enough data yet — check back after a few polls</p>;

  return (
    <div className="h-24 mt-3">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data}>
          <defs>
            <linearGradient id="sg" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%"  stopColor="#4A7EC7" stopOpacity={0.3} />
              <stop offset="95%" stopColor="#4A7EC7" stopOpacity={0} />
            </linearGradient>
          </defs>
          <XAxis dataKey="time" tick={{ fontSize: 10, fill: '#4A7EC7' }} />
          <YAxis tick={{ fontSize: 10, fill: '#4A7EC7' }} width={28} />
          <Tooltip
            contentStyle={{ background: '#243860', border: '1px solid #4A7EC7', borderRadius: 8, fontSize: 12 }}
            labelStyle={{ color: '#A0B4D0' }}
            itemStyle={{ color: '#fff' }}
          />
          <Area type="monotone" dataKey="seats" stroke="#4A7EC7" strokeWidth={2} fill="url(#sg)" dot={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

// ── Alert card ────────────────────────────────────────────────────────────────
function AlertCard({ alert }: { alert: Alert }) {
  const { deleteAlert, pauseAlert, resumeAlert, checkNow } = useAlerts();
  const [expanded, setExpanded] = useState(false);
  const [checking, setChecking] = useState(false);

  const snap = alert.last_snapshot;

  const ruleLabel = () => {
    switch (alert.threshold_type) {
      case 'lte': return `Alert when ≤ ${alert.threshold_seats} seats`;
      case 'lt':  return `Alert when < ${alert.threshold_seats} seats`;
      case 'gte': return `Alert when ≥ ${alert.threshold_seats} seats`;
      case 'any': return 'Alert when any seat available';
      case 'full':return 'Alert when fully booked';
      case 'waitlist': return 'Alert on waitlist';
      default:    return `${alert.threshold_type} ${alert.threshold_seats}`;
    }
  };

  async function handleCheckNow() {
    setChecking(true);
    try { await checkNow(alert.id); } catch {}
    finally { setChecking(false); }
  }

  const statusColor = alert.status === 'active' ? 'bg-emerald-500' :
                      alert.status === 'paused'  ? 'bg-amber-500'  : 'bg-rail-600';

  return (
    <div className={`card border transition-all ${alert.status === 'paused' ? 'opacity-60' : ''} ${expanded ? 'border-rail-500' : ''}`}>
      {/* Header row */}
      <div className="flex items-start gap-3">
        <div className="mt-0.5">
          <div className={`w-2 h-2 rounded-full ${statusColor}`} title={alert.status} />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2 flex-wrap">
            <div>
              <div className="font-medium text-white text-sm">{alert.train_name || `Train ${alert.train_number}`}</div>
              <div className="text-rail-400 text-xs mt-0.5 flex items-center gap-1.5">
                <span>{alert.from_station}</span>
                <ChevronRight size={11} />
                <span>{alert.to_station}</span>
                <span className="text-rail-600">·</span>
                <span>{alert.travel_date}</span>
                <span className="text-rail-600">·</span>
                <span className="font-mono">{alert.class_code}</span>
              </div>
            </div>
            <AvailBadge snap={snap} />
          </div>

          {/* Rule + meta */}
          <div className="flex items-center gap-3 mt-2 flex-wrap">
            <span className="text-xs text-rail-400 flex items-center gap-1">
              <Bell size={11} /> {ruleLabel()}
            </span>
            <span className="text-xs text-rail-500 flex items-center gap-1">
              <Clock size={11} /> every {alert.poll_interval_min}m
            </span>
            {alert.last_checked && (
              <span className="text-xs text-rail-500">
                checked {dayjs(alert.last_checked).fromNow()}
              </span>
            )}
            {alert.trigger_count > 0 && (
              <span className="text-xs text-amber-400">
                🔔 fired {alert.trigger_count}×
              </span>
            )}
            {snap?.is_demo && (
              <span className="text-xs text-amber-400 flex items-center gap-1">
                <Info size={10} /> demo
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Actions */}
      <div className="flex items-center gap-2 mt-4 pt-4 border-t border-rail-700">
        <button onClick={handleCheckNow} disabled={checking}
          className="flex items-center gap-1.5 text-xs text-rail-300 hover:text-white transition-colors px-2 py-1.5 rounded-lg hover:bg-rail-700">
          <RefreshCw size={13} className={checking ? 'animate-spin' : ''} />
          {checking ? 'Checking…' : 'Check now'}
        </button>

        <button onClick={() => setExpanded(!expanded)}
          className="flex items-center gap-1.5 text-xs text-rail-400 hover:text-white transition-colors px-2 py-1.5 rounded-lg hover:bg-rail-700">
          <TrendingDown size={13} />
          {expanded ? 'Hide chart' : 'View trend'}
        </button>

        <div className="ml-auto flex items-center gap-2">
          {alert.status === 'active'
            ? <button onClick={() => pauseAlert(alert.id)}
                className="flex items-center gap-1 text-xs text-rail-400 hover:text-amber-400 transition-colors px-2 py-1.5 rounded-lg hover:bg-rail-700">
                <BellOff size={13} /> Pause
              </button>
            : <button onClick={() => resumeAlert(alert.id)}
                className="flex items-center gap-1 text-xs text-rail-400 hover:text-emerald-400 transition-colors px-2 py-1.5 rounded-lg hover:bg-rail-700">
                <Bell size={13} /> Resume
              </button>
          }
          <button onClick={() => deleteAlert(alert.id)}
            className="flex items-center gap-1 text-xs text-rail-500 hover:text-red-400 transition-colors p-1.5 rounded-lg hover:bg-rail-700">
            <Trash2 size={13} />
          </button>
        </div>
      </div>

      {/* Expanded chart */}
      {expanded && (
        <div className="mt-3 pt-3 border-t border-rail-700">
          <div className="text-xs font-medium text-rail-400 mb-2 flex items-center gap-1.5">
            <TrendingDown size={12} /> Availability trend
          </div>
          <HistoryChart alertId={alert.id} />
        </div>
      )}
    </div>
  );
}

// ── Main Alerts Page ───────────────────────────────────────────────────────────
export default function Alerts() {
  const { alerts, loading, fetchAlerts } = useAlerts();
  const active = alerts.filter(a => a.status === 'active');
  const paused = alerts.filter(a => a.status === 'paused');

  useEffect(() => { fetchAlerts(); }, []);

  if (loading) return (
    <div className="flex items-center justify-center py-24">
      <Loader2 size={24} className="animate-spin text-rail-500" />
    </div>
  );

  if (alerts.length === 0) return (
    <div className="text-center py-24">
      <div className="inline-flex items-center justify-center w-16 h-16 bg-rail-800 rounded-2xl mb-5">
        <Train size={28} className="text-rail-500" />
      </div>
      <h2 className="text-xl font-semibold text-white mb-2">No alerts yet</h2>
      <p className="text-rail-400 text-sm mb-6 max-w-xs mx-auto">
        Search for a train and set up an alert — we'll notify you when availability changes.
      </p>
      <Link to="/search" className="btn-primary inline-flex items-center gap-2">
        <Search size={15} /> Search Trains
      </Link>
    </div>
  );

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-white">My Alerts</h1>
          <p className="text-rail-400 text-sm mt-0.5">
            {active.length} active · {paused.length} paused
          </p>
        </div>
        <Link to="/search" className="btn-primary flex items-center gap-2">
          <Search size={15} /> New Alert
        </Link>
      </div>

      {active.length > 0 && (
        <div className="space-y-3 mb-6">
          {active.map(a => <AlertCard key={a.id} alert={a} />)}
        </div>
      )}

      {paused.length > 0 && (
        <>
          <h2 className="text-xs font-medium text-rail-500 uppercase tracking-wider mb-3">Paused</h2>
          <div className="space-y-3">
            {paused.map(a => <AlertCard key={a.id} alert={a} />)}
          </div>
        </>
      )}
    </div>
  );
}
