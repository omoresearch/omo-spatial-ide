'use strict';
/*
 * r6 (IDE reset round 2): the Omo desktop app. A real native window around the SAME immersive app: native menu bar
 * (File > New File / New Folder / New Project / Open Folder / Open Recent ...), Cmd keys like VS Code, native
 * open/save dialogs, dock icon, one instance, Cmd+Q stops everything.
 *
 * Electron is only the window. The IDE server is unchanged: this process starts the existing desktop launcher
 * (scripts/desktop-launch.cjs, foreground) with the bundled Node.js, waits for its "ready" line, then loads
 * http://127.0.0.1:<port>/ in a locked-down window (context isolation, sandbox, no Node, same-origin navigation).
 * Native modules (node-pty, tmux bridge) keep running in plain Node, so nothing is rebuilt for Electron.
 *
 * Environment (optional): OMO_APP_PAYLOAD (server payload dir), OMO_APP_NODE (Node.js 24+ binary),
 * OMO_DESKTOP_TEST=1 + OMO_DESKTOP_TEST_OPEN / OMO_DESKTOP_TEST_SAVE (dialog answers for automated tests),
 * OMO_DESKTOP_SELF_TEST=<file> (load, check the window and bridge, write JSON, quit).
 */
const { app, BrowserWindow, Menu, dialog, ipcMain, shell, nativeTheme } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { buildMenuTemplate, bindMenu } = require('./menu.cjs');
const { loginShellPath, mergePath, readyUrl, isAllowedUrl, projectName, newProjectFiles } = require('./main-logic.cjs');
const { CHANNELS } = require('./channels.cjs');

const APP_NAME = 'Omo Spatial IDE';
const IS_MAC = process.platform === 'darwin';
const TEST = process.env.OMO_DESKTOP_TEST === '1';
const SELF_TEST = process.env.OMO_DESKTOP_SELF_TEST || '';
app.setName(APP_NAME);
// Keep Chromium's profile apart from the launcher's settings/instance files (same Application Support folder).
app.setPath('userData', process.env.OMO_DESKTOP_USER_DATA || path.join(app.getPath('appData'), APP_NAME, 'Desktop'));

const payload = process.env.OMO_APP_PAYLOAD || (app.isPackaged ? path.join(process.resourcesPath, 'omo') : path.resolve(__dirname, '..', '..'));
const launcherScript = ['scripts/desktop-launch.cjs', 'packaging/desktop-launch.cjs'].map(p => path.join(payload, p)).find(p => fs.existsSync(p));
const logDir = process.env.OMO_APP_LOG_DIR || (IS_MAC ? path.join(os.homedir(), 'Library', 'Logs', 'Omo') : path.join(app.getPath('appData'), APP_NAME, 'logs'));

let win;
let serverUrl;
let launcher;
let quitting = false;
let recent = [];
const lines = [];

if (!app.requestSingleInstanceLock()) { app.quit(); }
else {
    app.on('second-instance', (_e, argv) => {
        if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
        const folder = argv.slice(1).find(a => !a.startsWith('-') && isDir(a));
        if (folder) openFolder(folder);
    });
}

function isDir(p) { try { return fs.statSync(p).isDirectory(); } catch { return false; } }

function nodeBinary() {
    const candidates = [process.env.OMO_APP_NODE, path.join(payload, 'vendor', 'node', 'bin', 'node')].filter(Boolean);
    const found = candidates.find(p => { try { fs.accessSync(p, fs.constants.X_OK); return true; } catch { return false; } });
    return found || 'node';
}

