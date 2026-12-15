// r5 (persona l1, Retina items): on a DPR-2 screen the Claude panel and bottom terminal drew at 2x and
// clipped. r4 could not reproduce it on a real HiDPI path (only CDP-emulated DPR after load): when the
// devicePixelRatio changes without a CSS resize, terminals keep the grid fitted for the old scale.
// The app now refits on a DPR change; the real-app probe re-checks both scale paths.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const contrib = fs.readFileSync(path.join(__dirname, '../src/browser/home-contribution.ts'), 'utf8');

test('a devicePixelRatio change refits the workbench (terminals included)', () => {
    assert.match(contrib, /matchMedia\(`\(resolution: \$\{window\.devicePixelRatio\}dppx\)`\)/, 'watches the current DPR');
    assert.match(contrib, /dispatchEvent\(new Event\('resize'\)\)/, 'a DPR change becomes a resize the terminals refit on');
});
