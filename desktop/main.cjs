// Facet desktop app: starts the local Facet server (unless one is already running on PORT), opens it
// in a native window, and stops the server again when the last window closes. The server runs on the
// system Node (it needs node:sqlite), not Electron's. Packaged by package.mjs into Facet.exe.
const { app, BrowserWindow, Menu, shell, dialog } = require('electron');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const PORT = Number(process.env.FACET_PORT) || 3001;
const URL_ROOT = `http://localhost:${PORT}/`;

/** Repo root: baked into config.json at package time, else the folder above this one (dev). */
function repoRoot() {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, 'config.json'), 'utf8')).root;
  } catch {
    return path.resolve(__dirname, '..');
  }
}

const root = repoRoot();
const logDir = path.join(process.env.LOCALAPPDATA || app.getPath('userData'), 'Facet');
let server = null;
let win = null;

async function serverUp() {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/api/health`, { signal: AbortSignal.timeout(1000) });
    return res.ok;
  } catch {
    return false;
  }
}

async function startServer() {
  if (await serverUp()) return; // reuse one started elsewhere (dev server, old launcher)
  fs.mkdirSync(logDir, { recursive: true });
  if (!fs.existsSync(path.join(root, 'web', 'dist', 'index.html'))) {
    const build = spawnSync('npm run build', { cwd: root, shell: true, windowsHide: true, encoding: 'utf8' });
    fs.writeFileSync(path.join(logDir, 'build.log'), `${build.stdout}\n${build.stderr}`);
  }
  const log = fs.openSync(path.join(logDir, 'desktop-server.log'), 'w');
  server = spawn('node', [path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs'), path.join('server', 'src', 'index.ts')], {
    cwd: root,
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', log, log],
    windowsHide: true,
  });
  server.on('exit', () => (server = null));
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 500));
    if (await serverUp()) return;
    if (!server) break;
  }
  throw new Error(`Facet could not start. See ${path.join(logDir, 'desktop-server.log')}`);
}

function stopServer() {
  if (server) server.kill();
  server = null;
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 800,
    minHeight: 500,
    title: 'Facet',
    icon: path.join(__dirname, 'facet.ico'),
    backgroundColor: '#1e1e1e',
    show: false,
  });
  win.once('ready-to-show', () => win.show());
  // Links to other sites open in the default browser; Facet pages stay in the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(URL_ROOT)) return { action: 'allow' };
    void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(URL_ROOT)) {
      e.preventDefault();
      void shell.openExternal(url);
    }
  });
  win.on('closed', () => (win = null));
  return win.loadURL(URL_ROOT);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.setAppUserModelId('Facet');
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    try {
      await startServer();
      await createWindow();
    } catch (err) {
      dialog.showErrorBox('Facet', String(err.message || err));
      app.quit();
    }
  });
  app.on('window-all-closed', () => {
    stopServer();
    app.quit();
  });
  app.on('before-quit', stopServer);
}
