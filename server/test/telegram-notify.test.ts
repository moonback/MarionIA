import { afterEach, beforeEach, expect, test } from 'vitest';
import { openDb, setSettings } from '../src/db.ts';
import { EventBus } from '../src/events.ts';
import { createConversation } from '../src/conversations.ts';
import { notify } from '../src/tools/notify.ts';
import { forwardNotifications } from '../src/telegram/notifications.ts';
import { createTelegramService } from '../src/telegram/index.ts';
import { buildToolset, registry } from '../src/tools/index.ts';
import type { Bridge } from '../src/telegram/bridge.ts';
import type { ToolCtx } from '../src/types.ts';
import { fakeClient } from './fakes.ts';
import { fakeTelegram } from './telegramFakes.ts';

let db: ReturnType<typeof openDb>;
let bus: EventBus;
beforeEach(() => {
  db = openDb(':memory:');
  bus = new EventBus();
  setSettings(db, { telegramChats: [{ chatId: 1, name: 'Oui', pairedAt: 'x', notify: true }, { chatId: 2, name: 'Non', pairedAt: 'x', notify: false }] });
});
afterEach(() => db.close());
const tick = () => new Promise((r) => setTimeout(r, 5));
const bridge = (active: Record<number, string> = {}) => ({ activeConversation: (id: number) => active[id] ?? null }) as unknown as Bridge;

test('forwards notifications only to chats with notify on, escaped', async () => {
  const tg = fakeTelegram();
  const off = forwardNotifications({ db, bus, api: tg.api, bridge: bridge(), log: () => {} });
  notify(db, bus, { title: 'Rappel <x>', body: 'Appeler Paul & Léa' });
  await tick();
  expect(tg.sent).toEqual([{ method: 'sendMessage', chatId: 1, text: '🔔 <b>Rappel &lt;x&gt;</b>\nAppeler Paul &amp; Léa', html: true, keyboard: undefined }]);
  off();
  notify(db, bus, { title: 'Après', body: 'rien' });
  await tick();
  expect(tg.sent).toHaveLength(1);
});

test('job results carry a "Continuer ici" button', async () => {
  const tg = fakeTelegram();
  forwardNotifications({ db, bus, api: tg.api, bridge: bridge(), log: () => {} });
  const job = createConversation(db, { kind: 'job', model: 'm', title: 'Briefing' });
  notify(db, bus, { title: 'Briefing', body: 'Beau temps.', conversationId: job.id });
  await tick();
  expect(tg.sent[0].keyboard).toEqual([[{ text: '💬 Continuer ici', callback_data: `job:${job.id}` }]]);
  expect(Buffer.byteLength(`job:${job.id}`)).toBeLessThanOrEqual(64);
});

test('no echo for the conversation the chat is waiting for', async () => {
  const tg = fakeTelegram();
  const conv = createConversation(db, { kind: 'chat', model: 'm', channel: 'telegram' });
  forwardNotifications({ db, bus, api: tg.api, bridge: bridge({ 1: conv.id }), log: () => {} });
  notify(db, bus, { title: 'Pendant', body: 'x', conversationId: conv.id });
  notify(db, bus, { title: 'Ailleurs', body: 'y' });
  await tick();
  expect(tg.sent.map((s) => s.text)).toEqual(['🔔 <b>Ailleurs</b>\ny']);
});

test('beyond the per-minute limit, the rest is summed up once', async () => {
  const tg = fakeTelegram();
  forwardNotifications({ db, bus, api: tg.api, bridge: bridge(), log: () => {}, perMinute: 2, windowMs: 20 });
  for (let i = 1; i <= 5; i++) notify(db, bus, { title: `N${i}`, body: 'b' });
  await new Promise((r) => setTimeout(r, 40));
  expect(tg.sent.map((s) => s.text)).toEqual(['🔔 <b>N1</b>\nb', '🔔 <b>N2</b>\nb', '🔔 3 autres notifications :\n• N3\n• N4\n• N5']);
});

test('telegram_send exists only while the bot runs, and reaches notify chats', async () => {
  const tool = registry.find((t) => t.name === 'telegram_send')!;
  expect(buildToolset('autonomous').some((t) => t.name === 'telegram_send')).toBe(false);
  const tg = fakeTelegram();
  const service = createTelegramService({ db, client: fakeClient([]), bus, workspaceDir: '', now: () => new Date(), token: 'x', api: tg.api, log: () => {} });
  await service.restart();
  try {
    expect(buildToolset('autonomous').some((t) => t.name === 'telegram_send')).toBe(true);
    const ctx = {} as ToolCtx;
    expect(await tool.run({ text: 'Briefing **du jour**' }, ctx)).toBe('Message envoyé sur Telegram (1 discussion).');
    expect(tg.sent.filter((s) => s.method === 'sendMessage')).toEqual([{ method: 'sendMessage', chatId: 1, text: 'Briefing <b>du jour</b>', html: true, keyboard: undefined }]);
    await expect(tool.run({ text: 'x'.repeat(4001) }, ctx)).rejects.toThrow('trop long');
    setSettings(db, { telegramChats: [] });
    await expect(tool.run({ text: 'x' }, ctx)).rejects.toThrow('Aucune discussion');
  } finally {
    await service.stop();
  }
  expect(buildToolset('interactive').some((t) => t.name === 'telegram_send')).toBe(false);
});
