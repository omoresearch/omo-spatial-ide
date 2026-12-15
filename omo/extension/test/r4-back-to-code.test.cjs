// r4 (persona n1 12.8 min, 3 min lost): standing in the world, nothing visible led back to the code. Top-bar "Code" opens a
// read-only review; only Alt+Shift+D (not shown anywhere) sat back down. The world top bar now has "‹ My code".
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const src = f => fs.readFileSync(path.join(__dirname, '../src/browser', f), 'utf8');

test('the world top bar shows "My code" with its shortcut when a project is open, and sits the person down', () => {
    const bar = src('world-topbar.tsx');
    assert.match(bar, /\{props\.onSit && <button type="button" className="omo-topbar-sit" data-testid="topbar-sit" onMouseDown=\{keepKeys\} onClick=\{props\.onSit\}/);
    assert.match(bar, /title="Back to my code: sit at your desk \(Alt\+Shift\+D\)"/);
    const w = src('omo-world-widget.tsx');
    assert.match(w, /onSit=\{this\.seat\.available \? \(\) => this\.seat\.sit\(\) : undefined\}/, 'only with a project to sit at');
});
