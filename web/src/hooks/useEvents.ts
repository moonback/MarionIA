import { useEffect, useRef } from 'react';
import type { BusEvent } from '../../../server/src/events.ts';

export function useEvents(onEvent: (e: BusEvent) => void, onOpen?: () => void): void {
  const cb = useRef(onEvent);
  const open = useRef(onOpen);
  cb.current = onEvent;
  open.current = onOpen;
  useEffect(() => {
    const es = new EventSource('/api/events'); // reconnects natively
    es.onopen = () => open.current?.();
    es.onmessage = (m) => cb.current(JSON.parse(m.data) as BusEvent);
    return () => es.close();
  }, []);
}
