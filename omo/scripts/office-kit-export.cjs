#!/usr/bin/env node
/*
 * office-proof — export one Omo Office world (Harry's `dusk-office`) as an IDE style kit.
 *
 * Reads an Office world revision (office.json + web-final/ from the omo-office repo, read-only) and installs the
 * web-packed bake into `omo/kits/office-dusk/` (git-ignored, sha256-locked in office-kit.json there), plus the
 * converted kit anchors. The IDE draws it through `world-scene-office-baked.ts`; the anchors it needs are the
 * `office-dusk` entry in extension/src/common/world-style-kits.ts (this script prints them, and the unit test
 * `extension/test/office-kit.test.cjs` pins the conversion).
 *
 * Coordinate conversion (Office: x east 0..W, y north 0..D, z up -> IDE three.js, centred):
 *   world x = ox - W/2,  world z = D/2 - oy   (the baked GLB sits at (x, z_up, -y), so kit offset is {-W/2, D/2})
 *   desk rotation 0 -> 0, 180 -> PI; the baked screen sits at desk-local z = -cos(rot) * (screenY - deskY).
 *   web wall rotation: Office rotY is already a three.js Y rotation of the plane normal, so it carries over.
 *   spawn yaw is a three.js yaw in Office's walker too, so it carries over (degrees -> radians).
 *
 * Usage:
 *   node scripts/office-kit-export.cjs [--from <world rev dir>] [--sky <sky.jpg>] [--kits <dest dir>] [--kit <id>] [--check] [--json]
 * Default source: the sibling omo-office checkout's worlds/dusk-office/r1 (override with --from).
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const KIT = 'office-dusk';
const GROUPS = ['arch', 'own', 'floor', 'cc0'];
const MAX_FILE = 50 * 1024 * 1024;
const r3 = v => Math.round(v * 1000) / 1000;

/** Pure conversion: an Office layout (office.json) + web scales (web.json) -> IDE kit anchors. Exported for tests. */
function officeToKitAnchors(layout, web) {
    const [W, D, H] = layout.room;
    const cx = W / 2, cy = D / 2;
    const toWorld = (ox, oy) => ({ x: r3(ox - cx), z: r3(cy - oy) });
    const screens = new Map((layout.screens || []).map(s => [s.id, s]));
    const desks = layout.desks.map(d => {
        const rot = ((d.rot % 360) + 360) % 360;
        const p = toWorld(d.pos[0], d.pos[1]);
        return { x: p.x, z: p.z, rotation: rot === 180 ? Math.PI : 0, id: d.id };
    });
    // Every baked monitor must sit at the same desk-local spot (the IDE draws one deskScreen size for all anchors).
    let deskScreen;
    for (const d of layout.desks) {
        const s = screens.get(d.id);
        if (!s) throw new Error(`office layout: desk ${d.id} has no screen`);
        const rotRad = (d.rot || 0) * Math.PI / 180;
        const local = {
            y: r3(s.pos[2]),
            z: r3(-Math.cos(rotRad) * (s.pos[1] - d.pos[1])),
            width: r3(s.size[0]),
            height: r3(s.size[1])
        };
        if (!deskScreen) deskScreen = local;
        else for (const k of ['y', 'z', 'width', 'height'])
            if (Math.abs(deskScreen[k] - local[k]) > 0.01) throw new Error(`office layout: desk ${d.id} screen ${k} ${local[k]} differs from the first desk (${deskScreen[k]}); one deskScreen cannot cover both`);
    }
    const ww = layout.webwall;
    const wp = toWorld(ww.pos[0], ww.pos[1]);
    return {
        shell: { width: W, depth: D, ceiling: H },
        offset: { x: r3(-cx), z: r3(cy) },
        desks,
        deskScreen,
        webWall: {
            transform: { x: wp.x, z: wp.z, rotation: r3((ww.rotY || 0) * Math.PI / 180) },
            width: ww.size[0], height: ww.size[1], elevation: r3(ww.pos[2] - ww.size[1] / 2)
        },
        spawn: { ...toWorld(layout.spawn.pos[0], layout.spawn.pos[1]), yaw: r3((layout.spawn.yaw || 0) * Math.PI / 180), eye: layout.spawn.pos[2] },
        scales: (web && web.scales) || {}
    };
}

