import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { branchConversation, createConversation, deleteConversation, getConversation, getMessages, listConversations, renameConversation, searchConversations, setConversationFlags, setConversationOrganization } from '../conversations.ts';
import { LABEL_KEYS, type Label } from '../types.ts';
import { getSettings } from '../db.ts';
import { showVariant, variantInfo } from '../variants.ts';
import { getPersona } from '../personas.ts';
import { getProject, logProjectEvent } from '../projects.ts';

export function register(app: FastifyInstance, { db }: AppDeps): void {
  app.get('/api/conversations', async (req, reply) => {
    const { kind, archived } = req.query as { kind?: string; archived?: string };
    if (kind !== undefined && kind !== 'chat' && kind !== 'job') return reply.code(400).send({ error: 'kind doit être chat ou job' });
    return listConversations(db, kind, archived === '1');
  });

  app.get('/api/search', async (req) => {
    const { q } = req.query as { q?: string };
    return typeof q === 'string' ? searchConversations(db, q.slice(0, 200)) : [];
  });

  app.post('/api/conversations', async (req, reply) => {
    const { model, projectId } = (req.body ?? {}) as { model?: unknown; projectId?: unknown };
    if (model !== undefined && (typeof model !== 'string' || !model.trim())) return reply.code(400).send({ error: 'model invalide' });
    if (projectId !== undefined && projectId !== null && typeof projectId !== 'string') return reply.code(400).send({ error: 'projectId invalide' });
    const project = typeof projectId === 'string' ? getProject(db, projectId) : null;
    if (projectId && !project) return reply.code(404).send({ error: 'Projet introuvable' });
    if (project?.archived) return reply.code(409).send({ error: 'Projet archivé' });
    const conversation = createConversation(db, { kind: 'chat', model: model ?? project?.model ?? getSettings(db).defaultModel, projectId: project?.id ?? null });
    if (project) logProjectEvent(db, { projectId: project.id, kind: 'conversation_created', summary: 'Conversation créée dans le projet.', entityType: 'conversation', entityId: conversation.id });
    return conversation;
  });

  app.get('/api/conversations/:id', async (req, reply) => {
    const conversation = getConversation(db, (req.params as { id: string }).id);
    if (!conversation) return reply.code(404).send({ error: 'Conversation introuvable' });
    return { conversation, messages: getMessages(db, conversation.id), variants: variantInfo(db, conversation.id) };
  });

  app.post('/api/conversations/:id/variants/:n', async (req, reply) => {
    const { id, n } = req.params as { id: string; n: string };
    if (!getConversation(db, id)) return reply.code(404).send({ error: 'Conversation introuvable' });
    if (!/^\d{1,4}$/.test(n) || !showVariant(db, id, Number(n))) return reply.code(404).send({ error: 'Variante introuvable' });
    return { messages: getMessages(db, id), variants: variantInfo(db, id) };
  });

  app.post('/api/conversations/:id/branch', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { turn } = (req.body ?? {}) as { turn?: unknown };
    if (!getConversation(db, id)) return reply.code(404).send({ error: 'Conversation introuvable' });
    if (typeof turn !== 'number' || !Number.isInteger(turn) || turn < 0) return reply.code(400).send({ error: 'turn doit être un entier positif' });
    return branchConversation(db, id, turn) ?? reply.code(404).send({ error: 'Message introuvable' });
  });

  app.patch('/api/conversations/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as { title?: unknown; pinned?: unknown; archived?: unknown; personaId?: unknown; folder?: unknown; label?: unknown; projectId?: unknown };
    if (!getConversation(db, id)) return reply.code(404).send({ error: 'Conversation introuvable' });
    const { title, pinned, archived, personaId, folder, label, projectId } = body;
    if (Object.keys(body).some((k) => !['title', 'pinned', 'archived', 'personaId', 'folder', 'label', 'projectId'].includes(k)) || Object.keys(body).length === 0)
      return reply.code(400).send({ error: 'title, pinned, archived, personaId, folder ou label attendu' });
    // folder: free name (null to remove it); label: one of LABEL_KEYS (null to remove it).
    if (folder !== undefined && folder !== null && (typeof folder !== 'string' || !folder.trim() || folder.trim().length > 60))
      return reply.code(400).send({ error: 'folder : nom de 1 à 60 caractères, ou null' });
    if (label !== undefined && label !== null && !(LABEL_KEYS as readonly unknown[]).includes(label))
      return reply.code(400).send({ error: 'label : couleur inconnue' });
    const persona = typeof personaId === 'number' ? getPersona(db, personaId) : null;
    const targetProject = typeof projectId === 'string' ? getProject(db, projectId) : null;
    if (projectId !== undefined && projectId !== null && (!targetProject || targetProject.archived)) return reply.code(400).send({ error: 'Projet introuvable ou archivé' });
    if (personaId !== undefined && personaId !== null && !persona) return reply.code(400).send({ error: 'personaId : persona introuvable' });
    if (title !== undefined && (typeof title !== 'string' || !title.trim())) return reply.code(400).send({ error: 'title ne doit pas être vide' });
    for (const [k, v] of [['pinned', pinned], ['archived', archived]] as const)
      if (v !== undefined && typeof v !== 'boolean') return reply.code(400).send({ error: `${k} doit être un booléen` });
    db.exec('BEGIN');
    try {
      if (typeof title === 'string') renameConversation(db, id, title.trim());
      setConversationFlags(db, id, { pinned: pinned as boolean | undefined, archived: archived as boolean | undefined });
      if (folder !== undefined || label !== undefined)
        setConversationOrganization(db, id, { folder: folder === undefined ? undefined : folder === null ? null : (folder as string).trim(), label: label as Label | null | undefined });
      // Choosing a persona also switches to its model, if it has one.
      if (personaId !== undefined) db.prepare('UPDATE conversations SET persona_id = ?, model = COALESCE(?, model) WHERE id = ?').run(persona?.id ?? null, persona?.model ?? null, id);
      if (projectId !== undefined) { const previous = getConversation(db,id)?.projectId; db.prepare('UPDATE conversations SET project_id = ? WHERE id = ?').run(targetProject?.id ?? null,id); if (targetProject) logProjectEvent(db,{projectId:targetProject.id,kind:'conversation_linked',summary:'Conversation associée au projet.',entityType:'conversation',entityId:id}); if (previous && previous !== targetProject?.id) logProjectEvent(db,{projectId:previous,kind:'conversation_unlinked',summary:'Conversation retirée du projet.',entityType:'conversation',entityId:id}); }
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return getConversation(db, id);
  });

  // A finished objective becomes an ordinary chat, so the conversation can be continued (same as Telegram does).
  app.post('/api/conversations/:id/continue', async (req, reply) => {
    const { id } = req.params as { id: string };
    const conv = getConversation(db, id);
    if (!conv) return reply.code(404).send({ error: 'Conversation introuvable' });
    if (conv.kind !== 'job') return reply.code(409).send({ error: 'Cette conversation est déjà une discussion.' });
    const job = db.prepare('SELECT running FROM jobs WHERE id = ?').get(conv.jobId ?? -1) as { running: number } | undefined;
    if (job?.running) return reply.code(409).send({ error: 'L’objectif est encore en cours.' });
    db.prepare("UPDATE conversations SET kind = 'chat' WHERE id = ?").run(id);
    return getConversation(db, id);
  });

  // Every chat (web and Telegram, archived included). Scheduled job runs stay: they belong to their job's history.
  app.delete('/api/conversations', async () => {
    const { changes } = db.prepare("DELETE FROM conversations WHERE kind = 'chat'").run(); // messages and variants cascade
    return { deleted: Number(changes) };
  });

  app.delete('/api/conversations/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!getConversation(db, id)) return reply.code(404).send({ error: 'Conversation introuvable' });
    deleteConversation(db, id);
    return reply.code(204).send();
  });
}
