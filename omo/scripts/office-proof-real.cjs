#!/usr/bin/env node
/*
 * office-proof — real-app proof that Harry's Omo Office `dusk-office` draws inside the IDE as the office-dusk
 * style kit with working shell desks. Real local app on an owned port, real Chrome on the GPU (gl-egl), fixture
 * CLIs only (shell tabs only; no agent ever starts). Steps:
 *   1. seed the office-dusk template world, reload, time the kit load (dataset.styleKit/styleKitMs/triangles);
 *   2. doorway shot at the kit arrival (the same spawn Office's viewer uses), desk shot from desk 1's seat,
 *      overview shot; fps idle + while walking, and a W-walk distance check;
 *   3. click desk 1's physical monitor, Cancel the setup offer (plain shell), type `echo <marker>`, and require
 *      the exact marker line back on that monitor's stationText;
 *   4. a ~30 s screencast of the same walk plus the typing, encoded to office-proof.mp4 by the caller (ffmpeg).
 * Usage: node scripts/office-proof-real.cjs [outDir] [port 3760-3769]   (default evidence/office-proof, 3761)
 */
'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { spawn, spawnSync } = require('node:child_process');
const Module = require('node:module');
const typescript = require('typescript');
const ROOT = path.resolve(__dirname, '..');
const puppeteer = require(path.join(ROOT, 'node_modules', 'puppeteer-core'));
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'evidence', 'office-proof'));
const PORT = Number(process.argv[3] || 3761);
if (!(PORT >= 3760 && PORT <= 3769)) { console.error('Use a port from 3760 to 3769.'); process.exit(2); }
const CANVAS = 'canvas[data-testid="omo-world-canvas"]';
const OFFICE_TEMPLATE = process.env.OMO_OFFICE_TEMPLATE || 'office-dusk'; // office-next: office-lantern / office-oak run the same proof
const OFFICE_KIT = process.env.OMO_OFFICE_KIT || OFFICE_TEMPLATE;
const pause = ms => new Promise(r => setTimeout(r, ms));
const checks = []; let failed = 0;
const check = (name, pass, detail) => { checks.push({ name, pass: !!pass, detail }); if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' — ' + JSON.stringify(detail).slice(0, 400) : ''}`); };

const originalTs = Module._extensions['.ts'], originalResolve = Module._resolveFilename;
Module._extensions['.ts'] = (module, filename) => module._compile(typescript.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2020, jsx: typescript.JsxEmit.React }, fileName: filename }).outputText, filename);
Module._resolveFilename = function (request, parent, ...rest) { try { return originalResolve.call(this, request, parent, ...rest); } catch (error) { if (request.startsWith('.')) return resolve.call(this, request, parent, ...rest); throw error; } };
const templates = require(path.join(ROOT, 'extension/src/common/world-templates.ts'));
const kits = require(path.join(ROOT, 'extension/src/common/world-style-kits.ts'));
Module._extensions['.ts'] = originalTs; Module._resolveFilename = originalResolve;

(async () => {
    fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true }); fs.mkdirSync(path.join(OUT, 'frames'), { recursive: true });
    const S = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'omo-officeproof-'));
    const project = path.join(S, 'officeproof'); fs.mkdirSync(project); fs.writeFileSync(path.join(project, 'README.md'), '# office proof\n');
    const bin = path.join(S, 'bin'); fs.mkdirSync(bin);
    for (const k of ['hermes', 'claude', 'codex']) { fs.writeFileSync(path.join(bin, k), '#!/usr/bin/python3\nimport sys\nprint("FIXTURE", flush=True)\nfor l in sys.stdin: pass\n'); fs.chmodSync(path.join(bin, k), 0o755); }
    const socket = `omo-officeproof-${PORT}`, tmux = process.env.OMO_SPATIAL_TMUX || path.join(os.homedir(), '.local/share/omo/bin/tmux');
    const env = { ...process.env, THEIA_CONFIG_DIR: path.join(S, 'theia'), OMO_SPATIAL_DATA: path.join(S, 'data'), OMO_SPATIAL_TMUX_SOCKET: socket,
        OMO_SPATIAL_TMUX: tmux, PATH: `${path.dirname(tmux)}:${process.env.PATH}`, PAGER: 'cat', GIT_PAGER: 'cat',
        OMO_SPATIAL_HERMES_BIN: path.join(bin, 'hermes'), OMO_SPATIAL_CLAUDE_BIN: path.join(bin, 'claude'), OMO_SPATIAL_CODEX_BIN: path.join(bin, 'codex') };
    const log = fs.openSync(path.join(OUT, 'server.log'), 'a');
    const server = spawn(process.execPath, [path.join(ROOT, 'scripts', 'start.cjs'), '--workspace', project, '--port', String(PORT)], { env, detached: true, stdio: ['ignore', log, log] });
    let browser; const errors = []; const results = {};
    try {
        for (let i = 0; i < 400; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) break; } catch {} await pause(300); }
        check('office kit assets are served', (await fetch(`http://127.0.0.1:${PORT}/omo-kits/${OFFICE_KIT}/office.glb`)).ok);
        browser = await puppeteer.launch({ executablePath: '/opt/google/chrome/chrome', headless: true, protocolTimeout: 300000, userDataDir: path.join(S, 'chrome'),
            args: ['--no-sandbox', '--use-angle=gl-egl', '--enable-gpu', '--ignore-gpu-blocklist', '--window-size=1440,900', '--password-store=basic'], defaultViewport: { width: 1440, height: 900 } });
        const page = await browser.newPage(); page.setDefaultTimeout(60000);
        page.on('pageerror', e => errors.push(String(e.message || e)));
        page.on('console', m => { if (/office-dusk|omo-kits/i.test(m.text())) console.log('CONSOLE', m.text().slice(0, 300)); });
        await page.evaluateOnNewDocument(() => {
            try { localStorage.setItem('omo.coach.v1', 'seen'); localStorage.setItem('omo.home', 'off'); localStorage.setItem('omo.escLeaves', '1'); localStorage.setItem('omo.focus.clickAttach', 'false'); localStorage.setItem('omo.firstMinute', 'off'); } catch {}
            new MutationObserver(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Yes, I trust the authors')?.click()).observe(document, { childList: true, subtree: true });
        });
        const data = k => page.$eval(CANVAS, (c, k) => c.dataset[k], k);
        const ready = async () => {
            await page.waitForSelector('[data-testid="omo-scene"][data-ready="true"]', { timeout: 180000 });
            await page.waitForFunction(() => !document.querySelector('.theia-preload'), { timeout: 60000 }); await pause(1000);
        };
        const shot = n => page.screenshot({ path: path.join(OUT, n) });

        await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
        await ready();
        await page.waitForSelector('[data-testid="create-room"]', { timeout: 120000 });
        await page.$eval('[data-testid="create-room"]', b => b.click());
        await page.waitForFunction(c => !!document.querySelector(c)?.dataset.worldName, { timeout: 90000 }, CANVAS);
        const lazyBefore = await page.evaluate(() => performance.getEntriesByType('resource').filter(r => /\/omo-kits\/office-/.test(r.name)).map(r => r.name));
        check('office kits are lazy: none fetched for the default world', lazyBefore.length === 0, lazyBefore); // office-next
        const key = await page.evaluate(() => Object.keys(localStorage).find(k => k.startsWith('omo.world.v2:')));
        check('the world store key exists', !!key, key);
        const world = templates.instantiateTemplate(OFFICE_TEMPLATE);
        check(`the ${OFFICE_TEMPLATE} template instantiates`, !!world, world && `${world.entities.length} entities`);
        const t0 = Date.now();
        await page.evaluate((k, w) => localStorage.setItem(k, JSON.stringify(w)), key, world);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction((c, id) => document.querySelector(c)?.dataset.styleKit === id, { timeout: 180000 }, CANVAS, OFFICE_KIT).catch(() => {});
        results.kitLoadWallMs = Date.now() - t0;
        await ready();
        await page.waitForFunction((c, n) => document.querySelector(c)?.dataset.worldName === n, { timeout: 90000 }, CANVAS, world.name).catch(() => {});
        check(`the ${OFFICE_KIT} kit draws the world`, await data('styleKit').catch(() => '') === OFFICE_KIT, await data('styleKit').catch(() => ''));
        results.kitLoadMs = Number(await data('styleKitMs') || 0);
        results.triangles = Number(await data('styleKitTriangles') || 0);
        results.loadWallMs = results.kitLoadWallMs;
        results.kitStations = JSON.parse(await data('kitStations') || '[]');
        check(`all ${kits.styleKit(OFFICE_KIT).desks.length} desks stand on kit anchors`, results.kitStations.length === kits.styleKit(OFFICE_KIT).desks.length, results.kitStations); // office-next: count from the kit (lantern/oak have 4)
        // walk mode + doorway (kit arrival) shot
        await page.evaluate(() => document.querySelector('[data-testid="build-exit"]')?.click()).catch(() => {});
        await page.click('[data-testid="walk-mode"]').catch(() => page.evaluate(() => document.querySelector('[data-testid="walk-mode"]')?.click()));
        await pause(2000);
        await shot('1-doorway.png');

        // fps: idle 3 s, then while walking forward 3 s (distance from playerPose)
        const fpsMeasure = ms => page.evaluate(ms => new Promise(res => { let n = 0; const t = performance.now(); const f = t2 => { n++; if (t2 - t < ms) requestAnimationFrame(f); else res(Math.round(n / ((t2 - t) / 1000))); }; requestAnimationFrame(f); }), ms);
        results.fpsIdle = await fpsMeasure(3000);
        const pose = async () => (await data('playerPose') || '0,0,0').split(',').map(Number);
        const p0 = await pose();
        const fp = fpsMeasure(3000);
        await page.$eval(CANVAS, c => c.focus()); await page.keyboard.down('KeyW'); await pause(3000); await page.keyboard.up('KeyW');
        results.fpsWalk = await fp; await pause(600);
        const p1 = await pose();
        results.walkedM = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
        check(`walking moves the player (${results.walkedM.toFixed(1)} m in 3 s)`, results.walkedM > 1.0, { p0, p1 });
        check(`fps idle >= 30 (${results.fpsIdle})`, results.fpsIdle >= 30, results.fpsIdle);
        check(`fps while walking >= 30 (${results.fpsWalk})`, results.fpsWalk >= 30, results.fpsWalk);

        // ---- screencast for the ~30 s video: doorway -> glide to desk 1 -> type -> back out -> web wall -> overview
        const cdp = await page.createCDPSession();
        let frameNo = 0, recording = true; const frameTimes = [];
        const recT0 = Date.now();
        cdp.on('Page.screencastFrame', async f => {
            if (recording) { const n = String(frameNo++).padStart(6, '0'); fs.writeFileSync(path.join(OUT, 'frames', `${n}.jpg`), Buffer.from(f.data, 'base64')); frameTimes.push(`${n} ${((Date.now() - recT0) / 1000).toFixed(3)}`); }
            try { await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }); } catch {}
        });
        await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 82, maxWidth: 1440, maxHeight: 900, everyNthFrame: 1 });
        const glide = async (to, ms) => {
            const from = await page.$eval(CANVAS, c => JSON.parse(c.dataset.playerPose ? `{"x":${c.dataset.playerPose.split(',')[0]},"z":${c.dataset.playerPose.split(',')[1]},"yaw":${c.dataset.playerPose.split(',')[2]}}` : '{"x":0,"z":0,"yaw":0}')).catch(() => ({ x: 0, z: 0, yaw: 0 }));
            const steps = Math.max(10, Math.round(ms / 66));
            for (let i = 1; i <= steps; i++) {
                const t = i / steps, dyaw = ((to.yaw - from.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
                await page.$eval(CANVAS, (c, p) => c.omoStandAt(p), { x: from.x + (to.x - from.x) * t, z: from.z + (to.z - from.z) * t, yaw: from.yaw + dyaw * t, pitch: to.pitch ?? -0.05 });
                await pause(66);
            }
        };
        const kit = kits.styleKit(OFFICE_KIT);
        await glide({ x: kit.arrival.x, z: kit.arrival.z, yaw: kit.arrival.yaw, pitch: kit.arrival.pitch }, 1500);
        await pause(2500); await shot('2-doorway.png');
        const d0 = kit.desks[0];
        await glide({ x: d0.x + Math.sin(d0.rotation) * 0.75, z: d0.z + Math.cos(d0.rotation) * 0.75, yaw: d0.rotation, pitch: -0.05 }, 4500); // desk 1 seat (0.75 m behind its anchor, facing its screen; office-next: from the kit, not dusk numbers)
        await pause(2000); await shot('3-at-desk.png');
        // click the physical monitor of desk 1 (station id 'terminal')
        const t = JSON.parse(await data('stationTargets') || '{}').terminal;
        check('desk 1 monitor is on screen from its seat', !!t && t.visible !== false, t);
        if (t) { const r = await page.$eval(CANVAS, c => { const b = c.getBoundingClientRect(); return [b.left, b.top]; }); await page.mouse.click(r[0] + t.x, r[1] + t.y); }
        await pause(2500);
        const idle = await page.$('[data-testid="focus-pane-idle-terminal"] [role="button"]'); if (idle) { await idle.click(); await pause(2500); }
        const noBtn = await page.$('[data-testid="focus-confirm-no"]'); if (noBtn) { await noBtn.click(); await pause(1500); }
        await shot('4-seated.png');
        const marker = `office-proof-${Date.now() % 100000}`;
        await page.keyboard.type(`echo ${marker}`); await page.keyboard.press('Enter');
        const typed = await page.waitForFunction((c, id, m) => (JSON.parse(document.querySelector(c)?.dataset.stationText || '{}')[id] || []).some(l => l.trim() === m), { timeout: 30000 }, CANVAS, 'terminal', marker).then(() => true).catch(() => false);
        results.marker = marker; results.typedOnMonitor = typed;
        check(`typed echo shows on desk 1's physical monitor (${marker})`, typed, (JSON.parse(await data('stationText') || '{}').terminal || []).filter(l => l.trim()).slice(-4));
        await pause(2500); await shot('5-typed.png');
        const ex = await page.$('[data-testid="focus-exit"]'); if (ex) { await ex.click(); await pause(1500); }
        await shot('6-back-out.png');
        await glide({ x: kit.webWall.transform.x - 5.4, z: kit.webWall.transform.z, yaw: -Math.PI / 2, pitch: -0.08 }, 5000); // face the east web wall (office-next: from the kit anchor)
        await pause(3000); await shot('7-webwall.png');
        await page.$eval('[data-testid="overview-mode"]', b => b.click()).catch(() => {}); await pause(3500); await shot('8-overview.png');
        recording = false;
        try { await cdp.send('Page.stopScreencast'); } catch {}
        results.frames = frameNo; results.videoSeconds = frameNo ? +(frameTimes[frameTimes.length - 1].split(' ')[1]) : 0;
        fs.writeFileSync(path.join(OUT, 'frames.txt'), frameTimes.join('\n') + '\n');
        check('no page errors', errors.length === 0, errors.slice(0, 3));
    } catch (e) { check('run', false, String(e && e.stack || e).slice(0, 800)); }
    finally {
        fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ checks, failed, results }, null, 1));
        await browser?.close().catch(() => {});
        try { process.kill(-server.pid, 'SIGTERM'); } catch {}
        spawnSync(tmux, ['-L', socket, 'kill-server'], { stdio: 'ignore' });
        console.log(`${checks.length - failed}/${checks.length} checks passed${failed ? ` (${failed} failed)` : ''}`);
        process.exit(failed ? 1 : 0);
    }
})();
