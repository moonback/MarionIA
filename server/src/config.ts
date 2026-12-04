import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export function loadConfig(): { apiKey: string; port: number; dataDir: string; workspaceDir: string } {
  if (existsSync('.env')) process.loadEnvFile();
  const dataDir = resolve(process.env.MARION_DATA_DIR ?? './data');
  return {
    apiKey: process.env.OPENROUTER_API_KEY ?? '',
    port: Number(process.env.MARION_PORT ?? 3737),
    dataDir,
    workspaceDir: resolve(dataDir, '..', 'workspace'),
  };
}
