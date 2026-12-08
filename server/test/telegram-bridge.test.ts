import { afterEach, beforeEach, expect, test } from 'vitest';
import { getSettings, openDb, recordUsage, setSettings } from '../src/db.ts';
import { EventBus } from '../src/events.ts';
import { getConversation, getMessages } from '../src/conversations.ts';
import { createBridge } from '../src/telegram/bridge.ts';
import { Pairing } from '../src/telegram/pairing.ts';
import { DEFAULT_SETTINGS, type ChatRequest, type LlmClient, type TurnResult } from '../src/types.ts';
import { fakeClient } from './fakes.ts';
import { callbackUpdate, fakeTelegram, textUpdate } from './telegramFakes.ts';

let db: ReturnType<typeof openDb>;
let bus: EventBus;
beforeEach(() => { db = openDb(':memory:'); bus = new EventBus(); });
afterEach(() => db.close());

const ME = 42;
const paired = () => setSettings(db, { telegramChats: [{ chatId: ME, name: 'Marie', pairedAt: 'x', notify: true }] });
function setup(client: LlmClient = fakeClient([{ content: 'Bonjour **Marie**' }], { complete: 'Salutations' }), tg = fakeTelegram()) {
  const pairing = new Pairing({ db, now: () => new Date(), makeCode: () => '123456' });
  const logs: string[] = [];
  const bridge = createBridge({ db, client, bus, workspaceDir: '', now: () => new Date(), api: tg.api, pairing, log: (m) => logs.push(m), editIntervalMs: 0 });
  return { bridge, pairing, tg, logs, client };
}
const link = () => (db.prepare('SELECT conversation_id AS id FROM telegram_links WHERE chat_id = ?').get(ME) as { id: string } | undefined)?.id;

test('ignores updates from unknown chats: no reply, no model call', async () => {
  const { bridge, tg, client } = setup();
  await bridge.handle(textUpdate(7, 'Bonjour'));
  await bridge.handle(textUpdate(7, '/aide'));
  await bridge.handle(textUpdate(7, '/start 123456')); // no code pending
  expect(tg.sent).toEqual([]);
  expect((client as any).calls).toBe(0);
});

test('rejects groups and bots, even paired ids', async () => {
  paired();
  const { bridge, tg } = setup();
  await bridge.handle({ update_id: 1, message: { message_id: 1, chat: { id: ME, type: 'group' }, text: 'Salut' } });
  await bridge.handle({ update_id: 2, message: { message_id: 2, chat: { id: ME, type: 'private' }, from: { id: 9, is_bot: true }, text: 'Salut' } });
  expect(tg.sent).toEqual([]);
});

test('pairs with a valid /start code', async () => {
  const { bridge, pairing, tg } = setup();
  pairing.create();
  await bridge.handle(textUpdate(ME, '/start 000000'));
  expect(tg.screen()).toEqual(['Code incorrect.']);
  await bridge.handle(textUpdate(ME, '/start 123456'));
  expect(tg.screen()[1]).toContain('Appairage réussi');
  expect(getSettings(db).telegramChats.map((c) => c.chatId)).toEqual([ME]);
});

test('replies with the model answer in a linked telegram conversation', async () => {
  paired();
  const events: string[] = [];
  bus.subscribe((e) => events.push(e.type));
  const { bridge, tg } = setup();
  await bridge.handle(textUpdate(ME, 'Salut Marion'));
  const id = link()!;
  const conv = getConversation(db, id)!;
  expect(conv).toMatchObject({ channel: 'telegram', kind: 'chat', title: 'Salutations', model: DEFAULT_SETTINGS.defaultModel });
  expect(getMessages(db, id).map((m) => [m.role, m.content])).toEqual([['user', 'Salut Marion'], ['assistant', 'Bonjour **Marie**']]);
  expect(tg.screen()).toEqual(['Bonjour <b>Marie</b>']);
  expect(tg.sent.some((s) => s.method === 'sendChatAction')).toBe(true);
  expect(events).toContain('conversation_updated');
  // The next message continues the same conversation.
  await bridge.handle(textUpdate(ME, 'Et toi ?'));
  expect(link()).toBe(id);
});

