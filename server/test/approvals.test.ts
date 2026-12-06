import { afterEach, beforeEach, expect, test } from 'vitest';
import { openDb, setSettings } from '../src/db.ts';
import { addMessage, createConversation, getMessages } from '../src/conversations.ts';
import { runAgent } from '../src/agent.ts';
import { buildApp } from '../src/app.ts';
import { EventBus } from '../src/events.ts';
import { listTasks } from '../src/tools/tasks.ts';
import type { AgentEvent, ToolCall, ToolDef } from '../src/types.ts';
import { fakeClient } from './fakes.ts';

const call = (id: string, name: string, args: string): ToolCall => ({ id, type: 'function', function: { name, arguments: args } });
let db: ReturnType<typeof openDb>;
let convId: string;
let ran: unknown[];
const echo: ToolDef = { name: 'echo', description: '', parameters: {}, autonomousSafe: true, run: async (a) => { ran.push(a); return 'ok'; } };

beforeEach(() => {
  db = openDb(':memory:');
  convId = createConversation(db, { kind: 'chat', model: 'm' }).id;
  addMessage(db, { conversationId: convId, role: 'user', content: 'salut' });
  ran = [];
});
afterEach(() => db.close());

const run = async (approve?: (c: { id: string; name: string; args: unknown }) => Promise<boolean>) => {
  const client = fakeClient([{ toolCalls: [call('c1', 'echo', '{"x":1}')] }, { content: 'fini' }]);
  const events: AgentEvent[] = [];
  await runAgent({
    db, client, conversationId: convId, model: 'm', tools: [echo], approve, onEvent: (e) => events.push(e),
    ctx: { db, client, mode: 'interactive', conversationId: convId, bus: new EventBus(), workspaceDir: '', now: () => new Date() },
  });
  return { events, client };
};

test('a refused tool does not run and the model is told', async () => {
  setSettings(db, { confirmTools: ['echo'] });
  const asked: unknown[] = [];
  const { events, client } = await run(async (c) => { asked.push(c); return false; });
  expect(asked).toEqual([{ id: 'c1', name: 'echo', args: { x: 1 } }]);
  expect(ran).toEqual([]);
  expect(events.map((e) => e.type)).toEqual(['usage', 'tool_call', 'approval', 'tool_result', 'delta', 'usage']);
  const result = events.find((e) => e.type === 'tool_result');
  expect(result).toMatchObject({ isError: true, result: expect.stringContaining('Refusé') });
  expect(JSON.stringify(client.requests[1].messages)).toContain('Refusé');
  expect(getMessages(db, convId).find((m) => m.role === 'tool')?.content).toContain('Refusé');
});

test('automatic mode overrides a tool-level mandatory confirmation', async () => {
  const sensitive: ToolDef = { ...echo, confirm: true };
  setSettings(db, { toolApprovalModes: { echo: 'auto' } });
  let asked = 0;
  const client = fakeClient([{ toolCalls: [call('c1', 'echo', '{"x":1}')] }, { content: 'fini' }]);
  const events: AgentEvent[] = [];
  await runAgent({
    db, client, conversationId: convId, model: 'm', tools: [sensitive],
    approve: async () => { asked++; return false; }, onEvent: (e) => events.push(e),
    ctx: { db, client, mode: 'interactive', conversationId: convId, bus: new EventBus(), workspaceDir: '', now: () => new Date() },
  });
  expect(asked).toBe(0);
  expect(ran).toEqual([{ x: 1 }]);
  expect(events.some((e) => e.type === 'approval')).toBe(false);
});

test('deny mode blocks an action without asking for approval', async () => {
  setSettings(db, { toolApprovalModes: { echo: 'deny' } });
  let asked = 0;
  const { events } = await run(async () => { asked++; return true; });
  expect(asked).toBe(0);
  expect(ran).toEqual([]);
  expect(events.find((e) => e.type === 'tool_result')).toMatchObject({ isError: true, result: expect.stringContaining('Refusé') });
});

