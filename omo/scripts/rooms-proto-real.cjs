#!/usr/bin/env node
/*
 * rooms PROTOTYPE (branch omo/rooms-spike): Ctrl+K Rooms list + New project room, in the real built app.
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
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'evidence', 'rooms-proto'));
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
    const S = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'omo-rproto-'));
    const home = path.join(S, 'home'), code = path.join(home, 'code');
    fs.mkdirSync(path.join(home, 'Omo'), { recursive: true });
    const mk = (name, file, body) => { const p = path.join(code, name); fs.mkdirSync(p, { recursive: true }); fs.writeFileSync(path.join(p, 'README.md'), `# ${name}\n`); fs.writeFileSync(path.join(p, file), body); git(p, 'init', '-q'); git(p, 'add', '.'); git(p, 'commit', '-qm', 'first'); return fs.realpathSync(p); };
    const A = mk('alpha-api', 'main.py', 'print("alpha")\n'), B = mk('beta-web', 'index.js', 'console.log("beta")\n');
    const bin = path.join(S, 'bin'); fs.mkdirSync(bin);
    for (const k of ['claude', 'hermes', 'codex']) { fs.writeFileSync(path.join(bin, k), `#!/bin/sh\ntouch ${JSON.stringify(path.join(S, 'agent-started'))}\necho FIXTURE\nexec cat\n`); fs.chmodSync(path.join(bin, k), 0o755); }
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
        await typeOnDesk(deskA, `echo ROOM-A-MARK; (i=0; while true; do i=$((i+1)); echo $i > ${S}/a.count; sleep 1; done) &`);
        check('1 A: build started on desk 1', await waitLine(deskA, 'ROOM-A-MARK'));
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
        await typeOnDesk(deskG, `echo ROOM-G-MARK; pwd > ${S}/g.pwd`);
        check('2 type on the new room\'s desk: real shell', await waitLine(deskG, 'ROOM-G-MARK'));
        for (let i = 0; i < 40 && !fs.existsSync(`${S}/g.pwd`); i++) await pause(250);
        check('2 its shell runs in the new project folder', fs.existsSync(`${S}/g.pwd`) && fs.readFileSync(`${S}/g.pwd`, 'utf8').trim() === fs.realpathSync(G));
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

        // 5. quit + relaunch
        await stopServer(server); await pause(1500);
        const c4 = count(); await pause(2500);
        check('5 after Quit, A\'s build keeps running with the app closed', count() > c4);
        server = startServer(A); check('5 relaunch', await serverUp());
        await page.goto('about:blank'); await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' }); await ready(); await sceneUp(); await pause(4000); await standUp();
        note('5 relaunch opened', await page.evaluate(() => decodeURIComponent(location.hash)));
        items = await palette(); await shot('p5-palette-after-relaunch');
        const rooms5 = items.filter(i => i.cmd && i.cmd.startsWith('project-room-')).map(i => i.text);
        check('5 after relaunch Ctrl+K still lists both rooms', rooms5.length >= 2, rooms5);
        const a5 = items.find(i => i.cmd === `project-room-${A}`);
        if (a5 && !a5.disabled) { await runCmd(a5.cmd); await waitProject(A); } else { await page.keyboard.press('Escape'); }
        check('5 room A after relaunch: desk output back', await waitLine(deskA, 'ROOM-A-MARK'));
        items = await palette(); const g5 = items.find(i => i.cmd === `project-room-${fs.realpathSync(G)}`);
        check('5 room A after relaunch still says the build is running', !!a5 && /[1-9]\d* running/.test(a5.text), a5);
        if (g5) { await runCmd(g5.cmd); await waitProject(fs.realpathSync(G)); }
        check('5 the new room after relaunch: desk output back', await waitLine(deskG, 'ROOM-G-MARK'));
        await shot('p5-gamma-after-relaunch');
        const unexpected = errors.filter(e => !/^Error: Failed to start terminal for id: \d+\./.test(e));
        note('page errors', unexpected.slice(0, 5));
    } catch (error) {
        check('run completed', false, String(error && error.stack || error).slice(0, 800));
        try { await page?.screenshot({ path: path.join(OUT, 'failure.png') }); } catch {}
    } finally {
        fs.writeFileSync(path.join(OUT, 'rooms-proto.json'), JSON.stringify({ port: PORT, passed: checks.filter(c => c.pass).length, failed, checks, notes }, null, 1));
        await browser?.close().catch(() => undefined);
        await stopServer(server);
        spawnSync(tmux, ['-L', socket, 'kill-server']);
        fs.rmSync(S, { recursive: true, force: true });
        console.log(`${checks.length - failed}/${checks.length} passed`);
        process.exit(failed ? 1 : 0);
    }
})();
