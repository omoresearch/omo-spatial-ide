#!/usr/bin/env node
/*
 * r4 real-app check: the round-4 persona fixes in the real built app (owned server, fixture CLIs, GPU Chrome).
 *   1. A project opens seated; Claude asked once (own --session-id). A page reload re-attaches to the same Claude. After quit +
 *      reopen the launcher offers "Continue it"; a click runs `claude --resume <that id>` (no question); nothing starts before.
 *   2. Ctrl+O in the editor opens a folder dialog (not the '#' workspace-symbol picker).
 *   3. Stand up -> the world top bar shows "‹ My code"; a click sits you back down.
 *   4. Ctrl+K lists "Open starter world: Open campus"; it opens as a preview named "Open campus"; the Apply tray says the
 *      removed desks keep running; Apply; then Ctrl+K "Undo: ..." puts the original world (name, desks) back.
 *   5. Same-PC shared room: Join works while standing far out in a big world (x 9 m, z 9 m) and stays joined.
 * Usage: node scripts/r4-real.cjs [outDir] [port]
 */
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const puppeteer = require('puppeteer-core');
const ROOT = path.resolve(__dirname, '..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'evidence', 'r4-real'));
const PORT = Number(process.argv[3] || 3787);
const CANVAS = 'canvas[data-testid="omo-world-canvas"]';
const pause = ms => new Promise(r => setTimeout(r, ms));
const checks = []; let failed = 0;
const check = (name, pass, detail) => { checks.push({ name, pass: !!pass, detail }); if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' — ' + JSON.stringify(detail).slice(0, 300) : ''}`); };
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=Omo Test', '-c', 'user.email=test@omo.local', ...args], { encoding: 'utf8' });

(async () => {
    fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
    const S = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'omo-r4-'));
    const home = path.join(S, 'home'), omo = path.join(home, 'Omo'), project = path.join(home, 'code', 'tiny-notes');
    fs.mkdirSync(omo, { recursive: true }); fs.mkdirSync(project, { recursive: true });
    fs.writeFileSync(path.join(omo, 'README.md'), '# Omo workspace\n\nThis folder is the default project for Omo Spatial IDE.\n');
    fs.writeFileSync(path.join(project, 'README.md'), '# tiny-notes\n');
    fs.writeFileSync(path.join(project, 'notes.py'), 'print("notes")\n');
    git(project, 'init', '-q'); git(project, 'add', '.'); git(project, 'commit', '-qm', 'first');
    const bin = path.join(S, 'bin'); fs.mkdirSync(bin);
    const claudeLog = path.join(S, 'claude-argv.log');
    fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nprintf '%s|%s\\n' "$PWD" "$*" >> ${JSON.stringify(claudeLog)}\necho "FIXTURE CLAUDE: $*"\nexec cat\n`);
    for (const k of ['hermes', 'codex']) fs.writeFileSync(path.join(bin, k), '#!/bin/sh\necho FIXTURE\nexec cat\n');
    for (const k of ['claude', 'hermes', 'codex']) fs.chmodSync(path.join(bin, k), 0o755);
    const socket = `omo-r4-${PORT}`, tmux = process.env.OMO_SPATIAL_TMUX || path.join(os.homedir(), '.local/share/omo/bin/tmux');
    const env = { ...process.env, HOME: home, THEIA_CONFIG_DIR: path.join(S, 'theia'), OMO_SPATIAL_DATA: path.join(S, 'data'), OMO_SPATIAL_TMUX_SOCKET: socket,
        OMO_SPATIAL_TMUX: tmux, PATH: `${bin}:${path.dirname(tmux)}:${process.env.PATH}`, PAGER: 'cat', GIT_PAGER: 'cat',
        OMO_SPATIAL_HERMES_BIN: path.join(bin, 'hermes'), OMO_SPATIAL_CLAUDE_BIN: path.join(bin, 'claude'), OMO_SPATIAL_CODEX_BIN: path.join(bin, 'codex') };
    const log = fs.openSync(path.join(OUT, 'server.log'), 'a');
    const startServer = () => spawn(process.execPath, [path.join(ROOT, 'scripts', 'start.cjs'), '--workspace', project, '--port', String(PORT)], { env, detached: true, stdio: ['ignore', log, log] });
    let server = startServer();
    const serverUp = async () => { for (let i = 0; i < 400; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) return; } catch {} await pause(300); } };
    // quit + reopen like the Mac app: the server and its tmux go away, then start again with the same data
    const restartServer = async () => { try { process.kill(-server.pid, 'SIGTERM'); } catch {} await pause(2000); try { process.kill(-server.pid, 'SIGKILL'); } catch {} spawnSync(tmux, ['-L', socket, 'kill-server']); server = startServer(); await serverUp(); };
    let browser; const errors = [];
    try {
        for (let i = 0; i < 400; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) break; } catch {} await pause(300); }
        browser = await puppeteer.launch({ executablePath: '/opt/google/chrome/chrome', headless: true, protocolTimeout: 300000, userDataDir: path.join(S, 'chrome'),
            args: ['--no-sandbox', '--password-store=basic', '--use-angle=gl-egl', '--enable-gpu', '--ignore-gpu-blocklist', '--window-size=1440,900'], defaultViewport: { width: 1440, height: 900 } });
        const page = await browser.newPage(); page.setDefaultTimeout(60000);
        page.on('pageerror', e => errors.push(String(e.stack || e.message || e).slice(0, 1500)));
        await page.evaluateOnNewDocument(() => {
            try { localStorage.setItem('omo.coach.v1', 'seen'); } catch {}
            new MutationObserver(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Yes, I trust the authors')?.click()).observe(document, { childList: true, subtree: true });
        });
        const shot = name => page.screenshot({ path: path.join(OUT, `${name}.png`) });
        const ready = () => page.waitForFunction(() => !document.querySelector('.theia-preload'), { timeout: 120000 });
        const seated = () => page.waitForFunction(() => document.body.classList.contains('omo-seated'), { timeout: 120000 });
        const altShiftD = async () => { await page.keyboard.down('Alt'); await page.keyboard.down('Shift'); await page.keyboard.press('KeyD'); await page.keyboard.up('Shift'); await page.keyboard.up('Alt'); };
        const realClick = async sel => { const b = await page.$eval(sel, e => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }); await page.mouse.click(b.x, b.y); };
        const palette = async query => {
            await page.$eval(CANVAS, c => c.focus()); await pause(200);
            await page.evaluate(() => window.dispatchEvent(new CustomEvent('omo:palette-toggle')));
            await page.waitForSelector('[data-testid="palette-item"]', { timeout: 15000 });
            const items = await page.$$eval('[data-testid="palette-item"]', els => els.map(e => ({ cmd: e.dataset.command, text: e.textContent.trim(), disabled: e.getAttribute('aria-disabled') === 'true' || e.hasAttribute('disabled') })));
            return query ? items.filter(i => query.test(i.text)) : items;
        };
        const runPalette = async cmd => { await page.$eval(`[data-testid="palette-item"][data-command="${cmd}"]`, e => e.click()); await pause(1500); };
        const worldName = () => page.$eval(CANVAS, c => c.dataset.worldName);
        const stations = async () => JSON.parse(await page.$eval(CANVAS, c => c.dataset.worldStations || '[]'));

        await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
        await ready(); await seated(); await pause(2500);
        // 1. Claude: ask once, reload, Continue it
        await page.click('[data-testid="claude-ask"]'); await page.keyboard.type('hello', { delay: 10 }); await page.keyboard.press('Enter');
        for (let i = 0; i < 40 && !fs.existsSync(claudeLog); i++) await pause(250);
        const lines = () => fs.existsSync(claudeLog) ? fs.readFileSync(claudeLog, 'utf8').trim().split('\n') : [];
        const first = lines()[0] || '';
        const sid = (first.match(/--session-id ([0-9a-f-]{36}) hello$/) || [])[1];
        check('1 Ask starts Claude in manual mode with its own session id and the question', /\|--permission-mode manual --session-id [0-9a-f-]{36} hello$/.test(first), first);
        // a plain page reload (F5 / open folder) re-attaches to the live Claude: no second process, panel still there
        await page.reload({ waitUntil: 'domcontentloaded' }); await ready(); await seated(); await pause(4000);
        const reattached = await page.evaluate(() => !!document.querySelector('#omo-claude-session') && !document.querySelector('[data-testid="claude-continue-row"]'));
        check('1 a page reload keeps the same Claude (re-attached, no new process, no Continue offer)', reattached && lines().length === 1, { reattached, runs: lines().length });
        await pause(1500); console.log('claude log before restart:', JSON.stringify(fs.readFileSync(claudeLog, 'utf8'))); await restartServer();
        await page.reload({ waitUntil: 'domcontentloaded' }); await ready(); await seated(); await pause(4000);
        const before = fs.readFileSync(claudeLog, 'utf8').trim().split('\n').length;
        await page.waitForSelector('[data-testid="claude-continue"]', { timeout: 20000 }).catch(() => undefined);
        const offer = await page.evaluate(() => document.querySelector('[data-testid="claude-continue-row"]')?.textContent || '');
        check('1 after quitting and reopening the app the Claude launcher offers to continue the saved conversation', /Continue it/.test(offer), offer);
        const toasts = await page.evaluate(() => [...document.querySelectorAll('.theia-notification-list-item, .theia-notification-message')].map(e => e.textContent.trim()).filter(Boolean));
        check('1 no error toast after the reopen (the stale Claude terminal is dropped quietly)', !toasts.some(t => /fail|error/i.test(t)), toasts);
        check('1 nothing started Claude by itself after the reopen (no re-run of the old question)', fs.readFileSync(claudeLog, 'utf8').trim().split('\n').length === before);
        await shot('1-claude-continue');
        const right = await page.evaluate(() => [...document.querySelectorAll('#theia-right-content-panel .lm-TabBar-tab, #theia-right-content-panel .p-TabBar-tab')].map(t => t.textContent.trim() + (t.classList.contains('lm-mod-current') ? '*' : '')));
        console.log('right panel tabs after reload', JSON.stringify(right), 'claude log now:', JSON.stringify(fs.readFileSync(claudeLog, 'utf8')));
        if (offer) await realClick('[data-testid="claude-continue"]');
        for (let i = 0; i < 40 && fs.readFileSync(claudeLog, 'utf8').trim().split('\n').length === before; i++) await pause(250);
        const last = fs.readFileSync(claudeLog, 'utf8').trim().split('\n').pop();
        check('1 Continue resumes THE PANEL\'s conversation: `claude --resume <its session id>` in the project, no question', !!sid && last === `${fs.realpathSync(project)}|--resume ${sid}`, last);

        // 2. Ctrl+O at the desk opens a folder dialog, not the '#' symbol picker
        // a real click in the code editor (the person's own action), then Ctrl+O
        const tab = await page.$$eval('#theia-main-content-panel .lm-TabBar-tab', ts => { const t = ts.find(x => /notes\.py/.test(x.textContent)); if (!t) return null; const r = t.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
        if (tab) { await page.mouse.click(tab.x, tab.y); await pause(500); }
        const ed = await page.$eval('#theia-main-content-panel .monaco-editor .view-lines', e => { const r = e.getBoundingClientRect(); return { x: r.left + 60, y: r.top + 10 }; }).catch(() => null);
        if (ed) await page.mouse.click(ed.x, ed.y); await pause(400);
        console.log('focus before Ctrl+O:', await page.evaluate(() => document.activeElement?.className + ' in ' + document.activeElement?.closest('[id^=theia-]')?.id));
        await page.keyboard.down('Control'); await page.keyboard.press('KeyO'); await page.keyboard.up('Control'); await pause(1500);
        const dlg = await page.evaluate(() => ({ dialog: !!document.querySelector('.dialogOverlay, .theia-dialog, .p-Widget.dialogOverlay'), title: document.querySelector('.dialogTitle')?.textContent || '',
            quick: document.querySelector('.quick-input-widget:not([style*="display: none"]) input')?.value ?? null }));
        check('2 Ctrl+O in the editor opens the Open folder dialog, not the # symbol picker', dlg.dialog && dlg.quick !== '#', dlg);
        await shot('2-ctrl-o');
        await page.keyboard.press('Escape'); await pause(600);

        // 3. stand up: "My code" in the top bar sits you back down
        await altShiftD(); await page.waitForFunction(() => !document.body.classList.contains('omo-seated'), { timeout: 10000 }).catch(() => undefined); await pause(1500);
        const sit = await page.$('[data-testid="topbar-sit"]');
        check('3 standing: the world top bar shows "‹ My code"', !!sit && /My code/.test(await page.$eval('[data-testid="topbar-sit"]', e => e.textContent)));
        await shot('3-my-code');
        if (sit) { await realClick('[data-testid="topbar-sit"]'); await seated().catch(() => undefined); }
        check('3 "My code" sits you back at the IDE layout', await page.evaluate(() => document.body.classList.contains('omo-seated')));

        // 4. starter world from Ctrl+K, safe-note, Apply, Undo from Ctrl+K
        await altShiftD(); await page.waitForFunction(() => !document.body.classList.contains('omo-seated'), { timeout: 10000 }).catch(() => undefined); await pause(1500);
        const name0 = await worldName(), desks0 = (await stations()).length;
        const campus = await palette(/^Open starter world: Open campus/);
        check('4 Ctrl+K lists "Open starter world: Open campus"', campus.length === 1, campus);
        if (campus.length) await runPalette(campus[0].cmd);
        await page.waitForSelector('[data-testid="build-apply"]', { timeout: 20000 }).catch(() => undefined);
        const tray = await page.evaluate(() => ({ summary: document.querySelector('[data-testid="builder-diff-summary"]')?.textContent || '', safe: document.querySelector('[data-testid="builder-safe-note"]')?.textContent || '' }));
        check('4 the Apply tray says removed desks keep running and the project is untouched', /keeps? running on this computer, and nothing in your project changes/.test(tray.safe), tray);
        await shot('4-starter-preview');
        await page.$eval('[data-testid="build-apply"]', e => e.click());
        await page.waitForFunction(C => document.querySelector(C)?.dataset.worldName === 'Open campus', { timeout: 30000 }, CANVAS).catch(() => undefined);
        check('4 Apply opens the starter world under its own name', (await worldName()) === 'Open campus', await worldName());
        await page.evaluate(() => document.querySelector('[data-testid="build-exit"]')?.click()); await pause(800);
        const undo = await palette(/^Undo: /);
        check('4 Ctrl+K lists "Undo: <the change>" after Apply', undo.length === 1 && !undo[0].disabled, undo);
        if (undo.length) await runPalette(undo[0].cmd);
        await page.waitForFunction((C, n) => document.querySelector(C)?.dataset.worldName === n, { timeout: 30000 }, CANVAS, name0).catch(() => undefined);
        check('4 Undo puts the original world back (name and desks)', (await worldName()) === name0 && (await stations()).length === desks0, { name: await worldName(), was: name0, desks: (await stations()).length, desks0 });
        await shot('4-undone');

        // 5. same-PC room join while standing far out (a big world: Open campus again, applied)
        const campus2 = await palette(/^Open starter world: Open campus/); if (campus2.length) await runPalette(campus2[0].cmd);
        await page.waitForSelector('[data-testid="build-apply"]', { timeout: 20000 }).catch(() => undefined);
        await page.$eval('[data-testid="build-apply"]', e => e.click()).catch(() => undefined);
        await page.waitForFunction(C => document.querySelector(C)?.dataset.worldName === 'Open campus', { timeout: 30000 }, CANVAS).catch(() => undefined);
        await page.evaluate(() => document.querySelector('[data-testid="build-exit"]')?.click()); await pause(800);
        await page.$eval(CANVAS, c => c.focus());
        await page.keyboard.down('Shift'); await page.keyboard.down('KeyW'); await pause(3500); await page.keyboard.up('KeyW'); await page.keyboard.up('Shift'); await pause(500);
        const pose = await page.$eval(CANVAS, c => c.dataset.playerPose);
        const [px, pz] = String(pose).split(',').map(Number);
        check('5 standing outside the old 12 x 10 m room box (|x| > 5.5 or z outside -3.8..4.45)', Math.abs(px) > 5.5 || pz < -3.8 || pz > 4.45, pose);
        await page.evaluate(() => window.dispatchEvent(new CustomEvent('omo:palette-toggle'))); await pause(500);
        await page.$eval('[data-testid="palette-item"][data-command="share"]', e => e.click()); await pause(1200);
        const code = await page.$('[data-testid="presence-code"]');
        if (code) { await code.click(); await page.keyboard.type('r4-room', { delay: 10 }); await realClick('[data-testid="presence-join"]'); }
        await pause(4000);
        const ph = await page.evaluate(() => ({ phase: document.querySelector('[data-testid="presence-bar"]')?.dataset.phase, err: document.querySelector('[data-testid="presence-bar"] .omo-error')?.textContent || '' }));
        check('5 Join room works far out in a big world and stays joined (was: Invalid room position)', ph.phase === 'joined' && !ph.err, ph);
        await shot('5-joined');
        // Expected once: Theia's own rejection when the restored Claude terminal cannot re-attach after the backend restart.
        const unexpected = errors.filter(e => !/^Error: Failed to start terminal for id: \d+\./.test(e));
        check('no unexpected page errors', unexpected.length === 0, unexpected.slice(0, 3));
    } catch (error) {
        check('run completed', false, String(error && error.stack || error).slice(0, 600));
    } finally {
        fs.writeFileSync(path.join(OUT, 'r4-real.json'), JSON.stringify({ port: PORT, passed: checks.filter(c => c.pass).length, failed, checks }, null, 1));
        await browser?.close().catch(() => undefined);
        try { process.kill(-server.pid, 'SIGTERM'); } catch {}
        await pause(1500); try { process.kill(-server.pid, 'SIGKILL'); } catch {}
        spawnSync(tmux, ['-L', socket, 'kill-server']);
        fs.rmSync(S, { recursive: true, force: true });
        console.log(`${checks.length - failed}/${checks.length} passed`);
        process.exit(failed ? 1 : 0);
    }
})();
