#!/usr/bin/env node
/* r5 re-measure: time to first edit on a fresh home screen (sample project -> editor -> type -> save),
 * scripted human pace (real mouse clicks, small delays), fresh app data per run. 3 runs, median.
 * Usage: node evidence/r5-gate/first-edit.cjs <outDir> <basePort> */
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const puppeteer = require('puppeteer-core');
const ROOT = path.resolve(__dirname, '../..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'evidence', 'r5-gate'));
const BASE = Number(process.argv[3] || 3831);
const pause = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

async function runOnce(i) {
    const PORT = BASE + i * 2;
    const S = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'omo-r5-fe-'));
    const home = path.join(S, 'home'), omo = path.join(home, 'Omo');
    fs.mkdirSync(omo, { recursive: true });
    fs.writeFileSync(path.join(omo, 'README.md'), '# Omo workspace\n\nThis folder is the default project for Omo Spatial IDE.\nOpen another folder from the IDE, or start the app with --workspace /path/to/project.\n');
    const bin = path.join(S, 'bin'); fs.mkdirSync(bin);
    for (const k of ['claude', 'hermes', 'codex']) { fs.writeFileSync(path.join(bin, k), '#!/bin/sh\necho FIXTURE\nexec cat\n'); fs.chmodSync(path.join(bin, k), 0o755); }
    const socket = `omo-r5fe-${PORT}`, tmux = process.env.OMO_SPATIAL_TMUX || path.join(os.homedir(), '.local/share/omo/bin/tmux');
    const env = { ...process.env, HOME: home, THEIA_CONFIG_DIR: path.join(S, 'theia'), OMO_SPATIAL_DATA: path.join(S, 'data'), OMO_SPATIAL_TMUX_SOCKET: socket,
        OMO_SPATIAL_TMUX: tmux, PATH: `${bin}:${path.dirname(tmux)}:${process.env.PATH}`, PAGER: 'cat', GIT_PAGER: 'cat',
        OMO_SPATIAL_HERMES_BIN: path.join(bin, 'hermes'), OMO_SPATIAL_CLAUDE_BIN: path.join(bin, 'claude'), OMO_SPATIAL_CODEX_BIN: path.join(bin, 'codex') };
    delete env.CLAUDE_CONFIG_DIR;
    const log = fs.openSync(path.join(OUT, `first-edit-${i}.log`), 'a');
    const server = spawn(process.execPath, [path.join(ROOT, 'scripts/start.cjs'), '--workspace', omo, '--port', String(PORT)], { env, detached: true, stdio: ['ignore', log, log] });
    let browser;
    try {
        for (let k = 0; k < 400; k++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) break; } catch {} await pause(300); }
        browser = await puppeteer.launch({ executablePath: '/opt/google/chrome/chrome', headless: true, protocolTimeout: 300000, userDataDir: path.join(S, 'chrome'),
            args: ['--no-sandbox', '--password-store=basic', '--use-angle=gl-egl', '--enable-gpu', '--ignore-gpu-blocklist', '--window-size=1440,900'], defaultViewport: { width: 1440, height: 900 } });
        const page = await browser.newPage(); page.setDefaultTimeout(60000);
        await page.evaluateOnNewDocument(() => {
            try { localStorage.setItem('omo.coach.v1', 'seen'); } catch {}
            new MutationObserver(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Yes, I trust the authors')?.click()).observe(document, { childList: true, subtree: true });
        });
        const t0 = Date.now();
        await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => !document.querySelector('.theia-preload'), { timeout: 120000 });
        const tHome = Date.now() - t0;
        await page.waitForSelector('[data-testid="home-sample"]', { timeout: 30000 });
        const b = await page.$eval('[data-testid="home-sample"]', e => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
        await pause(400); await page.mouse.click(b.x, b.y);
        await page.waitForFunction(() => document.body.classList.contains('omo-seated'), { timeout: 120000 });
        const tSeated = Date.now() - t0;
        await page.waitForSelector('#theia-main-content-panel .monaco-editor .view-lines', { timeout: 60000 });
        const ed = await page.$eval('#theia-main-content-panel .monaco-editor .view-lines', e => { const r = e.getBoundingClientRect(); return { x: r.left + 80, y: r.top + 12 }; });
        await pause(300); await page.mouse.click(ed.x, ed.y);
        await page.keyboard.press('End');
        await page.keyboard.type('  # r5 first-edit probe', { delay: 20 });
        await page.keyboard.down('Control'); await page.keyboard.press('KeyS'); await page.keyboard.up('Control');
        await pause(800);
        const saved = await page.evaluate(() => !document.querySelector('.lm-TabBar-tab.mod-dirty, .theia-tab.is-dirty'));
        const file = path.join(omo, 'hello-omo', 'hello.py');
        const onDisk = fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes('r5 first-edit probe');
        const total = Date.now() - t0;
        const res = { run: i, port: PORT, homeMs: tHome, seatedMs: tSeated, firstEditSavedMs: total, saved, onDisk };
        console.log(JSON.stringify(res));
        return res;
    } finally {
        await browser?.close().catch(() => undefined);
        try { process.kill(-server.pid, 'SIGTERM'); } catch {}
        await pause(1200); try { process.kill(-server.pid, 'SIGKILL'); } catch {}
        spawnSync(tmux, ['-L', socket, 'kill-server']);
        fs.rmSync(S, { recursive: true, force: true });
    }
}

(async () => {
    const runs = [];
    for (let i = 0; i < 3; i++) runs.push(await runOnce(i));
    const sorted = runs.map(r => r.firstEditSavedMs).sort((a, b) => a - b);
    const out = { runs, medianMs: sorted[1], medianS: +(sorted[1] / 1000).toFixed(1) };
    fs.writeFileSync(path.join(OUT, 'first-edit.json'), JSON.stringify(out, null, 1));
    console.log('median first-edit saved:', out.medianS, 's');
})();