function plan(srcDir, skyFile) {
    const layout = JSON.parse(fs.readFileSync(path.join(srcDir, 'office.json'), 'utf8'));
    const webDir = path.join(srcDir, 'web-final');
    const web = JSON.parse(fs.readFileSync(path.join(webDir, 'web.json'), 'utf8'));
    const files = [['office.glb', path.join(webDir, 'office.glb')]];
    for (const g of GROUPS) files.push([`lm_${g}.jpg`, path.join(webDir, `lm_${g}.jpg`)]);
    files.push(['sky.jpg', skyFile]);
    return { layout, web, files };
}

function sha256(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }

function main() {
    const arg = n => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
    const has = n => process.argv.includes(n);
    const json = has('--json');
    const say = o => console.log(json ? JSON.stringify(o) : Object.entries(o).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`).join('\n'));
    const srcDir = path.resolve(arg('--from') || path.join(ROOT, '..', '..', 'omo-office', 'worlds', 'dusk-office', 'r1'));
    const kitsDir = path.resolve(arg('--kits') || process.env.OMO_SPATIAL_KITS || path.join(ROOT, 'kits'));
    const kitId = arg('--kit') || KIT;
    if (!/^[a-z0-9][a-z0-9-]{0,47}$/.test(kitId)) throw new Error(`bad --kit id ${kitId}`);
    const destDir = path.join(kitsDir, kitId);
    const lockFile = path.join(destDir, 'office-kit.json');

    if (has('--check')) {
        const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
        const problems = [];
        for (const [rel, w] of Object.entries(lock.files)) {
            const p = path.join(destDir, rel);
            if (!fs.existsSync(p)) problems.push(`missing ${rel}`);
            else if (fs.statSync(p).size !== w.size || sha256(p) !== w.sha256) problems.push(`changed ${rel}`);
        }
        say({ ok: !problems.length, kit: destDir, problems: problems.slice(0, 20) });
        process.exit(problems.length ? 1 : 0);
    }

    const skyFile = path.resolve(arg('--sky') || path.join(srcDir, '..', '..', '_sky', 'sky.jpg'));
    const { layout, web, files } = plan(srcDir, skyFile);
    for (const [rel, src] of files) {
        if (!fs.existsSync(src)) throw new Error(`source missing: ${src}`);
        if (fs.statSync(src).size > MAX_FILE) throw new Error(`${rel} is ${(fs.statSync(src).size / 1048576).toFixed(1)} MB; style kits keep every file under 50 MB`);
    }
    const anchors = officeToKitAnchors(layout, web);
    fs.mkdirSync(destDir, { recursive: true });
    const lockFiles = {};
    for (const [rel, src] of files) {
        const dest = path.join(destDir, rel);
        fs.copyFileSync(src, dest);
        lockFiles[rel] = { size: fs.statSync(src).size, sha256: sha256(src) };
    }
    // Office draws its plants as live CC0 models from this list (positions in Office space; the loader converts).
    fs.writeFileSync(path.join(destDir, 'plants.json'), JSON.stringify(web.plants || []) + '\n');
    lockFiles['plants.json'] = { size: fs.statSync(path.join(destDir, 'plants.json')).size, sha256: sha256(path.join(destDir, 'plants.json')) };
    const lock = {
        note: `office-next: Harry's Omo Office world (web-final bake) exported as the IDE ${kitId} style kit. Installed (not committed) by scripts/office-kit-export.cjs into omo/kits/${kitId}/`,
        license: 'Baked shell: Omo Office (Blender/Cycles bake, Harry). Plants: CC0 Poly Haven (loaded from the skyline kit catalogue for the proof).',
        source: path.relative(ROOT, srcDir),
        anchors,
        files: lockFiles
    };
    fs.writeFileSync(lockFile, JSON.stringify(lock, null, 1) + '\n');
    say({ ok: true, kit: destDir, files: Object.keys(lockFiles).length, totalBytes: Object.values(lockFiles).reduce((n, f) => n + f.size, 0), anchors });
}

if (require.main === module) main();
module.exports = { officeToKitAnchors, KIT, GROUPS };
