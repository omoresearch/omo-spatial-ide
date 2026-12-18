#!/usr/bin/env node
/*
 * Licence check for Omo Spatial IDE release packages (Kaviru, 17 Dec 2026).
 *
 *   node scripts/check-licence-files.cjs <package> [<package> ...]
 *
 * Every package carries compiled Eclipse Theia, so EPL-2.0 needs the licence text, the NOTICE and a link to the source
 * in each one. omo-v0.14.0 shipped none of them. This fails (exit 1) unless each package has:
 *   - LICENSE-EPL           byte-identical to the repo's LICENSE-EPL (the EPL-2.0 text Theia ships),
 *   - NOTICE.md             with Theia's NOTICE and the plain line "Source: https://github.com/omoresearch/omo-spatial-ide",
 *   - in the app payload also INSTALL.txt with that Source line and THIRD-PARTY-NOTICES.md,
 * in these places:
 *   .tar.gz      <root>/ (payload)
 *   .app.zip     ONE top folder "Omo Spatial IDE <v>/" (not *.app) holding the files AND <top>/Omo Spatial IDE.app/Contents/
 *                Resources/ AND .../Resources/app/ (payload). Several top-level entries fail: Archive Utility would wrap
 *                them in a folder named like the zip (ends in .app), which Finder shows as a broken app.
 *   .dmg         top level of the volume AND the .app as above   (macOS: hdiutil; elsewhere: 7z/7zz if installed)
 *   .AppImage    squashfs root AND app/ (payload)                (needs unsquashfs)
 * Unknown package types are an error, never a silent pass. The last stdout line is a JSON summary.
 */
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SOURCE_LINE = 'Source: https://github.com/omoresearch/omo-spatial-ide';
const REPO_EPL = path.resolve(__dirname, '..', '..', 'LICENSE-EPL');
const APP = 'Omo Spatial IDE.app';
/** Licence files of bundled third-party code that NOTICE.md points to (each must exist in the payload). */
const PAYLOAD_LICENCES = ['runtime/LICENSE', 'runtime/UPSTREAM.md', 'runtime/bridge/vendor/pyte-0.8.2.dist-info/LICENSE',
    'runtime/bridge/vendor/wcwidth-0.8.3.dist-info/licenses/LICENSE', 'runtime/bridge/vendor/websockets-17.1.dist-info/licenses/LICENSE'];

function eplText() {
    if (fs.existsSync(REPO_EPL)) return fs.readFileSync(REPO_EPL);
    return undefined; // outside the repo: fall back to the header check only
}
const EPL = eplText();

function run(cmd, args, opts = {}) {
    const r = spawnSync(cmd, args, { maxBuffer: 1 << 30, ...opts });
    return r;
}
function has(cmd) { return run('sh', ['-c', `command -v ${cmd}`]).status === 0; }

/** Each package type -> a reader { list(): string[], read(member): Buffer|undefined, close() } plus required layout. */
function tarReader(file) {
    const r = run('tar', ['-tzf', file]);
    if (r.status !== 0) throw new Error(`tar -tzf failed: ${r.stderr}`);
    const names = String(r.stdout).split('\n').filter(Boolean).map(s => s.replace(/\/$/, ''));
    return {
        names,
        read: m => { const x = run('tar', ['-xzOf', file, m]); return x.status === 0 ? x.stdout : undefined; },
        close() {}
    };
}
function zipReader(file) {
    const r = run('unzip', ['-Z1', file]);
    if (r.status !== 0) throw new Error(`unzip -Z1 failed: ${r.stderr}`);
    const names = String(r.stdout).split('\n').filter(Boolean).map(s => s.replace(/\/$/, ''));
    // unzip treats [ ] * ? as wildcards; escape them so names with spaces/brackets match literally.
    return {
        names,
        read: m => { const x = run('unzip', ['-p', file, m.replace(/([[\]*?])/g, '[$1]')]); return x.status === 0 && x.stdout.length ? x.stdout : undefined; },
        close() {}
    };
}
function dirReader(root, cleanup) {
    const names = [];
    const walk = (rel, depth) => {
        if (depth > 6) return;
        let ents; try { ents = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return; }
        for (const e of ents) {
            const r = rel ? `${rel}/${e.name}` : e.name;
            names.push(r);
            if (e.isDirectory() && !e.isSymbolicLink()) walk(r, depth + 1);
        }
    };
    walk('', 0);
    return {
        names,
        // A mounted dmg / extracted tree: required files are looked up directly, so depth never hides one.
        exists: m => fs.existsSync(path.join(root, m)),
        read: m => { try { return fs.readFileSync(path.join(root, m)); } catch { return undefined; } },
        close: cleanup || (() => {})
    };
}
/** AppImage = ELF runtime + squashfs; the squashfs starts where the ELF section headers end. */
function appImageOffset(file) {
    const fd = fs.openSync(file, 'r'); const h = Buffer.alloc(64);
    try { fs.readSync(fd, h, 0, 64, 0); } finally { fs.closeSync(fd); }
    if (h.readUInt32BE(0) !== 0x7f454c46) throw new Error('not an ELF file');
    if (h[4] === 2) return Number(h.readBigUInt64LE(0x28)) + h.readUInt16LE(0x3a) * h.readUInt16LE(0x3c);
    return h.readUInt32LE(0x20) + h.readUInt16LE(0x2e) * h.readUInt16LE(0x30);
}
function appImageReader(file) {
    if (!has('unsquashfs')) throw new Error('AppImage check needs unsquashfs (squashfs-tools)');
    const off = String(appImageOffset(file));
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omo-licchk-'));
    const legal = ['LICENSE-EPL', 'LICENSE-GPL-2.0-ONLY-CLASSPATH-EXCEPTION', 'NOTICE.md'];
    const want = [...legal, ...[...legal, 'INSTALL.txt', 'README.md', 'THIRD-PARTY-NOTICES.md', 'licenses/GPL-3.0.txt', ...PAYLOAD_LICENCES].map(f => `app/${f}`)];
    const l = run('unsquashfs', ['-o', off, '-l', '-d', '', file]);
    if (l.status !== 0) throw new Error(`unsquashfs -l failed: ${l.stderr}`);
    const names = String(l.stdout).split('\n').map(s => s.trim()).filter(s => s.startsWith('/')).map(s => s.slice(1)).filter(Boolean);
    run('unsquashfs', ['-o', off, '-q', '-n', '-f', '-d', path.join(tmp, 'x'), file, ...want.filter(w => names.includes(w))]);
    const d = dirReader(path.join(tmp, 'x'), () => fs.rmSync(tmp, { recursive: true, force: true }));
    return { names, read: d.read, close: d.close }; // existence from the full squashfs listing, not the partial extract
}
/**
 * 7-Zip 21.x (Ubuntu 22.04's `7zip`) exits 2 on the dmg's drag-to-install `Applications -> /Applications` link:
 * "Dangerous link path was ignored". That link is meant to be there; accept exit 2 only when it is the sole error.
 */
