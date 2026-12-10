'use strict';
// r2: the arm64 Mac app must hold no x86_64-only Mach-O (Kaviru's Mac flagged "Support Ending for Intel-based Apps").
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const OMO = path.resolve(__dirname, '..', '..');
const { machoArchs, scanMachO, assertArch } = require(path.join(OMO, 'packaging', 'macho-arch.cjs'));
const { fixMacHelpers, verifyMachO } = require(path.join(OMO, 'scripts', 'package-release.cjs'));

const X86_64 = 0x01000007, ARM64 = 0x0100000c;
function thin(cpu) {
    const b = Buffer.alloc(64); b.writeUInt32LE(0xfeedfacf, 0); b.writeInt32LE(cpu, 4); return b;
}
function fat(...cpus) {
    const b = Buffer.alloc(8 + cpus.length * 20 + 64); b.writeUInt32BE(0xcafebabe, 0); b.writeUInt32BE(cpus.length, 4);
    cpus.forEach((c, i) => b.writeInt32BE(c, 8 + i * 20)); return b;
}
function tmpdir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'omo-macho-')); }
function put(dir, rel, bytes, mode = 0o755) {
    const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, bytes, { mode }); return p;
}
/** A fake package stage with the same helper layout as the v0.8.0 arm64 DMG. */
function stageWithIntelTrash() {
    const d = tmpdir();
    put(d, 'vendor/node/bin/node', thin(ARM64));
    put(d, 'vendor/tmux/tmux', thin(ARM64));
    put(d, 'browser-app/lib/backend/native/rg', thin(ARM64));
    put(d, 'browser-app/lib/prebuilds/darwin-arm64/spawn-helper', thin(ARM64));
    put(d, 'browser-app/lib/backend/macos-trash', thin(X86_64));       // trash 7.2.0's helper
    put(d, 'browser-app/lib/backend/main.js', 'module.exports = 1;\n', 0o644);
    put(d, 'kits/Foo.class', Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 52]), 0o644); // a Java class, not Mach-O
    return d;
}

test('machoArchs reads thin, universal and non-Mach-O files', () => {
    const d = tmpdir();
    assert.deepStrictEqual(machoArchs(put(d, 'a', thin(ARM64))), ['arm64']);
    assert.deepStrictEqual(machoArchs(put(d, 'b', thin(X86_64))), ['x86_64']);
    assert.deepStrictEqual(machoArchs(put(d, 'c', fat(X86_64, ARM64))), ['arm64', 'x86_64']);
    assert.strictEqual(machoArchs(put(d, 'd', '#!/bin/sh\n')), undefined);
    assert.strictEqual(machoArchs(put(d, 'e', Buffer.from([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 52]))), undefined);
});

test('the arm64 package check names the x86_64-only helper', () => {
    const d = stageWithIntelTrash();
    assert.strictEqual(scanMachO(d).length, 5);
    assert.throws(() => assertArch(d, 'arm64'), /1 Mach-O file\(s\) with no arm64 code[\s\S]*macos-trash: x86_64/);
    assert.throws(() => verifyMachO(d, 'darwin-arm64'), /macos-trash/);
    assert.strictEqual(verifyMachO(d, 'linux-x64'), undefined);
});

test('fixMacHelpers swaps in the pinned universal macos-trash and the arm64 check passes', async () => {
    const d = stageWithIntelTrash();
    // a pinned tarball shaped like the trash 8.1.1 npm package
    const src = tmpdir();
    const universal = fat(X86_64, ARM64);
    put(src, 'package/lib/macos-trash', universal);
    const tgz = path.join(src, 'trash.tgz');
    assert.strictEqual(spawnSync('tar', ['-czf', tgz, '-C', src, 'package']).status, 0);
    const pin = { url: 'https://example.invalid/trash.tgz', sha256: 'x', member: 'package/lib/macos-trash',
        binarySha256: crypto.createHash('sha256').update(universal).digest('hex') };
    await fixMacHelpers(d, { pin, fetch: async () => tgz });
    assert.deepStrictEqual(machoArchs(path.join(d, 'browser-app/lib/backend/macos-trash')), ['arm64', 'x86_64']);
    assert.strictEqual(verifyMachO(d, 'darwin-arm64').length, 5);
    // the x64 package check still flags the arm64-only fakes (each package is checked for its own arch)
    assert.throws(() => verifyMachO(d, 'darwin-x64'), /4 Mach-O file\(s\) with no x86_64 code/);
});

test('fixMacHelpers refuses a helper whose sha256 is not the pinned one', async () => {
    const d = stageWithIntelTrash();
    const src = tmpdir();
    put(src, 'package/lib/macos-trash', thin(X86_64));
    const tgz = path.join(src, 'trash.tgz');
    spawnSync('tar', ['-czf', tgz, '-C', src, 'package']);
    const pin = { url: 'https://example.invalid/t.tgz', sha256: 'x', member: 'package/lib/macos-trash', binarySha256: '0'.repeat(64) };
    await assert.rejects(fixMacHelpers(d, { pin, fetch: async () => tgz }), /sha256 mismatch/);
    assert.deepStrictEqual(machoArchs(path.join(d, 'browser-app/lib/backend/macos-trash')), ['x86_64']);
});

test('pins.json pins the trash 8.1.1 universal helper', () => {
    const pin = JSON.parse(fs.readFileSync(path.join(OMO, 'packaging', 'pins.json'), 'utf8'))['macos-trash'];
    assert.match(pin.url, /^https:\/\/registry\.npmjs\.org\/trash\/-\/trash-8\.1\.1\.tgz$/);
    assert.match(pin.sha256, /^[0-9a-f]{64}$/);
    assert.match(pin.binarySha256, /^[0-9a-f]{64}$/);
    assert.strictEqual(pin.member, 'package/lib/macos-trash');
});
