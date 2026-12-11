#!/usr/bin/env node
/*
 * r2 — per-world feel probe (Kaviru: "laggy, a bit stuck, did not see computer desks much").
 * Talks Chrome DevTools Protocol only (Node 22+ fetch + WebSocket), so it runs on a Mac with the app's own bundled node.
 *
 * For every world: open it, time until it is drawn, then
 *   - walk 4 s (W) and 2 s turning (A+W): fps and frame-time spikes from requestAnimationFrame timestamps
 *     (worst frame, frames over 50 ms), plus 2 s standing still;
 *   - desks: how many the world has, how many the spawn view shows on screen (stationTargets.visible);
 *   - triangles per frame; a screenshot at spawn.
 * Worlds: the penthouse (create-room), every built-in template (written into the project's saved world, then reload),
 * and every generated world pack (palette 'Open generated world' -> Apply).
 *
 *   CDP_URL=http://127.0.0.1:9333 OMO_URL=http://127.0.0.1:3290 node r2-world-probe.cjs <outDir> <label> [worlds.json dir]
 * The worlds dir holds <template-id>.json files (WorldSpec). Writes <outDir>/<label>-probe.json and PNGs.
 */
'use strict';
const fs = require('node:fs'), path = require('node:path');
const OUT = path.resolve(process.argv[2] || 'r2-probe'), LABEL = process.argv[3] || 'run', WORLDS = process.argv[4];
const CDP = process.env.CDP_URL || 'http://127.0.0.1:9333', APP = process.env.OMO_URL || 'http://127.0.0.1:3290';
const ONLY = (process.env.R2_ONLY || '').split(',').filter(Boolean);
const DPR = Number(process.env.R2_DPR || 1); // 2 = a Retina Mac screen (4x the pixels of the default probe)
const CPU = Number(process.env.R2_CPU || 1); // r2: 4 = a slower laptop CPU (CDP CPU throttling)
const pause = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

async function connect() {
    const t = await (await fetch(`${CDP}/json/new?${encodeURIComponent('about:blank')}`, { method: 'PUT' })).json();
    const ws = new WebSocket(t.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let id = 0; const waiting = new Map(); const errors = [];
    ws.onmessage = m => {
        const d = JSON.parse(m.data);
        if (d.id && waiting.has(d.id)) { const w = waiting.get(d.id); waiting.delete(d.id); d.error ? w.rej(new Error(d.error.message)) : w.res(d.result); }
        else if (d.method === 'Runtime.exceptionThrown') errors.push(String(d.params.exceptionDetails?.exception?.description || d.params.exceptionDetails?.text).slice(0, 300));
    };
    const send = (method, params = {}) => new Promise((res, rej) => { const n = ++id; waiting.set(n, { res, rej }); ws.send(JSON.stringify({ id: n, method, params })); });
    const evaluate = async (expr, timeout = 60000) => {
        const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, timeout });
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
        return r.result.value;
    };
    return { send, evaluate, errors, close: () => ws.close() };
}

