#!/usr/bin/env node
/* Host desks in the real app: this tree's app + this tree's room server on owned ports, and a fixture `ssh` that plays the
 * host computer (a scratch home on this computer). No network, no real ~/.ssh, no model call. Stops only what it started.
 * OMO_HOST_DESK_SHOTS=<dir> keeps screenshots. */
'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto'), net = require('node:net');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const ROOT = path.resolve(__dirname, '..'), pause = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(String(p))); }); });
(async () => {
    const run = crypto.randomUUID().replaceAll('-', '').slice(0, 12), S = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'omo-hostdesk-'));
    const { discoverRuntime } = require('../extension/lib/node/runtime-discovery');
    const { worldFromRoomV1, validateWorld } = require('../extension/lib/common/world-model');
    const tmux = process.env.OMO_SPATIAL_TEST_TMUX || process.env.OMO_SPATIAL_TMUX || discoverRuntime(process.env).tmux;
    const python = ['/usr/bin/python3', '/usr/local/bin/python3', '/opt/homebrew/bin/python3'].find(p => fs.existsSync(p) && spawnSync(p, ['-c', 'import sys;sys.exit(0 if sys.version_info>=(3,11) else 1)']).status === 0);
    const port = await freePort(), socket = `omo-spatial-ci-${run}`, share = `ci${run}`, home = path.join(S, 'far home'), mode = path.join(S, 'mode');
    const bin = path.join(S, 'sshbin'), tools = path.join(S, 'tools');
    for (const d of [bin, tools, path.join(S, 'home'), path.join(home, 'work/baker')]) fs.mkdirSync(d, { recursive: true });
    fs.symlinkSync(tmux, path.join(tools, 'tmux')); fs.symlinkSync(python, path.join(tools, 'python3')); fs.writeFileSync(mode, 'ok');
    fs.writeFileSync(path.join(bin, 'ssh'), `#!/bin/bash
while [ "$1" != "--" ]; do shift; done; shift; t="$1"; shift
[ "$(cat '${mode}')" = down ] && { echo "ssh: connect to host x port 22: Connection refused" >&2; exit 255; }
case "$t" in sam@*) ;; *) echo "$t: Permission denied (publickey)." >&2; exit 255;; esac
exec env -i HOME='${home}' USER=sam SHELL=/bin/bash TMUX_TMPDIR='${S}' PATH='${tools}:/usr/bin:/bin' /bin/sh -c "$1"
`, { mode: 0o755 });
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, HOME: path.join(S, 'home'), THEIA_CONFIG_DIR: path.join(S, 'theia'), OMO_SPATIAL_DATA: path.join(S, 'data'), OMO_SPATIAL_TMUX: tmux,
        OMO_SPATIAL_TMUX_SOCKET: socket, OMO_URL: `http://127.0.0.1:${port}`, OMO_SPATIAL_DESK_SHARE: share };
    // a shared world where desk one stands in "Baker" (with a folder) and desk two in "Antler" (without one)
    const world = worldFromRoomV1({ theme: 'station', projectName: 'HQ' });
    const desk = id => world.entities.find(e => e.id === id).transform;
    for (const [id, label, d] of [['area-b', 'Baker', desk('terminal')], ['area-a', 'Antler', desk('terminal-2')]]) world.entities.push({ id, kind: 'room', label, transform: { x: d.x, z: d.z, rotation: 0 }, width: 3, depth: 3 });
    const checked = validateWorld(world); assert.ok(checked.ok, checked.error);
    const worldFile = path.join(S, 'world.json'); fs.writeFileSync(worldFile, JSON.stringify(checked.world));
    const BIN = path.join(ROOT, 'server/omo-room-server.cjs'), data = path.join(S, 'rooms'), cli = (...a) => execFileSync(process.execPath, [BIN, ...a, '--data', data], { encoding: 'utf8' });
    cli('create-room', '--id', 'hq-room', '--name', 'HQ', '--world', worldFile);
    cli('host', '--room', 'hq-room', '--label', 'Linux PC', '--address', 'host-fixture.example', '--folder', 'Baker=~/work/baker');
    const rooms = spawn(process.execPath, [BIN, '--data', data, '--port', '0'], { stdio: ['ignore', 'pipe', 'ignore'] });
    const base = await new Promise((ok, no) => { rooms.once('exit', () => no(new Error('room server exited'))); rooms.stdout.once('data', d => ok(JSON.parse(d).url)); });
    const link = /^Omo app link[^:]*: (\S+)/m.exec(cli('invite', '--room', 'hq-room', '--role', 'builder', '--public-url', base))[1];
    const log = fs.openSync(path.join(S, 'server.log'), 'a');
    const app = spawn(process.execPath, [path.join(ROOT, 'scripts/start.cjs'), '--port', port], { cwd: ROOT, env, detached: true, stdio: ['ignore', log, log] }); fs.closeSync(log);
    process.env.OMO_URL = env.OMO_URL; fs.mkdirSync(path.join(ROOT, 'evidence'), { recursive: true });
    const { openWorld, clickStation, CANVAS } = require('../extension/test/world-test-driver.cjs');
    let w; process.exitCode = 1;
    const ok = (name, pass, detail) => { assert.ok(pass, `${name}: ${JSON.stringify(detail)}`); console.log(`PASS ${name}`); };
    try {
        w = await openWorld('host-desk'); const p = w.page;
        const T = id => `[data-testid="${id}"]`, text = id => p.$eval(T(id), e => e.innerText).catch(() => '');
        const shot = async name => { if (process.env.OMO_HOST_DESK_SHOTS) await p.screenshot({ path: path.join(process.env.OMO_HOST_DESK_SHOTS, `${name}.png`) }); };
        const click = id => p.$eval(T(id), e => e.click()), has = (id, s, ms = 30000) => p.waitForFunction((q, t) => (document.querySelector(q)?.innerText || '').includes(t), { timeout: ms }, T(id), s);
        ok('alone in my own room, a desk has no place label', !await p.$(T('desk-where')));
        await click('remote-room-chip'); await p.waitForSelector(T('remote-room-link'));
        await p.type(T('remote-room-name'), 'Sam'); await p.type(T('remote-room-link'), link); await click('remote-room-join');
        await p.waitForSelector(`${T('remote-room-chip')}[data-phase="joined"]`, { timeout: 20000 });
        await click('remote-room-chip');
        await click('station-one-controls'); await has('desk-where', 'on Linux PC');
        ok('before anything opens, the desk says it runs on Linux PC, in the Baker folder', (await text('desk-where')).includes('~/work/baker'), await text('desk-where'));
        await click('station-two-controls'); await has('desk-where', 'home folder'); ok('a desk in an area without a folder says home folder', true);
        await click('station-one-controls'); await has('desk-where', '~/work/baker'); await shot('1-label-before-open');
        // open it: the person has no login yet
        await p.focus(CANVAS); await clickStation(p, 'terminal').catch(() => undefined);
        await p.waitForSelector(`${T('host-desk-notice')}[data-kind="login"]`, { timeout: 30000 });
        ok('the invite gives no shell: Omo asks for my own login', /invite does not give you one/.test(await text('host-desk-notice')), await text('host-desk-notice')); await shot('2-login');
        await p.type(T('host-desk-login'), 'eve'); await click('host-desk-connect'); await has('host-desk-notice', 'did not accept the login “eve”'); ok('a refused login says so and stops', true);
        await p.click(T('host-desk-login'), { count: 3 }); await p.type(T('host-desk-login'), 'sam'); await click('host-desk-connect');
        await has('runtime-status', 'on Linux PC', 60000); await p.waitForSelector(`${T('in-world-terminal-output')}[data-ready="true"]`, { timeout: 30000 });
        ok('the desk is live and still labelled', /on Linux PC · ~\/work\/baker/.test(await text('runtime-status')), await text('runtime-status'));
        await clickStation(p, 'terminal'); await pause(400);
        await p.keyboard.type('basename "$PWD" > proof; echo $USER >> proof'); await p.keyboard.press('Enter');
        const proof = path.join(home, 'work/baker/proof'); for (let n = 0; n < 100 && !(fs.existsSync(proof) && /sam/.test(fs.readFileSync(proof, 'utf8'))); n++) await pause(100);
        ok('typed on the monitor, it ran on the host as me, in the area folder', fs.existsSync(proof) && fs.readFileSync(proof, 'utf8') === 'baker\nsam\n'); await shot('3-live');
        // one click to my own computer and back
        await click('desk-where'); await p.waitForFunction(() => /^on my /.test(document.querySelector('[data-testid="desk-where"]')?.innerText || ''), { timeout: 20000 });
        await p.waitForFunction(() => /^Live/.test(document.querySelector('[data-testid="runtime-status"]')?.innerText || '') && !/Linux PC/.test(document.querySelector('[data-testid="runtime-status"]').innerText), { timeout: 30000 });
        ok('one click moves the desk to my computer, and the label follows', true); await shot('4-own-computer');
        await click('desk-where'); await has('runtime-status', 'on Linux PC', 30000); ok('one click moves it back', true);
        // the attached desk view (the default for people): same label, and the login box takes the keys, not the terminal
        await p.evaluate(() => localStorage.setItem('omo.focus.clickAttach', 'true'));
        await clickStation(p, 'terminal'); await p.waitForSelector(`${T('focus-layer')} ${T('desk-where')}`, { timeout: 20000 });
        ok('attached view: the bar says where the desk runs', (await p.$eval(`${T('focus-layer')} ${T('desk-where')}`, e => e.innerText)).includes('on Linux PC · ~/work/baker')); await pause(900); await shot('6-attached');
        // the host goes away: the desk must stop, not move
        fs.writeFileSync(mode, 'down'); spawnSync('pkill', ['-f', path.join(S, 'far home')]);
        await click('focus-desk-terminal-2'); // the desk switcher in the bar: desk two was never opened
        await p.waitForSelector(`${T('host-desk-notice')}[data-kind="connect"]`, { timeout: 40000 });
        ok('the host is unreachable: the desk stops, says so, and is not live', (await text('runtime-status')).includes('not opened on your own computer either') && await p.$eval(T('in-world-terminal-output'), e => e.dataset.ready) === 'false', await text('runtime-status')); await shot('5-unreachable');
        await p.waitForSelector(`${T('focus-layer')} ${T('host-desk-notice')}`, { timeout: 20000 }); await shot('7-attached-unreachable');
        ok('attached view: the reason and Try again are shown', !!await p.$(`${T('focus-layer')} ${T('host-desk-retry')}`));
        fs.writeFileSync(mode, 'ok'); await p.click(`${T('focus-layer')} ${T('host-desk-retry')}`); await has('runtime-status', 'on Linux PC · home folder', 40000);
        ok('the host is back: Try again opens the desk there', true); await click('focus-exit').catch(() => undefined);
        // the owner removes the host while desk one is live there, and desk one was used on this computer before
        await click('station-one-controls'); await has('runtime-status', 'was interrupted', 40000); ok('the host restarted: the desk says so instead of reconnecting for ever', true);
        await p.$eval('[data-testid^="runtime-revive-"]', e => e.click()); await click('runtime-confirm-yes'); await has('runtime-status', 'on Linux PC · ~/work/baker', 40000);
        cli('host', '--room', 'hq-room', '--clear'); await p.waitForFunction(() => /^on my /.test(document.querySelector('[data-testid="desk-where"]')?.innerText || ''), { timeout: 30000 }); await pause(2500);
        ok('the host is removed: the desk closes and does not reopen on my computer by itself', (await text('runtime-status')) === 'Click to use this desk.' && await p.$eval(T('in-world-terminal-output'), e => e.dataset.ready) === 'false', await text('runtime-status')); await shot('8-host-removed');
        // leaving the room gives my own desks back, unlabelled
        await click('remote-room-chip'); await p.waitForSelector(T('remote-room-leave')); await click('remote-room-leave');
        await p.waitForFunction(() => !document.querySelector('[data-testid="desk-where"]'), { timeout: 20000 }); ok('after leaving the room, my own desks are back', true);
        process.exitCode = 0;
    } catch (e) { console.error(e.message); if (w) { await w.page.screenshot({ path: path.join(ROOT, 'evidence/host-desk-failure.png') }).catch(() => undefined); console.error((await w.page.evaluate(() => document.body.innerText).catch(() => '')).slice(0, 1800)); } }
    finally {
        if (w) await w.dispose();
        try { process.kill(-app.pid, 'SIGTERM'); } catch { /* gone */ } rooms.kill('SIGKILL'); await pause(1500); try { process.kill(-app.pid, 'SIGKILL'); } catch { /* gone */ }
        spawnSync(tmux, ['-L', socket, 'kill-server'], { stdio: 'ignore' });
        const desk = path.join(home, '.omo-desk'), rt = fs.existsSync(desk) && fs.readdirSync(desk).find(n => n.startsWith('runtime-'));
        if (rt) spawnSync(python, ['-I', '-B', path.join(desk, rt, 'omo_helper.py'), 'stop'], { env: { OMO_DATA: path.join(desk, `data-${share}`), PATH: '/usr/bin:/bin' }, stdio: 'ignore', timeout: 15000 });
        spawnSync(tmux, ['-L', `omo-desk-${share}`, 'kill-server'], { env: { ...process.env, TMUX_TMPDIR: S }, stdio: 'ignore' });
        fs.rmSync(S, { recursive: true, force: true });
    }
    console.log(`host-desk-real: exit ${process.exitCode}`);
})().catch(e => { console.error(e); process.exitCode = 1; });
