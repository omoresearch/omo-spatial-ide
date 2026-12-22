#!/usr/bin/env node
// follow-you desks: opt-in autostart, live on a real machine. Turns autostart ON (launchd on a Mac / systemd user unit on
// Linux), proves the helper is started by it (and restarted after a crash), then turns it OFF and proves the files are
// gone. Uses the product's own setAutostart + probe, on a PRIVATE desk share (fya<pid>), never the real shared desks.
// Refuses to run when that machine already has the Omo autostart installed (it would replace it). Leaves the machine as
// it found it: only this run's share, its helper and its tmux are removed.
//   node scripts/follow-you-autostart-live.cjs <ssh target>
const path = require('node:path'), cp = require('node:child_process');
const ROOT = path.resolve(__dirname, '..');
const remote = require(path.join(ROOT, 'extension', 'lib', 'node', 'remote-desk.js'));
const RUNTIME = path.join(ROOT, 'runtime');
const target = process.argv[2];
const pause = ms => new Promise(r => setTimeout(r, ms));
const ssh = cmd => cp.spawnSync('ssh', ['-T', '-o', 'BatchMode=yes', '--', target, `/bin/sh -c '${cmd}'`], { encoding: 'utf8', timeout: 20000 }).stdout.trim();
const SHARE = `fya${process.pid}`;
// the helper of THIS share only: the parent of the host holding data-<share>/spatial-host.lock
const helperPid = () => ssh(`H=$(cat "$HOME/.omo-desk/data-${SHARE}/spatial-host.lock" 2>/dev/null); [ -n "$H" ] && kill -0 "$H" 2>/dev/null && P=$(ps -o ppid= -p "$H" | tr -d " ") && ps -o command= -p "$P" | grep -q "omo_helper[.]py serve" && echo $P`);
(async () => {
    const out = { target };
    const hash = remote.runtimeHash(RUNTIME);
    const m = { label: target, target };
    let ok = false, started = false, offDone = false;
    try {
        const installed = ssh('ls ~/Library/LaunchAgents/space.omo.desk-helper.plist ~/.config/systemd/user/omo-desk-helper.service 2>/dev/null');
        if (installed) { out.refused = `Omo autostart is already installed there (${installed}); not touching it`; throw new Error(out.refused); }
        started = true;
        // the runtime must be on that machine first (a desk was opened once): upload it like the app does
        const { facts } = await remote.probeMachine(m, hash, process.env);
        if (!facts.runtime) await remote.uploadRuntime(target, RUNTIME, hash, process.env);
        let t0 = Date.now();
        const on = await remote.setAutostart(m, true, hash, process.env, SHARE);
        out.on = { ...on, ms: Date.now() - t0 };
        let pid = '';
        for (let i = 0; i < 40 && !pid; i++) { await pause(250); pid = helperPid(); }
        out.startedByAutostart = { pid: pid || null, ms: Date.now() - t0 };
        out.probeSaysOn = (await remote.probeMachine(m, hash, process.env)).facts.autostart === true;
        // crash: launchd / systemd restarts it (ThrottleInterval / RestartSec 30 s)
        if (pid) {
            ssh(`kill -9 ${pid}`);
            t0 = Date.now(); let again = '';
            for (let i = 0; i < 100 && (!again || again === pid); i++) { await pause(500); again = helperPid(); }
            out.restartAfterCrash = { pid: again || null, ms: Date.now() - t0 };
        }
        // a desk on the shared helper, with a loop, must survive turning autostart off (launchd bootout / systemctl disable)
        const os = require('node:os'), fs = require('node:fs');
        const { RuntimeHost } = require(path.join(ROOT, 'extension', 'lib', 'node', 'runtime-host.js'));
        const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'omo-fya-'));
        const local = new RuntimeHost({ dataDir: path.join(scratch, 'd'), tmuxSocket: `omo-fya-${process.pid}`, hostScript: path.join(RUNTIME, 'omo_spatial_host.py') }, process.env);
        const store = new remote.DeskMachineStore(path.join(scratch, 'machines.json'));
        const router = new remote.DeskRouter(local, store, RUNTIME, process.env, 15000, undefined, `a${process.pid}`, SHARE);
        const r = router.remoteFor(store.save({ label: target, target }));
        await r.start();
        const ws = await r.request('open', { stationId: 'fya', projectUri: 'file:///fya', projectDir: r.remoteHome, name: 'Autostart check' });
        const tab = ws.tabs.find(t => t.state === 'running');
        const { viewId } = await r.request('attach', { workspaceId: ws.id, tabId: tab.id, cols: 80, rows: 22 });
        await pause(800);
        await r.request('input', { viewId, data: 'i=0; while :; do i=$((i+1)); echo "tick $i"; sleep 0.5; done\r' });
        await pause(1500);
        await r.request('detach', { viewId }); await router.stopAll();
        out.deskOnSharedHelper = ws.id;
        const off = await remote.setAutostart(m, false, hash, process.env, SHARE);
        offDone = off.ok;
        await pause(2000);
        const tm = `T=$HOME/.omo-desk/bin/tmux; [ -x $T ] || T=$(command -v tmux); $T -L omo-desk-${SHARE}`;
        const a1 = ssh(`${tm} capture-pane -p -t "$(${tm} list-panes -a -F "#{pane_id}" | head -n 1)" | grep -E "^tick" | tail -n 1`);
        await pause(3000);
        const a2 = ssh(`${tm} capture-pane -p -t "$(${tm} list-panes -a -F "#{pane_id}" | head -n 1)" | grep -E "^tick" | tail -n 1`);
        out.deskAfterOff = { first: a1, later: a2, stillRunning: !!a1 && !!a2 && a1 !== a2 };
        await local.stop(); fs.rmSync(scratch, { recursive: true, force: true });
        out.off = off;
        out.probeSaysOff = (await remote.probeMachine(m, hash, process.env)).facts.autostart !== true;
        out.filesLeft = ssh('ls ~/Library/LaunchAgents/space.omo.desk-helper.plist ~/.config/systemd/user/omo-desk-helper.service ~/.omo-desk/autostart.sh 2>/dev/null');
        out.helperStillRunsAfterOff = !!helperPid();
        ok = on.ok && !!pid && out.probeSaysOn && off.ok && out.probeSaysOff && !out.filesLeft && !!out.restartAfterCrash?.pid && out.deskAfterOff.stillRunning;
    } catch (e) { out.error = e.message; }
    finally {
        // leave it as found: only this run's share (its helper, its tmux with the one test desk, its folder)
        // never leave autostart installed after a failed run
        if (out.on?.ok && !offDone) out.offInFinally = await remote.setAutostart(m, false, hash, process.env, SHARE).catch(e => ({ ok: false, message: e.message }));
        if (started) {
            ssh(`D=$HOME/.omo-desk; P=$D/python/bin/python3; [ -x $P ] || P=$(command -v python3.12 || command -v python3); for h in $D/runtime-*/omo_helper.py; do OMO_DATA=$D/data-${SHARE} $P -I -B $h stop 2>/dev/null; break; done; T=$D/bin/tmux; [ -x $T ] || T=$(command -v tmux); $T -L omo-desk-${SHARE} kill-server 2>/dev/null; rm -rf $D/data-${SHARE}; true`);
            out.after = { helper: helperPid() || null };
        }
    }
    console.log(`FOLLOW-YOU-AUTOSTART ${JSON.stringify(out)}`);
    process.exit(ok ? 0 : 1);
})();
