import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { indexKnowledge, knowledgeStatus } from '../knowledge.ts';

export function register(app: FastifyInstance, { db, client }: AppDeps): void {
  app.get('/api/knowledge', async () => knowledgeStatus(db));
  app.post('/api/knowledge/reindex', async (_req, reply) => {
    try { return { ...(await indexKnowledge(db, client)), status: knowledgeStatus(db) }; }
    catch (e) { return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) }); }
  });
}
