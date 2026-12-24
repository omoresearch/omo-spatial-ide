#!/usr/bin/env node
'use strict';
/* Shared room on a long link: two real Omo apps in two containers, `tc netem` on the traffic BETWEEN them only.
 *
 * "home" runs the room server + app A (like the PC that hosts the room); "away" runs app B and reaches the server
 * through a TCP forwarder. Every packet between the two (room socket and WebRTC voice) gets half the round trip, the
 * jitter and the loss in each direction. The driver talks to both Chromes without delay and both share one clock.
 *
 * Needs docker and an image with Chrome, python3 and tc. Env:
 *   OMO_LAT_IMAGE  image            OMO_LAT_NODE  node >= 22 dir (its bin/node is mounted)   OMO_LAT_TMUX static tmux binary
 *   OMO_LAT_WORLD  world.json for create-room   OMO_LAT_AREAS areas.json (optional)         OMO_LAT_OUT  output folder
 *   OMO_LAT_CASES  "rtt:jitter:loss,..." (default 0:0:0,150:15:1,250:25:1,350:35:1)          OMO_LAT_GPU=1 use the GPU
 * Usage: node scripts/room-latency.cjs
 */
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { execFileSync } = require('node:child_process');
const puppeteer = require('puppeteer');
const ROOT = path.resolve(__dirname, '..'), env = process.env, OUT = path.resolve(env.OMO_LAT_OUT || path.join(ROOT, 'evidence/room-latency'));
const CASES = (env.OMO_LAT_CASES || '0:0:0,150:15:1,250:25:1,350:35:1').split(',').map(c => { const [rtt, jitter, loss] = c.split(':').map(Number); return { rtt, jitter, loss }; });
const CANVAS = 'canvas[data-testid="omo-world-canvas"]', TAG = `omo-lat-${process.pid}`, W = path.join(os.tmpdir(), TAG);
const pause = ms => new Promise(r => setTimeout(r, ms)), round = n => n === undefined || n === null || Number.isNaN(n) ? null : Math.round(n);
const med = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : undefined; }, pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : undefined; };
const docker = (...a) => execFileSync('docker', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const until = async (fn, ms, what, every = 25) => { const end = Date.now() + ms; let last; while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } await pause(every); } throw new Error(`timeout: ${what} (last ${JSON.stringify(last)?.slice(0, 300)})`); };
const click = (p, sel) => p.$eval(sel, e => e.click());

