import { beforeEach, expect, test } from 'vitest';
import { openDb, getCostSince } from '../src/db.ts';
import { createConversation, addMessage, getMessages } from '../src/conversations.ts';
import { runAgent, buildHistory, buildSystemPrompt, MAX_STEPS } from '../src/agent.ts';
import { buildToolset, registry } from '../src/tools/index.ts';
import { DEFAULT_SETTINGS, type AgentEvent, type StoredMessage, type ToolCall, type ToolDef } from '../src/types.ts';
import { fakeClient } from './fakes.ts';

const call = (id: string, name: string, args: string): ToolCall => ({ id, type: 'function', function: { name, arguments: args } });
const msg = (role: StoredMessage['role'], content: string, toolCalls?: ToolCall[], toolCallId?: string): StoredMessage =>
  ({ id: 'i', conversationId: 'c', role, content, toolCalls, toolCallId, createdAt: '' });
const echo: ToolDef = { name: 'echo', description: '', parameters: {}, autonomousSafe: true, run: async (a) => ({ got: a.x }) };

let db: ReturnType<typeof openDb>;
let convId: string;
const base = (client: ReturnType<typeof fakeClient>) => ({
  db, client, conversationId: convId, model: 'm', tools: [echo],
  ctx: { db, client, mode: 'interactive' as const, conversationId: convId, bus: { emit() {} }, workspaceDir: '', now: () => new Date() },
});
beforeEach(() => {
  db = openDb(':memory:');
  convId = createConversation(db, { kind: 'chat', model: 'm' }).id;
  addMessage(db, { conversationId: convId, role: 'user', content: 'salut' });
});

test('executes tool calls and loops until the model stops', async () => {
  const client = fakeClient([{ toolCalls: [call('c1', 'echo', '{"x":1}')] }, { content: 'fini' }]);
  const events: AgentEvent[] = [];
  expect(await runAgent({ ...base(client), onEvent: (e) => events.push(e) })).toBe('stop');
  expect(events.find((e) => e.type === 'tool_result')).toMatchObject({ result: '{"got":1}', isError: false });
  expect(getMessages(db, convId).map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'assistant']);
  expect(client.requests[0].tools).toHaveLength(1);
});
test('tool errors and unknown tools go back to the model', async () => {
  const boom: ToolDef = { ...echo, name: 'boom', run: async () => { throw new Error('boom'); } };
  const client = fakeClient([{ toolCalls: [call('a', 'boom', '{}'), call('b', 'nope', '{}')] }, {}]);
  const events: AgentEvent[] = [];
  expect(await runAgent({ ...base(client), tools: [boom], onEvent: (e) => events.push(e) })).toBe('stop');
  const r = events.filter((e) => e.type === 'tool_result');
  expect(r).toMatchObject([{ result: 'Erreur : boom', isError: true }, { result: 'Erreur : outil inconnu nope', isError: true }]);
  expect(client.requests[0].tools).toHaveLength(1);
});
test('invalid JSON arguments become a tool error, not a crash', async () => {
  const client = fakeClient([{ toolCalls: [call('a', 'echo', '{oops')] }, {}]);
  const events: AgentEvent[] = [];
  expect(await runAgent({ ...base(client), onEvent: (e) => events.push(e) })).toBe('stop');
  expect(events.find((e) => e.type === 'tool_result')).toMatchObject({ result: 'Erreur : arguments JSON invalides', isError: true });
});
test('truncates long results and omits tools when none', async () => {
  const big: ToolDef = { ...echo, run: async () => 'x'.repeat(30000) };
  const client = fakeClient([{ toolCalls: [call('a', 'echo', '{}')] }, {}]);
  const events: AgentEvent[] = [];
  await runAgent({ ...base(client), tools: [big], onEvent: (e) => events.push(e) });
  expect((events.find((e) => e.type === 'tool_result') as any).result).toHaveLength(20000);
  const c2 = fakeClient([{}]);
  await runAgent({ ...base(c2), tools: [], onEvent: () => {} });
  expect('tools' in c2.requests[0]).toBe(false);
});
test('stops at MAX_STEPS', async () => {
  expect(MAX_STEPS).toBe(12);
  const client = fakeClient(Array.from({ length: 20 }, (_, i) => ({ toolCalls: [call('c' + i, 'echo', '{}')] })));
  expect(await runAgent({ ...base(client), onEvent: () => {}, maxSteps: 3 })).toBe('max_steps');
  expect(client.calls).toBe(3);
});
test('aborted signal stops before the next step', async () => {
  const ac = new AbortController();
  const client = fakeClient([{ toolCalls: [call('a', 'echo', '{}')] }, { content: 'never' }]);
  const r = await runAgent({ ...base(client), signal: ac.signal, onEvent: (e) => { if (e.type === 'tool_result') ac.abort(); } });
  expect(r).toBe('aborted');
  expect(client.calls).toBe(1);
});
test('records usage for each turn', async () => {
  const u = (cost: number) => ({ promptTokens: 1, completionTokens: 1, cost });
  const client = fakeClient([{ toolCalls: [call('a', 'echo', '{}')], usage: u(0.25) }, { usage: u(0.5) }]);
  const events: AgentEvent[] = [];
  await runAgent({ ...base(client), onEvent: (e) => events.push(e) });
  expect(getCostSince(db, new Date(0).toISOString())).toBeCloseTo(0.75);
  expect(events.filter((e) => e.type === 'usage')).toHaveLength(2);
});
test('buildHistory drops dangling tool calls and caps to 40', () => {
  const msgs = [msg('user', 'a'), msg('assistant', '', [call('x', 'echo', '{}')]), msg('user', 'b')];
  expect(buildHistory(msgs).map((m: any) => m.role)).toEqual(['user', 'user']);
  expect(buildHistory(Array.from({ length: 50 }, (_, i) => msg('user', String(i))))).toHaveLength(40);
});
test('buildHistory drops orphan tool messages and never starts with a tool message', () => {
  expect(buildHistory([msg('user', 'a'), msg('tool', 'r', undefined, 'zz')]).map((m: any) => m.role)).toEqual(['user']);
  const long = [msg('assistant', '', [call('x', 'echo', '{}')]), msg('tool', 'r', undefined, 'x'),
    ...Array.from({ length: 39 }, () => msg('user', 'u'))];
  expect((buildHistory(long)[0] as any).role).toBe('user'); // 41 kept -> slice cuts the assistant, orphaned tool removed
});
test('buildSystemPrompt and buildToolset', () => {
  const p = buildSystemPrompt({ settings: DEFAULT_SETTINGS, now: new Date('2026-12-04T10:00:00'), extra: ['', 'bloc'] });
  expect(p).toContain('Marion');
  expect(p).toContain('décembre');
  expect(p).toContain('bloc');
  registry.push(echo, { ...echo, name: 'w', autonomousSafe: false });
  expect(buildToolset('autonomous').map((t) => t.name)).toEqual(['echo']);
  expect(buildToolset('interactive')).toHaveLength(2);
  registry.length = 0;
});
