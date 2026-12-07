import type { DatabaseSync } from 'node:sqlite';
import type { EventBus } from './events.ts';
import type { Job, LlmClient } from './types.ts';
import { runAgent } from './agent.ts';
import { addMessage, createConversation, getMessages } from './conversations.ts';
import { getCostSince, getSettings } from './db.ts';
import { monthlyCapReached } from './budget.ts';
import { memoryContext } from './tools/memory.ts';
import { buildToolset } from './tools/index.ts';
import { notify } from './tools/notify.ts';
import { computeNextRun, getJob } from './tools/jobs.ts';

export { computeNextRun, createJob, deleteJob, getJob, listJobs, updateJob } from './tools/jobs.ts';

export type SchedulerDeps = { db: DatabaseSync; client: LlmClient; bus: EventBus; workspaceDir: string; now: () => Date };

const PREFIX = "Tâche autonome planifiée (pas d'utilisatrice présente, termine par un résumé) : ";

// Executions in progress, so that the user can cancel one from the web app.
const activeRuns = new Map<number, AbortController>();

/** Aborts a running objective; false when it is not running. */
export function cancelJobRun(jobId: number): boolean {
  const ac = activeRuns.get(jobId);
  if (!ac) return false;
  ac.abort();
  return true;
}

export async function runJob(deps: SchedulerDeps, job: Job): Promise<'ok' | 'error' | 'skipped' | 'cancelled'> {
  const { db, client, bus, workspaceDir, now } = deps;
  let status: 'ok' | 'error' | 'skipped' | 'cancelled' = 'ok';
  let conversationId: string | null = null;
  const ac = new AbortController();
  activeRuns.set(job.id, ac);
  try {
    const midnight = new Date(now());
    midnight.setHours(0, 0, 0, 0);
    const monthly = monthlyCapReached(db, now(), getSettings(db).defaultModel);
    if (getCostSince(db, midnight.toISOString()) >= getSettings(db).dailyCostCap || monthly) {
      status = 'skipped';
      notify(db, bus, { title: 'Plafond de coût atteint', body: `Le job « ${job.name} » n'a pas été exécuté.${monthly ? ` ${monthly}` : ''}` });
      const tomorrow = new Date(now());
      tomorrow.setDate(tomorrow.getDate() + 1);
      tomorrow.setHours(0, 5, 0, 0);
      // Never earlier than the job's own next slot (no double run, no pulling a future once forward).
      const own = job.schedule ? computeNextRun(job.schedule, now()) : null;
      const next = own && own > tomorrow ? own : tomorrow;
      db.prepare('UPDATE jobs SET next_run_at = ? WHERE id = ?').run(next.toISOString(), job.id);
    } else {
      const conv = createConversation(db, { kind: 'job', model: getSettings(db).defaultModel, title: job.name, jobId: job.id });
      conversationId = conv.id;
      addMessage(db, { conversationId, role: 'user', content: PREFIX + job.prompt });
      // runAgent records usage per model call, which feeds the daily cap.
      // Live view: the open conversation reloads at most once per second while the objective runs.
      let lastEmit = 0;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const emitChange = () => { timer = null; lastEmit = Date.now(); bus.emit({ type: 'conversation_updated', conversationId: conv.id }); };
      const onStep = () => { if (!timer) timer = setTimeout(emitChange, Math.max(0, 1000 - (Date.now() - lastEmit))); };
      await runAgent({
        db, client, conversationId, model: conv.model, tools: buildToolset('autonomous'), signal: ac.signal,
        ctx: { db, client, mode: 'autonomous', conversationId, bus, workspaceDir, now },
        extra: [await memoryContext(db, job.prompt, client)], onEvent: onStep,
      });
      if (timer) clearTimeout(timer);
      emitChange();
      if (ac.signal.aborted) {
        status = 'cancelled';
        notify(db, bus, { title: job.name, body: 'Objectif annulé.', conversationId });
      } else {
        const last = getMessages(db, conversationId).filter((m) => m.role === 'assistant' && typeof m.content === 'string' && m.content.trim()).at(-1);
        notify(db, bus, { title: job.name, body: ((last?.content as string | undefined) ?? '(aucune réponse)').slice(0, 300), conversationId });
      }
    }
  } catch (e) {
    status = 'error';
    try { notify(db, bus, { title: job.name, body: `Échec : ${e instanceof Error ? e.message : String(e)}`, ...(conversationId ? { conversationId } : {}) }); } catch { /* keep going */ }
  }
  activeRuns.delete(job.id);
  db.prepare('UPDATE jobs SET last_run_at = ?, last_status = ?, last_conversation_id = ? WHERE id = ?')
    .run(now().toISOString(), status, conversationId, job.id);
  bus.emit({ type: 'job_finished', jobId: job.id, conversationId, status });
  return status;
}

export async function tick(deps: SchedulerDeps): Promise<void> {
  const { db, now } = deps;
  const due = db.prepare('SELECT id FROM jobs WHERE enabled = 1 AND running = 0 AND next_run_at <= ? ORDER BY next_run_at, id')
    .all(now().toISOString()) as { id: number }[];
  for (const { id } of due) {
    let owned = false; // only release a running flag this tick set
    try {
      const job = getJob(db, id);
      if (!job) continue;
      if (!job.schedule) throw new Error('schedule illisible');
      // Atomic claim, rescheduling before running so a missed job fires only once.
      const next = computeNextRun(job.schedule, now())?.toISOString() ?? null;
      const claimed = db.prepare('UPDATE jobs SET running = 1, next_run_at = ? WHERE id = ? AND running = 0 AND enabled = 1 AND next_run_at <= ?')
        .run(next, id, now().toISOString());
      if (Number(claimed.changes) === 0) continue;
      owned = true;
      await runJob(deps, job);
    } catch (e) {
      console.error(`Job ${id} failed`, e);
      // A job that cannot even be scheduled must not fail again every 30 s.
      if (!owned) db.prepare("UPDATE jobs SET enabled = 0, last_status = 'error' WHERE id = ?").run(id);
    } finally {
      // A finished once job has no next run: disable it.
      if (owned) db.prepare('UPDATE jobs SET running = 0, enabled = CASE WHEN next_run_at IS NULL THEN 0 ELSE enabled END WHERE id = ?').run(id);
    }
  }
}

export function startScheduler(deps: SchedulerDeps): () => void {
  deps.db.prepare('UPDATE jobs SET running = 0').run(); // stale flags after a crash
  let busy = false;
  const safeTick = async () => {
    if (busy) return;
    busy = true;
    try { await tick(deps); } catch (e) { console.error('Scheduler tick failed', e); } finally { busy = false; }
  };
  void safeTick();
  const timer = setInterval(() => void safeTick(), 30_000);
  return () => clearInterval(timer);
}