// ------------------------------------------------------------------ runs INSIDE each container
const INNER = `
const fs=require('fs'),net=require('net'),path=require('path'),{spawn,spawnSync,execFileSync}=require('child_process');
const [side,root,peer,gpu]=process.argv.slice(2),D='/w/'+side,N=process.execPath,log=n=>fs.openSync(D+'/'+n+'.log','a');
const fwd=(lp,lh,tp,th)=>net.createServer(c=>{const s=net.connect(tp,th);c.setNoDelay(true);s.setNoDelay(true);c.pipe(s);s.pipe(c);const x=()=>{c.destroy();s.destroy();};c.on('error',x);s.on('error',x);c.on('close',x);s.on('close',x);}).listen(lp,lh);
for(const d of ['project','bin','hermes/profiles/default','home'])fs.mkdirSync(D+'/'+d,{recursive:true});
fs.writeFileSync(D+'/project/README.md','# '+side+'\\n');fs.writeFileSync(D+'/hermes/profiles/default/config.yaml','# fixture\\n');
spawnSync('python3',['-c',"import sqlite3;c=sqlite3.connect('"+D+"/hermes/state.db');c.execute('CREATE TABLE IF NOT EXISTS session_turn_leases(conversation_id TEXT PRIMARY KEY, holder TEXT NOT NULL, acquired_at REAL NOT NULL, expires_at REAL NOT NULL)');c.commit()"]);
for(const k of ['hermes','claude','codex'])fs.writeFileSync(D+'/bin/'+k,'#!/bin/sh\\ncat\\n',{mode:0o755});
if(side==='home'){
  const S=root+'/server/omo-room-server.cjs',args=['create-room','--data','/w/rooms','--id','omo-hq','--name','Omo HQ','--owner','Ana'];if(fs.existsSync('/w/world.json'))args.push('--world','/w/world.json');
  fs.writeFileSync('/w/owner',/^omo1\\.\\S+/m.exec(execFileSync(N,[S,...args],{encoding:'utf8'}))[0],{mode:0o600});
  if(fs.existsSync('/w/areas.json'))fs.copyFileSync('/w/areas.json','/w/rooms/rooms/omo-hq.areas.json');
  spawn(N,[S,'--data','/w/rooms','--host','127.0.0.1','--port','8787'],{stdio:['ignore',log('server'),log('server')]});
  fwd(8788,'0.0.0.0',8787,'127.0.0.1');
}else fwd(8787,'127.0.0.1',8788,peer);
const e={...process.env,HOME:D+'/home',SHELL:'/bin/bash',THEIA_CONFIG_DIR:D+'/theia',OMO_SPATIAL_DATA:D+'/data',OMO_SPATIAL_TMUX_SOCKET:'lat',OMO_SPATIAL_TMUX:'/opt/tmux',OMO_SPATIAL_HERMES_ROOT:D+'/hermes',OMO_SPATIAL_HERMES_BIN:D+'/bin/hermes',OMO_SPATIAL_CLAUDE_BIN:D+'/bin/claude',OMO_SPATIAL_CODEX_BIN:D+'/bin/codex',PATH:path.dirname(N)+':'+process.env.PATH};
spawn(N,[root+'/scripts/start.cjs','--workspace',D+'/project','--port','3500'],{cwd:root,env:e,stdio:['ignore',log('app'),log('app')]});
const n=48000*60,b=Buffer.alloc(44+n*2);b.write('RIFF',0);b.writeUInt32LE(36+n*2,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(48000,24);b.writeUInt32LE(96000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(n*2,40);
for(let i=0;i<n;i++)b.writeInt16LE(Math.round(9000*Math.sin(2*Math.PI*330*i/48000)),44+i*2);fs.writeFileSync(D+'/tone.wav',b);
spawn('google-chrome',['--headless=new','--no-sandbox','--disable-dev-shm-usage','--password-store=basic','--no-first-run','--user-data-dir='+D+'/chrome','--remote-debugging-port=9222','--remote-allow-origins=*','--window-size=1440,900','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--use-file-for-fake-audio-capture='+D+'/tone.wav','--autoplay-policy=no-user-gesture-required',...(gpu==='1'?['--use-angle=gl-egl','--enable-gpu','--ignore-gpu-blocklist']:['--enable-unsafe-swiftshader']),'about:blank'],{env:e,stdio:['ignore',log('chrome'),log('chrome')]});
fwd(9223,'0.0.0.0',9222,'127.0.0.1');setInterval(()=>{},1e6);
`;

