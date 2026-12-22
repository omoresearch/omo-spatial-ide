#!/usr/bin/env node
// follow-you desks v1 live run (Kaviru, 22 Dec 2026): two Omo windows share one desk on a REAL machine through its helper.
//   node scripts/follow-you-live.cjs <ssh target> [out.json]
// Window A opens a desk on <target> and starts a counting loop. Then A's ssh link is frozen (SIGSTOP: a lid-closed
// laptop whose link stays half-open). Window B opens the SAME desk and must see the loop still running. A is then
// thawed ("wake") and must continue. Also measures Your machines (list) and helper-down recovery. Uses its own desk
// share (fy<pid>) on the target, stopped and removed at the end. Needs extension/lib (npm run compile).
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), cp = require('node:child_process');
const ROOT = path.resolve(__dirname, '..');
const lib = n => require(path.join(ROOT, 'extension', 'lib', 'node', n));
const remote = lib('remote-desk.js');
const { RuntimeHost } = lib('runtime-host.js');
const { OmoRuntimeServiceImpl } = lib('omo-runtime-service.js');
const RUNTIME = path.join(ROOT, 'runtime');
const target = process.argv[2];
if (!target) { console.error('usage: follow-you-live.cjs <ssh target> [out.json]'); process.exit(2); }
const SHARE = `fy${process.pid}`;
const pause = ms => new Promise(r => setTimeout(r, ms));
const tick = t => { const x = t.split('\n').map(l => l.trim()).filter(l => /^tick \d+$/.test(l)).pop(); return x ? Number(x.split(' ')[1]) : 0; };

async function pollUntil(service, viewId, pred, ms) {
    const end = Date.now() + ms; let seq = 0, text = '';
    while (Date.now() < end) {
        const r = await service.poll({ viewId, afterSequence: seq, waitMs: 500 });
        if (r.frame) { seq = r.frame.sequence; text = r.frame.lines.join('\n'); }
        if (pred(text)) return { text, ok: true };
    }
    return { text, ok: false };
}

function windowOn(scratch, name) {
    const data = path.join(scratch, name); fs.mkdirSync(data);
    const local = new RuntimeHost({ dataDir: path.join(data, 'local'), tmuxSocket: `omo-fyl-${name}-${process.pid}`, hostScript: path.join(RUNTIME, 'omo_spatial_host.py') }, process.env);
    const store = new remote.DeskMachineStore(path.join(data, 'machines.json'));
    const router = new remote.DeskRouter(local, store, RUNTIME, process.env, 15000, undefined, `${name}${process.pid}`, SHARE);
    const m = store.save({ label: target, target });
    store.setDesk('fy-desk', m.id);
    return { local, store, router, m, service: new OmoRuntimeServiceImpl(local, router) };
}

