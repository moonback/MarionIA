import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { createUpdateService, readAppVersion, UpdateError } from '../update.ts';

/** Update status from the GitHub release, and download / restart of the installed app. */
export function register(app: FastifyInstance, deps: AppDeps): void {
  const service = deps.update ?? createUpdateService({ currentVersion: readAppVersion() });
  app.get('/api/update', async (req) => service.info((req.query as { force?: string }).force === '1'));
  app.post('/api/update/download', async (_req, reply) => {
    try { service.download(); } catch (e) { return reply.code(409).send({ error: (e as Error).message }); }
    return reply.code(202).send({ started: true });
  });
  app.post('/api/update/restart', async (_req, reply) => {
    try { service.restart(); } catch (e) {
      if (e instanceof UpdateError) return reply.code(409).send({ error: e.message });
      throw e;
    }
    return reply.code(202).send({ restarting: true });
  });
}
