import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { getSettings } from '../db.ts';
import { listJobs } from '../tools/jobs.ts';
import { listTasks, type Task } from '../tools/tasks.ts';
import type { Job } from '../types.ts';
import { usageSummary } from './usage.ts';

const UPCOMING = 5;

export type UpcomingRun = { id: number; name: string; nextRunAt: string };
export type Dashboard = {
  tasks: { items: Task[]; overdue: number };
  upcoming: UpcomingRun[];
  spend: { today: number; cap: number };
  suggestions: string[];
};

const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`;

/** Open tasks due today or earlier (overdue ones included), oldest first. Local midnight is the day boundary. */
export function todayTasks(tasks: Task[], now: Date): { items: Task[]; overdue: number } {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  const due = tasks
    .filter((t) => !t.done && t.dueAt !== null && Date.parse(t.dueAt) < tomorrow)
    .sort((a, b) => Date.parse(a.dueAt!) - Date.parse(b.dueAt!));
  return { items: due, overdue: due.filter((t) => Date.parse(t.dueAt!) < start).length };
}

/** The next few enabled scheduled runs, soonest first. */
export function upcomingRuns(jobs: Job[]): UpcomingRun[] {
  return jobs
    .filter((j): j is Job & { nextRunAt: string } => j.enabled && j.nextRunAt !== null)
    .sort((a, b) => Date.parse(a.nextRunAt) - Date.parse(b.nextRunAt))
    .slice(0, UPCOMING)
    .map((j) => ({ id: j.id, name: j.name, nextRunAt: j.nextRunAt }));
}

/** At most three short hints; each one points at something the user can act on. */
export function suggest(o: { overdue: number; enabledJobs: number; today: number; cap: number }): string[] {
  const out: string[] = [];
  if (o.overdue > 0) out.push(`Tu as ${plural(o.overdue, 'tâche')} en retard : ouvre Tâches pour les reprendre.`);
  if (o.cap > 0 && o.today >= 0.8 * o.cap) out.push(`Tu as déjà dépensé ${Math.round((o.today / o.cap) * 100)} % du plafond journalier.`);
  if (o.enabledJobs === 0) out.push('Aucune tâche planifiée : une routine (le briefing du matin, par exemple) peut t’aider.');
  return out.slice(0, 3);
}

export function register(app: FastifyInstance, deps: AppDeps): void {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());
  app.get('/api/dashboard', async (): Promise<Dashboard> => {
    const at = now();
    const tasks = todayTasks(listTasks(db), at);
    const jobs = listJobs(db);
    const today = usageSummary(db, 1, at).today;
    const cap = getSettings(db).dailyCostCap;
    const enabledJobs = jobs.filter((j) => j.enabled).length;
    return { tasks, upcoming: upcomingRuns(jobs), spend: { today, cap }, suggestions: suggest({ overdue: tasks.overdue, enabledJobs, today, cap }) };
  });
}
