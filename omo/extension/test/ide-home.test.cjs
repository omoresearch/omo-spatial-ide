// ide-home: "feel like home" — first launch opens your project and seats you at a familiar IDE layout.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { execFileSync } = require('node:child_process');
const logic = require('../lib/browser/home-logic.js');
const proto = require('../lib/common/home-protocol.js');
const { HomeBackend, homeConnection } = require('../lib/node/home-service.js');
const src = f => fs.readFileSync(path.join(__dirname, '../src/browser', f), 'utf8');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'omo-home-'));
const LAUNCHER = '# Omo workspace\n\nThis folder is the default project for Omo Spatial IDE.\n';

test('decideHome: the launcher folder shows the home screen; a real project seats you; the opt-out keeps the old flow', () => {
    const base = { enabled: true, isHome: true, hasRoom: false, skipReopen: false };
    assert.equal(logic.decideHome(base), 'home');
    assert.equal(logic.decideHome({ ...base, lastProject: '/p/a', currentProject: '/x' }), 'reopen', 'the last project opens again, like an IDE');
    assert.equal(logic.decideHome({ ...base, lastProject: '/p/a', skipReopen: true }), 'home', '"Open project…" in this window shows home, not a bounce back');
    assert.equal(logic.decideHome({ ...base, hasRoom: true }), 'legacy', 'a world already built in the default folder is kept');
    assert.equal(logic.decideHome({ ...base, isHome: false }), 'seat');
    assert.equal(logic.decideHome({ ...base, isHome: false, hasRoom: true }), 'seat');
    assert.equal(logic.decideHome({ ...base, enabled: false, isHome: false }), 'legacy');
    assert.equal(logic.homeEnabled({ getItem: () => 'off' }), false);
    assert.equal(logic.homeEnabled({ getItem: () => null }), true);
});

test('pickCodeFile: the main code file to land in (not a test), README stays as a second tab', () => {
    const { pickCodeFile } = logic;
    assert.equal(pickCodeFile(['README.md', 'test_notes.py', 'notes.py', '.gitignore']), 'notes.py', 'tests are never the landing file');
    assert.equal(pickCodeFile(['README.md', 'util.py', 'main.py']), 'main.py');
    assert.equal(pickCodeFile(['index.ts', 'index.test.ts']), 'index.ts');
    assert.equal(pickCodeFile(['README.md', 'setup.cfg']), undefined);
    assert.equal(pickCodeFile(['notes_test.go', 'notes.go']), 'notes.go');
    const ctl = fs.readFileSync(path.join(__dirname, '../src/browser/home-controller.ts'), 'utf8');
    assert.match(ctl, /const code = pickCodeFile\(names\)/);
    assert.match(ctl, /code \? await this\.deps\.editors\.open\(root\.resolve\(code\), \{ mode: 'activate' \}\)/, 'you land in the code, ready to edit');
    assert.match(ctl, /if \(landed\) keepKeysIn\(landed\)/, 'a closing trust dialog gives the keys back to the code');
    assert.match(ctl, /if \(!a \|\| a === document\.body\) focus\(\)/, 'only a focus drop to <body> is taken back, never a click elsewhere');
});