test('ask mode overrides the default automatic behavior', async () => {
  setSettings(db, { toolApprovalModes: { echo: 'ask' } });
  const { events } = await run(async () => false);
  expect(ran).toEqual([]);
  expect(events.map((e) => e.type)).toContain('approval');
});

test('an approved tool runs', async () => {
  setSettings(db, { confirmTools: ['echo'] });
  const { events } = await run(async () => true);
  expect(ran).toEqual([{ x: 1 }]);
  expect(events.find((e) => e.type === 'tool_result')).toMatchObject({ isError: false, result: 'ok' });
});

test('tools not listed, or runs without an approver (scheduled jobs), are not asked', async () => {
  setSettings(db, { confirmTools: [] });
  let asked = 0;
  await run(async () => { asked++; return false; });
  setSettings(db, { confirmTools: ['echo'] });
  await run(undefined);
  expect(asked).toBe(0);
  expect(ran).toHaveLength(2);
});

test('end to end: the run waits for POST approvals, a refusal keeps the task list empty', async () => {
  const client = fakeClient([{ toolCalls: [call('t1', 'task_add', '{"title":"Acheter du pain"}')] }, { content: 'Compris.' }], { complete: 'Titre' });
  const app = buildApp({ db, client, bus: new EventBus(), workspaceDir: '' });
  expect((await app.inject({ method: 'PUT', url: '/api/settings', payload: { confirmTools: ['task_add'] } })).statusCode).toBe(200);
  const decide = (approved: unknown, callId = 't1') =>
    app.inject({ method: 'POST', url: `/api/conversations/${convId}/approvals/${callId}`, payload: { approved } });

  expect((await decide(false)).statusCode).toBe(404); // nothing pending yet
  const stream = app.inject({ method: 'POST', url: `/api/conversations/${convId}/messages`, payload: { content: 'Ajoute du pain' } });
  let res;
  for (let i = 0; i < 100; i++) { // the run reaches the tool call asynchronously
    res = await decide(false);
    if (res.statusCode !== 404) break;
    await new Promise((r) => setTimeout(r, 10));
  }
  expect(res!.statusCode).toBe(200);
  const events = (await stream).body.split('\n\n').filter(Boolean).map((l) => JSON.parse(l.slice(6)));
  expect(events.map((e: AgentEvent) => e.type)).toContain('approval');
  expect(events.at(-1).type).toBe('done');
  expect(listTasks(db, { includeDone: true })).toEqual([]);
  expect((await decide(true)).statusCode).toBe(404); // already decided
});

test('approval and settings input is validated', async () => {
  const app = buildApp({ db, client: fakeClient([]), bus: new EventBus(), workspaceDir: '' });
  expect((await app.inject({ method: 'POST', url: `/api/conversations/${convId}/approvals/x`, payload: { approved: 'yes' } })).statusCode).toBe(400);
  expect((await app.inject({ method: 'PUT', url: '/api/settings', payload: { confirmTools: ['nope'] } })).statusCode).toBe(400);
  expect((await app.inject({ method: 'PUT', url: '/api/settings', payload: { confirmTools: 'file_write' } })).statusCode).toBe(400);
  const tools = (await app.inject('/api/tools')).json();
  expect(tools.map((t: { name: string }) => t.name)).toEqual(expect.arrayContaining(['file_write', 'task_add']));
  expect((await app.inject('/api/settings')).json().confirmTools).toEqual(['file_write', 'schedule_job', 'update_job', 'cancel_job', 'forget']);
  expect((await app.inject('/api/settings')).json().toolApprovalModes).toEqual({});
  expect((await app.inject({ method: 'PUT', url: '/api/settings', payload: { toolApprovalModes: { task_add: 'auto', browser_click: 'deny', 'mcp__files__write': 'ask' } } })).statusCode).toBe(200);
  expect((await app.inject({ method: 'PUT', url: '/api/settings', payload: { toolApprovalModes: { task_add: 'sometimes' } } })).statusCode).toBe(400);
});
