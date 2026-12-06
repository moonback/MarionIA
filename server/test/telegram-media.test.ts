import { afterEach, beforeEach, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { openDb, recordUsage, setSettings } from '../src/db.ts';
import { EventBus } from '../src/events.ts';
import { createConversation, getConversation, getMessages } from '../src/conversations.ts';
import { createBridge } from '../src/telegram/bridge.ts';
import { Pairing } from '../src/telegram/pairing.ts';
import { DEFAULT_SETTINGS, type ChatRequest, type ContentPart, type LlmClient, type ModelInfo } from '../src/types.ts';
import { fakeClient } from './fakes.ts';
import { callbackUpdate, fakeTelegram, textUpdate } from './telegramFakes.ts';

const ME = 42;
let db: ReturnType<typeof openDb>;
beforeEach(() => {
  db = openDb(':memory:');
  setSettings(db, { telegramChats: [{ chatId: ME, name: 'Marie', pairedAt: 'x', notify: true }] });
});
afterEach(() => db.close());

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]);
const model = (id: string, vision: boolean): ModelInfo => ({ id, name: id, contextLength: 1, promptPrice: 0, completionPrice: 0, vision });

/** fakeClient + a model list + a recorded `complete` (used for transcription). */
function client(o: { vision?: boolean; transcript?: string; turns?: number } = {}) {
  const c = fakeClient(Array.from({ length: o.turns ?? 3 }, () => ({ content: 'Vu.' })));
  const completes: ChatRequest[] = [];
  return Object.assign(c, {
    completes,
    async listModels() { return [model(DEFAULT_SETTINGS.defaultModel, o.vision ?? true)]; }, // the conversation's model must be listed to know it can see images
    async complete(req: ChatRequest) { completes.push(req); return { content: o.transcript ?? '', annotations: [], usage: { promptTokens: 1, completionTokens: 1, cost: 0.01 } }; },
  }) satisfies LlmClient;
}
function setup(c: LlmClient, files: Record<string, Uint8Array> = {}) {
  const tg = fakeTelegram({ files });
  const bridge = createBridge({ db, client: c, bus: new EventBus(), workspaceDir: '', now: () => new Date(), api: tg.api,
    pairing: new Pairing({ db, now: () => new Date() }), log: () => {}, editIntervalMs: 0, albumWaitMs: 20 });
  return { tg, bridge };
}
const convId = () => (db.prepare('SELECT conversation_id AS id FROM telegram_links WHERE chat_id = ?').get(ME) as { id: string }).id;
const userContent = () => getMessages(db, convId()).find((m) => m.role === 'user')!.content as ContentPart[];
const photo = (id: string, size: number) => ({ file_id: id, file_size: size, width: 10, height: 10 });

