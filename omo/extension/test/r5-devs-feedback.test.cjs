// r5 (Kaviru, for the 10 real developers invited 15 Dec): a first-run "what to try" hint inside the app,
// Help > Send feedback that opens a prefilled email (version + OS, nothing sent automatically), and a sample
// button that says what it creates (persona n1 opened hello-omo expecting the listed project).
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const logic = require('../lib/browser/home-logic.js');
const homeScreen = fs.readFileSync(path.join(__dirname, '../src/browser/home-screen.tsx'), 'utf8');
const contrib = fs.readFileSync(path.join(__dirname, '../src/browser/home-contribution.ts'), 'utf8');
const proto = fs.readFileSync(path.join(__dirname, '../src/common/home-protocol.ts'), 'utf8');
const node = fs.readFileSync(path.join(__dirname, '../src/node/home-service.ts'), 'utf8');

test('feedbackMailto prefills support@omo.space with the app version and OS; nothing is sent by the app', () => {
    const url = logic.feedbackMailto('0.14.0-test1', 'darwin arm64');
    assert.ok(url.startsWith('mailto:support@omo.space?subject='), url);
    const decoded = decodeURIComponent(url);
    assert.match(decoded, /0\.14\.0-test1/);
    assert.match(decoded, /darwin arm64/);
    assert.match(decoded, /What happened:/);
});

test('Help > Send feedback opens that mailto, and the backend reports app version + platform', () => {
    assert.match(contrib, /SEND_FEEDBACK_COMMAND/);
    assert.match(contrib, /CommonMenus\.HELP/, 'the command sits in the Help menu');
    assert.match(contrib, /feedbackMailto\(/, 'the handler builds the prefilled email');
    assert.match(contrib, /window\.open\(/, 'the person\u2019s own mail app sends it');
    assert.match(proto, /appVersion: string;/);
    assert.match(proto, /appPlatform: string;/);
    assert.match(node, /appVersion/, 'the backend stamps the version it runs');
});

test('the packaging stamps the release version into the payload package.json the app reads', () => {
    const pkg = fs.readFileSync(path.join(__dirname, '../../scripts/package-release.cjs'), 'utf8');
    assert.match(pkg, /path\.join\('browser-app', 'package\.json'\)/, 'the staged browser-app/package.json is rewritten with the release version (the bundled backend reads it)');
    assert.match(pkg, /'package\.json', path\.join\('browser-app', 'package\.json'\)/, 'both payload layouts are stamped');
    const { parseArgs } = require('../../scripts/package-release.cjs');
    assert.equal(parseArgs(['out', '--version', '0.14.0-test1']).version, '0.14.0-test1');
    assert.equal(parseArgs(['out']).version, undefined, 'no --version: package.json version as before');
    assert.throws(() => parseArgs(['out', '--version', '../evil']), /Invalid --version/);
    const yml = fs.readFileSync(path.join(__dirname, '../../../.github/workflows/omo-macos-release.yml'), 'utf8');
    assert.match(yml, /--version "\$VER"/, 'the workflow passes the release tag version to the packager');
});

test('home screen: what to try in 5 minutes, and the sample button names what it makes', () => {
    assert.match(homeScreen, /data-testid="home-what-to-try"/);
    assert.match(homeScreen, /first 5 minutes/i);
    assert.match(homeScreen, /hello-omo/, 'the sample button says it creates hello-omo');
    assert.match(homeScreen, /hello\.py/);
});
