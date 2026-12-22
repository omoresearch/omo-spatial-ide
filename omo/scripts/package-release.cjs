#!/usr/bin/env node
/*
 * Package a built Omo Spatial IDE for THIS host's platform/arch (native modules are host-built).
 *
 *   node scripts/package-release.cjs <outDir> [--formats tar,app,dmg,appimage] [--no-node] [--no-tmux] [--no-python]
 *
 * Formats (default: tar + app + dmg on macOS, tar + appimage on Linux):
 *   tar       omo-spatial-ide-<v>-<platform>-<arch>.tar.gz      (./omo CLI launcher and ./omo-app desktop launcher)
 *   app       Omo Spatial IDE.app  (macOS bundle; built on any host, so its layout is testable on Linux)
 *   dmg       Omo-Spatial-IDE-<v>-<platform>-<arch>.dmg          (macOS only: hdiutil; drag to Applications)
 *   appimage  Omo-Spatial-IDE-<v>-<arch>.AppImage                (Linux only: pinned appimagetool + runtime)
 * Every artifact gets a <file>.sha256. The last stdout line is a JSON summary.
 *
 * Bundled runtimes (sha256-pinned in packaging/pins.json, opt out with --no-node / --no-tmux / --no-python):
 *   vendor/node   official Node.js 24 LTS for this platform, so users do not need to install Node.
 *   vendor/tmux   official tmux static build (tmux/tmux-builds); used only when no tmux is installed.
 *   vendor/python standalone CPython 3.12 (python-build-standalone, pruned); used only when no Python 3.11+ is
 *                 installed (look2: a fresh Mac needs no Homebrew).
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const PACKAGING = path.join(ROOT, 'packaging');
const APP_NAME = 'Omo Spatial IDE';
const BUNDLE_ID = 'space.omo.spatial-ide';

function parseArgs(argv) {
    const out = { outDir: undefined, formats: undefined, node: true, tmux: true, python: true, version: undefined };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--formats' && argv[i + 1]) out.formats = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
        else if (a === '--version' && argv[i + 1]) {
            out.version = argv[++i];
            // r5: the release workflow passes the tag version (e.g. 0.14.0-test1) so artifact names, the
            // app bundle version and the in-app Send-feedback stamp all carry the real release version.
            if (!/^[0-9A-Za-z][0-9A-Za-z.+_-]*$/.test(out.version)) throw new Error(`Invalid --version: ${out.version}`);
        }
        else if (a === '--no-node') out.node = false;
        else if (a === '--no-tmux') out.tmux = false;
        else if (a === '--no-python') out.python = false;
        else if (!a.startsWith('-') && out.outDir === undefined) out.outDir = a;
        else throw new Error(`Unknown option: ${a}`);
    }
    const valid = ['tar', 'app', 'dmg', 'appimage', 'desktop', 'legacy-app'];
    out.formats = out.formats || (process.platform === 'darwin' ? ['tar', 'app', 'dmg'] : process.platform === 'linux' ? ['tar', 'appimage'] : ['tar']);
    for (const f of out.formats) if (!valid.includes(f)) throw new Error(`Unknown format ${f} (valid: ${valid.join(', ')})`);
    if (out.formats.includes('dmg') && !out.formats.includes('app')) out.formats.push('app');
    return out;
}

const run = (cmd, args, opts = {}) => {
    const r = spawnSync(cmd, args, { stdio: 'inherit', ...opts });
    if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (${r.error ? r.error.message : `exit ${r.status}`})`);
    return r;
};
const sha256 = file => {
    const hash = crypto.createHash('sha256');
    const fd = fs.openSync(file, 'r'); const buf = Buffer.alloc(1 << 20);
    try { let n; while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) hash.update(buf.subarray(0, n)); } finally { fs.closeSync(fd); }
    return hash.digest('hex');
};
const writeChecksum = file => {
    const sum = sha256(file);
    fs.writeFileSync(`${file}.sha256`, `${sum}  ${path.basename(file)}\n`);
    return sum;
};

/** The platform-neutral payload: built app, plugins, runtime, scripts, launchers, docs. */
function stagePayload(stage, version, platformArch) {
    const must = rel => { const p = path.join(ROOT, rel); if (!fs.existsSync(p)) throw new Error(`Build output missing: ${rel} (run npm run build first)`); return p; };
    fs.rmSync(stage, { recursive: true, force: true });
    fs.mkdirSync(stage, { recursive: true });
    const copy = (rel, opts = {}) => fs.cpSync(must(rel), path.join(stage, rel), { recursive: true, dereference: true, filter: opts.filter });
    const noPyc = src => !/__pycache__|\.pyc$/.test(src);
    // Built application (webpack bundles node deps; native modules are copied into lib/backend/native).
    copy('browser-app/lib');
    copy('browser-app/src-gen', { filter: src => !src.endsWith('.map') });
    copy('browser-app/package.json');
    copy('plugins');
    copy('runtime', { filter: src => noPyc(src) && !src.includes(`${path.sep}tests${path.sep}`) });
    // mac-kits: style-kit assets (baked rooms + CC0 props) when installed by scripts/fetch-style-kits.cjs. Without them the app
    // draws the procedural shells, so a release build sets OMO_REQUIRE_KITS=1 and a missing kit fails the package.
    if (fs.existsSync(path.join(ROOT, 'kits'))) copy('kits');
    if (fs.existsSync(path.join(ROOT, 'style-kits.lock.json'))) copy('style-kits.lock.json');
    for (const rel of ['scripts/start.cjs', 'scripts/runtime-ide-plugins.cjs', 'scripts/doctor.cjs', 'scripts/prepare-ide.cjs', 'ide-extensions.lock.json', 'package.json', 'README.md', 'MAC-SETUP.md', 'SETUP.md']) {
        if (fs.existsSync(path.join(ROOT, rel))) copy(rel);
    }
    // r5: stamp the release version into the staged payload package.json files, so the running app can report
    // its real version (Help > Send feedback). Both layouts the backend may resolve __dirname against are
    // stamped: the payload root and browser-app/ (where the bundled backend's ../../package.json lands).
    // The repo package.json files keep their own version untouched.
    for (const rel of ['package.json', path.join('browser-app', 'package.json')]) {
        try {
            const stagedPkg = path.join(stage, rel);
            const pkg = JSON.parse(fs.readFileSync(stagedPkg, 'utf8'));
            pkg.version = version;
            fs.writeFileSync(stagedPkg, JSON.stringify(pkg, null, 2) + '\n');
        } catch { /* an unstamped payload still packages; the app reports "unknown" */ }
    }
    // t2:pkg: the standalone room server (shared rooms) and its one dependency, ws, so the package can host rooms.
    for (const rel of ['server/omo-room-server.cjs', 'server/package.json', 'server/README.md', 'server/src', 'server/vendor', 'server/client']) copy(rel);
    const wsDir = path.dirname(require.resolve('ws/package.json', { paths: [path.join(ROOT, 'server'), ROOT] }));
    for (const f of ['package.json', 'index.js', 'wrapper.mjs', 'browser.js', 'LICENSE', 'lib']) {
        if (fs.existsSync(path.join(wsDir, f))) fs.cpSync(path.join(wsDir, f), path.join(stage, 'server', 'node_modules', 'ws', f), { recursive: true, dereference: true });
    }
    writeLicenceFiles(stage, version); // r6: EPL-2.0 text, NOTICE.md (Theia + Omo + bundled code) and the source link in every package
    fs.cpSync(path.join(PACKAGING, 'desktop'), path.join(stage, 'desktop'), { recursive: true }); // r6: the Electron shell (main/preload/menu)
    fs.copyFileSync(path.join(PACKAGING, 'desktop-launch.cjs'), path.join(stage, 'scripts', 'desktop-launch.cjs'));
    fs.copyFileSync(path.join(PACKAGING, 'omo-app.sh'), path.join(stage, 'omo-app'));
    fs.chmodSync(path.join(stage, 'omo-app'), 0o755);
    fs.mkdirSync(path.join(stage, 'demo-project'), { recursive: true });
    fs.writeFileSync(path.join(stage, 'demo-project', 'README.md'), '# Demo project\n\nOpen your own folder with `./omo --workspace /path/to/project`.\n');
    const mac = platformArch.startsWith('darwin');
    // CLI launcher (the release smoke test and terminal users run this).
    fs.writeFileSync(path.join(stage, 'omo'), `#!/bin/sh
# Omo Spatial IDE ${version} command-line launcher: ./omo [--workspace DIR] [--port N]
# Uses the bundled Node.js (vendor/node) when present, else Node.js 24+ on PATH.
# tmux and Python 3.11+: an installed one wins; else the bundled one (vendor/tmux, vendor/python).
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
case "$(uname -s)" in Darwin) PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"; export PATH;; esac
NODE="$HERE/vendor/node/bin/node"
if [ ! -x "$NODE" ]; then
    NODE="$(command -v node 2>/dev/null || true)"
    [ -n "$NODE" ] || { echo "Omo needs Node.js 24 or newer (macOS: brew install node@24)." >&2; exit 1; }
fi
if [ -z "\${OMO_SPATIAL_TMUX:-}" ] && ! command -v tmux >/dev/null 2>&1; then
    if [ -x "$HERE/vendor/tmux/tmux" ]; then OMO_SPATIAL_TMUX="$HERE/vendor/tmux/tmux"; export OMO_SPATIAL_TMUX
    else echo "Omo needs tmux (macOS: brew install tmux; Debian/Ubuntu: sudo apt install tmux)." >&2; exit 1; fi
fi
# Never run macOS's /usr/bin/python3 stub (3.9; without the Command Line Tools it pops an installer).
PY="$(command -v python3 2>/dev/null || true)"
case "$(uname -s):$PY" in Darwin:/usr/bin/python3) PY="";; esac
if [ -z "\${OMO_SPATIAL_PYTHON:-}" ] && [ -x "$HERE/vendor/python/bin/python3" ] && ! { [ -n "$PY" ] && "$PY" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)' >/dev/null 2>&1; }; then
    OMO_SPATIAL_PYTHON="$HERE/vendor/python/bin/python3"; PATH="$HERE/vendor/python/bin:$PATH"; export OMO_SPATIAL_PYTHON PATH
fi
exec "$NODE" "$HERE/scripts/start.cjs" "$@"
`, { mode: 0o755 });
    // t2:pkg: room server launcher (same bundled Node.js). ./omo-room-server --help lists the commands.
    fs.writeFileSync(path.join(stage, 'omo-room-server'), `#!/bin/sh
# Omo room server ${version}: shared rooms for people on different computers. See server/README.md.
#   ./omo-room-server create-room --data DIR --id ROOM --owner NAME
#   ./omo-room-server --data DIR --port 8787
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
NODE="$HERE/vendor/node/bin/node"
if [ ! -x "$NODE" ]; then
    NODE="$(command -v node 2>/dev/null || true)"
    [ -n "$NODE" ] || { echo "omo-room-server needs Node.js 24 or newer." >&2; exit 1; }
fi
exec "$NODE" "$HERE/server/omo-room-server.cjs" "$@"
`, { mode: 0o755 });
    fs.writeFileSync(path.join(stage, 'INSTALL.txt'), `${APP_NAME} ${version} (${platformArch})

${mac ? `Easiest: download the .dmg, open it and drag "${APP_NAME}" to Applications.
Then open it from Applications. It is a native app window (menus, Cmd keys, File > Open Folder)
that runs a private local IDE server. Logs: ~/Library/Logs/Omo/omo.log

This tarball is the same app for the terminal:
` : `Easiest: the .AppImage (chmod +x it, then run it). Or use this tarball:
`}
1. Prerequisites: none. Node.js (vendor/node), tmux (vendor/tmux) and Python 3.12 (vendor/python)
   are bundled; an installed tmux or Python 3.11+ is preferred when present.
   Optional: Google Chrome for the in-world web wall.
2. Unpack:   tar -xzf omo-spatial-ide-${version}-${platformArch}.tar.gz && cd omo-spatial-ide-${version}-${platformArch}
${mac ? '   macOS may quarantine downloaded files:  xattr -dr com.apple.quarantine .\n' : ''}3. Run:      ./omo-app                      (desktop: free port, opens the browser, logs to a file)
   or:       ./omo --workspace /path/to/your/project   (terminal: http://127.0.0.1:3190)
4. Optional: ./omo-room-server hosts shared rooms for people on other computers (server/README.md).

Local single-user IDE: listens only on 127.0.0.1. ${mac ? 'Not code-signed unless the release notes say so. ' : ''}Agents (Hermes, Claude Code,
Codex) are used only if their CLIs are installed and signed in; starting one always asks first.
Third-party licenses for bundled runtimes: vendor/node/LICENSE, vendor/tmux/LICENSES/, vendor/python/LICENSE.txt.
`);
}