function onlyApplicationsLink(status, out) {
    if (status !== 2) return false;
    const errs = String(out).split('\n').filter(l => /^ERROR:/.test(l.trim()));
    return errs.length > 0 && errs.every(l => /^ERROR: Dangerous link path was ignored : [^:]*\/Applications : \/Applications\s*$/.test(l.trim()));
}
function dmgReader(file) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omo-licchk-'));
    if (process.platform === 'darwin' && has('hdiutil')) {
        const mnt = path.join(tmp, 'mnt'); fs.mkdirSync(mnt);
        let a;
        for (let i = 0; i < 4; i++) { // hosted runners hit hdiutil exit 16 ("Resource busy") now and then
            a = run('hdiutil', ['attach', file, '-readonly', '-nobrowse', '-noautoopen', '-mountpoint', mnt]);
            if (a.status === 0) break;
            spawnSync('sleep', [String(3 * (i + 1))]);
        }
        if (a.status !== 0) throw new Error(`hdiutil attach failed 4 times: ${a.stderr}`);
        return dirReader(mnt, () => { run('hdiutil', ['detach', mnt, '-quiet', '-force']); fs.rmSync(tmp, { recursive: true, force: true }); });
    }
    const z = ['7zz', '7z'].find(has);
    if (!z) throw new Error('dmg check needs macOS hdiutil, or 7z/7zz');
    const x = run(z, ['x', '-y', `-o${path.join(tmp, 'x')}`, file, '-xr!*.glb', '-xr!*.exr', '-xr!*.png', '-xr!node_modules', '-xr!plugins', '-xr!kits']);
    if (x.status !== 0 && !onlyApplicationsLink(x.status, `${x.stdout}\n${x.stderr}`)) {
        throw new Error(`${z} x failed (${x.status}): ${String(x.stderr).slice(0, 400)}`);
    }
    // 7z puts the HFS+ volume in a folder named after the volume.
    const top = fs.readdirSync(path.join(tmp, 'x')).find(n => fs.existsSync(path.join(tmp, 'x', n, APP))) || '';
    return dirReader(path.join(tmp, 'x', top), () => fs.rmSync(tmp, { recursive: true, force: true }));
}

function layout(file, names) {
    const base = path.basename(file);
    if (/\.tar\.gz$|\.tgz$/.test(base)) {
        const root = names.length ? names[0].split('/')[0] : '';
        return { kind: 'tar', reader: tarReader, legal: [root], payload: [root] };
    }
    if (/\.app\.zip$/.test(base)) {
        const tops = [...new Set(names.map(n => n.split('/')[0]).filter(t => t && t !== '__MACOSX'))];
        const top = tops.length === 1 ? tops[0] : undefined;
        if (!top || /\.app$/.test(top)) return { kind: 'app.zip', error: `the zip must hold ONE top folder that does not end in .app (found: ${tops.slice(0, 5).join(', ') || 'none'})` };
        return { kind: 'app.zip', legal: [top, `${top}/${APP}/Contents/Resources`], payload: [`${top}/${APP}/Contents/Resources/app`] };
    }
    if (/\.dmg$/.test(base)) return { kind: 'dmg', legal: ['', `${APP}/Contents/Resources`], payload: [`${APP}/Contents/Resources/app`] };
    if (/\.AppImage$/.test(base)) return { kind: 'AppImage', legal: [''], payload: ['app'] };
    return undefined;
}

