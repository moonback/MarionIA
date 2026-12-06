import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// MARION_ROOT : posé par Electron packagé (l'asar est en lecture seule) pour .env, data et workspace.
const ROOT = process.env.MARION_ROOT ?? fileURLToPath(new URL('../../', import.meta.url));

function readWindowsEnvironmentVariable(name: string): string {
  if (process.platform !== 'win32') return '';

  // Le processus Electron peut avoir été lancé avec un environnement hérité obsolète.
  // Lire le registre permet aussi de récupérer les variables Windows persistées.
  const locations = [
    'HKCU\\Environment',
    'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment',
  ];

  for (const location of locations) {
    try {
      const output = execFileSync('reg.exe', ['query', location, '/v', name], {
        encoding: 'utf8',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const match = output.match(new RegExp('^\\s*' + name + '\\s+REG_(?:SZ|EXPAND_SZ)\\s+(.+?)\\s*$', 'im'));
      if (match?.[1]) return match[1].trim();
    } catch {
      // La variable peut être absente de cette ruche ou inaccessible.
    }
  }

  return '';
}

export function loadConfig(): { apiKey: string; geminiApiKey: string; telegramToken: string; port: number; dataDir: string; workspaceDir: string } {
  // Priorité : environnement du processus, registre Windows, puis fichier .env.
  if (!process.env.OPENROUTER_API_KEY?.trim()) {
    const windowsApiKey = readWindowsEnvironmentVariable('OPENROUTER_API_KEY');
    if (windowsApiKey) process.env.OPENROUTER_API_KEY = windowsApiKey;
  }

  const envFile = join(ROOT, '.env');
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  const raw = process.env.MARION_PORT ?? '3737';
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`MARION_PORT invalide: "${raw}" (entier 1-65535 attendu)`);
  return {
    apiKey: (process.env.OPENROUTER_API_KEY ?? '').trim(),
    geminiApiKey: process.env.GEMINI_API_KEY ?? '',
    telegramToken: (process.env.TELEGRAM_BOT_TOKEN ?? '').trim(),
    port,
    dataDir: resolve(ROOT, process.env.MARION_DATA_DIR ?? 'data'),
    workspaceDir: join(ROOT, 'workspace'),
  };
}
