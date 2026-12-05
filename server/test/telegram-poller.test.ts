import { afterEach, beforeEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { readOffset, startPolling } from '../src/telegram/poller.ts';
import { TelegramError, type TelegramApi, type TgUpdate } from '../src/telegram/api.ts';

let db: ReturnType<typeof openDb>;
beforeEach(() => { db = openDb(':memory:'); });
afterEach(() => db.close());

/** Each getUpdates call takes the next step; when none are left, it waits for the abort. */
function fakeApi(steps: (TgUpdate[] | Error)[]) {
  const offsets: number[] = [];
  const api = {
    async getUpdates(offset: number, _t: number, signal?: AbortSignal) {
      offsets.push(offset);
      const s = steps.shift();
      if (s === undefined) return new Promise<TgUpdate[]>((_, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted'))));
      if (s instanceof Error) throw s;
      return s;
    },
  } as unknown as TelegramApi;
  return { api, offsets };
}
const tick = () => new Promise((r) => setTimeout(r, 5));

test('resumes from the stored offset and saves the next one', async () => {
  db.prepare("INSERT INTO telegram_state (key, value) VALUES ('offset', '40')").run();
  const { api, offsets } = fakeApi([[{ update_id: 41 }, { update_id: 42 }]]);
  const seen: number[] = [];
  const p = startPolling({ api, db, onUpdate: (u) => { seen.push(u.update_id); }, log: () => {} });
  await tick();
  await p.stop();
  expect(offsets).toEqual([40, 43]);
  expect(seen).toEqual([41, 42]);
  expect(readOffset(db)).toBe(43);
  expect(p.status().state).toBe('stopped');
});

test('persists the offset before handling: an update that throws is not replayed', async () => {
  const { api, offsets } = fakeApi([[{ update_id: 1 }]]);
  const logs: string[] = [];
  const p = startPolling({ api, db, onUpdate: () => { throw new Error('boom'); }, log: (m) => logs.push(m) });
  await tick();
  await p.stop();
  expect(offsets).toEqual([0, 2]);
  expect(logs.join()).toContain('boom');
});

test('backs off on network errors, then recovers', async () => {
  const waits: number[] = [];
  const { api } = fakeApi([new TelegramError('injoignable', 0), new TelegramError('injoignable', 0), [{ update_id: 1 }]]);
  const seen: number[] = [];
  const p = startPolling({ api, db, onUpdate: (u) => { seen.push(u.update_id); }, log: () => {}, sleep: async (ms) => { waits.push(ms); } });
  await tick();
  expect(p.status()).toMatchObject({ state: 'running', lastError: null });
  await p.stop();
  expect(waits).toEqual([1000, 2000]);
  expect(seen).toEqual([1]);
});

test('honours retry_after on 429', async () => {
  const waits: number[] = [];
  const { api } = fakeApi([new TelegramError('Too Many Requests', 429, 7)]);
  const p = startPolling({ api, db, onUpdate: () => {}, log: () => {}, sleep: async (ms) => { waits.push(ms); } });
  await tick();
  await p.stop();
  expect(waits).toEqual([7000]);
});

test('stops on 401 with a readable error', async () => {
  const { api, offsets } = fakeApi([new TelegramError('Unauthorized', 401)]);
  const p = startPolling({ api, db, onUpdate: () => {}, log: () => {} });
  await tick();
  expect(p.status()).toMatchObject({ state: 'stopped', lastError: expect.stringContaining('TELEGRAM_BOT_TOKEN') });
  expect(offsets).toHaveLength(1);
  await p.stop();
});

test('reports a 409 conflict and retries later', async () => {
  const waits: number[] = [];
  const { api } = fakeApi([new TelegramError('Conflict', 409)]);
  let release!: () => void;
  const p = startPolling({ api, db, onUpdate: () => {}, log: () => {}, sleep: (ms) => { waits.push(ms); return new Promise((r) => { release = r; }); } });
  await tick();
  expect(p.status().state).toBe('conflict');
  expect(waits).toEqual([60_000]);
  release();
  await p.stop();
});

test('stop() aborts the pending getUpdates', async () => {
  const { api } = fakeApi([]);
  const p = startPolling({ api, db, onUpdate: () => {}, log: () => {} });
  await tick();
  await expect(p.stop()).resolves.toBeUndefined();
});
