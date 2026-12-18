// agent-devs fix 2: letters typed while no screen/text box has the keys must not fire world commands.
// User test (Omo IDE agent devs, 10 Dec 2026): "vmstat 1" typed during a desk hop opened Shape; letters of a chat
// line opened the admin planner / build mode. A single deliberate key press after a pause must keep working.
const test = require('node:test');
const assert = require('node:assert/strict');
const THREE = require('three');
const path = require('node:path');
const lib = p => path.resolve(__dirname, '../lib/browser', p);
class Canvas extends EventTarget { constructor() { super(); this.dataset = {}; } focus() {} }
function key(target, k, at, extra = {}) {
    const e = new Event('keydown', { cancelable: true });
    Object.defineProperties(e, { key: { value: k }, code: { value: /^[a-z]$/i.test(k) ? `Key${k.toUpperCase()}` : k === ' ' ? 'Space' : k }, timeStamp: { value: at },
        target: { value: target }, ctrlKey: { value: !!extra.ctrl }, shiftKey: { value: !!extra.shift }, altKey: { value: false }, metaKey: { value: false }, repeat: { value: false } });
    global.window.dispatchEvent(e); return e;
}
function typeText(target, text, start, gap = 60) { let t = start; for (const ch of text) { key(target, ch, t); t += gap; } return t; }
function fresh() {
    for (const m of ['key-burst.js', 'admin-controller.js', 'shape-store.js', 'first-person-controls.js']) delete require.cache[lib(m)];
    const old = global.window, oldDoc = global.document; global.window = new EventTarget();
    const canvas = new Canvas(); global.document = Object.assign(new EventTarget(), { activeElement: canvas, body: { classList: { toggle() {} } }, exitPointerLock() {}, pointerLockElement: null });
    return { canvas, restore() { if (old === undefined) delete global.window; else global.window = old; if (oldDoc === undefined) delete global.document; else global.document = oldDoc; } };
}

test('the burst rule: a key after two quick typed characters is typing; a lone key after a pause is a command', () => {
    const f = fresh(); try {
        const { inTypingBurst, resetKeyBurst } = require(lib('key-burst.js')); resetKeyBurst();
        const ev = (k, at) => { const e = new Event('keydown'); Object.defineProperties(e, { key: { value: k }, timeStamp: { value: at }, ctrlKey: { value: false }, metaKey: { value: false }, altKey: { value: false }, repeat: { value: false } }); return e; };
        assert.equal(inTypingBurst(ev('h', 1000)), false, 'first key is a command');
        assert.equal(inTypingBurst(ev('x', 5000)), false);
        assert.equal(inTypingBurst(ev('y', 5080)), false, 'two keys are not yet a burst');
        assert.equal(inTypingBurst(ev(' ', 5160)), true, 'third quick key is typing');
        assert.equal(inTypingBurst(ev('Enter', 5240)), true, 'the Enter ending typed text is typing');
        assert.equal(inTypingBurst(ev('h', 9000)), false, 'after a pause a single key is a command again');
    } finally { f.restore(); }
});

test('Space typed inside "vmstat 1" does not open Shape; a lone Space still does', () => {
    const f = fresh(); try {
        const { setShapeKeyHandler } = require(lib('shape-store.js'));
        let opened = 0; setShapeKeyHandler(e => { if (e.key !== ' ') return false; opened++; return true; });
        typeText(f.canvas, 'vmstat 1', 1000);
        assert.equal(opened, 0, 'Shape opened from a typed command');
        key(f.canvas, ' ', 9000);
        assert.equal(opened, 1, 'a deliberate Space must still open Shape');
        setShapeKeyHandler(undefined);
    } finally { f.restore(); }
});

test('an h inside typed text does not open the admin planner; a lone H still does', () => {
    const f = fresh(); try {
        const { bindAdminKeys, ADMIN_TOGGLE_EVENT } = require(lib('admin-controller.js'));
        let toggles = 0; global.window.addEventListener(ADMIN_TOGGLE_EVENT, () => toggles++);
        const off = bindAdminKeys(() => true, () => true);
        typeText(f.canvas, 'git push', 1000);
        assert.equal(toggles, 0, 'admin planner opened from typed text');
        key(f.canvas, 'h', 9000);
        assert.equal(toggles, 1);
        off();
    } finally { f.restore(); }
});

test('walking: command letters inside typed text are dropped with one message; WASD and a lone key still work', () => {
    const f = fresh(); try {
        const { FirstPersonControls } = require(lib('first-person-controls.js'));
        const input = [], messages = [], build = [];
        const c = new FirstPersonControls(f.canvas, new THREE.PerspectiveCamera(), () => undefined, t => input.push(t), t => messages.push(t));
        c.setEnabled(true); c.buildKey = e => { build.push(e.key); return e.key === 'b'; };
        let immersive = 0; global.window.addEventListener('omo:immersive-toggle', () => immersive++);
        typeText(f.canvas, 'ls -lb && git log', 1000);
        assert.deepEqual(input, [], 'nothing is typed into a terminal');
        assert.equal(build.includes('b'), false, 'build mode got a typed b');
        assert.equal(immersive, 0, 'immersive view toggled from a typed g');
        assert.equal(messages.filter(m => /Not typed anywhere/.test(m)).length, 1, 'one clear message, not one per key');
        key(f.canvas, 'b', 9000);
        assert.deepEqual(build.slice(-1), ['b'], 'a lone B still toggles build mode');
        key(f.canvas, 'w', 12000); key(f.canvas, 'w', 12060); key(f.canvas, 'w', 12120);
        assert.equal(c.keys?.has?.('w') ?? true, true);
        c.dispose();
    } finally { f.restore(); }
});

