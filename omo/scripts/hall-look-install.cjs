#!/usr/bin/env node
/*
 * look3 (Kaviru: "give the users a chance to customize") — add a world look (A warm painterly / B realistic) to the
 * installed office-hall kit. The default look C is the kit root (look2, unchanged). A look lives in
 * kits/office-hall/looks/<id>/ and holds ONLY the files that differ from C, plus look.json listing them in `files`;
 * the loader reads any file it does not list from the root (shared). Every file is pinned in hall-kit.json
 * (sha256 + size), so `hall-kit-install.cjs --check` verifies the looks too.
 *   node scripts/hall-look-install.cjs --look A --from <a full office-hall kit dir of that look, with its look.json> [--kits <dir>]
 */
'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const ROOT = path.resolve(__dirname, '..');
const LOOK_FILES = ['office.glb', 'desk_proto.glb', 'sky.jpg', 'probe.exr', 'lm_arch.jpg', 'lm_own.jpg', 'lm_floor.jpg', 'lm_cc0.jpg'];
const MAX_FILE = 50 * 1024 * 1024;
const sha256 = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const arg = n => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };

/** Pure: which look files differ from the default (by hash). */
function overridden(hashOf, look, base) { return LOOK_FILES.filter(f => hashOf(look, f) !== hashOf(base, f)); }

function main() {
    const id = arg('--look');
    if (id !== 'A' && id !== 'B') throw new Error('--look must be A or B (C is the kit root)');
    const kit = path.join(path.resolve(arg('--kits') || process.env.OMO_SPATIAL_KITS || path.join(ROOT, 'kits')), 'office-hall');
    const src = path.resolve(arg('--from') || '');
    const lockFile = path.join(kit, 'hall-kit.json'), lock = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
    const srcLook = JSON.parse(fs.readFileSync(path.join(src, 'look.json'), 'utf8'));
    for (const f of LOOK_FILES) if (!fs.existsSync(path.join(src, f))) throw new Error(`source missing: ${path.join(src, f)}`);
    const files = overridden((dir, f) => sha256(path.join(dir, f)), src, kit);
    const dest = path.join(kit, 'looks', id);
    fs.rmSync(dest, { recursive: true, force: true }); fs.mkdirSync(dest, { recursive: true });
    for (const rel of Object.keys(lock.files)) if (rel.startsWith(`looks/${id}/`)) delete lock.files[rel];
    for (const f of files) {
        if (fs.statSync(path.join(src, f)).size > MAX_FILE) throw new Error(`${f} over 50 MB`);
        fs.copyFileSync(path.join(src, f), path.join(dest, f));
    }
    fs.writeFileSync(path.join(dest, 'look.json'), JSON.stringify({ ...srcLook, files }, null, 1) + '\n');
    for (const f of [...files, 'look.json']) { const p = path.join(dest, f); lock.files[`looks/${id}/${f}`] = { size: fs.statSync(p).size, sha256: sha256(p) }; }
    lock.looks = { ...(lock.looks || {}), C: 'default (kit root, look2)', [id]: srcLook.id || id };
    fs.writeFileSync(lockFile, JSON.stringify(lock, null, 1) + '\n');
    const bytes = [...files, 'look.json'].reduce((n, f) => n + fs.statSync(path.join(dest, f)).size, 0);
    console.log(JSON.stringify({ ok: true, look: id, files, bytes }));
}
if (require.main === module) main();
module.exports = { overridden, LOOK_FILES };
