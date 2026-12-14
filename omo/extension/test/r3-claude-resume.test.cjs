// r3 quit reason 2 (persona A): Claude lost after every app restart. The desk bar offers Resume for a stopped agent tab,
// the confirm says the history comes back, and the host starts Claude through the session fallback wrapper.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const OMO = path.join(__dirname, '..', '..');
const read = f => fs.readFileSync(path.join(OMO, f), 'utf8');

test('the desk tab bar shows Resume for an interrupted or exited agent tab, through the confirmed revive', () => {
    const strip = read('extension/src/browser/runtime-console-strip.tsx');
    const fn = strip.slice(strip.indexOf('export function FocusTabs'), strip.indexOf('export function RuntimeConsoleStrip'));
    assert.match(fn, /t\.kind !== 'shell' && \(t\.state === 'interrupted' \|\| t\.state === 'exited'\)/);
    assert.match(fn, /data-testid=\{`focus-revive-\$\{t\.id\}`\}/);
    assert.match(fn, /onClick=\{\(\) => controller\?\.requestRevive\(t\.id\)\}/, 'goes through requestRevive (confirmation), never a direct start');
});

test('the revive confirm and the interrupted desk text say Claude comes back with its history', () => {
    const c = read('extension/src/browser/runtime-console-controller.ts');
    assert.match(c, /opens this tab’s conversation with its history/);
    assert.match(c, /Press Resume on the desk bar/);
});

test('the host starts every Claude tab through claude_session.sh and ships it', () => {
    const host = read('runtime/omo_spatial_host.py');
    assert.match(host, /CLAUDE_SESSION_WRAPPER = os\.path\.join\(HERE, "claude_session\.sh"\)/);
    assert.match(host, /if tab\.get\("kind"\) == "claude" and ob\.find_agent\("claude"\):/);
    assert.match(host, /OMO_CLAUDE_REAL_BIN=/);
    assert.match(read('scripts/package-release.cjs'), /'runtime\/claude_session\.sh'/);
    const st = fs.statSync(path.join(OMO, 'runtime/claude_session.sh'));
    assert.ok(st.mode & 0o111, 'wrapper is executable');
});
