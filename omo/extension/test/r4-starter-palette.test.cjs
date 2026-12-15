// r4 (r3 leftover, personas C + E, 8 min lost): starter worlds such as Open campus were not in Ctrl+K.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const starters = require('../lib/common/starter-worlds.js');
const templates = require('../lib/common/world-templates.js');

test('every starter world has an "Open starter world" palette entry with its own label', () => {
    const e = starters.starterWorldEntries();
    assert.equal(e.length, templates.WORLD_TEMPLATES.length);
    const campus = e.find(x => x.templateId === 'open-campus');
    assert.ok(campus, 'Open campus is listed');
    assert.match(campus.label, /^Open starter world: Open campus$/i);
    assert.equal(new Set(e.map(x => x.id)).size, e.length, 'ids are unique');
});

test('a starter world opens with its own name (r3: the name stayed "Classic room")', () => {
    const w = starters.starterWorld('open-campus');
    assert.ok(w);
    assert.equal(w.name, templates.worldTemplate('open-campus').world.name);
    assert.equal(starters.starterWorld('no-such-world'), undefined);
});

test('the world palette lists the starters and opens them as an Apply/Discard preview', () => {
    const w = fs.readFileSync(path.join(__dirname, '../src/browser/omo-world-widget.tsx'), 'utf8');
    assert.match(w, /for \(const s of starterWorldEntries\(\)\) out\.push\(\{ id: s\.id, group: 'World', label: s\.label/);
    assert.match(w, /private openStarterWorld = \(templateId: string\): void => \{/);
    assert.match(w, /this\.proposeNewWorld\(world, `the starter world/);
});
