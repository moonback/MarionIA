import { timingSafeEqual } from 'node:crypto';
import fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import fastifyStatic from '@fastify/static';
import type { DatabaseSync } from 'node:sqlite';
import type { EventBus } from './events.ts';
import type { LlmClient } from './types.ts';
import type { McpManager } from './mcp.ts';
import type { TelegramService } from './telegram/index.ts';
import type { BrowserManager } from './browser/browserManager.ts';
import type { UpdateService } from './update.ts';
import type { ImprovementBenchmarkProvider } from './selfImprovement/benchmark.ts';
import { register as chat } from './routes/chat.ts';
import { register as conversations } from './routes/conversations.ts';
import { register as memories } from './routes/memories.ts';
import { register as events } from './routes/events.ts';
import { register as models } from './routes/models.ts';
import { register as settings } from './routes/settings.ts';
import { register as tasks } from './routes/tasks.ts';
import { register as jobs } from './routes/jobs.ts';
import { register as usage } from './routes/usage.ts';
import { register as activity } from './routes/activity.ts';
import { register as dashboard } from './routes/dashboard.ts';
import { register as backups } from './routes/backups.ts';
import { register as prompts } from './routes/prompts.ts';
import { register as personas } from './routes/personas.ts';
import { register as files } from './routes/files.ts';
import { register as voice } from './routes/voice.ts';
import { register as telegram } from './routes/telegram.ts';
import { register as knowledge } from './routes/knowledge.ts';
import { register as browser } from './routes/browser.ts';
import { register as update } from './routes/update.ts';
import { register as projects } from './routes/projects.ts';
import { register as agentOrchestration } from './routes/agentOrchestration.ts';
import { register as autonomousObjectives } from './routes/autonomousObjectives.ts';
import { register as selfImprovement } from './routes/selfImprovement.ts';

export type AppDeps = {
  db: DatabaseSync;
  client: LlmClient;
  bus: EventBus;
  workspaceDir: string;
  now?: () => Date;
  webDist?: string;
  backupDir?: string;
  mcp?: McpManager;
  geminiApiKey?: string;
  telegram?: TelegramService;
  browser?: BrowserManager;
  update?: UpdateService;
  improvementBenchmarkProvider?: ImprovementBenchmarkProvider;
  accessToken?: string;
  allowedHosts?: string[];
};

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

const requestHostname = (value: string, isUrl: boolean): string | undefined => {
  try {
    return new URL(isUrl ? value : `http://${value}`).hostname.toLowerCase();
  } catch {
    return undefined;
  }
};

const allowedHostname = (value: string, isUrl: boolean, allowedHosts: Set<string>): boolean => {
  const hostname = requestHostname(value, isUrl);
  return hostname !== undefined && (LOCAL_HOSTS.has(hostname) || allowedHosts.has(hostname));
};

const hasValidBasicAuth = (authorization: string | undefined, expectedToken: string): boolean => {
  if (!authorization?.startsWith('Basic ')) return false;
  try {
    const decoded = Buffer.from(authorization.slice(6), 'base64').toString('utf8');
    const separator = decoded.indexOf(':');
    if (separator < 0 || decoded.slice(0, separator) !== 'marion') return false;
    const supplied = Buffer.from(decoded.slice(separator + 1));
    const expected = Buffer.from(expectedToken);
    return supplied.length === expected.length && timingSafeEqual(supplied, expected);
  } catch {
    return false;
  }
};

export function buildApp(deps: AppDeps, loggerOpts: FastifyServerOptions['logger'] = false): FastifyInstance {
  const app = fastify({ bodyLimit: 25 * 1024 * 1024, logger: loggerOpts });
  const allowedHosts = new Set(deps.allowedHosts ?? []);
  if (deps.browser) app.addHook('onClose', async () => { await deps.browser!.shutdown(); });
  app.addHook('onRequest', async (req, reply) => {
    const origin = req.headers.origin;
    const safe = req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS';
    const hostAllowed = allowedHostname(req.headers.host ?? '', false, allowedHosts);
    const originAllowed = origin === undefined || allowedHostname(origin, true, allowedHosts);

    if (!hostAllowed || (!safe && !originAllowed) || (deps.accessToken && !safe && origin === undefined)) {
      return reply.code(403).send({ error: 'Forbidden' });
    }

    if (deps.accessToken && !hasValidBasicAuth(req.headers.authorization, deps.accessToken)) {
      reply.header('WWW-Authenticate', 'Basic realm="MarionIA", charset="UTF-8"');
      return reply.code(401).send({ error: 'Authentication required' });
    }
  });
  for (const register of [projects, conversations, chat, models, settings, memories, tasks, jobs, usage, activity, dashboard, events, backups, prompts, personas, files, voice, telegram, knowledge, browser, update, agentOrchestration, autonomousObjectives, selfImprovement]) register(app, deps);
  if (deps.webDist) app.register(fastifyStatic, { root: deps.webDist });
  app.setNotFoundHandler((req, reply) => {
    const isApi = req.url === '/api' || req.url.startsWith('/api/') || req.url.startsWith('/api?');
    if (deps.webDist && !isApi && (req.method === 'GET' || req.method === 'HEAD')) return reply.sendFile('index.html');
    return reply.code(404).send({ error: 'Not found' });
  });
  return app;
}
