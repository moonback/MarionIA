import { afterEach, beforeEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { buildApp } from '../src/app.ts';
import { EventBus } from '../src/events.ts';
import { BrowserManager } from '../src/browser/browserManager.ts';
import type { BrowserHost, BrowserNavigationResult } from '../src/browser/types.ts';
import { fakeClient } from './fakes.ts';

class FakeHost implements BrowserHost {
  active: string | null = null;
  closed: string[] = [];
  disposed = false;
  async createTab(id: string) { this.active = id; }
  async navigate(_id: string, url: string): Promise<BrowserNavigationResult> { return { url, title: 'Page de test' }; }
  async back(_id: string): Promise<BrowserNavigationResult> { return { url: 'https://8.8.8.8/previous', title: 'Précédent' }; }
  async forward(_id: string): Promise<BrowserNavigationResult> { return { url: 'https://8.8.8.8/next', title: 'Suivant' }; }
  async reload(_id: string): Promise<BrowserNavigationResult> { return { url: 'https://8.8.8.8/reloaded', title: 'Rechargé' }; }
  switchTab(id: string) { this.active = id; }
  async closeTab(id: string) { this.closed.push(id); if (this.active === id) this.active = null; }
  async dispose() { this.disposed = true; }
}

let db: ReturnType<typeof openDb>;
let app: ReturnType<typeof buildApp>;
let host: FakeHost;

beforeEach(() => { db = openDb(':memory:'); });
afterEach(async () => { if (app) await app.close(); db.close(); });

test('browser API creates a session and tab, navigates, switches and closes it', async () => {
  host = new FakeHost();
  const browser = new BrowserManager(host);
  app = buildApp({ db, client: fakeClient([]), bus: new EventBus(), workspaceDir: '', browser });

  expect((await app.inject('/api/browser/state')).json()).toMatchObject({ sessions: [], activeSessionId: null, activeTabId: null });
  const created = await app.inject({ method: 'POST', url: '/api/browser/tabs', payload: {} });
  expect(created.statusCode).toBe(200);
  const { sessionId, tab } = created.json();
  expect(tab.status).toBe('idle');

  const navigated = await app.inject({ method: 'POST', url: `/api/browser/tabs/${tab.id}/navigate`, payload: { url: 'https://8.8.8.8/docs' } });
  expect(navigated.statusCode).toBe(200);
  expect(navigated.json().tab).toMatchObject({ url: 'https://8.8.8.8/docs', title: 'Page de test', status: 'ready' });

  expect((await app.inject({ method: 'POST', url: `/api/browser/tabs/${tab.id}/switch` })).statusCode).toBe(200);
  const closed = await app.inject({ method: 'DELETE', url: `/api/browser/tabs/${tab.id}` });
  expect(closed.json().ok).toBe(true);
  expect(closed.json().state.sessions[0].tabs).toHaveLength(0);
  expect(host.closed).toContain(tab.id);
  expect(closed.json().state.activeSessionId).toBe(sessionId);
});

test('browser API refuses unsafe URLs and reports unavailable outside desktop', async () => {
  host = new FakeHost();
  const browser = new BrowserManager(host);
  app = buildApp({ db, client: fakeClient([]), bus: new EventBus(), workspaceDir: '', browser });
  const { tab } = (await app.inject({ method: 'POST', url: '/api/browser/tabs', payload: {} })).json();
  const bad = await app.inject({ method: 'POST', url: `/api/browser/tabs/${tab.id}/navigate`, payload: { url: 'http://127.0.0.1' } });
  expect(bad.statusCode).toBe(400);
  expect(bad.json().error).toMatch(/interdit(?:es)?/i);

  const webApp = buildApp({ db, client: fakeClient([]), bus: new EventBus(), workspaceDir: '' });
  expect((await webApp.inject('/api/browser/state')).statusCode).toBe(503);
  await webApp.close();
});
