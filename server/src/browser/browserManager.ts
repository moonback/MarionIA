import { randomUUID } from 'node:crypto';
import type { BrowserHost, BrowserManagerOptions, BrowserSession, BrowserState, BrowserTab, BrowserNavigationResult, BrowserHostTabUpdate, BrowserSnapshot, BrowserAction, BrowserActionResult } from './types.ts';
import { validateBrowserUrl } from './browserPolicy.ts';

const DEFAULT_MAX_TABS = 8;
const DEFAULT_TIMEOUT = 20_000;

export class BrowserManager {
  private readonly host: BrowserHost;
  private readonly sessions = new Map<string, BrowserSession>();
  private readonly controllers = new Map<string, AbortController>();
  private activeSessionId: string | null = null;
  private activeTabId: string | null = null;
  private stopped = false;
  private readonly maxTabs: number;
  private readonly timeoutMs: number;
  private readonly now: () => Date;
  private readonly createId: () => string;

  constructor(host: BrowserHost, options: BrowserManagerOptions = {}) {
    this.host = host;
    this.maxTabs = options.maxTabsPerSession ?? DEFAULT_MAX_TABS;
    this.timeoutMs = options.navigationTimeoutMs ?? DEFAULT_TIMEOUT;
    this.now = options.now ?? (() => new Date());
    this.createId = options.createId ?? randomUUID;
    this.host.setOnTabUpdated?.((tabId, update) => this.updateTabFromHost(tabId, update));
    if (!Number.isInteger(this.maxTabs) || this.maxTabs < 1 || this.maxTabs > 20) throw new Error('maxTabsPerSession doit être compris entre 1 et 20.');
    if (!Number.isInteger(this.timeoutMs) || this.timeoutMs < 100 || this.timeoutMs > 120_000) throw new Error('navigationTimeoutMs invalide.');
  }

  private assertRunning(): void {
    if (this.stopped) throw new Error('Le navigateur est arrêté.');
  }

  private session(sessionId: string): BrowserSession {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error('Session navigateur inconnue.');
    return session;
  }

  private tab(sessionId: string, tabId: string): BrowserTab {
    const tab = this.session(sessionId).tabs.find((item) => item.id === tabId);
    if (!tab) throw new Error('Onglet navigateur inconnu dans cette session.');
    return tab;
  }

  private activateTab(tab: BrowserTab): void {
    this.activeSessionId = tab.sessionId;
    this.activeTabId = tab.id;
    this.host.switchTab?.(tab.id);
  }

  private async runNavigation(tab: BrowserTab, action: (signal: AbortSignal) => Promise<BrowserNavigationResult>): Promise<BrowserTab> {
    this.controllers.get(tab.id)?.abort(new Error('Navigation remplacée.'));
    const controller = new AbortController();
    this.controllers.set(tab.id, controller);
    const timer = setTimeout(() => controller.abort(new Error('Délai de navigation dépassé.')), this.timeoutMs);
    const aborted = new Promise<never>((_resolve, reject) => {
      controller.signal.addEventListener('abort', () => reject(controller.signal.reason ?? new Error('Navigation annulée.')), { once: true });
    });
    tab.status = 'loading';
    tab.error = undefined;
    tab.updatedAt = this.now().toISOString();
    try {
      const result = await Promise.race([action(controller.signal), aborted]);
      if (controller.signal.aborted || this.controllers.get(tab.id) !== controller) throw controller.signal.reason ?? new Error('Navigation remplacée.');
      tab.url = result.url;
      tab.title = result.title ?? tab.title;
      tab.status = 'ready';
      tab.updatedAt = this.now().toISOString();
      return { ...tab };
    } catch (error) {
      if (this.controllers.get(tab.id) === controller) {
        tab.status = 'error';
        tab.error = error instanceof Error ? error.message : String(error);
        tab.updatedAt = this.now().toISOString();
      }
      throw error;
    } finally {
      clearTimeout(timer);
      if (this.controllers.get(tab.id) === controller) this.controllers.delete(tab.id);
    }
  }

  updateTabFromHost(tabId: string, update: BrowserHostTabUpdate): void {
    if (this.stopped) return;
    for (const session of this.sessions.values()) {
      const tab = session.tabs.find((item) => item.id === tabId);
      if (!tab) continue;
      if (typeof update.url === 'string') tab.url = update.url;
      if (typeof update.title === 'string') tab.title = update.title;
      if (update.status) tab.status = update.status;
      if (typeof update.error === 'string') tab.error = update.error;
      else if (update.status === 'ready' || update.status === 'loading') tab.error = undefined;
      tab.updatedAt = this.now().toISOString();
      return;
    }
  }

  ensureSession(): BrowserSession {
    this.assertRunning();
    if (this.activeSessionId && this.sessions.has(this.activeSessionId)) return this.sessions.get(this.activeSessionId)!;
    return this.createSession();
  }

  findTab(tabId: string): BrowserTab | null {
    for (const session of this.sessions.values()) {
      const tab = session.tabs.find((item) => item.id === tabId);
      if (tab) return { ...tab };
    }
    return null;
  }

