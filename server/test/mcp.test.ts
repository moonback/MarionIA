import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { fileURLToPath } from 'node:url';
import { openDb, setSettings } from '../src/db.ts';
import { addMessage, createConversation } from '../src/conversations.ts';
import { runAgent } from '../src/agent.ts';
import { buildApp } from '../src/app.ts';
import { EventBus } from '../src/events.ts';
import { McpManager, toolName } from '../src/mcp.ts';
import type { AgentEvent, McpServerConfig } from '../src/types.ts';
import { fakeClient } from './fakes.ts';

const FAKE = fileURLToPath(new URL('./fixtures/fake-mcp.mjs', import.meta.url));
const server = (o: Partial<McpServerConfig> = {}): McpServerConfig =>
  ({ name: 'fake', command: process.execPath, args: [FAKE], env: [], enabled: true, confirm: true, ...o });

let mcp: McpManager;
beforeEach(() => { mcp = new McpManager(); });
afterEach(() => mcp.stopAll());
const tool = (name: string) => mcp.tools().find((t) => t.name === toolName('fake', name))!;

test('handshake, paginated tool list, calls and tool errors', async () => {
  await mcp.sync([server()]);
  expect(mcp.status()).toEqual([{ name: 'fake', status: 'ready', tools: ['mcp__fake__echo', 'mcp__fake__fail', 'mcp__fake__say_hi_', 'mcp__fake__crash', 'mcp__fake__env'] }]);
  const echo = tool('echo');
  expect(echo).toMatchObject({ autonomousSafe: false, confirm: true, description: '[MCP fake] Renvoie le texte', parameters: { properties: { text: { type: 'string' } } } });
  expect(await echo.run({ text: 'salut' }, {} as never)).toBe('écho : salut\n[image]');
  await expect(tool('fail').run({}, {} as never)).rejects.toThrow('raté');
});

test('the server gets its own variables but not Marion’s API key', async () => {
  vi.stubEnv('OPENROUTER_API_KEY', 'secret');
  try {
    await mcp.sync([server({ env: ['FAKE_TOKEN=a=b'] })]);
    expect(await tool('env').run({}, {} as never)).toBe('a=b|absent');
  } finally { vi.unstubAllEnvs(); }
});

test('a crash fails the call, marks the server and drops its tools', async () => {
  await mcp.sync([server()]);
  await expect(tool('crash').run({}, {} as never)).rejects.toThrow(/arrêté \(code 3\).*boum/);
  expect(mcp.status()[0]).toMatchObject({ status: 'error', tools: [] });
  expect(mcp.tools()).toEqual([]);
});

test('disabled, unknown command, and sync restarts only what changed', async () => {
  await mcp.sync([server(), server({ name: 'off', enabled: false }), server({ name: 'bad', command: 'marion-commande-inexistante' })]);
  const st = Object.fromEntries(mcp.status().map((s) => [s.name, s]));
  expect(st.fake.status).toBe('ready');
  expect(st.off.status).toBe('disabled');
  expect(st.bad.status).toBe('error');
  const before = tool('echo');
  await mcp.sync([server()]);
  expect(mcp.status().map((s) => s.name)).toEqual(['fake']);
  expect(tool('echo')).toBe(before); // unchanged config: not restarted
  await mcp.sync([server({ confirm: false })]);
  expect(tool('echo').confirm).toBe(false);
});

test('an MCP tool waits for approval even when absent from confirmTools', async () => {
  await mcp.sync([server()]);
  const db = openDb(':memory:');
  setSettings(db, { confirmTools: [] });
  const conversationId = createConversation(db, { kind: 'chat', model: 'm' }).id;
  addMessage(db, { conversationId, role: 'user', content: 'go' });
  const client = fakeClient([{ toolCalls: [{ id: 'c1', type: 'function', function: { name: 'mcp__fake__echo', arguments: '{"text":"x"}' } }] }, { content: 'ok' }]);
  const events: AgentEvent[] = [];
  const asked: string[] = [];
  await runAgent({
    db, client, conversationId, model: 'm', tools: mcp.tools(), onEvent: (e) => events.push(e),
    approve: async (c) => { asked.push(c.name); return true; },
    ctx: { db, client, mode: 'interactive', conversationId, bus: new EventBus(), workspaceDir: '', now: () => new Date() },
  });
  expect(asked).toEqual(['mcp__fake__echo']);
  expect(events).toContainEqual(expect.objectContaining({ type: 'tool_result', result: 'écho : x\n[image]', isError: false }));
  db.close();
});

test('API: mcpServers is validated strictly, saving starts the servers, /api/mcp reports them', async () => {
  const db = openDb(':memory:');
  const app = buildApp({ db, client: fakeClient([]), bus: new EventBus(), workspaceDir: '', mcp });
  const put = (mcpServers: unknown) => app.inject({ method: 'PUT', url: '/api/settings', payload: { mcpServers } });
  for (const bad of [
    'x', [{ ...server(), name: 'a b' }], [server(), server()], [{ ...server(), extra: 1 }],
    [{ ...server(), command: ' ' }], [{ ...server(), args: [1] }], [{ ...server(), env: ['PAS DE SIGNE'] }], [{ ...server(), enabled: 'oui' }],
  ]) expect((await put(bad)).statusCode, JSON.stringify(bad)).toBe(400);
  expect((await put([server()])).statusCode).toBe(200);
  // Starting a child process can exceed vi.waitFor's default 1 s when the machine is busy (full test run, CI).
  await vi.waitFor(async () => expect((await app.inject('/api/mcp')).json()[0].status).toBe('ready'), { timeout: 15_000 });
  expect((await put([])).statusCode).toBe(200);
  await vi.waitFor(async () => expect((await app.inject('/api/mcp')).json()).toEqual([]));
  db.close();
});
