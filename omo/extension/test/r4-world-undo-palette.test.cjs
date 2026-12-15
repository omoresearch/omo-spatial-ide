// r4 (persona n1, 3 min lost): no way to undo an applied generated world from Ctrl+K.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { worldUndoEntries } = require('../lib/browser/world-undo-palette.js');

test('Ctrl+K lists "Undo: <last change>" after an applied change, and Redo after an undo', () => {
    let u = 0, r = 0;
    const e = worldUndoEntries({ canUndo: true, canRedo: true, undoLabel: 'Build “Lighthouse library”: 9 rooms, 21 things' }, true, () => u++, () => r++);
    assert.deepEqual(e.map(x => x.id), ['world-undo', 'world-redo']);
    assert.match(e[0].label, /^Undo: Build “Lighthouse library”/);
    assert.equal(e[0].disabled, false);
    e[0].run(); e[1].run(); assert.equal(u, 1); assert.equal(r, 1);
});

test('nothing to undo: no entries; a pending change or a viewer role: shown but disabled', () => {
    assert.deepEqual(worldUndoEntries({ canUndo: false, canRedo: false }, true, () => 0, () => 0), []);
    assert.deepEqual(worldUndoEntries(undefined, true, () => 0, () => 0), []);
    assert.equal(worldUndoEntries({ canUndo: true, canRedo: false, proposal: {} }, true, () => 0, () => 0)[0].disabled, true);
    assert.equal(worldUndoEntries({ canUndo: true, canRedo: false }, false, () => 0, () => 0)[0].disabled, true);
});

test('the world palette includes the undo entries and uses the store undo', () => {
    const w = fs.readFileSync(path.join(__dirname, '../src/browser/omo-world-widget.tsx'), 'utf8');
    assert.match(w, /\.\.\.worldUndoEntries\(this\.currentWorldStore\(\), this\.canEditWorld\(\)/);
    assert.match(w, /const label = store\.undoLabel, r = store\.undo\(\);/);
});
