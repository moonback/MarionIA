import type { DatabaseSync } from 'node:sqlite';
import type { EventBus } from './events.ts';
import type { Job, LlmClient } from './types.ts';
import { runAgent } from './agent.ts';
import { addMessage, createConversation, getMessages } from './conversations.ts';
import { getCostSince, getSettings } from './db.ts';
import { memoryContext } from './tools/memory.ts';
import { buildToolset } from './tools/index.ts';
import { notify } from './tools/notify.ts';
import { computeNextRun, getJob } from './tools/jobs.ts';

export { computeNextRun, createJob, deleteJob, getJob, listJobs, updateJob } from './tools/jobs.ts';

export type SchedulerDeps = { db: DatabaseSync; client: LlmClient; bus: EventBus; workspaceDir: string; now: () => Date };

const PREFIX = "Tâche autonome planifiée (pas d'utilisatrice présente, termine par un résumé) : ";

export async function runJob(deps: SchedulerDeps, job: Job): Promise<'ok' | 'error' | 'skipped'> {
  const { db, client, bus, workspaceDir, now } = deps;
  let status: 'ok' | 'error' | 'skipped' = 'ok';
  let conversationId: string | null = null;
  try {
    const midnight = new Date(now());
    midnight.setHours(0, 0, 0, 0);
    if (getCostSince(db, midnight.toISOString()) >= getSettings(db).dailyCostCap) {
      status = 'skipped';
      notify(db, bus, { title: 'Plafond de coût atteint', body: `Le job « ${job.name} » n'a pas été exécuté.` });
      const next = new Date(now());
      next.setDate(next.getDate() + 1);
      next.setHours(0, 5, 0, 0);
      db.prepare('UPDATE jobs SET next_run_at = ? WHERE id = ?').run(next.toISOString(), job.id);
    } else {
      const conv = createConversation(db, { kind: 'job', model: getSettings(db).defaultModel, title: job.name, jobId: job.id });
      conversationId = conv.id;
      addMessage(db, { conversationId, role: 'user', content: PREFIX + job.prompt });
      // runAgent records usage per model call, which feeds the daily cap.
      await runAgent({
        db, client, conversationId, model: conv.model, tools: buildToolset('autonomous'),
        ctx: { db, client, mode: 'autonomous', conversationId, bus, workspaceDir, now },
        extra: [memoryContext(db, job.prompt)], onEvent: () => {},
      });
      const last = getMessages(db, conversationId).filter((m) => m.role === 'assistant' && typeof m.content === 'string' && m.content.trim()).at(-1);
      notify(db, bus, { title: job.name, body: ((last?.content as string | undefined) ?? '(aucune réponse)').slice(0, 300), conversationId });
    }
  } catch (e) {
    status = 'error';
    try { notify(db, bus, { title: job.name, body: `Échec : ${e instanceof Error ? e.message : String(e)}`, ...(conversationId ? { conversationId } : {}) }); } catch { /* keep going */ }
  }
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
    try {
      const job = getJob(db, id);
      if (!job || !job.enabled || job.running) continue;
      // Reschedule before running so a missed job fires only once.
      db.prepare('UPDATE jobs SET running = 1, next_run_at = ? WHERE id = ?').run(computeNextRun(job.schedule, now())?.toISOString() ?? null, id);
      await runJob(deps, job);
    } catch (e) {
      console.error(`Job ${id} failed`, e);
    } finally {
      // A finished once job has no next run: disable it.
      db.prepare('UPDATE jobs SET running = 0, enabled = CASE WHEN next_run_at IS NULL THEN 0 ELSE enabled END WHERE id = ?').run(id);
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
