import { expect, test } from 'vitest';
import { buildApp } from '../src/app.ts';
import { openDb } from '../src/db.ts';
import { EventBus } from '../src/events.ts';
import { compareVersions, createUpdateService, type UpdaterHooks } from '../src/update.ts';
import { fakeClient } from './fakes.ts';

const release = (tag: string) => new Response(JSON.stringify({ tag_name: tag, html_url: `https://github.com/moonback/MarionIA/releases/tag/${tag}`, body: 'Notes' }), { status: 200 });
const idleUpdater = (phase: 'idle' | 'ready' = 'idle') => {
  const u = { downloads: 0, restarts: 0, status: () => ({ phase, percent: 0, error: null }), download: async () => { u.downloads++; }, restart: () => { u.restarts++; } };
  return u as typeof u & UpdaterHooks;
};

test('compareVersions orders x.y.z numerically, ignoring a leading v', () => {
  expect(compareVersions('1.10.0', '1.9.3')).toBeGreaterThan(0);
  expect(compareVersions('v1.1.0', '1.1.0')).toBe(0);
  expect(compareVersions('1.1.0', '1.2')).toBeLessThan(0);
});

test('reports an available update from the latest GitHub release and caches it', async () => {
  let calls = 0;
  const service = createUpdateService({ currentVersion: '1.1.0', fetchFn: (async () => { calls++; return release('v1.2.0'); }) as typeof fetch });
  const info = await service.info();
  expect(info).toMatchObject({ currentVersion: '1.1.0', latestVersion: '1.2.0', updateAvailable: true, canInstall: false, error: null });
  await service.info();
  expect(calls).toBe(1);
  await service.info(true);
  expect(calls).toBe(2);
});

test('up to date and network failure are reported without throwing', async () => {
  const same = createUpdateService({ currentVersion: '1.1.0', fetchFn: (async () => release('1.1.0')) as typeof fetch });
  expect((await same.info()).updateAvailable).toBe(false);
  const offline = createUpdateService({ currentVersion: '1.1.0', fetchFn: (async () => { throw new Error('offline'); }) as typeof fetch });
  expect(await offline.info()).toMatchObject({ latestVersion: null, updateAvailable: false, error: 'offline' });
});

test('download and restart go through the installed-app updater only', () => {
  const bare = createUpdateService({ currentVersion: '1.1.0' });
  expect(() => bare.download()).toThrow(/application installée/);
  expect(() => bare.restart()).toThrow();

  const updater = idleUpdater();
  const service = createUpdateService({ currentVersion: '1.1.0', updater });
  service.download();
  expect(updater.downloads).toBe(1);
  expect(() => service.restart()).toThrow(/aucune mise à jour/i);
  const ready = idleUpdater('ready');
  createUpdateService({ currentVersion: '1.1.0', updater: ready }).restart();
  expect(ready.restarts).toBe(1);
});

test('GET /api/update and POST /api/update/download expose the service over HTTP', async () => {
  const db = openDb(':memory:');
  const updater = idleUpdater();
  const service = createUpdateService({ currentVersion: '1.1.0', updater, fetchFn: (async () => release('1.2.0')) as typeof fetch });
  const app = buildApp({ db, client: fakeClient([]), bus: new EventBus(), workspaceDir: '', update: service });
  const info = (await app.inject({ method: 'GET', url: '/api/update' })).json();
  expect(info).toMatchObject({ updateAvailable: true, canInstall: true });
  expect((await app.inject({ method: 'POST', url: '/api/update/download' })).statusCode).toBe(202);
  expect(updater.downloads).toBe(1);
  await app.close();
  db.close();
});
