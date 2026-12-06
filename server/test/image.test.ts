import { afterEach, beforeEach, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, setSettings } from '../src/db.ts';
import { createConversation } from '../src/conversations.ts';
import { EventBus } from '../src/events.ts';
import { imageTools } from '../src/tools/image.ts';
import { createOpenRouterClient } from '../src/openrouter.ts';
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
