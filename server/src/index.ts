import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { buildApp } from './app.ts';
import { EventBus } from './events.ts';
import { loadConfig } from './config.ts';
import { openDb } from './db.ts';
import { createOpenRouterClient } from './openrouter.ts';
import { startScheduler } from './scheduler.ts';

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
  const app = buildApp({ db, client, bus, workspaceDir: cfg.workspaceDir });
  await app.listen({ host: '127.0.0.1', port: cfg.port });
  startScheduler({ db, client, bus, workspaceDir: cfg.workspaceDir, now: () => new Date() });
  console.log(`Marion écoute sur http://127.0.0.1:${cfg.port}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
