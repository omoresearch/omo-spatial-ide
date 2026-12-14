#!/usr/bin/env node
/*
 * space:arrange D — before/after frames-per-second and screenshots of the SAME rooms in a real app, from a Chrome that
 * renders on the machine's own GPU (on a Mac: headless Chrome with ANGLE/Metal). Talks to an app already running on
 * OMO_URL over the Chrome DevTools Protocol of a Chrome started with --remote-debugging-port (CDP_URL), so it needs no
 * npm packages on the test machine. Each scene: walk 3 s with W held, count requestAnimationFrame frames, screenshot.
 *
 * Scenes: penthouse (HQ spawn); auto-arranged space station (before / after); HQ floors (library / studio, 16 x 12 m).
 * Usage: CDP_URL=http://127.0.0.1:9333 OMO_URL=http://127.0.0.1:3290 node space-fps-cdp.cjs <outDir> [label]
 */
'use strict';
const fs = require('node:fs'), path = require('node:path');
const OUT = path.resolve(process.argv[2] || 'space-fps'), LABEL = process.argv[3] || 'run';
const CDP = process.env.CDP_URL || 'http://127.0.0.1:9333', APP = process.env.OMO_URL || 'http://127.0.0.1:3290';
const pause = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

async function connect() {
    const t = await (await fetch(`${CDP}/json/new?${encodeURIComponent('about:blank')}`, { method: 'PUT' })).json();
    const ws = new WebSocket(t.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let id = 0; const waiting = new Map();
    ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && waiting.has(d.id)) { const w = waiting.get(d.id); waiting.delete(d.id); d.error ? w.rej(new Error(d.error.message)) : w.res(d.result); } };
    const send = (method, params = {}) => new Promise((res, rej) => { const n = ++id; waiting.set(n, { res, rej }); ws.send(JSON.stringify({ id: n, method, params })); });
    const evaluate = async (expr, timeout = 60000) => {
        const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, timeout });
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
        return r.result.value;
    };
    return { send, evaluate, close: () => ws.close() };
}