test('pickStartFile: README first, else a main file', () => {
    // first-5-minutes f-n1/f-n2: a click on the terminal left the keys in the editor; seated, a click gives the panel the keys.
    const seat = fs.readFileSync(path.join(__dirname, '../src/browser/seat-service.ts'), 'utf8');
    assert.match(seat, /e\.target\.closest\('#theia-bottom-content-panel, #theia-main-content-panel'\)/);
    assert.match(seat, /if \(widget && !widget\.node\.contains\(document\.activeElement\)\) void this\.shell\.activateWidget\(widget\.id\)/, 'only when the keys are not already there');
    assert.match(seat, /if \(!this\._seated \|\| /, 'seated only');
    assert.equal(logic.pickStartFile(['notes.py', 'README.md', '.gitignore']), 'README.md');
    assert.equal(logic.pickStartFile(['setup.cfg', 'main.go']), 'main.go');
    assert.equal(logic.pickStartFile(['a.txt', 'tool.py']), 'tool.py');
    assert.equal(logic.pickStartFile(['.gitignore']), undefined);
});

test('seatPose: you sit at the first desk, facing its screens', () => {
    const world = { shell: { width: 12, depth: 10, open: false, theme: 'station' }, entities: [
        { id: 'plant', kind: 'plant', transform: { x: 4, z: 4, rotation: 0 } },
        { id: 'desk', kind: 'station', transform: { x: -2, z: 0, rotation: 0 } }] };
    const p = logic.seatPose(world);
    assert.ok(p && Math.abs(p.x + 2) < 1e-9 && p.z > 1 && p.z < 2.5, JSON.stringify(p));
    assert.equal(p.yaw, 0);
    assert.equal(logic.seatPose({ ...world, entities: [] }), undefined);
    assert.equal(logic.shortPath('/home/u/code/x', '/home/u'), '~/code/x');
    assert.equal(logic.shortPath('/srv/x', '/home/u'), '/srv/x');
});

test('clone address: https and git@ only; no file:, ext::, options, spaces', () => {
    for (const ok of ['https://github.com/expressjs/morgan', 'https://github.com/a/b.git', 'git@github.com:a/b.git', 'https://gitlab.example.com:8443/g/sub/repo'])
        assert.equal(proto.validCloneUrl(ok), true, ok);
    for (const bad of ['file:///etc', 'ext::sh -c id', '--upload-pack=x', 'http://github.com/a/b', '/home/u/repo', 'https://github.com/a b', 'https://github.com/$(id)', ''])
        assert.equal(proto.validCloneUrl(bad), false, bad);
    assert.equal(proto.cloneName('https://github.com/expressjs/morgan.git'), 'morgan');
    assert.equal(proto.cloneName('git@github.com:a/..git'), 'project');
    assert.equal(proto.cloneName('https://h/x/.hidden'), 'hidden');
});

test('HomeBackend: the launcher folder is "home"; real folders are not; projects on this computer are found', () => {
    const home = tmp(), omo = path.join(home, 'Omo'); fs.mkdirSync(omo);
    const b = new HomeBackend({ home, env: { PATH: process.env.PATH } });
    assert.equal(b.isLauncherFolder(undefined), true);
    assert.equal(b.isLauncherFolder(omo), true, 'empty default folder');
    fs.writeFileSync(path.join(omo, 'README.md'), LAUNCHER);
    assert.equal(b.isLauncherFolder(omo), true, 'only the launcher README');
    fs.writeFileSync(path.join(omo, 'notes.txt'), 'mine');
    assert.equal(b.isLauncherFolder(omo), false, 'a file of the person\'s own: their project');
    fs.rmSync(path.join(omo, 'notes.txt'));
    const other = path.join(home, 'x'); fs.mkdirSync(other); fs.writeFileSync(path.join(other, 'README.md'), '# My app\n');
    assert.equal(b.isLauncherFolder(other), false, 'a README of their own is not the launcher README');
    for (const name of ['alpha', 'beta']) { const d = path.join(home, 'code', name); fs.mkdirSync(d, { recursive: true }); execFileSync('git', ['init', '-q', '-b', 'main', d]); }
    fs.mkdirSync(path.join(home, 'code', 'not-git'));
    const found = b.findProjects();
    assert.deepEqual(found.map(p => p.name).sort(), ['alpha', 'beta']);
    assert.equal(found[0].branch, 'main');
    assert.ok(found.every(p => path.isAbsolute(p.path)));
});

test('HomeBackend: the sample project is a real git project with a file to edit; Omo-owned folders skip the trust prompt, others do not', async () => {
    const home = tmp(), b = new HomeBackend({ home, env: { PATH: process.env.PATH } });
    const { path: dir } = await b.createSample();
    assert.equal(path.basename(dir), 'hello-omo');
    assert.ok(fs.existsSync(path.join(dir, 'hello.py')) && fs.existsSync(path.join(dir, 'README.md')));
    assert.equal(execFileSync('git', ['-C', dir, 'log', '--oneline']).toString().trim().split('\n').length, 1);
    assert.equal((await b.createSample()).path, dir, 'a second click reopens the same sample');
    assert.equal(await b.trustFor({ root: dir }), 'trust', 'the sample Omo wrote opens without the prompt');
    fs.appendFileSync(path.join(dir, 'hello.py'), '# my edit\n');
    assert.equal(await b.trustFor({ root: dir }), 'trust', 'edits to its own files keep it trusted');
    fs.writeFileSync(path.join(dir, 'run.sh'), 'x');
    assert.equal(await b.trustFor({ root: dir }), 'ask', 'a file Omo did not write: Theia asks');
    fs.rmSync(path.join(dir, 'run.sh'));
    const omo = path.join(home, 'Omo');
    fs.writeFileSync(path.join(omo, 'README.md'), LAUNCHER);
    assert.equal(await b.trustFor({ root: omo }), 'restricted', 'the default folder opens restricted, no prompt, nothing trusted');
    assert.equal(b.isLauncherFolder(omo), true, 'project folders inside the default folder do not make it a project');
    fs.writeFileSync(path.join(omo, 'evil.sh'), 'x');
    assert.equal(await b.trustFor({ root: omo }), 'ask', 'the default folder with code of someone else in it: Theia asks');
    fs.rmSync(path.join(omo, 'evil.sh'));
    const theirs = path.join(home, 'code', 'hello-omo'); fs.mkdirSync(theirs, { recursive: true }); fs.writeFileSync(path.join(theirs, 'hello.py'), 'x');
    assert.equal(await b.trustFor({ root: theirs }), 'ask', 'a folder that only looks like the sample, elsewhere: Theia asks');
    assert.equal(await b.trustFor({ root: 'relative/path' }), 'ask');
    const link = path.join(omo, 'hello-omo-2'); fs.symlinkSync(theirs, link);
    assert.equal(await b.trustFor({ root: link }), 'ask', 'a symlink into a foreign folder is judged by its real path');
});

test('HomeBackend: clone refuses bad addresses before running git, and never prompts', async () => {
    const home = tmp(), calls = [];
    const b = new HomeBackend({ home, env: { PATH: process.env.PATH }, git: '/bin/false' });
    for (const bad of ['file:///etc', '--upload-pack=touch /tmp/x', 'ext::sh']) await assert.rejects(b.clone({ url: bad }), /https:\/\/ or git@/);
    await assert.rejects(b.clone({ url: 'https://github.com/none/none' }), /Clone failed|not found|login/);
    assert.equal(fs.readdirSync(path.join(home, 'Omo')).length, 0, 'a failed clone leaves no folder');
    const s = fs.readFileSync(path.join(__dirname, '../src/node/home-service.ts'), 'utf8');
    assert.match(s, /GIT_TERMINAL_PROMPT: '0'/); assert.match(s, /protocol\.allow=never/); assert.match(s, /core\.hooksPath=\/dev\/null/); assert.match(s, /'--', url, dir/);
    void calls;
});

test('HomeBackend: Claude Code is found from the pinned bin, PATH or ~/.local/bin, else an install hint', async () => {
    const home = tmp(), bin = path.join(home, 'bin'); fs.mkdirSync(bin);
    const none = new HomeBackend({ home, env: { PATH: bin } });
    assert.equal((await none.claude()).path, undefined);
    assert.match((await none.claude()).hint, /npm install -g @anthropic-ai\/claude-code/);
    fs.writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\n', { mode: 0o755 });
    assert.equal((await new HomeBackend({ home, env: { PATH: bin } }).claude()).path, path.join(bin, 'claude'));
    const pinned = path.join(home, 'pinned-claude'); fs.writeFileSync(pinned, '#!/bin/sh\n', { mode: 0o755 });
    assert.equal((await new HomeBackend({ home, env: { PATH: bin, OMO_SPATIAL_CLAUDE_BIN: pinned } }).claude()).path, pinned);
});

test('HomeBackend: Claude in the IDE starts in manual mode (asks before edits) unless the person set their own default (Kaviru: "manual")', async () => {
    const home = tmp(), bin = path.join(home, 'bin'); fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\n', { mode: 0o755 });
    const manual = ['--permission-mode', 'manual'];
    assert.deepEqual((await new HomeBackend({ home, env: { PATH: bin } }).claude()).args, manual, 'no settings: manual');
    const cfg = path.join(home, '.claude'); fs.mkdirSync(cfg);
    fs.writeFileSync(path.join(cfg, 'settings.json'), '{ not json');
    assert.deepEqual((await new HomeBackend({ home, env: { PATH: bin } }).claude()).args, manual, 'unreadable settings: manual');
    fs.writeFileSync(path.join(cfg, 'settings.json'), JSON.stringify({ permissions: { allow: ['Bash(ls)'] } }));
    assert.deepEqual((await new HomeBackend({ home, env: { PATH: bin } }).claude()).args, manual, 'settings without a default mode: manual');
    fs.writeFileSync(path.join(cfg, 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'acceptEdits' } }));
    assert.deepEqual((await new HomeBackend({ home, env: { PATH: bin } }).claude()).args, [], 'their own ~/.claude default wins');
    const other = path.join(home, 'other-cfg'); fs.mkdirSync(other);
    assert.deepEqual((await new HomeBackend({ home, env: { PATH: bin, CLAUDE_CONFIG_DIR: other } }).claude()).args, manual, 'CLAUDE_CONFIG_DIR is the settings that count');
    fs.writeFileSync(path.join(other, 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'plan' } }));
    assert.deepEqual((await new HomeBackend({ home, env: { PATH: bin, CLAUDE_CONFIG_DIR: other } }).claude()).args, []);
    assert.equal((await new HomeBackend({ home: tmp(), env: { PATH: path.join(home, 'none') } }).claude()).args, undefined, 'not installed: nothing to start');
    // The panel puts the mode before the question: `claude --permission-mode manual "<question>"`.
    assert.match(src('claude-panel.tsx'), /return \[\.\.\.\(mode \?\? \[\]\), '--session-id', session\.id, \.\.\.\(question \? \[question\] : \[\]\)\];/); // r4: claudeArgs
});

