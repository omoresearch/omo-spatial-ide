// r4 (persona n1 11.6 min, 2 min lost; r3 persona E 1 min): a world preview lists "−3 desks" and nobody can tell whether Apply
// deletes their work. The Apply tray now says, in plain words, that removed desks keep their terminals and the project is untouched.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const h = require('../lib/browser/builder-helpers.js');
const W = (ids) => ({ format: 'omo-world', version: 2, revision: 0, name: 'w', shell: { theme: 'station', width: 12, depth: 10 },
    entities: ids.map((id, i) => ({ id, kind: 'station', label: id, transform: { x: i * 2 - 2, z: 0, rotation: 0 }, station: { profile: 'default', tabs: [{ name: 'Shell', kind: 'shell' }] } })) });

test('a change that removes desks gets a reassurance line; one that does not, gets none', () => {
    assert.match(h.removedDeskNote(W(['a', 'b', 'c']), W(['a'])), /^2 desks leave this world\. Their terminals keep running on this computer, and nothing in your project changes\.$/);
    assert.match(h.removedDeskNote(W(['a', 'b']), W(['a'])), /^1 desk leaves this world\. Its terminal keeps running/);
    assert.equal(h.removedDeskNote(W(['a']), W(['a', 'b'])), '');
});

test('the World Builder tray shows the note under the diff summary', () => {
    const p = fs.readFileSync(path.join(__dirname, '../src/browser/world-builder-panel.tsx'), 'utf8');
    assert.match(p, /const safeNote = store\.proposal \? removedDeskNote\(world, preview\) : '';/);
    assert.match(p, /data-testid="builder-safe-note"/);
});
