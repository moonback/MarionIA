import { EventEmitter } from 'node:events';

export type AppNotification = { id: number; title: string; body: string; conversationId: string | null; read: boolean; createdAt: string };
export type BusEvent =
  | { type: 'notification'; notification: AppNotification }
  | { type: 'job_finished'; jobId: number; conversationId: string | null; status: 'ok' | 'error' | 'skipped' };

export class EventBus {
  #em = new EventEmitter().setMaxListeners(0);
  emit(e: BusEvent): void { this.#em.emit('event', e); }
  subscribe(fn: (e: BusEvent) => void): () => void {
    this.#em.on('event', fn);
    return () => { this.#em.off('event', fn); };
  }
  listenerCount(): number { return this.#em.listenerCount('event'); }
}
