import { app, BrowserWindow, dialog, shell } from 'electron';
import { join } from 'node:path';

// Packagé, l'asar est en lecture seule : .env, data et workspace vivent dans le dossier userData.
if (app.isPackaged) process.env.MARION_ROOT ??= app.getPath('userData');

let win = null;
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => app.quit());

app.whenReady().then(async () => {
  const { loadConfig } = await import('../server/src/config.ts');
  const cfg = loadConfig();
  if (!cfg.apiKey) {
    const env = join(process.env.MARION_ROOT ?? process.cwd(), '.env');
    dialog.showErrorBox('Marion', `Ajoute OPENROUTER_API_KEY dans ${env} (voir .env.example), puis relance Marion.`);
    return app.quit();
  }
  await import('../server/src/index.ts');

  const url = `http://127.0.0.1:${cfg.port}`;
  for (let i = 0; i < 150; i++) {
    try { await fetch(url); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  win = new BrowserWindow({ width: 1280, height: 860, autoHideMenuBar: true, title: 'Marion' });
  // Les liens externes s'ouvrent dans le navigateur, pas dans une fenêtre Electron.
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:\/\//.test(target)) void shell.openExternal(target);
    return { action: 'deny' };
  });
  await win.loadURL(url);
});
