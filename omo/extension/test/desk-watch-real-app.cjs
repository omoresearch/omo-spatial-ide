#!/usr/bin/env node
/* presence v1 — read-only desk watching across TWO separate Omo apps in real Chrome, through the real UI.
 *
 * Real room server (loopback, --trace-frames), two apps (own port, config, data, tmux socket, project, fixture
 * agent CLIs — no model calls), two headless Chromes. By clicking the real UI:
 *  A hosts, invites B as a VIEWER. A opens desk one (real shell). A's room panel: "Share read-only" on desk one.
 *  B (viewer) sees "Harry · terminal · idle" but no share buttons; B clicks Watch -> the read-only window shows
 *  A's real terminal; A types a unique line -> B sees it (timed); A's panel says "Watched by Kaviru".
 *  B's window has no input element and B's keys never reach A's shell (proved with a marker file that must NOT
 *  appear). A types a fixture key -> B sees "[hidden by Omo]". A removes Kaviru -> B's window says so.
 *  A promotes B to member, re-shares; B watches again; A presses "Stop sharing all desks" -> B's window ends.
 * Results + screenshots -> $OMO_DW_OUT (default /home/harry/.hermes/cache/scratch/dw-real) — not into the tree.
 * Usage: node extension/test/desk-watch-real-app.cjs   (ports: OMO_DW_PORTS, default 3550,3551,3552)
 */
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const puppeteer = require('puppeteer');

