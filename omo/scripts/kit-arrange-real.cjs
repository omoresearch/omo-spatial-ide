#!/usr/bin/env node
/*
 * arrange-kit-furniture — real-app check of auto-arrange in the baked penthouse kit worlds. Real local app on an owned
 * port, real Chrome on the GPU (gl-egl), fixture CLIs only, the installed kits/ (kits v3).
 * For each penthouse world (template nyc-skyscraper, onboarding skyline):
 *   load it -> walk-view and overview shots -> palette "Auto-arrange room" -> the KIT FURNITURE really moves in the scene
 *   (canvas data-kit-groups-moved, the moved group entities saved), free movement goes up, no desk unreachable,
 *   nothing outside the walls -> shots from the same cameras -> ONE Ctrl+Z puts the exact old world back
 *   (data-kit-groups-moved 0). Pinned dining set (in the second world) stays at home.
 * Usage: node scripts/kit-arrange-real.cjs [outDir] [port]   (default omo/evidence/kitfurn/real, 3771)
 */
'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { spawn, spawnSync } = require('node:child_process');
const Module = require('node:module');
const typescript = require('typescript');
const ROOT = path.resolve(__dirname, '..');
const puppeteer = require(path.join(ROOT, 'node_modules', 'puppeteer-core'));
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'evidence', 'kitfurn', 'real'));
const PORT = Number(process.argv[3] || 3771);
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
const planner = require(path.join(ROOT, 'extension/src/browser/onboarding-planner.ts'));
const kits = require(path.join(ROOT, 'extension/src/common/world-style-kits.ts'));
Module._extensions['.ts'] = originalTs; Module._resolveFilename = originalResolve;

const WORLDS = [
    { id: 'nyc', world: () => templates.instantiateTemplate('nyc-skyscraper', { name: 'NYC skyscraper' }), pins: [] },
    { id: 'skyline', world: () => ({ ...planner.planWorld(planner.ONBOARDING_TEMPLATES.find(t => t.id === 'skyline').prompt).world, name: 'Skyline penthouse' }), pins: [] }
];
// The same doorway cameras as the Blender renders (blender/render_views.py): world x/z, yaw (rad, 0 = facing -z), pitch.
const VIEWS = { spawn: undefined, lounge: { x: -1.0, z: 4.3, yaw: -0.95, pitch: -0.12 }, dining: { x: 2.5, z: 4.3, yaw: 0.75, pitch: -0.12 } };

