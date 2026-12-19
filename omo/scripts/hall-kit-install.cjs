#!/usr/bin/env node
/*
 * look-dev — install the bright hall bake (scripts/hall/build_hall.py output) as the IDE `office-hall` style kit.
 * Copies office.glb (texture-shrunk), desk_proto.glb, lm_*.jpg, probe.exr, sky.jpg, plants.json and instances.json
 * (converted from hall.json) into omo/kits/office-hall/ (git-ignored) with a sha256 lock file, like office-kit-export.
 * Usage: node scripts/hall-kit-install.cjs --from <bake out dir> [--kits <dest>] [--check]
 */
'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const ROOT = path.resolve(__dirname, '..');
const KIT = 'office-hall';
const MAX_FILE = 50 * 1024 * 1024;
const sha256 = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const arg = n => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };

/** Pure: hall.json instance list (Blender x, y, rot deg) passes through unchanged (the loader converts axes). */
function instancesOf(hall) { return hall.instances.map(([x, y, r]) => [x, y, r]); }

function main() {
    const kitsDir = path.resolve(arg('--kits') || process.env.OMO_SPATIAL_KITS || path.join(ROOT, 'kits'));
    const dest = path.join(kitsDir, KIT), lockFile = path.join(dest, 'hall-kit.json');
    if (process.argv.includes('--check')) {
        const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8')); const bad = [];
        for (const [rel, w] of Object.entries(lock.files)) { const p = path.join(dest, rel); if (!fs.existsSync(p)) bad.push(`missing ${rel}`); else if (sha256(p) !== w.sha256) bad.push(`changed ${rel}`); }
        console.log(JSON.stringify({ ok: !bad.length, bad })); process.exit(bad.length ? 1 : 0);
    }
    const src = path.resolve(arg('--from') || '');
    const hall = JSON.parse(fs.readFileSync(path.join(src, 'hall.json'), 'utf8'));
    const web = JSON.parse(fs.readFileSync(path.join(src, 'web', 'web.json'), 'utf8'));
    const files = [['office.glb', path.join(src, 'web', 'office.glb')], ['desk_proto.glb', path.join(src, 'desk_proto.glb')], ['probe.exr', path.join(src, 'bake', 'probe.exr')],
        ['sky.jpg', path.join(src, 'sky', `${web.scales.sky_name}.jpg`)], ...['arch', 'own', 'floor', 'cc0'].map(g => [`lm_${g}.jpg`, path.join(src, 'web', `lm_${g}.jpg`)])];
    fs.mkdirSync(dest, { recursive: true });
    const lock = { note: 'look-dev: the bright hall bake (Blender/Cycles, light-only lightmaps + probe) as the office-hall style kit. Installed, not committed.', license: 'Baked shell: Omo look-dev (Blender build from CC0 Poly Haven textures/models). Plants and lounge furniture: CC0 Poly Haven. Sky: CC0 Poly Haven HDRI.', scales: web.scales, files: {} };
    for (const [rel, from] of files) {
        if (!fs.existsSync(from)) throw new Error(`source missing: ${from}`);
        if (fs.statSync(from).size > MAX_FILE) throw new Error(`${rel} over 50 MB`);
        fs.copyFileSync(from, path.join(dest, rel)); lock.files[rel] = { size: fs.statSync(from).size, sha256: sha256(from) };
    }
    for (const [rel, data] of [['plants.json', web.plants || []], ['instances.json', instancesOf(hall)]]) {
        fs.writeFileSync(path.join(dest, rel), JSON.stringify(data) + '\n'); lock.files[rel] = { size: fs.statSync(path.join(dest, rel)).size, sha256: sha256(path.join(dest, rel)) };
    }
    // look3 review: a rebake of C keeps the installed world looks (A/B) pinned; they read shared files from the root, so reinstall them after changing C.
    try { const prev = JSON.parse(fs.readFileSync(lockFile, 'utf8')); for (const [rel, w] of Object.entries(prev.files || {})) if (rel.startsWith('looks/')) lock.files[rel] = w; if (prev.looks) lock.looks = prev.looks; } catch { /* first install */ }
    fs.writeFileSync(lockFile, JSON.stringify(lock, null, 1) + '\n');
    if (lock.looks) console.error('note: world looks A/B kept; rerun scripts/hall-look-install.cjs for each so their shared files match the new C');
    const total = Object.values(lock.files).reduce((n, f) => n + f.size, 0);
    console.log(JSON.stringify({ ok: true, dest, files: Object.keys(lock.files).length, totalBytes: total, scales: web.scales, instances: hall.instances.length }));
}
if (require.main === module) main();
module.exports = { instancesOf, KIT };