const ROOT = path.resolve(__dirname, '../..');
const OUT = process.env.OMO_DW_OUT || path.join(process.env.TMPDIR || os.tmpdir(), 'omo-desk-watch-real');
const CANVAS = 'canvas[data-testid="omo-world-canvas"]';
const [SRV_PORT, PORT_A, PORT_B] = (process.env.OMO_DW_PORTS || '3550,3551,3552').split(',').map(Number);
const TMUX = process.env.OMO_SPATIAL_TMUX || '/home/harry/.local/share/omo/bin/tmux';
const CHROME = process.env.CHROME_PATH || '/opt/google/chrome/chrome';
const pause = ms => new Promise(r => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'omo-dw-'));
const UNIQUE = `omo-watch-${crypto.randomBytes(5).toString('hex')}`;
const FAKE_KEY = 'sk-proj' + 'UITESTFAKE' + crypto.randomBytes(8).toString('hex'); // fixture, not a real key
const results = { test: 'extension/test/desk-watch-real-app.cjs', startedAt: new Date().toISOString(), checks: {}, timings: {}, screenshots: [], pass: false };
const check = (name, ok, detail) => { results.checks[name] = { pass: !!ok, ...(detail !== undefined ? { detail } : {}) }; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 300) : ''}`); return !!ok; };
const children = [];

function fixtureApp(tag, port) {
    const dir = path.join(TMP, tag), project = path.join(dir, 'project'), bin = path.join(dir, 'bin'), hermes = path.join(dir, 'hermes');
    for (const d of [project, bin, path.join(hermes, 'profiles', 'default')]) fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(project, 'README.md'), `# ${tag} project (desk watch test)\n`);
    fs.writeFileSync(path.join(hermes, 'profiles', 'default', 'config.yaml'), '# fixture profile, never a real agent\n');
    spawnSync('/usr/bin/python3', ['-c', `import sqlite3;c=sqlite3.connect(${JSON.stringify(path.join(hermes, 'state.db'))});c.execute('CREATE TABLE IF NOT EXISTS session_turn_leases(conversation_id TEXT PRIMARY KEY, holder TEXT NOT NULL, acquired_at REAL NOT NULL, expires_at REAL NOT NULL)');c.commit()`]);
    const agentLog = path.join(dir, 'fixture-agents.jsonl'); fs.writeFileSync(agentLog, '');
    const recorder = `#!/usr/bin/python3\n# Fixture only: no model or network calls.\nimport os, sys, json\nwith open(${JSON.stringify(agentLog)}, 'a') as f: f.write(json.dumps({'kind': os.path.basename(sys.argv[0])}) + '\\n')\nprint('FIXTURE AGENT: NO MODEL CALLS', flush=True)\nfor line in sys.stdin: pass\n`;
    for (const k of ['hermes', 'claude', 'codex']) fs.writeFileSync(path.join(bin, k), recorder, { mode: 0o755 });
    const socket = `omo-dw-${tag}-${process.pid}`;
    const env = { ...process.env, THEIA_CONFIG_DIR: path.join(dir, 'theia'), OMO_SPATIAL_DATA: path.join(dir, 'data'), OMO_SPATIAL_TMUX_SOCKET: socket, OMO_SPATIAL_TMUX: TMUX,
        OMO_SPATIAL_HERMES_ROOT: hermes, OMO_SPATIAL_HERMES_BIN: path.join(bin, 'hermes'), OMO_SPATIAL_CLAUDE_BIN: path.join(bin, 'claude'), OMO_SPATIAL_CODEX_BIN: path.join(bin, 'codex') };
    const log = fs.openSync(path.join(dir, 'app.log'), 'a');
    const proc = spawn(process.execPath, [path.join(ROOT, 'scripts/start.cjs'), '--workspace', project, '--port', String(port)], { cwd: ROOT, env, detached: true, stdio: ['ignore', log, log] });
    fs.closeSync(log);
    children.push({ kill: () => { try { process.kill(-proc.pid, 'SIGTERM'); } catch {} }, hard: () => { try { process.kill(-proc.pid, 'SIGKILL'); } catch {} spawnSync(TMUX, ['-L', socket, 'kill-server'], { stdio: 'ignore', timeout: 5000 }); } });
    return { tag, port, dir, project, socket, agentLog, url: `http://127.0.0.1:${port}` };
}
async function ready(url, ms = 90000) {
    const end = Date.now() + ms;
    while (Date.now() < end) { try { if ((await fetch(url, { signal: AbortSignal.timeout(800) })).ok) return; } catch {} await pause(300); }
    throw new Error(`${url} not ready`);
}
async function openApp(app) {
    const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, userDataDir: path.join(TMP, `chrome-${app.tag}`),
        args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage', '--password-store=basic'], defaultViewport: { width: 1440, height: 900 } });
    children.push({ kill: () => browser.close().catch(() => {}), hard: () => { try { browser.process()?.kill('SIGKILL'); } catch {} } });
    const page = await browser.newPage();
    app.errors = [];
    page.on('pageerror', e => app.errors.push(String(e.message || e).slice(0, 300)));
    await page.evaluateOnNewDocument(() => {
        try { localStorage.setItem('omo.focus.clickAttach', 'false'); localStorage.setItem('omo.coach.v1', 'seen'); localStorage.setItem('omo.home', 'off'); localStorage.setItem('omo.escLeaves', '1'); localStorage.setItem('omo.immersive', '0'); localStorage.setItem('omo.starter', 'classic'); } catch {}
        const trust = () => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Yes, I trust the authors')?.click();
        new MutationObserver(trust).observe(document, { childList: true, subtree: true });
    });
    await page.goto(app.url, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.waitForSelector('[data-testid="omo-scene"][data-ready="true"]', { timeout: 90000 });
    for (let i = 0; i < 4; i++) {
        await page.evaluate(() => document.querySelector('[data-testid="create-room"]')?.click());
        try { await page.waitForSelector(`${CANVAS}[data-navigation="walk"]`, { timeout: 6000 }); break; } catch (e) { if (i === 3) throw e; }
    }
    await page.waitForFunction(() => !document.querySelector('.theia-preload'), { timeout: 30000 });
    app.page = page;
    return page;
}
const click = (p, sel) => p.$eval(sel, e => e.click());
async function typeInto(p, sel, value) {
    await p.$eval(sel, e => e.focus());
    await p.$eval(sel, e => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(e, ''); e.dispatchEvent(new Event('input', { bubbles: true })); });
    await p.type(sel, value);
}
async function panel(p, open = true) {
    const isOpen = !!await p.$('[data-testid="remote-room-panel"]');
    if (isOpen !== open) { await click(p, '[data-testid="remote-room-chip"]'); await pause(300); }
}
const shot = async (p, name) => { const f = path.join(OUT, name); await p.screenshot({ path: f }); results.screenshots.push(f); };
const until = async (fn, ms, what) => { const end = Date.now() + ms; let last; while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } await pause(40); } throw new Error(`timeout: ${what} (last ${JSON.stringify(last)})`); };
const watchText = p => p.$eval('[data-testid="desk-watch-screen"]', e => e.textContent).catch(() => '');
async function step(name, fn) { try { await fn(); } catch (e) { check(name, false, `error: ${e.message}`); } }
/** Open desk one on A with the real UI (the same path as the 2-app multiplayer test): click the station, wait live. */
async function openDeskOne(p) {
    await click(p, '[data-testid="terminal-action"]');
    await p.waitForSelector('[data-testid="in-world-terminal-output"][data-ready="true"]', { timeout: 60000 });
}
/** Type into A's desk through the runtime console (the dock strip owns keys after a desk click). */
async function deskType(p, text) {
    await p.focus(CANVAS);
    const pt = await p.$eval(CANVAS, e => { const r = e.getBoundingClientRect(), t = JSON.parse(e.dataset.stationTargets || '{}').terminal; return t && { x: r.left + t.x, y: r.top + t.y }; });
    if (pt) await p.mouse.click(pt.x, pt.y);
    await p.waitForFunction(() => document.querySelector('canvas[data-testid="omo-world-canvas"]')?.dataset.typing === 'true', { timeout: 10000 });
    await p.keyboard.type(text); await p.keyboard.press('Enter');
    await p.keyboard.press('Escape');
}