test('uses the Telegram model when set', async () => {
  paired();
  setSettings(db, { telegramModel: 'openai/gpt-mini' });
  const { bridge, client } = setup();
  await bridge.handle(textUpdate(ME, 'Salut'));
  expect((client as any).requests[0].model).toBe('openai/gpt-mini');
});

test('/nouveau links a fresh conversation', async () => {
  paired();
  const { bridge, tg } = setup(fakeClient([{ content: 'a' }, { content: 'b' }]));
  await bridge.handle(textUpdate(ME, 'Un'));
  const first = link();
  await bridge.handle(textUpdate(ME, '/nouveau'));
  expect(tg.screen().at(-1)).toBe('Nouvelle conversation ✨');
  expect(link()).not.toBe(first);
  expect(getMessages(db, link()!)).toEqual([]);
});

test('refuses to run when the daily cap is reached', async () => {
  paired();
  setSettings(db, { dailyCostCap: 0.5 });
  recordUsage(db, { conversationId: null, model: 'm', promptTokens: 1, completionTokens: 1, cost: 0.6 });
  const { bridge, tg, client } = setup();
  await bridge.handle(textUpdate(ME, 'Salut'));
  expect((client as any).calls).toBe(0);
  expect(tg.screen()[0]).toContain('Plafond de coût du jour atteint (0.60 $ / 0.50 $)');
  await bridge.handle(textUpdate(ME, '/cout'));
  expect(tg.screen()[1]).toBe('Dépense du jour : 0.60 $ sur un plafond de 0.50 $.');
});

