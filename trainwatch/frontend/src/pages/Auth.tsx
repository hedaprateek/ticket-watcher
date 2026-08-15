import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../store';
import { Train, Mail, Lock, User, AlertCircle, CheckCircle, Loader2 } from 'lucide-react';

// Check if backend is reachable
async function checkBackend(): Promise<boolean> {
  try {
    const res = await fetch('/api/health', { signal: AbortSignal.timeout(3000) });
    return res.ok;
  } catch {
    return false;
  }
}

export default function Auth() {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [backendOk, setBackendOk] = useState<boolean | null>(null);
  const { login, register } = useAuth();
  const navigate = useNavigate();

  // Check backend on mount
  useEffect(() => {
    checkBackend().then(ok => setBackendOk(ok));
  }, []);

  const set = (k: string, v: string) => setForm(f => ({ ...f, [k]: v }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    // Re-check backend before attempting
    const ok = await checkBackend();
    setBackendOk(ok);
    if (!ok) {
      setError('Cannot reach backend at localhost:4000. Make sure "npm run dev" is running in the backend folder.');
      return;
    }

    setLoading(true);
    try {
      if (mode === 'login') {
        await login(form.email, form.password);
      } else {
        if (!form.name.trim()) { setError('Name is required'); setLoading(false); return; }
        await register(form.name, form.email, form.password);
      }
      navigate('/alerts');
    } catch (err: any) {
      const msg =
        err?.response?.data?.message ||
        err?.response?.data?.errors?.[0] ||
        err?.message ||
        'Something went wrong';

      // Translate technical errors into plain English
      if (err?.code === 'ERR_NETWORK' || err?.message?.includes('Network Error')) {
        setError('Cannot connect to the backend. Is "npm run dev" running in the backend folder on port 4000?');
      } else if (err?.response?.status === 409) {
        setError('Email already registered. Try signing in instead.');
      } else if (err?.response?.status === 401) {
        setError('Email or password is incorrect.');
      } else if (err?.response?.status === 400) {
        setError(`Validation error: ${msg}`);
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-rail-900 flex items-center justify-center p-4">
      <div className="w-full max-w-sm">

        {/* Logo */}
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-14 h-14 bg-rail-800 border border-rail-700 rounded-2xl mb-4">
            <Train size={28} className="text-rail-300" />
          </div>
          <h1 className="text-2xl font-bold text-white">TrainWatch</h1>
          <p className="text-rail-400 text-sm mt-1">Smart ticket availability alerts</p>
        </div>

        {/* Backend status indicator */}
        <div className={`flex items-center gap-2 text-xs px-3 py-2 rounded-lg mb-4 border
          ${backendOk === null  ? 'bg-rail-800 border-rail-700 text-rail-400' :
            backendOk           ? 'bg-emerald-900/30 border-emerald-700/40 text-emerald-400' :
                                  'bg-red-900/30 border-red-700/40 text-red-400'}`}>
          {backendOk === null && <Loader2 size={12} className="animate-spin" />}
          {backendOk === true  && <CheckCircle size={12} />}
          {backendOk === false && <AlertCircle size={12} />}
          {backendOk === null  && 'Checking backend…'}
          {backendOk === true  && 'Backend connected on port 4000'}
          {backendOk === false && 'Backend not reachable — run: cd backend && npm run dev'}
        </div>

        <div className="card">
          {/* Tabs */}
          <div className="flex bg-rail-900 rounded-lg p-1 mb-6">
            {(['login', 'register'] as const).map(m => (
              <button key={m} onClick={() => { setMode(m); setError(''); }}
                className={`flex-1 py-1.5 text-sm font-medium rounded-md transition-colors
                  ${mode === m ? 'bg-rail-700 text-white' : 'text-rail-400 hover:text-white'}`}>
                {m === 'login' ? 'Sign in' : 'Create account'}
              </button>
            ))}
          </div>

          <form onSubmit={submit} className="space-y-4">
            {mode === 'register' && (
              <div className="relative">
                <User size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-rail-400" />
                <input className="input-base pl-9" placeholder="Your name"
                  value={form.name} onChange={e => set('name', e.target.value)} required />
              </div>
            )}

            <div className="relative">
              <Mail size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-rail-400" />
              <input className="input-base pl-9" type="email" placeholder="Email address"
                value={form.email} onChange={e => set('email', e.target.value)} required />
            </div>

            <div className="relative">
              <Lock size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-rail-400" />
              <input className="input-base pl-9" type="password"
                placeholder='Password (min 4 chars)'
                value={form.password} onChange={e => set('password', e.target.value)} required />
            </div>

            {error && (
              <div className="flex items-start gap-2 bg-red-900/30 border border-red-700/40 rounded-lg p-3">
                <AlertCircle size={15} className="text-red-400 mt-0.5 flex-shrink-0" />
                <p className="text-red-400 text-sm">{error}</p>
              </div>
            )}

            <button type="submit" disabled={loading || backendOk === false}
              className="btn-primary w-full flex items-center justify-center gap-2">
              {loading && <Loader2 size={15} className="animate-spin" />}
              {loading ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
            </button>
          </form>
        </div>

        {/* Help text */}
        <div className="mt-5 bg-rail-800/50 border border-rail-700/50 rounded-xl p-4 text-xs text-rail-400 space-y-1">
          <p className="font-medium text-rail-300">First time? Quick checklist:</p>
          <p>1. Backend running? → <code className="text-rail-200">cd backend &amp;&amp; npm run dev</code></p>
          <p>2. Frontend running? → <code className="text-rail-200">cd frontend &amp;&amp; npm run dev</code></p>
          <p>3. Click <strong className="text-rail-200">Create account</strong> to register — there's no default password</p>
        </div>
      </div>
    </div>
  );
}