(async () => {
    fs.mkdirSync(OUT, { recursive: true });
    const DATA = path.join(TMP, 'rooms'), TRACE = path.join(TMP, 'frames.jsonl'), SRV_LOG = path.join(TMP, 'room-server.log');
    const BIN = path.join(ROOT, 'server/omo-room-server.cjs');
    let A, B;
    try {
        const created = execFileSync(process.execPath, [BIN, 'create-room', '--data', DATA, '--id', 'watch-room', '--name', 'Watch room', '--owner', 'Harry'], { encoding: 'utf8' });
        const OWNER = /\b(omo1\.\S+)/.exec(created)[1];
        const srvLog = fs.openSync(SRV_LOG, 'a');
        const srv = spawn(process.execPath, [BIN, '--data', DATA, '--host', '127.0.0.1', '--port', String(SRV_PORT), '--trace-frames', TRACE], { detached: true, stdio: ['ignore', srvLog, srvLog] });
        fs.closeSync(srvLog);
        children.push({ kill: () => { try { process.kill(-srv.pid, 'SIGTERM'); } catch {} }, hard: () => { try { process.kill(-srv.pid, 'SIGKILL'); } catch {} } });
        await ready(`http://127.0.0.1:${SRV_PORT}/healthz`, 15000);

        A = fixtureApp('app-a', PORT_A); B = fixtureApp('app-b', PORT_B);
        await Promise.all([ready(A.url), ready(B.url)]);
        await openApp(A); await openApp(B);
        check('two separate Omo apps open in their own Chrome', true, { A: A.url, B: B.url });

        // A hosts, invites B as a VIEWER.
        await panel(A.page); await click(A.page, '[data-testid="remote-tab-host"]');
        await typeInto(A.page, '[data-testid="remote-room-name"]', 'Harry');
        await typeInto(A.page, '[data-testid="remote-room-server"]', `http://127.0.0.1:${SRV_PORT}`);
        await typeInto(A.page, '[data-testid="remote-room-owner-token"]', OWNER);
        await click(A.page, '[data-testid="remote-room-host"]');
        await A.page.waitForFunction(() => document.querySelector('[data-testid="remote-room-chip"]')?.getAttribute('data-phase') === 'joined', { timeout: 20000 });
        await A.page.select('[data-testid="remote-room-invite-role"]', 'viewer');
        await click(A.page, '[data-testid="remote-room-invite"]');
        await A.page.waitForSelector('[data-testid="remote-room-invite-link"]', { timeout: 10000 });
        const link = await A.page.$eval('[data-testid="remote-room-invite-link"]', e => e.value);
        await panel(B.page); await click(B.page, '[data-testid="remote-tab-join"]');
        await typeInto(B.page, '[data-testid="remote-room-name"]', 'Kaviru');
        await typeInto(B.page, '[data-testid="remote-room-link"]', link);
        await click(B.page, '[data-testid="remote-room-join"]');
        await B.page.waitForFunction(() => document.querySelector('[data-testid="remote-room-chip"]')?.getAttribute('data-phase') === 'joined', { timeout: 20000 });
        check('A hosts; B joins as viewer through the real panel', /viewer/.test(await B.page.$eval('[data-testid="remote-room-status"]', e => e.textContent)));

        // A opens desk one (a real shell) and shares it read-only.
        await panel(A.page, false);
        await openDeskOne(A.page);
        await panel(A.page);
        await A.page.waitForSelector('[data-testid="desk-share-terminal"]', { timeout: 10000 });
        check('A sees the share warning (everything on screen is visible)', /everything on a shared desk screen/i.test(await A.page.$eval('[data-testid="desk-share-warning"]', e => e.textContent)));
        await click(A.page, '[data-testid="desk-share-terminal"]');
        await A.page.waitForSelector('[data-testid="desk-watchers-terminal"]', { timeout: 10000 });
        check('A shares desk one read-only (one click)', /Nobody is watching/.test(await A.page.$eval('[data-testid="desk-watchers-terminal"]', e => e.textContent)));

        // B: viewer sees the share with a state word only, and has no share buttons.
        await B.page.waitForSelector('[data-testid="desk-shared-item"]', { timeout: 10000 });
        const item = await B.page.$eval('[data-testid="desk-shared-item"]', e => ({ text: e.innerText, state: e.dataset.state, member: e.dataset.memberId }));
        check('B (viewer) sees "Harry · terminal · <state word>" only', /^Harry · terminal/.test(item.text) && ['idle', 'working', 'offline'].includes(item.state), item);
        check('B (viewer) has no share buttons, only the viewer note', !await B.page.$('[data-testid="desk-share-list"]') && !!await B.page.$('[data-testid="desk-share-viewer"]'));
        await shot(A.page, 'dw-a-sharing.png');

        // B watches.
        await click(B.page, `[data-testid="desk-watch-${item.member}-terminal"]`);
        await B.page.waitForSelector('[data-testid="desk-watch-window"]', { timeout: 10000 });
        await until(async () => (await watchText(B.page)).trim().length > 0, 10000, 'first screen');
        check('B\'s read-only window shows A\'s real terminal', true, (await watchText(B.page)).split('\n').filter(Boolean).slice(-3));
        await until(async () => /Watched by\s*Kaviru/.test(await A.page.$eval('[data-testid="desk-watchers-terminal"]', e => e.textContent)), 10000, 'A sees watcher');
        check('A\'s panel says "Watched by Kaviru"', true);

        // Typing on A shows on B (timed through the real UI: keys -> shell -> tmux -> A's frame -> server -> B's DOM).
        await step('typed line on A appears in B\'s window', async () => {
            await panel(A.page, false);
            const t0 = Date.now();
            await deskType(A.page, `echo ${UNIQUE}`);
            await until(async () => (await watchText(B.page)).split('\n').some(l => l.trim() === UNIQUE), 10000, 'unique line on B');
            results.timings.uiTypeToWatcherMs = Date.now() - t0;
            check('typed line on A appears in B\'s window', true, { ms: results.timings.uiTypeToWatcherMs, includesKeyTyping: true });
        });
        await shot(B.page, 'dw-b-watching.png');

        // No input path from the watcher.
        await step('B cannot type into A\'s desk', async () => {
            const marker = path.join(A.project, 'WATCHER-TYPED');
            check('B\'s watch window has no input element', await B.page.$$eval('[data-testid="desk-watch-window"] input, [data-testid="desk-watch-window"] textarea, [data-testid="desk-watch-window"] [contenteditable="true"]', e => e.length) === 0);
            await B.page.click('[data-testid="desk-watch-screen"]');
            await B.page.keyboard.type(`touch ${marker}`); await B.page.keyboard.press('Enter');
            await pause(1500);
            const trace = fs.readFileSync(TRACE, 'utf8');
            check('B\'s keys never reach A\'s shell (no marker file, no input frame)', !fs.existsSync(marker) && !/"t":"(desk-)?input"/.test(trace) && !(await watchText(B.page)).includes('WATCHER-TYPED'));
        });

        // Redaction through the full UI path.
        await step('fixture key is hidden on B', async () => {
            await deskType(A.page, `echo OPENAI_API_KEY=${FAKE_KEY}`);
            await until(async () => /OPENAI_API_KEY=\[hidden by Omo\]/.test(await watchText(B.page)), 10000, 'hidden key line');
            await pause(500);
            const trace = fs.readFileSync(TRACE, 'utf8');
            check('fixture key is hidden on B and never crossed the server', !(await watchText(B.page)).includes(FAKE_KEY) && !trace.includes(FAKE_KEY));
        });

        // A removes Kaviru.
        await step('A removes Kaviru; B\'s window says so', async () => {
            await panel(A.page);
            const wid = await A.page.$eval('[data-testid="desk-watchers-terminal"] .omo-deskwatch-who', e => e.dataset.memberId);
            await click(A.page, `[data-testid="desk-remove-watcher-terminal-${wid}"]`);
            await B.page.waitForSelector('[data-testid="desk-watch-ended"]', { timeout: 10000 });
            check('A removes Kaviru; B\'s window says so', /stopped you watching/.test(await B.page.$eval('[data-testid="desk-watch-ended"]', e => e.textContent)));
            await until(async () => /Nobody is watching/.test(await A.page.$eval('[data-testid="desk-watchers-terminal"]', e => e.textContent)), 10000, 'A list empty');
        });

        // Roles: owner promotes B to member; B can now share; A re-shares; B watches; Stop all ends it.
        await step('promote, re-share, watch again, Stop all', async () => {
            await click(B.page, '[data-testid="desk-watch-close"]').catch(() => undefined);
            await A.page.select(`[data-testid="remote-room-member-role"]`, 'member');
            await B.page.waitForSelector('[data-testid="desk-share-list"]', { timeout: 10000 });
            check('after promotion to member, B gets share buttons', true);
            await click(A.page, '[data-testid="desk-share-terminal"]'); // off (kicked list resets with a new share)
            await until(async () => !await B.page.$('[data-testid="desk-shared-item"]'), 10000, 'share gone on B');
            await click(A.page, '[data-testid="desk-share-terminal"]'); // on again
            await B.page.waitForSelector('[data-testid="desk-shared-item"]', { timeout: 10000 });
            await click(B.page, `[data-testid="desk-watch-${item.member}-terminal"]`);
            await until(async () => (await watchText(B.page)).includes(UNIQUE), 10000, 'screen again');
            check('a fresh share lets B watch again', true);
            const t0 = Date.now();
            await click(A.page, '[data-testid="desk-share-stop-all"]');
            await B.page.waitForSelector('[data-testid="desk-watch-ended"]', { timeout: 10000 });
            results.timings.stopToWatcherEndedMs = Date.now() - t0;
            check('"Stop sharing all desks" ends B\'s window at once', /stopped sharing/.test(await B.page.$eval('[data-testid="desk-watch-ended"]', e => e.textContent)), { ms: results.timings.stopToWatcherEndedMs });
            await shot(B.page, 'dw-b-ended.png');
        });

        check('no fixture agent started', fs.readFileSync(A.agentLog, 'utf8') === '' && fs.readFileSync(B.agentLog, 'utf8') === '');
        check('no page errors', !A.errors.length && !B.errors.length, { A: A.errors.slice(0, 5), B: B.errors.slice(0, 5) });
        const trace = fs.readFileSync(TRACE, 'utf8');
        results.frameTypes = trace.split('\n').filter(Boolean).reduce((acc, l) => { try { const r = JSON.parse(l); const k = `${r.dir}:${JSON.parse(r.text).t}`; acc[k] = (acc[k] || 0) + 1; } catch {} return acc; }, {});
        check('no owner key in trace or server log', !trace.includes(OWNER) && !fs.readFileSync(SRV_LOG, 'utf8').includes(OWNER));
    } catch (e) {
        check('scenario', false, e.stack?.split('\n').slice(0, 3).join(' | ') || String(e));
    } finally {
        results.finishedAt = new Date().toISOString();
        const vals = Object.values(results.checks);
        results.summary = `${vals.filter(c => c.pass).length}/${vals.length} checks passed`;
        results.pass = vals.length > 0 && vals.every(c => c.pass);
        fs.writeFileSync(path.join(OUT, 'desk-watch-real-app.json'), JSON.stringify(results, null, 2));
        console.log(`\n${results.summary} -> ${path.join(OUT, 'desk-watch-real-app.json')}`);
        for (const c of children.reverse()) await c.kill();
        await pause(3000);
        for (const c of children) c.hard();
        fs.rmSync(TMP, { recursive: true, force: true });
        process.exit(results.pass ? 0 : 1);
    }
})();
