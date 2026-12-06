import { app, BrowserWindow, WebContentsView, Menu } from 'electron';
import { createServer } from 'node:http';

let server;
let win;
let active = 0;
const views = [];
const mounted = [];
const PORT = 0;

const page = (label) => `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><title>Marion CDP Spike — ${label}</title>
<style>body{font:16px system-ui;margin:32px;background:#f5f6fa;color:#172033}main{max-width:760px;margin:auto;background:white;padding:28px;border-radius:12px}input,button{font:inherit;padding:10px;margin:6px 0}output{display:block;margin-top:18px;padding:12px;background:#eef5ff;white-space:pre-wrap}</style></head>
<body><main><h1>WebContentsView CDP — ${label}</h1>
<p id="marker">Contenu de test local : ${label}</p>
<form id="test-form"><label>Valeur <input id="value" name="value" value="initial-${label}"></label>
<button id="submit" type="submit">Valider</button></form>
<output id="result">En attente</output>
<button id="popup" type="button" onclick="window.open('/popup','_blank')">Tester popup</button>
<script>
document.querySelector('#test-form').addEventListener('submit',e=>{e.preventDefault();document.querySelector('#result').textContent='submitted:'+document.querySelector('#value').value});
</script></main></body></html>`;

function startFixtureServer() {
  return new Promise((resolve) => {
    server = createServer((req, res) => {
      if (req.url === '/redirect') {
        res.writeHead(302, { Location: '/form?redirected=1' }).end();
        return;
      }
      if (req.url === '/popup') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<title>Popup fixture</title><p>Popup should be denied by Electron.</p>');
        return;
      }
      const label = req.url?.startsWith('/form-b') ? 'TAB-B' : 'TAB-A';
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page(label));
    });
    server.listen(PORT, '127.0.0.1', () => resolve(server.address().port));
  });
}

function log(message, data) {
  console.log(`[browser-spike] ${message}`, data ?? '');
}

async function evaluate(view, expression) {
  const result = await view.webContents.debugger.sendCommand('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true
  });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text ?? 'Runtime.evaluate failed');
  return result.result?.value;
}

async function attach(view, name) {
  const wc = view.webContents;
  wc.on('did-fail-load', (_event, code, description, url) => log(`${name} did-fail-load`, { code, description, url }));
  wc.on('did-navigate', (_event, url) => log(`${name} did-navigate`, url));
  wc.on('render-process-gone', (_event, details) => log(`${name} render-process-gone`, details));
  wc.setWindowOpenHandler(({ url }) => {
    log(`${name} popup denied`, url);
    return { action: 'deny' };
  });
  wc.debugger.on('detach', (_event, reason) => log(`${name} debugger detached`, reason));
  wc.debugger.on('message', (_event, method) => {
    if (method === 'Inspector.targetCrashed') log(`${name} target crashed`);
  });
  wc.debugger.attach('1.3');
  await wc.loadURL(`http://127.0.0.1:${server.address().port}/form${name === 'TAB-B' ? '-b' : ''}`);
  const info = await evaluate(view, 'JSON.stringify({title:document.title,url:location.href,text:document.querySelector("#marker")?.textContent})');
  log(`${name} initial CDP read`, info);
}

function showActive() {
  const bounds = win.getContentBounds();
  views.forEach((view, index) => {
    if (index === active) {
      if (!mounted[index]) {
        win.contentView.addChildView(view);
        mounted[index] = true;
      }
      view.setBounds({ x: 0, y: 0, width: bounds.width, height: bounds.height });
    } else if (mounted[index]) {
      win.contentView.removeChildView(view);
      mounted[index] = false;
    }
  });
  log('active tab', active === 0 ? 'TAB-A' : 'TAB-B');
}

async function runDomCheck() {
  const view = views[active];
  const before = await evaluate(view, 'document.title');
  const result = await evaluate(view, `(() => {
    const input = document.querySelector('#value');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, 'typed-by-cdp');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#submit').click();
    return JSON.stringify({ value: input.value, output: document.querySelector('#result').textContent });
  })()`);
  log('DOM interaction result', { before, result });
}

function installMenu() {
  const menu = Menu.buildFromTemplate([{
    label: 'Browser spike',
    submenu: [
      { label: 'Run CDP DOM read + type + click', click: () => void runDomCheck().catch(e => log('DOM check failed', e.message)) },
      { label: 'Switch to TAB-A', accelerator: 'Alt+1', click: () => { active = 0; showActive(); } },
      { label: 'Switch to TAB-B', accelerator: 'Alt+2', click: () => { active = 1; showActive(); } },
      { label: 'Test redirect', click: () => void views[active].webContents.loadURL(`http://127.0.0.1:${server.address().port}/redirect`) },
      { label: 'Test popup denial', click: () => void evaluate(views[active], "document.querySelector('#popup').click()").catch(e => log('popup test failed', e.message)) },
      { type: 'separator' },
      { label: 'Detach active debugger', click: () => { const d = views[active].webContents.debugger; if (d.isAttached()) d.detach(); } },
      { label: 'Reattach active debugger', click: () => { const d = views[active].webContents.debugger; if (!d.isAttached()) d.attach('1.3'); } },
      { label: 'Open DevTools for active view', click: () => views[active].webContents.openDevTools({ mode: 'detach' }) },
      { type: 'separator' },
      { role: 'quit' }
    ]
  }]);
  Menu.setApplicationMenu(menu);
}

app.whenReady().then(async () => {
  const port = await startFixtureServer();
  log('fixture server listening', `http://127.0.0.1:${port}`);
  win = new BrowserWindow({ width: 1100, height: 760, title: 'Marion — Browser CDP Spike', webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
  for (const [index, name] of ['TAB-A', 'TAB-B'].entries()) {
    const view = new WebContentsView({
      webPreferences: {
        partition: `persist:marion-browser-spike-${index}`,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });
    views.push(view);
    mounted.push(false);
    await attach(view, name);
  }
  active = 0;
  showActive();
  win.on('resize', showActive);
  win.on('closed', () => {
    for (const view of views) {
      if (view.webContents.debugger.isAttached()) view.webContents.debugger.detach();
      if (!view.webContents.isDestroyed()) view.webContents.close();
    }
  });
  installMenu();
  log('ready', 'Use the Browser spike menu. Alt+1 / Alt+2 switches views.');
}).catch((error) => {
  log('fatal', error?.stack ?? String(error));
  app.quit();
});

app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => { if (server) server.close(); });
