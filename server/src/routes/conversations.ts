import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { createConversation, deleteConversation, getConversation, getMessages, listConversations, renameConversation, searchConversations } from '../conversations.ts';
import { getSettings } from '../db.ts';

export function register(app: FastifyInstance, { db }: AppDeps): void {
  app.get('/api/conversations', async (req, reply) => {
    const { kind } = req.query as { kind?: string };
    if (kind !== undefined && kind !== 'chat' && kind !== 'job') return reply.code(400).send({ error: 'kind doit être chat ou job' });
    return listConversations(db, kind);
  });

  app.get('/api/search', async (req) => {
    const { q } = req.query as { q?: string };
    return typeof q === 'string' ? searchConversations(db, q.slice(0, 200)) : [];
  });

  app.post('/api/conversations', async (req, reply) => {
    const { model } = (req.body ?? {}) as { model?: unknown };
    if (model !== undefined && (typeof model !== 'string' || !model.trim())) return reply.code(400).send({ error: 'model invalide' });
    return createConversation(db, { kind: 'chat', model: model ?? getSettings(db).defaultModel });
  });

  app.get('/api/conversations/:id', async (req, reply) => {
    const conversation = getConversation(db, (req.params as { id: string }).id);
    if (!conversation) return reply.code(404).send({ error: 'Conversation introuvable' });
    return { conversation, messages: getMessages(db, conversation.id) };
  });

  app.patch('/api/conversations/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { title } = (req.body ?? {}) as { title?: unknown };
    if (!getConversation(db, id)) return reply.code(404).send({ error: 'Conversation introuvable' });
    if (typeof title !== 'string' || !title.trim()) return reply.code(400).send({ error: 'title requis' });
    renameConversation(db, id, title.trim());
    return getConversation(db, id);
  });

  app.delete('/api/conversations/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!getConversation(db, id)) return reply.code(404).send({ error: 'Conversation introuvable' });
    deleteConversation(db, id);
    return reply.code(204).send();
  });
}
