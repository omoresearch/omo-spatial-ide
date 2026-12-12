#!/usr/bin/env node
/*
 * World Director — real-app check (WORLD-DIRECTOR.md proof). Real local app on an owned port, real Chrome on the GPU,
 * fixture CLIs only (never real agents). For every installed world pack (omo/kits/worlds/<id>/, or the ids given):
 *   1. palette 'Open generated world: <prompt>' -> Apply -> the canvas reports the pack drawn (dataset.worldPack = id);
 *   2. the world has one IDE desk per generated terminal anchor and one web wall per web anchor;
 *   3. walking: W for 3 s moves the player (collision lets you walk), and the walls hold (the player stays in bounds);
 *   4. a desk monitor is live: click it, Cancel the agent prompt (plain shell), type `echo <marker>`, the monitor shows it;
 *   5. fps while walking >= 30 (GPU Chrome on this PC; the Mac number comes from scripts/space-fps-mac-run.sh);
 *   6. no page errors. Shots: arrival, walked, desk close, overview, into evidence/world-director/<id>/.
 * Usage: node scripts/world-director-real.cjs [outDir] [port 3750-3759] [packId ...]   (default evidence/world-director, 3756)
 */
'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { spawn, spawnSync } = require('node:child_process');
const ROOT = path.resolve(__dirname, '..');
const puppeteer = require(path.join(ROOT, 'node_modules', 'puppeteer-core'));
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'evidence', 'world-director'));
const PORT = Number(process.argv[3] || 3756);
if (!(PORT >= 3750 && PORT <= 3759)) { console.error('Use a port from 3750 to 3759.'); process.exit(2); }
const KITS = process.env.OMO_SPATIAL_KITS || path.join(ROOT, 'kits');
const IDS = process.argv.slice(4).length ? process.argv.slice(4) : (fs.existsSync(path.join(KITS, 'worlds')) ? fs.readdirSync(path.join(KITS, 'worlds')).filter(d => fs.existsSync(path.join(KITS, 'worlds', d, 'pack.json'))) : []);
const CANVAS = 'canvas[data-testid="omo-world-canvas"]';
const pause = ms => new Promise(r => setTimeout(r, ms));
const checks = []; let failed = 0;
const check = (name, pass, detail) => { checks.push({ name, pass: !!pass, detail }); if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' — ' + JSON.stringify(detail).slice(0, 400) : ''}`); };

(async () => {
    if (!IDS.length) { console.error(`No world packs in ${KITS}/worlds (run director/pack.py).`); process.exit(2); }
    fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
    const S = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'omo-wd-'));
    const project = path.join(S, 'wd'); fs.mkdirSync(project); fs.writeFileSync(path.join(project, 'README.md'), '# world director\n');
    const bin = path.join(S, 'bin'); fs.mkdirSync(bin);
    for (const k of ['hermes', 'claude', 'codex']) { fs.writeFileSync(path.join(bin, k), '#!/usr/bin/python3\nimport sys\nprint("FIXTURE", flush=True)\nfor l in sys.stdin: pass\n'); fs.chmodSync(path.join(bin, k), 0o755); }
    const socket = `omo-wd-${PORT}`, tmux = process.env.OMO_SPATIAL_TMUX || path.join(os.homedir(), '.local/share/omo/bin/tmux');
    const env = { ...process.env, THEIA_CONFIG_DIR: path.join(S, 'theia'), OMO_SPATIAL_DATA: path.join(S, 'data'), OMO_SPATIAL_TMUX_SOCKET: socket, OMO_SPATIAL_KITS: KITS,
        OMO_SPATIAL_TMUX: tmux, PATH: `${path.dirname(tmux)}:${process.env.PATH}`, PAGER: 'cat', GIT_PAGER: 'cat',
        OMO_SPATIAL_HERMES_BIN: path.join(bin, 'hermes'), OMO_SPATIAL_CLAUDE_BIN: path.join(bin, 'claude'), OMO_SPATIAL_CODEX_BIN: path.join(bin, 'codex') };
    const log = fs.openSync(path.join(OUT, 'server.log'), 'a');
    const server = spawn(process.execPath, [path.join(ROOT, 'scripts', 'start.cjs'), '--workspace', project, '--port', String(PORT)], { env, detached: true, stdio: ['ignore', log, log] });
    let browser; const errors = []; const results = {};
    try {
        for (let i = 0; i < 400; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) break; } catch {} await pause(300); }
        browser = await puppeteer.launch({ executablePath: '/opt/google/chrome/chrome', headless: true, protocolTimeout: 300000, userDataDir: path.join(S, 'chrome'),
            args: ['--no-sandbox', '--use-angle=gl-egl', '--enable-gpu', '--ignore-gpu-blocklist', '--window-size=1440,900'], defaultViewport: { width: 1440, height: 900 } });
        const page = await browser.newPage(); page.setDefaultTimeout(60000);
        page.on('pageerror', e => errors.push(String(e.message || e)));
        page.on('console', m => { if (/world pack|omo-kits/i.test(m.text())) console.log('CONSOLE', m.text().slice(0, 300)); });
        await page.evaluateOnNewDocument(() => {
            try { localStorage.setItem('omo.coach.v1', 'seen'); localStorage.setItem('omo.home', 'off') /* ide-home: legacy flows start in the old onboarding */; localStorage.setItem('omo.escLeaves', '1') /* r3: legacy flows leave a desk with Esc */; localStorage.setItem('omo.focus.clickAttach', 'false'); } catch {}
            new MutationObserver(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Yes, I trust the authors')?.click()).observe(document, { childList: true, subtree: true });
        });
        const data = k => page.$eval(CANVAS, (c, k) => c.dataset[k], k);
        await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('[data-testid="omo-scene"][data-ready="true"]', { timeout: 180000 });
        await page.waitForSelector('[data-testid="create-room"]', { timeout: 120000 });
        await page.waitForFunction(() => !document.querySelector('.theia-preload'), { timeout: 60000 }); await pause(1000);
        await page.$eval('[data-testid="create-room"]', b => b.click());
        await page.waitForFunction(c => !!document.querySelector(c)?.dataset.worldName, { timeout: 90000 }, CANVAS); await pause(2000);
        for (const id of IDS) {
            const dir = path.join(OUT, id); fs.mkdirSync(dir, { recursive: true });
            const shot = name => page.screenshot({ path: path.join(dir, `${name}.png`) });
            const pack = JSON.parse(fs.readFileSync(path.join(KITS, 'worlds', id, 'pack.json'), 'utf8'));
            const r = results[id] = { prompt: pack.prompt, walkable_m2: pack.walkable_m2 };
            // 1. open from the palette, Apply
            await page.evaluate(() => window.dispatchEvent(new CustomEvent('omo:palette-toggle')));
            const item = `[data-testid="palette-item"][data-command="world-pack-${id}"]`;
            await page.waitForSelector(item, { timeout: 15000 }).catch(() => {});
            const listed = !!(await page.$(item));
            check(`${id}: the palette lists 'Open generated world'`, listed);
            if (!listed) { await page.keyboard.press('Escape'); continue; }
            await page.$eval(item, b => b.click());
            await page.waitForSelector('[data-testid="build-apply"]', { timeout: 20000 }).catch(async e => { await shot('0-no-apply'); const t = await page.evaluate(() => document.body.innerText.slice(0, 1500)); console.log('PAGE TEXT', t.replace(/\s+/g, ' ').slice(0, 1200)); throw e; });
            await page.$eval('[data-testid="build-apply"]', b => b.click());
            const t0 = Date.now();
            await page.waitForFunction((c, id) => ['missing', id].includes(document.querySelector(c)?.dataset.worldPack), { timeout: 180000 }, CANVAS, id).catch(() => {});
            r.load_s = (Date.now() - t0) / 1000;
            check(`${id}: the baked pack is drawn (${r.load_s.toFixed(1)} s)`, await data('worldPack') === id, await data('worldPack'));
            r.triangles = Number(await data('worldPackTriangles') || 0);
            // 2. anchors -> desks / web walls
            const ents = JSON.parse(await data('worldEntities') || '[]');
            const nT = pack.screens.filter(s => s.kind === 'terminal').length, nW = pack.screens.filter(s => s.kind === 'web').length;
            r.desks = ents.filter(e => /^wd-.*-desk-\d+$/.test(e)).length; r.webWalls = ents.filter(e => /^wd-.*-web-/.test(e)).length;
            check(`${id}: ${nT} desks + ${nW} web walls on the generated anchors`, r.desks === nT && r.webWalls === nW, { desks: r.desks, web: r.webWalls });
            await page.$eval('[data-testid="build-exit"]', b => b.click()).catch(() => {}); await pause(800);   // leave build mode (the Apply flow opens it)
            await page.$eval('[data-testid="walk-mode"]', b => b.click()).catch(() => {});
            await page.$eval(CANVAS, c => c.focus()); await pause(3000);
            await shot('1-arrival');
            // 3. walk forward 3 s
            const pose = async () => (await data('playerPose') || '0,0,0').split(',').map(Number);
            const p0 = await pose();
            const fpsP = page.evaluate(ms => new Promise(res => { let n = 0; const t0 = performance.now(); const f = t => { n++; if (t - t0 < ms) requestAnimationFrame(f); else res(Math.round(n / ((t - t0) / 1000))); }; requestAnimationFrame(f); }), 3000);
            await page.keyboard.down('KeyW'); await pause(3000); await page.keyboard.up('KeyW');
            r.fps = await fpsP.catch(() => 0); await pause(600);
            const p1 = await pose(); r.walked_m = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
            check(`${id}: walking moves the player (${r.walked_m.toFixed(1)} m in 3 s)`, r.walked_m > 1.0, { p0, p1 });
            check(`${id}: fps while walking >= 30 (${r.fps})`, r.fps >= 30, r.fps);
            await shot('2-walked');
            // walls hold: 8 s of walking straight must not leave the shell
            await page.keyboard.down('KeyW'); await pause(8000); await page.keyboard.up('KeyW'); await pause(500);
            const p2 = await pose(); const sh = JSON.parse(await data('worldShell'));
            check(`${id}: the player stays inside the world after 8 s of walking`, Math.abs(p2[0]) <= sh.width / 2 && Math.abs(p2[1]) <= sh.depth / 2, { p2, sh });
            // 4. a live desk: go to a desk monitor that is on screen (overview -> click it), Cancel the agent prompt, type
            const targets = JSON.parse(await data('stationTargets') || '{}');
            const deskId = Object.keys(targets).find(k => k.startsWith(`wd-${id}`.slice(0, 36).replace(/-+$/, '') + '-desk-'));
            if (deskId) {
                await page.evaluate(() => window.dispatchEvent(new CustomEvent('omo:palette-toggle')));
                await page.waitForSelector(`[data-testid="palette-item"][data-command="desk-${deskId}"]`, { timeout: 10000 }).catch(() => {});
                await page.$eval(`[data-testid="palette-item"][data-command="desk-${deskId}"]`, b => b.click()).catch(() => {}); await pause(3000);
                const t = JSON.parse(await data('stationTargets') || '{}')[deskId];
                if (t && t.visible) { await page.mouse.click(t.x, t.y); await pause(1500); }
                const idle = await page.$(`[data-testid="focus-pane-idle-${deskId}"] [role="button"]`); if (idle) { await idle.click(); await pause(2500); }   // 'Open <desk> here' (plain shell, no agent)
                const no = await page.$('[data-testid="focus-confirm-no"]'); if (no) { await no.click(); await pause(1500); }
                await page.waitForFunction((c, id) => (JSON.parse(document.querySelector(c)?.dataset.stationText || '{}')[id] || []).some(l => /\$\s*$/.test(l)), { timeout: 20000 }, CANVAS, deskId).catch(() => {});
                const marker = `wd-${id}-${Date.now() % 100000}`;
                await page.keyboard.type(`echo ${marker}`); await page.keyboard.press('Enter');
                await page.waitForFunction((c, id, m) => { const t = JSON.parse(document.querySelector(c)?.dataset.stationText || '{}')[id] || []; return t.some(l => l.trim() === m); }, { timeout: 25000 }, CANVAS, deskId, marker).catch(() => {});
                const lines = JSON.parse(await data('stationText') || '{}')[deskId] || [];
                r.terminal = lines.some(l => l.trim() === marker);
                check(`${id}: desk ${deskId} runs a live shell (echo shows on the monitor)`, r.terminal, lines.filter(l => l.trim()).slice(-3));
                const foreign = lines.filter(l => /wd-[a-z-]+-\d+/.test(l) && !l.includes(`wd-${id}-`));
                check(`${id}: the desk's shell is its own (no other world's output on it)`, foreign.length === 0, foreign.slice(0, 2));
                await shot('3-desk');
                const ex = await page.$('[data-testid="focus-exit"]'); if (ex) { await ex.click(); await pause(1200); }
            } else check(`${id}: a desk is on screen to try`, false, Object.keys(targets));
            // overview shot
            await page.$eval('[data-testid="overview-mode"]', b => b.click()).catch(() => {}); await pause(2000); await shot('4-overview');
            await page.$eval('[data-testid="walk-mode"]', b => b.click()).catch(() => {}); await pause(800);
        }
        check('no page errors', errors.length === 0, errors.slice(0, 3));
    } catch (e) { check('run', false, String(e && e.stack || e).slice(0, 600)); }
    finally {
        fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ checks, failed, results }, null, 1));
        await browser?.close().catch(() => {});
        try { process.kill(-server.pid, 'SIGTERM'); } catch {}
        spawnSync(tmux, ['-L', socket, 'kill-server'], { stdio: 'ignore' });
        console.log(`${checks.length - failed}/${checks.length} checks passed${failed ? ` (${failed} failed)` : ''}`);
        process.exit(failed ? 1 : 0);
    }
})();
