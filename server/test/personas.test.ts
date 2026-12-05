import { afterEach, beforeEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { buildApp } from '../src/app.ts';
import { EventBus } from '../src/events.ts';
import { allowedTools } from '../src/personas.ts';
import type { ToolDef } from '../src/types.ts';
import { fakeClient } from './fakes.ts';

let db: ReturnType<typeof openDb>;
beforeEach(() => { db = openDb(':memory:'); });
afterEach(() => db.close());

const juriste = { name: 'Juriste', instructions: 'Tu es une juriste rigoureuse.', model: 'anthropic/claude-opus-5.5', tools: ['recall', 'mcp'] };

test('personas: CRUD with strict validation and unique names', async () => {
  const app = buildApp({ db, client: fakeClient([]), bus: new EventBus(), workspaceDir: '' });
  const post = (payload: object) => app.inject({ method: 'POST', url: '/api/personas', payload });
  const r = await post(juriste);
  expect(r.statusCode).toBe(201);
  expect(r.json()).toMatchObject(juriste);
  expect((await post({ ...juriste, name: 'JURISTE' })).statusCode).toBe(409);
  for (const bad of [
    {}, { ...juriste, name: ' ' }, { ...juriste, instructions: '' }, { ...juriste, model: '' }, { ...juriste, model: undefined },
    { ...juriste, tools: ['inconnu'] }, { ...juriste, tools: 'recall' }, { ...juriste, name: 'a\nb' },
  ]) expect((await post(bad)).statusCode, JSON.stringify(bad)).toBe(400);
  const id = r.json().id;
  const put = await app.inject({ method: 'PUT', url: `/api/personas/${id}`, payload: { ...juriste, model: null, tools: null } });
  expect(put.json()).toMatchObject({ id, model: null, tools: null });
  expect((await app.inject({ method: 'PUT', url: '/api/personas/999', payload: juriste })).statusCode).toBe(404);
  expect((await app.inject('/api/personas')).json()).toHaveLength(1);
});

test('a conversation with a persona: its model, instructions and tools are used; deleting it resets the conversation', async () => {
  const client = fakeClient([{ content: 'ok' }], { complete: 'Titre' });
  const app = buildApp({ db, client, bus: new EventBus(), workspaceDir: '' });
  const pid = (await app.inject({ method: 'POST', url: '/api/personas', payload: juriste })).json().id;
  const { id } = (await app.inject({ method: 'POST', url: '/api/conversations', payload: { model: 'm' } })).json();
  const patch = (payload: object) => app.inject({ method: 'PATCH', url: `/api/conversations/${id}`, payload });

  expect((await patch({ personaId: 999 })).statusCode).toBe(400);
  expect((await patch({ personaId: 'x' })).statusCode).toBe(400);
  expect((await patch({ personaId: pid })).json()).toMatchObject({ personaId: pid, model: 'anthropic/claude-opus-5.5' });

  await app.inject({ method: 'POST', url: `/api/conversations/${id}/messages`, payload: { content: 'question' } });
  const req = client.requests[0];
  expect((req.messages[0] as { content: string }).content).toMatch(/^Tu es une juriste rigoureuse\./);
  expect((req.messages[0] as { content: string }).content).not.toContain('Tu es Marion');
  expect((req.tools as { function: { name: string } }[]).map((t) => t.function.name)).toEqual(['recall']);
  expect(req.model).toBe('anthropic/claude-opus-5.5');

  expect((await patch({ personaId: null })).json()).toMatchObject({ personaId: null, model: 'anthropic/claude-opus-5.5' }); // the model stays
  await patch({ personaId: pid });
  expect((await app.inject({ method: 'DELETE', url: `/api/personas/${pid}` })).statusCode).toBe(204);
  expect((await app.inject(`/api/conversations/${id}`)).json().conversation.personaId).toBeNull();
});

test('allowedTools: null allows everything, "mcp" allows every MCP tool', () => {
  const t = (name: string) => ({ name }) as ToolDef;
  const all = [t('recall'), t('file_write'), t('mcp__fs__read')];
  expect(allowedTools(all, null)).toBe(all);
  const p = { id: 1, name: 'p', instructions: 'i', model: null, createdAt: '' };
  expect(allowedTools(all, { ...p, tools: null })).toBe(all);
  expect(allowedTools(all, { ...p, tools: ['file_write'] }).map((x) => x.name)).toEqual(['file_write']);
  expect(allowedTools(all, { ...p, tools: ['mcp'] }).map((x) => x.name)).toEqual(['mcp__fs__read']);
  expect(allowedTools(all, { ...p, tools: [] })).toEqual([]);
});
