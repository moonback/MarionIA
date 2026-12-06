import { WebContentsView, session } from 'electron';
import { validateBrowserUrl } from '../server/src/browser/browserPolicy.ts';

export class ElectronBrowserHost {
  constructor(window) {
    this.window = window;
    this.views = new Map();
    this.mounted = new Set();
    this.configuredSessions = new WeakSet();
    this.activeTabId = null;
    this.onTabUpdated = () => {};
    this.bounds = null;
    this.disposed = false;
  }

  async createTab(tabId, partition) {
    if (this.disposed) throw new Error('Le navigateur Electron est arrêté.');
    const ses = session.fromPartition(partition);
    if (!this.configuredSessions.has(ses)) {
      this.configuredSessions.add(ses);
      ses.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
      ses.setPermissionCheckHandler(() => false);
      ses.on('will-download', (event) => event.preventDefault());
      ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, callback) => {
        void validateBrowserUrl(details.url).then(
          () => callback({}),
          () => callback({ cancel: true }),
        );
      });
    }

    const view = new WebContentsView({
      webPreferences: {
        partition,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    const wc = view.webContents;
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('did-start-navigation', (_event, url, _isInPlace, isMainFrame) => {
      if (isMainFrame) this.onTabUpdated(tabId, { url, status: 'loading' });
    });
    wc.on('did-navigate', (_event, url) => this.onTabUpdated(tabId, { url, status: 'ready', title: wc.getTitle() }));
    wc.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (isMainFrame) this.onTabUpdated(tabId, { url });
    });
    wc.on('page-title-updated', (_event, title) => this.onTabUpdated(tabId, { title }));
    wc.on('did-finish-load', () => this.onTabUpdated(tabId, { url: wc.getURL(), title: wc.getTitle(), status: 'ready' }));
    wc.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
      if (isMainFrame && code !== -3) this.onTabUpdated(tabId, { url, status: 'error', error: description || `Navigation impossible (${code})` });
    });
    const allowWebNavigation = (event, target) => {
      if (!/^https?:\\/\\//i.test(target) && target !== 'about:blank') event.preventDefault();
    };
    wc.on('will-navigate', allowWebNavigation);
    wc.on('will-redirect', (event, details) => allowWebNavigation(event, details.url));
    wc.on('render-process-gone', (_event, details) => {
      console.error('[browser] renderer process gone', { tabId, reason: details.reason });
    });
    wc.debugger.attach('1.3');
    this.views.set(tabId, view);
    this.activate(tabId);
  }

  setOnTabUpdated(listener) { this.onTabUpdated = listener; }

  getView(tabId) {
    const view = this.views.get(tabId);
    if (!view || view.webContents.isDestroyed()) throw new Error('Onglet Electron inconnu.');
    return view;
  }

  async navigate(tabId, url, signal) {
    const safeUrl = await validateBrowserUrl(url);
    const view = this.getView(tabId);
    const wc = view.webContents;
    const abort = () => { if (!wc.isDestroyed()) wc.stop(); };
    signal.addEventListener('abort', abort, { once: true });
    try {
      await wc.loadURL(safeUrl);
      if (signal.aborted) throw signal.reason ?? new Error('Navigation annulée.');
      return { url: wc.getURL(), title: wc.getTitle() };
    } finally {
      signal.removeEventListener('abort', abort);
    }
  }

  async waitForNavigation(tabId, operation, signal) {
    const wc = this.getView(tabId).webContents;
    if (signal.aborted) throw signal.reason;
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        wc.removeListener('did-finish-load', finish);
        wc.removeListener('did-fail-load', fail);
        signal.removeEventListener('abort', abort);
      };
      const finish = () => { cleanup(); resolve({ url: wc.getURL(), title: wc.getTitle() }); };
      const fail = (_event, code, description, validatedURL, isMainFrame) => {
        if (!isMainFrame) return;
        cleanup();
        reject(new Error(description || `Navigation impossible (${code}) : ${validatedURL}`));
      };
      const abort = () => { cleanup(); wc.stop(); reject(signal.reason ?? new Error('Navigation annulée.')); };
      wc.once('did-finish-load', finish);
      wc.on('did-fail-load', fail);
      signal.addEventListener('abort', abort, { once: true });
      try { operation(); } catch (error) { cleanup(); reject(error); }
    });
  }

  back(tabId, signal) {
    const wc = this.getView(tabId).webContents;
    if (!wc.navigationHistory.canGoBack()) return Promise.reject(new Error('Aucune page précédente.'));
    return this.waitForNavigation(tabId, () => wc.navigationHistory.goBack(), signal);
  }

  forward(tabId, signal) {
    const wc = this.getView(tabId).webContents;
    if (!wc.navigationHistory.canGoForward()) return Promise.reject(new Error('Aucune page suivante.'));
    return this.waitForNavigation(tabId, () => wc.navigationHistory.goForward(), signal);
  }

  reload(tabId, signal) {
    const wc = this.getView(tabId).webContents;
    return this.waitForNavigation(tabId, () => wc.reload(), signal);
  }

  switchTab(tabId) {
    this.activate(tabId);
  }

  activate(tabId) {
    if (!this.views.has(tabId)) throw new Error('Onglet Electron inconnu.');
    this.activeTabId = tabId;
    this.syncView();
  }

  setBounds(bounds) {
    if (![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)) return;
    this.bounds = {
      x: Math.max(0, Math.round(bounds.x)),
      y: Math.max(0, Math.round(bounds.y)),
      width: Math.max(0, Math.round(bounds.width)),
      height: Math.max(0, Math.round(bounds.height)),
    };
    this.syncView();
  }

  syncView() {
    if (!this.window || this.window.isDestroyed() || !this.bounds) return;
    for (const [tabId, view] of this.views) {
      const mounted = this.mounted.has(tabId);
      if (tabId === this.activeTabId && this.bounds.width > 0 && this.bounds.height > 0) {
        if (!mounted) { this.window.contentView.addChildView(view); this.mounted.add(tabId); }
        view.setBounds(this.bounds);
      } else if (mounted) {
        this.window.contentView.removeChildView(view);
        this.mounted.delete(tabId);
      }
    }
  }

  async closeTab(tabId) {
    const view = this.views.get(tabId);
    if (!view) return;
    this.views.delete(tabId);
    if (this.activeTabId === tabId) this.activeTabId = this.views.keys().next().value ?? null;
    if (this.window && !this.window.isDestroyed() && this.mounted.has(tabId)) {
      this.window.contentView.removeChildView(view);
      this.mounted.delete(tabId);
    }
    const wc = view.webContents;
    if (!wc.isDestroyed()) {
      if (wc.debugger.isAttached()) wc.debugger.detach();
      wc.close();
    }
    this.syncView();
  }

  async dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const tabId of [...this.views.keys()]) await this.closeTab(tabId);
    this.activeTabId = null;
  }
}
