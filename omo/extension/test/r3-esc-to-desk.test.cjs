// r3 quit reason 1 (persona A): Esc must reach vi / Claude / any TUI at a focused desk; leaving the desk is a different, documented key.
const test = require('node:test'), assert = require('node:assert/strict'), THREE = require('three');
const fs = require('node:fs'), path = require('node:path');
const { FirstPersonControls } = require('../lib/browser/first-person-controls.js');
class Canvas extends EventTarget { constructor() { super(); this.dataset = {}; } focus() {} setPointerCapture() {} getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600 }; } }
function rig(store = {}) {
    const oldWin = global.window, oldLs = global.localStorage;
    global.window = new EventTarget();
    global.localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
    const canvas = new Canvas(), input = [], messages = [];
    const c = new FirstPersonControls(canvas, new THREE.PerspectiveCamera(), () => 'terminal', t => input.push(t), m => messages.push(m));
    c.setEnabled(true);
    return { c, canvas, input, messages, close() { c.dispose(); if (oldWin === undefined) delete global.window; else global.window = oldWin; if (oldLs === undefined) delete global.localStorage; else global.localStorage = oldLs; } };
}
function key(r, k, props = {}) {
    const e = new Event('keydown', { cancelable: true });
    Object.defineProperties(e, { target: { value: r.canvas }, key: { value: k }, code: { value: props.code ?? '' }, ...Object.fromEntries(Object.entries(props).filter(([n]) => n !== 'code').map(([n, v]) => [n, { value: v }])) });
    global.window.dispatchEvent(e); return e;
}
const SCREEN = { id: 'terminal', center: { x: 0, y: 1.2, z: -2 }, normal: { x: 0, z: 1 }, width: 1, height: 0.6 };

test('Esc while typing on a desk is sent to the terminal (vi insert mode, Claude "esc to interrupt") and does not walk away', () => {
    const r = rig();
    try {
        r.c.attach(SCREEN); r.c.focusTerminal(); r.input.length = 0;
        const e = key(r, 'Escape');
        assert.equal(e.defaultPrevented, true);
        assert.deepEqual(r.input, ['\x1b']);
        assert.equal(r.c.typing, true, 'still typing on the desk');
        assert.notEqual(r.c.focus.phase, 'returning', 'did not walk away');
    } finally { r.close(); }
});

test('Ctrl+[ is the terminal ESC too', () => {
    const r = rig();
    try { r.c.focusTerminal(); r.input.length = 0; key(r, '[', { ctrlKey: true, code: 'BracketLeft' }); assert.deepEqual(r.input, ['\x1b']); } finally { r.close(); }
});

test('Esc in full screen also goes to the program (full screen stays)', () => {
    const r = rig();
    try {
        r.c.attach(SCREEN); r.c.focusTerminal();
        // finish the flight so the phase is attached
        r.c.focusState = { ...r.c.focus, phase: 'attached' }; r.c.setFull(true); r.input.length = 0;
        key(r, 'Escape');
        assert.deepEqual(r.input, ['\x1b']);
        assert.equal(r.c.focus.full, true);
    } finally { r.close(); }
});

test('Ctrl+Shift+L and Alt+Shift+L leave the desk (one step at a time) and send nothing', () => {
    for (const chord of [{ ctrlKey: true, shiftKey: true }, { altKey: true, shiftKey: true }]) {
        const r = rig();
        try {
            r.c.attach(SCREEN); r.c.focusState = { ...r.c.focus, phase: 'attached' }; r.c.focusTerminal(); r.c.setFull(true); r.input.length = 0;
            key(r, 'L', { ...chord, code: 'KeyL' });
            assert.equal(r.c.focus.full, false, 'first: leave full screen');
            key(r, 'L', { ...chord, code: 'KeyL' });
            assert.equal(r.c.focus.phase, 'returning', 'second: walk away');
            assert.equal(r.c.typing, false);
            assert.deepEqual(r.input, []);
        } finally { r.close(); }
    }
});

test('Ctrl+Shift+L leaves the desk even when a desk-bar button has the focus (review r3), never from a text field', () => {
    const r = rig();
    try {
        r.c.attach(SCREEN); r.c.focusState = { ...r.c.focus, phase: 'attached' };
        const fire = target => { const e = new Event('keydown', { cancelable: true }); Object.defineProperties(e, { target: { value: target }, key: { value: 'L' }, code: { value: 'KeyL' }, ctrlKey: { value: true }, shiftKey: { value: true }, altKey: { value: false }, metaKey: { value: false } }); global.window.dispatchEvent(e); };
        fire({ tagName: 'INPUT', isContentEditable: false });
        assert.equal(r.c.focus.phase, 'attached', 'typing in a field: not taken');
        fire({ tagName: 'BUTTON', isContentEditable: false });
        assert.equal(r.c.focus.phase, 'returning');
    } finally { r.close(); }
});

test('Ctrl+Shift+L while typing on an unattached monitor stops typing', () => {
    const r = rig();
    try { r.c.focusTerminal(); r.input.length = 0; key(r, 'L', { ctrlKey: true, shiftKey: true, code: 'KeyL' }); assert.equal(r.c.typing, false); assert.deepEqual(r.input, []); } finally { r.close(); }
});

test('Esc when not typing (walking) still releases things and never sends input', () => {
    const r = rig();
    try { key(r, 'Escape'); assert.deepEqual(r.input, []); } finally { r.close(); }
});

test('the desk "More" menu: Esc closes only the menu, the desk keeps the keys', () => {
    const r = rig();
    const oldDoc = global.document; let closed = 0;
    global.document = { querySelector: s => (s.includes('focus-more-menu') ? {} : null), activeElement: null };
    global.window.addEventListener('omo:focus-menu-close', () => closed++);
    try {
        r.c.attach(SCREEN); r.c.focusTerminal(); r.input.length = 0;
        key(r, 'Escape');
        assert.equal(closed, 1); assert.deepEqual(r.input, []); assert.equal(r.c.typing, true); assert.notEqual(r.c.focus.phase, 'returning');
    } finally { if (oldDoc === undefined) delete global.document; else global.document = oldDoc; r.close(); }
});

test('legacy opt-out omo.escLeaves=1 keeps the old Esc = walk away', () => {
    const r = rig({ 'omo.escLeaves': '1' });
    try { r.c.attach(SCREEN); r.c.focusTerminal(); r.input.length = 0; key(r, 'Escape'); assert.deepEqual(r.input, []); assert.equal(r.c.focus.phase, 'returning'); } finally { r.close(); }
});

test('the hints, key sheet, coach mark and Walk button name the leave key, not Esc', () => {
    const SRC = path.join(__dirname, '..', 'src', 'browser');
    const read = f => fs.readFileSync(path.join(SRC, f), 'utf8');
    const controls = read('first-person-controls.ts');
    assert.ok(!/Esc to walk/.test(controls), 'no "Esc to walk" hint');
    assert.match(controls, /Ctrl\+Shift\+L/);
    const sheet = read('shortcuts-sheet.tsx');
    assert.match(sheet, /\['Ctrl', 'Shift', 'L'\]/);
    assert.match(sheet, /Esc[^\n]*goes to the program/i);
    assert.ok(!/Esc goes back, one step at a time/.test(read('coach-mark.tsx')));
    assert.match(read('focus-overlay.tsx'), /Walk away \(Ctrl\+Shift\+L\)/);
});
