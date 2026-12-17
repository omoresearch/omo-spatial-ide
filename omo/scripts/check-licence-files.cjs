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
 *   .app.zip     top level of the zip AND Omo Spatial IDE.app/Contents/Resources/ AND .../Resources/app/ (payload)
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
    const want = ['LICENSE-EPL', 'NOTICE.md', 'app/LICENSE-EPL', 'app/NOTICE.md', 'app/INSTALL.txt', 'app/THIRD-PARTY-NOTICES.md', 'app/runtime/LICENSE'];
    const l = run('unsquashfs', ['-o', off, '-l', '-d', '', file]);
    if (l.status !== 0) throw new Error(`unsquashfs -l failed: ${l.stderr}`);
    const names = String(l.stdout).split('\n').map(s => s.trim()).filter(s => s.startsWith('/')).map(s => s.slice(1)).filter(Boolean);
    run('unsquashfs', ['-o', off, '-q', '-n', '-f', '-d', path.join(tmp, 'x'), file, ...want.filter(w => names.includes(w))]);
    const d = dirReader(path.join(tmp, 'x'), () => fs.rmSync(tmp, { recursive: true, force: true }));
    return { names, read: d.read, close: d.close };
}
function dmgReader(file) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omo-licchk-'));
    if (process.platform === 'darwin' && has('hdiutil')) {
        const mnt = path.join(tmp, 'mnt'); fs.mkdirSync(mnt);
        const a = run('hdiutil', ['attach', file, '-readonly', '-nobrowse', '-noautoopen', '-mountpoint', mnt]);
        if (a.status !== 0) throw new Error(`hdiutil attach failed: ${a.stderr}`);
        return dirReader(mnt, () => { run('hdiutil', ['detach', mnt, '-quiet', '-force']); fs.rmSync(tmp, { recursive: true, force: true }); });
    }
    const z = ['7zz', '7z'].find(has);
    if (!z) throw new Error('dmg check needs macOS hdiutil, or 7z/7zz');
    const x = run(z, ['x', '-y', `-o${path.join(tmp, 'x')}`, file, '-xr!*.glb', '-xr!*.exr', '-xr!*.png', '-xr!node_modules', '-xr!plugins', '-xr!kits']);
    if (x.status !== 0 && x.status !== 2) throw new Error(`${z} x failed (${x.status}): ${String(x.stderr).slice(0, 400)}`);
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
    if (/\.app\.zip$/.test(base)) return { kind: 'app.zip', legal: ['', `${APP}/Contents/Resources`], payload: [`${APP}/Contents/Resources/app`] };
    if (/\.dmg$/.test(base)) return { kind: 'dmg', legal: ['', `${APP}/Contents/Resources`], payload: [`${APP}/Contents/Resources/app`] };
    if (/\.AppImage$/.test(base)) return { kind: 'AppImage', legal: [''], payload: ['app'] };
    return undefined;
}

function checkPackage(file) {
    const base = path.basename(file);
    const problems = [];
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
        const lay = layout(file, reader.names);
        const set = new Set(reader.names);
        const j = (dir, f) => (dir ? `${dir}/${f}` : f);
        const need = (dir, f, test) => {
            const m = j(dir, f);
            if (!set.has(m)) { problems.push(`missing ${m || f}`); return; }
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
        for (const dir of new Set([...lay.legal, ...lay.payload])) {
            need(dir, 'LICENSE-EPL', eplOk);
            need(dir, 'NOTICE.md', noticeOk);
        }
        for (const dir of lay.payload) {
            need(dir, 'INSTALL.txt', sourceOk);
            need(dir, 'THIRD-PARTY-NOTICES.md', buf => (buf.toString('utf8').includes('@theia/core') ? undefined : 'does not list @theia/core'));
            need(dir, 'runtime/LICENSE');
        }
        return { file: base, kind, ok: problems.length === 0, problems };
    } finally {
        reader.close();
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
module.exports = { checkPackage, appImageOffset, SOURCE_LINE };
