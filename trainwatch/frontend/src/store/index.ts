import { create } from 'zustand';
import axios from 'axios';
import { User, Alert, Train, Station, Snapshot } from '../types';

const api = axios.create({ baseURL: '/api', timeout: 10000 });

api.interceptors.request.use(cfg => {
  const token = localStorage.getItem('tw_token');
  if (token) cfg.headers.Authorization = `Bearer ${token}`;
  return cfg;
});

// Always re-throw with a readable message
api.interceptors.response.use(
  res => res,
  err => {
    // Attach the parsed message so callers can read err.response.data.message
    if (err.response?.data && typeof err.response.data === 'string') {
      try { err.response.data = JSON.parse(err.response.data); } catch {}
    }
    return Promise.reject(err);
  }
);

// ── Auth Store ────────────────────────────────────────────────────────────────
interface AuthState {
  user: User | null; token: string | null; loading: boolean;
  login:    (email: string, password: string) => Promise<void>;
  register: (name: string, email: string, password: string) => Promise<void>;
  logout:   () => void;
  init:     () => void;
}

export const useAuth = create<AuthState>((set) => ({
  user: null, token: null, loading: true,
  init: async () => {
    const token = localStorage.getItem('tw_token');
    if (!token) { set({ loading: false }); return; }
    try {
      const { data } = await api.get('/auth/me');
      set({ user: data.data, token, loading: false });
    } catch {
      localStorage.removeItem('tw_token');
      set({ loading: false });
    }
  },
  login: async (email, password) => {
    const { data } = await api.post('/auth/login', { email, password });
    localStorage.setItem('tw_token', data.data.token);
    set({ user: data.data.user, token: data.data.token });
  },
  register: async (name, email, password) => {
    const { data } = await api.post('/auth/register', { name, email, password });
    localStorage.setItem('tw_token', data.data.token);
    set({ user: data.data.user, token: data.data.token });
  },
  logout: () => {
    localStorage.removeItem('tw_token');
    set({ user: null, token: null });
  },
}));

// ── Alerts Store ──────────────────────────────────────────────────────────────
interface AlertsState {
  alerts: Alert[]; loading: boolean;
  fetchAlerts:    () => Promise<void>;
  createAlert:    (payload: any) => Promise<Alert>;
  deleteAlert:    (id: string) => Promise<void>;
  pauseAlert:     (id: string) => Promise<void>;
  resumeAlert:    (id: string) => Promise<void>;
  checkNow:       (id: string) => Promise<Snapshot>;
  updateSnapshot: (alertId: string, snapshot: Snapshot) => void;
}

export const useAlerts = create<AlertsState>((set) => ({
  alerts: [], loading: false,
  fetchAlerts: async () => {
    set({ loading: true });
    try {
      const { data } = await api.get('/alerts');
      set({ alerts: data.data });
    } finally { set({ loading: false }); }
  },
  createAlert: async (payload) => {
    const { data } = await api.post('/alerts', payload);
    set(s => ({ alerts: [data.data, ...s.alerts] }));
    return data.data;
  },
  deleteAlert: async (id) => {
    await api.delete(`/alerts/${id}`);
    set(s => ({ alerts: s.alerts.filter(a => a.id !== id) }));
  },
  pauseAlert: async (id) => {
    await api.patch(`/alerts/${id}`, { status: 'paused' });
    set(s => ({ alerts: s.alerts.map(a => a.id === id ? { ...a, status: 'paused' as const } : a) }));
  },
  resumeAlert: async (id) => {
    await api.patch(`/alerts/${id}`, { status: 'active' });
    set(s => ({ alerts: s.alerts.map(a => a.id === id ? { ...a, status: 'active' as const } : a) }));
  },
  checkNow: async (id) => {
    const { data } = await api.post(`/alerts/${id}/check-now`);
    return data.data;
  },
  updateSnapshot: (alertId, snapshot) => {
    set(s => ({
      alerts: s.alerts.map(a => a.id === alertId ? { ...a, last_snapshot: snapshot } : a)
    }));
  },
}));

// ── Standalone API helpers ────────────────────────────────────────────────────
export const searchStations = async (q: string): Promise<Station[]> => {
  const { data } = await api.get(`/stations/search?q=${encodeURIComponent(q)}`);
  return data.data;
};

export const searchTrains = async (from: string, to: string, date: string): Promise<Train[]> => {
  const { data } = await api.get(`/trains/search?from=${from}&to=${to}&date=${date}`);
  return data.data;
};

export const checkAvailability = async (
  train: string, from: string, to: string, date: string, cls: string
): Promise<Snapshot> => {
  const { data } = await api.get(
    `/trains/availability?train=${train}&from=${from}&to=${to}&date=${date}&class=${cls}`
  );
  return data.data;
};

export const fetchHistory = async (alertId: string): Promise<Snapshot[]> => {
  const { data } = await api.get(`/alerts/${alertId}/history`);
  return data.data;
};