/** A model that streams a little, then waits until aborted. */
function hangingClient(): LlmClient & { started: Promise<void> } {
  let started!: () => void;
  const p = new Promise<void>((r) => { started = r; });
  return {
    started: p,
    async streamTurn(_req: ChatRequest, onDelta: (t: string) => void, signal?: AbortSignal): Promise<TurnResult> {
      onDelta('Je commence');
      started();
      return new Promise((_, reject) => signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
    },
    async complete() { return { content: '', annotations: [], usage: { promptTokens: 0, completionTokens: 0, cost: 0 } }; },
    async listModels() { return []; },
  };
}

test('a second message during a run gets the busy reply; /stop aborts the run', async () => {
  paired();
  const client = hangingClient();
  const { bridge, tg } = setup(client);
  const run = bridge.handle(textUpdate(ME, 'Raconte une longue histoire'));
  await client.started;
  expect(bridge.busy(ME)).toBe(true);
  await bridge.handle(textUpdate(ME, 'Autre chose'));
  expect(tg.screen()).toContain('Je réponds encore au message précédent (/stop pour l’interrompre).');
  await bridge.handle(textUpdate(ME, '/stop'));
  await run;
  expect(bridge.busy(ME)).toBe(false);
  expect(tg.screen().find((t) => t.startsWith('Je commence'))).toBe('Je commence\n\n⏹️ Interrompu.');
  expect(getMessages(db, link()!).map((m) => m.content)).toEqual(['Raconte une longue histoire']); // the second message was not queued
});

test('recreates the conversation if it was deleted from the web', async () => {
  paired();
  const { bridge } = setup(fakeClient([{ content: 'a' }, { content: 'b' }]));
  await bridge.handle(textUpdate(ME, 'Un'));
  const first = link()!;
  db.prepare('DELETE FROM conversations WHERE id = ?').run(first);
  await bridge.handle(textUpdate(ME, 'Deux'));
  expect(link()).not.toBe(first);
  expect(getMessages(db, link()!).map((m) => m.content)).toEqual(['Deux', 'b']);
});

test('tool calls show in one activity message, and errors are readable', async () => {
  paired();
  const call = { id: 'c1', type: 'function' as const, function: { name: 'task_list', arguments: '{}' } };
  const { bridge, tg } = setup(fakeClient([{ content: 'Je regarde.', toolCalls: [call] }, { content: 'Rien à faire.' }]));
  await bridge.handle(textUpdate(ME, 'Mes tâches ?'));
  expect(tg.screen()).toEqual(['Je regarde.', '✅ task_list', 'Rien à faire.']);

  const { bridge: b2, tg: tg2 } = setup(fakeClient([], { streamError: new Error('OpenRouter 402: crédit insuffisant') }));
  await b2.handle(textUpdate(ME, 'Salut'));
  expect(tg2.screen()).toEqual(['⚠️ OpenRouter 402: crédit insuffisant']);
});

test('falls back to plain text when Telegram refuses the HTML', async () => {
  paired();
  const { bridge, tg } = setup(fakeClient([{ content: 'Bonjour **Marie**' }]), fakeTelegram({ failHtml: true }));
  await bridge.handle(textUpdate(ME, 'Salut'));
  expect(tg.screen()).toEqual(['Bonjour **Marie**']);
});

test('/menu and /start display the interactive dashboard', async () => {
  paired();
  const { bridge, tg } = setup();
  await bridge.handle(textUpdate(ME, '/menu'));
  const menu = tg.sent.at(-1)!;
  expect(menu.text).toContain('Centre de contrôle');
  expect(menu.keyboard?.flat().map((b) => b.callback_data)).toEqual([
    'menu:new', 'menu:recent', 'menu:status', 'menu:cost', 'menu:stop', 'menu:help',
  ]);
  await bridge.handle(textUpdate(ME, '/start'));
  expect(tg.sent.at(-1)?.keyboard?.[0][0].callback_data).toBe('menu:new');
});

test('menu callbacks create and select conversations, and show recent conversations', async () => {
  paired();
  const { bridge, tg } = setup();
  await bridge.handle(textUpdate(ME, '/menu'));
  const first = link();
  await bridge.handle(callbackUpdate(ME, 'menu:new'));
  expect(link()).not.toBe(first);
  expect(tg.sent.at(-2)?.method).toBe('editMessageText');
  expect(tg.sent.at(-2)?.text).toContain('Nouvelle conversation créée');

  await bridge.handle(textUpdate(ME, 'bonjour'));
  const active = link()!;
  await bridge.handle(textUpdate(ME, '/menu'));
  await bridge.handle(callbackUpdate(ME, 'menu:recent'));
  const recent = tg.sent.at(-2)!;
  expect(recent.text).toContain('Conversations récentes');
  expect(recent.keyboard?.flat().some((b) => b.callback_data === `menu:open:${active}`)).toBe(true);
  await bridge.handle(callbackUpdate(ME, `menu:open:${active}`));
  expect(tg.sent.at(-2)?.text).toContain('Conversation active');
});

test('menu exposes status, spending and stop actions, and rejects foreign callbacks', async () => {
  paired();
  const { bridge, tg } = setup();
  await bridge.handle(textUpdate(ME, '/menu'));
  await bridge.handle(callbackUpdate(ME, 'menu:status'));
  expect(tg.sent.at(-2)?.text).toContain('État de MarionIA');
  await bridge.handle(callbackUpdate(ME, 'menu:cost'));
  expect(tg.sent.at(-2)?.text).toContain('Dépenses du jour');
  const before = tg.sent.filter((s) => s.method === 'editMessageText').length;
  await bridge.handle(callbackUpdate(ME, 'menu:status', 7));
  expect(tg.sent.filter((s) => s.method === 'editMessageText')).toHaveLength(before);
  expect(tg.sent.at(-1)?.text).toContain('Action non autorisée.');
});

test('unknown commands get a hint', async () => {
  paired();
  const { bridge, tg } = setup();
  await bridge.handle(textUpdate(ME, '/xyz'));
  expect(tg.screen()).toEqual(['Commande inconnue. /aide pour la liste.']);
});
