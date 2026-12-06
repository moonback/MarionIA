import { app, BrowserWindow, dialog, shell, ipcMain } from 'electron';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ElectronBrowserHost } from './browserHost.mjs';

let win = null;
let browserHost = null;
let serverUrl = null;
let serverApp = null;
let quitting = false;
let diagnosticLogPath = null;

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => app.quit());
app.on('before-quit', (event) => {
  if (!serverApp || quitting) return;
  event.preventDefault();
  quitting = true;
  void serverApp.close().catch((error) => console.error('[electron] server shutdown failed', error)).finally(() => {
    serverApp = null;
    app.quit();
  });
});

app.whenReady().then(async () => {
  const logDir = join(app.getPath('userData'), 'logs');
  mkdirSync(logDir, { recursive: true });
  diagnosticLogPath = join(logDir, 'marion-gemini-live.log');
  writeFileSync(diagnosticLogPath, [
    'MarionIA Gemini Live diagnostic log',
    `Started: ${new Date().toISOString()}`,
    'Privacy: no audio, transcripts, prompts, credentials, tool arguments or tool results are recorded.',
    '',
  ].join('\n'), 'utf8');
  console.log(`[MarionIA] Gemini Live diagnostic log: ${diagnosticLogPath}`);

  // Packagé, le code vit dans app.asar (lecture seule) : .env, data et workspace vont dans userData (%APPDATA%\Marion).
  if (app.isPackaged) process.env.MARION_ROOT ??= app.getPath('userData');
  const { loadConfig } = await import('../server/src/config.ts');
  const cfg = loadConfig();
  if (!cfg.apiKey) {
    const env = join(process.env.MARION_ROOT ?? process.cwd(), '.env');
    dialog.showErrorBox('Marion', `Ajoute OPENROUTER_API_KEY dans ${env} (voir .env.example), puis relance Marion.`);
    return app.quit();
  }

  serverUrl = `http://127.0.0.1:${cfg.port}`;
  win = new BrowserWindow({
    width: 1280,
    height: 860,
    autoHideMenuBar: true,
    title: 'Marion',
    icon: fileURLToPath(new URL('./icon.png', import.meta.url)),
    webPreferences: {
      preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  browserHost = new ElectronBrowserHost(win);
  // Caméra et micro : seulement pour l'interface Marion (les pages du navigateur intégré restent refusées).
  const marionOrigin = new URL(serverUrl).origin;
  win.webContents.session.setPermissionRequestHandler((_wc, permission, callback, details) => {
    callback(permission === 'media' && new URL(details.requestingUrl || 'about:blank').origin === marionOrigin);
  });
  win.webContents.session.setPermissionCheckHandler((_wc, permission, requestingOrigin) => permission === 'media' && requestingOrigin === marionOrigin);
  ipcMain.on('marion-browser:set-bounds', (event, bounds) => {
    if (!win || event.sender !== win.webContents || event.senderFrame !== event.sender.mainFrame) return;
    try {
      const senderUrl = event.senderFrame?.url;
      if (!senderUrl || new URL(senderUrl).origin !== new URL(serverUrl).origin) return;
      browserHost?.setBounds(bounds);
    } catch { /* malformed or untrusted IPC payload */ }
  });

  ipcMain.on('marion-diagnostics:append', (event, entry) => {
    if (!win || event.sender !== win.webContents || event.senderFrame !== event.sender.mainFrame || !diagnosticLogPath) return;
    try {
      const senderUrl = event.senderFrame?.url;
      if (!senderUrl || new URL(senderUrl).origin !== new URL(serverUrl).origin) return;
      if (!entry || typeof entry !== 'object' || typeof entry.event !== 'string') return;
      const safeEntry = {
        timestamp: new Date().toISOString(),
        diagnosticId: typeof entry.diagnosticId === 'string' ? entry.diagnosticId.slice(0, 80) : null,
        elapsedMs: Number.isFinite(entry.elapsedMs) ? entry.elapsedMs : null,
        event: entry.event.slice(0, 120),
        details: entry.details && typeof entry.details === 'object' ? entry.details : {},
      };
      appendFileSync(diagnosticLogPath, JSON.stringify(safeEntry) + '\n', 'utf8');
    } catch (error) {
      console.error('[MarionIA] unable to append Gemini Live diagnostic', error);
    }
  });

  win.webContents.on('will-navigate', (event, target) => {
    try {
      if (new URL(target).origin !== new URL(serverUrl).origin) event.preventDefault();
    } catch { event.preventDefault(); }
  });

  // Les liens externes s'ouvrent dans le navigateur système, jamais dans une fenêtre Electron.
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:\/\//i.test(target)) void shell.openExternal(target);
    return { action: 'deny' };
  });

  const { startServer } = await import('../server/src/index.ts');
  // Mises à jour GitHub : seulement dans l'app installée (en développement, les réglages affichent un lien vers la release).
  const updater = app.isPackaged ? (await import('./updater.mjs')).createUpdater() : undefined;
  serverApp = await startServer({ browserHost, updater });
  await win.loadURL(serverUrl);
  win.on('closed', () => {
    ipcMain.removeAllListeners('marion-browser:set-bounds');
    ipcMain.removeAllListeners('marion-diagnostics:append');
    win = null;
    browserHost = null;
  });
}).catch((error) => {
  console.error('[electron] startup failed', error);
  dialog.showErrorBox('Marion', error instanceof Error ? error.message : String(error));
  app.quit();
});
