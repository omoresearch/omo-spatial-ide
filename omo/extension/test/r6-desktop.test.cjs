// r6 M2: a real Mac app shell for the SAME immersive app. Native window and menus (File > New File / New Folder /
// New Project / Open Folder / Open Recent), Cmd keys like VS Code, native open/save dialogs, dock icon.
// Failing-first tests: the menu template, the preload allowlist, window security, the native dialog service, packaging.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const ROOT = path.resolve(__dirname, '../..');
const DESK = path.join(ROOT, 'packaging/desktop');

const flat = (items, trail = []) => items.flatMap(i => [{ ...i, trail: [...trail, i.label || i.role] }, ...(Array.isArray(i.submenu) ? flat(i.submenu, [...trail, i.label || i.role]) : [])]);

test('menu: macOS app menu + File menu with New File, New Folder, New Project, Open Folder, Open Recent', () => {
    const { buildMenuTemplate } = require(path.join(DESK, 'menu.cjs'));
    const t = buildMenuTemplate({ platform: 'darwin', appName: 'Omo Spatial IDE', recent: ['/Users/a/proj', '/Users/a/other'] });
    assert.equal(t[0].label, 'Omo Spatial IDE', 'first menu is the app menu on macOS');
    const appRoles = t[0].submenu.map(i => i.role).filter(Boolean);
    for (const r of ['about', 'hide', 'hideOthers', 'unhide', 'quit']) assert.ok(appRoles.includes(r), `app menu has ${r}`);
    const file = t.find(m => m.label === 'File');
    const labels = file.submenu.map(i => i.label).filter(Boolean);
    for (const l of ['New File', 'New Folder…', 'New Project…', 'Open File…', 'Open Folder…', 'Open Recent', 'Save', 'Save As…', 'Close Editor', 'Close Folder']) assert.ok(labels.includes(l), `File has ${l} (${labels.join(', ')})`);
    const recent = file.submenu.find(i => i.label === 'Open Recent').submenu;
    assert.deepEqual(recent.slice(0, 2).map(i => i.label), ['proj  /Users/a/proj', 'other  /Users/a/other']);
    assert.deepEqual(recent.slice(0, 2).map(i => i.path), ['/Users/a/proj', '/Users/a/other']);
    assert.ok(recent.some(i => i.label === 'Clear Recently Opened'));
    for (const name of ['Edit', 'Selection', 'View', 'Go', 'Terminal', 'Window', 'Help']) assert.ok(t.some(m => m.label === name || m.role === name.toLowerCase() + 'Menu' || m.role === 'windowMenu' && name === 'Window' || m.role === 'help' && name === 'Help'), `${name} menu`);
});

test('menu: Cmd keys like VS Code; keys Theia already owns are shown but left to the page', () => {
    const { buildMenuTemplate } = require(path.join(DESK, 'menu.cjs'));
    const items = flat(buildMenuTemplate({ platform: 'darwin', appName: 'Omo', recent: [] }));
    const by = label => items.find(i => i.label === label);
    const expect = { 'New File': 'CmdOrCtrl+N', 'Open Folder…': 'CmdOrCtrl+O', 'Save': 'CmdOrCtrl+S', 'Save All': 'Alt+CmdOrCtrl+S', 'Close Editor': 'CmdOrCtrl+W',
        'Command Palette…': 'Shift+CmdOrCtrl+P', 'Go to File…': 'CmdOrCtrl+P', 'Find in Files': 'Shift+CmdOrCtrl+F', 'Explorer': 'Shift+CmdOrCtrl+E', 'Toggle Terminal': 'Ctrl+`',
        'New Terminal': 'Ctrl+Shift+`', 'Settings…': 'CmdOrCtrl+,', 'Toggle Sidebar': 'CmdOrCtrl+B' };
    for (const [label, acc] of Object.entries(expect)) { assert.ok(by(label), `menu item ${label}`); assert.equal(by(label).accelerator, acc, label); }
    // The page already handles these with focus-aware Theia keybindings: the native menu must not steal them.
    for (const label of ['Save', 'Go to File…', 'Command Palette…', 'Find in Files', 'Toggle Sidebar', 'Explorer', 'Toggle Terminal']) assert.equal(by(label).registerAccelerator, false, `${label} key stays with the page`);
    // The browser build has no binding for these (Chrome kept them): the native menu owns them.
    for (const label of ['New File', 'Close Editor', 'Settings…']) assert.notEqual(by(label).registerAccelerator, false, `${label} is a real native shortcut`);
    // Clipboard and select-all use the OS roles so they work in Monaco, xterm and inputs alike.
    for (const role of ['cut', 'copy', 'paste', 'selectAll']) assert.ok(items.some(i => i.role === role), role);
    // Every command item names a Theia command (sent to the page), never a script.
    for (const i of items.filter(i => i.command)) assert.match(i.command, /^[\w.:-]+$/);
});

