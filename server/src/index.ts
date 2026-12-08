import { createWriteStream, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BrowserManager } from './browser/browserManager.ts';
import type { BrowserHost } from './browser/types.ts';
import { join } from 'node:path';
import { buildApp } from './app.ts';
import { EventBus } from './events.ts';
import { loadConfig } from './config.ts';
import { getSettings, openDb } from './db.ts';
import { createOpenRouterClient } from './openrouter.ts';
import { startScheduler } from './scheduler.ts';
import { startAutoBackup } from './backup.ts';
import { McpManager } from './mcp.ts';
import { createTelegramService } from './telegram/index.ts';
import { createUpdateService, readAppVersion, type UpdaterHooks } from './update.ts';
import { startAgentQueue } from './agentOrchestration.ts';
import { startObjectiveQueue } from './autonomousObjectives.ts';
import { startSelfImprovementQueue } from './selfImprovement/engine.ts';
import { createPromptBenchmarkProvider } from './selfImprovement/promptBenchmarkProvider.ts';

export async function startServer(options: { browserHost?: BrowserHost; updater?: UpdaterHooks } = {}) {
  const cfg = loadConfig();
  if (!cfg.apiKey) {
    console.error('Ajoute OPENROUTER_API_KEY dans .env (voir .env.example)');
    process.exit(1);
  }
  mkdirSync(cfg.dataDir, { recursive: true });
  mkdirSync(cfg.workspaceDir, { recursive: true });
  const db = openDb(join(cfg.dataDir, 'marion.db'));
  const bus = new EventBus();
  const client = createOpenRouterClient({ apiKey: cfg.apiKey });
  const webDist = fileURLToPath(new URL('../../web/dist', import.meta.url));
  const file = createWriteStream(join(cfg.dataDir, 'marion.log'), { flags: 'a' });
  const logger = { stream: { write: (m: string) => { process.stdout.write(m); file.write(m); } } };
  const backupDir = join(cfg.dataDir, 'backups');
  const mcp = new McpManager();
  void mcp.sync(getSettings(db).mcpServers);
  const telegram = createTelegramService({
    db, client, bus, workspaceDir: cfg.workspaceDir, mcp, now: () => new Date(), token: cfg.telegramToken,
    log: (m) => logger.stream.write(`${m}\n`),
  });
  process.on('exit', () => mcp.stopAll());
  for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => {
    void Promise.race([telegram.stop(), new Promise((r) => setTimeout(r, 3000))]).finally(() => process.exit(0));
  });
  const browser = options.browserHost ? new BrowserManager(options.browserHost) : undefined;
  const app = buildApp({
    db, client, bus, workspaceDir: cfg.workspaceDir, backupDir, mcp, geminiApiKey: cfg.geminiApiKey, telegram, browser,
    improvementBenchmarkProvider: createPromptBenchmarkProvider(db, client),
    webDist: existsSync(webDist) ? webDist : undefined,
    accessToken: cfg.accessToken,
    allowedHosts: cfg.allowedHosts,
    update: createUpdateService({ currentVersion: readAppVersion(), updater: options.updater }),
  }, logger);
  const stopAgentQueue = startAgentQueue({ db, client, bus, workspaceDir: cfg.workspaceDir });
  const stopObjectiveQueue = startObjectiveQueue({ db, client, bus, workspaceDir: cfg.workspaceDir, now: () => new Date() });
  const stopSelfImprovementQueue = startSelfImprovementQueue({ db, now: () => new Date() });
  app.addHook('onClose', async () => { stopAgentQueue(); stopObjectiveQueue(); stopSelfImprovementQueue(); });
  await app.listen({ host: cfg.host, port: cfg.port });
  startScheduler({ db, client, bus, workspaceDir: cfg.workspaceDir, now: () => new Date() });
  startAutoBackup(db, { dir: backupDir, workspaceDir: cfg.workspaceDir, now: () => new Date() });
  void telegram.restart();
  console.log(`Marion écoute sur http://${cfg.host}:${cfg.port}`);
  return app;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  startServer().catch((e) => { console.error(e); process.exit(1); });
}
