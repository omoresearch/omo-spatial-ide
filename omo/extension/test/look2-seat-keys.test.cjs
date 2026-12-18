'use strict';
// look2 (Kaviru, 19 Dec 2026): sit/stand must never leave the keys in a dead place (persona E, look1 bug hunt).
//   - "Sit back down (Alt+Shift+D) does not return focus to the editor you left; keys typed go nowhere."
//   - "Sitting down while attached to a busy desk monitor: keys go to the Explorer tree filter, canvas still says
//      typing=true" (the desk kept the keys behind the IDE).
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const src = f => fs.readFileSync(path.join(__dirname, '../src/browser', f), 'utf8');

test('sitting down hands the keys back to the code you left (the last file tab), not the file tree', () => {
    const s = src('seat-service.ts');
    assert.match(s, /focusCode\(/, 'a focusCode step runs after sitting');
    const apply = s.slice(s.indexOf('private apply('), s.indexOf('/** Files left, a terminal below'));
    assert.match(apply, /focusCode/, 'apply(true) gives the keys to the code');
    const fc = s.slice(s.indexOf('focusCode('));
    assert.match(fc, /lastMainId/, 'the tab you had in front');
    assert.match(fc, /activateWidget/, 'activateWidget gives it the keys (Theia focuses the editor)');
});

test('sitting down while attached to a desk monitor detaches it first (the desk never keeps the keys behind the IDE)', () => {
    const w = src('omo-world-widget.tsx');
    assert.match(w, /seat\.onDidChange\(/, 'the world listens to sit/stand');
    const hook = w.slice(w.indexOf('seat.onDidChange('), w.indexOf('seat.onDidChange(') + 400);
    assert.match(hook, /focusMode\.controls\?\.attached/);
    assert.match(hook, /detach\(\)|exit\(\)/);
});

// persona E: "Ctrl+K > Open starter world: Bright hall while seated opens the World Builder preview invisibly behind the
// IDE" — the 19-change preview and its Apply button were behind the workbench, so the command looked like it did nothing.
test('opening a starter world while seated stands you up, so the preview and Apply are in front', () => {
    const w = src('omo-world-widget.tsx');
    const fn = w.slice(w.indexOf('private openStarterWorld'), w.indexOf('private closePalette'));
    assert.match(fn, /seat\.seated/);
    assert.match(fn, /seat\.stand\(/);
});

// persona E: "Esc does not leave the web wall address field; WASD then types into the URL (focus trap)".
test('web wall address box: Esc or Ctrl+Shift+L leaves it, and Go hands the keys back to the world', () => {
    const w = src('web-surface-strip.tsx');
    assert.match(w, /onKeyDown=\{event => \{ if \(isLeaveAddressKey\(event\)\)/);
    assert.match(w, /void props\.controller\?\.open\(url\); leaveAddressBox\(/);
    const m = require('../lib/browser/web-surface-strip.js');
    const k = (o) => ({ key: '', code: '', ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...o });
    assert.equal(m.isLeaveAddressKey(k({ key: 'Escape' })), true);
    assert.equal(m.isLeaveAddressKey(k({ code: 'KeyL', key: 'L', ctrlKey: true, shiftKey: true })), true);
    assert.equal(m.isLeaveAddressKey(k({ code: 'KeyL', key: 'l' })), false, 'typing an l stays in the box');
});

// persona B: the bell's "Go to desk" for Desk 1 in the Bright hall put you at (-3.30, 0.90): the classic room's desk spot,
// 13 m from Desk 1. After "Walk away" you were lost in the hall.
test('bell "Go to desk" stands you in front of THAT desk in any world (placePose), the layout spot only for the classic room', () => {
    const h = src('hud-peers.ts');
    const fn = h.slice(h.indexOf('jumpToDesk('), h.indexOf('follow(id'));
    assert.match(fn, /currentWorld/);
    assert.match(fn, /placePose\(ent, world\)/);
    const { placePose } = require('../lib/common/omo-agent.js');
    const { starterWorld } = require('../lib/common/starter-worlds.js');
    const w = starterWorld('office-hall'), d1 = w.entities.find(e => e.id === 'terminal');
    const p = placePose(d1, w);
    assert.ok(Math.hypot(p.x - d1.transform.x, p.z - d1.transform.z) < 2.5, `stand ${p.x},${p.z} is at Desk 1 (${d1.transform.x},${d1.transform.z})`);
});

// persona D: "Leaving Shape teleports you back to the hall arrival point (0,18.4), losing where you were" — walk mode
// re-creates the scene, which arrives at the kit's entrance.
test('closing Shape puts you back where you stood (same floor), not at the entrance', () => {
    const s = src('shape-mode.tsx');
    assert.match(s, /poseBefore\.current = nav === 'walk'/);
    assert.match(s, /sc\.standAt\(back\.pose\)/);
});

// persona E: "Esc does not close the Agents (bell) popover; neither does clicking the world".
test('the Agents popover closes on Esc and on a click outside it', () => {
    const h = src('hud-overlay.tsx');
    assert.match(h, /if \(e\.key === 'Escape'\) \{[^}]*setOpen\(false\)/);
    assert.match(h, /closest\?\.\('\.omo-hud-notices'\)\) setOpen\(false\)/);
});

// persona E: "G (bring panels back) leaves the world as a 605x25px sliver ... while walking keys still drive it".
test('standing with a project, G ("panels back") sits you at your desk instead of squeezing the world', () => {
    const s = src('seat-service.ts');
    assert.match(s, /this\.immersive\.mode\.subscribe\(/);
    assert.match(s, /!this\.immersive\.mode\.enabled && !this\.sitting\) \{ this\.sitting = true; try \{ this\.sit\(\); \}/);
});
