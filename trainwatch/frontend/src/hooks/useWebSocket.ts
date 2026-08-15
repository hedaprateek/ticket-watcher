import { useEffect, useRef, useCallback } from 'react';
import { useAlerts } from '../store';

export function useWebSocket() {
  const ws = useRef<WebSocket | null>(null);
  const { updateSnapshot } = useAlerts();
  const reconnectTimer = useRef<ReturnType<typeof setTimeout>>();

  const connect = useCallback(() => {
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const url = `${proto}://${window.location.hostname}:4000`;
    ws.current = new WebSocket(url);

    ws.current.onopen = () => console.log('[WS] Connected');

    ws.current.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        if (msg.type === 'SNAPSHOT_UPDATE') {
          updateSnapshot(msg.alertId, msg.snapshot);
        }
        if (msg.type === 'ALERT_TRIGGERED') {
          // Show browser notification if permitted
          if (Notification.permission === 'granted') {
            new Notification('🚆 TrainWatch Alert!', {
              body: `Availability changed for ${msg.alertId}`,
              icon: '/favicon.ico'
            });
          }
          updateSnapshot(msg.alertId, msg.snapshot);
        }
      } catch {}
    };

    ws.current.onclose = () => {
      console.log('[WS] Disconnected — reconnecting in 5s');
      reconnectTimer.current = setTimeout(connect, 5000);
    };
  }, [updateSnapshot]);

  useEffect(() => {
    connect();
    if (Notification.permission === 'default') {
      Notification.requestPermission();
    }
    return () => {
      clearTimeout(reconnectTimer.current);
      ws.current?.close();
    };
  }, [connect]);
}
