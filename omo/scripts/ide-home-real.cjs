#!/usr/bin/env node
/*
 * ide-home-real — real-app check of "feel like home" (Kaviru, 11 Dec 2026). Real local app on an owned port, real Chrome
 * (GPU), fixture CLIs only (Claude = a fixture that prints its argv). The app starts on a fresh default folder, exactly
 * like the Mac app's first launch (~/Omo with only the launcher README).
 *   1. First launch: the home screen shows (Open folder / Clone / Sample / the person's projects); no trust prompt, no
 *      world wizard. "Your projects" lists the owned git project.
 *   2. Click the project: the app opens it, no world wizard; you are SEATED: the file tree shows its files, README is open
 *      in the editor, a terminal is at the bottom in the project folder, the Claude panel is on the right, the world
 *      draws behind the workbench (canvas fills the window, behind it, no pointer events), status bar says "Stand up".
 *   3. Edit + save in the editor -> the file on disk changes. The terminal runs the program in the project folder.
 *   4. Claude panel: nothing started yet; Ask with a question -> Claude Code (fixture) starts in the project folder with
 *      the question as its first prompt.
 *   5. Stand up (Alt+Shift+D) -> the world is in front, walking works (W moves); sit again -> IDE layout back.
 *   6. Reload: the same project opens seated again (last project remembered), still no trust prompt for the sample.
 *   7. Sample project: "Try a sample project" makes ~/Omo/hello-omo and opens it with no trust prompt.
 * Usage: node scripts/ide-home-real.cjs [outDir] [port 3750-3799]
 */
