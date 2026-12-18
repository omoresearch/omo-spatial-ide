#!/usr/bin/env node
/*
 * Package a built Omo Spatial IDE for THIS host's platform/arch (native modules are host-built).
 *
 *   node scripts/package-release.cjs <outDir> [--formats tar,app,dmg,appimage] [--no-node] [--no-tmux]
 *
 * Formats (default: tar + app + dmg on macOS, tar + appimage on Linux):
 *   tar       omo-spatial-ide-<v>-<platform>-<arch>.tar.gz      (./omo CLI launcher and ./omo-app desktop launcher)
 *   app       Omo Spatial IDE.app  (macOS bundle; built on any host, so its layout is testable on Linux)
 *   dmg       Omo-Spatial-IDE-<v>-<platform>-<arch>.dmg          (macOS only: hdiutil; drag to Applications)
 *   appimage  Omo-Spatial-IDE-<v>-<arch>.AppImage                (Linux only: pinned appimagetool + runtime)
 * Every artifact gets a <file>.sha256. The last stdout line is a JSON summary.
 *
 * Bundled runtimes (sha256-pinned in packaging/pins.json, opt out with --no-node / --no-tmux):
 *   vendor/node   official Node.js 24 LTS for this platform, so users do not need to install Node.
 *   vendor/tmux   official tmux static build (tmux/tmux-builds); used only when no tmux is installed.
 * Python 3.11+ stays a prerequisite (the launchers explain how to install it).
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
    const out = { outDir: undefined, formats: undefined, node: true, tmux: true, version: undefined };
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
        else if (!a.startsWith('-') && out.outDir === undefined) out.outDir = a;
        else throw new Error(`Unknown option: ${a}`);
    }
    const valid = ['tar', 'app', 'dmg', 'appimage'];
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

/*
 * Licence fix (Kaviru, 17 Dec 2026): every package carries compiled Eclipse Theia, so EPL-2.0 needs the licence text,
 * the NOTICE and a link to the source in every package. writeLegal() writes them into one folder; it runs for the
 * payload root (tarball / AppImage app/), the .app's Contents/Resources, and make-dmg.sh / make-appimage.sh / the
 * workflow's .app.zip step copy them to the top level of each archive. scripts/check-licence-files.cjs fails CI if any
 * package lacks them.
 */
const REPO_ROOT = path.resolve(ROOT, '..');
const SOURCE_URL = 'https://github.com/omoresearch/omo-spatial-ide';
const SOURCE_LINE = `Source: ${SOURCE_URL}`;
const LEGAL_FILES = ['LICENSE-EPL', 'LICENSE-GPL-2.0-ONLY-CLASSPATH-EXCEPTION'];
/** Standard licence texts (SPDX license-list-data; GPL-3.0 from the FSF) for components that ship no licence file of their own. */
const STD_LICENCES = path.join(PACKAGING, 'licences');
const SPDX_TEXT = { 'MIT': 'MIT.txt', 'BSD-3-Clause': 'BSD-3-Clause.txt', 'Apache-2.0': 'Apache-2.0.txt', 'OFL-1.1': 'OFL-1.1.txt', 'Unlicense': 'Unlicense.txt', 'GPL-3.0': 'GPL-3.0.txt' };

