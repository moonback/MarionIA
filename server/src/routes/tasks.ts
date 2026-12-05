import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { addTask, deleteTask, listTasks, updateTask } from '../tools/tasks.ts';

const optStr = (v: unknown) => v === undefined || typeof v === 'string';

export function register(app: FastifyInstance, { db }: AppDeps): void {
  app.get('/api/tasks', async (req) => {
    const { includeDone } = req.query as { includeDone?: unknown };
    return listTasks(db, { includeDone: includeDone === '1' });
  });
  app.post('/api/tasks', async (req, reply) => {
    const { title, notes, dueAt } = (req.body ?? {}) as Record<string, unknown>;
    if (typeof title !== 'string' || !title.trim()) return reply.code(400).send({ error: 'title ne doit pas être vide' });
    if (!optStr(notes) || !(optStr(dueAt) || dueAt === null)) return reply.code(400).send({ error: 'notes et dueAt doivent être du texte' });
    return addTask(db, { title: title.trim(), notes: notes as string | undefined, dueAt: dueAt as string | null | undefined });
  });
  app.patch('/api/tasks/:id', async (req, reply) => {
    const raw = (req.params as { id: string }).id;
    if (!/^\d+$/.test(raw)) return reply.code(400).send({ error: 'id invalide' });
    const { done, title, notes, dueAt } = (req.body ?? {}) as Record<string, unknown>;
    if ((done !== undefined && typeof done !== 'boolean') || !optStr(notes) || !(optStr(dueAt) || dueAt === null)
      || (title !== undefined && (typeof title !== 'string' || !title.trim()))) {
      return reply.code(400).send({ error: 'champs invalides' });
    }
    const t = updateTask(db, Number(raw), { done, title: (title as string | undefined)?.trim(), notes: notes as string | undefined, dueAt: dueAt as string | null | undefined });
    return t ?? reply.code(404).send({ error: 'Tâche introuvable' });
  });
  app.delete('/api/tasks/:id', async (req, reply) => {
    const raw = (req.params as { id: string }).id;
    if (!/^\d+$/.test(raw)) return reply.code(400).send({ error: 'id invalide' });
    return deleteTask(db, Number(raw)) ? reply.code(204).send() : reply.code(404).send({ error: 'Tâche introuvable' });
  });
}
