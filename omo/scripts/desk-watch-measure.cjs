#!/usr/bin/env node
// presence v1 — measure read-only desk watching between two machines with the IDE's OWN backend code
// (RuntimeHost + OmoRuntimeServiceImpl for a real tmux desk, RemoteRoomClient for the room). No browser.
//
//   node scripts/desk-watch-measure.cjs share --server URL (--owner-key-file F | --invite-file F | --code CODE) --name NAME [--out F]
//   node scripts/desk-watch-measure.cjs watch --server URL (--invite-file F | --code CODE) --name NAME [--out F]
// --invite-file holds "<roomId> <omoinv1...>" (mode 0600); the server URL must be https, or http on loopback.
//
// share: opens a scratch desk (own tmux socket + data dir), shares it read-only, pumps its screen the way the
//        app does (runtime poll -> pushDeskScreen, <= 10 fps), waits for a watcher, then types N marker lines
//        into the real shell. The watcher acknowledges each marker by moving its avatar (pose x encodes the
//        marker). Latency = ack arrival - type time - half the measured avatar round trip.
//        Also checks: a fixture key on screen never reaches the watcher; Stop sharing ends the watch.
// watch: joins with a room code, watches the first shared desk, acks markers, echoes the sharer's avatar.
// Everything it starts is removed at the end (tmux server, data dir).
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const ROOT = path.resolve(__dirname, '..');
const lib = n => require(path.join(ROOT, 'extension', 'lib', n));
const { RemoteRoomClient } = lib('node/remote-room-client.js');

const args = (() => { const a = { _: [] }; const v = process.argv.slice(2); for (let i = 0; i < v.length; i++) { if (v[i].startsWith('--')) a[v[i].slice(2)] = v[i + 1], i++; else a._.push(v[i]); } return a; })();
const ROLE = args._[0];
const PROBES = Number(args.probes || 20);
const ACK_Z = 1.25, PING_Z = -1.25, ECHO_Z = -0.75;
const FAKE_KEY = 'sk-proj' + 'MEASUREFAKE0123456789abcdefgh'; // fixture, not a real key
const sleep = ms => new Promise(r => setTimeout(r, ms));
const stats = xs => { const s = [...xs].sort((a, b) => a - b); const q = p => s[Math.min(s.length - 1, Math.floor(s.length * p))]; return s.length ? { n: s.length, p50: Math.round(q(0.5)), p95: Math.round(q(0.95)), max: Math.round(s[s.length - 1]), min: Math.round(s[0]) } : { n: 0 }; };
const log = (...m) => console.log(`[${ROLE} ${new Date().toISOString().slice(11, 23)}]`, ...m);
async function until(fn, ms, what) { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(5); } throw new Error(`timeout: ${what}`); }
function memStore() {
    const rooms = new Map(), claims = new Map();
    return {
        token: async (s, r) => { const e = [...rooms.values()].find(x => x.server === s && x.roomId === r); return e ? { token: e.token, memberId: e.memberId } : undefined; },
        save: async e => { rooms.set(`${e.server}|${e.roomId}|${e.memberId}`, e); }, remove: async () => {}, list: async () => [],
        claim: (s, r, m, c) => { const k = `${s}|${r}|${m}`; if (claims.has(k) && claims.get(k) !== c) return false; claims.set(k, c); return true; },
        release: c => { for (const [k, v] of claims) if (v === c) claims.delete(k); }
    };
}
const out = { role: ROLE, machine: `${os.hostname()} (${process.platform} ${process.arch}, node ${process.version})`, checks: {} };
const check = (k, ok, d) => { out.checks[k] = { pass: !!ok, ...(d !== undefined ? { detail: d } : {}) }; log(ok ? 'PASS' : 'FAIL', k, d === undefined ? '' : JSON.stringify(d).slice(0, 200)); };

async function join(client) {
    if (args['owner-key-file']) {
        const key = fs.readFileSync(args['owner-key-file'], 'utf8').trim();
        return client.host({ server: args.server, ownerToken: key, roomId: key.split('.')[1] }, { name: args.name });
    }
    if (args['invite-file']) { // a signed single-use invite from `omo-room-server invite` (the IDE's link format)
        const [room, inv] = fs.readFileSync(args['invite-file'], 'utf8').trim().split(/\s+/);
        return client.joinInvite(`${args.server.replace(/\/+$/, '')}/omo-room/join/${room}#invite=${inv}`, { name: args.name });
    }
    return client.joinCode(args.server, args.code, { name: args.name });
}