function noticeText({ version, platformArch } = {}) {
    const theiaNotice = fs.readFileSync(path.join(REPO_ROOT, 'NOTICE.md'), 'utf8').trim();
    const theiaVersion = (() => { try { return require('@theia/core/package.json').version; } catch { return 'see browser-app/package.json'; } })();
    return `# Omo Spatial IDE: notices

${SOURCE_LINE}
${version ? `Version: ${version}${platformArch ? ` (${platformArch})` : ''}\n` : ''}
Omo Spatial IDE ("Omo IDE") is made by Omo Research. Built on Eclipse Theia.

## Licence

This program contains Eclipse Theia ${theiaVersion} (https://github.com/eclipse-theia/theia) in compiled form.
Eclipse Theia and Omo's additions are made available under the Eclipse Public License 2.0 (the file LICENSE-EPL
next to this notice, also at https://www.eclipse.org/legal/epl-2.0), with the secondary licence
GPL-2.0-only WITH Classpath-exception-2.0 (the file LICENSE-GPL-2.0-ONLY-CLASSPATH-EXCEPTION).

SPDX-License-Identifier: EPL-2.0 OR GPL-2.0-only WITH Classpath-exception-2.0

The complete source code of this program, including Omo's changes, is available at:
${SOURCE_URL}
(the app is in the omo/ folder; release tags are named omo-v<version>).

"Built on Eclipse Theia" is a credit. Omo Spatial IDE is not an Eclipse Foundation product, and Eclipse Theia
is a trademark of the Eclipse Foundation.

## Bundled third-party components

Where each component's licence text is in this package:

- Omo bridge (terminal bridge), MIT, Copyright (c) 2026 Omo Research. Source: https://github.com/omoresearch/omo-space
  (pinned commit in runtime/UPSTREAM.md; licence in runtime/LICENSE). It vendors:
  - pyte 0.8.2, LGPL-3.0 (runtime/bridge/vendor/pyte-0.8.2.dist-info/LICENSE; the GPL-3.0 text it refers to is in
    licenses/GPL-3.0.txt). Source: https://github.com/selectel/pyte
    It is shipped as unmodified Python source files, so it can be replaced or changed in place.
  - wcwidth 0.8.3, MIT (runtime/bridge/vendor/wcwidth-0.8.3.dist-info/licenses/LICENSE). Source: https://github.com/jquast/wcwidth
  - websockets 17.1, BSD-3-Clause (runtime/bridge/vendor/websockets-17.1.dist-info/licenses/LICENSE). Source: https://github.com/python-websockets/websockets
- Node.js runtime, MIT and others (vendor/node/LICENSE, download URL + sha256 in vendor/node/SOURCE.txt). Source: https://github.com/nodejs/node
- tmux, ISC and others (vendor/tmux/LICENSES/, download URL + sha256 in vendor/tmux/SOURCE.txt). Source: https://github.com/tmux/tmux
- ws (WebSocket library for the room server), MIT (server/node_modules/ws/LICENSE). Source: https://github.com/websockets/ws
- npm packages compiled into the app (Eclipse Theia, Monaco, React, three.js, xterm.js and their dependencies):
  name, version, licence and the full licence text of each in THIRD-PARTY-NOTICES.md. When a package ships no
  licence file, THIRD-PARTY-NOTICES.md carries the standard text of its declared licence (from licenses/).
- IDE extensions (plugins/): the VS Code built-in extensions (MIT; from the eclipse-theia/vscode-builtin-extensions
  release on GitHub, which includes ms-vscode.js-debug and ms-vscode.vscode-js-profile-table), and ms-python.python,
  ms-python.debugpy and ms-pyright.pyright (MIT; from Open VSX). Their licence files, and the MIT text for any
  extension folder without one, are listed in THIRD-PARTY-NOTICES.md. Pinned URLs and sha256 in ide-extensions.lock.json.
- Style kits and world packs (kits/): baked rooms made in Blender for Omo; props CC0 from Poly Haven
  (https://polyhaven.com/license) and ambientCG; generated world pieces made locally (Z-Image-Turbo Apache-2.0,
  TRELLIS.2 MIT weights). Per-pack notes in kits/worlds/*/LICENCES.md.

---

${theiaNotice}
`;
}

/** Write LICENSE-EPL, the secondary licence and NOTICE.md (with the Source line) into one package folder. */
function writeLegal(dir, info = {}) {
    fs.mkdirSync(dir, { recursive: true });
    for (const f of LEGAL_FILES) fs.copyFileSync(path.join(REPO_ROOT, f), path.join(dir, f));
    fs.writeFileSync(path.join(dir, 'NOTICE.md'), noticeText(info));
}

/** licenses/: the standard licence texts the notices point to (pyte's LGPL-3.0 needs the GPL-3.0 text next to it). */
function writeStdLicences(stage) {
    const dest = path.join(stage, 'licenses');
    fs.mkdirSync(dest, { recursive: true });
    for (const f of Object.values(SPDX_TEXT)) fs.copyFileSync(path.join(STD_LICENCES, f), path.join(dest, f));
}

/** The standard text for an SPDX expression's licences (EPL/GPL-CPE packages point to LICENSE-EPL instead). */
function stdTextFor(expr) {
    const ids = String(expr || '').replace(/[()]/g, ' ').split(/\s+(?:AND|OR|WITH)\s+|\s+/).filter(Boolean);
    const known = ids.filter(id => SPDX_TEXT[id]);
    if (!known.length) return undefined;
    return known.map(id => `${id}:\n\n${fs.readFileSync(path.join(STD_LICENCES, SPDX_TEXT[id]), 'utf8').trim()}`).join('\n\n');
}
const isEpl = expr => /EPL-2\.0/.test(String(expr || ''));
const authorOf = pj => (typeof pj.author === 'string' ? pj.author : pj.author && pj.author.name) || '';

