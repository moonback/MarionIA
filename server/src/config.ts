import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// MARION_ROOT : posé par Electron packagé (l'asar est en lecture seule) pour .env, data et workspace.
const ROOT = process.env.MARION_ROOT ?? fileURLToPath(new URL('../../', import.meta.url));

export function loadConfig(): { apiKey: string; geminiApiKey: string; telegramToken: string; port: number; dataDir: string; workspaceDir: string } {
  const envFile = join(ROOT, '.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  const raw = process.env.MARION_PORT ?? '3737';
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`MARION_PORT invalide: "${raw}" (entier 1-65535 attendu)`);
  return {
    apiKey: process.env.OPENROUTER_API_KEY ?? '',
    geminiApiKey: process.env.GEMINI_API_KEY ?? '',
    telegramToken: (process.env.TELEGRAM_BOT_TOKEN ?? '').trim(),
    port,
    dataDir: resolve(ROOT, process.env.MARION_DATA_DIR ?? 'data'),
    workspaceDir: join(ROOT, 'workspace'),
  };
}
