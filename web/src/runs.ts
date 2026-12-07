import type { UiMessage } from './chatState.ts';

type Run = { messages: UiMessage[]; ac: AbortController };
type Listener = (messages: UiMessage[], running: boolean) => void;

// Réponses en cours, par conversation : elles continuent quand on quitte la conversation,
// et la vue qui se remonte reprend le flux là où il en est.
const runs = new Map<string, Run>();
const listeners = new Map<string, Set<Listener>>();

const notify = (id: string, messages: UiMessage[], running: boolean) => listeners.get(id)?.forEach((f) => f(messages, running));

export const runOf = (id: string): Run | undefined => runs.get(id);

// Identifiants des conversations en cours, pour la sidebar (useSyncExternalStore veut un instantané stable).
let runningSnapshot: string[] = [];
const runningListeners = new Set<() => void>();
const refreshRunning = () => { runningSnapshot = [...runs.keys()]; runningListeners.forEach((f) => f()); };

export const runningIds = (): string[] => runningSnapshot;
export function subscribeRunning(listener: () => void): () => void {
  runningListeners.add(listener);
  return () => { runningListeners.delete(listener); };
}

export function startRun(id: string, messages: UiMessage[], ac: AbortController): void {
  runs.set(id, { messages, ac });
  refreshRunning();
  notify(id, messages, true);
}

export function updateRun(id: string, f: (m: UiMessage[]) => UiMessage[]): void {
  const run = runs.get(id);
  if (!run) return;
  run.messages = f(run.messages);
  notify(id, run.messages, true);
}

/** `messages` are the final ones, shown by a view that is still open. */
export function endRun(id: string, messages: UiMessage[]): void {
  runs.delete(id);
  refreshRunning();
  notify(id, messages, false);
}

export function subscribeRun(id: string, listener: Listener): () => void {
  const set = listeners.get(id) ?? new Set<Listener>();
  set.add(listener);
  listeners.set(id, set);
  return () => { set.delete(listener); if (!set.size) listeners.delete(id); };
}
