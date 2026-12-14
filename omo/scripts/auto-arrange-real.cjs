#!/usr/bin/env node
/*
 * space:arrange B — real-app check of Auto-arrange. Real local app on an owned port, real Chrome (GPU), fixture CLIs only.
 * A cluttered world (the space-station template plus extra plants dropped in the walkways) is loaded, then:
 * palette 'Auto-arrange room' -> the desks really move in the scene, walkways open (measured on the saved world with the
 * real walking rules), the pinned plant stays -> ONE Ctrl+Z puts the exact old world back. Overview shots before/after.
 * Usage: node scripts/auto-arrange-real.cjs [outDir] [port]   (default omo/evidence/space/real, 3761)
 */
'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { spawn, spawnSync } = require('node:child_process');
const Module = require('node:module');
const typescript = require('typescript');
const ROOT = path.resolve(__dirname, '..');
const puppeteer = require(path.join(ROOT, 'node_modules', 'puppeteer-core'));
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'evidence', 'space', 'real'));
const PORT = Number(process.argv[3] || 3761);
const CANVAS = 'canvas[data-testid="omo-world-canvas"]';
const pause = ms => new Promise(r => setTimeout(r, ms));
const checks = []; let failed = 0;
const check = (name, pass, detail) => { checks.push({ name, pass: !!pass, detail }); if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' — ' + JSON.stringify(detail).slice(0, 300) : ''}`); };

const originalTs = Module._extensions['.ts'], originalResolve = Module._resolveFilename;
Module._extensions['.ts'] = (module, filename) => module._compile(typescript.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2020, jsx: typescript.JsxEmit.React }, fileName: filename }).outputText, filename);
Module._resolveFilename = function (request, parent, ...rest) { try { return originalResolve.call(this, request, parent, ...rest); } catch (error) { if (request.startsWith('.')) return originalResolve.call(this, request + '.ts', parent, ...rest); throw error; } };
const metrics = require(path.join(ROOT, 'extension/src/browser/space-metrics.ts'));
const templates = require(path.join(ROOT, 'extension/src/common/world-templates.ts'));
Module._extensions['.ts'] = originalTs; Module._resolveFilename = originalResolve;

function clutteredWorld() {
    const w = templates.instantiateTemplate('space-station', { name: 'Cluttered station' });
    // Plants dropped in the aisles in front of the desks (what a few quick build-mode clicks leave behind).
    const desks = w.entities.filter(e => e.kind === 'station');
    desks.forEach((d, i) => w.entities.push({ id: `aisle-plant-${i + 1}`, kind: 'decor', decor: 'plant', transform: { x: d.transform.x + 0.4, z: d.transform.z + 2.0, rotation: 0 } }));
    w.entities.push({ id: 'pinned-lamp', kind: 'decor', decor: 'lamp', label: 'Pinned lamp', transform: { x: -3.2, z: 2.6, rotation: 0 } });
    return w;
}

(async () => {
    fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
    const S = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'omo-arr-'));
    const project = path.join(S, 'arr'); fs.mkdirSync(project); fs.writeFileSync(path.join(project, 'README.md'), '# arr\n');
    const bin = path.join(S, 'bin'); fs.mkdirSync(bin);
    for (const k of ['hermes', 'claude', 'codex']) { fs.writeFileSync(path.join(bin, k), '#!/usr/bin/python3\nimport sys\nprint("FIXTURE", flush=True)\nfor l in sys.stdin: pass\n'); fs.chmodSync(path.join(bin, k), 0o755); }
    const socket = `omo-arr-${PORT}`, tmux = process.env.OMO_SPATIAL_TMUX || path.join(os.homedir(), '.local/share/omo/bin/tmux');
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
        const data = k => page.$eval(CANVAS, (c, k) => c.dataset[k], k);
        const ready = async () => {
            await page.waitForSelector('[data-testid="omo-scene"][data-ready="true"]', { timeout: 180000 });
            await page.waitForFunction(() => !document.querySelector('.theia-preload'), { timeout: 60000 }); await pause(1000);
        };
        await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
        await ready();
        await page.waitForSelector('[data-testid="create-room"]', { timeout: 120000 });
        await page.$eval('[data-testid="create-room"]', b => b.click());
        await page.waitForFunction(c => !!document.querySelector(c)?.dataset.worldName, { timeout: 90000 }, CANVAS);
        // Load the cluttered world through the world store's own storage key, then reload.
        const key = await page.evaluate(() => Object.keys(localStorage).find(k => k.startsWith('omo.world.v2:')));
        check('the world store key exists', !!key, key);
        const world = clutteredWorld();
        await page.evaluate((k, w, pinKey) => { localStorage.setItem(k, w); localStorage.setItem(pinKey, JSON.stringify(['pinned-lamp'])); }, key, JSON.stringify(world), `omo.pins.v1:${key}`);
        await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
        await page.waitForFunction((c, n) => document.querySelector(c)?.dataset.worldName === n, { timeout: 90000 }, CANVAS, world.name);
        await page.click('[aria-label="Overview"]').catch(() => page.evaluate(() => document.querySelector('[data-testid="overview-mode"]')?.click()));
        await pause(2500); await shot('1-before-overview');
        const desksBefore = JSON.parse(await data('deskPositions'));
        const before = metrics.measureSpace(world);
        // Palette -> Auto-arrange room.
        await page.evaluate(() => window.dispatchEvent(new CustomEvent('omo:palette-toggle')));
        await page.waitForSelector('[data-testid="palette-item"][data-command="auto-arrange"]', { timeout: 8000 });
        await page.$eval('[data-testid="palette-item"][data-command="auto-arrange"]', b => b.click());
        await page.waitForFunction((c, d) => document.querySelector(c)?.dataset.deskPositions !== d, { timeout: 20000 }, CANVAS, JSON.stringify(desksBefore)).catch(() => {});
        await pause(2000);
        const desksAfter = JSON.parse(await data('deskPositions'));
        const saved = JSON.parse(await page.evaluate(k => localStorage.getItem(k), key));
        const after = metrics.measureSpace(saved);
        check('the desks really moved in the scene', JSON.stringify(desksAfter) !== JSON.stringify(desksBefore), { before: desksBefore, after: desksAfter });
        check('the arranged world was saved (one applied change, revision +1)', saved.revision === world.revision + 1, saved.revision);
        check(`free movement went up (${before.freedom} -> ${after.freedom})`, after.freedom > before.freedom);
        check(`stuck points went down (${before.stuckTotal} -> ${after.stuckTotal})`, after.stuckTotal < before.stuckTotal);
        check(`narrowest walkway >= 1.2 m (${before.narrowest} -> ${after.narrowest})`, after.narrowest >= 1.2);
        check('every desk and screen reachable', after.unreached === 0, after.routes.filter(r => !r.reached).map(r => r.target));
        const lamp = e => e.entities.find(x => x.id === 'pinned-lamp').transform;
        check('the pinned lamp did not move', JSON.stringify(lamp(saved)) === JSON.stringify(lamp(world)), lamp(saved));
        const notice = await page.$eval('[data-testid="build-notice"]', n => n.textContent).catch(() => '');
        check('the notice says what happened and how to undo', /Auto-arranged/.test(notice) && /Ctrl\+Z/.test(notice), notice);
        await shot('2-after-overview');
        // ONE Ctrl+Z (build mode is open) puts the exact old world back.
        await page.$eval(CANVAS, c => c.focus());
        await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control');
        await pause(1500);
        const undone = JSON.parse(await page.evaluate(k => localStorage.getItem(k), key));
        check('one Ctrl+Z restores every thing to its old place', JSON.stringify(undone.entities) === JSON.stringify(world.entities) && JSON.stringify(undone.shell) === JSON.stringify(world.shell));
        check('the scene shows the old desk positions again', await data('deskPositions') === JSON.stringify(desksBefore));
        await shot('3-after-undo');
        // Shift+A in build mode does it again (the key works).
        await page.$eval(CANVAS, c => c.focus()); await page.keyboard.down('Shift'); await page.keyboard.press('A'); await page.keyboard.up('Shift'); await pause(1500);
        check('Shift+A in build mode auto-arranges', JSON.parse(await data('deskPositions')) && await data('deskPositions') !== JSON.stringify(desksBefore));
        // Walk view after arranging: the first-person view the user sees.
        await page.evaluate(() => document.querySelector('[data-testid="build-exit"]')?.click()); await pause(500);
        await page.click('[aria-label="First person"]').catch(() => page.evaluate(() => document.querySelector('[data-testid="walk-mode"]')?.click()));
        await pause(2000); await shot('4-after-walk-view');
        fs.writeFileSync(path.join(OUT, 'metrics.json'), JSON.stringify({ before, after }, null, 1));
        check('no page errors', errors.length === 0, errors.slice(0, 3));
    } catch (e) { check('run', false, String(e && e.message || e)); }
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
