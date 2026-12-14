// r5 (persona l1, 3 min; persona p1): Ctrl+K inside the editor is a VS Code chord, so the Omo palette never
// opened from code, and the typed search text landed in the source file.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const core = require('../lib/browser/command-palette-core.js');
const widget = fs.readFileSync(path.join(__dirname, '../src/browser/omo-world-widget.tsx'), 'utf8');

test('inMonacoEditor recognises editor targets only', () => {
    const el = sel => ({ closest: s => (s === sel ? {} : null) });
    assert.equal(core.inMonacoEditor(el('.monaco-editor')), true);
    assert.equal(core.inMonacoEditor(el('.other')), false);
    assert.equal(core.inMonacoEditor(null), false);
    assert.equal(core.inMonacoEditor({}), false);
    assert.equal(core.inMonacoEditor({ closest: () => { throw new Error('x'); } }), false);
});

test('the palette key works from the editor even while the world widget is hidden, and closing returns to the editor', () => {
    const bind = widget.slice(widget.indexOf('private bindPaletteKeys()'), widget.indexOf('private makeHqFloors'));
    assert.match(bind, /inMonacoEditor\(event\.target\)/, 'editor focus is allowed past the visibility gate');
    assert.match(widget, /paletteFromEditor/, 'the widget remembers where the palette was opened from');
    const close = widget.slice(widget.indexOf('private closePalette'), widget.indexOf('private openSheet'));
    assert.match(close, /paletteFromEditor/, 'closing from the editor does not steal the keys to the world canvas');
});
