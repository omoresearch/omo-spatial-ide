#!/usr/bin/env node
// space:arrange (A) — measure walking room in every starter world (templates + onboarding picks) with the real
// walking rules. Usage: node scripts/space-measure.cjs [out.json]   (prints a table; writes JSON when given a path)
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const typescript = require('typescript');

const originalTs = Module._extensions['.ts'], originalResolve = Module._resolveFilename;
Module._extensions['.ts'] = (module, filename) => module._compile(typescript.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2020, jsx: typescript.JsxEmit.React }, fileName: filename }).outputText, filename);
Module._resolveFilename = function (request, parent, ...rest) {
    try { return originalResolve.call(this, request, parent, ...rest); } catch (error) { if (request.startsWith('.')) return originalResolve.call(this, request + '.ts', parent, ...rest); throw error; }
};
const src = path.join(__dirname, '../extension/src');
const metrics = require(path.join(src, 'browser/space-metrics.ts'));
const templates = require(path.join(src, 'common/world-templates.ts'));
const planner = require(path.join(src, 'browser/onboarding-planner.ts'));
let arrange; try { arrange = require(path.join(src, 'common/auto-arrange.ts')); } catch { arrange = undefined; }
Module._extensions['.ts'] = originalTs; Module._resolveFilename = originalResolve;

function worlds() {
    const out = [];
    for (const t of templates.WORLD_TEMPLATES) out.push({ id: `template:${t.id}`, world: templates.instantiateTemplate(t.id, { name: t.label }) });
    for (const t of planner.ONBOARDING_TEMPLATES) out.push({ id: `onboarding:${t.id}`, world: planner.planWorld(t.prompt).world });
    out.push({ id: 'onboarding:12-desks', world: planner.planWorld('team floor: 12 desks, 2 monitor walls, a web wall, plants, a sofa, a bookshelf and a whiteboard').world });
    return out;
}
const rows = [];
for (const { id, world } of worlds()) {
    const before = metrics.measureSpace(world);
    const row = { id, before };
    if (arrange && process.env.OMO_SPACE_AFTER !== '0') {
        const r = arrange.autoArrange(world);
        if (r.ok) row.after = metrics.measureSpace(r.world); else row.afterError = r.error;
    }
    rows.push(row);
}
const fmt = r => `free ${(r.freedom * 100).toFixed(0).padStart(3)}% ${(r.reachable * 100).toFixed(0).padStart(3)}% reach ${(r.roomy * 100).toFixed(0).padStart(3)}% roomy  stuck ${String(r.stuckTotal).padStart(3)}  unreached ${r.unreached}/${r.routes.length}  walkway ${Number.isFinite(r.narrowest) ? r.narrowest.toFixed(2) : "-"} m`;
for (const row of rows) console.log(`${row.id.padEnd(34)} ${fmt(row.before)}${row.after ? `   ->   ${fmt(row.after)}` : row.afterError ? `   -> ERROR ${row.afterError}` : ''}`);
const sum = key => rows.reduce((s, r) => s + (r[key] ? r[key].stuckTotal : 0), 0), un = key => rows.reduce((s, r) => s + (r[key] ? r[key].unreached : 0), 0);
console.log(`TOTAL stuck ${sum('before')} unreached ${un('before')}${arrange ? `  ->  stuck ${sum('after')} unreached ${un('after')}` : ''}`);
if (process.argv[2]) fs.writeFileSync(process.argv[2], JSON.stringify(rows, null, 1));
