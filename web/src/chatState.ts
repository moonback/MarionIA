import type { AgentEvent, StoredMessage } from '../../server/src/types.ts';
import type { PlanStep } from '../../server/src/tools/plan.ts';
import { parseFileBlock } from './files.ts';

export type ToolRun = { id: string; name: string; args: unknown; status: 'running' | 'done' | 'error'; result?: string; awaiting?: boolean };
export type UiMessage = StoredMessage & { pending?: boolean; toolRuns?: ToolRun[] };

const newAssistant = (): UiMessage => ({
  id: `local-${crypto.randomUUID()}`, conversationId: '', role: 'assistant', content: '', createdAt: new Date().toISOString(), pending: true, toolRuns: [],
});

// Returns the messages with the pending assistant message (created if absent) transformed by `f`.
function onPending(messages: UiMessage[], f: (m: UiMessage) => UiMessage): UiMessage[] {
  const last = messages.at(-1);
  if (last?.role === 'assistant' && last.pending) return [...messages.slice(0, -1), f(last)];
  return [...messages, f(newAssistant())];
}

export function applyEvent(messages: UiMessage[], e: AgentEvent): UiMessage[] {
  switch (e.type) {
    case 'delta':
      return onPending(messages, (m) => ({ ...m, content: (m.content as string) + e.text }));
    case 'tool_call':
      return onPending(messages, (m) => ({ ...m, toolRuns: [...(m.toolRuns ?? []), { id: e.id, name: e.name, args: e.args, status: 'running' }] }));
    case 'tool_result':
      return onPending(messages, (m) => ({
        ...m,
        toolRuns: (m.toolRuns ?? []).map((t) => (t.id === e.id ? { ...t, status: e.isError ? 'error' : 'done', result: e.result, awaiting: false } : t)),
      }));
    case 'approval':
      return onPending(messages, (m) => ({ ...m, toolRuns: (m.toolRuns ?? []).map((t) => (t.id === e.id ? { ...t, awaiting: true } : t)) }));
    case 'done': {
      const last = messages.at(-1);
      if (!last?.pending) return messages;
      const { pending: _p, ...rest } = last;
      const toolRuns = rest.toolRuns?.map((t) => (t.status === 'running' ? { ...t, status: 'error' as const, result: 'interrompu', awaiting: false } : t));
      return [...messages.slice(0, -1), toolRuns ? { ...rest, toolRuns } : rest];
    }
    case 'error': {
      const base = messages.at(-1)?.pending ? applyEvent(messages, { type: 'done', reason: 'stop' }) : messages;
      return [...base, { ...newAssistant(), pending: undefined, content: '⚠️ ' + e.message }];
    }
    default:
      return messages; // usage / title are handled by the caller
  }
}

const parseArgs = (s: string): unknown => { try { return JSON.parse(s); } catch { return s; } };

export function fromStored(messages: StoredMessage[]): UiMessage[] {
  const out: UiMessage[] = [];
  for (const m of messages) {
    if (m.role === 'tool') {
      const prev = out.findLast((x) => x.role === 'assistant' && x.toolRuns?.some((t) => t.id === m.toolCallId));
      const run = prev?.toolRuns?.find((t) => t.id === m.toolCallId);
      if (run) { run.status = 'done'; run.result = typeof m.content === 'string' ? m.content : JSON.stringify(m.content); }
      continue;
    }
    out.push(m.role === 'assistant' && m.toolCalls?.length
      ? { ...m, toolRuns: m.toolCalls.map((c) => ({ id: c.id, name: c.function.name, args: parseArgs(c.function.arguments), status: 'done' as const })) }
      : { ...m });
  }
  return out;
}

/** Messages before the index-th user message (0-based): what stays when that message is edited. */
export function truncateAtUser(messages: UiMessage[], index: number): UiMessage[] {
  let seen = -1;
  const cut = messages.findIndex((m) => m.role === 'user' && ++seen === index);
  return cut === -1 ? messages : messages.slice(0, cut);
}

/** Content with its text replaced; attached documents and images are kept. */
export function withText(content: StoredMessage['content'], text: string): StoredMessage['content'] {
  if (typeof content === 'string') return text;
  const kept = content.filter((p) => p.type === 'image_url' || parseFileBlock(p.text));
  return kept.length ? [...(text ? [{ type: 'text' as const, text }] : []), ...kept] : text;
}

const isStep = (s: unknown): s is PlanStep =>
  typeof (s as PlanStep)?.text === 'string' && ['todo', 'doing', 'done'].includes((s as PlanStep)?.status);

/** Steps of an update_plan run, or null when it is not a plan or was rejected. */
export function planOf(run: ToolRun): PlanStep[] | null {
  if (run.name !== 'update_plan' || run.status === 'error' || run.result?.startsWith('Erreur')) return null;
  const steps = (run.args as { steps?: unknown } | null)?.steps;
  return Array.isArray(steps) && steps.length > 0 && steps.every(isStep) ? steps : null;
}

/** The latest plan Marion showed since the user's last message: a new request starts without one. */
export function latestPlan(messages: UiMessage[]): PlanStep[] | null {
  for (let i = messages.length - 1; i >= 0 && messages[i].role !== 'user'; i--) {
    for (const run of [...(messages[i].toolRuns ?? [])].reverse()) {
      const steps = planOf(run);
      if (steps) return steps;
    }
  }
  return null;
}
