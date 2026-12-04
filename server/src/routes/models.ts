import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';

export function register(app: FastifyInstance, { client }: AppDeps): void {
  app.get('/api/models', async () => client.listModels());
}
