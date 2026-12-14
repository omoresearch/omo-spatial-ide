// agent-devs fix 1: a lost WebGL context must be noticed (banner + keys stop), and the browser must be asked to restore it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const lib = p => path.resolve(__dirname, '../lib/browser', p);
test('context loss is reported, asks the browser to restore (preventDefault), and restore is reported', () => {
    const { watchContextLoss } = require(lib('context-loss.js'));
    const canvas = new EventTarget(), seen = [];
    const off = watchContextLoss(canvas, { lost: i => seen.push(['lost', i.restorable]), restored: () => seen.push(['restored']) });
    const e = new Event('webglcontextlost', { cancelable: true }); canvas.dispatchEvent(e);
    assert.equal(e.defaultPrevented, true, 'without preventDefault the browser never restores the context');
    canvas.dispatchEvent(new Event('webglcontextrestored'));
    assert.deepEqual(seen, [['lost', true], ['restored']]);
    off(); canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true })); assert.equal(seen.length, 2, 'stops watching after dispose');
});
test('the room scene wires the guard: stops drawing and taking keys on loss, and the page offers Reload 3D view', () => {
    const scene = fs.readFileSync(path.resolve(__dirname, '../src/browser/room-scene.ts'), 'utf8');
    const widget = fs.readFileSync(path.resolve(__dirname, '../src/browser/omo-world-widget.tsx'), 'utf8');
    assert.match(scene, /watchContextLoss\(canvas/);
    assert.match(scene, /this\.walker\?\.setEnabled\(false\)/, 'keys must stop going to a black world');
    assert.match(scene, /this\.contextLost\)return/, 'the draw loop must stop on a lost context');
    assert.match(widget, /data-testid="context-lost-reload"/);
    assert.match(widget, /\[props\.theme, props\.layout, props\.kit, rebuild\]/, 'reload and restore rebuild the scene');
});
