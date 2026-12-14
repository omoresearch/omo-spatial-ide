// r4 (persona n1 12.5 min; r3 C + D): generated worlds placed desk pairs 0.92 m apart, monitors overlapping.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const Module = require('node:module'), typescript = require('typescript');
const loader = Module._extensions['.ts'];
Module._extensions['.ts'] = (module, filename) => module._compile(typescript.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2020 }, fileName: filename }).outputText, filename);
const wp = require('../src/common/world-pack.ts'), model = require('../src/common/world-model.ts');
Module._extensions['.ts'] = loader;
const PACK = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'world-pack', 'pack.json'), 'utf8'));
const term = PACK.screens.find(s => s.kind === 'terminal');

test('two monitors 0.92 m apart facing the same way in one room are ONE desk, in front of their middle', () => {
    const pair = { ...PACK, screens: [...PACK.screens, { ...term, id: 't9', pos: [term.pos[0] + 0.92, term.pos[1], term.pos[2]] }] };
    const desks = wp.worldFromPack(pair).entities.filter(e => e.kind === 'station');
    assert.equal(desks.length, 1);
    const single = wp.worldFromPack(PACK).entities.find(e => e.kind === 'station');
    assert.ok(Math.abs(desks[0].transform.x - (single.transform.x + 0.46)) < 0.01, `x ${desks[0].transform.x}`);
    assert.ok(!/ \d$/.test(desks[0].station.name), 'one desk in its room keeps the plain room name');
});

test('screens further apart, facing another way, or in another room stay separate desks', () => {
    for (const extra of [{ pos: [term.pos[0] + 1.0, term.pos[1], term.pos[2]] }, { pos: [term.pos[0] + 0.9, term.pos[1], term.pos[2]], rotY: term.rotY + 1.57 }, { pos: [term.pos[0] + 0.9, term.pos[1], term.pos[2]], room: 'zz' }])
        assert.equal(wp.worldFromPack({ ...PACK, screens: [...PACK.screens, { ...term, id: 't9', ...extra }] }).entities.filter(e => e.kind === 'station').length, 2, JSON.stringify(extra));
});

{
    const dir = path.join(__dirname, '..', '..', 'kits', 'worlds');
    for (const id of ['lighthouse-library', 'mars-research-base', 'kyoto-tea-house']) {
        const f = path.join(dir, id, 'pack.json');
        test(`${id}: no two desks closer than 1.2 m (before: lighthouse and Mars had pairs 0.92 m apart)`, { skip: !fs.existsSync(f) && 'pack not installed' }, () => {
            const w = wp.worldFromPack(JSON.parse(fs.readFileSync(f, 'utf8')));
            assert.ok(model.validateWorld(w).ok);
            const d = w.entities.filter(e => e.kind === 'station');
            for (let i = 0; i < d.length; i++) for (let j = i + 1; j < d.length; j++)
                assert.ok(Math.hypot(d[i].transform.x - d[j].transform.x, d[i].transform.z - d[j].transform.z) >= 1.2, `${d[i].label} / ${d[j].label}`);
        });
    }
}