test('menu: Linux/Windows get a File menu with Exit instead of the macOS app menu', () => {
    const { buildMenuTemplate } = require(path.join(DESK, 'menu.cjs'));
    const t = buildMenuTemplate({ platform: 'linux', appName: 'Omo', recent: [] });
    assert.equal(t[0].label, 'File');
    assert.ok(flat(t).some(i => i.role === 'quit' && /Exit/.test(i.label || '')));
});

test('preload exposes only an allowlisted bridge (no Node, no raw ipcRenderer)', () => {
    const s = fs.readFileSync(path.join(DESK, 'preload.cjs'), 'utf8');
    assert.match(s, /contextBridge\.exposeInMainWorld\('omoDesktop'/);
    assert.doesNotMatch(s, /exposeInMainWorld\([^)]*ipcRenderer\s*\)/, 'ipcRenderer itself is never exposed');
    assert.doesNotMatch(s, /require\('(fs|child_process|path)'\)/);
    const { CHANNELS } = require(path.join(DESK, 'channels.cjs'));
    for (const ch of CHANNELS.invoke) assert.match(ch, /^omo:/);
    assert.ok(CHANNELS.invoke.includes('omo:open-dialog') && CHANNELS.invoke.includes('omo:save-dialog') && CHANNELS.invoke.includes('omo:new-project'));
});

test('main window is locked down: context isolation, sandbox, no node, same-origin navigation only', () => {
    const s = fs.readFileSync(path.join(DESK, 'main.cjs'), 'utf8');
    assert.match(s, /contextIsolation:\s*true/); assert.match(s, /sandbox:\s*true/); assert.match(s, /nodeIntegration:\s*false/);
    assert.match(s, /will-navigate/); assert.match(s, /setWindowOpenHandler/);
    assert.match(s, /requestSingleInstanceLock/, 'one Omo app; a second launch focuses it');
    assert.match(s, /will-prevent-unload/, 'unsaved changes ask natively instead of silently blocking Open Folder');
    assert.match(s, /127\.0\.0\.1/, 'loads only the local server');
    assert.match(s, /sameOrigin|isAllowedUrl/);
    const { isAllowedUrl } = require(path.join(DESK, 'main-logic.cjs'));
    assert.equal(isAllowedUrl('http://127.0.0.1:3290/#/x', 'http://127.0.0.1:3290/'), true);
    assert.equal(isAllowedUrl('http://127.0.0.1:3291/', 'http://127.0.0.1:3290/'), false);
    assert.equal(isAllowedUrl('https://evil.example/', 'http://127.0.0.1:3290/'), false);
    assert.equal(isAllowedUrl('file:///etc/passwd', 'http://127.0.0.1:3290/'), false);
});

test('main-logic: launcher ready line, recent list and new-project names', () => {
    const { readyUrl, recentLabel, projectName } = require(path.join(DESK, 'main-logic.cjs'));
    assert.equal(readyUrl('[2026-12-18T00:00:00.000Z] ready: http://127.0.0.1:3290/ (foreground)'), 'http://127.0.0.1:3290/');
    assert.equal(readyUrl('[x] already running: pid 1 at http://127.0.0.1:3290/'), 'http://127.0.0.1:3290/');
    assert.equal(readyUrl('server: workspace /x'), undefined);
    assert.equal(readyUrl('ready: http://evil.example:80/'), undefined, 'only a loopback URL counts');
    assert.equal(recentLabel('/Users/a/proj', '/Users/a'), 'proj  ~/proj');
    assert.equal(projectName('  my app!  '), 'my-app'); assert.equal(projectName('../..'), ''); assert.equal(projectName(''), '');
});

