// r3: polish bugs from the round-2 bug hunt, highest minutes lost first (personas C, D, E).
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const agent = require('../lib/common/omo-agent.js');
const src = f => fs.readFileSync(path.join(__dirname, '../src/browser', f), 'utf8');

test('after a restart that ended running commands, "Since you left" says so (persona D: "nothing changed · 12 desks still open")', () => {
    const snap = busy => ({ desks: [1, 2, 3].map(i => ({ id: `d${i}`, phase: 'live', tabs: [{ name: 'Shell', kind: 'shell', busy }] })) });
    const before = agent.returnRecord(snap(true), id => id, 0), after = agent.returnRecord(snap(false), id => id, 120000);
    const line = agent.sinceYouLeft(before, after);
    assert.doesNotMatch(line, /nothing changed/);
    assert.match(line, /3 desks no longer running their command \(ended or restarted; nothing was re-run\)/);
    // an agent desk that was working and is idle now still says finished (review r3)
    const ag = (status, busy) => ({ desks: [{ id: 'a', phase: 'live', tabs: [{ name: 'Claude', kind: 'claude', status, busy }] }] });
    assert.match(agent.sinceYouLeft(agent.returnRecord(ag('working', true), id => id, 0), agent.returnRecord(ag('idle', false), id => id, 120000)), /1 desk finished/);
    // still running: nothing changed (no false alarm)
    assert.match(agent.sinceYouLeft(before, agent.returnRecord(snap(true), id => id, 120000)), /nothing changed/);
});

test('onboarding: Enter starts from anywhere on the welcome, as it says (persona C)', () => {
    const s = src('first-minute.tsx');
    assert.match(s, /if \(scene !== 'welcome'\) return;[^]*e\.key !== 'Enter'[^]*setScene\('seed'\)/);
    assert.match(s, /window\.addEventListener\('keydown', key, true\)/);
});

test('build mode: a successful place says Placed, not a red "Too close to" (persona D)', () => {
    const s = src('build-mode.ts');
    assert.match(s, /this\.justPlaced = \{ title: entityTitle\(g\.entity\), at: g\.entity\.transform \}/);
    assert.match(s, /return `Placed \$\{placed\.title\} · Aim somewhere free to place another · Apply when ready`/);
    assert.match(src('world-builder-panel.tsx'), /\/\^Placed \/\.test\(s\.hint\) \? s\.hint/);
});

test('a generated world preview closes the build mode it opened after Apply / Discard (persona E: first desk click selected it for Delete)', () => {
    const w = src('omo-world-widget.tsx'), b = src('build-mode.ts');
    assert.match(w, /if \(!this\.buildMode\.active\) \{ this\.buildMode\.enter\(\); this\.buildForPreview = true; \}/);
    assert.match(w, /this\.buildMode\.settled = \(\) => this\.settlePreviewBuild\(\)/);
    assert.match(b, /if \(result\.ok\) this\.settled\?\.\(\)/);
    assert.match(b, /The world is as it was\.'\); this\.settled\?\.\(\); \}/);
});

test('removed-desk and scene hints do not sound like lost work and clear themselves (persona E)', () => {
    const w = src('omo-world-widget.tsx');
    assert.doesNotMatch(w, /desks were`\} removed from this world/);
    assert.match(w, /Nothing was lost: /);
    assert.match(w, /onMessage=\{text=>\{this\.feedback=text;this\.note\(text\);[^}]*window\.setTimeout/);
    // r3 re-run (persona E): immersive hides the footer, so the note also floats in the view; the removed-desk one is sticky
    assert.match(w, /data-testid="view-note"/);
    assert.match(w, /this\.note\(this\.feedback, 9000, true\)/);
});