function start(side, peer) {
    const name = `${TAG}-${side}`, node = env.OMO_LAT_NODE;
    docker('run', '-d', '--rm', '--init', '--name', name, '--network', TAG, '--cap-add', 'NET_ADMIN', '--shm-size', '1g', '--user', `${process.getuid()}:${process.getgid()}`, '--entrypoint', '/opt/node/bin/node',
        ...(env.OMO_LAT_GPU === '1' ? ['--gpus', 'all', '-e', 'NVIDIA_DRIVER_CAPABILITIES=all'] : []), '-e', 'HOME=/tmp', '-v', `${node}:/opt/node:ro`, '-v', `${env.OMO_LAT_TMUX}:/opt/tmux:ro`, '-v', `${ROOT}:${ROOT}:ro`, '-v', `${W}:/w`,
        env.OMO_LAT_IMAGE, '/w/inner.cjs', side, ROOT, peer || '-', env.OMO_LAT_GPU || '0');
    return { side, name, ip: docker('inspect', '-f', `{{(index .NetworkSettings.Networks "${TAG}").IPAddress}}`, name) };
}
/** Delay only packets for the other container; the driver's own traffic stays fast. */
function shape(me, other, c) {
    const tc = (...a) => docker('exec', '-u', '0', me.name, 'tc', ...a);
    try { tc('qdisc', 'del', 'dev', 'eth0', 'root'); } catch { /* none yet */ }
    if (!c.rtt) return;
    tc('qdisc', 'add', 'dev', 'eth0', 'root', 'handle', '1:', 'prio', 'bands', '4', 'priomap', ...Array(16).fill('0'));
    tc('qdisc', 'add', 'dev', 'eth0', 'parent', '1:4', 'handle', '40:', 'netem', 'delay', `${c.rtt / 2}ms`, `${c.jitter / 2}ms`, 'distribution', 'normal', 'loss', `${c.loss}%`, 'limit', '5000');
    tc('filter', 'add', 'dev', 'eth0', 'protocol', 'ip', 'parent', '1:0', 'prio', '1', 'u32', 'match', 'ip', 'dst', `${other.ip}/32`, 'flowid', '1:4');
}
async function open(side) {
    const browser = await until(() => puppeteer.connect({ browserURL: `http://${side.ip}:9223`, defaultViewport: { width: 1440, height: 900 } }), 60000, `${side.side} chrome`, 500);
    await until(() => { docker('exec', side.name, '/opt/node/bin/node', '-e', "fetch('http://127.0.0.1:3500').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"); return true; }, 120000, `${side.side} app`, 1000);
    const page = await browser.newPage(); side.browser = browser; side.page = page; side.errors = [];
    page.on('pageerror', e => side.errors.push(String(e.message || e).slice(0, 300)));
    await page.evaluateOnNewDocument(() => {
        try { for (const [k, v] of Object.entries({ 'omo.focus.clickAttach': 'false', 'omo.coach.v1': 'seen', 'omo.home': 'off', 'omo.escLeaves': '1', 'omo.immersive': '0', 'omo.starter': 'classic' })) localStorage.setItem(k, v); } catch { /* about:blank */ }
        const trust = () => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Yes, I trust the authors')?.click();
        new MutationObserver(trust).observe(document, { childList: true, subtree: true });
        window.__scenes = []; window.__THREE_DEVTOOLS__ = new EventTarget(); window.__THREE_DEVTOOLS__.addEventListener('observe', e => { if (e.detail.isScene) window.__scenes.push(e.detail); }); // three.js announces every scene
        const Native = window.RTCPeerConnection; if (Native) { window.__pcs = []; window.RTCPeerConnection = class extends Native { constructor(...a) { super(...a); window.__pcs.push(this); } }; }
    });
    await page.goto('http://127.0.0.1:3500', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.waitForSelector('[data-testid="omo-scene"][data-ready="true"]', { timeout: 120000 });
    for (let i = 0; i < 5; i++) { await page.evaluate(() => document.querySelector('[data-testid="create-room"]')?.click()); try { await page.waitForSelector(`${CANVAS}[data-navigation="walk"]`, { timeout: 8000 }); break; } catch (e) { if (i === 4) throw e; } }
    await page.waitForFunction(() => !document.querySelector('.theia-preload'), { timeout: 60000 });
}
async function typeInto(p, sel, value) {
    await p.$eval(sel, e => { e.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, ''); e.dispatchEvent(new Event('input', { bubbles: true })); });
    await p.type(sel, value);
}
async function panel(p, want = true) { if (!!await p.$('[data-testid="remote-room-panel"]') !== want) { await click(p, '[data-testid="remote-room-chip"]'); await pause(300); } }
const joined = p => p.waitForFunction(() => document.querySelector('[data-testid="remote-room-chip"]')?.getAttribute('data-phase') === 'joined', { timeout: 30000 });

