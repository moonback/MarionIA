import { afterEach, beforeEach, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, setSettings } from '../src/db.ts';
import { createConversation } from '../src/conversations.ts';
import { EventBus } from '../src/events.ts';
import { imagePromptOf, imageTools, parseImageSuggestions } from '../src/tools/image.ts';
import { createOpenRouterClient } from '../src/openrouter.ts';
import { buildApp } from '../src/app.ts';
import type { LlmClient, ToolCtx } from '../src/types.ts';
import { fakeClient } from './fakes.ts';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const dataUrl = `data:image/png;base64,${PNG.toString('base64')}`;
const tool = imageTools[0];
let db: ReturnType<typeof openDb>;
let workspaceDir: string;
beforeEach(() => { db = openDb(':memory:'); workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'marion-img-')); });
afterEach(() => { db.close(); fs.rmSync(workspaceDir, { recursive: true, force: true }); });

function imageClient(reply: string, cost = 0.04): LlmClient {
  return { ...fakeClient([]), async generateImage() { return { dataUrl: reply, usage: { promptTokens: 1, completionTokens: 2, cost } }; } };
}
function ctxWith(client: LlmClient): ToolCtx {
  const conv = createConversation(db, { kind: 'chat', model: 'm', channel: 'web' });
  return { db, client, mode: 'interactive', conversationId: conv.id, bus: new EventBus(), workspaceDir, now: () => new Date() };
}

test('generate_image refuses to run while no image model is configured', async () => {
  await expect(tool.run({ prompt: 'un chat' }, ctxWith(imageClient(dataUrl)))).rejects.toThrow('Aucun modèle');
});

test('generate_image saves the picture under images/, returns only its path and records the cost', async () => {
  setSettings(db, { imageModel: 'google/gemini-2.5-flash-image' });
  const r = await tool.run({ prompt: 'un chat' }, ctxWith(imageClient(dataUrl))) as { path: string };
  expect(r.path).toMatch(/^images\/.+\.png$/);
  expect(fs.readFileSync(path.join(workspaceDir, r.path))).toEqual(PNG);
  expect(db.prepare('SELECT model, cost FROM usage').all()).toEqual([{ model: 'google/gemini-2.5-flash-image', cost: 0.04 }]);
});

test('generate_image rejects a reply that is not an inline image', async () => {
  setSettings(db, { imageModel: 'm' });
  await expect(tool.run({ prompt: 'x' }, ctxWith(imageClient('https://example.test/a.png')))).rejects.toThrow('format inattendu');
});

test('imagePromptOf reads the prompt of an image= message and nothing else', () => {
  expect(imagePromptOf('image=un chat astronaute sur la lune')).toBe('un chat astronaute sur la lune');
  expect(imagePromptOf('  image=  un chat  ')).toBe('un chat');
  expect(imagePromptOf('image=un chat\nen couleurs')).toBe('un chat\nen couleurs');
  expect(imagePromptOf('image=')).toBeNull();
  expect(imagePromptOf('image=   ')).toBeNull();
  expect(imagePromptOf('une image=x')).toBeNull();
  expect(imagePromptOf('Peux-tu faire image=x ?')).toBeNull();
  expect(imagePromptOf('bonjour')).toBeNull();
});

test('parseImageSuggestions keeps up to three distinct, non-empty ideas from the reply', () => {
  expect(parseImageSuggestions('["un chat", " un chat ", "un renard", "", "un hibou", "une baleine"]')).toEqual(['un chat', 'un renard', 'un hibou']);
  expect(parseImageSuggestions('Voici : ["a", "b"] !')).toEqual(['a', 'b']);
  expect(parseImageSuggestions('pas de liste')).toEqual([]);
  expect(parseImageSuggestions('["ok", 3, null]')).toEqual(['ok']);
  expect(parseImageSuggestions('[pas du json]')).toEqual([]);
});

test('an image= message generates the picture in the conversation, without a model turn', async () => {
  setSettings(db, { imageModel: 'google/gemini-2.5-flash-image' });
  const client: LlmClient = { ...fakeClient([]), async generateImage() { return { dataUrl, usage: { promptTokens: 1, completionTokens: 2, cost: 0.04 } }; } };
  const app = buildApp({ db, client, bus: new EventBus(), workspaceDir });
  const { id } = (await app.inject({ method: 'POST', url: '/api/conversations', payload: {} })).json();
  const res = await app.inject({ method: 'POST', url: `/api/conversations/${id}/messages`, payload: { content: 'image=un chat astronaute' } });
  const events = res.body.split('\n\n').filter(Boolean).map((l) => JSON.parse(l.slice(6)));
  expect(events.some((e) => e.type === 'delta')).toBe(false);
  expect(events.find((e) => e.type === 'tool_call')).toMatchObject({ name: 'generate_image', args: { prompt: 'un chat astronaute' } });
  const result = events.find((e) => e.type === 'tool_result');
  expect(result).toMatchObject({ name: 'generate_image', isError: false });
  expect(JSON.parse(result.result).path).toMatch(/^images\/.+\.png$/);
  const messages = (await app.inject(`/api/conversations/${id}`)).json().messages;
  expect(messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant', 'tool']);
});

test('OpenRouter generateImage asks for image output and reads message.images', async () => {
  const bodies: any[] = [];
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ choices: [{ message: { images: [{ type: 'image_url', image_url: { url: dataUrl } }] } }], usage: { prompt_tokens: 3, completion_tokens: 4, cost: 0.04 } }), { status: 200 });
  }) as typeof fetch;
  const r = await createOpenRouterClient({ apiKey: 'k', fetchImpl }).generateImage!('google/gemini-2.5-flash-image', 'un chat');
  expect(bodies[0].modalities).toEqual(['image', 'text']);
  expect(r.dataUrl).toBe(dataUrl);
  expect(r.usage.cost).toBe(0.04);
});
