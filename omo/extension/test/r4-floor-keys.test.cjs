// r4 (persona p1 29 min): with HQ floors, Ctrl+1 at a desk teleported to the Library floor although the desk bar says Ctrl+1 = desk 1.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const w = fs.readFileSync(path.join(__dirname, '../src/browser/omo-world-widget.tsx'), 'utf8');
test('floor keys stand down while attached or typing at a desk (the focus lane switches desks)', () => {
    const fn = w.slice(w.indexOf('private bindFloorKeys'), w.indexOf('// --- promise:share (L7)'));
    assert.match(fn, /\{ const c = this\.focusMode\.controls; if \(c && \(c\.attached \|\| c\.typing\)\) return; \}\n\s+event\.preventDefault\(\); event\.stopImmediatePropagation\(\); this\.worldScene\?\.goFloor\(id\);/);
});
