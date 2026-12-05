import { expect, test } from 'vitest';
import { applyEvent, fromStored, latestPlan, truncateAtUser, withText, type UiMessage } from '../src/chatState.ts';
import type { AgentEvent, StoredMessage } from '../../server/src/types.ts';

const userMsg = (content: string): UiMessage => ({ id: 'u', conversationId: 'c', role: 'user', content, createdAt: '' });
const delta = (text: string): AgentEvent => ({ type: 'delta', text });
const toolCall = (id: string, name: string): AgentEvent => ({ type: 'tool_call', id, name, args: {} });
const toolResult = (id: string, result: string, isError = false): AgentEvent => ({ type: 'tool_result', id, name: 'recall', result, isError });

test('applyEvent builds an assistant message with tool runs', () => {
  let m: UiMessage[] = [userMsg('salut')];
  for (const e of [delta('Je '), toolCall('t1', 'recall'), toolResult('t1', 'ok'), delta('cherche')]) m = applyEvent(m, e);
  expect(m).toHaveLength(2);
  expect(m[1]).toMatchObject({ role: 'assistant', content: 'Je cherche', pending: true });
  expect(m[1].toolRuns).toEqual([expect.objectContaining({ id: 't1', status: 'done', result: 'ok' })]);
});

test('applyEvent does not mutate its input', () => {
  const m: UiMessage[] = [userMsg('a')];
  const snap = JSON.stringify(m);
  applyEvent(m, delta('x'));
  expect(JSON.stringify(m)).toBe(snap);
});

test('applyEvent marks failed tools and clears pending on done', () => {
  let m: UiMessage[] = [];
  for (const e of [toolCall('t1', 'recall'), toolResult('t1', 'boom', true), { type: 'done', reason: 'stop' } as AgentEvent]) m = applyEvent(m, e);
  expect(m[0].toolRuns![0]).toMatchObject({ status: 'error', result: 'boom' });
  expect(m[0].pending).toBeUndefined();
});

test('applyEvent shows errors as a visible message', () => {
  expect(applyEvent([], { type: 'error', message: 'OpenRouter 402: crédits' }).at(-1)!.content).toBe('⚠️ OpenRouter 402: crédits');
});

test('fromStored folds tool messages into the previous assistant', () => {
  const base = { conversationId: 'c', createdAt: '' };
  const stored: StoredMessage[] = [
    { ...base, id: '1', role: 'user', content: 'cherche' },
    { ...base, id: '2', role: 'assistant', content: '', toolCalls: [{ id: 't1', type: 'function', function: { name: 'recall', arguments: '{"q":"x"}' } }] },
    { ...base, id: '3', role: 'tool', content: 'trouvé', toolCallId: 't1' },
    { ...base, id: '4', role: 'assistant', content: 'voilà' },
  ];
  const ui = fromStored(stored);
  expect(ui.map((m) => m.role)).toEqual(['user', 'assistant', 'assistant']);
  expect(ui[1].toolRuns).toEqual([{ id: 't1', name: 'recall', args: { q: 'x' }, status: 'done', result: 'trouvé' }]);
});

test('done marks tool runs still running as interrupted', () => {
  let m: UiMessage[] = [];
  for (const e of [toolCall('t1', 'recall'), { type: 'done', reason: 'aborted' } as AgentEvent]) m = applyEvent(m, e);
  expect(m[0].toolRuns![0]).toMatchObject({ status: 'error', result: 'interrompu' });
});

test('truncateAtUser keeps everything before the n-th user message', () => {
  const a = (c: string): UiMessage => ({ ...userMsg(c), role: 'assistant' });
  const m = [userMsg('q0'), a('r0'), userMsg('q1'), a('r1')];
  expect(truncateAtUser(m, 1).map((x) => x.content)).toEqual(['q0', 'r0']);
  expect(truncateAtUser(m, 0)).toEqual([]);
  expect(truncateAtUser(m, 5)).toBe(m);
});

test('withText replaces text and keeps images', () => {
  const img = { type: 'image_url' as const, image_url: { url: 'data:image/png;base64,x' } };
  expect(withText('old', 'new')).toBe('new');
  expect(withText([{ type: 'text', text: 'old' }, img], 'new')).toEqual([{ type: 'text', text: 'new' }, img]);
  expect(withText([{ type: 'text', text: 'old' }], 'new')).toBe('new');
});

test('withText keeps attached documents and allows dropping the text', () => {
  const doc = { type: 'text' as const, text: '<fichier nom="a.pdf">\nx\n</fichier>' };
  expect(withText([{ type: 'text', text: 'old' }, doc], 'new')).toEqual([{ type: 'text', text: 'new' }, doc]);
  expect(withText([doc], '')).toEqual([doc]);
});

test('approval marks the run as awaiting until its result or the end of the run', () => {
  let m = [toolCall('t1', 'file_write'), { type: 'approval', id: 't1', name: 'file_write' } as AgentEvent].reduce(applyEvent, [userMsg('a')]);
  expect(m[1].toolRuns?.[0]).toMatchObject({ status: 'running', awaiting: true });
  expect(applyEvent(m, toolResult('t1', 'Refusé', true))[1].toolRuns?.[0]).toMatchObject({ status: 'error', awaiting: false });
  m = applyEvent(m, { type: 'done', reason: 'aborted' });
  expect(m[1].toolRuns?.[0]).toMatchObject({ result: 'interrompu', awaiting: false });
});

test('latestPlan: the last valid plan of the current turn', () => {
  const plan = (id: string, steps: unknown, result?: string) => ({ id, name: 'update_plan', args: { steps }, status: 'done' as const, result });
  const a = [{ text: 'Chercher', status: 'done' }, { text: 'Résumer', status: 'doing' }];
  const b = [{ text: 'Chercher', status: 'done' }, { text: 'Résumer', status: 'done' }];
  const assistant = (toolRuns: UiMessage['toolRuns']): UiMessage => ({ id: 'a', conversationId: 'c', role: 'assistant', content: '', createdAt: '', toolRuns });
  expect(latestPlan([userMsg('q')])).toBeNull();
  expect(latestPlan([userMsg('q'), assistant([plan('1', a)]), assistant([plan('2', b), plan('3', [{ text: 'x', status: 'fini' }])])])).toEqual(b);
  expect(latestPlan([userMsg('q'), assistant([plan('1', a), plan('2', b, 'Erreur : étape 1')])])).toEqual(a);
  expect(latestPlan([userMsg('q'), assistant([plan('1', a)]), userMsg('autre chose')])).toBeNull();
  // reloaded from the database
  const stored: StoredMessage[] = [
    { id: 'u', conversationId: 'c', role: 'user', content: 'q', createdAt: '' },
    { id: 'a', conversationId: 'c', role: 'assistant', content: '', createdAt: '', toolCalls: [{ id: 't', type: 'function', function: { name: 'update_plan', arguments: JSON.stringify({ steps: a }) } }] },
    { id: 'r', conversationId: 'c', role: 'tool', content: 'Plan affiché : 1/2 étapes faites.', toolCallId: 't', createdAt: '' },
  ];
  expect(latestPlan(fromStored(stored))).toEqual(a);
});
