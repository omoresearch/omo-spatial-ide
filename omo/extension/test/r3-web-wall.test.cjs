// r3 quit reason 6 (persona C: "I would not trust the web wall"): the address box works, pages load, errors are shown.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const strip = require('../lib/browser/web-surface-strip.js');

test('a page that did not load says why in plain words', () => {
    assert.equal(strip.pageErrorText('net::ERR_NAME_NOT_RESOLVED at https://nope.invalid/', 'https://nope.invalid/'), 'Could not find nope.invalid. Check the address.');
    assert.equal(strip.pageErrorText('net::ERR_CONNECTION_REFUSED at http://localhost:3999/', 'http://localhost:3999/'), 'Nothing is answering at localhost:3999. Is the server running?');
    assert.equal(strip.pageErrorText('HTTP 404 Not Found', 'http://127.0.0.1:8080/x'), '127.0.0.1:8080 answered 404 Not Found.');
    // persona A r3: the shown page is still github.com, the failed address is 127.0.0.1:3999 -> name the failed one
    assert.equal(strip.pageErrorText('net::ERR_CONNECTION_REFUSED at http://127.0.0.1:3999/', 'https://github.com/'), 'Nothing is answering at 127.0.0.1:3999. Is the server running?');
    assert.match(strip.pageErrorText('Navigation timeout: https://slow.example did not load within 15000 ms', 'https://slow.example/'), /did not load in time/);
});

test('the address box says what is wrong before anything loads; good addresses pass', () => {
    assert.equal(strip.addressProblem('localhost:3000'), '');
    assert.equal(strip.addressProblem('example.com'), '');
    assert.match(strip.addressProblem('file:///etc/passwd'), /not allowed/);
    assert.match(strip.addressProblem('two words'), /whitespace/);
    assert.match(strip.addressProblem('javascript:alert(1)'), /Try localhost:3000/);
});

test('the strip shows the page error and does not call a failed page live', () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/browser/web-surface-strip.tsx'), 'utf8');
    assert.match(src, /data-testid="web-page-error"/);
    assert.match(src, /props\.state\.surface\?\.error && !props\.state\.surface\.loading && props\.state\.phase !== 'checking' \? 'Page did not load'/);
    assert.match(fs.readFileSync(path.join(__dirname, '../src/browser/web-surface-controller.ts'), 'utf8'), /next\.error && !next\.loading \? \{ surface: next, frame: undefined, phase: 'live' \}/);
    assert.match(src, /data-testid="web-address-error"/);
    assert.ok(!/Esc to walk/.test(src));
});
