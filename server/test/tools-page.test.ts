import { afterEach, beforeEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { buildApp } from '../src/app.ts';
import { EventBus } from '../src/events.ts';
import { fakeClient } from './fakes.ts';

let db: ReturnType<typeof openDb>;
beforeEach(() => { db = openDb(':memory:'); });
afterEach(() => db.close());
const call = (id: string, name: string, args: string) => ({ id, type: 'function' as const, function: { name, arguments: args } });
const names = (tools: unknown) => (tools as { function: { name: string } }[] | undefined ?? []).map((t) => t.function.name);

test('tool calls show in the overview and the history; a disabled tool is never offered nor run', async () => {
  const client = fakeClient([
    { toolCalls: [call('c1', 'recall', '{"query":"chat"}')] }, { content: 'ok' },
    { toolCalls: [call('c2', 'recall', '{"query":"chien"}')] }, { content: 'ok' },
  ], { complete: 'Titre' });
  const app = buildApp({ db, client, bus: new EventBus(), workspaceDir: '' });
  const { id } = (await app.inject({ method: 'POST', url: '/api/conversations', payload: { model: 'm' } })).json();
  const ask = () => app.inject({ method: 'POST', url: `/api/conversations/${id}/messages`, payload: { content: 'q' } });

  await ask();
  const recall = (await app.inject('/api/tools/overview')).json().find((t: { name: string }) => t.name === 'recall');
  expect(recall).toMatchObject({ enabled: true, calls: 1, mcp: false });
  expect(recall.lastUsedAt).toEqual(expect.any(String));
  const hist = (await app.inject('/api/tools/history?name=recall')).json();
  expect(hist).toHaveLength(1);
  expect(hist[0]).toMatchObject({ name: 'recall', conversationId: id, args: '{"query":"chat"}' });
  expect(hist[0].result).toEqual(expect.any(String));
  expect((await app.inject('/api/tools/history?name=remember')).json()).toEqual([]);

  expect((await app.inject({ method: 'PUT', url: '/api/settings', payload: { disabledTools: ['inconnu'] } })).statusCode).toBe(400);
  expect((await app.inject({ method: 'PUT', url: '/api/settings', payload: { disabledTools: ['recall', 'mcp__fs__read'] } })).statusCode).toBe(200);
  expect((await app.inject('/api/tools/overview')).json().find((t: { name: string }) => t.name === 'recall').enabled).toBe(false);

  expect(names(client.requests[0].tools)).toContain('recall');
  await ask(); // the model still asks for it (stale history): refused as unknown
  expect(names(client.requests[2].tools)).not.toContain('recall');
  const latest = (await app.inject('/api/tools/history')).json()[0];
  expect(latest).toMatchObject({ args: '{"query":"chien"}', result: 'Erreur : outil inconnu recall' });
});
