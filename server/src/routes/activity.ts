import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { listActivity } from '../activity.ts';

export function register(app: FastifyInstance, deps: AppDeps): void {
  // Journal des actions de Marion, du plus récent au plus ancien. `before` = id de la dernière entrée lue (pagination).
  app.get('/api/activity', async (req, reply) => {
    const q = req.query as { limit?: unknown; before?: unknown; source?: unknown; kind?: unknown };
    const limit = q.limit === undefined ? 100 : Number(q.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) return reply.code(400).send({ error: 'limit doit être un entier entre 1 et 500', field: 'limit' });
    if (q.before !== undefined && (typeof q.before !== 'string' || !/^\d+$/.test(q.before))) return reply.code(400).send({ error: 'before : identifiant attendu', field: 'before' });
    if (q.source !== undefined && typeof q.source !== 'string') return reply.code(400).send({ error: 'source invalide', field: 'source' });
    if (q.kind !== undefined && q.kind !== 'model' && q.kind !== 'tool') return reply.code(400).send({ error: 'kind : model ou tool', field: 'kind' });
    return listActivity(deps.db, {
      limit,
      ...(q.before !== undefined ? { before: Number(q.before) } : {}),
      ...(q.source ? { source: q.source } : {}),
      ...(q.kind ? { kind: q.kind } : {}),
    });
  });
}
