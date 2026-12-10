#!/usr/bin/env node
// arrange-kit-furniture — offline search for the penthouse kit's open layouts (StyleKit.layouts).
// For each penthouse world (template nyc-skyscraper, onboarding skyline) the other things are arranged first; then
// the movable kit groups (dining, lounge, 8 plants) are placed by random-restart coordinate descent over the same
// spots and rules auto-arrange uses (auto-arrange-kit.ts kitGroupRules), scored by the mean free movement of both
// worlds over several seeds. A layout must keep the rules in BOTH worlds. Prints the best layouts as TS.
// Usage: node scripts/kit-layout-search.cjs [restarts=6] [out.json]
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const typescript = require('typescript');
const originalResolve = Module._resolveFilename;
Module._extensions['.ts'] = (module, filename) => module._compile(typescript.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2020, jsx: typescript.JsxEmit.React }, fileName: filename }).outputText, filename);
Module._resolveFilename = function (request, parent, ...rest) {
    try { return originalResolve.call(this, request, parent, ...rest); } catch (error) { if (request.startsWith('.')) return originalResolve.call(this, request + '.ts', parent, ...rest); throw error; }
};
const src = path.join(__dirname, '../extension/src');
const templates = require(path.join(src, 'common/world-templates.ts'));
const planner = require(path.join(src, 'browser/onboarding-planner.ts'));
const kits = require(path.join(src, 'common/world-style-kits.ts'));
const ak = require(path.join(src, 'common/auto-arrange-kit.ts'));
const arrange = require(path.join(src, 'common/auto-arrange.ts'));
const walk = require(path.join(src, 'common/space-walk.ts'));

const RESTARTS = Number(process.argv[2] || 6);
const kit = kits.STYLE_KITS[0];
const noLayouts = { ...kit, layouts: [] };
// The worlds, other things arranged (with the current curated layouts, so the world's own decor has made room),
// kit groups back home (no group entities).
const worlds = [templates.instantiateTemplate('nyc-skyscraper', { name: 'x' }), planner.planWorld(planner.ONBOARDING_TEMPLATES.find(t => t.id === 'skyline').prompt).world]
    .map(w => { const r = arrange.autoArrange(w); const a = r.ok ? r.world : w; return { ...a, entities: a.entities.filter(e => !kits.kitGroupOf(e)) }; });
const START = process.env.KIT_SEARCH_START ? JSON.parse(fs.readFileSync(process.env.KIT_SEARCH_START, 'utf8')) : [];
const rules = worlds.map(w => ak.kitGroupRules(w, noLayouts));
const SEEDS = [11, 22, 33, 44], PAIRS = 120;
const score = places => {
    let f = 0, bad = 0;
    for (const r of rules) { const w = r.world(places); for (const s of SEEDS) { const sc = walk.walkScore(w, PAIRS, s); f += sc.freedom; bad += sc.unreached * 10 + sc.stuck; } }
    return f / (rules.length * SEEDS.length) - bad;
};
const fitsAll = (g, t, places) => rules.every(r => r.fits(g, t, places));
let seed = 7 + 1000 * Number(process.env.KIT_SEARCH_SEED || 0); const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const home = new Map(kit.groups.map(g => [g.id, { x: g.home.x, z: g.home.z, rotation: 0 }]));
const cands = new Map(kit.groups.map(g => [g.id, rules[0].candidates(g)]));
const results = [];
for (let restart = 0; restart < RESTARTS; restart++) {
    const places = new Map(home);
    if (START[restart]) for (const [id, t] of Object.entries(START[restart])) places.set(id, t);
    // Random start: each group to a random spot that fits (in random order).
    else if (restart > 0) for (const g of [...kit.groups].sort(() => rnd() - 0.5)) {
        const list = cands.get(g.id); for (let k = 0; k < 60; k++) { const t = list[Math.floor(rnd() * list.length)]; if (fitsAll(g, t, places)) { places.set(g.id, t); break; } }
    }
    let cur = score(places), improved = true, rounds = 0;
    while (improved && rounds++ < 6) {
        improved = false;
        for (const g of [...kit.groups].sort(() => rnd() - 0.5)) {
            const here = places.get(g.id);
            let best = { t: here, s: fitsAll(g, here, places) ? cur : -1e9 };
            for (const t of cands.get(g.id)) {
                if (!fitsAll(g, t, places)) continue;
                places.set(g.id, t); const s = score(places); places.set(g.id, here);
                if (s > best.s + 1e-9) best = { t, s };
            }
            if (best.t !== here) { places.set(g.id, best.t); cur = best.s; improved = true; }
        }
        console.error(`restart ${restart} round ${rounds} score ${cur.toFixed(4)}`);
    }
    const ok = kit.groups.every(g => fitsAll(g, places.get(g.id), places));
    // Confirm with 10 fresh seeds per world.
    let conf = 0; for (const r of rules) for (let i = 0; i < 10; i++) conf += walk.walkScore(r.world(places), 200, 5000 + i * 7919).freedom; conf /= rules.length * 10;
    results.push({ restart, score: cur, confirm: conf, ok, layout: Object.fromEntries([...places].map(([k, t]) => [k, { x: Math.round(t.x * 1000) / 1000, z: Math.round(t.z * 1000) / 1000, rotation: Math.round(t.rotation * 1e6) / 1e6 }])) });
    console.error(`restart ${restart}: search ${cur.toFixed(3)} confirm ${conf.toFixed(3)} fits ${ok}`);
}
results.sort((a, b) => b.confirm - a.confirm);
if (process.argv[3]) fs.writeFileSync(process.argv[3], JSON.stringify(results, null, 1));
for (const r of results.slice(0, 3)) console.log(JSON.stringify({ confirm: Math.round(r.confirm * 1000) / 1000, ok: r.ok }), JSON.stringify(r.layout));
