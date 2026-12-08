import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// MARION_ROOT : posé par Electron packagé (l'asar est en lecture seule) pour .env, data et workspace.
const ROOT = process.env.MARION_ROOT ?? fileURLToPath(new URL('../../', import.meta.url));

export function loadConfig(): {
  apiKey: string;
  geminiApiKey: string;
  telegramToken: string;
  port: number;
  host: string;
  accessToken: string;
  allowedHosts: string[];
  dataDir: string;
  workspaceDir: string;
} {
  const envFile = join(ROOT, '.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);

  // PORT est fourni par Railway et d'autres plateformes ; MARION_PORT reste prioritaire en local.
  const raw = process.env.PORT ?? process.env.MARION_PORT ?? '3737';
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`PORT/MARION_PORT invalide: "${raw}" (entier 1-65535 attendu)`);

  const host = process.env.MARION_HOST ?? '127.0.0.1';
  const accessToken = process.env.MARION_ACCESS_TOKEN ?? '';
  const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1';
  if (!isLoopback && accessToken.length < 24) {
    throw new Error('MARION_ACCESS_TOKEN doit contenir au moins 24 caractères lorsque MARION_HOST expose Marion sur le réseau.');
  }

  const allowedHosts = [...new Set([
    ...(process.env.MARION_ALLOWED_HOSTS ?? '').split(','),
    process.env.RAILWAY_PUBLIC_DOMAIN ?? '',
  ].map((value) => {
    const candidate = value.trim();
    if (!candidate) return '';
    try {
      return new URL(candidate.includes('://') ? candidate : `http://${candidate}`).hostname.toLowerCase();
    } catch {
      return '';
    }
  }).filter(Boolean))];

  if (!isLoopback && allowedHosts.length === 0) {
    throw new Error('Configure MARION_ALLOWED_HOSTS avec le domaine public exact avant d’exposer Marion.');
  }

  return {
    apiKey: process.env.OPENROUTER_API_KEY ?? '',
    geminiApiKey: process.env.GEMINI_API_KEY ?? '',
    telegramToken: (process.env.TELEGRAM_BOT_TOKEN ?? '').trim(),
    port,
    host,
    accessToken,
    allowedHosts,
    dataDir: resolve(ROOT, process.env.MARION_DATA_DIR ?? 'data'),
    workspaceDir: join(ROOT, 'workspace'),
  };
}
