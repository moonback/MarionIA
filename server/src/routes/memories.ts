import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { addMemory, deleteMemory, findMemories, listMemories, suggestMemories } from '../tools/memory.ts';
import { getConversation } from '../conversations.ts';

export function register(app: FastifyInstance, { db, client }: AppDeps): void {
  app.get('/api/memories', async (req) => {
    const { q } = req.query as { q?: string };
    return q?.trim() ? findMemories(db, client, q, 50) : listMemories(db);
  });
  app.post('/api/memories', async (req, reply) => {
    const { content, tags } = (req.body ?? {}) as { content?: unknown; tags?: unknown };
    if (typeof content !== 'string' || !content.trim()) return reply.code(400).send({ error: 'content ne doit pas être vide' });
    return addMemory(db, content.trim(), typeof tags === 'string' ? tags : '');
  });
  app.post('/api/conversations/:id/memory-suggestions', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!getConversation(db, id)) return reply.code(404).send({ error: 'Conversation introuvable' });
    try { return { facts: await suggestMemories(db, client, id) }; }
    catch (e) { return reply.code(502).send({ error: e instanceof Error ? e.message : String(e) }); }
  });
  app.delete('/api/memories/:id', async (req, reply) => {
    const ok = deleteMemory(db, Number((req.params as { id: string }).id));
    return ok ? reply.code(204).send() : reply.code(404).send({ error: 'Souvenir introuvable' });
  });
}