(async () => {
    fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
    const S = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'omo-kitarr-'));
    const project = path.join(S, 'kitarr'); fs.mkdirSync(project); fs.writeFileSync(path.join(project, 'README.md'), '# kit arrange\n');
    const bin = path.join(S, 'bin'); fs.mkdirSync(bin);
    for (const k of ['hermes', 'claude', 'codex']) { fs.writeFileSync(path.join(bin, k), '#!/usr/bin/python3\nimport sys\nprint("FIXTURE", flush=True)\nfor l in sys.stdin: pass\n'); fs.chmodSync(path.join(bin, k), 0o755); }
    const socket = `omo-kitarr-${PORT}`, tmux = process.env.OMO_SPATIAL_TMUX || path.join(os.homedir(), '.local/share/omo/bin/tmux');
    const env = { ...process.env, THEIA_CONFIG_DIR: path.join(S, 'theia'), OMO_SPATIAL_DATA: path.join(S, 'data'), OMO_SPATIAL_TMUX_SOCKET: socket,
        OMO_SPATIAL_TMUX: tmux, PATH: `${path.dirname(tmux)}:${process.env.PATH}`,
        OMO_SPATIAL_HERMES_BIN: path.join(bin, 'hermes'), OMO_SPATIAL_CLAUDE_BIN: path.join(bin, 'claude'), OMO_SPATIAL_CODEX_BIN: path.join(bin, 'codex') };
    const log = fs.openSync(path.join(OUT, 'server.log'), 'a');
    const server = spawn(process.execPath, [path.join(ROOT, 'scripts', 'start.cjs'), '--workspace', project, '--port', String(PORT)], { env, detached: true, stdio: ['ignore', log, log] });
    let browser; const errors = []; const report = {};
    try {
        for (let i = 0; i < 400; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) break; } catch {} await pause(300); }
        check('the kit v3 files are served', (await fetch(`http://127.0.0.1:${PORT}/omo-kits/skyline-penthouse/decal_dining.png`)).ok);
        browser = await puppeteer.launch({ executablePath: '/opt/google/chrome/chrome', headless: true, protocolTimeout: 300000, userDataDir: path.join(S, 'chrome'),
            args: ['--no-sandbox', '--use-angle=gl-egl', '--enable-gpu', '--ignore-gpu-blocklist', '--window-size=1440,900'], defaultViewport: { width: 1440, height: 900 } });
        const page = await browser.newPage(); page.setDefaultTimeout(60000);
        page.on('pageerror', e => errors.push(String(e.message || e)));
        await page.evaluateOnNewDocument(() => {
            try { localStorage.setItem('omo.coach.v1', 'seen'); localStorage.setItem('omo.home', 'off') /* ide-home: legacy flows start in the old onboarding */; localStorage.setItem('omo.escLeaves', '1') /* r3: legacy flows leave a desk with Esc */; localStorage.setItem('omo.focus.clickAttach', 'false'); localStorage.setItem('omo.firstMinute', 'off'); } catch {}
            new MutationObserver(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Yes, I trust the authors')?.click()).observe(document, { childList: true, subtree: true });
        });
        const data = k => page.$eval(CANVAS, (c, k) => c.dataset[k], k);
        const ready = async () => {
            await page.waitForSelector('[data-testid="omo-scene"][data-ready="true"]', { timeout: 180000 });
            await page.waitForFunction(() => !document.querySelector('.theia-preload'), { timeout: 60000 }); await pause(1000);
        };
        const walk = async () => { await page.evaluate(() => document.querySelector('[data-testid="build-exit"]')?.click()); await page.click('[aria-label="First person"]').catch(() => page.evaluate(() => document.querySelector('[data-testid="walk-mode"]')?.click())); await pause(1200); };
        const overview = async () => { await page.click('[aria-label="Overview"]').catch(() => page.evaluate(() => document.querySelector('[data-testid="overview-mode"]')?.click())); await pause(2500); };
        const shots = async (tag) => {
            await walk();
            for (const [name, pose] of Object.entries(VIEWS)) {
                if (pose) await page.$eval(CANVAS, (c, p) => c.omoStandAt(p), pose);
                else await page.evaluate(() => document.querySelector('[aria-label="Reset room camera"]')?.click());
                await pause(1800); await page.screenshot({ path: path.join(OUT, `${tag}-${name}.png`) });
            }
            await overview(); await page.screenshot({ path: path.join(OUT, `${tag}-overview.png`) });
        };
        await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
        await ready();
        await page.waitForSelector('[data-testid="create-room"]', { timeout: 120000 });
        await page.$eval('[data-testid="create-room"]', b => b.click());
        await page.waitForFunction(c => !!document.querySelector(c)?.dataset.worldName, { timeout: 90000 }, CANVAS);
        const key = await page.evaluate(() => Object.keys(localStorage).find(k => k.startsWith('omo.world.v2:')));
        check('the world store key exists', !!key, key);
        for (const W of WORLDS) {
            const world = W.world();
            await page.evaluate((k, w, pinKey, pins) => { localStorage.setItem(k, w); localStorage.setItem(pinKey, JSON.stringify(pins)); }, key, JSON.stringify(world), `omo.pins.v1:${key}`, W.pins);
            await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
            await page.waitForFunction((c, n) => document.querySelector(c)?.dataset.worldName === n, { timeout: 90000 }, CANVAS, world.name);
            await page.waitForFunction(c => document.querySelector(c)?.dataset.styleKit === 'skyline-penthouse', { timeout: 120000 }, CANVAS);
            check(`${W.id}: the baked kit draws the world`, await data('styleKit') === 'skyline-penthouse');
            check(`${W.id}: every kit group at home before`, await data('kitGroupsMoved') === '0', await data('kitGroupsMoved'));
            { const s0 = JSON.parse(await data('kitGroupScene') || '{}'); check(`${W.id}: the scene reports every group's holder`, Object.keys(s0).length === kits.STYLE_KITS[0].groups.length, Object.keys(s0)); }
            await shots(`${W.id}-1-before`);
            const before = metrics.measureSpace(world);
            await page.evaluate(() => window.dispatchEvent(new CustomEvent('omo:palette-toggle')));
            await page.waitForSelector('[data-testid="palette-item"][data-command="auto-arrange"]', { timeout: 8000 });
            const t0 = Date.now();
            await page.$eval('[data-testid="palette-item"][data-command="auto-arrange"]', b => b.click());
            await page.waitForFunction(c => Number(document.querySelector(c)?.dataset.kitGroupsMoved) > 0, { timeout: 30000 }, CANVAS).catch(() => {});
            const ms = Date.now() - t0;
            await pause(1500);
            const moved = Number(await data('kitGroupsMoved'));
            const saved = JSON.parse(await page.evaluate(k => localStorage.getItem(k), key));
            const after = metrics.measureSpace(saved);
            const groups = saved.entities.filter(e => kits.kitGroupOf(e));
            check(`${W.id}: the kit furniture really moved in the scene (${moved} groups, ${ms} ms)`, moved > 0 && moved === groups.length, { moved, saved: groups.length });
            const scene = JSON.parse(await data('kitGroupScene') || '{}');
            const off = groups.filter(e => !scene[e.kitGroup] || Math.abs(scene[e.kitGroup].x - e.transform.x) > 0.02 || Math.abs(scene[e.kitGroup].z - e.transform.z) > 0.02);
            check(`${W.id}: every moved group stands at its saved spot in the scene (world matrix)`, groups.length > 0 && off.length === 0, off.map(e => ({ id: e.kitGroup, want: e.transform, got: scene[e.kitGroup] })));
            check(`${W.id}: the dining set or the lounge moved`, groups.some(e => e.kitGroup === 'dining' || e.kitGroup === 'lounge'), groups.map(e => e.kitGroup));
            check(`${W.id}: one applied change (revision +1)`, saved.revision === world.revision + 1, saved.revision);
            check(`${W.id}: free movement ${Math.round(before.freedom * 100)}% -> ${Math.round(after.freedom * 100)}% (>= 60% and +5 points)`, after.freedom >= 0.6 && after.freedom >= before.freedom + 0.05, after.freedom);
            check(`${W.id}: stuck points not worse (${before.stuckTotal} -> ${after.stuckTotal})`, after.stuckTotal <= before.stuckTotal);
            check(`${W.id}: every desk and screen reachable`, after.unreached === 0, after.routes.filter(r => !r.reached).map(r => r.target));
            const half = { x: saved.shell.width / 2, z: saved.shell.depth / 2 };
            const outside = groups.filter(e => { const g = kits.kitGroupOf(e), turned = Math.abs(Math.sin(e.transform.rotation)) > 0.5, vx = turned ? g.visual.z : g.visual.x, vz = turned ? g.visual.x : g.visual.z; return Math.abs(e.transform.x) + vx > half.x + 1e-6 || Math.abs(e.transform.z) + vz > half.z + 1e-6; });
            check(`${W.id}: nothing drawn outside the walls`, outside.length === 0, outside.map(e => e.id));
            const notice = await page.$eval('[data-testid="build-notice"]', n => n.textContent).catch(() => '');
            check(`${W.id}: the notice says what happened and how to undo`, /Auto-arranged/.test(notice) && /Ctrl\+Z/.test(notice), notice);
            await shots(`${W.id}-2-after`);
            // ONE Ctrl+Z in build mode puts the exact old world back, kit furniture at home.
            await page.evaluate(() => window.dispatchEvent(new CustomEvent('omo:palette-toggle'))).catch(() => {});
            await page.keyboard.press('Escape'); await pause(300);
            await page.$eval(CANVAS, c => c.focus()); await page.keyboard.press('b'); await pause(800);
            await page.$eval(CANVAS, c => c.focus());
            await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control');
            await pause(2000);
            const undone = JSON.parse(await page.evaluate(k => localStorage.getItem(k), key));
            check(`${W.id}: one Ctrl+Z restores every thing (kit furniture back home)`, JSON.stringify(undone.entities) === JSON.stringify(world.entities), undone.entities.length);
            check(`${W.id}: the scene shows the kit furniture at home again`, await data('kitGroupsMoved') === '0', await data('kitGroupsMoved'));
            { const back = JSON.parse(await data('kitGroupScene') || '{}'), home = kits.STYLE_KITS[0].groups.filter(g => !back[g.id] || Math.abs(back[g.id].x - g.home.x) > 0.02 || Math.abs(back[g.id].z - g.home.z) > 0.02);
              check(`${W.id}: every group's scene position is home again`, Object.keys(back).length === kits.STYLE_KITS[0].groups.length && home.length === 0, home.map(g => g.id)); }
            await page.evaluate(() => document.querySelector('[data-testid="build-exit"]')?.click());
            report[W.id] = { before: { freedom: before.freedom, stuck: before.stuckTotal, unreached: before.unreached }, after: { freedom: after.freedom, stuck: after.stuckTotal, unreached: after.unreached }, ops: saved.revision - world.revision, moved, ms, groups: groups.map(e => ({ id: e.kitGroup, ...e.transform })) };
        }
        fs.writeFileSync(path.join(OUT, 'metrics.json'), JSON.stringify(report, null, 1));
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