/** Start the unchanged desktop launcher in the foreground; resolve with the server URL from its "ready" line. */
async function startServer() {
    const shellPath = IS_MAC ? await loginShellPath(process.env.SHELL || os.userInfo().shell, process.env) : ''; // look7: the person's own PATH
    return new Promise((resolve, reject) => {
        if (!launcherScript) { reject(new Error(`The IDE server is missing from this app (${payload}).`)); return; }
        const env = { ...process.env, OMO_APP_BROWSER: 'none', OMO_APP_LOG_TEE: '1', OMO_APP_LOG_DIR: logDir, OMO_APP_NONINTERACTIVE: process.env.OMO_APP_NONINTERACTIVE || '' };
        if (IS_MAC) env.PATH = mergePath(shellPath, '/opt/homebrew/bin:/usr/local/bin', env.PATH || '/usr/bin:/bin:/usr/sbin:/sbin', '/Library/Frameworks/Python.framework/Versions/Current/bin');
        const bundledTmux = path.join(payload, 'vendor', 'tmux', 'tmux');
        if (fs.existsSync(bundledTmux)) env.OMO_APP_BUNDLED_TMUX = bundledTmux;
        const bundledPython = path.join(payload, 'vendor', 'python', 'bin', 'python3');   // look2: no Homebrew needed
        if (fs.existsSync(bundledPython)) env.OMO_APP_BUNDLED_PYTHON = bundledPython;
        delete env.ELECTRON_RUN_AS_NODE;
        launcher = spawn(nodeBinary(), [launcherScript, '--foreground'], { env, cwd: payload, stdio: ['ignore', 'pipe', 'pipe'] });
        let settled = false;
        const onLine = line => {
            lines.push(line); if (lines.length > 200) lines.shift();
            const url = readyUrl(line);
            if (url && !settled) { settled = true; resolve(url); }
        };
        let buf = '';
        const feed = chunk => { buf += chunk.toString('utf8'); let i; while ((i = buf.indexOf('\n')) >= 0) { onLine(buf.slice(0, i)); buf = buf.slice(i + 1); } };
        launcher.stdout.on('data', feed); launcher.stderr.on('data', feed);
        launcher.on('error', error => { if (!settled) { settled = true; reject(error); } });
        launcher.on('exit', code => {
            launcher = undefined;
            if (!settled) { settled = true; reject(new Error(`The IDE server stopped before it was ready (exit ${code}).`)); return; }
            if (!quitting && code !== 0 && win && !win.isDestroyed()) {
                dialog.showMessageBox(win, { type: 'error', message: 'The Omo server stopped.', detail: `Exit ${code}. The log is in ${logDir}.`, buttons: ['Quit', 'Show Log'] })
                    .then(r => { if (r.response === 1) shell.openPath(logDir); app.quit(); });
            }
        });
    });
}

function boundsFile() { return path.join(app.getPath('userData'), 'window.json'); }
function savedBounds() { try { const b = JSON.parse(fs.readFileSync(boundsFile(), 'utf8')); return b && b.width > 400 && b.height > 300 ? b : undefined; } catch { return undefined; } }
function saveBounds() { try { if (win && !win.isDestroyed() && !win.isFullScreen()) fs.writeFileSync(boundsFile(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() })); } catch { /* best effort */ } }