  async snapshot(tabId: string): Promise<BrowserSnapshot> {
    this.assertRunning();
    const tab = this.findTab(tabId);
    if (!tab) throw new Error('Onglet navigateur inconnu.');
    this.activateTab(tab);
    if (!this.host.snapshot) throw new Error('Les snapshots ne sont pas pris en charge par cet hôte navigateur.');
    const data = await this.host.snapshot(tabId);
    return { ...data, tabId, capturedAt: this.now().toISOString() };
  }

  async action(tabId: string, action: BrowserAction): Promise<BrowserActionResult> {
    this.assertRunning();
    const tab = this.findTab(tabId);
    if (!tab) throw new Error('Onglet navigateur inconnu.');
    this.activateTab(tab);
    if (!this.host.action) throw new Error('Les actions DOM ne sont pas prises en charge par cet hôte navigateur.');
    return this.host.action(tabId, action);
  }

  createSession(): BrowserSession {
    this.assertRunning();
    const id = this.createId();
    const session: BrowserSession = { id, partition: `marion-browser-${id}`, createdAt: this.now().toISOString(), tabs: [] };
    this.sessions.set(id, session);
    this.activeSessionId = id;
    this.activeTabId = null;
    return { ...session, tabs: [] };
  }

  async createTab(sessionId: string, inputUrl?: string): Promise<BrowserTab> {
    this.assertRunning();
    const session = this.session(sessionId);
    if (session.tabs.length >= this.maxTabs) throw new Error(`Limite de ${this.maxTabs} onglets atteinte.`);
    const url = inputUrl === undefined ? 'about:blank' : await validateBrowserUrl(inputUrl);
    this.assertRunning();
    const id = this.createId();
    const tab: BrowserTab = { id, sessionId, url, title: '', status: 'idle', createdAt: this.now().toISOString(), updatedAt: this.now().toISOString() };
    session.tabs.push(tab);
    try {
      await this.host.createTab(id, session.partition);
      this.assertRunning();
      this.activeSessionId = sessionId;
      this.activeTabId = id;
      if (inputUrl !== undefined) return await this.runNavigation(tab, (signal) => this.host.navigate(id, url, signal));
      return { ...tab };
    } catch (error) {
      session.tabs = session.tabs.filter((item) => item.id !== id);
      await this.host.closeTab(id).catch(() => {});
      throw error;
    }
  }

  async navigate(sessionId: string, tabId: string, inputUrl: string): Promise<BrowserTab> {
    this.assertRunning();
    const tab = this.tab(sessionId, tabId);
    const url = await validateBrowserUrl(inputUrl);
    this.assertRunning();
    this.activateTab(tab);
    return this.runNavigation(tab, (signal) => this.host.navigate(tabId, url, signal));
  }

  async back(sessionId: string, tabId: string): Promise<BrowserTab> {
    this.assertRunning();
    const tab = this.tab(sessionId, tabId);
    this.activateTab(tab);
    return this.runNavigation(tab, (signal) => this.host.back(tabId, signal));
  }

  async forward(sessionId: string, tabId: string): Promise<BrowserTab> {
    this.assertRunning();
    const tab = this.tab(sessionId, tabId);
    this.activateTab(tab);
    return this.runNavigation(tab, (signal) => this.host.forward(tabId, signal));
  }

  async reload(sessionId: string, tabId: string): Promise<BrowserTab> {
    this.assertRunning();
    const tab = this.tab(sessionId, tabId);
    this.activateTab(tab);
    return this.runNavigation(tab, (signal) => this.host.reload(tabId, signal));
  }

  switchTab(sessionId: string, tabId: string): BrowserTab {
    this.assertRunning();
    const tab = this.tab(sessionId, tabId);
    this.activateTab(tab);
    return { ...tab };
  }

  async closeTab(sessionId: string, tabId: string): Promise<void> {
    this.assertRunning();
    const session = this.session(sessionId);
    const tab = this.tab(sessionId, tabId);
    this.controllers.get(tabId)?.abort(new Error('Onglet fermé.'));
    this.controllers.delete(tabId);
    await this.host.closeTab(tabId);
    session.tabs = session.tabs.filter((item) => item.id !== tabId);
    if (this.activeTabId === tabId) {
      this.activeTabId = session.tabs.at(-1)?.id ?? null;
      if (this.activeTabId) this.host.switchTab?.(this.activeTabId);
    }
  }

  async closeSession(sessionId: string): Promise<void> {
    this.assertRunning();
    const session = this.session(sessionId);
    for (const tab of [...session.tabs]) await this.closeTab(sessionId, tab.id);
    this.sessions.delete(sessionId);
    if (this.activeSessionId === sessionId) {
      this.activeSessionId = this.sessions.keys().next().value ?? null;
      this.activeTabId = this.activeSessionId ? this.sessions.get(this.activeSessionId)!.tabs.at(-1)?.id ?? null : null;
    }
  }

  getState(): BrowserState {
    return {
      sessions: [...this.sessions.values()].map((session) => ({ ...session, tabs: session.tabs.map((tab) => ({ ...tab })) })),
      activeSessionId: this.activeSessionId,
      activeTabId: this.activeTabId,
    };
  }

  async shutdown(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    for (const controller of this.controllers.values()) controller.abort(new Error('Arrêt du navigateur.'));
    this.controllers.clear();
    try { await this.host.dispose(); }
    finally {
      this.sessions.clear();
      this.activeSessionId = null;
      this.activeTabId = null;
    }
  }
}
