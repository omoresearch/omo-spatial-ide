'use strict';
// look2 (Kaviru, 19 Dec 2026) — the first 60 seconds for a new developer: "open folder / new project obvious, one short
// in-world hint, no dead ends". Failing-first tests for what the look1 bug hunt's newcomer (persona C) hit:
//   - no "New project" anywhere on the first screen (only Open folder / Clone / Sample);
//   - the home hint "Press Space to stand up" is wrong: you land with the keys in the editor, so Space types a space,
//     and from the file tree Space opened Shape half-way while the IDE stayed in front;
//   - two different "how to get back" hints (home: Esc; world tour: Ctrl+Shift+L);
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { execFileSync } = require('node:child_process');
const proto = require('../lib/common/home-protocol.js');
const { HomeBackend, homeConnection, NEW_PROJECT_MARKER } = require('../lib/node/home-service.js');
const src = f => fs.readFileSync(path.join(__dirname, '../src/browser', f), 'utf8');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'omo-l2home-'));

test('newProjectName: a safe folder name from what the person typed', () => {
    assert.equal(typeof proto.newProjectName, 'function');
    assert.equal(proto.newProjectName('My App'), 'my-app');
    assert.equal(proto.newProjectName('  notes  '), 'notes');
    assert.equal(proto.newProjectName('../../etc'), 'etc');
    assert.equal(proto.newProjectName('.hidden'), 'hidden');
    assert.equal(proto.newProjectName(''), '');
    assert.equal(proto.newProjectName('é!@#'), '');
    assert.ok(proto.newProjectName('x'.repeat(200)).length <= 60);
});

test('HomeBackend.createProject: an empty git project in ~/Omo/<name>, trusted like File > New Project, never overwriting', async () => {
    const home = tmp(), b = new HomeBackend({ home, env: { PATH: process.env.PATH } });
    assert.equal(typeof b.createProject, 'function');
    const { path: dir } = await b.createProject({ name: 'My App' });
    assert.equal(path.basename(dir), 'my-app');
    assert.equal(path.dirname(dir), fs.realpathSync(path.join(home, 'Omo')));
    assert.match(fs.readFileSync(path.join(dir, 'README.md'), 'utf8'), /^# My App\n/);
    assert.ok(fs.existsSync(path.join(dir, NEW_PROJECT_MARKER)));
    assert.ok(fs.existsSync(path.join(dir, '.git')), 'a git project, so the diff and review work from the first edit');
    assert.equal(await b.trustFor({ root: dir }), 'trust', 'a project Omo just made opens without the trust prompt');
    fs.writeFileSync(path.join(dir, 'main.py'), 'print(1)\n');
    const again = await b.createProject({ name: 'My App' });
    assert.equal(path.basename(again.path), 'my-app-2', 'an existing folder is never reused or overwritten');
    assert.ok(fs.existsSync(path.join(dir, 'main.py')));
    await assert.rejects(() => b.createProject({ name: '!!!' }), /name/i);
});

test('RPC: createProject reaches the peer (seven home methods)', () => {
    const c = homeConnection(new HomeBackend({ home: tmp(), env: {} }));
    assert.deepEqual(Object.keys(c).sort(), ['claude', 'clone', 'createProject', 'createSample', 'describe', 'ensureClaudeTrust', 'trustFor']);
});

test('home screen: "New project" sits beside Open folder, with a name box (no dead end)', () => {
    const s = src('home-screen.tsx');
    assert.match(s, /data-testid="home-new-project"/);
    assert.match(s, /data-testid="home-new-name"/);
    assert.ok(s.indexOf('home-new-project') < s.indexOf('home-clone"'), 'New project comes right after Open folder');
    assert.match(src('home-controller.ts'), /createProject\(/);
});

test('home hint matches the real keys: stand up with the status bar or Alt+Shift+D, never "press Space"', () => {
    const s = src('home-screen.tsx');
    assert.doesNotMatch(s, /Press <kbd>Space<\/kbd> to stand up/);
    assert.match(s, /Stand up/);
    assert.match(s, /⌥⇧D|Alt\+Shift\+D/);
});

test('one way back everywhere: the home tip and the world tour both say Ctrl+Shift+L (Esc stays with the program)', () => {
    const home = src('home-screen.tsx');
    assert.doesNotMatch(home, /<kbd>Esc<\/kbd> to come back/);
    assert.match(home, /⌃⇧L|Ctrl\+Shift\+L/);
    assert.match(src('coach-mark.tsx'), /Ctrl\+Shift\+L goes back/);
});

test('seated, Space never opens Shape: the keys belong to the code', () => {
    const s = src('shape-mode.tsx');
    assert.match(s, /omo-seated/, 'the Space handler checks the seated state');
});

// persona C: "Open folder from a window that already has a folder opens a NEW window silently; the current window looks
// like 'Open' did nothing". Omo is one window, one world: every open replaces the folder in this window.
test('Open folder replaces the project in this window (workspace.preserveWindow), never a silent new window', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '../../browser-app/package.json'), 'utf8'));
    assert.equal(pkg.theia.frontend.config.preferences['workspace.preserveWindow'], true);
});

// persona C: "Opening a real folder lands in the 3D World (standing), not seated at the editor like the sample did" —
// the device remembered an earlier stand-up. A project opened for the first time starts at its code.
test('a project opened for the first time (no room yet) seats you at its code even after an earlier stand-up', () => {
    const c = src('home-controller.ts');
    assert.match(c, /const fresh = !this\.host\.hasRoom\(\)/);
    assert.match(c, /this\.roomReady\(fresh\)/);
    assert.match(c, /if \(fresh \|\| this\.deps\.seat\.preferSeated\)/);
});

// persona E (breaks): "File > Open Project (Omo home)… opens the home overlay with no way back to the project you are in:
// Esc, Alt+Shift+D do not close it".
test('home opened from a project has a way back: "Back to <project>" and Esc', () => {
    const h = src('home-screen.tsx'), c = src('home-controller.ts');
    assert.match(h, /data-testid="home-back"/);
    assert.match(h, /e\.key === 'Escape' && props\.backTo && props\.onBack/);
    assert.match(c, /readonly back = \(\): void =>/);
    assert.match(c, /backTo: this\.returnTo\?\.name, onBack: this\.back/);
});

// persona C (breaks): "Newcomer stuck in Shape mode without knowing it: WASD does nothing, Esc ('Leave Shape (Esc)') didn't
// leave while an object was selected". First Esc clears the selection and says so; the next Esc leaves Shape.
test('in Shape, Esc clears a selection (and says "Esc again leaves Shape"), then the next Esc leaves Shape', () => {
    const b = src('build-mode.ts');
    const esc = b.slice(b.indexOf('private escape(): void'), b.indexOf('/** A plain click on the room'));
    assert.match(esc, /Esc again leaves Shape/);
    assert.match(esc, /if \(shapeStore\.open\) \{ shapeStore\.requestToggle\(\); return; \}/);
});
