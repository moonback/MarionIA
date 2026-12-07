import { EventEmitter } from 'node:events';

export type AppNotification = { id: number; title: string; body: string; conversationId: string | null; read: boolean; createdAt: string };
export type BusEvent =
  | { type: 'notification'; notification: AppNotification }
  | { type: 'job_finished'; jobId: number; conversationId: string | null; status: 'ok' | 'error' | 'skipped' | 'cancelled' }
  /** A conversation changed outside the web page (e.g. a Telegram message): reload it if open. */
  | { type: 'conversation_updated'; conversationId: string };

export class EventBus {
  #em = new EventEmitter().setMaxListeners(0);
  emit(e: BusEvent): void { this.#em.emit('event', e); }
  subscribe(fn: (e: BusEvent) => void): () => void {
    const safe = (e: BusEvent) => { try { fn(e); } catch (err) { console.error('EventBus subscriber failed', err); } };
    this.#em.on('event', safe);
    return () => { this.#em.off('event', safe); };
  }
  listenerCount(): number { return this.#em.listenerCount('event'); }
}