test('RPC: only the seven home methods reach the peer (r5 added ensureClaudeTrust, look2 createProject)', () => {
    const c = homeConnection(new HomeBackend({ home: tmp(), env: {} }));
    assert.deepEqual(Object.keys(c).sort(), ['claude', 'clone', 'createProject', 'createSample', 'describe', 'ensureClaudeTrust', 'trustFor']);
    assert.equal(Object.getPrototypeOf(c), null); assert.ok(Object.isFrozen(c));
});

test('seated layout: the world draws behind the workbench and never takes input; the workbench is one glass material', () => {
    const css = src('seated.css');
    assert.match(css, /:focus-within[^{]*\{ box-shadow: inset 0 2px 0/, 'the focused part shows where the keys go (personas a-n1..3)');
    assert.match(css, /body\.omo-seated \.omo-world-widget \{[^}]*position: fixed !important[^}]*z-index: -1 !important[^}]*pointer-events: none !important/);
    assert.match(css, /--omo-glass:/); assert.match(css, /--omo-glass-dense:/);
    for (const sel of ['#theia-top-panel', '#theia-statusBar', '#theia-left-content-panel', '#theia-right-content-panel', '#theia-bottom-content-panel'])
        assert.ok(css.includes(`body.omo-seated ${sel}`), sel);
    const seat = src('seat-service.ts');
    assert.match(seat, /if \(this\.immersive\.mode\.enabled\) this\.immersive\.mode\.setEnabled\(false\)/, 'sitting leaves the full-window world');
    assert.match(seat, /workbench\.files\.action\.focusFilesExplorer/); assert.match(seat, /terminal:new/); assert.match(seat, /omo\.claude\.reveal/);
    const contrib = src('home-contribution.ts');
    assert.match(contrib, /if \(this\.seat\.seated && t\?\.closest\?\.\('\.omo-world-widget'\)/, 'while seated the world never takes focus');
    assert.match(contrib, /event\.code !== 'KeyD'/, 'Alt+Shift+D sits / stands');
});

test('Claude panel: nothing starts until the person asks; the question goes in as the first prompt', () => {
    const s = src('claude-panel.tsx');
    assert.match(s, /the launcher\. Starts nothing\. \*\/\n    async reveal\(activate = false\)/);
    const reveal = s.slice(s.indexOf('async reveal('), s.indexOf('async start('));
    assert.doesNotMatch(reveal, /newTerminal/, 'revealing the panel never starts Claude');
    assert.match(s, /shellPath: claude\.path, shellArgs: claudeArgs\(claude\.args, question, session\)/); // r4
    assert.match(s, /if \(question\) this\.session\.sendText\(question\); \/\/ typed, not sent/);
    // first-5-minutes persona a-n3: a suggestion chip started Claude in one click. A chip only fills the box; Enter / Ask starts.
    const chip = s.slice(s.indexOf('data-testid="claude-chip"'), s.indexOf('</button>', s.indexOf('data-testid="claude-chip"')));
    assert.doesNotMatch(chip, /onAsk/, 'a chip never starts Claude');
    assert.match(chip, /this\.setText\(q\)/);
    // first-5-minutes personas d-n2, d-n3: Ask with an empty box started an empty Claude and the question was lost.
    const send = s.slice(s.indexOf('const send = '), s.indexOf('\n', s.indexOf('const send = ')));
    assert.match(send, /if \(!q\) \{ this\.box\.current\?\.focus\(\); this\.setEmpty\(true\); return; \}/, 'an empty Ask never starts Claude; it points at the box');
    // persona d-n1: Claude's answer was squeezed into a ~220 px column. A started session widens the right panel.
    const start = s.slice(s.indexOf('async start('));
    assert.match(start, /this\.shell\.resize\(claudePanelWidth\(window\.innerWidth\), 'right'\)/);
});

test('claudePanelWidth: wide enough for Claude Code, never more than half the window', () => {
    const { claudePanelWidth } = require('../lib/browser/home-logic.js');
    assert.equal(claudePanelWidth(1440), 560);
    assert.equal(claudePanelWidth(1920), 640, 'capped');
    assert.equal(claudePanelWidth(1000), 480, 'at least 480 when the window allows');
    assert.equal(claudePanelWidth(800), 400, 'never more than half a small window');
});

test('the old first-run screens never show over the home screen or a seated project', () => {
    const w = src('omo-world-widget.tsx');
    assert.match(w, /private firstMinuteShown\(\): boolean \{ return this\.configuring && !this\.room && !this\.homeOwnsFirstRun\(\)/);
    assert.match(w, /!this\.firstMinuteShown\(\) && !this\.homeOwnsFirstRun\(\) \/\* ide-home \*\/ && <OnboardingFlow/);
    assert.match(w, /home\.homeShown && <HomeScreen/);
    assert.match(src('home-screen.tsx'), /shell\?\.setAttribute\('inert', ''\)/, 'the workbench behind the home screen is inert');
    assert.match(w, /void this\.homeController\(\)\.start\(\); \/\/ ide-home/);
});

test('trust: only folders Omo made skip the prompt (sample trusted, default folder restricted); everything else goes through Theia unchanged', () => {
    const s = src('home-trust.ts');
    assert.match(s, /if \(kind === 'trust'\) \{ await this\.seedClaudeTrust\(root\); return true; \}/);
    assert.match(s, /if \(kind === 'restricted'\) return false;/);
    assert.match(s, /return super\.calculateWorkspaceTrust\(\);/, 'no seeding on the inherited/disabled path (r5 review B2)');
    assert.match(s, /override async showTrustPromptDialog\(\)[^\n]*\n[^\n]*super\.showTrustPromptDialog\(\)/);
    assert.match(s, /if \(trusted === true\) \{ const root = this\.onlyRoot\(\); if \(root\) await this\.seedClaudeTrust\(root\); \}/, 'r5: an explicit prompt yes is carried to Claude Code');
    assert.match(src('omo-frontend-module.ts'), /rebind\(WorkspaceTrustService\)\.to\(OmoWorkspaceTrustService\)/);
});

test('File menu and palette have "Open Folder…" (newcomers searched for exactly that)', () => {
    const s = src('home-contribution.ts');
    assert.match(s, /OPEN_FOLDER_COMMAND = \{ id: 'omo\.openFolder', label: 'File: Open Folder…' \}/);
    assert.match(s, /registerMenuAction\(CommonMenus\.FILE_OPEN, \{ commandId: OPEN_FOLDER_COMMAND\.id/);
    assert.match(s, /ASK_CLAUDE_COMMAND\.id, keybinding: 'ctrlcmd\+alt\+i'/);
});