/** r6: the licence files every package must carry (EPL-2.0 requires them with compiled Theia code). */
const LICENCE_FILES = ['LICENSE-EPL', 'NOTICE.md', 'SOURCE.txt'];
function writeLicenceFiles(dir, version) {
    const repo = path.resolve(ROOT, '..');
    fs.copyFileSync(path.join(repo, 'LICENSE-EPL'), path.join(dir, 'LICENSE-EPL'));
    if (fs.existsSync(path.join(repo, 'LICENSE-GPL-2.0-ONLY-CLASSPATH-EXCEPTION'))) fs.copyFileSync(path.join(repo, 'LICENSE-GPL-2.0-ONLY-CLASSPATH-EXCEPTION'), path.join(dir, 'LICENSE-GPL-2.0-ONLY-CLASSPATH-EXCEPTION'));
    fs.writeFileSync(path.join(dir, 'NOTICE.md'), fs.readFileSync(path.join(PACKAGING, 'NOTICE-omo.md'), 'utf8') + fs.readFileSync(path.join(repo, 'NOTICE.md'), 'utf8'));
    let sha = ''; try { sha = spawnSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim(); } catch { /* not a checkout */ }
    fs.writeFileSync(path.join(dir, 'SOURCE.txt'), `${APP_NAME} ${version}\nSource: https://github.com/omoresearch/omo-spatial-ide${/^[0-9a-f]{40}$/.test(sha) ? `\nCommit: ${sha}\nBrowse: https://github.com/omoresearch/omo-spatial-ide/tree/${sha}` : ''}\nLicence: EPL-2.0 OR GPL-2.0-only WITH Classpath-exception-2.0 (LICENSE-EPL, NOTICE.md)\n`);
}

/** t2:pkg: files the packaged app needs at run time. A missing one fails the build, not the user's first launch. */
const PAYLOAD_REQUIRED = [
    ...LICENCE_FILES, 'desktop/main.cjs', 'desktop/preload.cjs', 'desktop/menu.cjs', 'desktop/main-logic.cjs', 'desktop/channels.cjs', // r6
    'omo', 'omo-app', 'omo-room-server', 'scripts/start.cjs', 'scripts/desktop-launch.cjs', 'scripts/runtime-ide-plugins.cjs', 'ide-extensions.lock.json',
    'browser-app/lib/backend/main.js', 'browser-app/lib/frontend/index.html', 'browser-app/lib/frontend/omo-exr-worker.js' /* r6 */, 'browser-app/src-gen/backend/main.js',
    'runtime/omo_spatial_host.py', 'runtime/omo_helper.py' /* follow-you */, 'runtime/prompt_env.py', 'runtime/desk_commands.py', 'runtime/claude_status_hook.py', 'runtime/claude_with_status.sh', 'runtime/claude_session.sh', 'runtime/dsh_web_launch.py',
    'runtime/guarded_hermes_exec.py', 'runtime/owned_agent_exec.py', 'runtime/owned_agent_launch.py', 'runtime/owned_pty_process.py', 'runtime/process_identity.py', 'runtime/host_takeover.py' /* host-lock */,
    'runtime/bridge/omobridge.py', 'runtime/bridge/tmux.conf',
    'server/omo-room-server.cjs', 'server/src/server.cjs', 'server/src/hub.cjs', 'server/vendor/world-model.cjs', 'server/vendor/presence-protocol.cjs',
    'server/vendor/player-state.cjs', 'server/node_modules/ws/index.js'
];
/** mac-kits: kit files a release package must carry when OMO_REQUIRE_KITS=1. */
const KITS_REQUIRED = ['kits/skyline-penthouse/room.glb', 'kits/skyline-penthouse/props.json', 'style-kits.lock.json', ...['library', 'lounge', 'studio'].flatMap(m => [`kits/modules/${m}/room.glb`, `kits/modules/${m}/module.json`])]; // space:rooms C — HQ floors need the room modules
const OFFICE_KITS_REQUIRED = ['office-dusk', 'office-lantern', 'office-oak'].flatMap(k => [`kits/${k}/office.glb`, `kits/${k}/office-kit.json`]); // office-next: the bundled Omo Office kits (lazy: served only when that world is picked)
const HALL_KIT_REQUIRED = ['office.glb', 'desk_proto.glb', 'hall-kit.json', 'probe.exr', 'instances.json', 'looks/A/look.json', 'looks/A/office.glb', 'looks/B/look.json', 'looks/B/office.glb'].map(f => `kits/office-hall/${f}`); // look1: the bright hall kit (Kaviru's chosen look); look3: + world looks A/B (Settings > World look)
function verifyPayload(stage) {
    const missing = PAYLOAD_REQUIRED.filter(rel => !fs.existsSync(path.join(stage, rel)));
    if (missing.length) throw new Error(`Package payload incomplete: ${missing.join(', ')}`);
    if (process.env.OMO_REQUIRE_WORLDS === '1') { // World Director: the release carries the proof worlds (world-packs.lock.json)
        const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'world-packs.lock.json'), 'utf8'));
        const missing = Object.keys(lock.packs).flatMap(id => ['room.glb', 'pack.json'].map(f => `kits/worlds/${id}/${f}`)).filter(rel => !fs.existsSync(path.join(stage, rel)));
        if (missing.length) throw new Error(`Package payload has no world packs (OMO_REQUIRE_WORLDS=1): ${missing.join(', ')}`);
    }
    if (process.env.OMO_REQUIRE_KITS === '1') {
        const kitMissing = KITS_REQUIRED.filter(rel => !fs.existsSync(path.join(stage, rel)));
        const officeMissing = OFFICE_KITS_REQUIRED.filter(rel => !fs.existsSync(path.join(stage, rel)));
        const hallMissing = HALL_KIT_REQUIRED.filter(rel => !fs.existsSync(path.join(stage, rel)));
        if (hallMissing.length) throw new Error(`Package payload has no bright hall kit (OMO_REQUIRE_KITS=1): ${hallMissing.join(', ')}`);
        if (officeMissing.length) throw new Error(`Package payload has no bundled office kits (OMO_REQUIRE_KITS=1): ${officeMissing.join(', ')}`);
        if (kitMissing.length) throw new Error(`Package payload has no style kits (OMO_REQUIRE_KITS=1): ${kitMissing.join(', ')}`);
    }
    const tests = path.join(stage, 'runtime', 'tests');
    if (fs.existsSync(tests)) fs.rmSync(tests, { recursive: true, force: true }); // the filter keeps an empty dir
}

