import { useEffect, useRef } from 'react';
import type { BusEvent } from '../../../server/src/events.ts';

export function useEvents(onEvent: (e: BusEvent) => void): void {
  const cb = useRef(onEvent);
  cb.current = onEvent;
  useEffect(() => {
    const es = new EventSource('/api/events'); // reconnects natively
    es.onmessage = (m) => cb.current(JSON.parse(m.data) as BusEvent);
    return () => es.close();
  }, []);
}
