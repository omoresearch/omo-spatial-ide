'use strict';
// look2 (Kaviru, 19 Dec 2026): a fresh Mac with no Homebrew must open a folder and get a working desk terminal.
// macOS ships Python 3.9 (and only with the Command Line Tools); Omo needs 3.11+. The packages now bundle a pinned,
// sha256-checked standalone CPython (python-build-standalone) next to the bundled tmux, and every launcher falls back
// to it when no Python 3.11+ is installed. An installed Python 3.11+ still wins (same rule as tmux).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..', '..');
const pins = JSON.parse(fs.readFileSync(path.join(ROOT, 'packaging', 'pins.json'), 'utf8'));

test('pins.json pins a standalone Python 3.12 for every Mac and Linux target', () => {
    assert.ok(pins.python, 'python pin present');
    assert.match(pins.python.version, /^3\.1[2-9]\./);
    for (const pa of ['darwin-arm64', 'darwin-x64', 'linux-x64', 'linux-arm64']) {
        const a = pins.python.assets[pa];
        assert.ok(a, `asset for ${pa}`);
        assert.match(a.url, /^https:\/\/github\.com\/astral-sh\/python-build-standalone\/releases\/download\/.*install_only_stripped\.tar\.gz$/);
        assert.match(a.sha256, /^[0-9a-f]{64}$/);
    }
});

test('package-release bundles Python by default and has a --no-python opt-out', () => {
    const rel = require(path.join(ROOT, 'scripts', 'package-release.cjs'));
    assert.equal(rel.parseArgs(['out']).python, true);
    assert.equal(rel.parseArgs(['out', '--no-python']).python, false);
    assert.equal(typeof rel.prunePython, 'function', 'prunePython exported');
});

test('prunePython keeps the interpreter, stdlib and pip, and drops tests, Tk, IDLE, headers and extra tools', () => {
    const { prunePython } = require(path.join(ROOT, 'scripts', 'package-release.cjs'));
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omo-py-'));
    const touch = rel => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), 'x'); };
    const keep = ['bin/python3.12', 'lib/libpython3.12.dylib', 'lib/python3.12/LICENSE.txt', 'lib/python3.12/asyncio/__init__.py',
        'lib/python3.12/lib-dynload/_ssl.cpython-312-darwin.so', 'lib/python3.12/encodings/utf_8.py', 'lib/python3.12/json/__init__.py',
        'lib/python3.12/ensurepip/__init__.py', 'lib/python3.12/site-packages/pip/__init__.py', 'bin/pip3'];
    const drop = ['include/python3.12/Python.h', 'share/man/man1/python3.1', 'bin/idle3.12', 'bin/2to3-3.12', 'bin/python3.12-config',
        'lib/python3.12/test/test_os.py', 'lib/python3.12/idlelib/idle.py', 'lib/python3.12/tkinter/__init__.py',
        'lib/python3.12/config-3.12-darwin/Makefile', 'lib/python3.12/lib-dynload/_tkinter.cpython-312-darwin.so', 'lib/libtcl9.0.dylib', 'lib/tk9.0/tk.tcl'];
    [...keep, ...drop].forEach(touch);
    fs.symlinkSync('python3.12', path.join(dir, 'bin', 'python3'));
    prunePython(dir);
    for (const k of keep) assert.ok(fs.existsSync(path.join(dir, k)), `kept ${k}`);
    assert.ok(fs.lstatSync(path.join(dir, 'bin', 'python3')).isSymbolicLink(), 'kept bin/python3 link');
    for (const d of drop) assert.ok(!fs.existsSync(path.join(dir, d)), `dropped ${d}`);
    fs.rmSync(dir, { recursive: true, force: true });
});

