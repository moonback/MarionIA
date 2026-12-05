import fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import fastifyStatic from '@fastify/static';
import type { DatabaseSync } from 'node:sqlite';
import type { EventBus } from './events.ts';
import type { LlmClient } from './types.ts';
import type { McpManager } from './mcp.ts';
import { register as chat } from './routes/chat.ts';
import { register as conversations } from './routes/conversations.ts';
import { register as memories } from './routes/memories.ts';
import { register as events } from './routes/events.ts';
import { register as models } from './routes/models.ts';
import { register as settings } from './routes/settings.ts';
import { register as tasks } from './routes/tasks.ts';
import { register as jobs } from './routes/jobs.ts';
import { register as usage } from './routes/usage.ts';
import { register as backups } from './routes/backups.ts';
import { register as prompts } from './routes/prompts.ts';
import { register as personas } from './routes/personas.ts';
import { register as files } from './routes/files.ts';
import { register as live } from './routes/live.ts';

export type AppDeps = { db: DatabaseSync; client: LlmClient; bus: EventBus; workspaceDir: string; now?: () => Date; webDist?: string; backupDir?: string; mcp?: McpManager;
  /** Gemini Live (voice conversation); geminiUrl only for tests. */
  geminiKey?: string; geminiUrl?: string };

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
// Port-agnostic on purpose: the Vite dev proxy (5173) and MARION_PORT vary.
const localHostname = (v: string, isUrl: boolean): boolean => {
  try { return LOCAL_HOSTS.has(new URL(isUrl ? v : `http://${v}`).hostname); } catch { return false; }
};

export const isLocalOrigin = (origin: string | undefined): boolean => origin !== undefined && localHostname(origin, true);

export function buildApp(deps: AppDeps, loggerOpts: FastifyServerOptions['logger'] = false): FastifyInstance {
  const app = fastify({ bodyLimit: 25 * 1024 * 1024, logger: loggerOpts }) // base64 images
  // Guards against DNS rebinding (Host) and cross-site requests (Origin).
  app.addHook('onRequest', async (req, reply) => {
    const origin = req.headers.origin;
    const safe = req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS';
    if (!localHostname(req.headers.host ?? '', false) || (!safe && origin !== undefined && !localHostname(origin, true)))
      return reply.code(403).send({ error: 'Forbidden' });
  });
  for (const register of [conversations, chat, models, settings, memories, tasks, jobs, usage, events, backups, prompts, personas, files, live]) register(app, deps);
  if (deps.webDist) app.register(fastifyStatic, { root: deps.webDist });
  app.setNotFoundHandler((req, reply) => {
    const isApi = req.url === '/api' || req.url.startsWith('/api/') || req.url.startsWith('/api?');
    if (deps.webDist && !isApi && (req.method === 'GET' || req.method === 'HEAD')) return reply.sendFile('index.html');
    return reply.code(404).send({ error: 'Not found' });
  });
  return app;
}
