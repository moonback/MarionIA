import type { ToolCall } from './types.ts';

export type ToolCallDelta = { index: number; id?: string; function?: { name?: string; arguments?: string } };

export async function* parseSSE(chunks: AsyncIterable<string>): AsyncGenerator<unknown> {
  let buf = '';
  for await (const chunk of chunks) {
    buf += chunk;
    const lines = buf.split('\n');
    buf = lines.pop() ?? '';
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith(':') || !line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return;
      yield JSON.parse(data);
    }
  }
}

export function accumulateToolCalls(acc: ToolCall[], deltas: ToolCallDelta[]): ToolCall[] {
  for (const d of deltas) {
    const cur = (acc[d.index] ??= { id: '', type: 'function', function: { name: '', arguments: '' } });
    if (d.id) cur.id = d.id;
    if (d.function?.name) cur.function.name += d.function.name;
    if (d.function?.arguments) cur.function.arguments += d.function.arguments;
  }
  return acc;
}