(async () => {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'omo-fyl-'));
    const project = path.join(scratch, 'project'); fs.mkdirSync(project);
    const projectUri = require('node:url').pathToFileURL(project).href;
    const out = { from: `${os.hostname()} (${process.platform} ${process.arch})`, target, share: SHARE };
    const A = windowOn(scratch, 'a'), B = windowOn(scratch, 'b');
    let frozen, code = 1;
    try {
        let t0 = Date.now();
        const wsA = await A.service.openWorkspace({ stationId: 'fy-desk', projectUri, name: 'Follow desk' });
        out.openAms = Date.now() - t0;
        if (!wsA.machine?.remote) throw new Error(`A did not open remotely: ${JSON.stringify(wsA.machine)}`);
        out.helperA = A.router.remoteFor(A.m).helperInfo;
        const vA = (await A.service.attach({ workspaceId: wsA.id, tabId: wsA.tabs.find(t => t.state === 'running').id, cols: 80, rows: 22 })).viewId;
        await pollUntil(A.service, vA, t => /[$%#>]\s*$/m.test(t), 20000);
        await A.service.input({ viewId: vA, data: 'i=0; while :; do i=$((i+1)); echo "tick $i"; sleep 0.5; done\r' });
        const before = tick((await pollUntil(A.service, vA, t => tick(t) >= 3, 20000)).text);
        // Your machines from B (one ssh, the helper's desk list)
        t0 = Date.now();
        const list = await B.router.machineDesks();
        out.listMs = Date.now() - t0;
        out.list = { state: list[0].state, helper: list[0].helper, versionOk: list[0].versionOk, clients: list[0].clients, desks: list[0].desks.map(d => ({ name: d.name, busy: d.tabs.some(t => t.busy) })) };
        // "Lid close": freeze A's ssh. Its link stays half-open.
        frozen = A.router.remoteFor(A.m).pid; process.kill(frozen, 'SIGSTOP');
        out.frozenAt = before;
        t0 = Date.now();
        const wsB = await B.service.openWorkspace({ stationId: 'fy-desk', projectUri, name: 'Follow desk' });
        out.openBwhileAasleepMs = Date.now() - t0;
        out.sameDesk = wsB.id === wsA.id;
        out.helperB = B.router.remoteFor(B.m).helperInfo;
        const vB = (await B.service.attach({ workspaceId: wsB.id, tabId: wsB.tabs.find(t => t.state === 'running').id, cols: 80, rows: 22 })).viewId;
        const seenB = tick((await pollUntil(B.service, vB, t => tick(t) > before + 4, 20000)).text);
        out.seenByBwhileAasleep = seenB;
        // FY_SLEEP_S: keep A "asleep" that long (past sshd's keep-alive, the server drops A's link and A must reconnect).
        const sleepS = Number(process.env.FY_SLEEP_S || 3);
        out.sleepS = sleepS;
        await pause(sleepS * 1000);
        // "Wake": thaw A. Short sleep: its next poll continues on the same link. Long sleep: the link is gone, so A
        // re-opens the desk the way the desk console does (reconnecting -> open -> attach) and must find the loop.
        process.kill(frozen, 'SIGCONT'); frozen = undefined;
        t0 = Date.now();
        let afterA;
        try { afterA = await pollUntil(A.service, vA, t => tick(t) > seenB, sleepS > 60 ? 8000 : 20000); if (!afterA.ok) throw new Error('no new frames on the old view'); } catch (e) {
            out.wakeLinkLost = e.message.slice(0, 80);
            let ws;
            for (let i = 0; i < 20 && !ws; i++) { try { ws = await A.service.openWorkspace({ stationId: 'fy-desk', projectUri, name: 'Follow desk' }); if (!ws.machine?.remote) { ws = undefined; A.router.clearFailure(A.m.id); await pause(1000); } } catch { await pause(1000); } }
            if (!ws) throw new Error('A did not reconnect after wake');
            out.wakeSameDesk = ws.id === wsA.id;
            const v = (await A.service.attach({ workspaceId: ws.id, tabId: ws.tabs.find(t => t.state === 'running').id, cols: 80, rows: 22 })).viewId;
            afterA = await pollUntil(A.service, v, t => tick(t) > seenB, 20000);
        }
        out.wakeToFrameMs = Date.now() - t0;
        out.seenByAafterWake = tick(afterA.text);
        // Helper down: kill the helper on the target; the desk keeps running; B's next open starts a fresh helper.
        // the helper of THIS run's share only: its pid is the parent of the host that holds data-<share>/spatial-host.lock
        const kill = cp.spawnSync('ssh', ['-T', '-o', 'BatchMode=yes', '--', target, `/bin/sh -c 'H=$(cat "$HOME/.omo-desk/data-${SHARE}/spatial-host.lock"); P=$(ps -o ppid= -p "$H" | tr -d " "); ps -o command= -p "$P" | grep -q "omo_helper.py serve" && kill -9 "$P" && echo killed $P'`], { encoding: 'utf8', timeout: 20000 });
        out.helperKill = kill.stdout.trim() || kill.stderr.trim();
        await pause(2000);
        await B.router.stopAll(); B.router.clearFailure(B.m.id);
        t0 = Date.now();
        const wsB2 = await B.service.openWorkspace({ stationId: 'fy-desk', projectUri, name: 'Follow desk' });
        out.afterHelperDownOpenMs = Date.now() - t0;
        out.afterHelperDownSameDesk = wsB2.id === wsA.id;
        const vB2 = (await B.service.attach({ workspaceId: wsB2.id, tabId: wsB2.tabs.find(t => t.state === 'running').id, cols: 80, rows: 22 })).viewId;
        const seenB2 = tick((await pollUntil(B.service, vB2, t => tick(t) > out.seenByAafterWake + 2, 20000)).text);
        out.afterHelperDownTick = seenB2;
        await B.service.input({ viewId: vB2, data: '\u0003' });
        code = out.sameDesk && seenB > before + 4 && out.seenByAafterWake > seenB && out.afterHelperDownSameDesk && seenB2 > out.seenByAafterWake ? 0 : 1;
    } catch (e) {
        out.error = e.message;
    } finally {
        if (frozen) try { process.kill(frozen, 'SIGCONT'); } catch { /* gone */ }
        await A.router.stopAll().catch(() => undefined);
        await B.router.forgetAll().catch(() => undefined);
        await A.local.stop(); await B.local.stop();
        for (const n of ['a', 'b']) cp.spawnSync('tmux', ['-L', `omo-fyl-${n}-${process.pid}`, 'kill-server'], { stdio: 'ignore' });
        fs.rmSync(scratch, { recursive: true, force: true });
    }
    console.log(`FOLLOW-YOU-LIVE ${JSON.stringify(out)}`);
    if (process.argv[3]) fs.writeFileSync(process.argv[3], JSON.stringify(out, null, 1));
    process.exit(code);
})();
