#!/usr/bin/env node
// SSH desks: measure a desk on another machine with the IDE's own backend code (no browser).
//   node scripts/ssh-desk-measure.cjs <ssh target> [out.json]
// Needs extension/lib (npm run compile) and runtime/ beside it. Starts a scratch local host only for the
// fallback path; the remote desk gets its own tmux socket and data dir, removed at the end.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const ROOT = path.resolve(__dirname, '..');
const lib = n => require(path.join(ROOT, 'extension', 'lib', 'node', n));
const remote = lib('remote-desk.js');
const { RuntimeHost } = lib('runtime-host.js');
const { OmoRuntimeServiceImpl } = lib('omo-runtime-service.js');
const RUNTIME = path.join(ROOT, 'runtime');

const target = process.argv[2];
if (!target) { console.error('usage: ssh-desk-measure.cjs <ssh target> [out.json]'); process.exit(2); }

async function pollUntil(service, viewId, pred, ms) {
    const end = Date.now() + ms; let seq = 0, text = '';
    while (Date.now() < end) {
        const r = await service.poll({ viewId, afterSequence: seq });
        if (r.frame) { seq = r.frame.sequence; text = r.frame.lines.join('\n'); }
        if (pred(text)) return { text, ok: true };
    }
    return { text, ok: false };
}

(async () => {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'omo-sshm-'));
    const ide = `m${process.pid}`;
    const local = new RuntimeHost({ dataDir: path.join(scratch, 'data'), tmuxSocket: `omo-sshm-${process.pid}`, hostScript: path.join(RUNTIME, 'omo_spatial_host.py') }, process.env);
    const store = new remote.DeskMachineStore(path.join(scratch, 'machines.json'));
    const router = new remote.DeskRouter(local, store, RUNTIME, process.env, 15000, undefined, ide, process.env.OMO_MEASURE_SHARE || ide); // follow-you: own share unless asked
    const service = new OmoRuntimeServiceImpl(local, router);
    const out = { from: `${os.hostname()} (${process.platform} ${process.arch})`, target };
    let code = 1;
    try {
        let t0 = Date.now();
        const { result } = await remote.probeMachine({ label: target, target }, remote.runtimeHash(RUNTIME), process.env);
        out.probe = { ms: Date.now() - t0, kind: result.kind, message: result.message };
        if (!result.ok) throw new Error(result.message);
        const m = store.save({ label: target, target });
        store.setDesk('measure-desk', m.id);
        const project = path.join(scratch, 'project'); fs.mkdirSync(project);
        t0 = Date.now();
        const ws = await service.openWorkspace({ stationId: 'measure-desk', projectUri: require('node:url').pathToFileURL(project).href, name: 'Measure desk' });
        out.openMs = Date.now() - t0;
        if (!ws.machine?.remote) throw new Error(`desk did not open remotely: ${JSON.stringify(ws.machine)}`);
        const tab = ws.tabs.find(t => t.state === 'running');
        const { viewId } = await service.attach({ workspaceId: ws.id, tabId: tab.id, cols: 80, rows: 22, stationId: 'measure-desk' });
        await pollUntil(service, viewId, t => /[$%#>]\s*$/m.test(t), 20000);
        out.connectToPromptMs = Date.now() - t0;
        const marker = `measure-${process.pid}`;
        const k0 = Date.now();
        await service.input({ viewId, data: `echo ${marker}; uname -s\r` });
        const first = await pollUntil(service, viewId, t => t.split('\n').some(l => l.trim() === marker) && t.split('\n').some(l => /^(Darwin|Linux)$/.test(l.trim())), 20000);
        out.firstInputEchoMs = Date.now() - k0;
        out.uname = first.text.split('\n').map(l => l.trim()).find(l => /^(Darwin|Linux)$/.test(l)) || '?';
        const lat = []; let typed = '';
        for (const ch of 'abcdefghijklmnopqrst') {
            typed += ch; const c0 = Date.now();
            await service.input({ viewId, data: ch });
            const r = await pollUntil(service, viewId, t => t.split('\n').some(l => l.trimEnd().endsWith(typed)), 5000);
            if (r.ok) lat.push(Date.now() - c0);
        }
        await service.input({ viewId, data: '\u0015' });
        lat.sort((a, b) => a - b);
        out.keyEcho = { n: lat.length, p50: lat[Math.floor(lat.length / 2)], p95: lat[Math.min(lat.length - 1, Math.floor(lat.length * 0.95))], max: lat[lat.length - 1] };
        out.agents = (await service.status({ workspaceId: ws.id })).agents.filter(a => a.available).map(a => a.kind);
        await service.detach(viewId);
        code = lat.length === 20 && out.uname !== '?' ? 0 : 1;
    } catch (e) {
        out.error = e.message;
    } finally {
        await router.forgetAll(); await local.stop();
        cp.spawnSync('tmux', ['-L', `omo-sshm-${process.pid}`, 'kill-server'], { stdio: 'ignore' });
        fs.rmSync(scratch, { recursive: true, force: true });
    }
    console.log(`SSH-DESK-MEASURE ${JSON.stringify(out)}`);
    if (process.argv[3]) fs.writeFileSync(process.argv[3], JSON.stringify(out, null, 1));
    process.exit(code);
})();
