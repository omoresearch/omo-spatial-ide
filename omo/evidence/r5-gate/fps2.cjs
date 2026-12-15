#!/usr/bin/env node
/* r5 re-measure: world fps (still + walking) sampled in-page via rAF, GPU Chrome, same script on both builds.
 * Usage: OMO_TREE=/path/to/omo node evidence/r5-gate/fps2.cjs <outDir> <port> <label> */
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const puppeteer = require('puppeteer-core');
const ROOT = process.env.OMO_TREE || path.resolve(__dirname, '../..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'evidence', 'r5-gate'));
const PORT = Number(process.argv[3] || 3843);
const LABEL = process.argv[4] || 'r5';
const pause = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });
const CANVAS = 'canvas[data-testid="omo-world-canvas"]';
(async () => {
    const S = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'omo-r5-fps2-'));
    const home = path.join(S, 'home'), project = path.join(home, 'code', 'tiny-notes');
    fs.mkdirSync(project, { recursive: true });
    fs.writeFileSync(path.join(project, 'README.md'), '# tiny-notes\n');
    fs.writeFileSync(path.join(project, 'notes.py'), 'print("notes")\n');
    execFileSync('git', ['-C', project, 'init', '-q']); execFileSync('git', ['-C', project, 'add', '.']);
    execFileSync('git', ['-C', project, '-c', 'user.name=Omo', '-c', 'user.email=t@omo.local', 'commit', '-qm', 'first']);
    const bin = path.join(S, 'bin'); fs.mkdirSync(bin);
    for (const k of ['claude', 'hermes', 'codex']) { fs.writeFileSync(path.join(bin, k), '#!/bin/sh\necho FIXTURE\nexec cat\n'); fs.chmodSync(path.join(bin, k), 0o755); }
    const socket = `omo-r5fps2-${PORT}`, tmux = process.env.OMO_SPATIAL_TMUX || path.join(os.homedir(), '.local/share/omo/bin/tmux');
    const env = { ...process.env, HOME: home, THEIA_CONFIG_DIR: path.join(S, 'theia'), OMO_SPATIAL_DATA: path.join(S, 'data'), OMO_SPATIAL_TMUX_SOCKET: socket,
        OMO_SPATIAL_TMUX: tmux, PATH: `${bin}:${path.dirname(tmux)}:${process.env.PATH}`, PAGER: 'cat', GIT_PAGER: 'cat',
        OMO_SPATIAL_HERMES_BIN: path.join(bin, 'hermes'), OMO_SPATIAL_CLAUDE_BIN: path.join(bin, 'claude'), OMO_SPATIAL_CODEX_BIN: path.join(bin, 'codex') };
    delete env.CLAUDE_CONFIG_DIR;
    const log = fs.openSync(path.join(OUT, `fps2-${LABEL}-server.log`), 'a');
    const server = spawn(process.execPath, [path.join(ROOT, 'scripts/start.cjs'), '--workspace', project, '--port', String(PORT)], { env, detached: true, stdio: ['ignore', log, log] });
    let browser;
    try {
        for (let i = 0; i < 400; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) break; } catch {} await pause(300); }
        browser = await puppeteer.launch({ executablePath: '/opt/google/chrome/chrome', headless: true, protocolTimeout: 300000, userDataDir: path.join(S, 'chrome'),
            args: ['--no-sandbox', '--password-store=basic', '--use-angle=gl-egl', '--enable-gpu', '--ignore-gpu-blocklist', '--window-size=1440,900'], defaultViewport: { width: 1440, height: 900 } });
        const page = await browser.newPage(); page.setDefaultTimeout(60000);
        await page.evaluateOnNewDocument(() => {
            try { localStorage.setItem('omo.coach.v1', 'seen'); } catch {}
            new MutationObserver(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Yes, I trust the authors')?.click()).observe(document, { childList: true, subtree: true });
        });
        await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => !document.querySelector('.theia-preload'), { timeout: 120000 });
        await page.waitForFunction(() => document.body.classList.contains('omo-seated'), { timeout: 120000 }).catch(() => undefined);
        await page.keyboard.down('Alt'); await page.keyboard.down('Shift'); await page.keyboard.press('KeyD'); await page.keyboard.up('Shift'); await page.keyboard.up('Alt');
        await page.waitForFunction(() => !document.body.classList.contains('omo-seated'), { timeout: 30000 }).catch(() => undefined);
        await pause(3000);
        const sample = async (seconds, walk) => page.evaluate(async ({ seconds, walk }) => {
            const frames = [];
            await new Promise(res => {
                let last = performance.now(); const end = last + seconds * 1000;
                const tick = t => { frames.push(t - last); last = t; if (t < end) requestAnimationFrame(tick); else res(); };
                requestAnimationFrame(tick);
            });
            frames.shift();
            const sorted = [...frames].sort((a, b) => a - b);
            return { fps: +(1000 / (frames.reduce((s, f) => s + f, 0) / frames.length)).toFixed(1), worstMs: +Math.max(...frames).toFixed(1), p95Ms: +sorted[Math.floor(sorted.length * 0.95)].toFixed(1), frames: frames.length, walk };
        }, { seconds, walk });
        const still = await sample(5, false);
        await page.$eval(CANVAS, c => c.focus()).catch(() => undefined);
        await page.keyboard.down('KeyW');
        const walking = await sample(5, true);
        await page.keyboard.up('KeyW');
        const pose = await page.$eval(CANVAS, c => c.dataset.playerPose).catch(() => '');
        const out = { label: LABEL, tree: ROOT, port: PORT, still, walking, poseAfterWalk: pose };
        fs.writeFileSync(path.join(OUT, `fps2-${LABEL}.json`), JSON.stringify(out, null, 1));
        console.log(JSON.stringify(out));
    } finally {
        await browser?.close().catch(() => undefined);
        try { process.kill(-server.pid, 'SIGTERM'); } catch {}
        await pause(1200); try { process.kill(-server.pid, 'SIGKILL'); } catch {}
        spawnSync(tmux, ['-L', socket, 'kill-server']);
        fs.rmSync(S, { recursive: true, force: true });
    }
})();
