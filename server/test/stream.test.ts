import { test, expect } from 'vitest';
import { parseSSE, accumulateToolCalls } from '../src/stream.ts';
import type { ToolCall } from '../src/types.ts';

test('parseSSE handles split lines, comments and DONE', async () => {
  async function* src() {
    yield ': OPENROUTER PROCESSING\n\ndata: {"a"';
    yield ':1}\n\ndata: {"a":2}\n\ndata: [DONE]\n\ndata: {"a":3}\n\n';
  }
  const out = [];
  for await (const e of parseSSE(src())) out.push(e);
  expect(out).toEqual([{ a: 1 }, { a: 2 }]);
});

test('accumulateToolCalls merges fragments by index', () => {
  let acc: ToolCall[] = [];
  acc = accumulateToolCalls(acc, [{ index: 0, id: 'c1', function: { name: 'recall', arguments: '{"que' } }]);
  acc = accumulateToolCalls(acc, [{ index: 1, id: 'c2', function: { name: 'task_list', arguments: '{}' } }]);
  acc = accumulateToolCalls(acc, [{ index: 0, function: { arguments: 'ry":"x"}' } }]);
  expect(acc.map(c => [c.id, c.function.name, c.function.arguments]))
    .toEqual([['c1', 'recall', '{"query":"x"}'], ['c2', 'task_list', '{}']]);
});
