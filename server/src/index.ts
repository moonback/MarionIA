import { createWriteStream, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { buildApp } from './app.ts';
import { EventBus } from './events.ts';
import { loadConfig } from './config.ts';
import { getSettings, openDb } from './db.ts';
import { createOpenRouterClient } from './openrouter.ts';
import { startScheduler } from './scheduler.ts';
import { startAutoBackup } from './backup.ts';
import { McpManager } from './mcp.ts';

async function main() {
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
  // La tâche planifiée n'a pas de console: journal aussi dans marion.log.
  const file = createWriteStream(join(cfg.dataDir, 'marion.log'), { flags: 'a' });
  const logger = { stream: { write: (m: string) => { process.stdout.write(m); file.write(m); } } };
  const backupDir = join(cfg.dataDir, 'backups');
  const mcp = new McpManager();
  void mcp.sync(getSettings(db).mcpServers);
  process.on('exit', () => mcp.stopAll());
  for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => process.exit(0)); // so 'exit' runs and the MCP servers stop
  const app = buildApp({ db, client, bus, workspaceDir: cfg.workspaceDir, backupDir, mcp, geminiKey: cfg.geminiKey, webDist: existsSync(webDist) ? webDist : undefined }, logger);
  await app.listen({ host: '127.0.0.1', port: cfg.port });
  startScheduler({ db, client, bus, workspaceDir: cfg.workspaceDir, now: () => new Date() });
  startAutoBackup(db, { dir: backupDir, workspaceDir: cfg.workspaceDir, now: () => new Date() });
  console.log(`Marion écoute sur http://127.0.0.1:${cfg.port}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