test('a photo with a caption becomes text + a data: image (largest size that fits)', async () => {
  const { bridge } = setup(client(), { big: new Uint8Array(6 * 1024 * 1024), mid: JPEG });
  await bridge.handle(textUpdate(ME, '', { text: undefined, caption: 'Qu’est-ce que c’est ?', photo: [photo('small', 10), photo('mid', JPEG.byteLength), photo('big', 6 * 1024 * 1024)] }));
  expect(userContent()).toEqual([
    { type: 'text', text: 'Qu’est-ce que c’est ?' },
    { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${Buffer.from(JPEG).toString('base64')}` } },
  ]);
});

test('an album is gathered into one message', async () => {
  const { bridge, tg } = setup(client(), { a: JPEG, b: JPEG, c: JPEG });
  const album = (id: string, caption?: string) => textUpdate(ME, '', { text: undefined, caption, media_group_id: 'g1', photo: [photo(id, JPEG.byteLength)] });
  await Promise.all([bridge.handle(album('a', 'Compare')), bridge.handle(album('b')), bridge.handle(album('c'))]);
  const parts = userContent();
  expect(parts[0]).toEqual({ type: 'text', text: 'Compare' });
  expect(parts.filter((p) => p.type === 'image_url')).toHaveLength(3);
  expect(getMessages(db, convId()).filter((m) => m.role === 'user')).toHaveLength(1);
  expect(tg.screen().filter((t) => t.includes('Je réponds encore'))).toEqual([]);
});

test('images are refused politely when the model cannot see them', async () => {
  const c = client({ vision: false });
  const { bridge, tg } = setup(c, { a: JPEG });
  await bridge.handle(textUpdate(ME, '', { text: undefined, photo: [photo('a', JPEG.byteLength)] }));
  expect(tg.screen()[0]).toContain('ne lit pas les images');
  expect(c.calls).toBe(0);
});

test('documents are extracted into a <fichier> block; unknown types are refused', async () => {
  const docx = readFileSync(new URL('../../web/test/fixtures/note.docx', import.meta.url));
  const { bridge, tg } = setup(client(), { d: docx, t: new TextEncoder().encode('a,b\n1,2'), x: new Uint8Array(3) });
  await bridge.handle(textUpdate(ME, '', { text: undefined, caption: 'Résume', document: { file_id: 'd', file_name: 'note.docx', file_size: docx.byteLength } }));
  const parts = userContent();
  expect(parts[0]).toEqual({ type: 'text', text: 'Résume' });
  expect((parts[1] as { text: string }).text).toMatch(/^<fichier nom="note\.docx">\n[\s\S]+\n<\/fichier>$/);

  await bridge.handle(textUpdate(ME, '', { text: undefined, document: { file_id: 'x', file_name: 'jeu.exe', file_size: 3 } }));
  expect(tg.screen().at(-1)).toBe('Je ne sais pas lire « jeu.exe » : envoie un PDF, un DOCX ou un fichier texte.');
  await bridge.handle(textUpdate(ME, '', { text: undefined, document: { file_id: 't', file_name: 'gros.csv', file_size: 11 * 1024 * 1024 } }));
  expect(tg.screen().at(-1)).toContain('trop volumineux');
});

test('an image sent as a file is treated as an image', async () => {
  const { bridge } = setup(client(), { p: JPEG });
  await bridge.handle(textUpdate(ME, '', { text: undefined, document: { file_id: 'p', file_name: 'a.png', mime_type: 'image/png', file_size: JPEG.byteLength } }));
  expect(userContent()).toEqual([{ type: 'image_url', image_url: { url: `data:image/png;base64,${Buffer.from(JPEG).toString('base64')}` } }]);
});

test('voice messages: off by default, then transcribed, shown and answered', async () => {
  const voice = { voice: { file_id: 'v', duration: 4, mime_type: 'audio/ogg' }, text: undefined };
  const c = client({ transcript: 'Rappelle-moi d’appeler Paul' });
  const { bridge, tg } = setup(c, { v: new Uint8Array([79, 103, 103, 83]) });
  await bridge.handle(textUpdate(ME, '', voice));
  expect(tg.screen()[0]).toContain('ne sont pas activés');
  expect(c.completes).toHaveLength(0);

  setSettings(db, { telegramTranscriptionModel: 'google/audio-model' });
  await bridge.handle(textUpdate(ME, '', voice));
  const req = c.completes[0] as any;
  expect(req.model).toBe('google/audio-model');
  expect(req.messages[0].content[1]).toEqual({ type: 'input_audio', input_audio: { data: 'T2dnUw==', format: 'ogg' } });
  expect(tg.screen()).toContain('🎤 <blockquote>Rappelle-moi d’appeler Paul</blockquote>');
  expect(getMessages(db, convId()).map((m) => m.content)).toEqual(['Rappelle-moi d’appeler Paul', 'Vu.']);
  // The transcription is billed to the conversation, under its own model.
  expect(db.prepare("SELECT conversation_id AS c, cost FROM usage WHERE model = 'google/audio-model'").all()).toEqual([{ c: convId(), cost: 0.01 }]);

  await bridge.handle(textUpdate(ME, '', { voice: { file_id: 'v', duration: 600 }, text: undefined }));
  expect(tg.screen().at(-1)).toBe('Message vocal trop long (2 min maximum).');
});

test('no transcription once the daily cap is reached', async () => {
  setSettings(db, { telegramTranscriptionModel: 'google/audio-model', dailyCostCap: 0.1 });
  recordUsage(db, { conversationId: null, model: 'm', promptTokens: 1, completionTokens: 1, cost: 0.2 });
  const c = client({ transcript: 'x' });
  const { bridge, tg } = setup(c, { v: new Uint8Array(4) });
  await bridge.handle(textUpdate(ME, '', { voice: { file_id: 'v', duration: 3 }, text: undefined }));
  expect(c.completes).toHaveLength(0);
  expect(tg.screen()[0]).toContain('Plafond de coût du jour atteint');
});

test('download failures are reported', async () => {
  const { bridge, tg } = setup(client(), {});
  await bridge.handle(textUpdate(ME, '', { text: undefined, photo: [photo('absent', 10)] }));
  expect(tg.screen()[0]).toMatch(/^⚠️ /);
});

test('"Continuer ici" links a job conversation to the chat', async () => {
  const job = createConversation(db, { kind: 'job', model: 'anthropic/claude-sonnet-5.5', title: 'Briefing' });
  const { bridge, tg } = setup(client());
  await bridge.handle(callbackUpdate(ME, `job:${job.id}`));
  expect(getConversation(db, job.id)).toMatchObject({ kind: 'chat', channel: 'telegram' });
  expect(tg.screen()).toEqual(['On reprend « Briefing » : je t’écoute.']);
  await bridge.handle(textUpdate(ME, 'Et demain ?'));
  expect(convId()).toBe(job.id);
  expect(getMessages(db, job.id).map((m) => m.content)).toEqual(['Et demain ?', 'Vu.']);

  await bridge.handle(callbackUpdate(7, `job:${job.id}`)); // not paired
  await bridge.handle(callbackUpdate(ME, `job:${crypto.randomUUID()}`)); // unknown
  expect(tg.sent.filter((s) => s.method === 'answerCallbackQuery').map((s) => s.text)).toEqual(['Conversation reprise', 'Conversation introuvable.', 'Conversation introuvable.']);
});
