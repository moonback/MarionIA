import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { openDb } from './db.ts';
import { createOpenRouterClient } from './openrouter.ts';

async function main() {
  const cfg = loadConfig();
  if (!cfg.apiKey) {
    console.error('Ajoute OPENROUTER_API_KEY dans .env (voir .env.example)');
    process.exit(1);
  }
  mkdirSync(cfg.dataDir, { recursive: true });
  mkdirSync(cfg.workspaceDir, { recursive: true });
  const db = openDb(join(cfg.dataDir, 'marion.db'));
  const bus = { emit() {} }; // replaced by the real event bus in Task 10
  const app = buildApp({ db, client: createOpenRouterClient({ apiKey: cfg.apiKey }), bus, workspaceDir: cfg.workspaceDir });
  await app.listen({ host: '127.0.0.1', port: cfg.port });
  console.log(`Marion écoute sur http://127.0.0.1:${cfg.port}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
