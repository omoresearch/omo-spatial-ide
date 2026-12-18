#!/usr/bin/env node
/*
 * office-proof — the same-doorway shot from Harry's own Omo Office viewer (~/dev/omo-office, read-only).
 * Opens the already-running Office server VIEW-ONLY (no token: local /live/key refuses, so no desk shell is
 * attached, typed into or stopped), waits for the baked room, and screenshots the spawn doorway the IDE kit
 * arrival copies. Writes <outDir>/office-doorway.png + office-results.json (load ms, fps).
 * Usage: node scripts/office-viewer-shot.cjs [outDir] [officeUrl]  (default evidence/office-proof, http://127.0.0.1:4890/)
 */
'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const puppeteer = require(path.join(path.resolve(__dirname, '..'), 'node_modules', 'puppeteer-core'));
const OUT = path.resolve(process.argv[2] || path.join(path.resolve(__dirname, '..'), 'evidence', 'office-proof'));
const URL_ = process.argv[3] || process.env.OFFICE_URL || 'http://127.0.0.1:4890/';
(async () => {
    fs.mkdirSync(OUT, { recursive: true });
    const S = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'omo-officeview-'));
    const browser = await puppeteer.launch({ executablePath: '/opt/google/chrome/chrome', headless: true, protocolTimeout: 300000, userDataDir: path.join(S, 'chrome'),
        args: ['--no-sandbox', '--use-angle=gl-egl', '--enable-gpu', '--ignore-gpu-blocklist', '--window-size=1440,900', '--password-store=basic'], defaultViewport: { width: 1440, height: 900 } });
    const results = { url: URL_ };
    try {
        const page = await browser.newPage(); page.setDefaultTimeout(120000);
        const t0 = Date.now();
        await page.goto(URL_, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => !!window.__root, { timeout: 120000 });
        results.loadMs = Date.now() - t0;
        await new Promise(r => setTimeout(r, 4000));
        results.fps = await page.evaluate(ms => new Promise(res => { let n = 0; const t = performance.now(); const f = t2 => { n++; if (t2 - t < ms) requestAnimationFrame(f); else res(Math.round(n / ((t2 - t) / 1000))); }; requestAnimationFrame(f); }), 3000);
        await page.screenshot({ path: path.join(OUT, 'office-doorway.png') });
        results.shot = 'office-doorway.png';
        console.log(JSON.stringify(results));
    } catch (e) {
        results.error = String(e && e.stack || e).slice(0, 600);
        console.log(JSON.stringify(results)); process.exitCode = 1;
    } finally {
        fs.writeFileSync(path.join(OUT, 'office-results.json'), JSON.stringify(results, null, 1));
        await browser.close().catch(() => {});
    }
})();
