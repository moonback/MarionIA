import { expect, test } from 'vitest';
import { createTelegramApi, redact, TelegramError } from '../src/telegram/api.ts';
import { openDb } from '../src/db.ts';
import { createConversation, getConversation } from '../src/conversations.ts';

const TOKEN = '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsawQ';
type Call = { url: string; body: any };
const fakeFetch = (respond: (c: Call) => Response | Promise<Response>) => {
  const calls: Call[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    const c = { url: String(url), body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c);
    return respond(c);
  }) as unknown as typeof fetch;
  return { f, calls };
};
const json = (b: object, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });

test('getUpdates sends offset, timeout and the allowed update types', async () => {
  const { f, calls } = fakeFetch(() => json({ ok: true, result: [{ update_id: 7 }] }));
  const api = createTelegramApi({ token: TOKEN, fetch: f });
  expect(await api.getUpdates(5, 50)).toEqual([{ update_id: 7 }]);
  expect(calls[0].url).toBe(`https://api.telegram.org/bot${TOKEN}/getUpdates`);
  expect(calls[0].body).toEqual({ offset: 5, timeout: 50, allowed_updates: ['message', 'callback_query'] });
});

test('registers the native Telegram command menu', async () => {
  const { f, calls } = fakeFetch(() => json({ ok: true, result: true }));
  await createTelegramApi({ token: TOKEN, fetch: f }).setMyCommands([
    { command: 'menu', description: 'Ouvrir le menu interactif' },
    { command: 'stop', description: 'Interrompre la réponse en cours' },
  ]);
  expect(calls[0].url).toBe(`https://api.telegram.org/bot${TOKEN}/setMyCommands`);
  expect(calls[0].body.commands).toEqual([
    { command: 'menu', description: 'Ouvrir le menu interactif' },
    { command: 'stop', description: 'Interrompre la réponse en cours' },
  ]);
});

test('ok:false becomes a TelegramError with retry_after', async () => {
  const { f } = fakeFetch(() => json({ ok: false, error_code: 429, description: 'Too Many Requests: retry after 3', parameters: { retry_after: 3 } }, 429));
  const err = await createTelegramApi({ token: TOKEN, fetch: f }).sendMessage(1, 'x').catch((e) => e);
  expect(err).toBeInstanceOf(TelegramError);
  expect(err).toMatchObject({ code: 429, retryAfter: 3 });
});

test('redacts the token from errors', async () => {
  const { f } = fakeFetch((c) => { throw new Error(`connect ECONNREFUSED ${c.url}`); });
  const err: Error = await createTelegramApi({ token: TOKEN, fetch: f }).getMe().catch((e) => e);
  expect(err.message).toContain('Telegram injoignable');
  expect(err.message).not.toContain(TOKEN);
  expect(err.message).not.toContain('AAHdqTcvCH1vGWJx');
  expect(redact(`https://api.telegram.org/bot${TOKEN}/getMe`, '')).not.toContain(TOKEN);
});

test('sendMessage asks for HTML and an inline keyboard when given', async () => {
  const { f, calls } = fakeFetch(() => json({ ok: true, result: { message_id: 9 } }));
  const api = createTelegramApi({ token: TOKEN, fetch: f });
  expect(await api.sendMessage(42, '<b>x</b>', { html: true, keyboard: [[{ text: 'OK', callback_data: 'a' }]] })).toEqual({ message_id: 9 });
  expect(calls[0].body).toMatchObject({ chat_id: 42, parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: 'OK', callback_data: 'a' }]] } });
});

test('editing with unchanged text is not an error', async () => {
  const { f } = fakeFetch(() => json({ ok: false, error_code: 400, description: 'Bad Request: message is not modified' }, 400));
  await expect(createTelegramApi({ token: TOKEN, fetch: f }).editMessageText(1, 2, 'x')).resolves.toBeUndefined();
});

test('downloadFile refuses files over the limit', async () => {
  const { f, calls } = fakeFetch(() => new Response(new Uint8Array(100)));
  const api = createTelegramApi({ token: TOKEN, fetch: f });
  expect((await api.downloadFile('photos/a.jpg', 1000)).byteLength).toBe(100);
  expect(calls[0].url).toBe(`https://api.telegram.org/file/bot${TOKEN}/photos/a.jpg`);
  await expect(api.downloadFile('photos/a.jpg', 50)).rejects.toThrow('trop volumineux');
});

test('conversations default to the web channel; telegram ones keep theirs', () => {
  const db = openDb(':memory:');
  const web = createConversation(db, { kind: 'chat', model: 'm' });
  const tg = createConversation(db, { kind: 'chat', model: 'm', channel: 'telegram' });
  expect(getConversation(db, web.id)!.channel).toBe('web');
  expect(getConversation(db, tg.id)!.channel).toBe('telegram');
});