// ------------------------------------------------------------------ measurements
/** Per animation frame: where the other person is DRAWN and the newest received position. */
async function watchPeer(p) {
    const ok = await p.evaluate(() => { const peer = () => { for (const s of window.__scenes) for (const c of s.children) if (/^omo-peer:/.test(c.name)) return c; };
        if (!peer()) return false; window.__peer = [];
        const tick = () => { if (!window.__peer) return; const v = peer(); if (v) window.__peer.push([Date.now(), v.position.x, v.position.z, v.userData.pose.x, v.userData.pose.z]); requestAnimationFrame(tick); }; requestAnimationFrame(tick); return true; });
    if (!ok) throw new Error('no other person in the scene');
}
async function walk(me, other, keys) {
    const p = me.page; await p.focus(CANVAS); await watchPeer(other.page);
    await p.evaluate(sel => { const c = document.querySelector(sel); window.__own = []; window.__gaps = [];
        window.__mo = new MutationObserver(() => window.__own.push([Date.now(), c.dataset.playerPose])); window.__mo.observe(c, { attributes: true, attributeFilter: ['data-player-pose'] });
        let l = performance.now(); const t = n => { if (!window.__gaps) return; window.__gaps.push(n - l); l = n; requestAnimationFrame(t); }; requestAnimationFrame(t); }, CANVAS);
    const keyAt = [];
    for (const k of keys) { keyAt.push(Date.now()); await p.keyboard.down(k); await pause(2600); await p.keyboard.up(k); await pause(900); }
    await pause(1200);
    const own = await p.evaluate(() => { const o = { poses: window.__own, gaps: window.__gaps }; window.__mo.disconnect(); window.__gaps = undefined; return o; });
    const seen = await other.page.evaluate(() => { const v = window.__peer; window.__peer = undefined; return v; });
    const first = keyAt.map(k => own.poses.find(([t]) => t >= k)?.[0] - k).filter(n => n >= 0);
    const sent = own.poses.map(([t, s]) => { const [x, z] = s.split(',').map(Number); return { t, x, z }; });
    const step = (i, a, b) => Math.hypot(seen[i][a] - seen[i - 1][a], seen[i][b] - seen[i - 1][b]);
    const drawn = [], raw = []; for (let i = 1; i < seen.length; i++) { drawn.push(step(i, 1, 2)); raw.push(step(i, 3, 4)); }
    // how old what you see is: when the drawn avatar first gets within 6 cm of a pose that its owner had at t
    const near = (s, a, b) => { const f = seen.find(v => v[0] >= s.t && Math.hypot(v[a] - s.x, v[b] - s.z) < 0.06); return f && f[0] - s.t; };
    const moving = sent.filter((s, i) => i && Math.hypot(s.x - sent[i - 1].x, s.z - sent[i - 1].z) > 0.1);
    return { ownFirstMoveMs: round(med(first)), ownFrameMs: round(med(own.gaps)), ownWorstFrameMs: round(pct(own.gaps, 0.99)), othersFps: round(1000 / med(seen.slice(1).map((v, i) => v[0] - seen[i][0]))),
        receivedLateMs: round(med(moving.map(s => near(s, 3, 4)).filter(n => n !== undefined))), drawnLateMs: round(med(moving.map(s => near(s, 1, 2)).filter(n => n !== undefined))),
        biggestJumpBeforeCm: round(Math.max(...raw) * 100), biggestJumpDrawnCm: round(Math.max(...drawn) * 100) };
}
async function chat(from, to, n = 5) {
    for (const s of [from, to]) if (!await s.page.$('[data-testid="chat-panel"]')) { await click(s.page, '[data-testid="chat-open"]'); await pause(300); }
    const got = [];
    for (let i = 0; i < n; i++) {
        const text = `hello ${from.side} ${i} ${Date.now() % 1e6}`;
        await to.page.evaluate(t => { window.__chat = new Promise(r => { const f = () => { if (document.querySelector('[data-testid="chat-log"]')?.textContent.includes(t)) { clearInterval(h); r(Date.now()); } }; const h = setInterval(f, 10); }); }, text);
        await from.page.focus('[data-testid="chat-input"]'); await from.page.type('[data-testid="chat-input"]', text);
        const t0 = Date.now(); await from.page.keyboard.press('Enter');
        got.push(await Promise.race([to.page.evaluate(() => window.__chat), pause(15000).then(() => NaN)]) - t0);
        await pause(900);
    }
    for (const s of [from, to]) if (await s.page.$('[data-testid="chat-close"]')) await click(s.page, '[data-testid="chat-close"]');
    return { ms: round(med(got)), worstMs: round(Math.max(...got)) };
}
async function edit(me, other) {
    try { return await placePlant(me, other); }
    finally {
        if (await me.page.$('[data-testid="build-discard"]')) await click(me.page, '[data-testid="build-discard"]');
        if (await me.page.$('[data-testid="build-exit"]')) await click(me.page, '[data-testid="build-exit"]');
        await pause(400); for (const s of [me, other]) await click(s.page, '[data-testid="walk-mode"]'); await pause(800);
    }
}
async function placePlant(me, other) {
    const p = me.page, ents = s => s.page.$eval(CANVAS, c => JSON.parse(c.dataset.worldEntities || '[]'));
    for (const s of [me, other]) await click(s.page, '[data-testid="overview-mode"]'); await pause(1200);
    if (!await p.$('[data-testid="build-mode"]')) { await p.focus(CANVAS); await p.keyboard.press('b'); await p.waitForSelector('[data-testid="build-mode"]', { timeout: 8000 }); }
    await click(p, '[data-testid="build-item-decor-plant"]'); await pause(250);
    const r = await p.$eval('.omo-scene-wrap', e => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.width, b.height]; }); let placed = false;
    for (const fy of [0.75, 0.55, 0.65, 0.5, 0.85, 0.45]) { for (const fx of [0.5, 0.3, 0.7, 0.4, 0.6, 0.2, 0.8]) { const x = r[0] + r[2] * fx, y = r[1] + r[3] * fy; if (!await p.evaluate((a, b, sel) => document.elementFromPoint(a, b) === document.querySelector(sel), x, y, CANVAS)) continue; await p.mouse.move(x - 3, y - 3); await pause(60); await p.mouse.move(x, y); await pause(200);
        if (/,true$/.test(await p.$eval('[data-testid="build-mode"]', e => e.dataset.ghost) || '')) { await p.mouse.click(x, y); placed = true; break; } } if (placed) break; }
    if (!placed) throw new Error('no free spot for a plant');
    await pause(500); await p.waitForSelector('[data-testid="build-apply"]', { timeout: 5000 });
    const before = await ents(other), t0 = Date.now(); await click(p, '[data-testid="build-apply"]');
    await until(async () => (await ents(other)).some(id => !before.includes(id)), 15000, 'edit reaches the other app'); return Date.now() - t0;
}
async function desk(home, away) {
    const tmux = (...a) => docker('exec', home.name, '/opt/tmux', '-L', 'lat', ...a);
    if (!home.pane) {
        await click(home.page, '[data-testid="terminal-action"]'); home.pane = await until(() => tmux('list-panes', '-a', '-F', '#{pane_id}').split('\n')[0], 60000, 'desk shell', 500); await pause(3000);
        await panel(home.page); await home.page.waitForSelector('[data-testid="desk-share-terminal"]', { timeout: 15000 }); await click(home.page, '[data-testid="desk-share-terminal"]');
        await panel(home.page, false);
    }
    await panel(away.page); await away.page.waitForSelector('[data-testid="desk-shared-item"] button', { timeout: 15000 }); await click(away.page, '[data-testid="desk-shared-item"] button');
    await away.page.waitForSelector('[data-testid="desk-watch-screen"]', { timeout: 15000 }); await panel(away.page, false); await pause(1000);
    const got = [];
    for (let i = 0; i < 6; i++) {
        const mark = `line-${Date.now() % 1e7}`;
        await away.page.evaluate(t => { window.__desk = new Promise(r => { const h = setInterval(() => { if ((document.querySelector('[data-testid="desk-watch-screen"]')?.textContent || '').split('\n').some(l => l.trim() === t)) { clearInterval(h); r(Date.now()); } }, 10); }); }, mark);
        const t0 = Date.now(); tmux('send-keys', '-t', home.pane, `echo ${mark}`, 'Enter');
        got.push(await Promise.race([away.page.evaluate(() => window.__desk), pause(15000).then(() => NaN)]) - t0); await pause(700);
    }
    await click(away.page, '[data-testid="desk-watch-close"]');
    return { ms: round(med(got)), worstMs: round(Math.max(...got)) };
}
const rtc = p => p.evaluate(async () => { const o = {}; for (const pc of window.__pcs || []) { if (pc.connectionState !== 'connected') continue; (await pc.getStats()).forEach(s => {
    if (s.type === 'inbound-rtp' && s.kind === 'audio') Object.assign(o, { got: s.packetsReceived, lost: s.packetsLost, jb: s.jitterBufferDelay, n: s.jitterBufferEmittedCount, hidden: s.concealedSamples, total: s.totalSamplesReceived, bytes: s.bytesReceived });
    if (s.type === 'candidate-pair' && s.nominated && s.currentRoundTripTime !== undefined) o.rtt = s.currentRoundTripTime; }); } return o; });