// Review (d23b381d9) major: the b of "brew" opened build mode before the burst was known, then "r", "m", Backspace
// became rotate / move / remove. The command fired by a burst's first letters must be undone, and no build tool runs.
test('typing "brew rm -rf vim" in the walking world leaves build mode closed and runs no build tool', () => {
    const f = fresh(); try {
        for (const m of ['build-mode.js']) delete require.cache[lib(m)];
        const { FirstPersonControls } = require(lib('first-person-controls.js'));
        const { noteKeyCommand } = require(lib('key-burst.js'));
        const c = new FirstPersonControls(f.canvas, new THREE.PerspectiveCamera(), () => undefined, () => {}, () => {});
        c.setEnabled(true);
        let active = false; const actions = [];
        c.buildActive = () => active;
        c.buildKey = e => { const k = e.key.toLowerCase();
            if (k === 'b') { active = !active; actions.push(`toggle->${active}`); noteKeyCommand(e, () => { active = !active; actions.push(`undo->${active}`); }); return true; }
            if (!active) return false; actions.push(k); return true; };
        let t = typeText(f.canvas, 'brew rm -rf vim', 1000); key(f.canvas, 'Backspace', t);
        assert.equal(active, false, 'build mode must be closed again');
        assert.deepEqual(actions.filter(a => !/^toggle|^undo/.test(a)), [], `no build tool may run: ${actions}`);
        c.dispose();
    } finally { f.restore(); }
});
test('a typed "git log" does not leave the immersive view toggled; a held V never counts as typing', () => {
    const f = fresh(); try {
        const { FirstPersonControls } = require(lib('first-person-controls.js'));
        const { inTypingBurst } = require(lib('key-burst.js'));
        const c = new FirstPersonControls(f.canvas, new THREE.PerspectiveCamera(), () => undefined, () => {}, () => {});
        c.setEnabled(true);
        let immersive = 0; global.window.addEventListener('omo:immersive-toggle', () => immersive++);
        typeText(f.canvas, 'git log', 1000);
        assert.equal(immersive % 2, 0, `immersive toggled ${immersive} times: it must end where it started`);
        const held = (k, at) => { const e = new Event('keydown'); Object.defineProperties(e, { key: { value: k }, timeStamp: { value: at }, ctrlKey: { value: false }, metaKey: { value: false }, altKey: { value: false }, repeat: { value: true } }); return e; };
        key(f.canvas, 'm', 9000); key(f.canvas, 'x', 9050);
        assert.equal(inTypingBurst(held('v', 9100)), false, 'auto-repeat is never typing');
        c.dispose();
    } finally { f.restore(); }
});

// look2 (persona D, look1 bug hunt, BLOCKER): walking with no screen selected, typing "fecho leaked2" + Enter: F (full
// screen on the nearest desk) attached Desk 1 at once, then "echo leaked2" + Enter RAN in that shell. A wrong shell can
// run "rm -f …". F now waits BURST_MS: more typed letters in that window mean typing, and nothing attaches.
test('a typed word starting with f never attaches a desk (the rest would run in its shell); a lone F still goes full screen', async () => {
    const f = fresh(); try {
        const { FirstPersonControls } = require(lib('first-person-controls.js'));
        const { BURST_MS } = require(lib('key-burst.js'));
        const input = [];
        const c = new FirstPersonControls(f.canvas, new THREE.PerspectiveCamera(), () => undefined, t => input.push(t), () => {});
        c.setEnabled(true);
        let full = 0; c.fullRequest = () => { full++; };
        const now = () => performance.now();
        let t = now(); for (const ch of 'fecho leaked2') { key(f.canvas, ch, t); t += 40; } key(f.canvas, 'Enter', t);
        await new Promise(r => setTimeout(r, BURST_MS + 200));
        assert.equal(full, 0, 'F inside a typed word must not attach the nearest desk');
        assert.deepEqual(input, [], 'nothing reaches a shell');
        key(f.canvas, 'f', t + 5000); // a deliberate F, well after the typed line
        await new Promise(r => setTimeout(r, BURST_MS + 200));
        assert.equal(full, 1, 'a lone F still goes full screen on the nearest desk');
        c.dispose();
    } finally { f.restore(); }
});

// look2 review: a pending F must not fire if you sat down (or opened Shape / moved focus) within BURST_MS.
test('a lone F does not attach when you sit down before it fires, or when the walker is disabled', async () => {
    const f = fresh(); try {
        const { FirstPersonControls } = require(lib('first-person-controls.js'));
        const { BURST_MS } = require(lib('key-burst.js'));
        const c = new FirstPersonControls(f.canvas, new THREE.PerspectiveCamera(), () => undefined, () => {}, () => {});
        c.setEnabled(true); let full = 0; c.fullRequest = () => { full++; };
        const seated = new Set(); global.document.body.classList.contains = k => seated.has(k);
        key(f.canvas, 'f', performance.now() + 5000); seated.add('omo-seated');
        await new Promise(r => setTimeout(r, BURST_MS + 200));
        assert.equal(full, 0, 'sat down meanwhile: no attach behind the IDE');
        seated.clear(); key(f.canvas, 'f', performance.now() + 10000); c.setEnabled(false);
        await new Promise(r => setTimeout(r, BURST_MS + 200));
        assert.equal(full, 0, 'disabled meanwhile: cancelled');
        c.dispose();
    } finally { f.restore(); }
});
