import type { AgentEvent } from '../../server/src/types.ts';

// Reads a fetch() response body as SSE (`data: <json>\n\n`) and emits each parsed event.
export async function readSSE(res: Response, onEvent: (e: AgentEvent) => void): Promise<void> {
  if (!res.body) return;
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  const flush = (block: string) => {
    const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
    if (data) onEvent(JSON.parse(data) as AgentEvent);
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += value.replaceAll('\r\n', '\n');
    let i: number;
    while ((i = buf.indexOf('\n\n')) >= 0) { flush(buf.slice(0, i)); buf = buf.slice(i + 2); }
  }
  if (buf.trim()) flush(buf);
}
