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
    this.documentVersions = new Map();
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
      if (isMainFrame) { this.documentVersions.set(tabId, (this.documentVersions.get(tabId) ?? 0) + 1); this.onTabUpdated(tabId, { url, status: 'loading' }); }
    });
    wc.on('did-navigate', (_event, url) => this.onTabUpdated(tabId, { url, title: wc.getTitle() }));
    wc.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (isMainFrame) { this.documentVersions.set(tabId, (this.documentVersions.get(tabId) ?? 0) + 1); this.onTabUpdated(tabId, { url }); }
    });
    wc.on('page-title-updated', (_event, title) => this.onTabUpdated(tabId, { title }));
    wc.on('did-finish-load', () => this.onTabUpdated(tabId, { url: wc.getURL(), title: wc.getTitle(), status: 'ready' }));
    wc.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
      if (isMainFrame && code !== -3) this.onTabUpdated(tabId, { url, status: 'error', error: description || `Navigation impossible (${code})` });
    });
    const allowWebNavigation = (event, target) => {
      if (!/^https?:\/\//i.test(target) && target !== 'about:blank') event.preventDefault();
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


  async evaluate(tabId, expression) {
    const wc = this.getView(tabId).webContents;
    const response = await wc.debugger.sendCommand('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (response.exceptionDetails) throw new Error('Échec de lecture ou action DOM.');
    return response.result?.value;
  }

  async snapshot(tabId) {
    const version = (this.documentVersions.get(tabId) ?? 0) + 1;
    this.documentVersions.set(tabId, version);
    const expression = "(() => {"
      + "const limit = (s,n=240) => String(s||'').replace(/\\s+/g,' ').trim().slice(0,n);"
      + "const idFor = el => { const prior=el.getAttribute('data-marion-agent-id'); const prefix='m'+" + version + "+'-'; if(prior&&prior.startsWith(prefix)) return prior; const id='m'+" + version + "+'-'+Math.random().toString(36).slice(2,9); el.setAttribute('data-marion-agent-id',id); return id; }; "
      + "const sensitive = el => /password|one-time-code|cc-|card|cvv|cvc|token|secret|auth/i.test([el.type,el.name,el.autocomplete,el.getAttribute('aria-label'),el.placeholder].filter(Boolean).join(' '));"
      + "const text=limit(document.body?.innerText||'',12000);"
      + "const headings=[...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].slice(0,40).map(el=>({level:Number(el.tagName.slice(1)),text:limit(el.innerText)})).filter(x=>x.text);"
      + "const links=[...document.querySelectorAll('a[href]')].slice(0,60).map(el=>({elementId:idFor(el),text:limit(el.innerText||el.getAttribute('aria-label')||el.title),url:el.href})).filter(x=>x.text&&x.url.length<=2048&&/^https?:/i.test(x.url));"
      + "const controls=[...document.querySelectorAll('button,input,textarea,select,[role=button],[role=link],[role=checkbox],[role=radio],[contenteditable=true]')].filter(el=>!sensitive(el)).slice(0,80).map(el=>{const type=el.getAttribute('type')||undefined;const name=limit(el.innerText||el.getAttribute('aria-label')||el.labels?.[0]?.innerText||el.placeholder||el.title);return {elementId:idFor(el),role:el.getAttribute('role')||el.tagName.toLowerCase(),name,...(type?{type}:{}),enabled:!el.disabled&&el.getAttribute('aria-disabled')!=='true'};}).filter(x=>x.name||x.role==='input'||x.role==='textarea');"
      + "return {url:limit(location.href,2048),title:limit(document.title,240),text,headings,links,interactiveElements:controls};"
      + "})()";
    const data = await this.evaluate(tabId, expression);
    if (!data || typeof data !== 'object') throw new Error('Snapshot DOM indisponible.');
    return { ...data, documentVersion: version };
  }

  async action(tabId, action) {
    const current = this.documentVersions.get(tabId);
    if (!current || action.documentVersion !== current) throw new Error('Snapshot périmé : relance browser_get_page avant cette action.');
    const wc = this.getView(tabId).webContents;
    if (action.kind === 'scroll') {
      const amount = Math.max(100, Math.min(1200, Math.round(action.amount)));
      const top = action.direction === 'down' ? amount : -amount;
      await this.evaluate(tabId, 'window.scrollBy({top:' + top + ',behavior:"instant"})');
      this.documentVersions.set(tabId, Math.max(this.documentVersions.get(tabId) ?? current, current) + 1);
      return { ok: true, message: 'Défilement effectué ; relance un snapshot avant une autre action.' };
    }
    const elementId = String(action.elementId || '');
    if (!/^m[0-9]+-[a-z0-9]+$/.test(elementId)) throw new Error('Identifiant DOM invalide.');
    const encodedId = JSON.stringify(elementId);
    if (action.kind === 'click') {
      const ok = await this.evaluate(tabId, "(() => {const el=[...document.querySelectorAll('[data-marion-agent-id]')].find(x=>x.getAttribute('data-marion-agent-id')===" + encodedId + ");if(!el||el.disabled||el.getAttribute('aria-disabled')==='true')return false;el.click();return true;})()");
      if (!ok) throw new Error('Élément introuvable ou désactivé ; relance un snapshot.');
      this.documentVersions.set(tabId, current + 1);
      return { ok: true, message: 'Clic déclenché ; relance un snapshot avant une autre action.' };
    }
    const selector = action.kind === 'type'
      ? 'textarea,input:not([type]),input[type=text],input[type=search],input[type=url],input[type=tel],[contenteditable=true]'
      : 'button,a[href],textarea,input:not([type]),input[type=text],input[type=search],input[type=url],input[type=tel],select,[role=button],[role=link],[tabindex]';
    const eligible = await this.evaluate(tabId, "(() => {const el=[...document.querySelectorAll('[data-marion-agent-id]')].find(x=>x.getAttribute('data-marion-agent-id')===" + encodedId + ");if(!el||el.disabled)return false;if(/password|one-time-code|cc-|card|cvv|cvc|token|secret|auth/i.test([el.type,el.name,el.autocomplete,el.getAttribute('aria-label'),el.placeholder].filter(Boolean).join(' ')))return false;if(!el.matches(" + JSON.stringify(selector) + "))return false;el.focus();return true;})()");
    if (!eligible) throw new Error('Champ introuvable, désactivé ou sensible/non autorisé.');
    if (action.kind === 'type') {
      if (typeof action.text !== 'string' || action.text.length > 4000) throw new Error('Texte invalide ou trop long.');
      await wc.debugger.sendCommand('Input.insertText', { text: action.text });
      this.documentVersions.set(tabId, current + 1);
      return { ok: true, message: 'Texte saisi ; aucun formulaire n’a été envoyé. Relance un snapshot avant une autre action.' };
    }
    const keyCodes = { Enter: 13, Escape: 27, Tab: 9, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, Backspace: 8 };
    if (!Object.hasOwn(keyCodes, action.key)) throw new Error('Touche non autorisée.');
    await wc.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyDown', key: action.key, code: action.key, windowsVirtualKeyCode: keyCodes[action.key] });
    await wc.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key: action.key, code: action.key, windowsVirtualKeyCode: keyCodes[action.key] });
    this.documentVersions.set(tabId, current + 1);
    return { ok: true, message: 'Touche envoyée ; relance un snapshot avant une autre action.' };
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
    this.documentVersions.delete(tabId);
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