const SPLASH = `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><meta charset="utf-8"><title>${APP_NAME}</title>
<style>html,body{margin:0;height:100%;background:#0b0c0f;color:#c9d3d8;font:500 14px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;display:grid;place-items:center}
.d{width:8px;height:8px;border-radius:50%;background:#7ee0b8;display:inline-block;margin-right:10px;animation:p 1.2s ease-in-out infinite}@keyframes p{50%{opacity:.25}}</style>
<div><span class="d"></span>Starting Omo…</div>`)}`;

function createWindow() {
    const b = savedBounds();
    win = new BrowserWindow({
        width: b?.width || 1440, height: b?.height || 900, x: b?.x, y: b?.y, minWidth: 720, minHeight: 480,
        title: APP_NAME, backgroundColor: '#0b0c0f', show: false,
        webPreferences: {
            preload: path.join(__dirname, 'preload.cjs'),
            contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true,
            spellcheck: false, backgroundThrottling: false
        }
    });
    if (b?.maximized) win.maximize();
    win.once('ready-to-show', () => win.show());
    win.on('close', saveBounds);
    win.on('closed', () => { win = undefined; });
    // An unsaved editor makes the page refuse to unload (Open Folder, Open Recent and New Project reload the window).
    // Chrome asks "Leave site?"; Electron would silently stay, so Open Folder seemed to do nothing. Ask natively.
    win.webContents.on('will-prevent-unload', event => {
        if (TEST && process.env.OMO_DESKTOP_TEST_UNLOAD === 'leave') { event.preventDefault(); return; }
        const choice = dialog.showMessageBoxSync(win, { type: 'warning', buttons: ['Leave Without Saving', 'Cancel'], defaultId: 1, cancelId: 1,
            message: 'You have unsaved changes.', detail: 'Leave this project anyway? Unsaved changes will be lost.' });
        if (choice === 0) event.preventDefault(); // preventDefault here = let the page unload
    });
    // Navigation stays on the local server (sameOrigin); links to anything else open in the person's browser.
    win.webContents.on('will-navigate', (event, target) => {
        if (target.startsWith('data:text/html') || (serverUrl && isAllowedUrl(target, serverUrl))) return;
        event.preventDefault(); if (/^https?:/.test(target)) shell.openExternal(target);
    });
    win.webContents.setWindowOpenHandler(({ url }) => {
        // Theia opens another folder "in a new window" (a new browser tab in the web build). Omo is one window, as one
        // world: the folder opens here instead (an unsaved editor still asks first, see will-prevent-unload).
        if (serverUrl && isAllowedUrl(url, serverUrl)) {
            // Same document with a new #folder fragment: loadURL would only scroll, so reload onto the new fragment.
            setImmediate(() => { if (!win) return; void win.webContents.executeJavaScript(`location.replace(${JSON.stringify(url)}); location.reload();`).catch(() => win?.loadURL(url)); });
            return { action: 'deny' };
        }
        if (/^https?:|^mailto:/.test(url)) shell.openExternal(url);
        return { action: 'deny' };
    });
    // Permissions: microphone for voice chat (macOS asks the person itself), clipboard, full screen; nothing else.
    win.webContents.session.setPermissionRequestHandler((wc, permission, callback, details) => {
        const sameOrigin = serverUrl && isAllowedUrl(details.requestingUrl || wc.getURL(), serverUrl);
        callback(!!sameOrigin && ['media', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen', 'pointerLock'].includes(permission));
    });
    win.loadURL(SPLASH);
    return win;
}

function sendCommand(id) { if (win && !win.isDestroyed()) win.webContents.send(CHANNELS.command, id); }
function openFolder(folder) {
    if (!win || !serverUrl) return;
    const url = `${serverUrl}#${encodeURI(path.resolve(folder))}`;
    // A fragment-only change does not reload the page; reload onto it (an unsaved editor still asks first).
    void win.webContents.executeJavaScript(`location.replace(${JSON.stringify(url)}); location.reload();`).catch(() => win?.loadURL(url));
}

function rebuildMenu() {
    const template = buildMenuTemplate({ platform: process.platform, appName: APP_NAME, recent, home: os.homedir() });
    const bound = bindMenu(template, {
        command: sendCommand,
        openRecent: p => openFolder(p),
        clearRecent: () => { recent = []; app.clearRecentDocuments(); rebuildMenu(); sendCommand('omo.desktop.clearRecent'); },
        revealLog: () => shell.openPath(logDir),
        licences: () => { const n = path.join(payload, 'NOTICE.md'); if (fs.existsSync(n)) shell.openPath(n); else shell.openExternal('https://github.com/omoresearch/omo-spatial-ide'); }
    });
    Menu.setApplicationMenu(Menu.buildFromTemplate(bound));
}