'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const ROOT = path.resolve(__dirname, '..');
const puppeteer = require(path.join(ROOT, 'node_modules', 'puppeteer-core'));
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'evidence', 'ide-home'));
const PORT = Number(process.argv[3] || 3779);
const CANVAS = 'canvas[data-testid="omo-world-canvas"]';
const pause = ms => new Promise(r => setTimeout(r, ms));
const checks = []; let failed = 0;
const check = (name, pass, detail) => { checks.push({ name, pass: !!pass, detail }); if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' — ' + JSON.stringify(detail).slice(0, 300) : ''}`); };
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=Omo Test', '-c', 'user.email=test@omo.local', ...args], { encoding: 'utf8' });

(async () => {
    fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
    const S = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'omo-home-'));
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
    const socket = `omo-home-${PORT}`, tmux = process.env.OMO_SPATIAL_TMUX || path.join(os.homedir(), '.local/share/omo/bin/tmux');
    const env = { ...process.env, HOME: home, THEIA_CONFIG_DIR: path.join(S, 'theia'), OMO_SPATIAL_DATA: path.join(S, 'data'), OMO_SPATIAL_TMUX_SOCKET: socket,
        OMO_SPATIAL_TMUX: tmux, PATH: `${bin}:${path.dirname(tmux)}:${process.env.PATH}`, PAGER: 'cat', GIT_PAGER: 'cat',
        OMO_SPATIAL_HERMES_BIN: path.join(bin, 'hermes'), OMO_SPATIAL_CLAUDE_BIN: path.join(bin, 'claude'), OMO_SPATIAL_CODEX_BIN: path.join(bin, 'codex') };
    const log = fs.openSync(path.join(OUT, 'server.log'), 'a');
    const server = spawn(process.execPath, [path.join(ROOT, 'scripts', 'start.cjs'), '--workspace', omo, '--port', String(PORT)], { env, detached: true, stdio: ['ignore', log, log] });
    let browser; const errors = [];
    try {
        for (let i = 0; i < 400; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) break; } catch {} await pause(300); }
        browser = await puppeteer.launch({ executablePath: '/opt/google/chrome/chrome', headless: true, protocolTimeout: 300000, userDataDir: path.join(S, 'chrome'),
            args: ['--no-sandbox', '--use-angle=gl-egl', '--enable-gpu', '--ignore-gpu-blocklist', '--window-size=1440,900'], defaultViewport: { width: 1440, height: 900 } });
        const page = await browser.newPage(); page.setDefaultTimeout(60000);
        page.on('pageerror', e => errors.push(String(e.message || e)));
        let trustPrompts = 0;
        await page.exposeFunction('__trustSeen', () => { trustPrompts++; });
        await page.evaluateOnNewDocument(() => {
            try { localStorage.setItem('omo.coach.v1', 'seen'); } catch {}
            let seen = false; new MutationObserver(() => { const on = [...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Yes, I trust the authors'); if (on && !seen) window.__trustSeen(); seen = on; }).observe(document, { childList: true, subtree: true });
        });
        const shot = name => page.screenshot({ path: path.join(OUT, `${name}.png`) });
        const ready = () => page.waitForFunction(() => !document.querySelector('.theia-preload'), { timeout: 120000 });
        const seated = () => page.waitForFunction(() => document.body.classList.contains('omo-seated'), { timeout: 120000 });
        const t0 = Date.now();
        await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
        await ready();
        await page.waitForSelector('[data-testid="omo-home"]', { timeout: 120000 });
        const home1 = await page.evaluate(() => ({ actions: ['home-open-folder', 'home-clone', 'home-sample', 'home-explore'].filter(t => document.querySelector(`[data-testid="${t}"]`)),
            projects: [...document.querySelectorAll('[data-testid="home-project"]')].map(b => b.dataset.path), wizard: !!document.querySelector('[data-testid="first-minute"], .omo-onboarding:not([hidden])') }));
        check('1 first launch: the home screen offers Open folder, Clone, Sample and Explore', home1.actions.length === 4, home1.actions);
        check('1 "Your projects" lists the git project found on this computer', home1.projects.includes(fs.realpathSync(project)), home1.projects);
        check('1 no world wizard over the home screen', !home1.wizard);
        check('1 no trust prompt on the default folder', trustPrompts === 0, trustPrompts);
        await shot('1-home');

        // 2. open the project
        await page.$eval('[data-testid="home-project"]', b => b.click());
        await page.waitForFunction(p => decodeURI(location.hash).includes(p), { timeout: 60000 }, 'tiny-notes');
        await ready();
        const trustBefore = trustPrompts;
        // a real project of the person's own still gets Theia's prompt (once): answer it like a user
        for (let i = 0; i < 40; i++) { const b = await page.$$('xpath/.//button[normalize-space(.)="Yes, I trust the authors"]'); if (b[0]) { await b[0].click(); break; } if (await page.evaluate(() => document.body.classList.contains('omo-seated'))) break; await pause(250); }
        await seated(); await pause(2500);
        const lay = await page.evaluate((C) => {
            const vis = s => { const e = document.querySelector(s); if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 20 && r.height > 20; };
            const c = document.querySelector(C), r = c?.getBoundingClientRect(), cs = c && getComputedStyle(c.closest('.omo-world-widget'));
            const files = [...document.querySelectorAll('#theia-left-content-panel .theia-TreeNode')].map(n => n.textContent.trim());
            return { files, editor: document.querySelector('#theia-main-content-panel .lm-TabBar-tab.lm-mod-current')?.textContent?.trim(), terminal: vis('#theia-bottom-content-panel .xterm'),
                tabs: [...document.querySelectorAll('#theia-main-content-panel .lm-TabBar-tab')].map(t => t.textContent.trim()), editorFocus: !!document.activeElement?.closest('.monaco-editor') && !!document.activeElement?.closest('#theia-main-content-panel'), active: `${document.activeElement?.tagName}.${String(document.activeElement?.className).slice(0, 40)} @ ${document.activeElement?.closest('[id]')?.id?.slice(0, 40)}`,
                claude: vis('[data-testid="claude-launcher"]'), canvas: r ? [Math.round(r.width), Math.round(r.height)] : null, z: cs?.zIndex, pe: cs?.pointerEvents,
                wizard: !!document.querySelector('[data-testid="first-minute"]'), status: document.querySelector('#theia-statusBar')?.innerText ?? '', world: c?.dataset.worldName };
        }, CANVAS);
        check('2 seated: the file tree shows the project files', lay.files.includes('notes.py') && lay.files.includes('README.md'), lay.files);
        check('2 seated: you land in the code file (notes.py active), README open beside it', /notes\.py/.test(lay.editor ?? '') && lay.tabs.some(t => /README\.md/.test(t)), { editor: lay.editor, tabs: lay.tabs });
        check('2 seated: the keys go to the editor (type straight away)', lay.editorFocus, lay.active);
        check('2 seated: a terminal is open at the bottom', lay.terminal);
        check('2 seated: the Claude panel is on the right', lay.claude);
        check('2 seated: the world draws behind the workbench (full window, behind, no input)', lay.canvas && lay.canvas[0] >= 1400 && lay.z === '-1' && lay.pe === 'none', lay);
        check('2 no world wizard: the project got the starter room straight away', !lay.wizard && !!lay.world, lay.world);
        check('2 status bar: Stand up', /Stand up/.test(lay.status), lay.status.slice(0, 120));
        check('2 project open in under 60 s from launch', Date.now() - t0 < 60000, Math.round((Date.now() - t0) / 1000));
        await shot('2-seated');

        // 3. edit + save, run in the terminal
        await page.keyboard.down('Control'); await page.keyboard.press('KeyP'); await page.keyboard.up('Control'); await pause(700);
        await page.keyboard.type('notes.py', { delay: 30 }); await pause(900); await page.keyboard.press('Enter'); await pause(1500);
        await page.keyboard.down('Control'); await page.keyboard.press('End'); await page.keyboard.up('Control');
        await page.keyboard.press('Enter'); await page.keyboard.type('print("home")', { delay: 20 });
        await page.keyboard.down('Control'); await page.keyboard.press('KeyS'); await page.keyboard.up('Control'); await pause(1500);
        const saved = fs.readFileSync(path.join(project, 'notes.py'), 'utf8');
        check('3 edit + Ctrl+S in the editor changes the file on disk', saved.includes('print("home")'), saved);
        // first-5-minutes f-n1/f-n2: a click on the terminal panel left the keys in the editor. A DOM click on the terminal's
        // outer element (not xterm's textarea) must give the terminal the keys; the shell command must not land in the file.
        await page.$eval('#theia-bottom-content-panel .xterm', e => e.click()); await pause(400);
        check('3 a click on the terminal panel gives it the keys', await page.evaluate(() => !!document.activeElement?.closest('#theia-bottom-content-panel')),
            await page.evaluate(() => `${document.activeElement?.tagName}.${String(document.activeElement?.className).slice(0, 40)}`));
        await page.keyboard.type('python3 notes.py > ran.txt', { delay: 20 }); await page.keyboard.press('Enter');
        for (let i = 0; i < 40 && !fs.existsSync(path.join(project, 'ran.txt')); i++) await pause(250); await pause(500);
        const ran = fs.existsSync(path.join(project, 'ran.txt')) ? fs.readFileSync(path.join(project, 'ran.txt'), 'utf8') : '';
        check('3 the bottom terminal runs the program in the project folder', /notes\s*\nhome/.test(ran), ran);
        await shot('3-edited');

        // 4. Claude panel
        check('4 nothing started Claude before the person asked', !fs.existsSync(claudeLog));
        // personas d-n2/d-n3: Ask on an empty box started an empty Claude. Now it starts nothing and says to type first.
        await page.click('[data-testid="claude-ask-go"]'); await pause(800);
        check('4 Ask with an empty box starts nothing and says to type first', !fs.existsSync(claudeLog) && await page.evaluate(() => !!document.querySelector('[data-testid="claude-empty"]')
            && document.activeElement?.getAttribute('data-testid') === 'claude-ask'));
        await page.click('[data-testid="claude-ask"]'); await page.keyboard.type('what does notes.py do?', { delay: 15 }); await page.keyboard.press('Enter');
        for (let i = 0; i < 60 && !fs.existsSync(claudeLog); i++) await pause(250);
        const argv = fs.existsSync(claudeLog) ? fs.readFileSync(claudeLog, 'utf8').trim() : '';
        check('4 Ask starts Claude Code in the project folder with the question', argv.startsWith(fs.realpathSync(project) + '|') && argv.endsWith('what does notes.py do?'), argv);
        check('4 Claude starts in manual mode, asking before edits (Kaviru: "manual")', argv.split('|')[1]?.startsWith('--permission-mode manual '), argv);
        await pause(1200);
        check('4 the Claude session is a terminal in the right panel', await page.evaluate(() => !!document.querySelector('#theia-right-content-panel .xterm')));
        const rightW = await page.evaluate(() => Math.round(document.querySelector('#theia-right-content-panel')?.getBoundingClientRect().width ?? 0));
        check('4 the right panel widens for Claude\'s answers (>= 480 px at 1440)', rightW >= 480, rightW);
        await shot('4-claude');

        // 5. stand up / sit
        await page.keyboard.down('Alt'); await page.keyboard.down('Shift'); await page.keyboard.press('KeyD'); await page.keyboard.up('Shift'); await page.keyboard.up('Alt');
        await page.waitForFunction(() => !document.body.classList.contains('omo-seated'), { timeout: 10000 }).catch(() => undefined); await pause(1500);
        const stood = await page.evaluate(C => ({ seated: document.body.classList.contains('omo-seated'), immersive: document.body.classList.contains('omo-immersive-world'), focus: document.activeElement === document.querySelector(C) }), CANVAS);
        check('5 Alt+Shift+D stands up: the world is in front', !stood.seated && stood.immersive, stood);
        const x0 = await page.$eval(CANVAS, c => c.dataset.playerPose);
        await page.$eval(CANVAS, c => c.focus()); await page.keyboard.down('KeyW'); await pause(900); await page.keyboard.up('KeyW'); await pause(500);
        const x1 = await page.$eval(CANVAS, c => c.dataset.playerPose);
        check('5 standing: W walks', x0 !== x1, [x0, x1]);
        await shot('5-standing');
        await page.keyboard.down('Alt'); await page.keyboard.down('Shift'); await page.keyboard.press('KeyD'); await page.keyboard.up('Shift'); await page.keyboard.up('Alt');
        await seated(); await pause(1000);
        check('5 Alt+Shift+D again sits: IDE layout back', await page.evaluate(() => document.body.classList.contains('omo-seated') && !!document.querySelector('#theia-left-content-panel .theia-TreeNode')));

        // 6. reload: same project, seated
        await page.reload({ waitUntil: 'domcontentloaded' }); await ready(); await seated(); await pause(1000);
        check('6 reload: the same project opens seated again', await page.evaluate(() => decodeURI(location.hash).includes('tiny-notes') && !document.querySelector('[data-testid="omo-home"]')));
        check('6 a real project asked for trust once (Theia, unchanged), never again', trustPrompts - trustBefore <= 1, trustPrompts - trustBefore);

        // 7. sample project from the home screen (File → Open Project (Omo home)…)
        await page.evaluate(() => window.dispatchEvent(new CustomEvent('omo:home-show')));
        await page.waitForSelector('[data-testid="home-sample"]', { timeout: 30000 });
        const trustBeforeSample = trustPrompts;
        await page.$eval('[data-testid="home-sample"]', b => b.click());
        await page.waitForFunction(() => decodeURI(location.hash).includes('hello-omo'), { timeout: 60000 }); await ready(); await seated(); await pause(1500);
        check('7 sample: ~/Omo/hello-omo exists with hello.py, opened seated', fs.existsSync(path.join(omo, 'hello-omo', 'hello.py')) && await page.evaluate(() => [...document.querySelectorAll('.theia-TreeNode')].some(n => n.textContent.trim() === 'hello.py')));
        check('7 sample: no trust prompt', trustPrompts === trustBeforeSample, trustPrompts - trustBeforeSample);
        await shot('7-sample');
        check('no page errors', errors.length === 0, errors.slice(0, 3));
    } catch (error) {
        check('run completed', false, String(error && error.stack || error).slice(0, 600));
    } finally {
        fs.writeFileSync(path.join(OUT, 'ide-home-real.json'), JSON.stringify({ port: PORT, passed: checks.filter(c => c.pass).length, failed, checks }, null, 1));
        await browser?.close().catch(() => undefined);
        try { process.kill(-server.pid, 'SIGTERM'); } catch {}
        await pause(1500); try { process.kill(-server.pid, 'SIGKILL'); } catch {}
        spawnSync(process.env.OMO_SPATIAL_TMUX || path.join(os.homedir(), '.local/share/omo/bin/tmux'), ['-L', `omo-home-${PORT}`, 'kill-server']);
        fs.rmSync(S, { recursive: true, force: true });
        console.log(`${checks.length - failed}/${checks.length} passed`);
        process.exit(failed ? 1 : 0);
    }
})();
