import { app, BrowserWindow, dialog, shell, ipcMain } from 'electron';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ElectronBrowserHost } from './browserHost.mjs';

let win = null;
let browserHost = null;
let serverUrl = null;
let serverApp = null;
let quitting = false;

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
    webPreferences: {
      preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  browserHost = new ElectronBrowserHost(win);
  ipcMain.on('marion-browser:set-bounds', (event, bounds) => {
    if (!win || event.sender !== win.webContents || event.senderFrame !== event.sender.mainFrame) return;
    try {
      const senderUrl = event.senderFrame?.url;
      if (!senderUrl || new URL(senderUrl).origin !== new URL(serverUrl).origin) return;
      browserHost?.setBounds(bounds);
    } catch { /* malformed or untrusted IPC payload */ }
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
  serverApp = await startServer({ browserHost });
  await win.loadURL(serverUrl);
  win.on('closed', () => {
    ipcMain.removeAllListeners('marion-browser:set-bounds');
    win = null;
    browserHost = null;
  });
}).catch((error) => {
  console.error('[electron] startup failed', error);
  dialog.showErrorBox('Marion', error instanceof Error ? error.message : String(error));
  app.quit();
});