function registerIpc() {
    const defaultDir = () => { const d = path.join(os.homedir(), 'Omo'); return isDir(d) ? d : os.homedir(); };
    ipcMain.handle('omo:open-dialog', async (_e, o = {}) => {
        if (TEST) return process.env.OMO_DESKTOP_TEST_OPEN ? process.env.OMO_DESKTOP_TEST_OPEN.split(path.delimiter) : undefined;
        const properties = ['createDirectory'];
        if (o.canSelectFolders) properties.push('openDirectory');
        if (o.canSelectFiles !== false && (!o.canSelectFolders || o.canSelectFiles)) properties.push('openFile');
        if (o.canSelectMany) properties.push('multiSelections');
        const r = await dialog.showOpenDialog(win, { title: o.title, buttonLabel: o.openLabel, defaultPath: o.defaultPath || defaultDir(), properties,
            filters: Array.isArray(o.filters) ? o.filters : undefined });
        return r.canceled ? undefined : r.filePaths;
    });
    ipcMain.handle('omo:save-dialog', async (_e, o = {}) => {
        if (TEST) return process.env.OMO_DESKTOP_TEST_SAVE || undefined;
        const r = await dialog.showSaveDialog(win, { title: o.title, buttonLabel: o.saveLabel, defaultPath: o.defaultPath || defaultDir(), properties: ['createDirectory', 'showOverwriteConfirmation'] });
        return r.canceled ? undefined : r.filePath;
    });
    ipcMain.handle('omo:new-project', async () => {
        let target;
        if (TEST) target = process.env.OMO_DESKTOP_TEST_NEW_PROJECT;
        else {
            const base = path.join(os.homedir(), 'Omo'); fs.mkdirSync(base, { recursive: true });
            const r = await dialog.showSaveDialog(win, { title: 'New Project', message: 'Name the new project folder', buttonLabel: 'Create', nameFieldLabel: 'Project:', defaultPath: path.join(base, 'new-project'), properties: ['createDirectory'] });
            if (r.canceled) return undefined;
            target = r.filePath;
        }
        if (!target) return undefined;
        const name = projectName(path.basename(target));
        if (!name) throw new Error('Use letters, digits, dots, dashes or underscores for the project name.');
        const dir = path.join(path.dirname(target), name);
        if (fs.existsSync(dir) && fs.readdirSync(dir).length) throw new Error(`${dir} already exists and is not empty. Use File > Open Folder… to open it.`);
        fs.mkdirSync(dir, { recursive: true });
        for (const [file, text] of Object.entries(newProjectFiles(name))) fs.writeFileSync(path.join(dir, file), text, { flag: 'wx' });
        return dir;
    });
    ipcMain.handle('omo:set-recent', (_e, list) => {
        recent = (Array.isArray(list) ? list : []).filter(p => typeof p === 'string' && path.isAbsolute(p)).slice(0, 12);
        for (const p of recent.slice().reverse()) { try { app.addRecentDocument(p); } catch { /* best effort */ } }
        rebuildMenu();
        return true;
    });
    ipcMain.handle('omo:info', () => ({ version: app.getVersion(), platform: process.platform, arch: process.arch, electron: process.versions.electron, logDir }));
    ipcMain.handle('omo:reveal-log', () => shell.openPath(logDir));
}

/** Click a real menu item by its label path (e.g. ['File', 'New Project…']) — what a person's click does. */
function clickMenu(labels) {
    let items = Menu.getApplicationMenu()?.items || [];
    let item;
    for (const label of labels) { item = items.find(i => i.label === label); if (!item) throw new Error(`no menu item ${labels.join(' > ')}`); items = item.submenu?.items || []; }
    item.click(undefined, win, win.webContents);
}

/** OMO_DESKTOP_SELF_TEST_STEPS: JSON [[label, label...] | {wait: ms} | {js: expr, until: true}], run after the self test. */
async function runSteps(wc, out) {
    const steps = JSON.parse(process.env.OMO_DESKTOP_SELF_TEST_STEPS || '[]');
    out.steps = [];
    for (const step of steps) {
        const t0 = Date.now();
        try {
            if (Array.isArray(step)) { clickMenu(step); out.steps.push({ click: step.join(' > '), ok: true }); }
            else if (step.wait) { await new Promise(r => setTimeout(r, step.wait)); }
            else if (step.js) {
                let v; const deadline = Date.now() + (step.timeout || 30000);
                do { v = await wc.executeJavaScript(step.js).catch(e => `error: ${e.message}`); if (!step.until || v === true) break; await new Promise(r => setTimeout(r, 250)); } while (Date.now() < deadline);
                out.steps.push({ js: step.name || step.js.slice(0, 80), value: v, ok: !step.until || v === true, ms: Date.now() - t0 });
            }
        } catch (error) { out.steps.push({ step, ok: false, error: error.message }); }
    }
    const recentMenu = Menu.getApplicationMenu()?.items.find(i => i.label === 'File')?.submenu?.items.find(i => i.label === 'Open Recent');
    out.recentMenu = recentMenu ? recentMenu.submenu.items.map(i => i.label).filter(Boolean) : [];
    if (process.env.OMO_DESKTOP_SELF_TEST_SHOT) { const img = await wc.capturePage(); fs.writeFileSync(process.env.OMO_DESKTOP_SELF_TEST_SHOT, img.toPNG()); }
    return out.steps.every(s => s.ok !== false);
}

