#!/usr/bin/env node
/*
 * rooms audit (Kaviru, "a room per project"): how rooms and desks persist TODAY, in the real built app.
 * Owned server, isolated HOME/data/tmux socket, fixture agent CLIs, one Chrome profile kept across restarts (= the app's
 * own Chromium profile). Default flows (home on, seated start), classic dock typing (clickAttach off) for a stable click.
 *   A. project A opens -> its room; a "build" (1 s counter) runs on desk 1
 *   B. open project B (same window) -> B gets its own room; type on its desk
 *   C. while in B, A's build keeps counting
 *   D. back to A: same room, desk 1 re-attaches and still shows A's output
 *   E. quit the app (SIGTERM the server group, tmux untouched, like the Mac app's Quit) + relaunch
 *   F. reboot-like: tmux server gone too, relaunch
 * Usage: node scripts/rooms-audit-real.cjs <outDir> [port]
 */
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const puppeteer = require('puppeteer-core');
const ROOT = path.resolve(__dirname, '..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'evidence', 'rooms-audit'));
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
    const S = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'omo-rooms-'));
    const home = path.join(S, 'home'), code = path.join(home, 'code');
    fs.mkdirSync(path.join(home, 'Omo'), { recursive: true });
    const mk = (name, file, body) => { const p = path.join(code, name); fs.mkdirSync(p, { recursive: true }); fs.writeFileSync(path.join(p, 'README.md'), `# ${name}\n`); fs.writeFileSync(path.join(p, file), body); git(p, 'init', '-q'); git(p, 'add', '.'); git(p, 'commit', '-qm', 'first'); return fs.realpathSync(p); };
    const A = mk('alpha-api', 'main.py', 'print("alpha")\n'), B = mk('beta-web', 'index.js', 'console.log("beta")\n');
    const bin = path.join(S, 'bin'); fs.mkdirSync(bin);
    for (const k of ['claude', 'hermes', 'codex']) { fs.writeFileSync(path.join(bin, k), '#!/bin/sh\necho FIXTURE\nexec cat\n'); fs.chmodSync(path.join(bin, k), 0o755); }
    const socket = `omo-rooms-${PORT}`, tmux = process.env.OMO_SPATIAL_TMUX || path.join(os.homedir(), '.local/share/omo/bin/tmux');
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
        browser = await puppeteer.launch({ executablePath: '/opt/google/chrome/chrome', headless: true, protocolTimeout: 300000, userDataDir: path.join(S, 'chrome'),
            args: ['--no-sandbox', '--password-store=basic', '--enable-unsafe-swiftshader', '--window-size=1440,900'], defaultViewport: { width: 1440, height: 900 } });
        page = await browser.newPage(); page.setDefaultTimeout(60000);
        page.on('pageerror', e => errors.push(String(e.stack || e.message || e).slice(0, 800)));
        await page.evaluateOnNewDocument(() => {
            try { localStorage.setItem('omo.coach.v1', 'seen'); localStorage.setItem('omo.focus.clickAttach', 'false'); localStorage.setItem('omo.deskLabel.idleHide', '0'); } catch {}
            new MutationObserver(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Yes, I trust the authors')?.click()).observe(document, { childList: true, subtree: true });
        });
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
            await page.keyboard.type(text, { delay: 5 }); await page.keyboard.press('Enter');
        };
        const lsKeys = () => page.evaluate(() => Object.keys(localStorage).filter(k => /^omo\.(world\.v2|room\.v1|home\.last)/.test(k)).map(k => k.startsWith('omo.home') ? `${k}=${localStorage.getItem(k)}` : k));

        // A — project A, a build on desk 1
        await open(A, 'A1');
        const wA = await world(); note('A world', wA); note('A desk targets', await targets());
        check('A: project A opens straight into a ready room (no empty world)', !!wA.name && wA.stations >= 1, wA);
        const deskA = (await targets())[0];
        await typeOnDesk(deskA, `echo ROOM-A-MARK; (i=0; while true; do i=$((i+1)); echo $i > ${S}/a.count; sleep 1; done) &`);
        await page.waitForFunction((C, id) => (JSON.parse(document.querySelector(C).dataset.stationText || '{}')[id] || []).some(l => l.trim() === 'ROOM-A-MARK'), { timeout: 30000 }, CANVAS, deskA).catch(() => undefined);
        check('A: desk 1 runs a real shell (ROOM-A-MARK echoed)', /^ROOM-A-MARK$/m.test(await deskText(deskA)));
        await pause(2500); const c1 = count(); check('A: the build is running (counter > 0)', c1 > 0, c1);
        note('tmux after A', tmuxSessions());

        // B — open project B in the same window
        await open(B, 'B1');
        const wB = await world(); note('B world', wB);
        check('B: project B gets its own room on open', !!wB.name && wB.stations >= 1, wB);
        const deskB = (await targets())[0];
        await typeOnDesk(deskB, `echo ROOM-B-MARK`);
        await page.waitForFunction((C, id) => (JSON.parse(document.querySelector(C).dataset.stationText || '{}')[id] || []).some(l => l.trim() === 'ROOM-B-MARK'), { timeout: 30000 }, CANVAS, deskB).catch(() => undefined);
        check('B: B\'s desk runs its own shell (ROOM-B-MARK)', /^ROOM-B-MARK$/m.test(await deskText(deskB)));
        check('B: B\'s desk does not show A\'s output', !/ROOM-A-MARK/.test(await deskText(deskB)));
        const pwdB = await (async () => { await typeOnDesk(deskB, `pwd > ${S}/b.pwd`); for (let i = 0; i < 40 && !fs.existsSync(`${S}/b.pwd`); i++) await pause(250); return fs.existsSync(`${S}/b.pwd`) ? fs.readFileSync(`${S}/b.pwd`, 'utf8').trim() : ''; })();
        check('B: B\'s desk shell starts in B\'s folder', pwdB === B, pwdB);
        const c2 = count(); check('C: A\'s build kept running while you were in B', c2 > c1, { before: c1, after: c2 });
        note('tmux after B', tmuxSessions()); note('localStorage rooms', await lsKeys());

        // D — back to A
        await open(A, 'A2');
        const wA2 = await world();
        check('D: back in A, the same room (name, desks)', wA2.name === wA.name && wA2.stations === wA.stations, { wA, wA2 });
        await page.waitForFunction((C, id) => (JSON.parse(document.querySelector(C).dataset.stationText || '{}')[id] || []).some(l => l.trim() === 'ROOM-A-MARK'), { timeout: 30000 }, CANVAS, deskA).catch(() => undefined);
        const tA2 = await deskText(deskA);
        check('D: A\'s desk monitor re-attaches by itself and still shows A\'s output (no click)', /^ROOM-A-MARK$/m.test(tA2), tA2.split('\n').slice(-4));
        await shot('A2-desk');
        const c3 = count(); check('D: build still counting', c3 > c2, { c2, c3 });

        // E — quit + relaunch (tmux untouched)
        await stopServer(server); await pause(1500);
        const sessAfterQuit = tmuxSessions(); note('tmux after quit', sessAfterQuit);
        const c4 = count(); await pause(2500); const c5 = count();
        check('E: after Quit, desk terminals (tmux) are still alive', sessAfterQuit.length > 0, sessAfterQuit);
        check('E: after Quit, A\'s build keeps running with the app closed', c5 > c4, { c4, c5 });
        server = startServer(B); check('E: relaunch', await serverUp());
        await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' }); await ready(); await sceneUp(); await pause(4000);
        const reopened = await page.evaluate(() => location.hash); note('relaunch opened', { hash: reopened, world: await world() });
        await open(A, 'A3');
        await page.waitForFunction((C, id) => (JSON.parse(document.querySelector(C).dataset.stationText || '{}')[id] || []).some(l => l.trim() === 'ROOM-A-MARK'), { timeout: 30000 }, CANVAS, deskA).catch(() => undefined);
        const tA3 = await deskText(deskA);
        check('E: after relaunch, A\'s room is back and desk 1 shows A\'s output', (await world()).name === wA.name && /^ROOM-A-MARK$/m.test(tA3), tA3.split('\n').slice(-4));
        await open(B, 'B3');
        await page.waitForFunction((C, id) => (JSON.parse(document.querySelector(C).dataset.stationText || '{}')[id] || []).some(l => l.trim() === 'ROOM-B-MARK'), { timeout: 30000 }, CANVAS, deskB).catch(() => undefined);
        check('E: after relaunch, B\'s room and desk output are back too', /^ROOM-B-MARK$/m.test(await deskText(deskB)));

        // F — reboot-like: tmux gone
        await stopServer(server); spawnSync(tmux, ['-L', socket, 'kill-server']); await pause(1000);
        server = startServer(A); check('F: relaunch after tmux was lost', await serverUp());
        await open(A, 'A4');
        await pause(6000);
        const tA4 = await deskText(deskA), wA4 = await world();
        check('F: after a reboot the room layout survives', wA4.name === wA.name && wA4.stations === wA.stations, wA4);
        note('F: desk 1 after reboot (scrollback/process)', { lines: tA4.split('\n').filter(Boolean).slice(-6), sessions: tmuxSessions() });
        const c6 = count(); await pause(2500); note('F: build after reboot', { before: c6, after: count(), running: count() > c6 });
        await shot('A4-after-reboot');
        const unexpected = errors.filter(e => !/^Error: Failed to start terminal for id: \d+\./.test(e));
        note('page errors', unexpected.slice(0, 5));
    } catch (error) {
        check('run completed', false, String(error && error.stack || error).slice(0, 800));
        try { await page?.screenshot({ path: path.join(OUT, 'failure.png') }); } catch {}
    } finally {
        fs.writeFileSync(path.join(OUT, 'rooms-audit.json'), JSON.stringify({ port: PORT, passed: checks.filter(c => c.pass).length, failed, checks, notes }, null, 1));
        await browser?.close().catch(() => undefined);
        await stopServer(server);
        spawnSync(tmux, ['-L', socket, 'kill-server']);
        fs.rmSync(S, { recursive: true, force: true });
        console.log(`${checks.length - failed}/${checks.length} passed`);
        process.exit(failed ? 1 : 0);
    }
})();