function checkPackage(file) {
    const base = path.basename(file);
    let reader;
    const kind = /\.tar\.gz$|\.tgz$/.test(base) ? 'tar' : /\.app\.zip$/.test(base) ? 'app.zip' : /\.dmg$/.test(base) ? 'dmg' : /\.AppImage$/.test(base) ? 'AppImage' : undefined;
    if (!kind) return { file: base, ok: false, problems: [`unknown package type: ${base}`] };
    if (!fs.existsSync(file)) return { file: base, ok: false, problems: ['file not found'] };
    try {
        reader = kind === 'tar' ? tarReader(file) : kind === 'app.zip' ? zipReader(file) : kind === 'dmg' ? dmgReader(file) : appImageReader(file);
    } catch (e) {
        return { file: base, ok: false, problems: [e.message] };
    }
    try {
        return checkReader(reader, kind, file);
    } finally {
        reader.close();
    }
}

/** Check an unpacked tree (a mounted dmg, an extracted archive) laid out like a package of this kind. */
function checkTree(root, kind, file) {
    return checkReader(dirReader(root), kind, file || `tree.${kind}`);
}

function checkReader(reader, kind, file) {
    const base = path.basename(file);
    const problems = [];
    {
        const lay = layout(file, reader.names);
        if (lay.error) return { file: base, kind, ok: false, problems: [lay.error] };
        const set = new Set(reader.names);
        const j = (dir, f) => (dir ? `${dir}/${f}` : f);
        const need = (dir, f, test) => {
            const m = j(dir, f);
            if (!(reader.exists ? reader.exists(m) : set.has(m))) { problems.push(`missing ${m || f}`); return; }
            const buf = reader.read(m);
            if (!buf) { problems.push(`cannot read ${m}`); return; }
            const err = test && test(buf);
            if (err) problems.push(`${m}: ${err}`);
        };
        const eplOk = buf => {
            if (!buf.toString('utf8', 0, 64).startsWith('Eclipse Public License - v 2.0')) return 'not the EPL-2.0 text';
            if (EPL && !buf.equals(EPL)) return 'differs from the repo LICENSE-EPL';
            return undefined;
        };
        const noticeOk = buf => {
            const t = buf.toString('utf8');
            if (!t.includes(SOURCE_LINE)) return `no "${SOURCE_LINE}" line`;
            if (!t.includes('# Notices for Eclipse Theia')) return "does not include Theia's NOTICE";
            if (!t.includes('Built on Eclipse Theia')) return 'no "Built on Eclipse Theia" credit';
            return undefined;
        };
        const sourceOk = buf => (buf.toString('utf8').includes(SOURCE_LINE) ? undefined : `no "${SOURCE_LINE}" line`);
        const gplCpe = buf => (/GNU GENERAL PUBLIC LICENSE/.test(buf.toString('utf8', 0, 400)) ? undefined : 'not the GPL-2.0 text');
        for (const dir of new Set([...lay.legal, ...lay.payload])) {
            need(dir, 'LICENSE-EPL', eplOk);
            need(dir, 'LICENSE-GPL-2.0-ONLY-CLASSPATH-EXCEPTION', gplCpe);
            need(dir, 'NOTICE.md', noticeOk);
        }
        for (const dir of lay.payload) {
            need(dir, 'INSTALL.txt', sourceOk);
            need(dir, 'README.md', sourceOk);
            need(dir, 'THIRD-PARTY-NOTICES.md', buf => (buf.toString('utf8').includes('@theia/core') ? undefined : 'does not list @theia/core'));
            for (const f of PAYLOAD_LICENCES) need(dir, f);
            need(dir, 'licenses/GPL-3.0.txt', buf => (/GNU GENERAL PUBLIC LICENSE\s+Version 3/.test(buf.toString('utf8', 0, 200)) ? undefined : 'not the GPL-3.0 text'));
        }
        return { file: base, kind, ok: problems.length === 0, problems };
    }
}

function main() {
    const files = process.argv.slice(2);
    if (!files.length) { console.error('usage: check-licence-files.cjs <package> [...]'); process.exit(2); }
    const results = files.map(f => checkPackage(path.resolve(f)));
    for (const r of results) {
        console.log(`${r.ok ? 'OK  ' : 'FAIL'} ${r.file}${r.ok ? '' : `\n     - ${r.problems.join('\n     - ')}`}`);
    }
    const ok = results.every(r => r.ok);
    console.log(JSON.stringify({ ok, checked: results.length, failed: results.filter(r => !r.ok).map(r => r.file) }));
    process.exit(ok ? 0 : 1);
}

if (require.main === module) main();
module.exports = { checkPackage, checkTree, appImageOffset, onlyApplicationsLink, SOURCE_LINE };
