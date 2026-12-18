// r6 M3: VS Code feel at the desk — keys, default colours, no World tab among the files while seated.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const ROOT = path.resolve(__dirname, '../..');

test('VS Code keys: Ctrl/Cmd+B toggles the side bar, Ctrl/Cmd+Shift+E SHOWS the Explorer (never hides it), Ctrl+Shift+G shows Source Control', () => {
    const { VSCODE_KEYS, SHOW_VIEW_COMMANDS } = require('../lib/browser/vscode-feel.js');
    const by = k => VSCODE_KEYS.find(x => x.keybinding === k);
    assert.equal(by('ctrlcmd+b')?.command, 'core.toggle.left.panel');
    assert.equal(by('ctrlcmd+shift+e')?.command, SHOW_VIEW_COMMANDS.explorer.id);
    assert.equal(SHOW_VIEW_COMMANDS.explorer.target, 'workbench.files.action.focusFilesExplorer', 'focus, as VS Code does, not Theia\'s toggle');
    assert.equal(by('ctrlcmd+shift+e').replaces, 'ctrlcmd+shift+e', 'Theia\'s toggle binding is removed first');
    assert.equal(by('ctrl+shift+g')?.command, SHOW_VIEW_COMMANDS.scm.id);
    assert.equal(by('ctrlcmd+k ctrlcmd+o')?.command, 'workspace:openFolder');
    assert.equal(by('ctrl+r')?.command, 'workspace:openRecent');
});

test('the contribution is bound for commands and keybindings', () => {
    const mod = fs.readFileSync(path.join(ROOT, 'extension/src/browser/omo-frontend-module.ts'), 'utf8');
    assert.match(mod, /bind\(OmoVscodeFeelContribution\)/);
    assert.match(mod, /for \(const id of \[CommandContribution, KeybindingContribution\]\) bind\(id\)\.toService\(OmoVscodeFeelContribution\)/);
});

test('colours: VS Code\'s default theme (Default Dark Modern), not Theia Dark', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'browser-app/package.json'), 'utf8'));
    assert.equal(pkg.theia.frontend.config.preferences['workbench.colorTheme'], 'Default Dark Modern');
    const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'ide-extensions.lock.json'), 'utf8'));
    assert.ok(lock.assets.some(a => a.id === 'vscode-builtin-extensions'), 'the theme comes with the pinned built-in extension pack');
    const marker = path.join(ROOT, 'plugins/.omo-ide-bundle.json');
    if (fs.existsSync(marker)) assert.ok(JSON.parse(fs.readFileSync(marker, 'utf8')).files['vscode.theme-defaults/themes/dark_modern.json'], 'Dark Modern is in the prepared bundle');
});

test('seated: the World tab is hidden among the files; Stand up stays in the status bar and Alt+Shift+D', () => {
    const css = fs.readFileSync(path.join(ROOT, 'extension/src/browser/seated.css'), 'utf8');
    assert.match(css, /body\.omo-seated #shell-tab-omo-world \{ display: none !important; \}/);
    const seat = fs.readFileSync(path.join(ROOT, 'extension/src/browser/seat-service.ts'), 'utf8');
    assert.match(seat, /Stand up/);
});

test('seated: the World never sits in front of your code (it opens without blocking, so it can land as the current tab)', () => {
    const seat = fs.readFileSync(path.join(ROOT, 'extension/src/browser/seat-service.ts'), 'utf8');
    assert.match(seat, /onDidChangeCurrentWidget\(\(\{ newValue \}\) => \{/);
    assert.match(seat, /other\.find\(w => w\.id === this\.lastMainId\) \?\? other\[0\]/, 'back to the last file in front, else the first file tab (the code), never the README by accident');
    assert.match(seat, /const WORLD_VIEW_ID = 'omo-world'/);
    const widget = fs.readFileSync(path.join(ROOT, 'extension/src/browser/omo-world-widget.tsx'), 'utf8');
    assert.match(widget, /static readonly ID = 'omo-world'/, 'the id the seat service guards');
    assert.match(seat, /if \(on\) \{ this\.keepCodeInFront\(\); void this\.deskReady\.then\(\(\) => \{ this\.keepCodeInFront\(\); this\.focusCode\(\); \}\); \}/); // look2: and the keys go back to that code
});