async function selfTest() {
    const out = { ok: false, url: serverUrl, checks: {} };
    try {
        const wc = win.webContents;
        const deadline = Date.now() + 120000;
        let state;
        while (Date.now() < deadline) {
            state = await wc.executeJavaScript(`({ preload: !!document.querySelector('.theia-preload'), shell: !!document.querySelector('#theia-app-shell'), bridge: typeof window.omoDesktop === 'object' && typeof window.omoDesktop.openDialog === 'function', node: typeof window.require !== 'undefined' || typeof window.process !== 'undefined', desktop: document.documentElement.dataset.omoDesktop || '', title: document.title })`).catch(() => undefined);
            if (state && !state.preload && state.shell && state.desktop) break;
            await new Promise(r => setTimeout(r, 250));
        }
        const menu = Menu.getApplicationMenu();
        const file = menu?.items.find(i => i.label === 'File');
        const fileLabels = file ? file.submenu.items.map(i => i.label).filter(Boolean) : [];
        out.checks = { state, menus: menu ? menu.items.map(i => i.label) : [], file: fileLabels,
            workbench: !!state && !state.preload && state.shell, bridge: !!state?.bridge, noNode: state ? !state.node : false, desktopMarked: !!state?.desktop,
            fileMenu: ['New File', 'New Folder…', 'New Project…', 'Open Folder…', 'Open Recent'].every(l => fileLabels.includes(l)) };
        out.ok = !!(out.checks.workbench && out.checks.bridge && out.checks.noNode && out.checks.desktopMarked && out.checks.fileMenu);
        if (out.ok && process.env.OMO_DESKTOP_SELF_TEST_STEPS) out.ok = await runSteps(wc, out);
    } catch (error) { out.error = error.message; }
    fs.writeFileSync(SELF_TEST, JSON.stringify(out, null, 1));
    quitting = true;
    if (launcher && launcher.exitCode === null) { try { launcher.kill('SIGTERM'); } catch { /* gone */ } }
    setTimeout(() => app.exit(out.ok ? 0 : 1), 1500);
}

app.whenReady().then(async () => {
    nativeTheme.themeSource = 'dark';
    registerIpc();
    rebuildMenu();
    createWindow();
    try {
        serverUrl = await startServer();
        await win.loadURL(serverUrl);
        if (SELF_TEST) void selfTest();
    } catch (error) {
        const detail = `${error.message}\n\nLast log lines:\n${lines.slice(-12).join('\n')}`;
        if (SELF_TEST) { fs.writeFileSync(SELF_TEST, JSON.stringify({ ok: false, error: error.message, log: lines.slice(-40) }, null, 1)); app.exit(1); return; }
        await dialog.showMessageBox(win, { type: 'error', message: `${APP_NAME} could not start.`, detail, buttons: ['Quit'] });
        app.quit();
    }
});

// macOS: a folder dropped on the dock icon (or `open -a "Omo Spatial IDE" <folder>`) opens as the project.
app.on('open-file', (event, p) => { event.preventDefault(); if (isDir(p) && serverUrl) openFolder(p); });
app.on('activate', () => { if (!win) { createWindow(); if (serverUrl) win.loadURL(serverUrl); } });
app.on('window-all-closed', () => app.quit()); // Omo is one window: closing it quits, so the server never lingers
app.on('before-quit', () => {
    quitting = true;
    saveBounds();
    if (launcher && launcher.exitCode === null) { try { launcher.kill('SIGTERM'); } catch { /* gone */ } }
});
app.on('will-quit', event => {
    if (launcher && launcher.exitCode === null) {
        event.preventDefault();
        const done = () => { launcher = undefined; app.quit(); };
        launcher.once('exit', done);
        setTimeout(() => { try { launcher?.kill('SIGKILL'); } catch { /* gone */ } done(); }, 8000).unref();
    }
});
