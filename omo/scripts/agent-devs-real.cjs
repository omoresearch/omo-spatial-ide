#!/usr/bin/env node
/*
 * agent-devs-real — real-app check of the three fixes from the AI-agent-developer user test (Kaviru, 10 Dec 2026).
 * Real local app on an owned port, real Chrome (GPU), fixture CLIs only, an owned Git project that contains a nested
 * `git clone` (the solo-dev flow).
 *   1. Context loss: WEBGL_lose_context.loseContext() on the world canvas -> "The 3D view stopped" banner + Reload button,
 *      canvas data-context-lost=true, typed keys go nowhere (no Shape/admin/build opens). Reload 3D view -> a new world
 *      canvas renders again and walking works.
 *   2. Typing with no screen selected: type "vmstat 1 && git push" into the walking world -> Shape, admin planner and build
 *      mode stay closed, the footer says "Not typed anywhere". A lone Space after a pause still opens Shape.
 *      Ctrl+Shift+M while walking opens chat with the cursor in the chat box.
 *   3. Code review lists files changed inside the nested clone (morgan/index.js), and shows its real patch.
 * Usage: node scripts/agent-devs-real.cjs [outDir] [port 3750-3799]
 */
'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const ROOT = path.resolve(__dirname, '..');
const puppeteer = require(path.join(ROOT, 'node_modules', 'puppeteer-core'));
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'evidence', 'agent-devs'));
const PORT = Number(process.argv[3] || 3776);
const CANVAS = 'canvas[data-testid="omo-world-canvas"]';
const pause = ms => new Promise(r => setTimeout(r, ms));
const checks = []; let failed = 0;
const check = (name, pass, detail) => { checks.push({ name, pass: !!pass, detail }); if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' — ' + JSON.stringify(detail).slice(0, 300) : ''}`); };
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=Omo Test', '-c', 'user.email=test@omo.local', ...args], { encoding: 'utf8' });

(async () => {
    fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
    const S = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'omo-adev-'));
    // Owned project with a nested clone and an edit inside it.
    const project = path.join(S, 'project'); fs.mkdirSync(project); fs.writeFileSync(path.join(project, 'README.md'), '# project\n');
    git(project, 'init', '-q'); git(project, 'add', '.'); git(project, 'commit', '-qm', 'outer');
    const upstream = path.join(S, 'upstream'); fs.mkdirSync(upstream); fs.writeFileSync(path.join(upstream, 'index.js'), 'module.exports = 1;\n');
    git(upstream, 'init', '-q'); git(upstream, 'add', '.'); git(upstream, 'commit', '-qm', 'upstream');
    execFileSync('git', ['clone', '-q', upstream, path.join(project, 'morgan')]);
    fs.writeFileSync(path.join(project, 'morgan', 'index.js'), 'module.exports = 2; // agent-devs-fix\n');
    const bin = path.join(S, 'bin'); fs.mkdirSync(bin);
    for (const k of ['hermes', 'claude', 'codex']) { fs.writeFileSync(path.join(bin, k), '#!/usr/bin/python3\nimport sys\nprint("FIXTURE", flush=True)\nfor l in sys.stdin: pass\n'); fs.chmodSync(path.join(bin, k), 0o755); }
    const socket = `omo-adev-${PORT}`, tmux = process.env.OMO_SPATIAL_TMUX || path.join(os.homedir(), '.local/share/omo/bin/tmux');
    const env = { ...process.env, THEIA_CONFIG_DIR: path.join(S, 'theia'), OMO_SPATIAL_DATA: path.join(S, 'data'), OMO_SPATIAL_TMUX_SOCKET: socket,
        OMO_SPATIAL_TMUX: tmux, PATH: `${path.dirname(tmux)}:${process.env.PATH}`,
        OMO_SPATIAL_HERMES_BIN: path.join(bin, 'hermes'), OMO_SPATIAL_CLAUDE_BIN: path.join(bin, 'claude'), OMO_SPATIAL_CODEX_BIN: path.join(bin, 'codex') };
    const log = fs.openSync(path.join(OUT, 'server.log'), 'a');
    const server = spawn(process.execPath, [path.join(ROOT, 'scripts', 'start.cjs'), '--workspace', project, '--port', String(PORT)], { env, detached: true, stdio: ['ignore', log, log] });
    let browser; const errors = [];
    try {
        for (let i = 0; i < 400; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) break; } catch {} await pause(300); }
        browser = await puppeteer.launch({ executablePath: '/opt/google/chrome/chrome', headless: true, protocolTimeout: 300000, userDataDir: path.join(S, 'chrome'),
            args: ['--no-sandbox', '--use-angle=gl-egl', '--enable-gpu', '--ignore-gpu-blocklist', '--window-size=1440,900'], defaultViewport: { width: 1440, height: 900 } });
        const page = await browser.newPage(); page.setDefaultTimeout(60000);
        page.on('pageerror', e => errors.push(String(e.message || e)));
        await page.evaluateOnNewDocument(() => {
            try { localStorage.setItem('omo.coach.v1', 'seen'); localStorage.setItem('omo.home', 'off') /* ide-home: legacy flows start in the old onboarding */; localStorage.setItem('omo.escLeaves', '1') /* r3: legacy flows leave a desk with Esc */; localStorage.setItem('omo.focus.clickAttach', 'false'); } catch {}
            new MutationObserver(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Yes, I trust the authors')?.click()).observe(document, { childList: true, subtree: true });
        });
        const shot = name => page.screenshot({ path: path.join(OUT, `${name}.png`) });
        const data = k => page.$eval(CANVAS, (c, k) => c.dataset[k], k).catch(() => undefined);
        const footer = () => page.$eval('.omo-footer', e => e.innerText).catch(() => '');
        const open = () => page.evaluate(() => ({ shape: !!document.querySelector('[data-testid="shape-mode"]') || document.body.classList.contains('omo-shaping'),
            admin: !!document.querySelector('[data-testid="admin-panel"]'), build: document.querySelector('.omo-scene-wrap')?.dataset.building === 'true',
            chat: !!document.querySelector('[data-testid="chat-panel"]'), chatFocused: document.activeElement?.closest?.('[data-testid="chat-panel"]') ? true : false }));
        await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('[data-testid="omo-scene"][data-ready="true"]', { timeout: 180000 });
        await page.waitForFunction(() => !document.querySelector('.theia-preload'), { timeout: 60000 }); await pause(1000);
        await page.waitForSelector('[data-testid="create-room"]', { timeout: 120000 });
        await page.$eval('[data-testid="create-room"]', b => b.click());
        await page.waitForFunction(c => document.querySelector(c)?.dataset.navigation === 'walk', { timeout: 90000 }, CANVAS);
        await pause(2500);
        const gpu = await page.evaluate(() => { const g = document.createElement('canvas').getContext('webgl'); const x = g?.getExtension('WEBGL_debug_renderer_info'); return x ? g.getParameter(x.UNMASKED_RENDERER_WEBGL) : 'unknown'; });
        check('Chrome renders on the GPU', !/swiftshader|llvmpipe|software/i.test(gpu), gpu);
        await shot('0-world');

        // --- Fix 2: typing with nothing selected.
        await page.$eval(CANVAS, c => c.focus()); await pause(300);
        await page.keyboard.type('vmstat 1 && git push', { delay: 60 }); await page.keyboard.press('Enter'); await pause(800);
        const afterTyping = await open();
        check('typed command with no screen selected: Shape, admin planner and build mode stay closed', !afterTyping.shape && !afterTyping.admin && !afterTyping.build, afterTyping);
        check('the footer says nothing was typed anywhere', /Not typed anywhere/.test(await footer()), await footer());
        await shot('1-typed-nowhere');
        // Review finding: the b of "brew" used to open build mode, and the rest of the word then ran build tools.
        await pause(1500); await page.$eval(CANVAS, c => c.focus());
        await page.keyboard.type('brew rm -rf vim', { delay: 70 }); await page.keyboard.press('Backspace'); await pause(900);
        const brew = await open();
        check('typed "brew rm -rf vim": build mode ends closed (its b was undone), no Shape/admin', !brew.build && !brew.shape && !brew.admin, brew);
        await pause(1500); await page.$eval(CANVAS, c => c.focus()); await page.keyboard.press(' '); await pause(1200);
        const lone = await open();
        check('a lone Space after a pause still opens Shape', lone.shape, lone);
        await page.keyboard.press('Escape'); await pause(600); if ((await open()).shape) { await page.keyboard.press(' '); await pause(600); }
        await page.$eval(CANVAS, c => c.focus()); await pause(1200);
        await page.keyboard.down('Control'); await page.keyboard.down('Shift'); await page.keyboard.press('KeyM'); await page.keyboard.up('Shift'); await page.keyboard.up('Control'); await pause(800);
        const chat = await open();
        check('Ctrl+Shift+M while walking opens chat with the cursor in the chat box', chat.chat && chat.chatFocused, chat);
        await page.keyboard.type('Hi team', { delay: 40 }); await pause(400);
        const chatTyped = await open();
        const chatValue = await page.evaluate(() => document.querySelector('[data-testid="chat-panel"] input')?.value ?? null);
        check('typing after Ctrl+Shift+M goes into the chat box, not the admin planner', chatValue === 'Hi team' && !chatTyped.admin, { chatValue, ...chatTyped });
        await shot('2-chat-ready');
        await page.keyboard.press('Escape'); await page.evaluate(() => document.querySelector('[data-testid="chat-close"]')?.click()); await pause(500);

        // --- Fix 3: nested clone in Code review.
        await page.evaluate(() => [...document.querySelectorAll('button')].find(b => /^Code$/.test(b.textContent.trim()) || b.getAttribute('aria-label') === 'Code')?.click());
        await page.waitForSelector('[data-testid="git-review-panel"][data-phase="ready"]', { timeout: 30000 }).catch(() => {});
        if (!await page.$('[data-testid="git-review-panel"]')) { await page.$eval(CANVAS, c => c.focus()); await page.keyboard.down('Control'); await page.keyboard.press('k'); await page.keyboard.up('Control'); await pause(500); await page.keyboard.type('Code', { delay: 30 }); await page.keyboard.press('Enter'); await page.waitForSelector('[data-testid="git-review-panel"][data-phase="ready"]', { timeout: 30000 }); }
        const listed = await page.$$eval('[data-review-path]', bs => bs.map(b => b.dataset.reviewPath));
        check('Code review lists the file changed inside the nested clone, not one opaque "morgan/" entry', listed.includes('morgan/index.js') && !listed.includes('morgan/'), listed);
        await page.$eval('[data-review-path="morgan/index.js"]', b => b.click()).catch(() => {});
        await page.waitForFunction(() => /agent-devs-fix/.test(document.querySelector('[data-testid="git-review-patch"]')?.textContent || ''), { timeout: 20000 }).catch(() => {});
        const patch = await page.$eval('[data-testid="git-review-patch"]', e => e.textContent).catch(() => '');
        check('its real patch is shown (-1 / +2 lines)', /-module\.exports = 1;/.test(patch) && /\+module\.exports = 2; \/\/ agent-devs-fix/.test(patch), patch.slice(0, 200));
        await shot('3-nested-review');
        await page.evaluate(() => [...document.querySelectorAll('button')].find(b => /Back to world|Close/i.test(b.textContent || b.getAttribute('aria-label') || ''))?.click()); await page.keyboard.press('Escape'); await pause(800);

        // --- Fix 1: lose the WebGL context.
        const oldCanvas = await page.$(CANVAS);
        await page.$eval(CANVAS, c => { const gl = c.getContext('webgl2') || c.getContext('webgl'); gl.getExtension('WEBGL_lose_context').loseContext(); });
        await page.waitForSelector('[data-testid="context-lost"]', { timeout: 10000 }).catch(() => {});
        const lostState = await page.evaluate(c => ({ banner: document.querySelector('[data-testid="context-lost"]')?.innerText.replace(/\s+/g, ' ').trim() ?? null, flag: document.querySelector(c)?.dataset.contextLost, reload: !!document.querySelector('[data-testid="context-lost-reload"]') }), CANVAS);
        check('a lost graphics context shows "The 3D view stopped" with a Reload 3D view button', !!lostState.banner && /3D view stopped/.test(lostState.banner) && lostState.reload && lostState.flag === 'true', lostState);
        await shot('4-context-lost');
        await page.keyboard.type('echo lost && ls', { delay: 50 }); await page.keyboard.press(' '); await pause(800);
        const whileLost = await open();
        check('keys typed while the view is lost open nothing', !whileLost.shape && !whileLost.admin && !whileLost.build, whileLost);
        await page.click('[data-testid="context-lost-reload"]');
        await page.waitForFunction((c, old) => { const n = document.querySelector(c); return n && n !== old && n.dataset.contextLost !== 'true'; }, { timeout: 60000 }, CANVAS, oldCanvas).catch(() => {});
        await pause(3000);
        const back = await page.evaluate(c => ({ banner: !!document.querySelector('[data-testid="context-lost"]'), nav: document.querySelector(c)?.dataset.navigation, lost: document.querySelector(c)?.dataset.contextLost ?? 'unset', world: document.querySelector(c)?.dataset.worldName }), CANVAS);
        check('Reload 3D view brings back a live world (banner gone, walking view, same world)', !back.banner && back.nav === 'walk' && back.lost !== 'true' && !!back.world, back);
        await page.$eval(CANVAS, c => c.focus()); await pause(1500);
        const x0 = Number(await data('playerX')), z0 = Number(await data('playerZ'));
        await pause(800);
        const still = [Number(await data('playerX')), Number(await data('playerZ'))];
        await page.$eval(CANVAS, c => c.focus());
        for (const k of ['s', 'w']) { await page.keyboard.down(k); await pause(900); await page.keyboard.up(k); await pause(300); const x = Number(await data('playerX')), z = Number(await data('playerZ')); if (Math.hypot(x - x0, z - z0) > 0.2) break; }
        const x1 = Number(await data('playerX')), z1 = Number(await data('playerZ'));
        check('walking works again after the reload (pose steady before, moves on a held key)', still[0] === x0 && still[1] === z0 && Math.hypot(x1 - x0, z1 - z0) > 0.2, { from: [x0, z0], still, to: [x1, z1] });
        await shot('5-after-reload');
        check('no page errors', errors.length === 0, errors.slice(0, 3));
    } catch (e) { check('run', false, String(e && e.stack || e)); }
    finally {
        fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ checks, failed }, null, 1));
        await browser?.close().catch(() => {});
        try { process.kill(-server.pid, 'SIGTERM'); } catch {}
        spawnSync(tmux, ['-L', socket, 'kill-server'], { stdio: 'ignore' });
        fs.rmSync(S, { recursive: true, force: true });
        console.log(`${checks.length - failed}/${checks.length} checks passed${failed ? ` (${failed} failed)` : ''}`);
        process.exit(failed ? 1 : 0);
    }
})();
