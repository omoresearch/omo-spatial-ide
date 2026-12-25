#!/usr/bin/env node
/*
 * rooms-persist (Kaviru's go "1 yes"): the room list, layouts and desk pointers live in a file on disk.
 * Real built app, owned server on a free port, isolated HOME/data/tmux socket, fixture agent CLIs.
 *   1-4  rooms prototype flow: room A with a running build, New project room G, walk between them
 *   M    upgrade: delete the rooms file (= a build without it), relaunch on the same window profile -> file rebuilt, nothing lost
 *   W    quit + WIPE the window profile (whole Chrome user-data dir) + relaunch -> rooms, layouts, desk pointers back
 *   C    corrupt file (torn write, no .bak) -> the app still opens, the file is rebuilt from window storage
 * Usage: node scripts/rooms-persist-real.cjs <outDir> [port]
 */
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const puppeteer = require('puppeteer-core');
const ROOT = path.resolve(__dirname, '..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'evidence', 'rooms-persist'));
const CANVAS = 'canvas[data-testid="omo-world-canvas"]';
const pause = ms => new Promise(r => setTimeout(r, ms));
const checks = []; let failed = 0; const notes = [];
const check = (name, pass, detail) => { checks.push({ name, pass: !!pass, detail }); if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' — ' + JSON.stringify(detail).slice(0, 400) : ''}`); };
const note = (k, v) => { notes.push({ k, v }); console.log(`NOTE ${k}: ${JSON.stringify(v).slice(0, 600)}`); };
const freePort = () => new Promise(res => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=Omo Test', '-c', 'user.email=test@omo.local', ...args], { encoding: 'utf8' });

(async () => {
    const PORT = Number(process.argv[3]) || await freePort();
    fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
    const S = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'omo-rpersist-'));
    const home = path.join(S, 'home'), code = path.join(home, 'code');
    fs.mkdirSync(path.join(home, 'Omo'), { recursive: true });
    const mk = (name, file, body) => { const p = path.join(code, name); fs.mkdirSync(p, { recursive: true }); fs.writeFileSync(path.join(p, 'README.md'), `# ${name}\n`); fs.writeFileSync(path.join(p, file), body); git(p, 'init', '-q'); git(p, 'add', '.'); git(p, 'commit', '-qm', 'first'); return fs.realpathSync(p); };
    fs.mkdirSync(path.join(S, 'home'), { recursive: true });
    fs.writeFileSync(path.join(S, 'home', 'b.sh'), `echo ROOM-A-MARK\n(i=0; while true; do i=$((i+1)); echo $i > ${JSON.stringify(path.join(S, 'a.count'))}; sleep 1; done) &\n`);
    const A = mk('alpha-api', 'main.py', 'print("alpha")\n'), B = mk('beta-web', 'index.js', 'console.log("beta")\n');
    const bin = path.join(S, 'bin'); fs.mkdirSync(bin);
    for (const k of ['claude', 'hermes', 'codex']) { fs.writeFileSync(path.join(bin, k), `#!/bin/sh\ntouch ${JSON.stringify(path.join(S, 'agent-started'))}\necho FIXTURE\nexec cat\n`); fs.chmodSync(path.join(bin, k), 0o755); }
    const socket = `omo-rpersist-${PORT}`, tmux = process.env.OMO_SPATIAL_TMUX || path.join(os.homedir(), '.local/share/omo/bin/tmux');
    const env = { ...process.env, HOME: home, THEIA_CONFIG_DIR: path.join(S, 'theia'), OMO_SPATIAL_DATA: path.join(S, 'data'), OMO_SPATIAL_TMUX_SOCKET: socket,
        OMO_SPATIAL_TMUX: tmux, PATH: `${bin}:${path.dirname(tmux)}:${process.env.PATH}`, PAGER: 'cat', GIT_PAGER: 'cat',
        OMO_SPATIAL_HERMES_BIN: path.join(bin, 'hermes'), OMO_SPATIAL_CLAUDE_BIN: path.join(bin, 'claude'), OMO_SPATIAL_CODEX_BIN: path.join(bin, 'codex') };
    const log = fs.openSync(path.join(OUT, 'server.log'), 'a');
    const startServer = ws => spawn(process.execPath, [path.join(ROOT, 'scripts', 'start.cjs'), '--workspace', ws, '--port', String(PORT)], { env, detached: true, stdio: ['ignore', log, log] });
    const serverUp = async () => { for (let i = 0; i < 400; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) return true; } catch {} await pause(300); } return false; };
    const tmuxSessions = () => { const r = spawnSync(tmux, ['-L', socket, 'list-sessions', '-F', '#{session_name}'], { encoding: 'utf8' }); return r.status === 0 ? r.stdout.trim().split('\n').filter(Boolean) : []; };
    const count = () => { try { return Number(fs.readFileSync(path.join(S, 'a.count'), 'utf8').trim()) || 0; } catch { return 0; } };
    const stopServer = async srv => { try { process.kill(-srv.pid, 'SIGTERM'); } catch {} for (let i = 0; i < 40 && srv.exitCode === null; i++) await pause(250); try { process.kill(-srv.pid, 'SIGKILL'); } catch {} };
    let server = startServer(A), browser, page; const errors = [];
    try {
        check('server up (project A)', await serverUp());
        const launch = async profile => {
            browser = await puppeteer.launch({ executablePath: '/opt/google/chrome/chrome', headless: true, protocolTimeout: 300000, userDataDir: path.join(S, profile),
                args: ['--no-sandbox', '--password-store=basic', '--enable-unsafe-swiftshader', '--window-size=1440,900'], defaultViewport: { width: 1440, height: 900 } });
            page = await browser.newPage(); page.setDefaultTimeout(60000);
            page.on('pageerror', e => errors.push(String(e.stack || e.message || e).slice(0, 800)));
            await page.evaluateOnNewDocument(() => {
                try { localStorage.setItem('omo.coach.v1', 'seen'); localStorage.setItem('omo.focus.clickAttach', 'false'); localStorage.setItem('omo.deskLabel.idleHide', '0'); } catch {}
                new MutationObserver(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Yes, I trust the authors')?.click()).observe(document, { childList: true, subtree: true });
            });
        };
        await launch('chrome');
        const shot = name => page.screenshot({ path: path.join(OUT, `${name}.png`) }).catch(() => undefined);
        const ready = () => page.waitForFunction(() => !document.querySelector('.theia-preload'), { timeout: 120000 });
        const sceneUp = () => page.waitForFunction(C => { const c = document.querySelector(C); return c && c.dataset.worldName && c.dataset.stationTargets && c.dataset.stationTargets !== '{}'; }, { timeout: 120000 }, CANVAS);
        const standUp = async () => {
            for (let i = 0; i < 3 && await page.evaluate(() => document.body.classList.contains('omo-seated')); i++) {
                await page.keyboard.down('Alt'); await page.keyboard.down('Shift'); await page.keyboard.press('KeyD'); await page.keyboard.up('Shift'); await page.keyboard.up('Alt');
                await page.waitForFunction(() => !document.body.classList.contains('omo-seated'), { timeout: 8000 }).catch(() => undefined);
            }
            await pause(1500);
        };
        const open = async (project, label) => {
            await page.goto('about:blank'); await page.goto(`http://127.0.0.1:${PORT}/#${project}`, { waitUntil: 'domcontentloaded' });
            await ready(); await sceneUp(); await pause(3000); await standUp(); await shot(`${label}-room`);
        };
        const world = () => page.$eval(CANVAS, c => ({ name: c.dataset.worldName, stations: JSON.parse(c.dataset.worldStations || '[]').length, workspace: c.dataset.workspace }));
        const deskText = id => page.$eval(CANVAS, (c, id) => (JSON.parse(c.dataset.stationText || '{}')[id] || []).map(l => l.trimEnd()).join('\n'), id);
        const targets = () => page.$eval(CANVAS, c => Object.keys(JSON.parse(c.dataset.stationTargets || '{}')));
        const typeOnDesk = async (id, text) => {
            const pt = await page.$eval(CANVAS, (c, id) => { const r = c.getBoundingClientRect(), t = JSON.parse(c.dataset.stationTargets || '{}')[id]; return t && { x: r.left + t.x, y: r.top + t.y }; }, id);
            if (!pt) throw new Error(`desk ${id} has no projected target; targets ${JSON.stringify(await targets())}`);
            await page.mouse.click(pt.x, pt.y);
            await page.waitForSelector('[data-testid="in-world-terminal-output"][data-ready="true"]', { timeout: 60000 });
            if (await page.$('[data-testid="focus-confirm-no"]')) { await page.click('[data-testid="focus-confirm-no"]'); await pause(800); }
            await pause(800); // under load the first keystroke can land before the desk has the keys
            await page.keyboard.type(text, { delay: 5 }); await page.keyboard.press('Enter');
        };
        const typeUntil = async (id, text, mark, label, project) => { // under load the first keys can land in the world (e.g. Shape mode): reload the room and retry
            for (let t = 0; t < 4; t++) {
                if (t) { await page.keyboard.press('Escape'); await pause(500); if (project) { await page.reload({ waitUntil: 'domcontentloaded' }); await ready(); await sceneUp(); await pause(4000); await standUp(); } else await pause(2000); }
                await typeOnDesk(id, (t ? '\u0015' : '') + text).catch(e => note('type retry', String(e).slice(0, 200))); // Ctrl+U clears a half-typed line
                if (await waitLine(id, mark, 15000)) return true;
                await shot(`${label}-type-retry-${t}`);
            }
            return false;
        };
        const lsKeys = () => page.evaluate(() => Object.keys(localStorage).filter(k => /^omo\.(world\.v2|room\.v1|home\.last)/.test(k)).map(k => k.startsWith('omo.home') ? `${k}=${localStorage.getItem(k)}` : k));


        const palette = async () => {
            await page.$eval(CANVAS, c => c.focus()); await pause(200);
            await page.evaluate(() => window.dispatchEvent(new CustomEvent('omo:palette-toggle')));
            await page.waitForSelector('[data-testid="palette-item"]', { timeout: 15000 }); await pause(1200); // runtime activity arrives async
            await page.evaluate(() => window.dispatchEvent(new CustomEvent('omo:palette-toggle'))); await pause(300);
            await page.evaluate(() => window.dispatchEvent(new CustomEvent('omo:palette-toggle')));
            await page.waitForSelector('[data-testid="palette-item"]', { timeout: 15000 }); await pause(800);
            return page.$$eval('[data-testid="palette-item"]', els => els.map(e => ({ cmd: e.dataset.command, text: e.textContent.replace(/\s+/g, ' ').trim(), disabled: e.getAttribute('aria-disabled') === 'true' || e.hasAttribute('disabled') })));
        };
        const runCmd = cmd => page.$eval(`[data-testid="palette-item"][data-command="${cmd}"]`, e => e.click());
        const waitProject = async p => { await page.waitForFunction(p => decodeURIComponent(location.hash).replace(/^#/, '') === p, { timeout: 60000 }, p); await ready(); await sceneUp(); await pause(3000); await standUp(); };
        const waitLine = (id, line, ms = 30000) => page.waitForFunction((C, id, line) => (JSON.parse(document.querySelector(C).dataset.stationText || '{}')[id] || []).some(l => l.trim() === line), { timeout: ms }, CANVAS, id, line).then(() => true, () => false);

        // 1. project A: a build on desk 1
        await open(A, 'p1-A');
        const wA = await world(), deskA = (await targets())[0];
        const startedA = await typeUntil(deskA, '. ~/b.sh', 'ROOM-A-MARK', 'p1', A);
        check('1 A: build started on desk 1', startedA);
        // a foreground program so the runtime reports the desk as busy
        await page.keyboard.type(`sleep 600`, { delay: 5 }); await page.keyboard.press('Enter'); await pause(1500);
        await page.keyboard.press('Escape'); await pause(500);

        // 2. Ctrl+K > New project room…
        let items = await palette(); await shot('p2-palette-A');
        const np = items.find(i => i.cmd === 'new-project-room');
        check('2 Ctrl+K lists "New project room…"', !!np, items.filter(i => /room/i.test(i.text)).map(i => i.text));
        await runCmd('new-project-room');
        await page.waitForSelector('.dialogBlock input', { timeout: 15000 }); await page.type('.dialogBlock input', 'Gamma Tool', { delay: 10 }); await page.keyboard.press('Enter');
        const G = path.join(home, 'Omo', 'gamma-tool');
        await waitProject(G).catch(e => check('2 New project opens its folder', false, String(e).slice(0, 200)));
        const wG = await world(); await shot('p2-gamma-room');
        check('2 the new project arrives in a ready room (named, desks, not an empty world)', wG.name && wG.stations >= 1, wG);
        const deskG = (await targets())[0];
        const live = await page.waitForFunction((C, id) => (JSON.parse(document.querySelector(C).dataset.stationText || '{}')[id] || []).some(l => /\$\s*$/.test(l.trimEnd())), { timeout: 30000 }, CANVAS, deskG).then(() => true, () => false);
        check('2 desk 1 already shows a live shell prompt (no click needed)', live, (await deskText(deskG)).split('\n').filter(Boolean).slice(-3));
        const sessG = tmuxSessions(); note('tmux after new room', sessG);
        check('2 only shells started (no agent auto-start)', !fs.existsSync(path.join(S, 'agent-started')));
        check('2 type on the new room\'s desk: real shell', await typeUntil(deskG, 'echo ROOM-G-MARK; pwd > ~/g.pwd', 'ROOM-G-MARK', 'p2', G));
        for (let i = 0; i < 40 && !fs.existsSync(path.join(home, 'g.pwd')); i++) await pause(250);
        check('2 its shell runs in the new project folder', fs.existsSync(path.join(home, 'g.pwd')) && fs.readFileSync(path.join(home, 'g.pwd'), 'utf8').trim() === fs.realpathSync(G));
        await page.keyboard.press('Escape'); await pause(500);
        const c1 = count();

        // 3. Ctrl+K lists room A with what runs there; walk to it
        items = await palette(); await page.keyboard.type('room', { delay: 20 }); await pause(1200); await shot('p3-palette-G');
        const goA = items.find(i => i.cmd === `project-room-${A}`), here = items.find(i => i.cmd === `project-room-${fs.realpathSync(G)}`);
        note('3 rooms in Ctrl+K', items.filter(i => i.cmd && i.cmd.startsWith('project-room-')).map(i => i.text));
        check('3 Ctrl+K lists "Go to room: alpha-api" and says something is still running there', !!goA && /Go to room: alpha-api/.test(goA.text) && /[1-9]\d* running/.test(goA.text), goA);
        check('3 the current room is shown as "you are here" and disabled', !!here && /you are here/.test(here.text) && here.disabled, here);
        await runCmd(`project-room-${A}`);
        await waitProject(A);
        check('3 back in room A: same room', (await world()).name === wA.name, await world());
        check('3 A\'s desk re-attached by itself, showing the build output', await waitLine(deskA, 'ROOM-A-MARK'));
        check('3 A\'s build never stopped', count() > c1, { c1, now: count() });
        await shot('p3-back-in-A');

        // 4. walk back to the new room: still there
        items = await palette();
        const goG = items.find(i => i.cmd === `project-room-${fs.realpathSync(G)}`);
        check('4 Ctrl+K lists the new room too', !!goG && /Go to room/.test(goG.text), goG);
        if (goG) { await runCmd(goG.cmd); await waitProject(fs.realpathSync(G)); }
        check('4 the new room still shows its desk output', await waitLine(deskG, 'ROOM-G-MARK'));

        // ---- rooms-persist checks ----
        const ROOMS_FILE = path.join(S, 'data', 'omo-rooms.json');
        const TRACK = /^omo\.(rooms\.v1$|world\.v2:|room\.v1:|runtime\.v1:|station-(setup|recipes|locks|links)\.v1:|agent-task-(run|handoff)\.v1:|webwall\.v1:|pins\.v1:|return\.v1:|home\.last$)/;
        const tracked = () => page.evaluate(src => { const re = new RegExp(src), o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (re.test(k)) o[k] = localStorage.getItem(k); } return o; }, TRACK.source);
        const mirrorStatus = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__omoRooms?.status ?? null)));
        const flush = () => page.evaluate(() => window.__omoRooms?.flush());
        const fileEntries = () => { try { return JSON.parse(fs.readFileSync(ROOMS_FILE, 'utf8')).entries; } catch { return undefined; } };
        const roomsListed = async () => (await palette()).filter(i => i.cmd && i.cmd.startsWith('project-room-'));
        const quit = async () => { await flush().catch(() => undefined); await stopServer(server); await pause(1000); };
        const relaunch = async (profile, hash) => {
            server = startServer(A); check(`relaunch server (${profile})`, await serverUp());
            if (profile) { await browser.close().catch(() => undefined); await launch(profile); }
            await page.goto('about:blank'); await page.goto(`http://127.0.0.1:${PORT}/${hash ? '#' + hash : ''}`, { waitUntil: 'domcontentloaded' }); await ready(); await sceneUp(); await pause(4000); await standUp();
        };
        await page.keyboard.press('Escape'); await pause(1500);
        const before = await tracked(); await flush(); await pause(300); const st0 = await mirrorStatus();
        note('tracked keys in window storage', Object.keys(before));
        check('P0 rooms file exists on disk, mode 0600, format omo-rooms v1', fs.existsSync(ROOMS_FILE) && (fs.statSync(ROOMS_FILE).mode & 0o777) === 0o600 && JSON.parse(fs.readFileSync(ROOMS_FILE, 'utf8')).version === 1, { file: ROOMS_FILE, status: st0 });
        const fe0 = fileEntries() || {};
        const missing0 = Object.keys(before).filter(k => !(k in fe0) || (fe0[k] !== before[k] && !/^omo\.(return\.v1:|rooms\.v1$)/.test(k))); // position/visit times tick
        check('P0 every tracked key (rooms list, both layouts, desk pointers) is on disk with the same value', Object.keys(before).length >= 5 && missing0.length === 0, { keys: Object.keys(before).length, missing: missing0 });
        check('P0 layouts for both rooms on disk', Object.keys(fe0).some(k => k.startsWith('omo.world.v2:') && k.includes('alpha-api')) && Object.keys(fe0).some(k => k.startsWith('omo.world.v2:') && k.includes('gamma-tool')), Object.keys(fe0).filter(k => k.startsWith('omo.world')));
        check('P0 desk pointers on disk (runtime.v1)', Object.keys(fe0).filter(k => k.startsWith('omo.runtime.v1:')).length >= 2, Object.keys(fe0).filter(k => k.startsWith('omo.runtime')));
        check('P0 device prefs not on disk', !Object.keys(fe0).some(k => /^omo\.(focus|deskLabel|quality|voice)/.test(k))); // look7: the tips choice (omo.coach.v1) is kept on purpose

        // M. upgrade from a build that kept rooms only in window storage: no file, same window profile
        await quit();
        fs.rmSync(ROOMS_FILE, { force: true }); fs.rmSync(ROOMS_FILE + '.bak', { force: true });
        await relaunch(undefined, A);
        await flush(); await pause(800);
        const stM = await mirrorStatus(), feM = fileEntries() || {};
        check('M upgrade: the app opens with state "new" and uploads window storage', stM && stM.state === 'new' && stM.uploaded >= 5, stM);
        const lostM = Object.keys(before).filter(k => !(k in feM));
        check('M upgrade: rooms file rebuilt from window storage, nothing lost', fs.existsSync(ROOMS_FILE) && lostM.length === 0, { lost: lostM, onDisk: Object.keys(feM).length });
        const roomsM = await roomsListed();
        check('M upgrade: Ctrl+K still lists both rooms', roomsM.length >= 2, roomsM.map(r => r.text));
        await page.keyboard.press('Escape'); await pause(300);

        // W. quit + WIPE window storage (whole Chrome profile) + relaunch with no project in the URL
        const c5 = count();
        await quit(); await pause(2500);
        check('W after Quit, A\'s build keeps running with the app closed', count() > c5, { c5, now: count() });
        await browser.close().catch(() => undefined); fs.rmSync(path.join(S, 'chrome'), { recursive: true, force: true });
        check('W window profile wiped', !fs.existsSync(path.join(S, 'chrome')));
        await relaunch('chrome-wiped');
        const stW = await mirrorStatus(), after = await tracked();
        note('W relaunch opened', await page.evaluate(() => decodeURIComponent(location.hash)));
        check('W mirror restored keys from disk before the world opened', stW && stW.state === 'ok' && stW.restored >= 5, stW);
        const diffW = Object.keys(before).filter(k => !k.startsWith('omo.return.v1:') && !k.startsWith('omo.rooms.v1') && !k.startsWith('omo.home.last') && after[k] !== before[k]);
        check('W layouts and desk pointers identical to before the wipe', diffW.length === 0, { diff: diffW });
        const roomsW = await roomsListed(); await shot('pW-palette-after-wipe');
        note('W rooms in Ctrl+K', roomsW.map(r => r.text));
        check('W Ctrl+K lists both rooms after the wipe', roomsW.some(r => r.cmd === `project-room-${A}`) && roomsW.some(r => r.cmd === `project-room-${fs.realpathSync(G)}`), roomsW.map(r => r.text));
        const aW = roomsW.find(r => r.cmd === `project-room-${A}`);
        check('W room A still says its build is running', !!aW && (aW.disabled || /[1-9]\d* running/.test(aW.text)), aW);
        if (aW && !aW.disabled) { await runCmd(aW.cmd); await waitProject(A); } else await page.keyboard.press('Escape');
        check('W room A: same layout (name, desks)', JSON.stringify(await world()) && (await world()).name === wA.name && (await world()).stations === wA.stations, { before: wA, after: await world() });
        check('W room A desk re-attached to the RUNNING workspace (build output back, no fresh shell)', await waitLine(deskA, 'ROOM-A-MARK'));
        await shot('pW-A-after-wipe');
        const roomsW2 = await roomsListed(), gW = roomsW2.find(r => r.cmd === `project-room-${fs.realpathSync(G)}`);
        if (gW && !gW.disabled) { await runCmd(gW.cmd); await waitProject(fs.realpathSync(G)); }
        check('W new room G: same layout', (await world()).name === wG.name && (await world()).stations === wG.stations, { before: wG, after: await world() });
        check('W new room G desk output back', await waitLine(deskG, 'ROOM-G-MARK'));
        await shot('pW-G-after-wipe');
        check('W only shells ever started (no agent auto-start)', !fs.existsSync(path.join(S, 'agent-started')));

        // C. corrupt file (torn write) and no backup: the app still opens; the file is rebuilt from window storage
        await quit();
        fs.writeFileSync(ROOMS_FILE, '{"format":"omo-rooms","version":1,"entries":{"omo.world'); fs.rmSync(ROOMS_FILE + '.bak', { force: true });
        await relaunch(undefined, A);
        await flush(); await pause(800);
        const stC = await mirrorStatus(), feC = fileEntries();
        check('C corrupt file: the app opens (world drawn), state corrupt-reset', stC && stC.state === 'corrupt-reset' && !!(await world()).name, stC);
        check('C corrupt file kept aside for recovery', fs.readdirSync(path.join(S, 'data')).some(f => f.startsWith('omo-rooms.json.corrupt-')), fs.readdirSync(path.join(S, 'data')).filter(f => f.startsWith('omo-rooms')));
        check('C file rebuilt from window storage', !!feC && Object.keys(before).filter(k => !(k in feC)).length === 0, feC && Object.keys(feC).length);
        const roomsC = await roomsListed();
        check('C Ctrl+K still lists both rooms', roomsC.length >= 2, roomsC.map(r => r.text));
        await page.keyboard.press('Escape');
        const unexpected = errors.filter(e => !/^Error: Failed to start terminal for id: \d+\./.test(e));
        note('page errors', unexpected.slice(0, 5));
        check('no unexpected page errors', unexpected.length === 0, unexpected.slice(0, 3));
    } catch (error) {
        check('run completed', false, String(error && error.stack || error).slice(0, 800));
        try { await page?.screenshot({ path: path.join(OUT, 'failure.png') }); } catch {}
    } finally {
        fs.writeFileSync(path.join(OUT, 'rooms-persist.json'), JSON.stringify({ port: PORT, passed: checks.filter(c => c.pass).length, failed, checks, notes }, null, 1));
        await browser?.close().catch(() => undefined);
        await stopServer(server);
        spawnSync(tmux, ['-L', socket, 'kill-server']);
        fs.rmSync(S, { recursive: true, force: true });
        console.log(`${checks.length - failed}/${checks.length} passed`);
        process.exit(failed ? 1 : 0);
    }
})();
