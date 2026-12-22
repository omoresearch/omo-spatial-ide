#!/usr/bin/env node
/*
 * open loops v1 — real-app check. Owned server on a free port, isolated HOME/data/tmux/Chrome, fixture agent CLIs only.
 * Source = a SNAPSHOT of this PC's Hermes kanban (sqlite backup into scratch; the live board is never opened for writing),
 * plus a real desk agent (fixture Claude tab) whose status comes from the app's own Claude-hook signal file.
 * World: four rooms named after the four areas; the Hermes/Claude/Codex desks stand in "Omo IDE".
 * Simulated card states (SQL on the snapshot) and checks:
 *   A  every door sign = its area's ONE most important loop; quiet room says so; the real blocked office card shows
 *      "Needs you" in Omo IDE
 *   B  Ctrl+K "Needs you": every needs-you loop, oldest first, card/loop + age + one-line why; picking a row glides to
 *      that room's door facing its sign
 *   C  block transition: a running card blocks on a person -> sign + list update by themselves
 *   D  desk agent: the Claude desk asks for approval (hook event) -> Needs you in its room with the desk name
 *   E  complete -> "Done · check me"; walking into the room acknowledges it; the ack is in omo-rooms.json; after a
 *      quit + window-profile wipe + relaunch the done card stays acknowledged
 *   F  heartbeat loss: the running card's heartbeat is 1 h old -> the sign greys "(no heartbeat)"
 *   G  calm: repaint count rises only when the words change (no repaint over 12 s of unchanged polls)
 *   H  shared room: after joining a room, the signs carry state words only (no titles)
 *   I  no page errors; live board not written
 * Usage: node scripts/open-loops-v1-real.cjs <outDir> [port]
 */
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const ROOT = path.resolve(__dirname, '..');
const puppeteer = require(path.join(ROOT, 'node_modules', 'puppeteer-core'));
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'evidence', 'open-loops-v1'));
const LIVE = process.env.OMO_LOOPS_SOURCE || path.join(os.homedir(), '.hermes', 'kanban.db');
const CANVAS = 'canvas[data-testid="omo-world-canvas"]';
const pause = ms => new Promise(r => setTimeout(r, ms));
const checks = []; let failed = 0;
const check = (name, pass, detail) => { checks.push({ name, pass: !!pass, detail }); if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' — ' + JSON.stringify(detail).slice(0, 600) : ''}`); };
const note = (k, v) => console.log(`NOTE ${k}: ${String(JSON.stringify(v)).slice(0, 900)}`);
const freePort = () => new Promise(res => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const AREAS = ['Omo IDE', 'PhonicsMaker', 'Unreal & Mac', 'Agents & ops'];
const IDS = { 'Omo IDE': 'agents-room', PhonicsMaker: 'research-room', 'Agents & ops': 'lounge', 'Unreal & Mac': 'mac-room' };
const OFFICE = 't_ca6490b1'; // the real blocked "office next" card (needs input since 17 Dec)

function demoWorld() {
    const { instantiateTemplate } = require(path.join(ROOT, 'extension/lib/common/world-templates.js'));
    const { readWorld } = require(path.join(ROOT, 'extension/lib/common/world-model.js'));
    const w = instantiateTemplate('open-campus', { name: 'Open loops demo' });
    const rename = { 'agents-room': 'Omo IDE', 'research-room': 'PhonicsMaker', lounge: 'Agents & ops' };
    for (const e of w.entities) if (e.kind === 'room' && rename[e.id]) e.label = rename[e.id];
    w.entities.push({ id: 'mac-room', kind: 'room', label: 'Unreal & Mac', transform: { x: 24, z: 12, rotation: 0 }, width: 14, depth: 10, doors: ['back'] });
    w.entities.push({ id: 'garden-room', kind: 'room', label: 'Garden', transform: { x: -24, z: 12, rotation: 0 }, width: 12, depth: 10, doors: ['back'] }); // no loops: must say Quiet
    const r = readWorld(w); if (!r.ok) throw new Error(`demo world invalid: ${r.error}`);
    return r.world;
}

(async () => {
    const PORT = Number(process.argv[3]) || await freePort();
    fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
    const S = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'omo-loops1-'));
    const board = path.join(S, 'kanban-snapshot.db');
    const liveBefore = fs.statSync(LIVE).mtimeMs;
    execFileSync('python3', ['-c', 'import sqlite3,sys; s=sqlite3.connect("file:"+sys.argv[1]+"?mode=ro",uri=True); d=sqlite3.connect(sys.argv[2]); s.backup(d); d.execute("PRAGMA journal_mode=DELETE"); d.close(); s.close()', LIVE, board]);
    const sql = q => execFileSync('python3', ['-c', 'import sqlite3,sys,json; d=sqlite3.connect(sys.argv[1]); r=d.executescript(sys.argv[2]) if ";" in sys.argv[2] else d.execute(sys.argv[2]); d.commit(); print("[]")', board, q], { encoding: 'utf8' }); // one transaction per call
    const project = path.join(S, 'loops'); fs.mkdirSync(project); fs.writeFileSync(path.join(project, 'README.md'), '# loops\n');
    const home = path.join(S, 'home'); fs.mkdirSync(home);
    const bin = path.join(S, 'bin'); fs.mkdirSync(bin);
    for (const k of ['hermes', 'claude', 'codex']) { fs.writeFileSync(path.join(bin, k), '#!/bin/sh\necho FIXTURE-AGENT\nexec cat\n'); fs.chmodSync(path.join(bin, k), 0o755); }
    const data = path.join(S, 'data');
    const socket = `omo-loops1-${PORT}`, tmux = process.env.OMO_SPATIAL_TMUX || path.join(os.homedir(), '.local/share/omo/bin/tmux');
    const env = { ...process.env, HOME: home, THEIA_CONFIG_DIR: path.join(S, 'theia'), OMO_SPATIAL_DATA: data, OMO_SPATIAL_TMUX_SOCKET: socket, OMO_SPATIAL_TMUX: tmux,
        PATH: `${bin}:${path.dirname(tmux)}:${process.env.PATH}`, OMO_LOOPS_KANBAN: board,
        OMO_SPATIAL_HERMES_BIN: path.join(bin, 'hermes'), OMO_SPATIAL_CLAUDE_BIN: path.join(bin, 'claude'), OMO_SPATIAL_CODEX_BIN: path.join(bin, 'codex') };
    const log = fs.openSync(path.join(OUT, 'server.log'), 'a');
    const startServer = () => spawn(process.execPath, [path.join(ROOT, 'scripts', 'start.cjs'), '--workspace', project, '--port', String(PORT)], { env, detached: true, stdio: ['ignore', log, log] });
    const serverUp = async () => { for (let i = 0; i < 400; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) return true; } catch {} await pause(300); } return false; };
    let server = startServer(), browser, page; const errors = [];
    const L = require(path.join(ROOT, 'extension/lib/common/open-loops.js'));
    const { readKanbanLoops } = require(path.join(ROOT, 'extension/lib/node/open-loops-route.js'));
    const { claudeSessionId } = require(path.join(ROOT, 'extension/lib/node/agent-signals.js'));
    const boardLoops = () => { const now = Date.now(); return L.toLoops(readKanbanLoops(board, now / 1000), L.DEMO_AREAS, now); };
    try {
        check('server up', await serverUp());
        const api = await (await fetch(`http://127.0.0.1:${PORT}/omo-loops.json`)).json();
        check('source: GET /omo-loops.json = v1 doc (format, kanban, titles+states only)', api.format === 'omo-loops' && api.version === 1 && api.source === 'kanban' && api.cards.length > 0 && !('body' in api.cards[0]), { cards: api.cards.length });
        const launch = async profile => {
            browser = await puppeteer.launch({ executablePath: '/opt/google/chrome/chrome', headless: true, protocolTimeout: 300000, userDataDir: path.join(S, profile),
                args: ['--no-sandbox', '--password-store=basic', '--use-angle=gl-egl', '--enable-gpu', '--ignore-gpu-blocklist', '--window-size=1440,900'], defaultViewport: { width: 1440, height: 900 } });
            page = await browser.newPage(); page.setDefaultTimeout(60000);
            page.on('pageerror', e => errors.push(String(e.message || e).slice(0, 400)));
            await page.evaluateOnNewDocument(() => {
                try { localStorage.setItem('omo.coach.v1', 'seen'); localStorage.setItem('omo.home', 'off'); localStorage.setItem('omo.escLeaves', '1'); localStorage.setItem('omo.focus.clickAttach', 'false'); localStorage.setItem('omo.deskLabel.idleHide', '0'); } catch {}
                new MutationObserver(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Yes, I trust the authors')?.click()).observe(document, { childList: true, subtree: true });
            });
        };
        const shot = name => page.screenshot({ path: path.join(OUT, `${name}.png`) }).catch(() => undefined);
        const ready = async () => { await page.waitForSelector('[data-testid="omo-scene"][data-ready="true"]', { timeout: 180000 }); await page.waitForFunction(() => !document.querySelector('.theia-preload'), { timeout: 60000 }); await pause(1000); };
        const shown = () => page.$eval(CANVAS, c => JSON.parse(c.dataset.roomLoops || '{}'));
        const widgetData = k => page.evaluate(k => document.querySelector('[data-loop-source]')?.dataset[k] ?? '', k);
        const signOf = async area => (await shown())[IDS[area]];
        const waitSign = (area, pred, ms = 15000) => page.waitForFunction((c, id, src) => { const v = JSON.parse(document.querySelector(c)?.dataset.roomLoops || '{}')[id]; return !!v && new Function('v', `return (${src})(v)`)(v); }, { timeout: ms, polling: 250 }, CANVAS, IDS[area], pred.toString()).then(() => true, () => false);
        const palette = async () => {
            await page.keyboard.press('Escape').catch(() => undefined); await pause(200);
            await page.$eval(CANVAS, c => c.focus()); await page.evaluate(() => window.dispatchEvent(new CustomEvent('omo:palette-toggle')));
            await page.waitForSelector('[data-testid="palette-item"]', { timeout: 15000 }); await pause(700);
            return page.$$eval('[data-testid="palette-item"]', els => els.map(e => ({ cmd: e.dataset.command, text: e.textContent.replace(/\s+/g, ' ').trim() })));
        };
        // after a teleport the first frames of a new view can block the page for many seconds (shader/texture warm-up):
        // wait until the page answers quickly before a simulated change, so the measured time is the loop update only
        const settle = async () => { for (let i = 0; i < 40; i++) { const a = Date.now(); await page.evaluate(() => new Promise(r => requestAnimationFrame(() => r(1)))); if (Date.now() - a < 150) { await pause(500); return; } await pause(300); } };
        const closePalette = async () => { await page.keyboard.press('Escape'); await pause(400); };
        const roomsFile = () => { try { return JSON.parse(fs.readFileSync(path.join(data, 'omo-rooms.json'), 'utf8')); } catch { return undefined; } };

        await launch('chrome-1');
        await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' }); await ready();
        await page.waitForSelector('[data-testid="create-room"]', { timeout: 120000 });
        await page.$eval('[data-testid="create-room"]', b => b.click());
        await page.waitForFunction(c => !!document.querySelector(c)?.dataset.worldName, { timeout: 90000 }, CANVAS);
        const key = await page.evaluate(() => Object.keys(localStorage).find(k => k.startsWith('omo.world.v2:')));
        const world = demoWorld();
        await page.evaluate((k, w) => localStorage.setItem(k, w), key, JSON.stringify(world));
        await page.evaluate(() => window.__omoRooms?.flush?.()); await pause(1500);
        await page.reload({ waitUntil: 'domcontentloaded' }); await ready();
        await page.waitForFunction((c, n) => document.querySelector(c)?.dataset.worldName === n, { timeout: 90000 }, CANVAS, world.name);
        await page.waitForFunction(c => Object.keys(JSON.parse(document.querySelector(c)?.dataset.roomLoops || '{}')).length >= 5, { timeout: 20000 }, CANVAS).catch(() => undefined);

        // A. signs from the real board states
        let s = await shown(), exp = L.areaViews(AREAS, boardLoops(), Date.now());
        note('signs', s);
        check('A all four room signs show a loop state', AREAS.every(a => s[IDS[a]]), Object.keys(s));
        check('A each sign = that area\'s ONE most important loop', exp.every(v => s[IDS[v.area]]?.sign === v.sign), exp.map(v => [v.area, v.sign, s[IDS[v.area]]?.sign]));
        const officeTop = exp.find(v => v.area === 'Omo IDE');
        check(`A the real blocked office card ${OFFICE} shows as Needs you in the Omo IDE room`, s['agents-room']?.state === 'needs-you' && officeTop.top?.id === OFFICE && /office next/.test(s['agents-room'].sign), s['agents-room']);
        check('A a room with nothing open (Garden) says Quiet', s['garden-room']?.state === 'quiet' && /^Quiet/.test(s['garden-room'].sign), s['garden-room']);
        await page.$eval(CANVAS, (c, p) => c.omoStandAt(p), { x: -14, z: 6, yaw: 0, pitch: 0.12 }); await pause(1500); await shot('A1-office-needs-you-door');
        await page.click('[aria-label="Overview"]').catch(() => undefined); await pause(2500); await shot('A2-overview-signs');
        await page.click('[aria-label="First person"]').catch(() => undefined); await pause(1200);

        // B. Ctrl+K needs-you list
        let items = await palette(); await page.keyboard.type('needs', { delay: 20 }); await pause(600); await shot('B1-ctrlk-needs-you');
        const needs = items.filter(i => i.cmd?.startsWith('needs-'));
        const wantNeeds = L.needsYouList(L.applyAcks(boardLoops(), {})).map(l => `needs-${l.id}`);
        note('Ctrl+K needs you', needs.map(i => i.text));
        check('B Ctrl+K lists every needs-you loop, oldest wait first', JSON.stringify(needs.map(i => i.cmd)) === JSON.stringify(wantNeeds), { got: needs.map(i => i.cmd), want: wantNeeds });
        check('B each row: area · loop title, card id · one-line why · since <age>', needs.length > 0 && needs.every(i => /^.+ · .+t_[0-9a-f]{8} · (waiting on your answer|ready for your review|needs a decision to start) · since (\d+ (min|h|d)|just now)/.test(i.text)), needs.slice(0, 3).map(i => i.text));
        check('B no other states in the Needs you group', needs.length === wantNeeds.length);
        const officeRow = needs.find(i => i.cmd === `needs-${OFFICE}`);
        await closePalette(); await palette();
        await page.$eval(`[data-testid="palette-item"][data-command="needs-${OFFICE}"]`, e => e.click()).catch(() => undefined); await pause(2400);
        const signs = await page.$eval(CANVAS, c => c.omoSubjectView('signs'));
        const mine = signs.find(x => x.id === 'agents-room');
        check('B picking the office row glides to the Omo IDE door, sign in view', !!officeRow && !!mine && mine.onScreen && !mine.occluded, { mine });
        await shot('B2-glide-to-office-door');

        // C. block transition (a running Omo card blocks on a person)
        const runningOmo = boardLoops().find(l => l.state === 'working' && l.area === 'Omo IDE' && l.id !== OFFICE);
        // clear other Omo needs-you so the newly blocked card must surface on the sign
        const otherNeeds = boardLoops().filter(l => l.area === 'Omo IDE' && l.state === 'needs-you').map(l => l.id);
        const nowS = Math.floor(Date.now() / 1000);
        for (const id of otherNeeds) sql(`UPDATE tasks SET status='archived' WHERE id='${id}'`);
        if (runningOmo) {
            await waitSign('Omo IDE', v => v.state !== 'needs-you', 10000); await settle();
            const t = Date.now();
            sql(`BEGIN; UPDATE tasks SET status='blocked', block_kind='needs_input' WHERE id='${runningOmo.id}'; INSERT INTO task_events (task_id, run_id, kind, payload, created_at) VALUES ('${runningOmo.id}', NULL, 'blocked', '{}', ${Math.floor(t / 1000)}); COMMIT;`);
            const ok = await waitSign('Omo IDE', v => v.state === 'needs-you');
            check(`C block: ${runningOmo.id} blocks on a person -> Omo IDE sign says Needs you (${Date.now() - t} ms)`, ok, await signOf('Omo IDE'));
            items = await palette(); const row = items.find(i => i.cmd === `needs-${runningOmo.id}`);
            check('C the Needs you list gains it, "since just now", last (newest wait)', !!row && /since just now/.test(row.text) && items.filter(i => i.cmd?.startsWith('needs-')).pop()?.cmd === `needs-${runningOmo.id}`, row);
            await closePalette(); await shot('C-blocked');
            // answer it again so D/E/F start from a known sign
            sql(`UPDATE tasks SET status='running', block_kind=NULL, last_heartbeat_at=${Math.floor(Date.now() / 1000)} WHERE id='${runningOmo.id}'`);
        } else check('C a running Omo IDE card exists in the snapshot', false, boardLoops().filter(l => l.area === 'Omo IDE').map(l => [l.id, l.state]));

        // D. a desk agent asks for approval (the app's own Claude hook signal file)
        await page.$eval(CANVAS, (c, p) => c.omoStandAt(p), { x: -11.8, z: -11.9, yaw: 0, pitch: -0.1 }); await pause(1500); // right in front of the Claude desk
        const target = await page.$eval(CANVAS, c => { const r = c.getBoundingClientRect(), t = JSON.parse(c.dataset.stationTargets || '{}')['terminal-2']; return t && { x: r.left + t.x, y: r.top + t.y }; });
        let deskOk = false;
        if (target) {
            await palette(); await page.$eval('[data-testid="palette-item"][data-command="desk-terminal-2"]', e => e.click()).catch(e => note('desk cmd', String(e).slice(0, 120))); await pause(2500); await shot('D0-desk-opened');
            note('desk tabs before', await widgetData('loopDeskTabs'));
            const live = await page.waitForSelector('[data-testid="runtime-console"][data-phase="live"]', { timeout: 60000 }).then(() => true, () => false);
            note('desk console', { live, phase: await page.$eval('[data-testid="runtime-console"]', e => e.dataset.phase).catch(() => 'none'), buttons: await page.$$eval('[data-testid^="runtime-new-"],[data-testid$="confirm-yes"],[data-testid$="confirm-no"]', els => els.map(e => e.dataset.testid)).catch(() => []) });
            if (await page.$('[data-testid="focus-confirm-yes"]')) { await page.click('[data-testid="focus-confirm-yes"]'); await pause(1500); } // the desk's own Claude tab: explicit start
            await shot('D1-after-confirm');
            const hasClaude = await page.waitForFunction(() => (document.querySelector('[data-loop-source]')?.dataset.loopDeskTabs || '').includes(':claude'), { timeout: 30000 }).then(() => true, () => false);
            if (!hasClaude) { await page.$eval('[data-testid="runtime-new-claude"]', b => b.click()).catch(e => note('new claude', String(e).slice(0, 120))); await page.waitForSelector('[data-testid="runtime-confirm-yes"]', { timeout: 10000 }).catch(() => undefined); await page.$eval('[data-testid="runtime-confirm-yes"]', b => b.click()).catch(() => undefined); await pause(1500); await shot('D2-new-claude'); }
            const ref = await page.waitForFunction(() => (document.querySelector('[data-loop-source]')?.dataset.loopDeskTabs || '').split(',').find(r => r.endsWith(':claude')), { timeout: 30000 }).then(h => h.jsonValue(), () => undefined);
            note('claude tab ref', ref);
            if (ref) {
                const [wsId, tabId] = ref.split(':');
                const dir = path.join(data, 'claude-status'); fs.mkdirSync(dir, { recursive: true });
                await settle(); const t = Date.now();
                fs.appendFileSync(path.join(dir, 'events.jsonl'), JSON.stringify({ event: 'PermissionRequest', sessionId: claudeSessionId(wsId, tabId), at: t }) + '\n');
                await page.keyboard.press('Escape'); await pause(300);
                const lat = async () => { const a = Date.now(); await page.evaluate(() => 1); return Date.now() - a; };
                note('eval latency seated', { seated: await page.evaluate(() => document.body.classList.contains('omo-seated')), ms: await lat() });
                for (let i = 0; i < 3 && await page.evaluate(() => document.body.classList.contains('omo-seated')); i++) {
                    await page.keyboard.down('Alt'); await page.keyboard.down('Shift'); await page.keyboard.press('KeyD'); await page.keyboard.up('Shift'); await page.keyboard.up('Alt');
                    await page.waitForFunction(() => !document.body.classList.contains('omo-seated'), { timeout: 8000 }).catch(() => undefined);
                }
                await page.keyboard.press('Escape'); await pause(1500);
                note('eval latency stood up', { seated: await page.evaluate(() => document.body.classList.contains('omo-seated')), ms: await lat() });
                deskOk = await waitSign('Omo IDE', v => v.state === 'needs-you' && /Desk|Claude/.test(v.sign), 20000);
                const v = await signOf('Omo IDE');
                check(`D desk agent asks to approve -> Omo IDE sign: Needs you · <desk> (${Date.now() - t} ms)`, deskOk, v);
                items = await palette(); const row = items.find(i => /^needs-desk:/.test(i.cmd || ''));
                check('D Ctrl+K Needs you lists the desk agent with "the agent asks you to approve"', !!row && /the agent asks you to approve/.test(row.text), row);
                await closePalette();
                await page.$eval(CANVAS, (c, p) => c.omoStandAt(p), { x: -14, z: 6, yaw: 0, pitch: 0.12 }); await pause(1500); await shot('D-desk-agent-needs-you');
                await settle();
                fs.appendFileSync(path.join(dir, 'events.jsonl'), JSON.stringify({ event: 'Stop', sessionId: claudeSessionId(wsId, tabId), at: Date.now() }) + '\n');
                check('D approval answered (Stop) -> the desk loop closes', await waitSign('Omo IDE', v => !/Claude|Desk/.test(v.sign), 20000), await signOf('Omo IDE'));
            } else check('D a Claude desk tab started', false);
        } else check('D desk terminal-2 is on screen', false);

        { const a = Date.now(); await page.evaluate(() => 1); note('eval latency before E', Date.now() - a); }
        // E. complete -> Done · check me -> walk in = acknowledged -> persisted across quit + wipe + relaunch
        let doneId;
        if (runningOmo) {
            await page.$eval(CANVAS, (c, p) => c.omoStandAt(p), { x: 0, z: 0, yaw: 0, pitch: 0 }); await pause(1500); await settle(); // the plaza: outside every room
            for (const l of boardLoops().filter(l => l.area === 'Omo IDE' && l.state !== 'done-check' && l.id !== runningOmo.id)) sql(`UPDATE tasks SET status='archived' WHERE id='${l.id}'`);
            const t = Date.now();
            sql(`UPDATE tasks SET status='done', completed_at=${Math.floor(t / 1000)} WHERE id='${runningOmo.id}'`); doneId = runningOmo.id;
            let ok = false; const seen = [];
            for (let i = 0; i < 60 && !ok; i++) { const v = await signOf('Omo IDE'); seen.push(`${Date.now() - t}:${v?.state}:${await widgetData('loopFetch')}`); ok = v?.state === 'done-check'; if (!ok) await pause(250); }
            note('E poll', seen.filter((x, i) => i % 8 === 0 || i === seen.length - 1));
            check(`E complete: ${doneId} finishes -> sign "Done · check me" (${Date.now() - t} ms)`, ok, await signOf('Omo IDE'));
            await page.$eval(CANVAS, (c, p) => c.omoStandAt(p), { x: -14, z: 7, yaw: 0, pitch: 0.12 }); await pause(1500); await shot('E1-done-check-me');
            check('E standing outside, the loop stays open (seeing the sign is not acknowledging)', (await signOf('Omo IDE'))?.state === 'done-check');
            // walk in through the front door (real keys): from 2 m outside the doorway (front wall at z = -6)
            await page.$eval(CANVAS, (c, p) => c.omoStandAt(p), { x: -14, z: -3.5, yaw: 0, pitch: 0 }); await pause(1200);
            await page.focus(CANVAS); await page.keyboard.down('w');
            const walked = await page.waitForFunction(c => Number(document.querySelector(c).dataset.playerZ) <= -7.5, { timeout: 12000 }, CANVAS).then(() => true, () => false);
            await page.keyboard.up('w'); await pause(800);
            note('walk in with W', { walked, z: await page.$eval(CANVAS, c => c.dataset.playerZ) });
            if (!walked) await page.$eval(CANVAS, (c, p) => c.omoStandAt(p), { x: -14, z: -9, yaw: 0, pitch: 0 }); // arrive inside (same pose path as a glide)
            await pause(1200);
            const pose = await page.$eval(CANVAS, c => c.dataset.playerPose);
            const acked = await waitSign('Omo IDE', v => v.state !== 'done-check', 8000);
            check('E walking into the room acknowledges its done-check loop (sign moves on)', acked, { pose, sign: await signOf('Omo IDE') });
            await page.evaluate(() => window.__omoRooms?.flush?.()); await pause(2500);
            const rf = roomsFile(), ack = rf && JSON.parse(rf.entries?.['omo.loops.ack.v1'] || '{}');
            check('E the acknowledge is saved in omo-rooms.json', !!ack && typeof ack[doneId] === 'number', ack && Object.keys(ack));
            await shot('E2-after-ack');
            // a second card finishes while the app is closed; the relaunch puts you back INSIDE the room (return record):
            // opening the app inside a room must not acknowledge anything (only walking in does)
            sql(`INSERT INTO tasks (id, title, status, assignee, created_at, completed_at) VALUES ('t_done0002', '/goal omo ide: finished while away', 'done', 'default', ${Math.floor(Date.now() / 1000) - 600}, ${Math.floor(Date.now() / 1000)})`);
            // quit + wipe the window profile + relaunch (server restart too)
            await browser.close(); browser = undefined;
            try { process.kill(-server.pid, 'SIGTERM'); } catch {} for (let i = 0; i < 40 && server.exitCode === null; i++) await pause(250); try { process.kill(-server.pid, 'SIGKILL'); } catch {}
            fs.rmSync(path.join(S, 'chrome-1'), { recursive: true, force: true });
            server = startServer(); check('E server back up after quit', await serverUp());
            await launch('chrome-2');
            await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' }); await ready();
            await page.waitForFunction((c, n) => document.querySelector(c)?.dataset.worldName === n, { timeout: 120000 }, CANVAS, world.name).catch(() => undefined);
            await page.waitForFunction(c => Object.keys(JSON.parse(document.querySelector(c)?.dataset.roomLoops || '{}')).length >= 5, { timeout: 30000 }, CANVAS).catch(() => undefined);
            const v = await signOf('Omo IDE'), wsAck = await page.evaluate(() => localStorage.getItem('omo.loops.ack.v1'));
            await pause(4000);
            const v2 = await signOf('Omo IDE'), pose2 = await page.$eval(CANVAS, c => c.dataset.playerPose);
            check('E after quit + profile wipe + relaunch: the room is back and the acknowledged card stays closed', !!wsAck && wsAck.includes(doneId) && !(wsAck || '').includes('t_done0002'), { restored: !!wsAck });
            check('E opening the app inside the room does not acknowledge the card that finished while away', v2?.state === 'done-check' && /finished while away/.test(v2.sign), { v2, pose2 });
            await shot('E3-relaunch-new-done');
            sql(`UPDATE tasks SET status='archived' WHERE id='t_done0002'`);
        }

        // F. heartbeat loss: a running Omo card whose heartbeat is 1 h old greys the sign
        await page.$eval(CANVAS, (c, p) => c.omoStandAt(p), { x: -14, z: 7, yaw: 0, pitch: 0.12 }); await pause(800); await settle();
        const t0 = Math.floor(Date.now() / 1000);
        sql(`INSERT INTO tasks (id, title, status, assignee, created_at, started_at, last_heartbeat_at) VALUES ('t_hb000001', '/goal omo ide: heartbeat test build', 'running', 'default', ${t0 - 7200}, ${t0 - 7200}, ${t0 - 60})`);
        check('F a fresh running card shows Working, not grey', await waitSign('Omo IDE', v => v.state === 'working' && !v.grey && /heartbeat test/.test(v.sign)), await signOf('Omo IDE'));
        await shot('F1-working');
        const tF = Date.now();
        sql(`UPDATE tasks SET last_heartbeat_at=${t0 - 3600} WHERE id='t_hb000001'`);
        const greyed = await waitSign('Omo IDE', v => v.grey && /no heartbeat/.test(v.sign));
        check(`F heartbeat 1 h old -> sign greys "Working (no heartbeat)" (${Date.now() - tF} ms)`, greyed, await signOf('Omo IDE'));
        await pause(800); await shot('F2-greyed-no-heartbeat');

        // G. calm: no repaint while the words stay the same
        const r1 = Number(await page.$eval(CANVAS, c => c.dataset.loopRepaints || '0')); await pause(12000);
        const r2 = Number(await page.$eval(CANVAS, c => c.dataset.loopRepaints || '0'));
        check('G no repaint over 12 s of unchanged polls (repaint only on word change)', r1 === r2 && r1 > 0, { r1, r2 });

        // H. shared room privacy
        items = await palette(); await page.$eval('[data-testid="palette-item"][data-command="share"]', e => e.click()).catch(() => undefined); await pause(1200);
        const code = await page.$('[data-testid="presence-code"]');
        if (code) { await code.click(); await page.keyboard.type('loops-room', { delay: 10 }); await page.click('[data-testid="presence-join"]').catch(() => undefined); }
        const joined = await page.waitForFunction(() => document.querySelector('[data-testid="presence-bar"]')?.dataset.phase === 'joined', { timeout: 20000 }).then(() => true, () => false);
        await page.keyboard.press('Escape').catch(() => undefined); await pause(4000);
        s = await shown();
        const titles = boardLoops().map(l => l.title).filter(t => t.length > 8);
        const allowed = /^(Needs you|Blocked|Done · check me|Working|Quiet)( \((no heartbeat|not updating)\))*$|^Quiet · nothing open$/;
        const leaks = Object.values(s).filter(v => !allowed.test(v.sign) || titles.some(t => v.sign.includes(t)));
        check('H shared room: every sign is a state word only, no titles', joined && Object.keys(s).length >= 4 && leaks.length === 0, { joined, signs: Object.values(s).map(v => v.sign), leaks });
        await page.$eval(CANVAS, (c, p) => c.omoStandAt(p), { x: -14, z: 7, yaw: 0, pitch: 0.12 }); await pause(1200); await shot('H-shared-state-word-only');

        // I. hygiene
        const unexpected = errors.filter(e => !/^Error: Failed to start terminal for id: \d+\./.test(e));
        check('I no page errors', unexpected.length === 0, unexpected.slice(0, 3));
        note('live board mtime (others write it; this run only read a backup)', { before: liveBefore, after: fs.statSync(LIVE).mtimeMs });
    } catch (e) { check('run completed', false, String(e && e.stack || e).slice(0, 800)); await page?.screenshot({ path: path.join(OUT, 'crash.png') }).catch(() => undefined); }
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