/**
 * look2: cut the standalone CPython down (~64 MB -> ~45 MB): no test suite, IDLE, Tk/Tcl, headers, man pages or
 * build config. The stdlib, lib-dynload, pip and ensurepip stay, so `python3 -m venv` / pip work in desk shells.
 */
function prunePython(dir) {
    const rm = rel => fs.rmSync(path.join(dir, rel), { recursive: true, force: true });
    ['include', 'share'].forEach(rm);
    const bin = path.join(dir, 'bin');
    if (fs.existsSync(bin)) for (const f of fs.readdirSync(bin)) if (!/^(python3?(\.\d+)?|pip3?(\.\d+)?)$/.test(f)) rm(path.join('bin', f));
    const lib = path.join(dir, 'lib');
    if (!fs.existsSync(lib)) return;
    for (const f of fs.readdirSync(lib)) if (/^(lib)?(tcl|tk|itcl|thread)/i.test(f)) rm(path.join('lib', f));
    for (const f of fs.readdirSync(lib).filter(f => /^python3\.\d+$/.test(f))) {
        const std = path.join('lib', f);
        for (const sub of ['test', 'idlelib', 'tkinter', 'turtledemo', 'lib2to3']) rm(path.join(std, sub));
        for (const f2 of fs.readdirSync(path.join(dir, std))) if (/^config-/.test(f2)) rm(path.join(std, f2));
        const dyn = path.join(dir, std, 'lib-dynload');
        if (fs.existsSync(dyn)) for (const so of fs.readdirSync(dyn)) if (/^_tkinter/.test(so)) rm(path.join(std, 'lib-dynload', so));
    }
}

