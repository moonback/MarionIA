import { afterEach, beforeEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { EventBus } from '../src/events.ts';
import { BrowserManager } from '../src/browser/browserManager.ts';
import type { BrowserHost, BrowserAction, BrowserActionResult, BrowserNavigationResult } from '../src/browser/types.ts';
import { browserTools } from '../src/tools/browser.ts';
import { buildToolset } from '../src/tools/index.ts';
import { fakeClient } from './fakes.ts';

class FakeBrowserHost implements BrowserHost {
  actions: BrowserAction[] = [];
  version = 1;
  async createTab() {}
  async navigate(_id: string, url: string): Promise<BrowserNavigationResult> { return { url, title: 'Page de test' }; }
  async back(_id: string): Promise<BrowserNavigationResult> { return { url: 'https://8.8.8.8/previous' }; }
  async forward(_id: string): Promise<BrowserNavigationResult> { return { url: 'https://8.8.8.8/next' }; }
  async reload(_id: string): Promise<BrowserNavigationResult> { return { url: 'https://8.8.8.8/reloaded' }; }
  async snapshot() {
    return {
      url: 'https://8.8.8.8/docs', title: 'Documentation', documentVersion: this.version,
      text: 'Contenu de la page', headings: [{ level: 1, text: 'Documentation' }],
      links: [{ elementId: 'm1-link', text: 'Guide', url: 'https://8.8.8.8/guide' }],
      interactiveElements: [{ elementId: 'm1-button', role: 'button', name: 'Continuer', enabled: true }],
    };
  }
  async action(_id: string, action: BrowserAction): Promise<BrowserActionResult> {
    if (action.documentVersion !== this.version) throw new Error('Snapshot périmé.');
    this.actions.push(action);
    return { ok: true, message: 'Action de test exécutée.' };
  }
  async closeTab() {}
  async dispose() {}
}

let db: ReturnType<typeof openDb>;
let host: FakeBrowserHost;
let browser: BrowserManager;
let ctx: {
  db: ReturnType<typeof openDb>; client: ReturnType<typeof fakeClient>; mode: 'interactive'; conversationId: string;
  bus: EventBus; workspaceDir: string; now: () => Date; browser: BrowserManager;
};
beforeEach(() => {
  db = openDb(':memory:'); host = new FakeBrowserHost(); browser = new BrowserManager(host);
  ctx = { db, client: fakeClient([]), mode: 'interactive', conversationId: 'browser-test', bus: new EventBus(), workspaceDir: '', now: () => new Date(), browser };
});
const run = (name: string, args: Record<string, unknown> = {}) => {
  const tool = browserTools.find((item) => item.name === name);
  if (!tool) throw new Error('Tool missing: ' + name);
  return tool.run(args, ctx);
};

afterEach(async () => { await browser.shutdown(); db.close(); });

test('registers the complete V1 browser toolset with closed JSON schemas', () => {
  expect(browserTools.map((tool) => tool.name)).toEqual([
    'browser_open', 'browser_search', 'browser_list_tabs', 'browser_switch_tab', 'browser_get_page',
    'browser_click', 'browser_type', 'browser_press_key', 'browser_scroll', 'browser_back', 'browser_close_tab',
  ]);
  for (const tool of browserTools) expect(tool.parameters).toMatchObject({ additionalProperties: false });
});

test('only exposes browser tools to desktop conversations', () => {
  expect(buildToolset('interactive').some((tool) => tool.name.startsWith('browser_'))).toBe(false);
  expect(buildToolset('interactive', true).some((tool) => tool.name === 'browser_open')).toBe(true);
  expect(buildToolset('autonomous', true).some((tool) => tool.name === 'browser_click')).toBe(false);
});

test('opens a page, lists tabs and returns a bounded page snapshot', async () => {
  const opened = await run('browser_open', { url: 'https://8.8.8.8/docs' }) as { tab: { id: string; status: string } };
  expect(opened.tab.status).toBe('ready');
  const state = await run('browser_list_tabs') as { activeTabId: string };
  expect(state.activeTabId).toBe(opened.tab.id);
  const snapshot = await run('browser_get_page') as { tabId: string; documentVersion: number; text: string };
  expect(snapshot).toMatchObject({ tabId: opened.tab.id, documentVersion: 1, text: 'Contenu de la page' });
});

test('requires approval for clicks and rejects stale snapshot actions', async () => {
  const opened = await run('browser_open', { url: 'https://8.8.8.8/docs' }) as { tab: { id: string } };
  const click = browserTools.find((tool) => tool.name === 'browser_click')!;
  expect(click.confirm).toBe(true);
  await run('browser_get_page');
  const result = await run('browser_click', { elementId: 'm1-button', documentVersion: 1 }) as { ok: boolean };
  expect(result.ok).toBe(true);
  expect(host.actions).toHaveLength(1);
  host.version = 2;
  await expect(run('browser_click', { tabId: opened.tab.id, elementId: 'm1-button', documentVersion: 1 })).rejects.toThrow('Snapshot périmé');
});