setTimeout(() => { console.error('watchdog: 12 min, giving up'); process.exit(2); }, 12 * 60 * 1000).unref();
(async () => {
    const c = await connect();
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await c.send('Page.enable'); await c.send('Runtime.enable');
    await c.send('Page.addScriptToEvaluateOnNewDocument', { source: `try{localStorage.setItem('omo.coach.v1','seen');localStorage.setItem('omo.focus.clickAttach','false');localStorage.setItem('omo.fps','1');}catch{}
        new MutationObserver(()=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Yes, I trust the authors')?.click()).observe(document,{childList:true,subtree:true});` });
    const step = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
    const go = async () => { step(`open ${APP}`); await c.send('Page.navigate', { url: APP }); await pause(3000); };
    const waitFor = async (expr, ms = 120000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await Promise.race([c.evaluate(`!!(${expr})`).catch(() => false), pause(8000).then(() => false)])) return true; await pause(500); } step(`gave up waiting for ${expr.slice(0, 80)}`); return false; };
    const shot = async name => { const r = await c.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(OUT, `${LABEL}-${name}.png`), Buffer.from(r.data, 'base64')); };
    const key = async (type, k, code, mods = 0) => c.send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: k.length === 1 ? k.toUpperCase().charCodeAt(0) : 0, modifiers: mods });
    const fps = async ms => c.evaluate(`new Promise(res=>{let n=0;const t0=performance.now();const f=t=>{n++;if(t-t0<${ms})requestAnimationFrame(f);else res(Math.round(n/((t-t0)/1000)*10)/10);};requestAnimationFrame(f);})`);
    const canvas = 'document.querySelector(\'canvas[data-testid="omo-world-canvas"]\')';
    const results = []; let gpu = '';
    const save = () => fs.writeFileSync(path.join(OUT, `${LABEL}-fps.json`), JSON.stringify({ gpu, app: APP, results }, null, 1));
    const measure = async name => {
        step(`measure ${name}`);
        await c.evaluate(`${canvas}.focus()`); await pause(800);
        await shot(name);
        await key('keyDown', 'w', 'KeyW'); const walk = await fps(3000); await key('keyUp', 'w', 'KeyW');
        const still = await fps(2000);
        const tris = Number(await c.evaluate(`${canvas}.dataset.frameTriangles||0`));
        const r = { scene: name, walkFps: walk, stillFps: still, triangles: tris };
        console.log(JSON.stringify(r)); results.push(r); save(); return r;
    };
    await go();
    await waitFor(`!document.querySelector('.theia-preload') && document.querySelector('[data-testid="create-room"]')`);
    gpu = await c.evaluate(`(()=>{const g=document.createElement('canvas').getContext('webgl2');const d=g&&g.getExtension('WEBGL_debug_renderer_info');return g?g.getParameter(d?d.UNMASKED_RENDERER_WEBGL:g.RENDERER):'none';})()`);
    console.log(JSON.stringify({ gpu }));
    await c.evaluate(`document.querySelector('[data-testid="create-room"]').click()`);
    await waitFor(`${canvas} && ${canvas}.dataset.styleKit==='skyline-penthouse'`, 180000); await pause(4000);
    await (measure('penthouse'));
    // A cluttered space station: the same room before and after Auto-arrange.
    const key0 = await c.evaluate(`Object.keys(localStorage).find(k=>k.startsWith('omo.world.v2:'))`);
    const world = JSON.parse(fs.readFileSync(path.join(__dirname, 'space-fps-station.json'), 'utf8'));
    await c.evaluate(`localStorage.setItem(${JSON.stringify(key0)}, ${JSON.stringify(JSON.stringify(world))})`);
    await go(); await waitFor(`${canvas} && ${canvas}.dataset.worldName===${JSON.stringify(world.name)}`, 180000); await pause(4000);
    await (measure('station-before'));
    await c.evaluate(`window.dispatchEvent(new CustomEvent('omo:palette-toggle'))`); await pause(800);
    const arranged = await c.evaluate(`(()=>{const b=document.querySelector('[data-testid="palette-item"][data-command="auto-arrange"]');if(!b)return false;b.click();return true;})()`);
    await pause(2500);
    await c.evaluate(`document.querySelector('[data-testid="build-exit"]')?.click()`); await pause(800);
    await c.evaluate(`document.querySelector('[data-testid="walk-mode"]')?.click()`); await pause(500);
    await c.evaluate(`document.querySelector('[aria-label="Reset room camera"]')?.click()`); await pause(1500);
    const after = await measure('station-after'); after.arranged = arranged; save();
    // HQ floors: back to the penthouse world, make the floors, glide to two of them.
    await c.evaluate(`localStorage.removeItem(${JSON.stringify(key0)})`);
    await go(); await waitFor(`document.querySelector('[data-testid="create-room"]') || (${canvas} && ${canvas}.dataset.styleKit==='skyline-penthouse')`, 180000);
    await c.evaluate(`document.querySelector('[data-testid="create-room"]')?.click()`);
    await waitFor(`${canvas} && ${canvas}.dataset.styleKit==='skyline-penthouse'`, 180000); await pause(2000);
    await c.evaluate(`window.dispatchEvent(new CustomEvent('omo:palette-toggle'))`); await pause(800);
    const hasFloors = await c.evaluate(`(()=>{const b=document.querySelector('[data-testid="palette-item"][data-command="hq-floors"]');if(!b)return false;b.click();return true;})()`);
    if (!hasFloors) { step('this build has no HQ floors'); save(); c.close(); return; }
    await waitFor(`document.querySelectorAll('[data-testid="floor-rail-item"]').length===4`, 30000);
    await waitFor(`(JSON.parse(${canvas}.dataset.moduleRooms||'null')||{ready:[]}).ready.length>=3`, 180000);
    for (const f of ['floor-library', 'floor-studio']) {
        await c.evaluate(`document.querySelector('[data-testid="floor-rail-item"][data-floor="${f}"]').click()`); await pause(2500);
        await (measure(f));
    }
    save(); c.close();
})().catch(e => { console.error(e.stack || String(e)); process.exit(1); });