/**
 * THIRD-PARTY-NOTICES.md: every production npm package (webpack compiles them into browser-app/lib), with its
 * version, licence and full licence text. Read from the installed tree, so it matches what was built.
 */
function writeNpmNotices(stage) {
    const r = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['ls', '--omit=dev', '--all', '--parseable'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 });
    const dirs = [...new Set(String(r.stdout || '').split('\n').map(s => s.trim()).filter(Boolean))];
    if (dirs.length < 50) throw new Error(`THIRD-PARTY-NOTICES: npm ls listed only ${dirs.length} packages (${r.stderr || r.status})`);
    const seen = new Map();
    for (const d of dirs) {
        let pj; try { pj = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')); } catch { continue; }
        if (!pj.name || ['omo-spatial-ide', 'omo-browser', 'omo-world'].includes(pj.name)) continue;
        const key = `${pj.name}@${pj.version}`;
        if (seen.has(key)) continue;
        const licence = typeof pj.license === 'string' ? pj.license : pj.license && pj.license.type ? pj.license.type
            : Array.isArray(pj.licenses) ? pj.licenses.map(l => l.type || l).join(' OR ') : 'UNKNOWN';
        const file = fs.readdirSync(d).find(f => /^(licen[cs]e|copying|notice)(\.|-|$)/i.test(f) && fs.statSync(path.join(d, f)).isFile());
        const repo = typeof pj.repository === 'string' ? pj.repository : pj.repository && pj.repository.url || pj.homepage || '';
        let text = file ? fs.readFileSync(path.join(d, file), 'utf8').trim() : '';
        if (!text && !isEpl(licence)) {
            const std = stdTextFor(licence);
            if (std) text = `(No licence file in the npm package; standard text of its declared licence${authorOf(pj) ? `. Author: ${authorOf(pj)}` : ''}.)\n\n${std}`;
        }
        if (!text && isEpl(licence)) text = 'EPL-2.0 OR GPL-2.0-only WITH Classpath-exception-2.0: see LICENSE-EPL and LICENSE-GPL-2.0-ONLY-CLASSPATH-EXCEPTION at the top of this package.';
        seen.set(key, { name: pj.name, version: pj.version, licence, repo, text });
    }
    // IDE extensions (plugins/): each extension's own licence file, or the standard text of its declared licence.
    const pluginsDir = path.join(stage, 'plugins');
    if (fs.existsSync(pluginsDir)) {
        for (const id of fs.readdirSync(pluginsDir).sort()) {
            const d = path.join(pluginsDir, id);
            let pj; try { pj = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')); } catch { continue; }
            const licence = typeof pj.license === 'string' ? pj.license : 'UNKNOWN';
            const file = fs.readdirSync(d).find(f => /^(licen[cs]e|copying)(\.|-|$)/i.test(f) && fs.statSync(path.join(d, f)).isFile());
            let text = file ? `See plugins/${id}/${file} (shipped in this package).` : '';
            if (!text) { const std = stdTextFor(licence); if (std) text = `(No licence file in the extension; standard text of its declared licence${authorOf(pj) ? `. Author: ${authorOf(pj)}` : ''}${pj.publisher ? `, publisher ${pj.publisher}` : ''}.)\n\n${std}`; }
            seen.set(`plugin:${id}@${pj.version}`, { name: `IDE extension ${id}`, version: pj.version || '', licence, repo: typeof pj.repository === 'string' ? pj.repository : pj.repository && pj.repository.url || '', text });
        }
    }
    const noText = [...seen.values()].filter(p => !p.text).map(p => `${p.name}@${p.version} (${p.licence})`);
    if (noText.length) throw new Error(`THIRD-PARTY-NOTICES: no licence text for ${noText.length} component(s): ${noText.slice(0, 20).join(', ')}. Add the standard text to packaging/licences and SPDX_TEXT.`);
    const rows = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
    const out = [`# Third-party components in Omo Spatial IDE\n\n${SOURCE_LINE}\n\n${rows.length} entries: the production npm packages compiled into this app (browser-app/lib) and the bundled IDE extensions (plugins/). Each entry gives its licence and its licence text (the package's own file, or the standard text of its declared licence when it ships none).\n`];
    out.push(rows.map(p => `- ${p.name} ${p.version}: ${p.licence}`).join('\n'));
    for (const p of rows) {
        out.push(`\n---\n\n## ${p.name} ${p.version}\n\nLicence: ${p.licence}${p.repo ? `\nSource: ${String(p.repo).replace(/^git\+/, '')}` : ''}\n`);
        if (p.text) out.push('```text\n' + p.text.replace(/```/g, "'''") + '\n```');
    }
    fs.writeFileSync(path.join(stage, 'THIRD-PARTY-NOTICES.md'), out.join('\n') + '\n');
    return rows.length;
}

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
    // Licence fix: the package README starts with the credit, the licence and the plain Source line.
    if (fs.existsSync(path.join(stage, 'README.md'))) {
        const readme = fs.readFileSync(path.join(stage, 'README.md'), 'utf8');
        fs.writeFileSync(path.join(stage, 'README.md'), `${SOURCE_LINE}\nBuilt on Eclipse Theia. Licence: EPL-2.0, see LICENSE-EPL and NOTICE.md.\n\n${readme}`);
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
    fs.copyFileSync(path.join(PACKAGING, 'desktop-launch.cjs'), path.join(stage, 'scripts', 'desktop-launch.cjs'));
    fs.copyFileSync(path.join(PACKAGING, 'omo-app.sh'), path.join(stage, 'omo-app'));
    fs.chmodSync(path.join(stage, 'omo-app'), 0o755);
    // Licence fix: LICENSE-EPL, the secondary licence, NOTICE.md (with the Source line) and the npm licence list at the
    // payload root, so the tarball, the AppImage (app/) and the .app (Resources/app) all carry them.
    writeLegal(stage, { version, platformArch });
    writeStdLicences(stage);
    writeNpmNotices(stage);
    fs.mkdirSync(path.join(stage, 'demo-project'), { recursive: true });
    fs.writeFileSync(path.join(stage, 'demo-project', 'README.md'), '# Demo project\n\nOpen your own folder with `./omo --workspace /path/to/project`.\n');
    const mac = platformArch.startsWith('darwin');
    // CLI launcher (the release smoke test and terminal users run this).
    fs.writeFileSync(path.join(stage, 'omo'), `#!/bin/sh
# Omo Spatial IDE ${version} command-line launcher: ./omo [--workspace DIR] [--port N]
# Uses the bundled Node.js (vendor/node) when present, else Node.js 24+ on PATH.
# tmux: an installed tmux wins; else the bundled one (vendor/tmux). Python 3.11+ must be installed.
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
Built on Eclipse Theia. Licence: EPL-2.0 (LICENSE-EPL); notices and bundled third-party licences: NOTICE.md.
${SOURCE_LINE}

${mac ? `Easiest: download the .dmg, open it and drag "${APP_NAME}" to Applications.
Then open it from Applications. It starts a private local server and opens the IDE
in a Chrome app window (or your default browser). Logs: ~/Library/Logs/Omo/omo.log

This tarball is the same app for the terminal:
` : `Easiest: the .AppImage (chmod +x it, then run it). Or use this tarball:
`}
1. Prerequisites: Python 3.11+${mac ? ' (brew install python)' : ' (sudo apt install python3)'}.
   Node.js is bundled (vendor/node). tmux is bundled too (vendor/tmux) and an installed
   tmux is preferred when present. Optional: Google Chrome for the in-world web wall.
2. Unpack:   tar -xzf omo-spatial-ide-${version}-${platformArch}.tar.gz && cd omo-spatial-ide-${version}-${platformArch}
${mac ? '   macOS may quarantine downloaded files:  xattr -dr com.apple.quarantine .\n' : ''}3. Run:      ./omo-app                      (desktop: free port, opens the browser, logs to a file)
   or:       ./omo --workspace /path/to/your/project   (terminal: http://127.0.0.1:3190)
4. Optional: ./omo-room-server hosts shared rooms for people on other computers (server/README.md).

Local single-user IDE: listens only on 127.0.0.1. ${mac ? 'Not code-signed unless the release notes say so. ' : ''}Agents (Hermes, Claude Code,
Codex) are used only if their CLIs are installed and signed in; starting one always asks first.
Licences: LICENSE-EPL (EPL-2.0, Eclipse Theia and Omo), NOTICE.md (every bundled component and where its
licence file is), THIRD-PARTY-NOTICES.md (compiled npm packages). Bundled runtimes: vendor/node/LICENSE, vendor/tmux/LICENSES/.
${SOURCE_LINE}
`);
}

/** t2:pkg: files the packaged app needs at run time. A missing one fails the build, not the user's first launch. */
const PAYLOAD_REQUIRED = [
    'LICENSE-EPL', 'LICENSE-GPL-2.0-ONLY-CLASSPATH-EXCEPTION', 'NOTICE.md', 'THIRD-PARTY-NOTICES.md', 'INSTALL.txt', 'licenses/GPL-3.0.txt',
    'runtime/LICENSE', 'runtime/UPSTREAM.md', 'runtime/bridge/vendor/pyte-0.8.2.dist-info/LICENSE',
    'runtime/bridge/vendor/wcwidth-0.8.3.dist-info/licenses/LICENSE', 'runtime/bridge/vendor/websockets-17.1.dist-info/licenses/LICENSE',
    'omo', 'omo-app', 'omo-room-server', 'scripts/start.cjs', 'scripts/desktop-launch.cjs', 'scripts/runtime-ide-plugins.cjs', 'ide-extensions.lock.json',
    'browser-app/lib/backend/main.js', 'browser-app/lib/frontend/index.html', 'browser-app/src-gen/backend/main.js',
    'runtime/omo_spatial_host.py', 'runtime/prompt_env.py', 'runtime/desk_commands.py', 'runtime/claude_status_hook.py', 'runtime/claude_with_status.sh', 'runtime/claude_session.sh', 'runtime/dsh_web_launch.py',
    'runtime/guarded_hermes_exec.py', 'runtime/owned_agent_exec.py', 'runtime/owned_agent_launch.py', 'runtime/owned_pty_process.py', 'runtime/process_identity.py',
    'runtime/bridge/omobridge.py', 'runtime/bridge/tmux.conf',
    'server/omo-room-server.cjs', 'server/src/server.cjs', 'server/src/hub.cjs', 'server/vendor/world-model.cjs', 'server/vendor/presence-protocol.cjs',
    'server/vendor/player-state.cjs', 'server/node_modules/ws/index.js'
];
/** mac-kits: kit files a release package must carry when OMO_REQUIRE_KITS=1. */
const KITS_REQUIRED = ['kits/skyline-penthouse/room.glb', 'kits/skyline-penthouse/props.json', 'style-kits.lock.json', ...['library', 'lounge', 'studio'].flatMap(m => [`kits/modules/${m}/room.glb`, `kits/modules/${m}/module.json`])]; // space:rooms C — HQ floors need the room modules
const OFFICE_KITS_REQUIRED = ['office-dusk', 'office-lantern', 'office-oak'].flatMap(k => [`kits/${k}/office.glb`, `kits/${k}/office-kit.json`]); // office-next: the bundled Omo Office kits (lazy: served only when that world is picked)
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
        if (officeMissing.length) throw new Error(`Package payload has no bundled office kits (OMO_REQUIRE_KITS=1): ${officeMissing.join(', ')}`);
        if (kitMissing.length) throw new Error(`Package payload has no style kits (OMO_REQUIRE_KITS=1): ${kitMissing.join(', ')}`);
    }
    const tests = path.join(stage, 'runtime', 'tests');
    if (fs.existsSync(tests)) fs.rmSync(tests, { recursive: true, force: true }); // the filter keeps an empty dir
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
        NSHumanReadableCopyright: `Omo Research. Built on Eclipse Theia. Licensed under EPL-2.0 OR GPL-2.0-only WITH Classpath-exception-2.0 (see NOTICE.md). ${SOURCE_LINE}`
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
    writeLegal(path.join(contents, 'Resources'), { version, platformArch: `${process.platform}-${process.arch}` }); // licence fix: Contents/Resources/{LICENSE-EPL,NOTICE.md}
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
    const needIcons = opts.formats.some(f => f === 'app' || f === 'appimage');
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
            result.app = buildApp(out, stage, version, icons);
            if (opts.formats.includes('dmg')) record('dmg', buildDmg(out, result.app, version, platformArch));
        }
        if (opts.formats.includes('appimage')) record('appimage', buildAppImage(out, stage, version, icons));
    } finally {
        fs.rmSync(iconDir, { recursive: true, force: true });
    }
    console.log(JSON.stringify(result));
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { parseArgs, infoPlist, fixMacHelpers, verifyMachO, PAYLOAD_REQUIRED, KITS_REQUIRED, writeLegal, writeStdLicences, stdTextFor, noticeText, writeNpmNotices, SOURCE_LINE, LEGAL_FILES };
