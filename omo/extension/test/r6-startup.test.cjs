// r6 (IDE reset round 2, Kaviru): the editor shows first, the world loads after it; a production build; no second
// full hash of the 289 MB pinned plugin tree on every launch. Failing-first tests for milestone 1.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const ROOT = path.resolve(__dirname, '../..');
const src = f => fs.readFileSync(path.join(ROOT, 'extension/src/browser', f), 'utf8');

test('the World view does not block the workbench reveal (no awaited openView in onDidInitializeLayout)', () => {
    const c = src('omo-world-contribution.ts');
    const m = c.match(/onDidInitializeLayout\(\)[^{]*\{([\s\S]*?)\n    \}/);
    assert.ok(m, 'onDidInitializeLayout exists');
    assert.doesNotMatch(m[1], /await\s+this\.openView/, 'awaiting openView kept the loading screen up while the room decoded (4.6 s)');
    assert.match(c, /reachedState\('ready'\)/, 'the world opens once Theia revealed the workbench');
});

test('world-load gate: heavy kit assets wait until the editor is ready, then start at most once', async () => {
    const { WorldLoadGate } = require('../lib/browser/world-load-gate.js');
    const gate = new WorldLoadGate();
    const order = [];
    const a = gate.whenOpen().then(() => order.push('a'));
    const b = gate.whenOpen().then(() => order.push('b'));
    await new Promise(r => setTimeout(r, 20));
    assert.deepEqual(order, [], 'nothing heavy starts before the editor is ready');
    gate.open('editor-ready'); gate.open('again');
    await Promise.all([a, b]);
    assert.deepEqual(order, ['a', 'b']);
    assert.equal(gate.reason, 'editor-ready', 'the first reason is kept');
    await gate.whenOpen(); // already open: resolves at once
    const timed = new WorldLoadGate({ maxWaitMs: 30, setTimeout: (fn, ms) => setTimeout(fn, ms) });
    await timed.whenOpen();
    assert.equal(timed.reason, 'timeout', 'a page with no editor (home screen, legacy) still gets its world');
});

test('the baked kit loaders wait for the gate before downloading room.glb and EXRs', () => {
    for (const f of ['world-scene-skyline-baked.ts', 'world-scene-module-room.ts', 'world-scene-director.ts']) {
        const s = src(f);
        assert.match(s, /worldLoadGate\.whenOpen\(\)/, `${f} waits for the editor-first gate`);
    }
});

test('EXR lightmaps decode off the main thread (worker), with an in-thread fallback', () => {
    const s = src('world-exr.ts');
    assert.match(s, /new Worker\(/, 'decoded in a Web Worker');
    assert.match(s, /fallback|in-thread|main thread/i, 'falls back when workers are not available');
    for (const f of ['world-scene-skyline-baked.ts', 'world-scene-module-room.ts', 'world-scene-director.ts']) {
        assert.doesNotMatch(src(f), /new EXRLoader\(\)/, `${f} no longer decodes EXR on the main thread`);
    }
});

test('EXR worker decodes to the same pixels as the main-thread EXRLoader', async () => {
    const { decodeExrBuffer } = require('../lib/browser/world-exr-decode.js');
    const kits = path.join(ROOT, 'kits/modules/library/lm_floor.exr');
    if (!fs.existsSync(kits)) return; // kits not installed in this tree
    const buf = fs.readFileSync(kits);
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const out = decodeExrBuffer(ab);
    const { EXRLoader } = await import('three/examples/jsm/loaders/EXRLoader.js');
    const ref = new EXRLoader().parse(ab.slice(0));
    assert.equal(out.width, ref.width); assert.equal(out.height, ref.height);
    assert.equal(out.data.length, ref.data.length);
    assert.equal(Buffer.compare(Buffer.from(out.data.buffer, out.data.byteOffset, out.data.byteLength), Buffer.from(ref.data.buffer, ref.data.byteOffset, ref.data.byteLength)), 0);
});

test('the browser app builds in production mode (minified, no 68 MB source map shipped)', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'browser-app/package.json'), 'utf8'));
    assert.match(pkg.scripts.build, /--mode production/);
    assert.doesNotMatch(pkg.scripts.build, /development/);
});

test('launch reuses a verified plugin copy instead of re-copying and re-hashing 289 MB each start', () => {
    const s = fs.readFileSync(path.join(ROOT, 'scripts/runtime-ide-plugins.cjs'), 'utf8');
    assert.match(s, /function copyFile\(|COPYFILE_FICLONE/, 'copy-on-write clone where the filesystem has it');
    // inspectPrepared already hashes every source file; the copy must not hash the tree a second time
    const create = s.slice(s.indexOf('function createPrivatePluginCopy'));
    const body = create.slice(0, create.indexOf('\n}\n'));
    assert.doesNotMatch(body, /inspectTree\(target, manifest, sourceMetadata\.bytes\)/, 'the full second hash pass is gone');
    assert.match(body, /size|verifyCopiedSizes|sameSizes/, 'the copy is still checked (entries and sizes)');
});

test('editor first, for real: the 3D scene itself (WebGL, shadow map, environment, first draw: 3.75 s main thread on the PC) is created only after the world gate opens', () => {
    const s = fs.readFileSync(path.join(ROOT, 'extension/src/browser/omo-world-widget.tsx'), 'utf8');
    const effect = s.slice(s.indexOf('const scene = new RoomScene(') - 600, s.indexOf('const scene = new RoomScene('));
    assert.match(effect, /worldLoadGate\.whenOpen\(\)/, 'the RoomScene effect waits for the gate before building the scene');
    assert.match(s, /let cancelled = false/, 'an unmounted widget never builds a scene late');
    const home = fs.readFileSync(path.join(ROOT, 'extension/src/browser/home-controller.ts'), 'utf8');
    assert.match(home, /worldLoadGate\.open\('editor-ready'\)/);
});
