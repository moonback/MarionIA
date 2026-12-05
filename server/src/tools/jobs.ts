import type { DatabaseSync } from 'node:sqlite';
import type { Job, Schedule, ToolDef } from '../types.ts';

export function computeNextRun(s: Schedule, after: Date): Date | null {
  if (s.type === 'once') { const at = new Date(s.at); return at > after ? at : null; }
  if (s.type === 'interval') return new Date(after.getTime() + Math.max(s.minutes, 5) * 60_000);
  const [h, m] = s.time.split(':').map(Number);
  const d = new Date(after);
  d.setHours(h, m, 0, 0); // local time: the platform handles DST
  while (d <= after || (s.type === 'weekly' && d.getDay() !== s.day)) { d.setDate(d.getDate() + 1); d.setHours(h, m, 0, 0); }
  return d;
}

/** Returns a clean Schedule, or null if the input is invalid. */
export function parseSchedule(s: any): Schedule | null {
  // A once without `at` is a "goal": due immediately.
  if (s?.type === 'once' && (s.at === undefined || s.at === '')) return { type: 'once', at: '' };
  if (s?.type === 'once' && typeof s.at === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s.at) && !Number.isNaN(Date.parse(s.at))) return { type: 'once', at: s.at };
  if (s?.type === 'interval' && Number.isInteger(s.minutes) && s.minutes >= 5 && s.minutes <= 525_600) return { type: 'interval', minutes: s.minutes };
  const time = typeof s?.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s.time);
  if (s?.type === 'daily' && time) return { type: 'daily', time: s.time };
  if (s?.type === 'weekly' && time && Number.isInteger(s.day) && s.day >= 0 && s.day <= 6) return { type: 'weekly', day: s.day, time: s.time };
  return null;
}

// A once job whose date has passed is due immediately: that is a "goal".
const firstRun = (s: Schedule, now: Date): Date | null => computeNextRun(s, now) ?? (s.type === 'once' ? now : null);

const safeParse = (s: string): Schedule | null => { try { return JSON.parse(s); } catch { return null; } };

const toJob = (r: any): Job => ({
  id: Number(r.id), name: r.name, prompt: r.prompt, schedule: safeParse(r.schedule_json), enabled: Number(r.enabled) === 1,
  nextRunAt: r.next_run_at ?? null, lastRunAt: r.last_run_at ?? null, lastStatus: r.last_status ?? null,
  lastConversationId: r.last_conversation_id ?? null, running: Number(r.running) === 1, createdAt: r.created_at,
});

export function getJob(db: DatabaseSync, id: number): Job | null {
  const r = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
  return r ? toJob(r) : null;
}
export const listJobs = (db: DatabaseSync): Job[] => db.prepare('SELECT * FROM jobs ORDER BY id').all().map(toJob);

export function createJob(db: DatabaseSync, i: { name: string; prompt: string; schedule: Schedule; enabled?: boolean }, now: Date): Job {
  const r = db.prepare('INSERT INTO jobs (name, prompt, schedule_json, enabled, next_run_at, created_at) VALUES (?,?,?,?,?,?)')
    .run(i.name, i.prompt, JSON.stringify(i.schedule), i.enabled === false ? 0 : 1, firstRun(i.schedule, now)?.toISOString() ?? null, now.toISOString());
  return getJob(db, Number(r.lastInsertRowid))!;
}

export function updateJob(db: DatabaseSync, id: number, p: { name?: string; prompt?: string; schedule?: Schedule; enabled?: boolean }, now: Date): Job | null {
  const cur = getJob(db, id);
  if (!cur) return null;
  const schedule = p.schedule ?? cur.schedule;
  const enabled = p.enabled ?? cur.enabled;
  const recompute = schedule !== null && (p.schedule !== undefined || (enabled && cur.nextRunAt === null));
  const next = recompute ? firstRun(schedule!, now)?.toISOString() ?? null : cur.nextRunAt;
  db.prepare('UPDATE jobs SET name=?, prompt=?, schedule_json=?, enabled=?, next_run_at=? WHERE id=?')
    .run(p.name ?? cur.name, p.prompt ?? cur.prompt, JSON.stringify(schedule), enabled ? 1 : 0, next, id);
  return getJob(db, id);
}

export const deleteJob = (db: DatabaseSync, id: number): boolean => Number(db.prepare('DELETE FROM jobs WHERE id = ?').run(id).changes) > 0;

export const jobTools: ToolDef[] = [
  {
    name: 'schedule_job', autonomousSafe: false,
    description: "Planifie une tâche autonome. schedule: {type:'once',at:ISO} | {type:'interval',minutes>=5} | {type:'daily',time:'HH:MM'} | {type:'weekly',day:0-6 (0 = dimanche),time:'HH:MM'}.",
    parameters: {
      type: 'object',
      properties: { name: { type: 'string' }, prompt: { type: 'string' }, schedule: { type: 'object' } },
      required: ['name', 'prompt', 'schedule'],
    },
    async run(args, ctx) {
      const name = String(args?.name ?? '').trim(), prompt = String(args?.prompt ?? '').trim();
      const schedule = parseSchedule(args?.schedule);
      if (!name || !prompt) throw new Error('name et prompt sont requis');
      if (!schedule) throw new Error('schedule invalide');
      const j = createJob(ctx.db, { name, prompt, schedule }, ctx.now());
      return `Job planifié (id ${j.id}), prochaine exécution : ${j.nextRunAt}.`;
    },
  },
  {
    name: 'cancel_job', autonomousSafe: false,
    description: 'Annule (supprime) un job planifié.',
    parameters: { type: 'object', properties: { id: { type: 'number' } }, required: ['id'] },
    async run(args, ctx) { return deleteJob(ctx.db, Number(args?.id)) ? 'Job annulé.' : 'Job introuvable.'; },
  },
  {
    name: 'list_jobs', autonomousSafe: true,
    description: 'Liste les jobs planifiés.',
    parameters: { type: 'object', properties: {} },
    async run(_args, ctx) {
      const js = listJobs(ctx.db);
      return js.length ? js.map((j) => `[${j.id}] ${j.name} ${JSON.stringify(j.schedule)}${j.enabled ? '' : ' (désactivé)'} — prochaine : ${j.nextRunAt ?? 'aucune'}`).join('\n') : 'Aucun job.';
    },
  },
];
