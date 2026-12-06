import { readFileSync } from 'node:fs';

/** Public GitHub repository whose latest release is the reference for updates. */
export const UPDATE_REPO = 'moonback/MarionIA';
const CHECK_TTL_MS = 60 * 60 * 1000;

export type UpdatePhase = 'idle' | 'downloading' | 'ready' | 'error';
export type UpdaterStatus = { phase: UpdatePhase; percent?: number; error?: string | null };

/** Installed-app updater (electron-updater), provided by Electron. Absent when running from source. */
export type UpdaterHooks = {
  status(): UpdaterStatus;
  /** Starts the download in the background; must not reject. */
  download(): Promise<void>;
  /** Quits and installs a downloaded update. */
  restart(): void;
};

export type UpdateInfo = {
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  releaseUrl: string | null;
  notes: string | null;
  checkedAt: string | null;
  error: string | null;
  /** True only in the installed app: the update is then downloaded and applied from Marion. */
  canInstall: boolean;
  install: UpdaterStatus;
};

export class UpdateError extends Error {}

export function readAppVersion(): string {
  return JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version as string;
}

/** Numeric comparison of x.y.z (a leading "v" and a pre-release suffix are ignored). Returns <0, 0 or >0. */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) => v.trim().replace(/^v/i, '').split('-')[0].split('.').map((n) => Number.parseInt(n, 10) || 0);
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

type Latest = { latestVersion: string; releaseUrl: string | null; notes: string | null };
type Cache = Latest & { at: number; error: string | null; checkedAt: string };

export function createUpdateService(opts: { currentVersion: string; updater?: UpdaterHooks; fetchFn?: typeof fetch; now?: () => Date }) {
  const fetchFn = opts.fetchFn ?? fetch;
  const now = opts.now ?? (() => new Date());
  let cache: Cache | null = null;

  async function fetchLatest(): Promise<Latest> {
    const res = await fetchFn(`https://api.github.com/repos/${UPDATE_REPO}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'MarionIA-update-check' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`GitHub a répondu ${res.status}`);
    const release = (await res.json()) as { tag_name?: unknown; html_url?: unknown; body?: unknown };
    if (typeof release.tag_name !== 'string') throw new Error('Réponse GitHub inattendue');
    return {
      latestVersion: release.tag_name.replace(/^v/i, ''),
      releaseUrl: typeof release.html_url === 'string' ? release.html_url : null,
      notes: typeof release.body === 'string' ? release.body.slice(0, 4000) : null,
    };
  }

  /** Cached for an hour; never throws: a failed check is reported in `error`. */
  async function info(force = false): Promise<UpdateInfo> {
    const t = now().getTime();
    if (!cache || force || t - cache.at > CHECK_TTL_MS) {
      try {
        cache = { ...(await fetchLatest()), at: t, error: null, checkedAt: now().toISOString() };
      } catch (e) {
        cache = { latestVersion: '', releaseUrl: null, notes: null, at: t, error: e instanceof Error ? e.message : String(e), checkedAt: now().toISOString() };
      }
    }
    const c = cache;
    const known = c.latestVersion !== '';
    return {
      currentVersion: opts.currentVersion,
      latestVersion: known ? c.latestVersion : null,
      updateAvailable: known && compareVersions(c.latestVersion, opts.currentVersion) > 0,
      releaseUrl: c.releaseUrl,
      notes: c.notes,
      checkedAt: c.checkedAt,
      error: c.error,
      canInstall: !!opts.updater,
      install: opts.updater?.status() ?? { phase: 'idle', error: null },
    };
  }

  function download(): void {
    if (!opts.updater) throw new UpdateError('Les mises à jour se téléchargent depuis l\'application installée. Ouvre la page de la release pour récupérer la nouvelle version.');
    void opts.updater.download();
  }

  function restart(): void {
    if (!opts.updater || opts.updater.status().phase !== 'ready') throw new UpdateError('Aucune mise à jour prête à être installée.');
    opts.updater.restart();
  }

  return { info, download, restart };
}

export type UpdateService = ReturnType<typeof createUpdateService>;
