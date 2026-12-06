import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import type { BrowserManager } from '../browser/browserManager.ts';

function manager(browser: BrowserManager | undefined, reply: { code(status: number): { send(payload: unknown): unknown } }): BrowserManager | null {
  if (!browser) { reply.code(503).send({ error: 'Le navigateur intégré est disponible uniquement dans Marion Desktop.' }); return null; }
  return browser;
}

function fail(reply: { code(status: number): { send(payload: unknown): unknown } }, error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  const status = /inconnu/.test(message) ? 404 : /arrêté/.test(message) ? 503 : 400;
  return reply.code(status).send({ error: message });
}

export function register(app: FastifyInstance, deps: AppDeps): void {
  app.get('/api/browser/state', async (_req, reply) => {
    const browser = manager(deps.browser, reply);
    return browser ? browser.getState() : reply;
  });

  app.post('/api/browser/tabs', async (req, reply) => {
    const browser = manager(deps.browser, reply);
    if (!browser) return reply;
    try {
      const body = (req.body ?? {}) as { sessionId?: unknown; url?: unknown };
      if (body.sessionId !== undefined && (typeof body.sessionId !== 'string' || body.sessionId.length > 128)) return reply.code(400).send({ error: 'sessionId invalide.' });
      if (body.url !== undefined && (typeof body.url !== 'string' || body.url.length > 2048)) return reply.code(400).send({ error: 'URL invalide.' });
      const state = browser.getState();
      const session = typeof body.sessionId === 'string'
        ? state.sessions.find((item) => item.id === body.sessionId) ?? null
        : state.sessions.find((item) => item.id === state.activeSessionId) ?? null;
      if (typeof body.sessionId === 'string' && !session) return reply.code(404).send({ error: 'Session navigateur inconnue.' });
      const target = session ?? browser.createSession();
      const tab = await browser.createTab(target.id, typeof body.url === 'string' ? body.url : undefined);
      return { sessionId: target.id, tab };
    } catch (error) { return fail(reply, error); }
  });

  app.get('/api/browser/tabs/:tabId', async (req, reply) => {
    const browser = manager(deps.browser, reply);
    if (!browser) return reply;
    const { tabId } = req.params as { tabId: string };
    const tab = browser.getState().sessions.flatMap((session) => session.tabs).find((item) => item.id === tabId);
    return tab ? { tab } : reply.code(404).send({ error: 'Onglet navigateur inconnu.' });
  });

  app.post('/api/browser/tabs/:tabId/:action', async (req, reply) => {
    const browser = manager(deps.browser, reply);
    if (!browser) return reply;
    const { tabId, action } = req.params as { tabId: string; action: string };
    const tab = browser.getState().sessions.flatMap((session) => session.tabs).find((item) => item.id === tabId);
    if (!tab) return reply.code(404).send({ error: 'Onglet navigateur inconnu.' });
    try {
      if (action === 'navigate') {
        const url = (req.body as { url?: unknown } | null)?.url;
        if (typeof url !== 'string' || url.length > 2048) return reply.code(400).send({ error: 'Une URL valide est requise.' });
        return { tab: await browser.navigate(tab.sessionId, tabId, url) };
      }
      if (action === 'snapshot') return { snapshot: await browser.snapshot(tabId) };
      if (action === 'back') return { tab: await browser.back(tab.sessionId, tabId) };
      if (action === 'forward') return { tab: await browser.forward(tab.sessionId, tabId) };
      if (action === 'reload') return { tab: await browser.reload(tab.sessionId, tabId) };
      if (action === 'switch') return { tab: browser.switchTab(tab.sessionId, tabId) };
      return reply.code(404).send({ error: 'Action navigateur inconnue.' });
    } catch (error) { return fail(reply, error); }
  });

  app.delete('/api/browser/tabs/:tabId', async (req, reply) => {
    const browser = manager(deps.browser, reply);
    if (!browser) return reply;
    const { tabId } = req.params as { tabId: string };
    const tab = browser.getState().sessions.flatMap((session) => session.tabs).find((item) => item.id === tabId);
    if (!tab) return reply.code(404).send({ error: 'Onglet navigateur inconnu.' });
    try { await browser.closeTab(tab.sessionId, tabId); return { ok: true, state: browser.getState() }; }
    catch (error) { return fail(reply, error); }
  });
}
