export interface User { id: string; email: string; name: string; }

export interface Station { code: string; name: string; city: string; }

export interface Train {
  number: string; name: string;
  departure: string; arrival: string;
  duration?: string; runningDays?: string;
  source?: string; fromCode?: string; toCode?: string;
  classes?: { code: string; availability: string }[];
}

export interface Snapshot {
  id: string; alert_id: string; train_number: string;
  class_code: string; available_seats: number | null;
  waitlist: number; status_text: string;
  price: number | null; scraped_at: string; is_demo?: boolean;
}

export interface Alert {
  id: string; user_id: string;
  from_station: string; from_code: string;
  to_station: string; to_code: string;
  travel_date: string; train_number: string; train_name: string;
  class_code: string; threshold_seats: number;
  threshold_type: 'lte' | 'lt' | 'gte' | 'gt' | 'eq' | 'any' | 'full' | 'waitlist';
  notify_channels: string[];
  poll_interval_min: number; cooldown_minutes: number;
  status: 'active' | 'paused' | 'expired';
  last_checked: string | null; last_notified: string | null;
  trigger_count: number; expires_at: string | null;
  created_at: string;
  last_snapshot: Snapshot | null;
}

export interface CreateAlertPayload {
  from_station: string; from_code: string;
  to_station: string; to_code: string;
  travel_date: string; train_number: string; train_name: string;
  class_code: string; threshold_seats: number;
  threshold_type: Alert['threshold_type'];
  notify_channels: string[];
  poll_interval_min: number; cooldown_minutes: number;
  expires_at?: string;
}

export const CLASS_OPTIONS = [
  { code: '1A', label: 'AC First Class (1A)' },
  { code: '2A', label: 'AC 2 Tier (2A)' },
  { code: '3A', label: 'AC 3 Tier (3A)' },
  { code: 'SL', label: 'Sleeper (SL)' },
  { code: 'CC', label: 'Chair Car (CC)' },
  { code: 'EC', label: 'Executive Chair (EC)' },
  { code: '2S', label: 'Second Sitting (2S)' },
  { code: 'GN', label: 'General (GN)' },
];

export const THRESHOLD_OPTIONS = [
  { value: 'lte',      label: 'Seats ≤ threshold (almost full)' },
  { value: 'lt',       label: 'Seats < threshold' },
  { value: 'any',      label: 'Any seat available' },
  { value: 'full',     label: 'When fully booked' },
  { value: 'waitlist', label: 'When waitlist appears' },
  { value: 'gte',      label: 'Seats ≥ threshold (plenty available)' },
];
