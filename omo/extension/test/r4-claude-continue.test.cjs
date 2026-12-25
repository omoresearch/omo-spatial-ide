// r4 (personas n1 + s1, ~5 min lost): the Claude panel conversation was gone after an app restart.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '../src/browser/claude-panel.tsx'), 'utf8');

function load() { // claude-panel.tsx pulls in Theia; test its pure helpers from the compiled file in isolation.
    const lib = fs.readFileSync(path.join(__dirname, '../lib/browser/claude-panel.js'), 'utf8');
    const pick = name => { const i = lib.indexOf(`function ${name}(`); assert.ok(i >= 0, name); let d = 0, j = lib.indexOf('{', i); for (; j < lib.length; j++) { if (lib[j] === '{') d++; else if (lib[j] === '}' && --d === 0) break; } return lib.slice(i, j + 1); };
    // eslint-disable-next-line no-new-func
    return new Function(`const LAST_KEY = 'omo.claude.last:'; const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/; ${pick('safeLocal')} ${pick('markLastConversation')} ${pick('lastConversation')} ${pick('hasLastConversation')} ${pick('claudeArgs')} return { markLastConversation, lastConversation, hasLastConversation, claudeArgs };`)();
}
const ID = '11111111-2222-4333-8444-555555555555';

test('the panel remembers ITS OWN Claude session id per project (not a folder-wide "newest conversation")', () => {
    const h = load(), mem = new Map(), store = { setItem: (k, v) => mem.set(k, v), getItem: k => mem.get(k) ?? null };
    assert.equal(h.hasLastConversation('file:///p/a', store), false);
    h.markLastConversation('file:///p/a', ID, store);
    assert.equal(h.lastConversation('file:///p/a', store), ID);
    assert.equal(h.lastConversation('file:///p/b', store), undefined);
    h.markLastConversation('file:///p/c', 'not-a-uuid; rm -rf', store);
    assert.equal(h.lastConversation('file:///p/c', store), undefined, 'only a uuid is stored or used');
    mem.set('omo.claude.last:file:///p/d', '--dangerous'); assert.equal(h.lastConversation('file:///p/d', store), undefined);
});

test('a new conversation gets --session-id <own id> after the mode; Continue is `--resume <id>` with no question and no mode', () => {
    const h = load();
    assert.deepEqual(h.claudeArgs(['--permission-mode', 'manual'], 'hi', { id: ID, resume: false }), ['--permission-mode', 'manual', '--session-id', ID, 'hi']);
    assert.deepEqual(h.claudeArgs(['--permission-mode', 'manual'], '', { id: ID, resume: true }), ['--resume', ID]);
    assert.deepEqual(h.claudeArgs(['--permission-mode', 'manual'], 'hi', { id: ID, resume: true }), ['--resume', ID]);
    assert.ok(!src.includes("'--continue'"), 'never --continue (it can pick a desk agent\'s live conversation)');
});

test('the panel terminal re-attaches on a page reload (not transient, kind not "user") and is dropped when the re-attach fails', () => {
    assert.match(src, /export const CLAUDE_TERMINAL_KIND = 'omo-claude';/);
    assert.match(src, /destroyTermOnClose: true, useServerTitle: false, kind: CLAUDE_TERMINAL_KIND,/);
    assert.doesNotMatch(src, /isTransient: true/);
    assert.match(src, /if \(this\.attachFailed\.has\(restored\) \|\| !await reattached\(restored\)\) \{ if \(!restored\.isDisposed\) restored\.dispose\(\); return; \}/);
});

// look7 K120: the id is -1 while the terminal re-attaches; that was taken for a failure and a live Claude was dropped
test('a restored panel terminal is kept while it re-attaches, and dropped only on a failure or no answer', async () => {
    const lib = fs.readFileSync(path.join(__dirname, '../lib/browser/claude-panel.js'), 'utf8'), i = lib.indexOf('function reattached('); assert.ok(i >= 0);
    let d = 0, j = lib.indexOf('{', i); for (; j < lib.length; j++) { if (lib[j] === '{') d++; else if (lib[j] === '}' && --d === 0) break; }
    // eslint-disable-next-line no-new-func
    const reattached = new Function(`${lib.slice(i, j + 1)} return reattached;`)();
    const term = id => { const on = {}, t = { terminalId: id, on }; for (const k of ['onDidOpen', 'onDidOpenFailure', 'onDidDispose']) t[k] = f => { on[k] = f; return { dispose() { delete on[k]; } }; }; return t; };
    assert.equal(await reattached(term(4)), true);
    let t = term(-1), p = reattached(t, 500); t.terminalId = 4; t.on.onDidOpen(); assert.equal(await p, true); assert.deepEqual(t.on, {}, 'listeners removed');
    t = term(-1); p = reattached(t, 500); t.on.onDidOpenFailure(); assert.equal(await p, false);
    t = term(-1); p = reattached(t, 500); t.on.onDidDispose(); assert.equal(await p, false);
    assert.equal(await reattached(term(-1), 20), false);
});

test('the launcher offers "Continue it" only on a click; the panel marks the project when Claude starts', () => {
    assert.match(src, /data-testid="claude-continue" disabled=\{this\.starting\} onClick=\{\(\) => this\.onContinue\(\)\}/);
    assert.match(src, /this\.launcher\.onContinue = \(\) => \{ void this\.start\('', true\); \}/);
    const start = src.slice(src.indexOf('async start('));
    assert.match(start, /await widget\.start\(\); \} catch \(error\) \{ widget\.dispose\(\); throw error; \}\n\s+markLastConversation\(root\.toString\(\), session\.id\);/);
    const reveal = src.slice(src.indexOf('async reveal('), src.indexOf('async start('));
    assert.doesNotMatch(reveal, /newTerminal|start\(/, 'revealing still starts nothing');
});


test('the seated desk opens its bottom terminal in the bottom panel itself, not after the last used (maybe discarded) terminal', () => {
    const seat = fs.readFileSync(path.join(__dirname, '../src/browser/seat-service.ts'), 'utf8');
    assert.match(seat, /if \(!this\.shell\.getWidgets\('bottom'\)\.length\) await this\.openBottomTerminal\(\)\.catch\(\(\) => run\('terminal:new'\)\);/);
    const desk = seat.slice(seat.indexOf('async openDesk('));
    assert.ok(desk.indexOf("await this.appState.reachedState('initialized_layout')") < desk.indexOf("getWidgets('bottom')"), 'waits for the restored layout before adding a terminal');
    assert.match(seat, /this\.shell\.addWidget\(t, \{ area: 'bottom' \}\);\n\s+await this\.shell\.revealWidget\(t\.id\);\n\s+await t\.start\(\);/);
});
