import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { addTask, deleteTask, listTasks, updateTask } from '../tools/tasks.ts';\nimport { logProjectEvent } from '../projects.ts';

const optStr = (v: unknown) => v === undefined || typeof v === 'string';

export function register(app: FastifyInstance, { db }: AppDeps): void {
  app.get('/api/tasks', async (req) => {
    const { includeDone } = req.query as { includeDone?: unknown };
    return listTasks(db, { includeDone: includeDone === '1' });
  });
  app.post('/api/tasks', async (req, reply) => {
    const { title, notes, dueAt, projectId } = (req.body ?? {}) as Record<string, unknown>;
    if (typeof title !== 'string' || !title.trim()) return reply.code(400).send({ error: 'title ne doit pas être vide' });
    if (!optStr(notes) || !(optStr(dueAt) || dueAt === null) || (projectId !== undefined && projectId !== null && typeof projectId !== 'string')) return reply.code(400).send({ error: 'notes et dueAt doivent être du texte' });
    if (typeof projectId === 'string' && !db.prepare('SELECT 1 FROM projects WHERE id=? AND archived=0').get(projectId)) return reply.code(400).send({ error: 'Projet introuvable ou archivé' });\n    const task = addTask(db, { title: title.trim(), notes: notes as string | undefined, dueAt: dueAt as string | null | undefined, projectId: projectId as string | null | undefined });\n    if (task.projectId) logProjectEvent(db,{projectId:task.projectId,kind:'task_created',summary:`Tâche créée : ${task.title}.`,entityType:'task',entityId:String(task.id)});\n    return task;
  });
  app.patch('/api/tasks/:id', async (req, reply) => {
    const raw = (req.params as { id: string }).id;
    if (!/^\d+$/.test(raw)) return reply.code(400).send({ error: 'id invalide' });
    const { done, title, notes, dueAt, projectId } = (req.body ?? {}) as Record<string, unknown>;
    if ((done !== undefined && typeof done !== 'boolean') || !optStr(notes) || !(optStr(dueAt) || dueAt === null)
      || (title !== undefined && (typeof title !== 'string' || !title.trim())) || (projectId !== undefined && projectId !== null && typeof projectId !== 'string')) {
      return reply.code(400).send({ error: 'champs invalides' });
    }
    if (typeof projectId === 'string' && !db.prepare('SELECT 1 FROM projects WHERE id=? AND archived=0').get(projectId)) return reply.code(400).send({ error: 'Projet introuvable ou archivé' });\n    const previous = db.prepare('SELECT project_id FROM tasks WHERE id=?').get(Number(raw)) as {project_id:string|null}|undefined;\n    const t = updateTask(db, Number(raw), { done, title: (title as string | undefined)?.trim(), notes: notes as string | undefined, dueAt: dueAt as string | null | undefined, projectId: projectId as string | null | undefined });\n    const eventProject = t?.projectId ?? previous?.project_id; if (eventProject) logProjectEvent(db,{projectId:eventProject,kind:'task_updated',summary:`Tâche mise à jour : ${t?.title ?? 'tâche'}.`,entityType:'task',entityId:raw});
    return t ?? reply.code(404).send({ error: 'Tâche introuvable' });
  });
  app.delete('/api/tasks/:id', async (req, reply) => {
    const raw = (req.params as { id: string }).id;
    if (!/^\d+$/.test(raw)) return reply.code(400).send({ error: 'id invalide' });
    const task = db.prepare('SELECT project_id,title FROM tasks WHERE id=?').get(Number(raw)) as {project_id:string|null;title:string}|undefined;\n    if (!task || !deleteTask(db, Number(raw))) return reply.code(404).send({ error: 'Tâche introuvable' });\n    if (task.project_id) logProjectEvent(db,{projectId:task.project_id,kind:'task_deleted',summary:`Tâche supprimée : ${task.title}.`,entityType:'task',entityId:raw});\n    return reply.code(204).send();
  });
}
