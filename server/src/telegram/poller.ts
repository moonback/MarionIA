import type { DatabaseSync } from 'node:sqlite';
import { TelegramError, type TelegramApi, type TgUpdate } from './api.ts';

export type PollerStatus = { state: 'running' | 'backoff' | 'conflict' | 'stopped'; lastError: string | null; lastUpdateAt: string | null };

const MAX_BACKOFF_MS = 60_000;
const CONFLICT_RETRY_MS = 60_000;

export const readOffset = (db: DatabaseSync): number => {
  const r = db.prepare("SELECT value FROM telegram_state WHERE key = 'offset'").get() as { value: string } | undefined;
  return r ? Number(r.value) || 0 : 0;
};
const writeOffset = (db: DatabaseSync, offset: number) =>
  db.prepare("INSERT INTO telegram_state (key, value) VALUES ('offset', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(offset));

/**
 * Long polling: Marion asks Telegram for updates, nothing ever connects to Marion.
 * The offset is saved before the updates are handled, so a crash or an update that throws is never replayed.
 */
export function startPolling(o: {
  api: TelegramApi; db: DatabaseSync; onUpdate: (u: TgUpdate) => Promise<void> | void;
  log: (msg: string) => void; sleep?: (ms: number, signal: AbortSignal) => Promise<void>; timeoutSec?: number; now?: () => Date;
}): { stop(): Promise<void>; status(): PollerStatus } {
  const ac = new AbortController();
  const now = o.now ?? (() => new Date());
  const sleep = o.sleep ?? ((ms, signal) => new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => { clearTimeout(t); resolve(); }, { once: true });
  }));
  const status: PollerStatus = { state: 'running', lastError: null, lastUpdateAt: null };
  let backoff = 1000;

  const loop = async () => {
    while (!ac.signal.aborted) {
      let updates: TgUpdate[];
      try {
        updates = await o.api.getUpdates(readOffset(o.db), o.timeoutSec ?? 50, ac.signal);
      } catch (e) {
        if (ac.signal.aborted) break;
        const msg = e instanceof Error ? e.message : String(e);
        status.lastError = msg;
        if (e instanceof TelegramError && e.code === 401) {
          status.state = 'stopped';
          status.lastError = 'Jeton Telegram refusé (401) : vérifie TELEGRAM_BOT_TOKEN.';
          o.log(status.lastError);
          return;
        }
        if (e instanceof TelegramError && e.code === 409) {
          status.state = 'conflict';
          status.lastError = 'Conflit (409) : une autre instance utilise ce bot, ou un webhook est configuré.';
          o.log(status.lastError);
          await sleep(CONFLICT_RETRY_MS, ac.signal);
          continue;
        }
        status.state = 'backoff';
        const wait = e instanceof TelegramError && e.retryAfter ? e.retryAfter * 1000 : backoff;
        backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
        o.log(`Telegram : ${msg} (nouvel essai dans ${Math.round(wait / 1000)} s)`);
        await sleep(wait, ac.signal);
        continue;
      }
      status.state = 'running';
      status.lastError = null;
      backoff = 1000;
      // Yield to the event loop: a server answering instantly must not starve timers and requests.
      await new Promise((r) => setImmediate(r));
      if (!updates.length) continue;
      writeOffset(o.db, Math.max(...updates.map((u) => u.update_id)) + 1);
      status.lastUpdateAt = now().toISOString();
      for (const u of updates) {
        // Not awaited: a long answer must not hold back the next updates (/stop, approvals).
        void Promise.resolve().then(() => o.onUpdate(u)).catch((e) => o.log(`Telegram : échec du traitement d'un message : ${e instanceof Error ? e.message : String(e)}`));
      }
    }
    status.state = 'stopped';
  };
  const done = loop();

  return {
    async stop() { ac.abort(); await done; },
    status: () => ({ ...status }),
  };
}