test('frontend: the desktop shell uses native dialogs and runs menu commands only when the bridge exists', () => {
    const s = fs.readFileSync(path.join(ROOT, 'extension/src/browser/desktop-shell.ts'), 'utf8');
    assert.match(s, /window as[^;]*omoDesktop|\(window as unknown as \{ omoDesktop/);
    assert.match(s, /showOpenDialog/); assert.match(s, /showSaveDialog/);
    assert.match(s, /recentWorkspaces/);
    assert.match(s, /onCommand/);
    const mod = fs.readFileSync(path.join(ROOT, 'extension/src/browser/omo-frontend-module.ts'), 'utf8');
    assert.match(mod, /rebind\(FileDialogService\)/, 'native dialogs replace the in-page picker inside the app');
    assert.match(mod, /desktopBridge\(\)/, 'only when running inside the desktop shell');
});

test('packaging: the .app is an Electron shell named Omo Spatial IDE with the server inside, Electron pinned by sha256', () => {
    const pins = JSON.parse(fs.readFileSync(path.join(ROOT, 'packaging/pins.json'), 'utf8'));
    for (const k of ['darwin-arm64', 'darwin-x64', 'linux-x64']) { assert.match(pins.electron.assets[k].url, /^https:\/\/github\.com\/electron\/electron\/releases\/download\/v/); assert.match(pins.electron.assets[k].sha256, /^[0-9a-f]{64}$/); }
    const pkg = fs.readFileSync(path.join(ROOT, 'scripts/package-release.cjs'), 'utf8');
    assert.match(pkg, /buildElectronApp/);
    assert.ok(pkg.includes("path.join(resources, 'omo')"), 'the server payload sits in Contents/Resources/omo');
    assert.match(pkg, /LICENSE-EPL/); assert.match(pkg, /NOTICE\.md/); assert.match(pkg, /SOURCE\.txt/);
});

test('File > New Project: the empty project Omo just made opens without the trust prompt; anything else added → Theia asks', async () => {
    const { HomeBackend } = require('../lib/node/home-service.js');
    const { newProjectFiles, NEW_PROJECT_MARKER } = require(path.join(DESK, 'main-logic.cjs'));
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'omo-np-')), b = new HomeBackend({ home, env: { PATH: process.env.PATH } });
    const dir = path.join(home, 'Omo', 'my-app'); fs.mkdirSync(dir, { recursive: true });
    for (const [name, text] of Object.entries(newProjectFiles('my-app'))) fs.writeFileSync(path.join(dir, name), text);
    assert.ok(fs.existsSync(path.join(dir, NEW_PROJECT_MARKER)));
    assert.equal(await b.trustFor({ root: dir }), 'trust', 'a project Omo just created holds only what Omo wrote');
    fs.writeFileSync(path.join(dir, 'README.md'), '# my-app\n\nMy notes.\n');
    assert.equal(await b.trustFor({ root: dir }), 'trust', 'the person editing the README keeps it trusted');
    fs.writeFileSync(path.join(dir, 'main.py'), 'print(1)\n');
    assert.equal(await b.trustFor({ root: dir }), 'ask', 'any file Omo did not write (a clone, a copy) brings back Theia\'s prompt');
    fs.rmSync(path.join(dir, 'main.py'));
    fs.rmSync(path.join(dir, NEW_PROJECT_MARKER));
    assert.equal(await b.trustFor({ root: dir }), 'ask', 'no marker: not an Omo-made project');
    const outside = path.join(home, 'elsewhere', 'x'); fs.mkdirSync(outside, { recursive: true });
    for (const [name, text] of Object.entries(newProjectFiles('x'))) fs.writeFileSync(path.join(outside, name), text);
    assert.equal(await b.trustFor({ root: outside }), 'ask', 'only directly inside the Omo folder');
});
