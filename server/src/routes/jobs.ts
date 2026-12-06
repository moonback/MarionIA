import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { getConversation } from '../conversations.ts';
import { runJob } from '../scheduler.ts';
import { createJob, deleteJob, getJob, listJobs, parseSchedule, updateJob } from '../tools/jobs.ts';

const isId = (v: unknown): v is string => typeof v === 'string' && /^\d+$/.test(v);
const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

export function register(app: FastifyInstance, deps: AppDeps): void {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());

  app.get('/api/jobs', async () => listJobs(db));

  // Clear completed run conversations without touching scheduled jobs or active executions.
  app.delete('/api/jobs/runs', async () => {
    const result = db.prepare(`DELETE FROM conversations
      WHERE kind = 'job' AND job_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM jobs WHERE jobs.id = conversations.job_id AND jobs.running = 1)`).run();
    return { deleted: Number(result.changes) };
  });

  app.post('/api/jobs', async (req, reply) => {
    const { name, prompt, schedule, enabled } = (req.body ?? {}) as Record<string, unknown>;
    const s = parseSchedule(schedule);
    if (!nonEmpty(name) || !nonEmpty(prompt) || !s || (enabled !== undefined && typeof enabled !== 'boolean')) return reply.code(400).send({ error: 'champs invalides' });
    return createJob(db, { name: name.trim(), prompt: prompt.trim(), schedule: s, enabled }, now());
  });

  app.patch('/api/jobs/:id', async (req, reply) => {
    const raw = (req.params as { id?: unknown }).id;
    if (!isId(raw)) return reply.code(400).send({ error: 'id invalide' });
    const { name, prompt, schedule, enabled } = (req.body ?? {}) as Record<string, unknown>;
    const s = schedule === undefined ? undefined : parseSchedule(schedule);
    if (s === null || (name !== undefined && !nonEmpty(name)) || (prompt !== undefined && !nonEmpty(prompt)) || (enabled !== undefined && typeof enabled !== 'boolean')) {
      return reply.code(400).send({ error: 'champs invalides' });
    }
    const j = updateJob(db, Number(raw), { name: (name as string | undefined)?.trim(), prompt: (prompt as string | undefined)?.trim(), schedule: s, enabled }, now());
    return j ?? reply.code(404).send({ error: 'Job introuvable' });
  });

  app.delete('/api/jobs/:id', async (req, reply) => {
    const raw = (req.params as { id?: unknown }).id;
    if (!isId(raw)) return reply.code(400).send({ error: 'id invalide' });
    return deleteJob(db, Number(raw)) ? reply.code(204).send() : reply.code(404).send({ error: 'Job introuvable' });
  });

  app.post('/api/jobs/:id/run', async (req, reply) => {
    const raw = (req.params as { id?: unknown }).id;
    if (!isId(raw)) return reply.code(400).send({ error: 'id invalide' });
    const id = Number(raw);
    const job = getJob(db, id);
    if (!job) return reply.code(404).send({ error: 'Job introuvable' });
    // Atomic claim: a concurrent tick or second POST cannot double-run the job.
    if (Number(db.prepare('UPDATE jobs SET running = 1 WHERE id = ? AND running = 0').run(id).changes) === 0) return reply.code(409).send({ error: 'Job déjà en cours' });
    void runJob({ db, client: deps.client, bus: deps.bus, workspaceDir: deps.workspaceDir, now }, job)
      .catch((e) => console.error(`Job ${id} failed`, e))
      .finally(() => { db.prepare('UPDATE jobs SET running = 0 WHERE id = ?').run(id); });
    return reply.code(202).send({ started: true });
  });

  app.get('/api/jobs/:id/runs', async (req, reply) => {
    const raw = (req.params as { id?: unknown }).id;
    if (!isId(raw)) return reply.code(400).send({ error: 'id invalide' });
    const rows = db.prepare('SELECT id FROM conversations WHERE job_id = ? ORDER BY updated_at DESC').all(Number(raw)) as { id: string }[];
    return rows.map((r) => getConversation(db, r.id));
  });
}