// A fake bin dir with python3 printing a chosen version (the launcher only runs `python3 -c ...version...`).
function fakeBin(version) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omo-fakepy-'));
    const py = path.join(dir, 'python3');
    fs.writeFileSync(py, `#!/bin/sh\necho ${version}\n`, { mode: 0o755 });
    const tmux = path.join(dir, 'tmux');
    fs.writeFileSync(tmux, '#!/bin/sh\necho tmux 3.7c\n', { mode: 0o755 });
    return { dir, py, tmux };
}

test('desktop launcher: no Python 3.11+ installed -> pins the bundled Python, and the prerequisite check passes', () => {
    const { bundledRuntimeEnv, checkPrerequisites } = require(path.join(ROOT, 'packaging', 'desktop-launch.cjs'));
    const old = fakeBin('3.9'), bundled = fakeBin('3.12');
    const env = { PATH: old.dir, OMO_APP_BUNDLED_PYTHON: bundled.py, OMO_APP_BUNDLED_TMUX: bundled.tmux };
    const { env: out, notes } = bundledRuntimeEnv(env);
    assert.equal(out.OMO_SPATIAL_PYTHON, bundled.py);
    assert.equal(out.PATH.split(path.delimiter)[0], bundled.dir, 'desk shells get python3 from the bundle, not the macOS installer stub');
    assert.ok(notes.some(n => /bundled Python/.test(n)), notes.join(' | '));
    const check = checkPrerequisites(out);
    assert.deepEqual(check.problems, [], JSON.stringify(check.problems));
    assert.equal(check.command, '', 'no Homebrew command is offered');
});

test('desktop launcher: no python3 at all (fresh Mac, no Command Line Tools) -> bundled Python', () => {
    const { bundledRuntimeEnv } = require(path.join(ROOT, 'packaging', 'desktop-launch.cjs'));
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'omo-empty-')), bundled = fakeBin('3.12');
    const { env: out } = bundledRuntimeEnv({ PATH: empty, OMO_APP_BUNDLED_PYTHON: bundled.py });
    assert.equal(out.OMO_SPATIAL_PYTHON, bundled.py);
});

test('desktop launcher: an installed Python 3.11+ still wins over the bundled one', () => {
    const { bundledRuntimeEnv } = require(path.join(ROOT, 'packaging', 'desktop-launch.cjs'));
    const mine = fakeBin('3.13'), bundled = fakeBin('3.12');
    const { env: out } = bundledRuntimeEnv({ PATH: mine.dir, OMO_APP_BUNDLED_PYTHON: bundled.py });
    assert.equal(out.OMO_SPATIAL_PYTHON, undefined, 'not pinned: runtime discovery finds the installed one');
});

test('desktop launcher: an explicit OMO_SPATIAL_PYTHON is never overridden', () => {
    const { bundledRuntimeEnv } = require(path.join(ROOT, 'packaging', 'desktop-launch.cjs'));
    const bundled = fakeBin('3.12');
    const { env: out } = bundledRuntimeEnv({ PATH: '', OMO_SPATIAL_PYTHON: '/opt/x/python3', OMO_APP_BUNDLED_PYTHON: bundled.py });
    assert.equal(out.OMO_SPATIAL_PYTHON, '/opt/x/python3');
});

test('every launcher passes the bundled Python on (Electron main, omo-app wrapper, ./omo CLI)', () => {
    const main = fs.readFileSync(path.join(ROOT, 'packaging', 'desktop', 'main.cjs'), 'utf8');
    assert.match(main, /OMO_APP_BUNDLED_PYTHON/);
    const wrapper = fs.readFileSync(path.join(ROOT, 'packaging', 'omo-app.sh'), 'utf8');
    assert.match(wrapper, /vendor\/python\/bin\/python3/);
    const rel = fs.readFileSync(path.join(ROOT, 'scripts', 'package-release.cjs'), 'utf8');
    assert.match(rel, /OMO_SPATIAL_PYTHON="\$HERE\/vendor\/python\/bin\/python3"/, './omo CLI falls back to the bundled Python');
    assert.doesNotMatch(rel, /Python 3\.11\+ must be installed/);
});
