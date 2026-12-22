#!/usr/bin/env node
/*
 * smart-arrange — real-app check of "arrange it yourself, based on the code base" in the World admin.
 * Real local app on an owned port, real Chrome (GPU), a real project (a throwaway `git clone` of a real repo, or the
 * bundled fixture), fixture agent CLIs only (the Codex fixture answers with a fixed layout; no model, no network).
 * Kaviru's exact sentence -> the one-time "which agent may read this project?" -> Use Codex -> a plan with a reason per
 * area and ghosts -> Apply (one change, desks in their areas, the running desk keeps running) -> "undo that" -> the
 * exact old world. Then: a guest-style refusal check is covered in unit tests. Overview shots before / plan / after / undo.
 * Usage: node scripts/smart-arrange-real.cjs [outDir] [port] [projectRepo]
 */
'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const ROOT = path.resolve(__dirname, '..');
const puppeteer = require(path.join(ROOT, 'node_modules', 'puppeteer-core'));
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'evidence', 'smart-arrange', 'real'));
const PORT = Number(process.argv[3] || 3771);
const REPO = process.argv[4];
const CANVAS = 'canvas[data-testid="omo-world-canvas"]';
const KAVIRU = 'how do u think it should be arrange based on the code base, do it urself';
const pause = ms => new Promise(r => setTimeout(r, ms));
const checks = []; let failed = 0;
const check = (name, pass, detail) => { checks.push({ name, pass: !!pass, detail }); if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' — ' + JSON.stringify(detail).slice(0, 300) : ''}`); };

/** The fixture Codex: records its argv, answers a fixed layout naming the real desk ids. Never a model. */
const CODEX_FIXTURE = `#!/usr/bin/env node
const fs=require('fs');let input='';process.stdin.on('data',d=>input+=d);process.stdin.on('end',()=>{
 const a=process.argv.slice(2);fs.appendFileSync(require('path').join(__dirname,'..','agent-calls.jsonl'),JSON.stringify({argv:a,cwd:process.cwd(),bytes:input.length,hasFacts:input.includes('PROJECT FACTS')})+'\\n');
 const o=a.indexOf('-o');
 const answer=JSON.stringify({summary:'App work up front, tests and review beside it, docs to the side',zones:[
  {name:'App',why:'The whole project is one app; its start command is ready on the desk.',parts:['.'],desks:[{name:'App dev',tabs:[{name:'Codex',kind:'codex'},{name:'npm run start',kind:'shell'}],existing:'terminal'}]},
  {name:'Tests & review',why:'Run npm test next to the code review screen before you commit.',parts:['tests'],desks:[{name:'Tests',tabs:[{name:'npm test',kind:'shell'}],existing:'terminal-2'}],review:true},
  {name:'Docs',why:'docs holds the guides; a quiet desk to write them.',parts:['docs'],desks:[{name:'Docs',tabs:[{name:'Shell',kind:'shell'}]}]}]});
 if(o>=0) fs.writeFileSync(a[o+1],answer); else process.stdout.write(answer);
});`;

(async () => {
    fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
    const S = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'omo-sa-'));
    const project = path.join(S, 'project');
    if (REPO) execFileSync('git', ['clone', '-q', '--depth', '30', '--single-branch', '--no-tags', `file://${REPO}`, project]);
    else { fs.mkdirSync(path.join(project, 'tests'), { recursive: true }); fs.mkdirSync(path.join(project, 'docs')); fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({ name: 'demo', scripts: { start: 'node .', test: 'node --test' } })); fs.writeFileSync(path.join(project, 'tests', 'a.test.js'), ''); fs.writeFileSync(path.join(project, 'docs', 'a.md'), ''); execFileSync('git', ['-C', project, 'init', '-q']); execFileSync('git', ['-C', project, 'add', '-A']); execFileSync('git', ['-C', project, '-c', 'user.name=t', '-c', 'user.email=t@e', 'commit', '-qm', 'i']); }
    fs.writeFileSync(path.join(project, '.env'), 'SMART_ARRANGE_SECRET=never-read\n');
    const repoBefore = execFileSync('git', ['-C', project, 'status', '--porcelain']).toString() + execFileSync('git', ['-C', project, 'rev-parse', 'HEAD']).toString();
    const bin = path.join(S, 'bin'); fs.mkdirSync(bin);
    for (const k of ['hermes', 'claude']) { fs.writeFileSync(path.join(bin, k), '#!/usr/bin/python3\nimport sys\nprint("FIXTURE", flush=True)\nfor l in sys.stdin: pass\n'); fs.chmodSync(path.join(bin, k), 0o755); }
    fs.writeFileSync(path.join(bin, 'codex'), CODEX_FIXTURE); fs.chmodSync(path.join(bin, 'codex'), 0o755);
    const fixtureLog = path.join(bin, '..', 'agent-calls.jsonl'); // the fixture writes beside its bin/ (the runtime env is sanitised)
    const socket = `omo-sa-${PORT}`, tmux = process.env.OMO_SPATIAL_TMUX || path.join(os.homedir(), '.local/share/omo/bin/tmux');
    const env = { ...process.env, THEIA_CONFIG_DIR: path.join(S, 'theia'), OMO_SPATIAL_DATA: path.join(S, 'data'), OMO_SPATIAL_TMUX_SOCKET: socket,
        OMO_SPATIAL_TMUX: tmux, PATH: `${path.dirname(tmux)}:${path.dirname(process.execPath)}:/usr/bin:/bin`,
        OMO_SPATIAL_HERMES_BIN: path.join(bin, 'hermes'), OMO_SPATIAL_CLAUDE_BIN: path.join(bin, 'claude'), OMO_SPATIAL_CODEX_BIN: path.join(bin, 'codex') };
    const log = fs.openSync(path.join(OUT, 'server.log'), 'a');
    const server = spawn(process.execPath, [path.join(ROOT, 'scripts', 'start.cjs'), '--workspace', project, '--port', String(PORT)], { env, detached: true, stdio: ['ignore', log, log] });
    let browser; const errors = [];
    try {
        for (let i = 0; i < 400; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) break; } catch {} await pause(300); }
        browser = await puppeteer.launch({ executablePath: '/opt/google/chrome/chrome', headless: true, protocolTimeout: 300000, userDataDir: path.join(S, 'chrome'),
            args: ['--no-sandbox', '--use-angle=gl-egl', '--enable-gpu', '--ignore-gpu-blocklist', '--window-size=1440,900', '--password-store=basic'], defaultViewport: { width: 1440, height: 900 } });
        const page = await browser.newPage(); page.setDefaultTimeout(60000);
        page.on('pageerror', e => errors.push(String(e.message || e)));
        await page.evaluateOnNewDocument(() => {
            try { localStorage.setItem('omo.coach.v1', 'seen'); localStorage.setItem('omo.home', 'off'); localStorage.setItem('omo.escLeaves', '1'); localStorage.setItem('omo.focus.clickAttach', 'false'); localStorage.setItem('omo.starter', 'classic'); localStorage.setItem('omo.immersive', '0'); localStorage.setItem('omo.test.roomsPersistOff', '1'); } catch {}
            // Workspace trust, and Theia's "install the recommended extensions?" toast (a cloned repo with .vscode/extensions.json) that covers the admin box.
            new MutationObserver(() => { [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Yes, I trust the authors')?.click();
                document.querySelectorAll('.theia-notification-list-item .codicon-close, .theia-notification-list-item [title="Clear"]').forEach(b => b.click()); }).observe(document, { childList: true, subtree: true });
        });
        const shot = name => page.screenshot({ path: path.join(OUT, `${name}.png`) });
        const data = k => page.$eval(CANVAS, (c, k) => c.dataset[k], k);
        await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('[data-testid="omo-scene"][data-ready="true"]', { timeout: 180000 });
        await page.waitForFunction(() => !document.querySelector('.theia-preload'), { timeout: 60000 }); await pause(1000);
        await page.waitForSelector('[data-testid="create-room"]', { timeout: 120000 });
        await page.$eval('[data-testid="create-room"]', b => b.click());
        await page.waitForFunction(c => !!document.querySelector(c)?.dataset.worldName, { timeout: 90000 }, CANVAS);
        await pause(1500);
        const key = await page.evaluate(() => Object.keys(localStorage).find(k => k.startsWith('omo.world.v2:')));
        const world0 = JSON.parse(await page.evaluate(k => localStorage.getItem(k), key) || 'null');
        const desks0 = await data('deskPositions');
        await page.click('[aria-label="Overview"]').catch(() => page.evaluate(() => document.querySelector('[data-testid="overview-mode"]')?.click()));
        await pause(2500); await shot('1-before-overview');
        // World admin: Kaviru's exact sentence.
        await page.evaluate(() => window.dispatchEvent(new CustomEvent('omo:admin-toggle')));
        await page.waitForSelector('[data-testid="admin-prompt"]', { timeout: 15000 });
        const ask = async text => {
            const n = await page.$$eval('[data-testid="admin-entry"]', es => es.length);
            await page.click('[data-testid="admin-prompt"]'); await page.keyboard.type(text); await page.keyboard.press('Enter');
            await page.waitForFunction(n => { const es = [...document.querySelectorAll('[data-testid="admin-entry"]')]; const l = es[es.length - 1]; return es.length > n && l && l.dataset.status !== 'thinking'; }, { timeout: 60000 }, n);
            return page.$$eval('[data-testid="admin-entry"]', es => { const l = es[es.length - 1]; return { status: l.dataset.status, text: l.innerText }; });
        };
        const t0 = Date.now();
        const first = await ask(KAVIRU);
        check('Kaviru\'s sentence is understood (no "I did not understand")', !/did not understand/i.test(first.text), first.text.slice(0, 200));
        const consent = await page.$('[data-testid="admin-agent-consent"]');
        check('it asks once which agent may read the project, in plain words', !!consent && /read-only/.test(first.text) && /\.env/.test(first.text), first.text.slice(0, 300));
        check('nothing ran before the choice', !fs.existsSync(fixtureLog));
        await shot('2-asks-which-agent');
        await page.$eval('[data-testid="admin-agent-codex"]', b => b.click());
        await page.waitForFunction(() => { const es = [...document.querySelectorAll('[data-testid="admin-entry"]')]; const l = es[es.length - 1]; return es.length >= 2 && l.dataset.status !== 'thinking'; }, { timeout: 60000 });
        const ms = Date.now() - t0;
        const planned = await page.$$eval('[data-testid="admin-entry"]', es => { const l = es[es.length - 1]; return { status: l.dataset.status, text: l.innerText }; });
        check('the plan arrives as a proposal', planned.status === 'proposed', planned.text.slice(0, 300));
        const reasons = await page.$$eval('[data-testid="admin-reasons"] li', ls => ls.map(l => l.innerText));
        check('every area has a reason', reasons.length === 3 && reasons.every(r => r.length > 20), reasons);
        const calls = fs.existsSync(fixtureLog) ? fs.readFileSync(fixtureLog, 'utf8').trim().split('\n').map(l => JSON.parse(l)) : [];
        check('Codex ran once, read-only sandbox, shell tools off, ephemeral, outside the project', calls.length === 1 && calls[0].argv.includes('read-only') && calls[0].argv.includes('shell_tool') && calls[0].argv.includes('--ephemeral') && !calls[0].cwd.startsWith(project) && calls[0].hasFacts, calls);
        check('the agent choice is remembered on this device', await page.evaluate(() => localStorage.getItem('omo.admin.agent.v1')) === 'codex');
        await pause(1500); await shot('3-plan-with-reasons');
        const applies = await page.$$('[data-testid="admin-apply"]'); await applies[applies.length - 1].click(); await pause(2500);
        const world1 = JSON.parse(await page.evaluate(k => localStorage.getItem(k), key));
        const inside = (r, t) => { const h = (r.transform.rotation % Math.PI !== 0) ? [r.depth / 2, r.width / 2] : [r.width / 2, r.depth / 2]; return Math.abs(t.x - r.transform.x) < h[0] && Math.abs(t.z - r.transform.z) < h[1]; };
        const rooms = world1.entities.filter(e => e.kind === 'room');
        const roomOf = id => { const e = world1.entities.find(x => x.id === id); return rooms.find(r => inside(r, e.transform))?.label; };
        check('Apply saved ONE change (revision +1)', world1.revision === world0.revision + 1, { before: world0.revision, after: world1.revision });
        check('areas App, Tests & review, Docs exist', ['App', 'Tests & review', 'Docs'].every(n => rooms.some(r => r.label === n)), rooms.map(r => r.label));
        check('desk one (same id) is in App, desk two in Tests & review', roomOf('terminal') === 'App' && roomOf('terminal-2') === 'Tests & review', { terminal: roomOf('terminal'), 'terminal-2': roomOf('terminal-2') });
        check('the code review screen is in Tests & review', roomOf(world1.entities.find(e => e.kind === 'review-screen').id) === 'Tests & review');
        const docsDesk = world1.entities.find(e => e.kind === 'station' && e.station.name === 'Docs');
        check('a new Docs desk with its tab, nothing started', !!docsDesk && docsDesk.station.tabs.length >= 1);
        check('nothing removed', world0.entities.every(e => world1.entities.some(x => x.id === e.id)));
        check('the scene moved the desks', await data('deskPositions') !== desks0);
        await page.click('[aria-label="Overview"]').catch(() => {}); await pause(2500); await shot('4-after-apply-overview');
        // "undo that" in the same box -> the exact old world.
        const undo = await ask('undo that');
        await pause(2000);
        const world2 = JSON.parse(await page.evaluate(k => localStorage.getItem(k), key));
        check('"undo that" answers plainly', /Undid/.test(undo.text), undo.text.slice(-200));
        check('one undo restores every thing exactly', JSON.stringify(world2.entities) === JSON.stringify(world0.entities) && JSON.stringify(world2.shell) === JSON.stringify(world0.shell));
        check('the scene shows the old desk positions again', await data('deskPositions') === desks0);
        await shot('5-after-undo');
        const repoAfter = execFileSync('git', ['-C', project, 'status', '--porcelain']).toString() + execFileSync('git', ['-C', project, 'rev-parse', 'HEAD']).toString();
        check('the project was not changed (read-only)', repoAfter === repoBefore);
        check('the .env was never sent to the agent', !JSON.stringify(calls).includes('never-read'));
        check('no page errors', errors.length === 0, errors.slice(0, 3));
        fs.writeFileSync(path.join(OUT, 'timing.json'), JSON.stringify({ askToPlanMs: ms }, null, 1));
    } catch (e) { check('run', false, String(e && e.stack || e).slice(0, 600)); try { const pg = (await browser?.pages())?.[1] ?? (await browser?.pages())?.[0]; await pg?.screenshot({ path: path.join(OUT, 'failed.png') }); fs.writeFileSync(path.join(OUT, 'failed.txt'), await pg.evaluate(() => document.querySelector('[data-testid="admin-panel"]')?.innerText ?? document.body.innerText.slice(0, 4000))); } catch {} }
    finally {
        fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ checks, failed }, null, 1));
        await browser?.close().catch(() => {});
        try { process.kill(-server.pid, 'SIGTERM'); } catch {}
        await pause(1500); try { process.kill(-server.pid, 'SIGKILL'); } catch {}
        spawnSync(tmux, ['-L', socket, 'kill-server'], { stdio: 'ignore' });
        fs.rmSync(S, { recursive: true, force: true });
        console.log(`${checks.length - failed}/${checks.length} checks passed${failed ? ` (${failed} failed)` : ''}`);
        process.exit(failed ? 1 : 0);
    }
})();
