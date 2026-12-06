import type { DatabaseSync } from 'node:sqlite';
import type { ToolDef } from '../types.ts';
import { logProjectEvent } from '../projects.ts';

export type Task = { id: number; title: string; notes: string; dueAt: string | null; done: boolean; createdAt: string; doneAt: string | null; projectId?: string | null };

const toTask = (r: any): Task => ({
  id: Number(r.id), title: r.title, notes: r.notes ?? '', dueAt: r.due_at ?? null,
  done: Number(r.done) === 1, createdAt: r.created_at, doneAt: r.done_at ?? null, projectId: r.project_id ?? null,
});

export function addTask(db: DatabaseSync, t: { title: string; notes?: string; dueAt?: string | null; projectId?: string | null }): Task {
  const createdAt = new Date().toISOString();
  const r = db.prepare('INSERT INTO tasks (title, notes, due_at, created_at, project_id) VALUES (?,?,?,?,?)').run(t.title, t.notes ?? '', t.dueAt ?? null, createdAt, t.projectId ?? null);
  return toTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(Number(r.lastInsertRowid)));
}

export function listTasks(db: DatabaseSync, opts: { includeDone?: boolean; projectId?: string | null } = {}): Task[] {
  const clauses = [opts.includeDone ? '' : 'done = 0', opts.projectId !== undefined ? 'project_id IS ?' : ''].filter(Boolean);
  const where = clauses.length ? 'WHERE ' + clauses.join(' AND ') : '';
  // Undone first, then by due date (no due date last), then by id.
  return db.prepare(`SELECT * FROM tasks ${where} ORDER BY done, due_at IS NULL, due_at, id`).all(...(opts.projectId !== undefined ? [opts.projectId] : [])).map(toTask);
}

export function updateTask(db: DatabaseSync, id: number, p: { done?: boolean; title?: string; notes?: string; dueAt?: string | null; projectId?: string | null }): Task | null {
  const cur = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as any;
  if (!cur) return null;
  const done = p.done === undefined ? Number(cur.done) : p.done ? 1 : 0;
  const doneAt = done === Number(cur.done) ? cur.done_at : done ? new Date().toISOString() : null;
  db.prepare('UPDATE tasks SET title=?, notes=?, due_at=?, done=?, done_at=?, project_id=? WHERE id=?')
    .run(p.title ?? cur.title, p.notes ?? cur.notes, p.dueAt === undefined ? cur.due_at : p.dueAt, done, doneAt, p.projectId === undefined ? cur.project_id : p.projectId, id);
  return toTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(id));
}

export function completeTask(db: DatabaseSync, id: number): boolean {
  return updateTask(db, id, { done: true }) !== null;
}

export function deleteTask(db: DatabaseSync, id: number): boolean {
  return Number(db.prepare('DELETE FROM tasks WHERE id = ?').run(id).changes) > 0;
}

/** What a task tool changed, returned as its JSON result: the chat shows it as one readable line. */
export type TaskChange = { action: 'added' | 'updated' | 'completed'; task: Task };
const change = (action: TaskChange['action'], task: Task) => JSON.stringify({ action, task } satisfies TaskChange);

// A missing conversation context means the global (non-project) task list.
function conversationProject(db: DatabaseSync, conversationId: string | undefined): { project_id: string | null } | undefined {
  if (!conversationId) return undefined;
  return db.prepare('SELECT project_id FROM conversations WHERE id = ?').get(conversationId) as { project_id: string | null } | undefined;
}