/** Copy the pinned runtimes into <stage>/vendor. */
async function addRuntimes(stage, platformArch, opts) {
    const { fetchPinned } = require(path.join(PACKAGING, 'fetch-pinned.cjs'));
    const pins = JSON.parse(fs.readFileSync(path.join(PACKAGING, 'pins.json'), 'utf8'));
    const bundled = {};
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omo-vendor-'));
    try {
        if (opts.node) {
            const asset = pins.node.assets[platformArch];
            if (!asset) throw new Error(`No pinned Node.js for ${platformArch} (use --no-node)`);
            const archive = await fetchPinned(asset);
            run('tar', ['-xzf', archive, '-C', tmp, `${asset.dir}/bin/node`, `${asset.dir}/LICENSE`]);
            const dest = path.join(stage, 'vendor', 'node');
            fs.mkdirSync(path.join(dest, 'bin'), { recursive: true });
            fs.copyFileSync(path.join(tmp, asset.dir, 'bin', 'node'), path.join(dest, 'bin', 'node'));
            fs.chmodSync(path.join(dest, 'bin', 'node'), 0o755);
            fs.copyFileSync(path.join(tmp, asset.dir, 'LICENSE'), path.join(dest, 'LICENSE'));
            fs.writeFileSync(path.join(dest, 'SOURCE.txt'), `Node.js ${pins.node.version} ${platformArch}\n${asset.url}\nsha256 ${asset.sha256}\n`);
            bundled.node = pins.node.version;
        }
        if (opts.tmux) {
            const asset = pins.tmux.assets[platformArch];
            if (asset) {
                const archive = await fetchPinned(asset);
                const licenses = await fetchPinned(pins.tmux.licenses);
                const dest = path.join(stage, 'vendor', 'tmux');
                fs.mkdirSync(path.join(dest, 'LICENSES'), { recursive: true });
                run('tar', ['-xzf', archive, '-C', dest, 'tmux']);
                run('tar', ['-xzf', licenses, '-C', path.join(dest, 'LICENSES')]);
                fs.chmodSync(path.join(dest, 'tmux'), 0o755);
                fs.writeFileSync(path.join(dest, 'SOURCE.txt'), `tmux ${pins.tmux.version} ${platformArch} (official tmux/tmux-builds release)\n${asset.url}\nsha256 ${asset.sha256}\n`);
                bundled.tmux = pins.tmux.version;
            } else {
                console.error(`No pinned tmux build for ${platformArch}; tmux stays a prerequisite.`);
            }
        }
        if (opts.python) {
            const asset = pins.python && pins.python.assets[platformArch];
            if (asset) {
                const archive = await fetchPinned(asset);
                const dest = path.join(stage, 'vendor');
                fs.mkdirSync(dest, { recursive: true });
                run('tar', ['-xzf', archive, '-C', dest, 'python']);
                prunePython(path.join(dest, 'python'));
                const lic = path.join(dest, 'python', 'lib', `python${pins.python.version.split('.').slice(0, 2).join('.')}`, 'LICENSE.txt');
                if (!fs.existsSync(lic)) throw new Error(`Bundled Python has no LICENSE.txt (${lic})`);
                fs.copyFileSync(lic, path.join(dest, 'python', 'LICENSE.txt'));
                fs.writeFileSync(path.join(dest, 'python', 'SOURCE.txt'), `CPython ${pins.python.version} ${platformArch} (python-build-standalone, pruned: no tests, IDLE, Tk, headers)\n${asset.url}\nsha256 ${asset.sha256}\n`);
                bundled.python = pins.python.version;
            } else {
                console.error(`No pinned Python build for ${platformArch}; Python 3.11+ stays a prerequisite.`);
            }
        }
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
    return bundled;
}

/**
 * r2: a macOS package must hold no Mach-O without the host's arch. Theia's filesystem (trash 7.2.0) ships an
 * x86_64-only lib/backend/macos-trash; on Apple silicon that made macOS say "Omo Spatial IDE contains a component
 * that will not work with a future macOS release". Swap in the pinned universal helper, then check every Mach-O.
 */
async function fixMacHelpers(stage, opts = {}) {
    const { fetchPinned } = require(path.join(PACKAGING, 'fetch-pinned.cjs'));
    const pin = opts.pin || JSON.parse(fs.readFileSync(path.join(PACKAGING, 'pins.json'), 'utf8'))['macos-trash'];
    const target = path.join(stage, 'browser-app', 'lib', 'backend', 'macos-trash');
    if (!fs.existsSync(target)) return undefined;
    const archive = await (opts.fetch || fetchPinned)(pin);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omo-trash-'));
    try {
        run('tar', ['-xzf', archive, '-C', tmp, pin.member]);
        const src = path.join(tmp, pin.member);
        const got = crypto.createHash('sha256').update(fs.readFileSync(src)).digest('hex');
        if (got !== pin.binarySha256) throw new Error(`macos-trash sha256 mismatch: expected ${pin.binarySha256}, got ${got}`);
        fs.copyFileSync(src, target);
        fs.chmodSync(target, 0o755);
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
    return target;
}

/** The arch a macOS package must carry in every Mach-O (process.arch names -> Mach-O names). */
const MACHO_ARCH = { arm64: 'arm64', x64: 'x86_64' };
function verifyMachO(stage, platformArch) {
    const [platform, arch] = platformArch.split('-');
    if (platform !== 'darwin') return undefined;
    const want = MACHO_ARCH[arch];
    if (!want) throw new Error(`No Mach-O arch for ${platformArch}`);
    return require(path.join(PACKAGING, 'macho-arch.cjs')).assertArch(stage, want);
}

function infoPlist(version) {
    const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const entries = {
        CFBundleDevelopmentRegion: 'en',
        CFBundleDisplayName: APP_NAME,
        CFBundleExecutable: APP_NAME,
        CFBundleIconFile: 'omo',
        CFBundleIdentifier: BUNDLE_ID,
        CFBundleInfoDictionaryVersion: '6.0',
        CFBundleName: APP_NAME,
        CFBundlePackageType: 'APPL',
        CFBundleShortVersionString: version,
        CFBundleSignature: '????',
        CFBundleVersion: version,
        LSApplicationCategoryType: 'public.app-category.developer-tools',
        LSMinimumSystemVersion: '11.0',
        NSHighResolutionCapable: true,
        NSHumanReadableCopyright: 'Omo Research. Licensed under EPL-2.0 OR GPL-2.0-only WITH Classpath-exception-2.0.'
    };
    const body = Object.entries(entries).map(([k, v]) => `\t<key>${k}</key>\n\t${typeof v === 'boolean' ? (v ? '<true/>' : '<false/>') : `<string>${esc(v)}</string>`}`).join('\n');
    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
${body}
</dict>
</plist>
`;
}

function buildIcons(workDir) {
    run('sh', [path.join(PACKAGING, 'icon', 'build-icon.sh'), workDir], { stdio: ['ignore', 'ignore', 'inherit'] });
    return { icns: path.join(workDir, 'omo.icns'), png256: path.join(workDir, 'omo-256.png') };
}

/** Omo Spatial IDE.app: Contents/{Info.plist, PkgInfo, MacOS/<exe>, Resources/{omo.icns, app/<payload>}}. */
function buildApp(out, stage, version, icons) {
    const app = path.join(out, `${APP_NAME}.app`);
    fs.rmSync(app, { recursive: true, force: true });
    const contents = path.join(app, 'Contents');
    fs.mkdirSync(path.join(contents, 'MacOS'), { recursive: true });
    fs.mkdirSync(path.join(contents, 'Resources'), { recursive: true });
    fs.writeFileSync(path.join(contents, 'Info.plist'), infoPlist(version));
    fs.writeFileSync(path.join(contents, 'PkgInfo'), 'APPL????');
    fs.copyFileSync(icons.icns, path.join(contents, 'Resources', 'omo.icns'));
    fs.cpSync(stage, path.join(contents, 'Resources', 'app'), { recursive: true, verbatimSymlinks: true });
    const exe = path.join(contents, 'MacOS', APP_NAME);
    fs.writeFileSync(exe, `#!/bin/sh
# ${APP_NAME} ${version}: LaunchServices runs this. The launcher (Resources/app/omo-app) starts the
# local server on a free port with the bundled Node.js and opens it; logs go to ~/Library/Logs/Omo.
CONTENTS="$(cd "$(dirname "$0")/.." && pwd -P)"
exec "$CONTENTS/Resources/app/omo-app" "$@"
`, { mode: 0o755 });
    if (process.platform === 'darwin' && spawnSync('plutil', ['-lint', path.join(contents, 'Info.plist')], { stdio: 'inherit' }).status !== 0) throw new Error('Info.plist failed plutil -lint');
    return app;
}

/**
 * r6 (IDE reset round 2): the desktop app is a real native app. An Electron window (pinned, sha256-checked release
 * zip, unpacked by @electron/packager) holds the native menu bar, Cmd keys, native dialogs and the dock icon; the IDE
 * server payload sits unchanged in Contents/Resources/omo and runs on the bundled Node.js. The shell's own code
 * (packaging/desktop) is the Electron app folder. Linux gets the same shell as `omo-desktop` (testable on CI).
 */
async function buildElectronApp(out, stage, version, platformArch, icons) {
    const { packager } = require('@electron/packager');
    const { fetchPinned } = require(path.join(PACKAGING, 'fetch-pinned.cjs'));
    const pins = JSON.parse(fs.readFileSync(path.join(PACKAGING, 'pins.json'), 'utf8'));
    const asset = pins.electron.assets[platformArch];
    if (!asset) throw new Error(`No pinned Electron for ${platformArch}`);
    const zip = await fetchPinned(asset);
    const zipDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omo-electron-zip-'));
    const src = fs.mkdtempSync(path.join(os.tmpdir(), 'omo-electron-src-'));
    const [platform, arch] = platformArch.split('-');
    try {
        fs.copyFileSync(zip, path.join(zipDir, `electron-v${pins.electron.version}-${platform}-${arch}.zip`));
        fs.cpSync(path.join(PACKAGING, 'desktop'), src, { recursive: true });
        fs.writeFileSync(path.join(src, 'package.json'), JSON.stringify({ name: 'omo-spatial-ide-desktop', productName: APP_NAME, version, main: 'main.cjs', private: true,
            description: 'Omo Spatial IDE desktop window', license: 'EPL-2.0 OR GPL-2.0-only WITH Classpath-exception-2.0' }, null, 2));
        const [appPath] = await packager({
            dir: src, out: fs.mkdtempSync(path.join(out, '.electron-')), name: APP_NAME, executableName: platform === 'darwin' ? APP_NAME : 'omo-desktop',
            platform, arch, electronVersion: pins.electron.version, electronZipDir: zipDir, asar: true, prune: false, overwrite: true, quiet: true,
            appBundleId: BUNDLE_ID, appCategoryType: 'public.app-category.developer-tools', appVersion: version, buildVersion: version,
            appCopyright: 'Omo Research. Built on Eclipse Theia. EPL-2.0 OR GPL-2.0-only WITH Classpath-exception-2.0.', darwinDarkModeSupport: true,
            icon: platform === 'darwin' && icons?.icns ? icons.icns : undefined,
            extendInfo: { CFBundleDocumentTypes: [{ CFBundleTypeName: 'Folder', CFBundleTypeRole: 'Editor', LSItemContentTypes: ['public.folder'] }], LSMinimumSystemVersion: '11.0',
                NSMicrophoneUsageDescription: 'Omo uses the microphone only when you turn on voice in a shared room.' }
        });
        const final = platform === 'darwin' ? path.join(out, `${APP_NAME}.app`) : path.join(out, `omo-desktop-${version}-${platformArch}`);
        fs.rmSync(final, { recursive: true, force: true });
        const built = platform === 'darwin' ? path.join(appPath, `${APP_NAME}.app`) : appPath;
        fs.renameSync(built, final);
        fs.rmSync(path.dirname(appPath), { recursive: true, force: true });
        const resources = platform === 'darwin' ? path.join(final, 'Contents', 'Resources') : path.join(final, 'resources');
        fs.cpSync(stage, path.join(resources, 'omo'), { recursive: true, verbatimSymlinks: true });
        for (const f of LICENCE_FILES) fs.copyFileSync(path.join(stage, f), path.join(resources, f)); // also beside the app's own resources
        if (platform === 'darwin') { const m = verifyMachO(final, platformArch); console.error(`Mach-O check (desktop app): ${m.length} file(s), all carry ${MACHO_ARCH[arch]}`); }
        if (platform === 'darwin' && process.platform === 'darwin' && spawnSync('plutil', ['-lint', path.join(final, 'Contents', 'Info.plist')], { stdio: 'inherit' }).status !== 0) throw new Error('Info.plist failed plutil -lint');
        return final;
    } finally {
        fs.rmSync(zipDir, { recursive: true, force: true }); fs.rmSync(src, { recursive: true, force: true });
    }
}

function buildDmg(out, app, version, platformArch) {
    if (process.platform !== 'darwin') { console.error('dmg: skipped (needs macOS hdiutil)'); return undefined; }
    const dmg = path.join(out, `Omo-Spatial-IDE-${version}-${platformArch}.dmg`);
    run('sh', [path.join(PACKAGING, 'macos', 'make-dmg.sh'), app, dmg]);
    return dmg;
}

function buildAppImage(out, stage, version, icons) {
    if (process.platform !== 'linux') { console.error('appimage: skipped (needs Linux)'); return undefined; }
    const arch = { x64: 'x86_64', arm64: 'aarch64' }[process.arch];
    if (arch !== 'x86_64') { console.error(`appimage: skipped (no pinned appimagetool for ${process.arch})`); return undefined; }
    const appimage = path.join(out, `Omo-Spatial-IDE-${version}-${arch}.AppImage`);
    run('sh', [path.join(PACKAGING, 'linux', 'make-appimage.sh'), stage, icons.png256, appimage, version], { env: { ...process.env, NODE: process.execPath } });
    return appimage;
}

async function main() {
    const opts = parseArgs(process.argv.slice(2));
    const out = path.resolve(opts.outDir || path.join(ROOT, 'dist'));
    const version = opts.version || require(path.join(ROOT, 'package.json')).version;
    const platformArch = `${process.platform}-${process.arch}`;
    const name = `omo-spatial-ide-${version}-${platformArch}`;
    const stage = path.join(out, name);
    fs.mkdirSync(out, { recursive: true });
    stagePayload(stage, version, platformArch);
    verifyPayload(stage);
    const bundled = await addRuntimes(stage, platformArch, opts);
    if (platformArch.startsWith('darwin')) await fixMacHelpers(stage);
    const macho = verifyMachO(stage, platformArch);
    if (macho) console.error(`Mach-O check: ${macho.length} file(s), all carry ${MACHO_ARCH[process.arch]}`);
    const result = { version, platform: platformArch, stage, bundled, artifacts: {} };
    const record = (kind, file) => { if (file) result.artifacts[kind] = { file, sha256: writeChecksum(file), bytes: fs.statSync(file).size }; };
    let icons;
    const needIcons = opts.formats.some(f => f === 'app' || f === 'appimage' || f === 'desktop');
    const iconDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omo-icons-'));
    try {
        if (needIcons) icons = buildIcons(iconDir);
        if (opts.formats.includes('tar')) {
            const tarball = path.join(out, `${name}.tar.gz`);
            run('tar', ['-czf', tarball, '-C', out, name]);
            record('tar', tarball);
            // Back-compat with the v0.1.0 workflow/smoke: the old JSON fields.
            result.tarball = tarball; result.sha256 = result.artifacts.tar.sha256; result.bytes = result.artifacts.tar.bytes;
        }
        if (opts.formats.includes('app')) {
            // r6: the .app is the Electron desktop app (native window and menus). 'legacy-app' keeps the old script .app.
            result.app = opts.formats.includes('legacy-app') ? buildApp(out, stage, version, icons) : await buildElectronApp(out, stage, version, platformArch, icons);
            if (opts.formats.includes('dmg')) record('dmg', buildDmg(out, result.app, version, platformArch));
        }
        if (opts.formats.includes('desktop') && !platformArch.startsWith('darwin')) {
            result.desktop = await buildElectronApp(out, stage, version, platformArch, icons);
            const tarball = path.join(out, `${path.basename(result.desktop)}.tar.gz`);
            run('tar', ['-czf', tarball, '-C', out, path.basename(result.desktop)]);
            record('desktop', tarball);
        }
        if (opts.formats.includes('appimage')) record('appimage', buildAppImage(out, stage, version, icons));
    } finally {
        fs.rmSync(iconDir, { recursive: true, force: true });
    }
    console.log(JSON.stringify(result));
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { parseArgs, prunePython, infoPlist, fixMacHelpers, verifyMachO, PAYLOAD_REQUIRED, KITS_REQUIRED, HALL_KIT_REQUIRED, LICENCE_FILES, writeLicenceFiles };
