#!/usr/bin/env node
/*
 * open-loops spike — real-app check. Owned server on a free port, isolated data/tmux/Chrome, fixture CLIs only.
 * Demo data = a SNAPSHOT of this PC's Hermes kanban (sqlite backup into scratch; the live board is never written).
 * A world with four rooms named after the four areas. Checks:
 *   1. every room's door sign shows its ONE most important loop from the real board states
 *   2. Ctrl+K "Open loops": needs-you first, one-line why (card id, since when); picking one glides to that room's door
 *   3. live: a card in the snapshot is answered (done) and another blocks -> the sign and the list change within ~4 s
 *   4. a quiet room says so; no page errors; no write to the live board
 * Usage: node scripts/open-loops-real.cjs <outDir> [port]
 */
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const ROOT = path.resolve(__dirname, '..');
const puppeteer = require(path.join(ROOT, 'node_modules', 'puppeteer-core'));
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'evidence', 'open-loops'));
const LIVE = process.env.OMO_LOOPS_SOURCE || path.join(os.homedir(), '.hermes', 'kanban.db');
const CANVAS = 'canvas[data-testid="omo-world-canvas"]';
const pause = ms => new Promise(r => setTimeout(r, ms));
const checks = []; let failed = 0;
const check = (name, pass, detail) => { checks.push({ name, pass: !!pass, detail }); if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' — ' + JSON.stringify(detail).slice(0, 500) : ''}`); };
const note = (k, v) => console.log(`NOTE ${k}: ${JSON.stringify(v).slice(0, 900)}`);
const freePort = () => new Promise(res => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const AREAS = ['Omo IDE', 'PhonicsMaker', 'Unreal & Mac', 'Agents & ops'];

function demoWorld() {
    const { instantiateTemplate } = require(path.join(ROOT, 'extension/lib/common/world-templates.js'));
    const { readWorld } = require(path.join(ROOT, 'extension/lib/common/world-model.js'));
    const w = instantiateTemplate('open-campus', { name: 'Open loops demo' });
    const rename = { 'agents-room': 'Omo IDE', 'research-room': 'PhonicsMaker', lounge: 'Agents & ops' };
    for (const e of w.entities) if (e.kind === 'room' && rename[e.id]) e.label = rename[e.id];
    w.entities.push({ id: 'mac-room', kind: 'room', label: 'Unreal & Mac', transform: { x: 24, z: 12, rotation: 0 }, width: 14, depth: 10, doors: ['back'] });
    const r = readWorld(w); if (!r.ok) throw new Error(`demo world invalid: ${r.error}`);
    return r.world;
}

(async () => {
    const PORT = Number(process.argv[3]) || await freePort();
    fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
    const S = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'omo-loops-'));
    const board = path.join(S, 'kanban-snapshot.db');
    const liveStat = fs.statSync(LIVE);
    execFileSync('python3', ['-c', 'import sqlite3,sys; s=sqlite3.connect("file:"+sys.argv[1]+"?mode=ro",uri=True); d=sqlite3.connect(sys.argv[2]); s.backup(d); d.execute("PRAGMA journal_mode=DELETE"); d.close(); s.close()', LIVE, board]);
    const sql = (q) => execFileSync('python3', ['-c', 'import sqlite3,sys,json; d=sqlite3.connect(sys.argv[1]); r=d.execute(sys.argv[2]).fetchall(); d.commit(); print(json.dumps(r))', board, q], { encoding: 'utf8' });
    const project = path.join(S, 'loops'); fs.mkdirSync(project); fs.writeFileSync(path.join(project, 'README.md'), '# loops\n');
    const bin = path.join(S, 'bin'); fs.mkdirSync(bin);
    for (const k of ['hermes', 'claude', 'codex']) { fs.writeFileSync(path.join(bin, k), '#!/usr/bin/python3\nimport sys\nprint("FIXTURE", flush=True)\nfor l in sys.stdin: pass\n'); fs.chmodSync(path.join(bin, k), 0o755); }
    const socket = `omo-loops-${PORT}`, tmux = process.env.OMO_SPATIAL_TMUX || path.join(os.homedir(), '.local/share/omo/bin/tmux');
    const env = { ...process.env, THEIA_CONFIG_DIR: path.join(S, 'theia'), OMO_SPATIAL_DATA: path.join(S, 'data'), OMO_SPATIAL_TMUX_SOCKET: socket, OMO_SPATIAL_TMUX: tmux,
        PATH: `${path.dirname(tmux)}:${process.env.PATH}`, OMO_LOOPS_KANBAN: board,
        OMO_SPATIAL_HERMES_BIN: path.join(bin, 'hermes'), OMO_SPATIAL_CLAUDE_BIN: path.join(bin, 'claude'), OMO_SPATIAL_CODEX_BIN: path.join(bin, 'codex') };
    const log = fs.openSync(path.join(OUT, 'server.log'), 'a');
    const server = spawn(process.execPath, [path.join(ROOT, 'scripts', 'start.cjs'), '--workspace', project, '--port', String(PORT)], { env, detached: true, stdio: ['ignore', log, log] });
    let browser; const errors = [];
    try {
        let up = false; for (let i = 0; i < 400 && !up; i++) { try { up = (await fetch(`http://127.0.0.1:${PORT}/`)).ok; } catch {} if (!up) await pause(300); }
        check('server up', up);
        const api = await (await fetch(`http://127.0.0.1:${PORT}/omo-loops.json`)).json();
        check('GET /omo-loops.json serves the board snapshot (titles + states only, no bodies)', Array.isArray(api.cards) && api.cards.length > 0 && !('body' in api.cards[0]), { cards: api.cards.length });
        browser = await puppeteer.launch({ executablePath: '/opt/google/chrome/chrome', headless: true, protocolTimeout: 300000, userDataDir: path.join(S, 'chrome'),
            args: ['--no-sandbox', '--use-angle=gl-egl', '--enable-gpu', '--ignore-gpu-blocklist', '--window-size=1440,900'], defaultViewport: { width: 1440, height: 900 } });
        const page = await browser.newPage(); page.setDefaultTimeout(60000);
        page.on('pageerror', e => errors.push(String(e.message || e).slice(0, 400)));
        await page.evaluateOnNewDocument(() => {
            try { localStorage.setItem('omo.coach.v1', 'seen'); localStorage.setItem('omo.home', 'off'); localStorage.setItem('omo.escLeaves', '1'); localStorage.setItem('omo.focus.clickAttach', 'false'); } catch {}
            new MutationObserver(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Yes, I trust the authors')?.click()).observe(document, { childList: true, subtree: true });
        });
        const shot = name => page.screenshot({ path: path.join(OUT, `${name}.png`) }).catch(() => undefined);
        const ready = async () => { await page.waitForSelector('[data-testid="omo-scene"][data-ready="true"]', { timeout: 180000 }); await page.waitForFunction(() => !document.querySelector('.theia-preload'), { timeout: 60000 }); await pause(1000); };
        await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' }); await ready();
        await page.waitForSelector('[data-testid="create-room"]', { timeout: 120000 });
        await page.$eval('[data-testid="create-room"]', b => b.click());
        await page.waitForFunction(c => !!document.querySelector(c)?.dataset.worldName, { timeout: 90000 }, CANVAS);
        const key = await page.evaluate(() => Object.keys(localStorage).find(k => k.startsWith('omo.world.v2:')));
        const world = demoWorld();
        await page.evaluate((k, w) => localStorage.setItem(k, w), key, JSON.stringify(world));
        await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
        await page.waitForFunction((c, n) => document.querySelector(c)?.dataset.worldName === n, { timeout: 90000 }, CANVAS, world.name);
        const loopsShown = () => page.$eval(CANVAS, c => JSON.parse(c.dataset.roomLoops || '{}'));
        const t0 = Date.now();
        await page.waitForFunction(c => Object.keys(JSON.parse(document.querySelector(c)?.dataset.roomLoops || '{}')).length >= 4, { timeout: 20000 }, CANVAS).catch(() => undefined);
        let shown = await loopsShown(); note('signs (ms to first paint)', { ms: Date.now() - t0, shown });
        // expected from the same pure logic over the same snapshot
        const L = require(path.join(ROOT, 'extension/lib/common/open-loops.js')), { readKanbanLoops } = require(path.join(ROOT, 'extension/lib/node/open-loops-route.js'));
        const expect = () => { const now = Date.now(); return L.areaViews(AREAS, L.toLoops(readKanbanLoops(board, now / 1000), L.DEMO_AREAS, now), now); };
        const ids = { 'Omo IDE': 'agents-room', PhonicsMaker: 'research-room', 'Agents & ops': 'lounge', 'Unreal & Mac': 'mac-room' };
        let exp = expect();
        check('1 all four room signs show a loop state', AREAS.every(a => shown[ids[a]]), Object.keys(shown));
        check('1 each sign = that area\'s ONE most important loop on the real board', exp.every(v => shown[ids[v.area]]?.sign === v.sign), exp.map(v => [v.area, v.sign]));
        check('1 a room with nothing open says Quiet', shown.lounge?.state === 'quiet' && /Quiet/.test(shown.lounge.sign), shown.lounge);
        // overview shot of all signs
        await page.click('[aria-label="Overview"]').catch(() => page.evaluate(() => document.querySelector('[data-testid="overview-mode"]')?.click()));
        await pause(2500); await shot('1-overview-signs');
        await page.click('[aria-label="First person"]').catch(() => page.evaluate(() => document.querySelector('[data-testid="walk-mode"]')?.click())); await pause(1200);
        // 2. Ctrl+K
        const palette = async () => {
            await page.$eval(CANVAS, c => c.focus()); await page.evaluate(() => window.dispatchEvent(new CustomEvent('omo:palette-toggle')));
            await page.waitForSelector('[data-testid="palette-item"]', { timeout: 15000 }); await pause(600);
            return page.$$eval('[data-testid="palette-item"]', els => els.map(e => ({ cmd: e.dataset.command, text: e.textContent.replace(/\s+/g, ' ').trim() })));
        };
        let items = (await palette()).filter(i => i.cmd?.startsWith('loop-'));
        await page.keyboard.type('loops', { delay: 20 }); await pause(600); await shot('2-ctrlk-open-loops');
        note('Ctrl+K open loops', items.map(i => i.text));
        const order = L.paletteOrder(exp).filter(v => v.top).map(v => `loop-${v.area}`);
        check('2 Ctrl+K lists the areas needs-you first, oldest wait first', JSON.stringify(items.map(i => i.cmd)) === JSON.stringify(order), { got: items.map(i => i.cmd), want: order });
        check('2 each row has a one-line why: card id + since when', items.every(i => /· [A-Z][a-z ·]+ (since|for|\d).*t_[0-9a-f]{8} · /.test(i.text)), items.map(i => i.text));
        const target = items.find(i => i.cmd === 'loop-Unreal & Mac') ?? items[0];
        const before = await page.$eval(CANVAS, c => c.dataset.playerPose || '');
        await page.$eval(`[data-testid="palette-item"][data-command="${target.cmd}"]`, e => e.click()); await pause(1800);
        await pause(400); const signs = await page.$eval(CANVAS, c => c.omoSubjectView('signs'));
        const mine = signs.find(s => s.id === ids[target.cmd.slice(5)]);
        check('2 picking a row glides to that room\'s door, its sign in view', !!mine && mine.onScreen && !mine.occluded, { mine, before });
        await shot('3-at-door-sign');
        // 3. live: the oldest Omo IDE needs-you card gets answered (done now); then a running card blocks on a person.
        const ide0 = exp.find(v => v.area === 'Omo IDE');
        const nowS = Math.floor(Date.now() / 1000);
        let goTo = items.find(i => i.cmd === 'loop-Omo IDE'); if (goTo) { await palette(); await page.$eval('[data-testid="palette-item"][data-command="loop-Omo IDE"]', e => e.click()); await pause(1800); }
        await shot('4a-omo-ide-before');
        if (ide0?.top) {
            const tA = Date.now();
            sql(`UPDATE tasks SET status='done', completed_at=${nowS} WHERE id='${ide0.top.id}'`);
            const changed = await page.waitForFunction((c, old) => JSON.parse(document.querySelector(c).dataset.roomLoops || '{}')['agents-room']?.sign !== old, { timeout: 15000 }, CANVAS, ide0.sign).then(() => true, () => false);
            const ms = Date.now() - tA; shown = await loopsShown(); exp = expect();
            check(`3 card ${ide0.top.id} answered -> the Omo IDE sign changes by itself (${ms} ms)`, changed && shown['agents-room'].sign === exp.find(v => v.area === 'Omo IDE').sign, { before: ide0.sign, after: shown['agents-room'] });
            await pause(600); await shot('4b-omo-ide-after-answer');
        }
        const running = JSON.parse(sql(`SELECT id FROM tasks WHERE status='running' ORDER BY created_at DESC`)).map(r => r[0]);
        const ideRunning = running.find(id => expect().length && L.toLoops(readKanbanLoops(board, Date.now() / 1000).filter(c => c.id === id), L.DEMO_AREAS, Date.now())[0]?.area === 'Omo IDE');
        if (ideRunning) {
            // make it the only needs-you here so it must surface: clear the other Omo IDE needs-you cards first
            const others = L.toLoops(readKanbanLoops(board, Date.now() / 1000), L.DEMO_AREAS, Date.now()).filter(l => l.area === 'Omo IDE' && l.state === 'needs-you').map(l => l.id);
            for (const id of others) sql(`UPDATE tasks SET status='done', completed_at=${nowS - 100000} WHERE id='${id}'`);
            await pause(3500);
            const tB = Date.now(), n2 = Math.floor(tB / 1000);
            sql(`UPDATE tasks SET status='blocked', block_kind='needs_input' WHERE id='${ideRunning}'`); sql(`INSERT INTO task_events (task_id, run_id, kind, payload, created_at) VALUES ('${ideRunning}', NULL, 'blocked', '{}', ${n2})`);
            const flipped = await page.waitForFunction(c => JSON.parse(document.querySelector(c).dataset.roomLoops || '{}')['agents-room']?.state === 'needs-you', { timeout: 15000 }, CANVAS).then(() => true, () => false);
            const ms = Date.now() - tB; shown = await loopsShown();
            check(`3 card ${ideRunning} blocks on a person -> the sign says Needs you (${ms} ms)`, flipped && /^Needs you/.test(shown['agents-room'].sign), shown['agents-room']);
            await pause(600); await shot('4c-omo-ide-blocked');
            items = (await palette()).filter(i => i.cmd?.startsWith('loop-'));
            const row = items.find(i => i.cmd === 'loop-Omo IDE');
            check('3 Ctrl+K row for Omo IDE now names that card, "since just now"', !!row && row.text.includes(ideRunning) && /Needs you since just now/.test(row.text), row);
            await page.keyboard.press('Escape');
        } else check('3 a running Omo IDE card exists in the snapshot to block', false, running);
        // 4. hygiene
        check('4 no page errors', errors.length === 0, errors.slice(0, 3));
        const after = fs.statSync(LIVE);
        note('live board mtime (others may write it; this run never opens it for writing)', { before: liveStat.mtimeMs, after: after.mtimeMs });
    } catch (e) { check('run completed', false, String(e && e.stack || e).slice(0, 800)); }
    finally {
        fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ port: PORT, checks, failed }, null, 1));
        await browser?.close().catch(() => {});
        try { process.kill(-server.pid, 'SIGTERM'); } catch {}
        await pause(1500); try { process.kill(-server.pid, 'SIGKILL'); } catch {}
        spawnSync(tmux, ['-L', socket, 'kill-server'], { stdio: 'ignore' });
        fs.rmSync(S, { recursive: true, force: true });
        console.log(`${checks.length - failed}/${checks.length} checks passed${failed ? ` (${failed} failed)` : ''}`);
        process.exit(failed ? 1 : 0);
    }
})();
