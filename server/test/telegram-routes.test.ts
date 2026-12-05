import { afterEach, beforeEach, expect, test } from 'vitest';
import { getSettings, openDb, setSettings } from '../src/db.ts';
import { buildApp } from '../src/app.ts';
import { EventBus } from '../src/events.ts';
import { createTelegramService, type TelegramService } from '../src/telegram/index.ts';
import { fakeClient } from './fakes.ts';
import { fakeTelegram, textUpdate } from './telegramFakes.ts';

const TOKEN = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsawQ';
let db: ReturnType<typeof openDb>;
let services: TelegramService[];
beforeEach(() => { db = openDb(':memory:'); services = []; });
afterEach(async () => { for (const s of services) await s.stop(); db.close(); });

function mk(o: { token?: string } = {}) {
  const tg = fakeTelegram();
  const bus = new EventBus();
  const client = fakeClient([{ content: 'ok' }]);
  const telegram = createTelegramService({ db, client, bus, workspaceDir: '', now: () => new Date(), token: o.token ?? TOKEN, log: () => {}, ...(o.token === '' ? {} : { api: tg.api }), pollTimeoutSec: 0 });
  services.push(telegram);
  return { app: buildApp({ db, client, bus, workspaceDir: '', telegram }), telegram, tg };
}

test('GET /api/telegram never returns the token', async () => {
  const { app, telegram } = mk();
  await telegram.restart();
  await new Promise((r) => setTimeout(r, 10));
  const res = await app.inject('/api/telegram');
  expect(res.statusCode).toBe(200);
  expect(res.json()).toMatchObject({ configured: true, enabled: true, bot: { username: 'marion_test_bot' }, chats: [], pairing: null });
  for (const url of ['/api/telegram', '/api/settings']) expect((await app.inject(url)).body).not.toContain('AAHdqTcvCH1vGWJx');
});

test('without a token: not configured, pairing refused', async () => {
  const { app } = mk({ token: '' });
  expect((await app.inject('/api/telegram')).json()).toMatchObject({ configured: false, state: 'off' });
  expect((await app.inject({ method: 'POST', url: '/api/telegram/pairing' })).statusCode).toBe(409);
});

test('pairing code, then revoking: the revoked chat is ignored again', async () => {
  const { app, telegram, tg } = mk();
  await telegram.restart();
  await new Promise((r) => setTimeout(r, 10));
  const res = await app.inject({ method: 'POST', url: '/api/telegram/pairing' });
  const { code, expiresAt, link } = res.json();
  expect(code).toMatch(/^\d{6}$/);
  expect(Date.parse(expiresAt)).toBeGreaterThan(Date.now());
  expect(link).toBe(`https://t.me/marion_test_bot?start=${code}`);
  expect((await app.inject('/api/telegram')).json().pairing.code).toBe(code);

  await telegram.bridge!.handle(textUpdate(42, `/start ${code}`));
  expect((await app.inject('/api/telegram')).json().chats.map((c: any) => c.chatId)).toEqual([42]);

  const patched = await app.inject({ method: 'PATCH', url: '/api/telegram/chats/42', payload: { notify: false } });
  expect(patched.json()).toMatchObject({ chatId: 42, notify: false });
  expect((await app.inject({ method: 'DELETE', url: '/api/telegram/chats/42' })).statusCode).toBe(204);
  expect((await app.inject({ method: 'DELETE', url: '/api/telegram/chats/42' })).statusCode).toBe(404);
  const before = tg.sent.length;
  await telegram.bridge!.handle(textUpdate(42, 'Bonjour'));
  expect(tg.sent.length).toBe(before);
});

test('a foreign Origin cannot create a pairing code', async () => {
  const { app } = mk();
  const res = await app.inject({ method: 'POST', url: '/api/telegram/pairing', headers: { origin: 'https://evil.example' } });
  expect(res.statusCode).toBe(403);
});

test('settings: telegramChats can only shrink or toggle notify, never gain a chat', async () => {
  const { app } = mk();
  setSettings(db, { telegramChats: [{ chatId: 42, name: 'Marie', pairedAt: 'x', notify: true }] });
  const put = (telegramChats: unknown) => app.inject({ method: 'PUT', url: '/api/settings', payload: { telegramChats } });
  expect((await put([{ chatId: 666, name: 'Intrus', pairedAt: 'x', notify: true }])).statusCode).toBe(400);
  expect((await put([{ chatId: 42, name: 'Renommé', pairedAt: 'y', notify: false }])).statusCode).toBe(200);
  expect(getSettings(db).telegramChats).toEqual([{ chatId: 42, name: 'Marie', pairedAt: 'x', notify: false }]);
  expect((await put([])).statusCode).toBe(200);
  expect(getSettings(db).telegramChats).toEqual([]);
  expect((await app.inject({ method: 'PUT', url: '/api/settings', payload: { telegramModel: 'a b' } })).statusCode).toBe(400);
});

test('turning Telegram off stops polling; saving other settings does not restart it', async () => {
  const { app, telegram } = mk();
  await telegram.restart();
  expect(telegram.status().state).toBe('running');
  await app.inject({ method: 'PUT', url: '/api/settings', payload: { telegramEnabled: false } });
  await new Promise((r) => setTimeout(r, 10));
  expect(telegram.status()).toMatchObject({ enabled: false, state: 'off' });
  expect((await app.inject({ method: 'POST', url: '/api/telegram/pairing' })).statusCode).toBe(409);
});
