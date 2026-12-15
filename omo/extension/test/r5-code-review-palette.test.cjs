// r5 (persona s1, 2 min): no 'Code review' command in the Ctrl+K palette; the review surface was not
// discoverable from the desk.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const widget = fs.readFileSync(path.join(__dirname, '../src/browser/omo-world-widget.tsx'), 'utf8');

test('Ctrl+K lists Code review and opens the review for the current project', () => {
    const palette = widget.slice(widget.indexOf('paletteCommands'), widget.indexOf('paletteCommands') + 6000);
    assert.match(palette, /label: 'Code review'/);
    assert.match(palette, /chooseView\('code'\)/, 'the palette command opens the same review as the Code button');
});