async function share() {
    const { RuntimeHost } = lib('node/runtime-host.js');
    const { OmoRuntimeServiceImpl } = lib('node/omo-runtime-service.js');
    const { discoverRuntime } = lib('node/runtime-discovery.js');
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'omo-dwm-'));
    const sock = `omo-dwm-${process.pid}`;
    const env = { ...process.env, OMO_SPATIAL_DATA: path.join(scratch, 'data'), OMO_SPATIAL_TMUX_SOCKET: sock };
    const locations = discoverRuntime(env);
    const host = new RuntimeHost(locations, env);
    const service = new OmoRuntimeServiceImpl(host);
    const client = new RemoteRoomClient({ store: memStore(), handshakeMs: 15000 });
    let pumping = true;
    try {
        const project = path.join(scratch, 'project'); fs.mkdirSync(project);
        const ws = await service.openWorkspace({ stationId: 'terminal', projectUri: require('node:url').pathToFileURL(project).href, name: 'Watched desk' });
        const tab = ws.tabs.find(t => t.state === 'running');
        const { viewId } = await service.attach({ workspaceId: ws.id, tabId: tab.id, cols: 80, rows: 22, stationId: 'terminal' });
        let screen = { lines: [], cols: 80, rows: 22, sequence: 0 };
        // The runtime poll the app's desk monitor uses; its frame is what the sharer's own monitor shows.
        const poller = (async () => { while (pumping) { const r = await service.poll({ viewId, afterSequence: screen.sequence }); if (r.frame) screen = { lines: r.frame.lines, cols: r.frame.cols, rows: r.frame.rows, sequence: r.frame.sequence }; } })();
        await until(() => /[$%#>]\s*$/m.test(screen.lines.join('\n')), 20000, 'shell prompt');
        await service.input({ viewId, data: "PS1='desk$ '; clear\r" }); await sleep(500);

        const t0 = Date.now(); await join(client); out.joinMs = Date.now() - t0;
        out.room = { server: args.server, role: client.status().role, members: client.status().members.map(m => m.name) };
        await client.shareDesk('terminal', true, 'idle');
        check('desk shared read-only (owner opt-in)', client.deskView().mine.length === 1);
        // The app's pump: at most 10 fps, only when the screen changed, only while someone watches.
        let lastSeq = -1, lastWatchers = '';
        const pump = setInterval(() => { const m = client.deskView().mine[0]; if (!m) return; const w = m.watchers.map(x => x.id).join(','); if (screen.sequence === lastSeq && w === lastWatchers) return; lastSeq = screen.sequence; lastWatchers = w; client.pushDeskScreen('terminal', screen); }, 100);
        log('waiting for a watcher...');
        await until(() => client.deskView().mine[0]?.watchers.length > 0, Number(args.wait || 120) * 1000, 'a watcher');
        check('sharer sees who watches', true, client.deskView().mine[0].watchers.map(w => w.name));
        const watcherId = client.deskView().mine[0].watchers[0].id;
        const peerPose = () => client.status().members.find(m => m.id === watcherId)?.pose;
        await sleep(1500);

        // Avatar round trip: I move (z = PING_Z, x = k); the watcher echoes (z = ECHO_Z, same x).
        const rtt = [];
        for (let k = 0; k < 20; k++) {
            const x = Math.round((k * 0.2 - 2) * 1000) / 1000, s = performance.now();
            client.update({ x, z: PING_Z, yaw: 0, pitch: 0 });
            try { await until(() => { const p = peerPose(); return p && Math.abs(p.z - ECHO_Z) < 1e-6 && Math.abs(p.x - x) < 1e-6; }, 3000, 'echo'); rtt.push(performance.now() - s); } catch { /* lost */ }
            await sleep(120);
        }
        out.avatarRoundTripMs = stats(rtt);
        client.update({ x: 0, z: 0, yaw: 0, pitch: 0 }); await sleep(300); // leave the ping lane
        const half = (out.avatarRoundTripMs.p50 || 0) / 2;

        // Typed in the real shell -> line visible on the watcher's copy (minus the ack's trip back).
        const lat = [], local = [];
        for (let i = 0; i < PROBES; i++) {
            const x = Math.round((i * 0.25 - 5) * 1000) / 1000, mark = `omo-probe-${process.pid}-${i}`, s = performance.now();
            await service.input({ viewId, data: `echo ${mark}\r` });
            // Split: when did THIS machine's own desk screen show the line (shell + tmux + runtime poll)?
            void until(() => screen.lines.some(l => l.trim() === mark), 5000, 'local').then(() => local.push(performance.now() - s)).catch(() => undefined);
            try { await until(() => { const p = peerPose(); return p && Math.abs(p.z - ACK_Z) < 1e-6 && Math.abs(p.x - x) < 1e-6; }, 5000, `ack ${i}`); lat.push(performance.now() - s - half); } catch { log('lost probe', i); }
            await sleep(300 + (i * 37 % 100) * 2);
        }
        check('every typed line reached the watcher', lat.length === PROBES, { got: lat.length, of: PROBES });
        out.typeToWatcherMs = stats(lat);
        out.typeToOwnScreenMs = stats(local); // the part spent on the sharer's machine before anything is sent
        // A fixture key on the screen: the watcher must see it hidden (it reports via avatar z).
        await service.input({ viewId, data: `echo OPENAI_API_KEY=${FAKE_KEY}\r` });
        await sleep(1500);
        const m = client.deskView().mine[0];
        out.bandwidth = { frames: m.sentFrames, bytes: m.sentBytes, bytesPerFrame: Math.round(m.sentBytes / Math.max(1, m.sentFrames)) };
        // Stop sharing -> the watcher's copy ends; nothing more is sent.
        await client.shareDesk('terminal', false);
        const sentBefore = out.bandwidth.frames;
        await service.input({ viewId, data: 'echo after-stop\r' }); await sleep(800);
        check('after Stop, no frame leaves this machine', client.pushDeskScreen('terminal', screen) === 0 && sentBefore === out.bandwidth.frames);
        await sleep(2500); // let the watcher report
        clearInterval(pump);
        await service.detach(viewId).catch(() => undefined);
    } finally {
        pumping = false;
        client.dispose();
        await host.stop().catch(() => undefined);
        if (locations.tmux) cp.spawnSync(locations.tmux, ['-L', sock, 'kill-server'], { stdio: 'ignore', timeout: 5000 });
        fs.rmSync(scratch, { recursive: true, force: true });
    }
}

async function watch() {
    const client = new RemoteRoomClient({ store: memStore(), handshakeMs: 15000 });
    try {
        const t0 = Date.now(); await join(client); out.joinMs = Date.now() - t0;
        out.room = { server: args.server, role: client.status().role };
        const share = await until(() => client.deskView().shares[0], Number(args.wait || 120) * 1000, 'a shared desk');
        check('others see only member, desk and a state word', JSON.stringify(Object.keys(share).sort()) === JSON.stringify(['desk', 'member', 'memberName', 'state']), share);
        const w0 = Date.now(); await client.watchDesk(share.member, share.desk, true);
        const first = await until(() => client.deskView().watching[0]?.frames > 0 && client.deskView().watching[0], 10000, 'first frame');
        out.firstScreenMs = Date.now() - w0;
        check('full screen arrives on watch', first.lines.some(l => l.includes('desk$')), first.lines.filter(Boolean).slice(0, 3));
        let seq = -1, acked = new Set(), keySeen = false, hidden = false, ended, echoed;
        const sharerPose = () => client.status().members.find(m => m.id === share.member)?.pose;
        const end = Date.now() + Number(args.wait || 180) * 1000;
        while (Date.now() < end) {
            const v = await client.waitDesks(seq, 200); seq = v.seq;
            const w = v.watching[0];
            if (w) {
                for (const l of w.lines) {
                    const mm = /^omo-probe-\d+-(\d+)$/.exec(l.trim());
                    if (mm && !acked.has(mm[1])) { acked.add(mm[1]); client.update({ x: Math.round((Number(mm[1]) * 0.25 - 5) * 1000) / 1000, z: ACK_Z, yaw: 0, pitch: 0 }); }
                    if (l.includes(FAKE_KEY)) keySeen = true;
                    if (/OPENAI_API_KEY=\[hidden by Omo\]/.test(l)) hidden = true;
                }
                if (w.ended) { ended = w.ended; break; }
            }
            const p = sharerPose();
            if (p && Math.abs(p.z - PING_Z) < 1e-6 && p.x !== echoed) { echoed = p.x; client.update({ x: p.x, z: ECHO_Z, yaw: 0, pitch: 0 }); } // echo each ping once
        }
        check('fixture key shown as [hidden by Omo], never in clear', hidden && !keySeen);
        check('Stop sharing ends the watch on this side', ended === 'unshared', ended);
        out.watchedFrames = client.deskView().watching[0]?.frames;
        out.watchedScreen = client.deskView().watching[0]?.lines.filter(Boolean).slice(-6);
        out.markersSeen = acked.size;
    } finally { client.dispose(); }
}

(async () => {
    let code = 1;
    try { if (ROLE === 'share') await share(); else if (ROLE === 'watch') await watch(); else throw new Error('usage: share|watch'); code = Object.values(out.checks).every(c => c.pass) ? 0 : 1; }
    catch (e) { out.error = e.message; log('ERROR', e.message); }
    console.log(`DESK-WATCH-MEASURE ${JSON.stringify(out)}`);
    if (args.out) fs.writeFileSync(args.out, JSON.stringify(out, null, 1));
    setTimeout(() => process.exit(code), 200);
})();
