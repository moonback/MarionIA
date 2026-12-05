import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { addMemory, deleteMemory, findMemories, listMemories } from '../tools/memory.ts';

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
  app.delete('/api/memories/:id', async (req, reply) => {
    const ok = deleteMemory(db, Number((req.params as { id: string }).id));
    return ok ? reply.code(204).send() : reply.code(404).send({ error: 'Souvenir introuvable' });
  });
}
