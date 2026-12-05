import { afterEach, beforeEach, expect, test } from 'vitest';
import { openDb, setSettings } from '../src/db.ts';
import { EventBus } from '../src/events.ts';
import { getMessages } from '../src/conversations.ts';
import { createBridge } from '../src/telegram/bridge.ts';
import { Pairing } from '../src/telegram/pairing.ts';
import { registry } from '../src/tools/index.ts';
import type { ToolDef } from '../src/types.ts';
import { fakeClient } from './fakes.ts';
import { callbackUpdate, fakeTelegram, textUpdate } from './telegramFakes.ts';

const ME = 42;
let db: ReturnType<typeof openDb>;
let ran: unknown[];
const echo: ToolDef = { name: 'tg_echo_test', description: '', parameters: {}, autonomousSafe: true, async run(a) { ran.push(a); return 'fait'; } };
beforeEach(() => {
  db = openDb(':memory:');
  ran = [];
  registry.push(echo);
  setSettings(db, { telegramChats: [{ chatId: ME, name: 'Marie', pairedAt: 'x', notify: true }, { chatId: 7, name: 'Autre', pairedAt: 'x', notify: true }], confirmTools: ['tg_echo_test' as any] });
});
afterEach(() => { registry.splice(registry.indexOf(echo), 1); db.close(); });

function setup(approvalTimeoutMs = 60_000) {
  const tg = fakeTelegram();
  const call = { id: 'c1', type: 'function' as const, function: { name: 'tg_echo_test', arguments: '{"x":1}' } };
  const client = fakeClient([{ toolCalls: [call] }, { content: 'Terminé.' }]);
  const bridge = createBridge({
    db, client, bus: new EventBus(), workspaceDir: '', now: () => new Date(), api: tg.api,
    pairing: new Pairing({ db, now: () => new Date() }), log: () => {}, editIntervalMs: 0, approvalTimeoutMs,
  });
  return { tg, bridge, client };
}
const until = async (cond: () => boolean) => { for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 2)); };
const prompt = (tg: ReturnType<typeof fakeTelegram>) => tg.sent.find((s) => s.keyboard?.length);
const tokenOf = (tg: ReturnType<typeof fakeTelegram>, ok: boolean) => prompt(tg)!.keyboard![0][ok ? 0 : 1].callback_data;
const toolResult = () => getMessages(db, (db.prepare('SELECT conversation_id AS id FROM telegram_links').get() as { id: string }).id).find((m) => m.role === 'tool')?.content;

test('the approve button runs the tool', async () => {
  const { tg, bridge } = setup();
  const run = bridge.handle(textUpdate(ME, 'Vas-y'));
  await until(() => !!prompt(tg));
  expect(prompt(tg)!.text).toContain('<b>tg_echo_test</b>');
  expect(prompt(tg)!.text).toContain('"x": 1');
  const data = tokenOf(tg, true);
  expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
  await bridge.handle(callbackUpdate(ME, data));
  await run;
  expect(ran).toEqual([{ x: 1 }]);
  expect(tg.screen()).toContain(`${prompt(tg)!.text}\n✅ Approuvé.`);
  expect(tg.sent.find((s) => s.method === 'answerCallbackQuery')!.text).toBe('Approuvé');
  expect(tg.screen().at(-1)).toBe('Terminé.');
});

test('the refuse button does not run it and the model is told', async () => {
  const { tg, bridge } = setup();
  const run = bridge.handle(textUpdate(ME, 'Vas-y'));
  await until(() => !!prompt(tg));
  await bridge.handle(callbackUpdate(ME, tokenOf(tg, false)));
  await run;
  expect(ran).toEqual([]);
  expect(toolResult()).toContain('Refusé');
});

test('a callback from another chat, a forged or a reused token is ignored', async () => {
  const { tg, bridge } = setup();
  const run = bridge.handle(textUpdate(ME, 'Vas-y'));
  await until(() => !!prompt(tg));
  const data = tokenOf(tg, true);
  await bridge.handle(callbackUpdate(7, data));          // other paired chat
  await bridge.handle(callbackUpdate(ME, data, 7));      // forged sender
  await bridge.handle(callbackUpdate(ME, 'ap:inconnu:1'));
  expect(ran).toEqual([]);
  expect(bridge.busy(ME)).toBe(true);
  await bridge.handle(callbackUpdate(ME, tokenOf(tg, false)));
  await bridge.handle(callbackUpdate(ME, data));         // double click after the decision
  await run;
  expect(ran).toEqual([]);
  expect(tg.sent.filter((s) => s.method === 'answerCallbackQuery').map((s) => s.text)).toEqual(['Action expirée.', 'Action expirée.', 'Action expirée.', 'Refusé', 'Action expirée.']);
});

test('no answer in time counts as a refusal', async () => {
  const { tg, bridge } = setup(20);
  await bridge.handle(textUpdate(ME, 'Vas-y'));
  expect(ran).toEqual([]);
  expect(toolResult()).toContain('Refusé');
  expect(tg.screen().some((t) => t.endsWith('⌛ Expiré : refusé.'))).toBe(true);
});

test('/stop refuses the pending approval', async () => {
  const { tg, bridge } = setup();
  const run = bridge.handle(textUpdate(ME, 'Vas-y'));
  await until(() => !!prompt(tg));
  await bridge.handle(textUpdate(ME, '/stop'));
  await run;
  expect(ran).toEqual([]);
  expect(tg.screen().some((t) => t.endsWith('⏹️ Annulé : refusé.'))).toBe(true);
  expect(bridge.busy(ME)).toBe(false);
});