async function voice(a, b) {
    for (const s of [a, b]) if (!await s.page.$('[data-testid="voice-panel"][data-voice-phase="on"]')) { await s.page.waitForSelector('[data-testid="voice-enable"]:not([disabled])', { timeout: 15000 }); await click(s.page, '[data-testid="voice-enable"]'); await s.page.waitForSelector('[data-testid="voice-panel"][data-voice-phase="on"]', { timeout: 20000 }); await click(s.page, '[data-testid="voice-mode-open"]'); }
    await until(async () => (await rtc(a.page)).bytes > 0 && (await rtc(b.page)).bytes > 0, 45000, 'voice connected', 300);
    await pause(5000); const x = await rtc(b.page); await pause(15000); const y = await rtc(b.page);
    const buffer = (y.jb - x.jb) / (y.n - x.n) * 1000;
    return { rttMs: round(y.rtt * 1000), bufferMs: round(buffer), hiddenPct: +((y.hidden - x.hidden) / (y.total - x.total) * 100).toFixed(2), lostPct: +((y.lost - x.lost) / (y.lost - x.lost + y.got - x.got) * 100).toFixed(2), oneWayEstimateMs: round(y.rtt * 500 + buffer + 40) };
}

(async () => {
    for (const k of ['OMO_LAT_IMAGE', 'OMO_LAT_NODE', 'OMO_LAT_TMUX']) if (!env[k]) throw new Error(`Set ${k}.`);
    fs.mkdirSync(OUT, { recursive: true }); fs.mkdirSync(path.join(W, 'home'), { recursive: true }); fs.mkdirSync(path.join(W, 'away'), { recursive: true }); fs.writeFileSync(path.join(W, 'inner.cjs'), INNER);
    if (env.OMO_LAT_WORLD) fs.copyFileSync(env.OMO_LAT_WORLD, path.join(W, 'world.json')); if (env.OMO_LAT_AREAS) fs.copyFileSync(env.OMO_LAT_AREAS, path.join(W, 'areas.json'));
    const res = { startedAt: new Date().toISOString(), cases: [], failures: [] }; let home, away;
    try {
        docker('network', 'create', TAG); home = start('home'); away = start('away', home.ip);
        await Promise.all([open(home), open(away)]);
        await panel(home.page); await click(home.page, '[data-testid="remote-tab-host"]'); await typeInto(home.page, '[data-testid="remote-room-name"]', 'Ana');
        await typeInto(home.page, '[data-testid="remote-room-server"]', 'http://127.0.0.1:8787'); await typeInto(home.page, '[data-testid="remote-room-owner-token"]', fs.readFileSync(path.join(W, 'owner'), 'utf8'));
        if (await home.page.$eval('[data-testid="remote-room-seed"]', e => e.checked)) await click(home.page, '[data-testid="remote-room-seed"]');
        await click(home.page, '[data-testid="remote-room-host"]'); await joined(home.page);
        await home.page.select('[data-testid="remote-room-invite-role"]', 'builder'); await click(home.page, '[data-testid="remote-room-invite"]');
        await home.page.waitForSelector('[data-testid="remote-room-invite-link"]', { timeout: 10000 }); const link = await home.page.$eval('[data-testid="remote-room-invite-link"]', e => e.value);
        await panel(away.page); await click(away.page, '[data-testid="remote-tab-join"]'); await typeInto(away.page, '[data-testid="remote-room-name"]', 'Ben'); await typeInto(away.page, '[data-testid="remote-room-link"]', link);
        await click(away.page, '[data-testid="remote-room-join"]'); await joined(away.page);
        for (const s of [home, away]) { await panel(s.page, false); await until(async () => Object.keys(JSON.parse(await s.page.$eval(CANVAS, c => c.dataset.peerPositions || '{}'))).length, 20000, 'sees the other person'); }
        if (env.OMO_LAT_AREAS) res.signs = await until(async () => { const s = JSON.parse(await away.page.$eval(CANVAS, c => c.dataset.roomLoops || '{}')); return Object.keys(s).length && s; }, 20000, 'door signs');
        for (const c of CASES) {
            shape(home, away, c); shape(away, home, c); await pause(2500);
            const row = { ...c }, step = async (k, fn) => { try { row[k] = await Promise.race([fn(), pause(120000).then(() => { throw new Error('took over 2 minutes'); })]); } catch (e) { row[k] = null; for (const s of [home, away]) await s.page.screenshot({ path: path.join(OUT, `fail-${k}-${s.side}.png`) }).catch(() => 0); res.failures.push(`${c.rtt} ms ${k}: ${e.message}`); } console.log(c.rtt, k, row[k] === null ? res.failures[res.failures.length - 1] : JSON.stringify(row[k])); };
            await step('check', async () => { await panel(away.page); await click(away.page, '[data-testid="remote-room-check"]'); await until(() => away.page.$eval('[data-testid="remote-room-check"]', e => e.disabled), 3000, 'check starts'); await until(() => away.page.$eval('[data-testid="remote-room-check"]', e => !e.disabled), 30000, 'check ends'); const t = await away.page.$eval('[data-testid="remote-room-link-quality"]', e => e.textContent.replace(/\s*Check connection$/, '')); await panel(away.page, false); return t; });
            await step('walkAway', () => walk(away, home, ['a', 'd'])); await step('walkHome', () => walk(home, away, ['a', 'd']));
            await step('chat', () => chat(away, home)); await step('chatBack', () => chat(home, away)); await step('editMs', () => edit(away, home)); await step('desk', () => desk(home, away)); await step('voice', () => voice(home, away));
            res.cases.push(row);
        }
        // pictures, and a click on the HQ board opens its Discord channel
        const p = away.page; await panel(p, false); shape(home, away, { rtt: 0 }); shape(away, home, { rtt: 0 });
        if (await p.$('[data-testid="desk-watch-close"]')) await click(p, '[data-testid="desk-watch-close"]');
        await click(p, '[data-testid="overview-mode"]'); await pause(4000); await p.screenshot({ path: path.join(OUT, 'overview.png') }); await click(p, '[data-testid="walk-mode"]'); await pause(800);
        const sign = JSON.parse(fs.readFileSync(path.join(W, 'world.json'), 'utf8')).entities.find(e => e.id === 'sign-hq');
        if (sign && env.OMO_LAT_AREAS) {
            await p.$eval(CANVAS, (c, s) => { window.__opened = []; window.open = u => { window.__opened.push(String(u)); return null; }; c.omoStandAt({ x: s.x, z: s.z + 3.4, yaw: 0, pitch: 0.06 }); }, sign.transform); await pause(2500);
            await p.screenshot({ path: path.join(OUT, 'board.png') }); const b = await p.$eval(CANVAS, c => { const r = c.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
            await p.mouse.click(...b); res.boardOpens = await until(() => p.evaluate(() => window.__opened[0]), 5000, 'the board opens a link').catch(e => { res.failures.push(e.message); });
            await p.$eval(CANVAS, c => c.omoStandAt({ x: 0, z: 2, yaw: 0, pitch: 0.04 })); await pause(2500); await p.screenshot({ path: path.join(OUT, 'plaza.png') });
        }
        await panel(away.page); await away.page.screenshot({ path: path.join(OUT, 'away.png') }); await home.page.screenshot({ path: path.join(OUT, 'home.png') });
        // leave and come back with the saved membership, on the slowest link
        await click(away.page, '[data-testid="remote-room-leave"]'); await until(async () => !Object.keys(JSON.parse(await home.page.$eval(CANVAS, c => c.dataset.peerPositions || '{}'))).length, 15000, 'avatar gone');
        await panel(away.page); await away.page.waitForSelector('[data-testid="remote-room-saved"] button', { timeout: 10000 }); await click(away.page, '[data-testid="remote-room-saved"] button'); await joined(away.page);
        res.rejoined = await until(async () => Object.values(JSON.parse(await home.page.$eval(CANVAS, c => c.dataset.peerPositions || '{}')))[0]?.name, 15000, 'back in the room');
        res.pageErrors = { home: home.errors, away: away.errors };
    } catch (e) { res.failures.push(e.stack.split('\n').slice(0, 3).join(' | ')); for (const s of [home, away]) if (s?.page) await s.page.screenshot({ path: path.join(OUT, `fail-${s.side}.png`) }).catch(() => 0); }
    finally {
        fs.writeFileSync(path.join(OUT, 'latency.json'), JSON.stringify(res, null, 1)); console.log(JSON.stringify({ failures: res.failures, rejoined: res.rejoined, signs: res.signs, pageErrors: res.pageErrors }, null, 1));
        for (const s of [home, away]) if (s) { for (const l of ['server', 'app', 'chrome']) try { fs.copyFileSync(path.join(W, s.side, `${l}.log`), path.join(OUT, `${s.side}-${l}.log`)); } catch { /* not started */ } if (!env.OMO_LAT_KEEP) try { docker('rm', '-f', s.name); } catch { /* gone */ } }
        if (!env.OMO_LAT_KEEP) { try { docker('network', 'rm', TAG); } catch { /* gone */ } fs.rmSync(W, { recursive: true, force: true }); }
        process.exit(res.failures.length ? 1 : 0);
    }
})();
