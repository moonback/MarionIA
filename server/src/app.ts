import fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import type { DatabaseSync } from 'node:sqlite';
import type { EventBus } from './events.ts';
import type { LlmClient } from './types.ts';
import { register as chat } from './routes/chat.ts';
import { register as conversations } from './routes/conversations.ts';
import { register as memories } from './routes/memories.ts';
import { register as events } from './routes/events.ts';
import { register as models } from './routes/models.ts';
import { register as settings } from './routes/settings.ts';
import { register as tasks } from './routes/tasks.ts';
import { register as jobs } from './routes/jobs.ts';
import { register as usage } from './routes/usage.ts';

export type AppDeps = { db: DatabaseSync; client: LlmClient; bus: EventBus; workspaceDir: string; now?: () => Date; webDist?: string };

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = fastify({ bodyLimit: 25 * 1024 * 1024 }) // base64 images;
  for (const register of [conversations, chat, models, settings, memories, tasks, jobs, usage, events]) register(app, deps);
  if (deps.webDist) app.register(fastifyStatic, { root: deps.webDist });
  return app;
}
