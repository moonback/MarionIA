import { afterEach, beforeEach, expect, test } from 'vitest';
import { openDb, getCostSince } from '../src/db.ts';
import { createConversation, addMessage, getMessages } from '../src/conversations.ts';
import { runAgent, buildHistory, MAX_STEPS } from '../src/agent.ts';
import { DEFAULT_PERSONA, buildSystemPrompt } from '../src/prompts.ts';
import { buildToolset, registry } from '../src/tools/index.ts';
import { DEFAULT_SETTINGS, type AgentEvent, type StoredMessage, type ToolCall, type ToolDef } from '../src/types.ts';
import { EventBus } from '../src/events.ts';
import { fakeClient } from './fakes.ts';

const call = (id: string, name: string, args: string): ToolCall => ({ id, type: 'function', function: { name, arguments: args } });
const msg = (role: StoredMessage['role'], content: string, toolCalls?: ToolCall[], toolCallId?: string): StoredMessage =>
  ({ id: 'i', conversationId: 'c', role, content, toolCalls, toolCallId, createdAt: '' });
const echo: ToolDef = { name: 'echo', description: '', parameters: {}, autonomousSafe: true, run: async (a) => ({ got: a.x }) };

let db: ReturnType<typeof openDb>;
let convId: string;
const base = (client: ReturnType<typeof fakeClient>) => ({
  db, client, conversationId: convId, model: 'm', tools: [echo],
  ctx: { db, client, mode: 'interactive' as const, conversationId: convId, bus: new EventBus(), workspaceDir: '', now: () => new Date() },
});
beforeEach(() => {
  db = openDb(':memory:');
  convId = createConversation(db, { kind: 'chat', model: 'm' }).id;
  addMessage(db, { conversationId: convId, role: 'user', content: 'salut' });
});

afterEach(() => { registry.length = 0; });

test('executes tool calls and loops until the model stops', async () => {
  const client = fakeClient([{ toolCalls: [call('c1', 'echo', '{"x":1}')] }, { content: 'fini' }]);
  const events: AgentEvent[] = [];
  expect(await runAgent({ ...base(client), onEvent: (e) => events.push(e) })).toBe('stop');
  expect(events.find((e) => e.type === 'tool_result')).toMatchObject({ result: '{"got":1}', isError: false });
  expect(getMessages(db, convId).map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'assistant']);
  expect(client.requests[0].tools).toHaveLength(1);
  const m = client.requests[1].messages as any[];
  expect(client.requests[1].temperature).toBe(DEFAULT_SETTINGS.temperature);
  expect(m[0].role).toBe('system');
  expect(m.find((x) => x.role === 'assistant').tool_calls[0].id).toBe('c1');
  expect(m.find((x) => x.role === 'tool')).toMatchObject({ tool_call_id: 'c1', content: '{"got":1}' });
});
test('tool errors and unknown tools go back to the model', async () => {
  const boom: ToolDef = { ...echo, name: 'boom', run: async () => { throw new Error('boom'); } };
  const client = fakeClient([{ toolCalls: [call('a', 'boom', '{}'), call('b', 'nope', '{}')] }, {}]);
  const events: AgentEvent[] = [];
  expect(await runAgent({ ...base(client), tools: [boom], onEvent: (e) => events.push(e) })).toBe('stop');
  const r = events.filter((e) => e.type === 'tool_result');
  expect(r).toMatchObject([{ result: 'Erreur : boom', isError: true }, { result: 'Erreur : outil inconnu nope', isError: true }]);
  const m = client.requests[1].messages as any[];
  expect(m.filter((x) => x.role === 'tool')).toMatchObject([
    { tool_call_id: 'a', content: 'Erreur : boom' }, { tool_call_id: 'b', content: 'Erreur : outil inconnu nope' }]);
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
  const p = buildSystemPrompt({ settings: { ...DEFAULT_SETTINGS, persona: DEFAULT_PERSONA }, now: new Date('2026-12-04T10:00:00'), extra: ['', 'bloc'] });
  expect(p).toContain('Marion');
  expect(p).toContain('décembre');
  expect(p).toContain('bloc');
  expect(p).not.toContain('knowledge_search');
  expect(buildSystemPrompt({ settings: { ...DEFAULT_SETTINGS, knowledgeDir: 'C:\\Notes' }, now: new Date(), extra: [] })).toContain('`knowledge_search`');
  registry.push(echo, { ...echo, name: 'w', autonomousSafe: false });
  expect(buildToolset('autonomous').map((t) => t.name)).toEqual(['echo']);
  expect(buildToolset('interactive')).toHaveLength(2);
});

test('empty tool call id gets a generated id and round-trips', async () => {
  const client = fakeClient([{ toolCalls: [call('', 'echo', '{"x":2}')] }, {}]);
  const events: AgentEvent[] = [];
  await runAgent({ ...base(client), onEvent: (e) => events.push(e) });
  const m = client.requests[1].messages as any[];
  const id = m.find((x) => x.role === 'assistant').tool_calls[0].id;
  expect(id).toMatch(/^call_/);
  expect(m.find((x) => x.role === 'tool')).toMatchObject({ tool_call_id: id, content: '{"got":2}' });
  expect(events.find((e) => e.type === 'tool_result')).toMatchObject({ id });
});
test('buildHistory keeps images only in the latest user message', () => {
  const withImg = (t: string) => [{ type: 'text' as const, text: t }, { type: 'image_url' as const, image_url: { url: 'data:image/jpeg;base64,AA' } }];
  const h = buildHistory([msg('user', withImg('a') as any), msg('assistant', 'ok'), msg('user', withImg('b') as any)]) as any[];
  expect(h[0].content).toEqual([{ type: 'text', text: 'a' }, { type: 'text', text: '[image]' }]);
  expect(h[2].content[1].type).toBe('image_url');
});
test('buildHistory: id reused across turns does not answer a dangling call', () => {
  const msgs = [msg('assistant', '', [call('call_0', 'echo', '{}')]), msg('tool', 'r', undefined, 'call_0'),
    msg('assistant', '', [call('call_0', 'echo', '{}')]), msg('user', 'b')];
  expect(buildHistory(msgs).map((m: any) => m.role)).toEqual(['assistant', 'tool', 'user']);
});
test('abort between tool calls stops before the next tool runs', async () => {
  const ac = new AbortController();
  let ran = 0;
  const t: ToolDef = { ...echo, run: async () => { ran++; ac.abort(); return 'ok'; } };
  const client = fakeClient([{ toolCalls: [call('a', 'echo', '{}'), call('b', 'echo', '{}')] }, {}]);
  expect(await runAgent({ ...base(client), tools: [t], signal: ac.signal, onEvent: () => {} })).toBe('aborted');
  expect(ran).toBe(1);
  expect(client.calls).toBe(1);
});

test('usage received before a stream failure is recorded exactly once', async () => {
  const client = fakeClient([]);
  client.streamTurn = async () => { throw Object.assign(new Error('boom'), { partialUsage: { promptTokens: 100, completionTokens: 4, cost: 0.05 } }); };
  await expect(runAgent({ ...base(client), onEvent: () => {} })).rejects.toThrow('boom');
  expect(getCostSince(db, '1970-01-01')).toBeCloseTo(0.05);
  expect((db.prepare('SELECT COUNT(*) AS n FROM usage').get() as { n: number }).n).toBe(1);
});
