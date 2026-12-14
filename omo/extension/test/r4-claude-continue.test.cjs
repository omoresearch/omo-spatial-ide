// r4 (personas n1 + s1, ~5 min lost): the Claude panel conversation was gone after an app restart.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '../src/browser/claude-panel.tsx'), 'utf8');

function load() { // claude-panel.tsx pulls in Theia; test its three pure helpers from the compiled file in isolation.
    const lib = fs.readFileSync(path.join(__dirname, '../lib/browser/claude-panel.js'), 'utf8');
    const pick = name => { const i = lib.indexOf(`function ${name}(`); assert.ok(i >= 0, name); let d = 0, j = lib.indexOf('{', i); for (; j < lib.length; j++) { if (lib[j] === '{') d++; else if (lib[j] === '}' && --d === 0) break; } return lib.slice(i, j + 1); };
    // eslint-disable-next-line no-new-func
    return new Function(`const LAST_KEY = 'omo.claude.last:'; ${pick('safeLocal')} ${pick('markLastConversation')} ${pick('hasLastConversation')} ${pick('claudeArgs')} return { markLastConversation, hasLastConversation, claudeArgs };`)();
}

test('after Claude was started in a project, the launcher knows a conversation exists there (and only there)', () => {
    const h = load(), mem = new Map(), store = { setItem: (k, v) => mem.set(k, v), getItem: k => mem.get(k) ?? null };
    assert.equal(h.hasLastConversation('file:///p/a', store), false);
    h.markLastConversation('file:///p/a', store);
    assert.equal(h.hasLastConversation('file:///p/a', store), true);
    assert.equal(h.hasLastConversation('file:///p/b', store), false);
    assert.equal(h.hasLastConversation(undefined, store), false);
    assert.deepEqual([...mem.values()].every(v => /^\d+$/.test(v)), true, 'only a time is stored, never the conversation');
});

test('Continue starts `claude <mode> --continue`, never with a question; Ask keeps the question as the first prompt', () => {
    const h = load();
    assert.deepEqual(h.claudeArgs(['--permission-mode', 'manual'], '', true), ['--permission-mode', 'manual', '--continue']);
    assert.deepEqual(h.claudeArgs(['--permission-mode', 'manual'], 'hi', true), ['--permission-mode', 'manual', '--continue']);
    assert.deepEqual(h.claudeArgs(['--permission-mode', 'manual'], 'hi', false), ['--permission-mode', 'manual', 'hi']);
    assert.deepEqual(h.claudeArgs(undefined, '', false), []);
});

test('the launcher offers "Continue it" only on a click; the panel marks the project when Claude starts', () => {
    assert.match(src, /data-testid="claude-continue" disabled=\{this\.starting\} onClick=\{\(\) => this\.onContinue\(\)\}/);
    assert.match(src, /this\.launcher\.onContinue = \(\) => \{ void this\.start\('', true\); \}/);
    const start = src.slice(src.indexOf('async start('));
    assert.match(start, /await widget\.start\(\);\n\s+markLastConversation\(root\.toString\(\)\);/);
    const reveal = src.slice(src.indexOf('async reveal('), src.indexOf('async start('));
    assert.doesNotMatch(reveal, /newTerminal|start\(/, 'revealing still starts nothing');
});

test('the panel terminal is transient: a restart never re-runs the old question in a new Claude (persona s1)', () => {
    assert.match(src, /id: CLAUDE_TERMINAL_ID, title: 'Claude', cwd: root\.toString\(\), destroyTermOnClose: true, useServerTitle: false, isTransient: true,/);
});

test('the seated desk opens its bottom terminal in the bottom panel itself, not after the last used (maybe discarded) terminal', () => {
    const seat = fs.readFileSync(path.join(__dirname, '../src/browser/seat-service.ts'), 'utf8');
    assert.match(seat, /if \(!this\.shell\.getWidgets\('bottom'\)\.length\) await this\.openBottomTerminal\(\)\.catch\(\(\) => run\('terminal:new'\)\);/);
    const desk = seat.slice(seat.indexOf('async openDesk('));
    assert.ok(desk.indexOf("await this.appState.reachedState('initialized_layout')") < desk.indexOf("getWidgets('bottom')"), 'waits for the restored layout before adding a terminal');
    assert.match(seat, /this\.shell\.addWidget\(t, \{ area: 'bottom' \}\);\n\s+await this\.shell\.revealWidget\(t\.id\);\n\s+await t\.start\(\);/);
});