export const taskTools: ToolDef[] = [
  {
    name: 'task_add', autonomousSafe: true,
    description: "Ajoute une tâche à la liste de l'utilisatrice (échéance optionnelle, format ISO 8601).",
    parameters: { type: 'object', properties: { title: { type: 'string' }, notes: { type: 'string' }, dueAt: { type: 'string', description: 'date ISO 8601' } }, required: ['title'] },
    async run(args, ctx) {
      const title = String(args?.title ?? '').trim();
      if (!title) throw new Error('title est requis');
      const project = conversationProject(ctx.db, ctx.conversationId);
      const t = addTask(ctx.db, { title, notes: args.notes ? String(args.notes) : '', dueAt: args.dueAt ? String(args.dueAt) : null, projectId: project?.project_id ?? null });
      if (t.projectId) logProjectEvent(ctx.db,{projectId:t.projectId,kind:'task_created',summary:`Tâche créée : ${t.title}.`,entityType:'task',entityId:String(t.id)},ctx.now());
      return change('added', t);
    },
  },
  {
    name: 'task_update', autonomousSafe: true,
    description: "Modifie une tâche existante : titre, notes ou échéance (ISO 8601 ; chaîne vide pour retirer l'échéance). Ne change que les champs donnés.",
    parameters: {
      type: 'object',
      properties: { id: { type: 'number' }, title: { type: 'string' }, notes: { type: 'string' }, dueAt: { type: 'string', description: 'date ISO 8601, ou "" pour retirer' } },
      required: ['id'],
    },
    async run(args, ctx) {
      const project = conversationProject(ctx.db, ctx.conversationId);
      const current = ctx.db.prepare('SELECT project_id FROM tasks WHERE id = ?').get(Number(args?.id)) as { project_id: string | null } | undefined;
      if ((current?.project_id ?? null) !== (project?.project_id ?? null)) throw new Error('Cette tâche ne fait pas partie du périmètre de la conversation.');
      const p: { title?: string; notes?: string; dueAt?: string | null } = {};
      if (args?.title !== undefined) {
        p.title = String(args.title).trim();
        if (!p.title) throw new Error('title ne doit pas être vide');
      }
      if (args?.notes !== undefined) p.notes = String(args.notes);
      if (args?.dueAt !== undefined) p.dueAt = String(args.dueAt).trim() || null;
      if (!Object.keys(p).length) throw new Error('rien à modifier : donne title, notes ou dueAt');
      const t = updateTask(ctx.db, Number(args?.id), p);
      if (!t) throw new Error('Tâche introuvable');
      if (t.projectId) logProjectEvent(ctx.db,{projectId:t.projectId,kind:'task_updated',summary:`Tâche mise à jour : ${t.title}.`,entityType:'task',entityId:String(t.id)},ctx.now());
      return change('updated', t);
    },
  },
  {
    name: 'task_list', autonomousSafe: true,
    description: 'Liste les tâches (les non faites par défaut).',
    parameters: { type: 'object', properties: { includeDone: { type: 'boolean' } } },
    async run(args, ctx) {
      const project = conversationProject(ctx.db, ctx.conversationId);
      const ts = listTasks(ctx.db, { includeDone: !!args?.includeDone, projectId: project?.project_id ?? null });
      return ts.length ? ts.map((t) => `[${t.id}] ${t.done ? '(faite) ' : ''}${t.title}${t.dueAt ? ` — échéance ${t.dueAt}` : ''}`).join('\n') : 'Aucune tâche.';
    },
  },
  {
    name: 'task_complete', autonomousSafe: true,
    description: 'Marque une tâche comme faite.',
    parameters: { type: 'object', properties: { id: { type: 'number' } }, required: ['id'] },
    async run(args, ctx) {
      const project = conversationProject(ctx.db, ctx.conversationId);
      const current = ctx.db.prepare('SELECT project_id FROM tasks WHERE id = ?').get(Number(args?.id)) as { project_id: string | null } | undefined;
      if ((current?.project_id ?? null) !== (project?.project_id ?? null)) throw new Error('Cette tâche ne fait pas partie du périmètre de la conversation.');
      const t = updateTask(ctx.db, Number(args?.id), { done: true });
      if (!t) throw new Error('Tâche introuvable');
      if (t.projectId) logProjectEvent(ctx.db,{projectId:t.projectId,kind:'task_completed',summary:`Tâche terminée : ${t.title}.`,entityType:'task',entityId:String(t.id)},ctx.now());
      return change('completed', t);
    },
  },
];
