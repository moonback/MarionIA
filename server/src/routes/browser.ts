import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import type { BrowserManager } from '../browser/browserManager.ts';
import type { BrowserAction } from '../browser/types.ts';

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
      if (action === 'actions') {
        const body = (req.body ?? {}) as Record<string, unknown>;
        const version = body.documentVersion;
        if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) return reply.code(400).send({ error: 'documentVersion invalide.' });
        let operation: BrowserAction;
        if (body.kind === 'click' && typeof body.elementId === 'string' && body.elementId.length <= 80) {
          operation = { kind: 'click', elementId: body.elementId, documentVersion: Number(version) };
        } else if (body.kind === 'type' && typeof body.elementId === 'string' && body.elementId.length <= 80 && typeof body.text === 'string' && body.text.length <= 4000) {
          operation = { kind: 'type', elementId: body.elementId, documentVersion: Number(version), text: body.text };
        } else if (body.kind === 'press_key' && typeof body.elementId === 'string' && body.elementId.length <= 80 && ['Enter','Escape','Tab','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Backspace'].includes(String(body.key))) {
          operation = { kind: 'press_key', elementId: body.elementId, documentVersion: Number(version), key: String(body.key) };
        } else if (body.kind === 'scroll' && ['up','down'].includes(String(body.direction)) && typeof body.amount === 'number' && Number.isInteger(body.amount) && body.amount >= 100 && Number(body.amount) <= 1200) {
          operation = { kind: 'scroll', direction: body.direction as 'up' | 'down', amount: Number(body.amount), documentVersion: Number(version) };
        } else return reply.code(400).send({ error: 'Action navigateur invalide.' });
        return { result: await browser.action(tabId, operation) };
      }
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
