'use strict';
/*
 * Mach-O architecture check for macOS packages (r2: Kaviru's Apple-silicon Mac warned "Support Ending for
 * Intel-based Apps" because one x86_64-only helper sat inside the arm64 app).
 *
 *   machoArchs(file)            -> undefined (not Mach-O) or ['arm64'], ['x86_64'], ['arm64', 'x86_64'], ...
 *   scanMachO(dir)              -> [{ file, archs }] for every regular Mach-O file under dir (symlinks skipped)
 *   assertArch(dir, arch)       -> throws listing every Mach-O that has no <arch> slice
 *
 * CLI: node macho-arch.cjs <dir> [--require arm64|x86_64]   (prints one line per Mach-O; exit 1 on a mismatch)
 * Pure Node.js: runs on Linux CI and on the Mac runners (no lipo/file needed).
 */
const fs = require('node:fs');
const path = require('node:path');

const CPU = { 7: 'i386', 0x01000007: 'x86_64', 12: 'arm', 0x0100000c: 'arm64', 18: 'ppc', 0x01000012: 'ppc64' };
const cpuName = n => CPU[n] || `cpu${n >>> 0}`;

function machoArchs(file) {
    let fd;
    try {
        fd = fs.openSync(file, 'r');
        const head = Buffer.alloc(8 + 20 * 8);
        const n = fs.readSync(fd, head, 0, head.length, 0);
        if (n < 8) return undefined;
        const le = head.readUInt32LE(0);
        // thin Mach-O (MH_MAGIC / MH_MAGIC_64, little-endian on every Mac CPU we ship)
        if (le === 0xfeedface || le === 0xfeedfacf) return [cpuName(head.readInt32LE(4))];
        const be = head.readUInt32BE(0);
        // fat/universal (FAT_MAGIC / FAT_MAGIC_64). Java class files share 0xcafebabe; their "count" is a version (>= 45).
        if (be === 0xcafebabe || be === 0xcafebabf) {
            const count = head.readUInt32BE(4);
            if (count === 0 || count > 8) return undefined;
            const stride = be === 0xcafebabf ? 32 : 20;
            const archs = [];
            for (let i = 0; i < count; i++) {
                const off = 8 + i * stride;
                if (off + 4 > n) return undefined;
                archs.push(cpuName(head.readInt32BE(off)));
            }
            return archs.sort();
        }
        return undefined;
    } catch {
        return undefined;
    } finally {
        if (fd !== undefined) fs.closeSync(fd);
    }
}

function scanMachO(dir) {
    const found = [];
    const walk = d => {
        for (const e of fs.readdirSync(d, { withFileTypes: true })) {
            const p = path.join(d, e.name);
            if (e.isSymbolicLink()) continue;
            if (e.isDirectory()) walk(p);
            else if (e.isFile()) {
                const archs = machoArchs(p);
                if (archs) found.push({ file: path.relative(dir, p), archs });
            }
        }
    };
    walk(dir);
    return found.sort((a, b) => a.file.localeCompare(b.file));
}

function assertArch(dir, arch) {
    const all = scanMachO(dir);
    const bad = all.filter(m => !m.archs.includes(arch));
    if (bad.length) {
        throw new Error(`Package has ${bad.length} Mach-O file(s) with no ${arch} code (macOS would flag the app):\n`
            + bad.map(m => `  ${m.file}: ${m.archs.join('+')}`).join('\n'));
    }
    return all;
}

module.exports = { machoArchs, scanMachO, assertArch };

if (require.main === module) {
    const args = process.argv.slice(2);
    const dir = args.find(a => !a.startsWith('--'));
    const i = args.indexOf('--require');
    const want = i >= 0 ? args[i + 1] : undefined;
    if (!dir) { console.error('usage: node macho-arch.cjs <dir> [--require arm64|x86_64]'); process.exit(2); }
    const all = scanMachO(dir);
    for (const m of all) console.log(`${m.archs.join('+').padEnd(14)} ${m.file}`);
    const bad = want ? all.filter(m => !m.archs.includes(want)) : [];
    console.log(`${all.length} Mach-O file(s)${want ? `, ${bad.length} without ${want}` : ''}`);
    if (bad.length) process.exitCode = 1;
}