/** r3: what a desk click did (runs in the page). */
function READ_CLICK() {
    const cv = document.querySelector('canvas[data-testid="omo-world-canvas"]');
    const m = document.body.innerText.match(/(Walking to[^\n]*|[^\n]*behind a wall[^\n]*|[^\n]*too far to type[^\n]*|Walk closer[^\n]*)/);
    return { typing: cv && cv.dataset.typing, layer: (document.querySelector('[data-testid="focus-layer"]') || { dataset: {} }).dataset.station || '', msg: m ? m[0] : '' };
}
setTimeout(() => { console.error('watchdog: 40 min, giving up'); process.exit(2); }, 40 * 60 * 1000).unref();
(async () => {
    const c = await connect();
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: DPR, mobile: false });
    await c.send('Page.enable'); await c.send('Runtime.enable');
    if (CPU > 1) await c.send('Emulation.setCPUThrottlingRate', { rate: CPU });
    await c.send('Page.addScriptToEvaluateOnNewDocument', { source: `try{localStorage.setItem('omo.coach.v1','seen');localStorage.setItem('omo.focus.clickAttach',${JSON.stringify(process.env.R3_CLICKS ? 'true' : 'false')});}catch{}
        window.__lt=[];try{new PerformanceObserver(l=>{for(const e of l.getEntries())window.__lt.push([Math.round(e.startTime),Math.round(e.duration)]);}).observe({type:'longtask',buffered:true});}catch{}
        new MutationObserver(()=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Yes, I trust the authors')?.click()).observe(document,{childList:true,subtree:true});` });
    const step = t => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
    const CANVAS = `document.querySelector('canvas[data-testid="omo-world-canvas"]')`;
    const data = k => c.evaluate(`${CANVAS}?.dataset[${JSON.stringify(k)}]`);
    const waitFor = async (expr, ms = 120000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await Promise.race([c.evaluate(`!!(${expr})`).catch(() => false), pause(8000).then(() => false)])) return (Date.now() - t0) / 1000; await pause(200); } step(`gave up waiting for ${expr.slice(0, 90)}`); return undefined; };
    const go = async () => { await c.send('Page.navigate', { url: APP }); await pause(1500); };
    const shot = async name => { const r = await c.send('Page.captureScreenshot', { format: 'jpeg', quality: 70 }); fs.writeFileSync(path.join(OUT, `${LABEL}-${name}.jpg`), Buffer.from(r.data, 'base64')); };
    const key = (type, k, code) => c.send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: k.toUpperCase().charCodeAt(0) });
    // frame times from rAF timestamps for ms milliseconds
    const frames = ms => c.evaluate(`new Promise(res=>{const d=[];let last=0;const t0=performance.now();const f=t=>{if(last)d.push(t-last);last=t;if(t-t0<${ms})requestAnimationFrame(f);else{const tot=d.reduce((a,b)=>a+b,0);res({fps:Math.round(d.length/(tot/1000)*10)/10,worst:Math.round(Math.max(0,...d)),over50:d.filter(x=>x>50).length,p95:Math.round(d.slice().sort((a,b)=>a-b)[Math.floor(d.length*.95)]||0),n:d.length});}};requestAnimationFrame(f);})`, ms + 30000);
    const ltMark = () => c.evaluate(`performance.now()`);
    const ltSince = async t => { const l = await c.evaluate(`(window.__lt||[]).filter(x=>x[0]>=${t})`); return { longest: Math.max(0, ...l.map(x => x[1])), over50: l.length, totalMs: l.reduce((a, x) => a + x[1], 0) }; };
    const pose = async () => (await data('playerPose') || '0,0,0').split(',').map(Number);
    const results = []; let gpu = '';
    const save = () => fs.writeFileSync(path.join(OUT, `${LABEL}-probe.json`), JSON.stringify({ label: LABEL, gpu, app: APP, at: new Date().toISOString(), results }, null, 1));
    const measure = async (name, loadS, loadT) => {
        const loadTasks = loadT === undefined ? undefined : await ltSince(loadT);
        step(`measure ${name}`);
        await c.evaluate(`document.querySelector('[data-testid="build-exit"]')?.click()`).catch(() => {}); await pause(300);
        await c.evaluate(`document.querySelector('[data-testid="walk-mode"]')?.click()`).catch(() => {});
        await c.evaluate(`${CANVAS}?.focus()`); await pause(2500);
        const stations = JSON.parse(await data('worldStations') || '[]');
        const targets = JSON.parse(await data('stationTargets') || '{}');
        const visible = stations.filter(s => targets[s]?.visible).length;
        await shot(`${name}-spawn`);
        const walkT = await ltMark(); const p0 = await pose();
        await key('keyDown', 'w', 'KeyW'); const walk = await frames(4000); await key('keyUp', 'w', 'KeyW');
        const p1 = await pose();
        await key('keyDown', 'w', 'KeyW'); await key('keyDown', 'a', 'KeyA'); const turn = await frames(2000); await key('keyUp', 'a', 'KeyA'); await key('keyUp', 'w', 'KeyW');
        await pause(400);
        const still = await frames(2000);
        const walkTasks = await ltSince(walkT);
        const tris = Number(await data('frameTriangles') || 0) || Number(await data('worldPackTriangles') || 0);
        // r3 quit reason 3: from the spawn, click each desk monitor in view; each must open (attached / typing) or say why.
        const clicks = [];
        if (process.env.R3_CLICKS) for (const s of stations.filter(s => targets[s]?.visible).slice(0, 6)) {
            await c.send('Page.navigate', { url: APP }); await pause(1500);
            await waitFor(`${CANVAS} && ${CANVAS}.dataset.worldName && !document.querySelector('.theia-preload')`, 120000); await pause(2500);
            await c.evaluate(`${CANVAS}?.focus()`);
            const t = JSON.parse(await data('stationTargets') || '{}')[s]; if (!t || !t.visible) { clicks.push({ desk: s, outcome: 'not-in-view-after-reload' }); continue; }
            const msg0 = await c.evaluate(`document.querySelector('.omo-footer, [data-testid="world-feedback"]')?.textContent || ''`).catch(() => '');
            const r0 = await c.evaluate(`(()=>{const r=${CANVAS}.getBoundingClientRect();return {x:r.left,y:r.top};})()`);
            for (const type of ['mousePressed', 'mouseReleased']) await c.send('Input.dispatchMouseEvent', { type, x: r0.x + t.x, y: r0.y + t.y, button: 'left', clickCount: 1 });
            let outcome = 'nothing', text = '';
            for (let i = 0; i < 30 && outcome === 'nothing'; i++) {
                await pause(200);
                const st = await c.evaluate(`(${READ_CLICK.toString()})()`);
                if (st.layer) { outcome = 'attached'; text = st.layer; } else if (st.typing === 'true') outcome = 'typing';
                else if (st.msg && !/^Walking to/.test(st.msg) && st.msg !== msg0) { outcome = 'message'; text = st.msg; }
            }
            clicks.push({ desk: s, outcome, text: text.slice(0, 120) });
        }
        const r = { world: name, loadS, deskClicks: clicks.length ? clicks : undefined, loadTasks, walkTasks, dpr: DPR, spawn: p0, after: p1, desks: stations.length, desksVisibleFromSpawn: visible, walk, turn, still, walkedM: Math.round(Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) * 100) / 100, triangles: tris, renderScale: await data('renderScale'), styleKit: await data('styleKit'), worldPack: await data('worldPack') };
        console.log(JSON.stringify(r)); results.push(r); save(); return r;
    };
    const want = n => !ONLY.length || ONLY.includes(n);

    step(`open ${APP}`); await go();
    await waitFor(`!document.querySelector('.theia-preload') && document.querySelector('[data-testid="create-room"]')`, 240000);
    gpu = await c.evaluate(`(()=>{const g=document.createElement('canvas').getContext('webgl2');const d=g&&g.getExtension('WEBGL_debug_renderer_info');return g?g.getParameter(d?d.UNMASKED_RENDERER_WEBGL:g.RENDERER):'none';})()`);
    console.log(JSON.stringify({ gpu }));
    let t0 = Date.now();
    await c.evaluate(`document.querySelector('[data-testid="create-room"]').click()`);
    await waitFor(`${CANVAS} && ${CANVAS}.dataset.worldName && (!${CANVAS}.dataset.styleKit || ${CANVAS}.dataset.styleKitMs)`, 240000);
    const penthouseLoad = (Date.now() - t0) / 1000;
    if (want('penthouse')) await measure('penthouse', penthouseLoad, 0);
    const storeKey = await c.evaluate(`Object.keys(localStorage).find(k=>k.startsWith('omo.world.v2:'))`);
    // templates
    if (WORLDS && storeKey) {
        for (const f of fs.readdirSync(WORLDS).filter(f => f.endsWith('.json')).sort()) {
            const name = f.replace(/\.json$/, ''); if (!want(name)) continue;
            const world = JSON.parse(fs.readFileSync(path.join(WORLDS, f), 'utf8'));
            await c.evaluate(`localStorage.setItem(${JSON.stringify(storeKey)}, ${JSON.stringify(JSON.stringify(world))})`);
            t0 = Date.now(); await go();
            const ok = await waitFor(`${CANVAS} && ${CANVAS}.dataset.worldName===${JSON.stringify(world.name)} && (!${CANVAS}.dataset.styleKit || ${CANVAS}.dataset.styleKitMs)`, 240000);
            await measure(name, ok === undefined ? null : (Date.now() - t0) / 1000, 0);
        }
    }
    // generated world packs
    let packs = []; try { packs = await c.evaluate(`fetch('/omo-kits/worlds.json').then(r=>r.ok?r.json():[]).catch(()=>[])`); } catch {}
    for (const p of packs) {
        if (!want(p.id)) continue;
        await c.evaluate(`window.dispatchEvent(new CustomEvent('omo:palette-toggle'))`); await pause(1200);
        const sel = `[data-testid="palette-item"][data-command="world-pack-${p.id}"]`;
        await waitFor(`document.querySelector('${sel}')`, 15000);
        await c.evaluate(`document.querySelector('${sel}')?.click()`);
        await waitFor(`document.querySelector('[data-testid="build-apply"]')`, 30000);
        t0 = Date.now(); const packT = await ltMark();
        await c.evaluate(`document.querySelector('[data-testid="build-apply"]')?.click()`);
        const ok = await waitFor(`['missing',${JSON.stringify(p.id)}].includes(${CANVAS}?.dataset.worldPack)`, 240000);
        await measure(p.id, ok === undefined ? null : (Date.now() - t0) / 1000, packT);
    }
    const missing = results.filter(r => r.worldPack === 'missing').map(r => r.world); // r2: a pack that fell back to the plain shell is a failed load, not a fast one
    results.push({ pageErrors: c.errors.slice(0, 10), packsMissing: missing }); save();
    if (missing.length) { console.error(`world packs not loaded: ${missing.join(', ')}`); c.close(); process.exit(3); }
    step('done'); c.close(); process.exit(0);
})().catch(e => { console.error(e.stack || String(e)); process.exit(1); });
