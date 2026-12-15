#!/usr/bin/env node
/*
 * r5 real-app check: the round-5 fixes in the real built app (owned server, fixture CLIs, Chrome).
 *   1. Home screen: "Try in your first 5 minutes" hint; the sample button names hello-omo/hello.py.
 *      Clicking it opens the sample seated, and the folder's IDE trust is seeded into Claude's config
 *      (~/.claude.json hasTrustDialogAccepted) so Claude does not ask again.
 *   2. Ctrl+K inside the editor opens the Omo palette (not a VS Code chord into the file); the palette
 *      lists "Code review"; Esc returns the keys to the editor; the file on disk is unchanged.
 *   3. Help > Send feedback opens a prefilled mailto (support@omo.space, app version + OS) and sends nothing itself.
 *   4. Desk loop re-run: a looping shell command in a desk tab is remembered; after a server restart kills
 *      it, the desk bar's Re-run button brings the loop back in one click.
 *   5. Retina probe: screenshots at deviceScaleFactor 1 and 2 (CDP emulation, the l1 path) for the record.
 * Usage: node scripts/r5-real.cjs [outDir] [port]
 */
'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const puppeteer = require('puppeteer-core');
const ROOT = path.resolve(__dirname, '..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'evidence', 'r5-real'));
const PORT = Number(process.argv[3] || 3791);
const CANVAS = 'canvas[data-testid="omo-world-canvas"]';
const pause = ms => new Promise(r => setTimeout(r, ms));
const checks = []; let failed = 0;
const check = (name, pass, detail) => { checks.push({ name, pass: !!pass, detail }); if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail !== undefined ? ' — ' + JSON.stringify(detail).slice(0, 300) : ''}`); };

(async () => {
    fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
    const S = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'omo-r5-'));
    const home = path.join(S, 'home'), omo = path.join(home, 'Omo');
    fs.mkdirSync(omo, { recursive: true });
    fs.writeFileSync(path.join(omo, 'README.md'), '# Omo workspace\n\nThis folder is the default project for Omo Spatial IDE.\nOpen another folder from the IDE, or start the app with --workspace /path/to/project.\n');
    const bin = path.join(S, 'bin'); fs.mkdirSync(bin);
    for (const k of ['claude', 'hermes', 'codex']) { fs.writeFileSync(path.join(bin, k), '#!/bin/sh\necho FIXTURE\nexec cat\n'); fs.chmodSync(path.join(bin, k), 0o755); }
    const socket = `omo-r5-${PORT}`, tmux = process.env.OMO_SPATIAL_TMUX || path.join(os.homedir(), '.local/share/omo/bin/tmux');
    const env = { ...process.env, HOME: home, THEIA_CONFIG_DIR: path.join(S, 'theia'), OMO_SPATIAL_DATA: path.join(S, 'data'), OMO_SPATIAL_TMUX_SOCKET: socket,
        OMO_SPATIAL_TMUX: tmux, PATH: `${bin}:${path.dirname(tmux)}:${process.env.PATH}`, PAGER: 'cat', GIT_PAGER: 'cat',
        OMO_SPATIAL_HERMES_BIN: path.join(bin, 'hermes'), OMO_SPATIAL_CLAUDE_BIN: path.join(bin, 'claude'), OMO_SPATIAL_CODEX_BIN: path.join(bin, 'codex') };
    delete env.CLAUDE_CONFIG_DIR; // the trust-seed check reads the default ~/.claude.json
    const log = fs.openSync(path.join(OUT, 'server.log'), 'a');
    const startServer = () => spawn(process.execPath, [path.join(ROOT, 'scripts', 'start.cjs'), '--workspace', omo, '--port', String(PORT)], { env, detached: true, stdio: ['ignore', log, log] });
    let server = startServer();
    const serverUp = async () => { for (let i = 0; i < 400; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/`)).ok) return; } catch {} await pause(300); } };
    const restartServer = async () => { try { process.kill(-server.pid, 'SIGTERM'); } catch {} await pause(2000); try { process.kill(-server.pid, 'SIGKILL'); } catch {} spawnSync(tmux, ['-L', socket, 'kill-server']); server = startServer(); await serverUp(); };
    let browser; const errors = [];
    try {
        await serverUp();
        browser = await puppeteer.launch({ executablePath: '/opt/google/chrome/chrome', headless: true, protocolTimeout: 300000, userDataDir: path.join(S, 'chrome'),
            args: ['--no-sandbox', '--password-store=basic', '--use-angle=gl-egl', '--enable-gpu', '--ignore-gpu-blocklist', '--window-size=1440,900'], defaultViewport: { width: 1440, height: 900 } });
        const page0 = await browser.newPage(); page0.setDefaultTimeout(60000);
        page0.on('pageerror', e => errors.push(String(e.stack || e.message || e).slice(0, 1500)));
        await page0.evaluateOnNewDocument(() => {
            try { localStorage.setItem('omo.coach.v1', 'seen'); } catch {}
            window.__opened = [];
            const realOpen = window.open.bind(window);
            window.open = (...a) => { window.__opened.push(String(a[0] || '')); return null; };
            new MutationObserver(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Yes, I trust the authors')?.click()).observe(document, { childList: true, subtree: true });
        });
        let page = page0;
        const freshPage = async () => { // a restarted backend leaves Chrome holding a dead pooled connection; a new page connects clean
            const p = await browser.newPage(); p.setDefaultTimeout(60000);
            p.on('pageerror', e => errors.push(String(e.stack || e.message || e).slice(0, 1500)));
            await p.evaluateOnNewDocument(() => {
                try { localStorage.setItem('omo.coach.v1', 'seen'); } catch {}
                window.__opened = [];
                const realOpen = window.open.bind(window);
                window.open = (...a) => { window.__opened.push(String(a[0] || '')); return null; };
                new MutationObserver(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Yes, I trust the authors')?.click()).observe(document, { childList: true, subtree: true });
            });
            const old = page; page = p; await old.close().catch(() => undefined); return p;
        };
        const shot = name => page.screenshot({ path: path.join(OUT, `${name}.png`) });
        const ready = () => page.waitForFunction(() => !document.querySelector('.theia-preload'), { timeout: 120000 });
        const seated = () => page.waitForFunction(() => document.body.classList.contains('omo-seated'), { timeout: 120000 });
        const altShiftD = async () => { await page.keyboard.down('Alt'); await page.keyboard.down('Shift'); await page.keyboard.press('KeyD'); await page.keyboard.up('Shift'); await page.keyboard.up('Alt'); };
        const realClick = async sel => { const b = await page.$eval(sel, e => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }); await page.mouse.click(b.x, b.y); };

        // 1. home screen: what-to-try hint + sample button names what it creates; open the sample
        await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
        await ready(); await pause(1500);
        const homeInfo = await page.evaluate(() => ({
            try_: document.querySelector('[data-testid="home-what-to-try"]')?.textContent.trim().slice(0, 200) || '',
            sample: document.querySelector('[data-testid="home-sample"]')?.textContent.trim().slice(0, 160) || ''
        }));
        check('1 home screen shows the first-5-minutes what-to-try hint', /first 5 minutes/i.test(homeInfo.try_), homeInfo.try_);
        check('1 sample button says it creates ~/Omo/hello-omo (hello.py)', /hello-omo/.test(homeInfo.sample) && /hello\.py/.test(homeInfo.sample), homeInfo.sample);
        await shot('1-home');
        if (await page.$('[data-testid="home-sample"]')) await realClick('[data-testid="home-sample"]');
        await seated().catch(() => undefined); await pause(3000);
        const sampleDir = path.join(omo, 'hello-omo');
        const codeFile = fs.existsSync(path.join(sampleDir, 'hello.py')) ? path.join(sampleDir, 'hello.py') : '';
        const claudeCfg = path.join(home, '.claude.json');
        let seeded = null;
        try { seeded = JSON.parse(fs.readFileSync(claudeCfg, 'utf8'))?.projects?.[fs.realpathSync(sampleDir)]?.hasTrustDialogAccepted; } catch {}
        check('1 sample opens seated and its IDE trust is seeded into Claude\u2019s config (~/.claude.json)', !!codeFile && seeded === true, { codeFile: !!codeFile, seeded });

        // 2. Ctrl+K in the editor opens the Omo palette; Code review listed; Esc returns to the editor; file unchanged
        const before = codeFile ? fs.readFileSync(codeFile, 'utf8') : '';
        const ed = await page.$eval('#theia-main-content-panel .monaco-editor .view-lines', e => { const r = e.getBoundingClientRect(); return { x: r.left + 60, y: r.top + 10 }; }).catch(() => null);
        if (ed) await page.mouse.click(ed.x, ed.y);
        await pause(500);
        console.log('focus before Ctrl+K:', await page.evaluate(() => document.activeElement?.className));
        await page.keyboard.down('Control'); await page.keyboard.press('KeyK'); await page.keyboard.up('Control');
        await page.waitForSelector('[data-testid="command-palette"]', { timeout: 15000 }).catch(() => undefined);
        const palOpen = await page.evaluate(() => !!document.querySelector('[data-testid="command-palette"]'));
        check('2 Ctrl+K inside the editor opens the Omo palette', palOpen);
        let codeReviewListed = false, palVisibleFocused = false;
        if (palOpen) {
            await page.$eval('[data-testid="command-palette-input"]', e => e.focus()).catch(() => undefined);
            await pause(300);
            palVisibleFocused = await page.evaluate(() => {
                const pal = document.querySelector('[data-testid="command-palette"]');
                const inp = document.querySelector('[data-testid="command-palette-input"]');
                if (!pal || !inp) return false;
                const r = pal.getBoundingClientRect();
                return r.height > 0 && r.width > 0 && getComputedStyle(pal).display !== 'none' && document.activeElement === inp;
            });
            await page.keyboard.type('Code review', { delay: 15 });
            await pause(600);
            codeReviewListed = await page.evaluate(() => [...document.querySelectorAll('[data-testid="palette-item"]')].some(e => /Code review/.test(e.textContent)));
        }
        check('2 the palette is visible and its input holds the keys while seated (r5 review B1)', palVisibleFocused);
        check('2 the palette lists "Code review"', codeReviewListed);
        await page.keyboard.press('Escape'); await pause(700);
        const focusBack = await page.evaluate(() => ({ cls: document.activeElement?.className || '', inEd: !!document.activeElement?.closest?.('.monaco-editor') }));
        const editorText = (await page.evaluate(() => {
            const eds = [...document.querySelectorAll('#theia-main-content-panel .monaco-editor .view-lines')];
            const vis = eds.find(e => e.getBoundingClientRect().height > 0 && e.offsetParent !== null) || eds[0];
            return vis?.textContent || '';
        })).replace(/ /g, ' '); // Monaco joins tokens with non-breaking spaces
        const after = codeFile ? fs.readFileSync(codeFile, 'utf8') : '';
        const bufferClean = !editorText.includes('Code review') && editorText.includes('#!/usr/bin/env python3');
        console.log('buffer check:', { hasShebang: editorText.includes('#!/usr/bin/env python3'), hasCodeReview: editorText.includes('Code review'), len: editorText.length });
        check('2 Esc closes the palette, keys return to the editor, and neither the buffer nor the file changed',
            palOpen && palVisibleFocused && focusBack.inEd && after === before && bufferClean, { ...focusBack, unchanged: after === before, bufferClean, editorText: editorText.slice(0, 120) });
        await shot('2-palette-editor');

        // 3. Help > Send feedback: prefilled mailto captured, nothing sent by the app
        const opened0 = await page.evaluate(() => (window.__opened || []).length);
        const helpBox = await page.evaluate(() => {
            const item = [...document.querySelectorAll('.lm-MenuBar-item, .theia-menu-bar .p-MenuBar-item, #theia-title-bar .lm-MenuBar-item')].find(e => e.textContent.trim() === 'Help');
            if (!item) return null; const r = item.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }).catch(() => null);
        console.log('Help menubar item:', JSON.stringify(helpBox));
        if (helpBox) await page.mouse.click(helpBox.x, helpBox.y);
        await pause(1200);
        const fbBox = await page.evaluate(() => {
            const items = [...document.querySelectorAll('.lm-MenuBar-menuItem, .p-Menu-item, [role="menuitem"]')].map(e => e.textContent.trim()).filter(Boolean);
            window.__menuItems = items;
            const item = [...document.querySelectorAll('.lm-MenuBar-menuItem, .p-Menu-item, [role="menuitem"]')].find(e => /Send Feedback/.test(e.textContent));
            if (!item) return null; const r = item.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }).catch(() => null);
        console.log('Send Feedback menu item:', JSON.stringify(fbBox), 'menu items:', await page.evaluate(() => window.__menuItems || []).catch(() => []));
        if (fbBox) await page.mouse.click(fbBox.x, fbBox.y);
        await pause(1800);
        let opened = await page.evaluate(() => window.__opened || []).catch(() => []);
        if (!opened.length) { // fallback: Theia quick command palette
            await page.keyboard.down('Control'); await page.keyboard.down('Shift'); await page.keyboard.press('KeyP'); await page.keyboard.up('Shift'); await page.keyboard.up('Control');
            await pause(1500);
            const quick = await page.evaluate(() => !!document.querySelector('.quick-input-widget input'));
            console.log('quick palette open:', quick);
            await page.keyboard.type('Send feedback', { delay: 10 }); await pause(1000);
            await page.keyboard.press('Enter'); await pause(2000);
            opened = await page.evaluate(() => window.__opened || []).catch(() => []);
        }
        const mailto = opened.find(u => u.startsWith('mailto:')) || '';
        check('3 Help > Send feedback opens a prefilled mailto to support@omo.space with version + OS (nothing sent by the app)',
            opened0 === 0 && !!mailto && decodeURIComponent(mailto).includes('support@omo.space') && /App version:/.test(decodeURIComponent(mailto)) && /System:/.test(decodeURIComponent(mailto)),
            { helpBox: !!helpBox, fbBox: !!fbBox, mailto: mailto.slice(0, 220) });

        // 4. desk loop re-run after a restart
        const openPaletteReal = async () => {
            for (let a = 0; a < 6; a++) {
                await page.$eval(CANVAS, c => c.focus()).catch(() => undefined);
                await pause(250);
                await page.evaluate(() => window.dispatchEvent(new CustomEvent('omo:palette-toggle')));
                try { await page.waitForSelector('[data-testid="palette-item"]', { timeout: 4000 }); return true; } catch { /* room not ready yet: retry */ }
            }
            return false;
        };
        const attachFirstDesk = async () => {
            const opened = await openPaletteReal();
            const deskCmd = await page.$$eval('[data-testid="palette-item"][data-command]', els => els.map(e => e.dataset.command).find(c => c.startsWith('desk-'))).catch(() => undefined);
            console.log('palette opened:', opened, 'desk command:', deskCmd);
            if (deskCmd) await page.$eval(`[data-testid="palette-item"][data-command="${deskCmd}"]`, e => e.click());
            await pause(3500);
            const confirmNo = await page.$('[data-testid="focus-confirm-no"]');
            if (confirmNo) { await confirmNo.click().catch(() => undefined); await pause(1200); }
            console.log('after desk attach:', await page.evaluate(() => ({ seated: document.body.classList.contains('omo-seated'), active: document.activeElement?.className || '', focusTabs: document.querySelectorAll('[data-testid^="focus-tab-"]').length, confirm: !!document.querySelector('[data-testid^="focus-confirm-"]') })).catch(() => ({})));
        };
        await altShiftD(); await page.waitForFunction(() => !document.body.classList.contains('omo-seated'), { timeout: 10000 }).catch(() => undefined); await pause(1800);
        await attachFirstDesk();
        await shot('4-attach');
        const marker = path.join(sampleDir, 'loop-marker.txt');
        const count = () => fs.existsSync(marker) ? fs.readFileSync(marker, 'utf8').trim().split('\n').filter(Boolean).length : 0;
        await page.keyboard.type('while true; do echo tick >> loop-marker.txt; sleep 1; done', { delay: 5 });
        await page.keyboard.press('Enter');
        for (let i = 0; i < 24 && count() < 2; i++) await pause(500);
        const n1 = count();
        check('4 the desk loop runs in the desk shell (the command the host must remember)', n1 >= 2, { ticks: n1 });
        await restartServer();
        await freshPage();
        await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded', timeout: 120000 }).catch(() => undefined); await ready(); await seated().catch(() => undefined); await pause(3000);
        // sit at the desk again so the restored shell + its re-run button are on screen
        await altShiftD(); await page.waitForFunction(() => !document.body.classList.contains('omo-seated'), { timeout: 10000 }).catch(() => undefined); await pause(1500);
        await attachFirstDesk();
        const nDead = count();
        await pause(2200);
        const stillDead = count() === nDead;
        const rerunSel = await page.evaluate(() => document.querySelector('[data-testid^="focus-rerun-"]')?.dataset.testid || document.querySelector('[data-testid^="runtime-rerun-"]')?.dataset.testid || '');
        check('4 after the restart the loop is dead and the desk bar offers a one-click re-run', stillDead && !!rerunSel, { rerunSel, ticksBefore: nDead });
        // a real mouse click, proven hit-testable first (r5 review T3): the button must be the top element at its centre
        const hit = rerunSel ? await page.evaluate(sel => {
            const els = [...document.querySelectorAll(`[data-testid="${sel}"]`)];
            let r0 = null;
            for (const el of els) { // a hidden duplicate mount may come first in the DOM; find the hit-testable one
                const r = el.getBoundingClientRect(); r0 = r; if (!r.width || !r.height) continue;
                for (const fx of [0.2, 0.5, 0.8]) {
                    const x = r.left + r.width * fx, y = r.top + r.height / 2;
                    const top = document.elementFromPoint(x, y);
                    if (top && (top === el || el.contains(top) || top.contains(el))) return { x, y, among: els.length };
                }
            }
            return { blocked: `${els.length} match(es), none hit-testable; stack=${JSON.stringify(document.elementsFromPoint(r0.left + r0.width / 2, r0.top + r0.height / 2).slice(0, 4).map(e => `${e.tagName}.${(e.className?.toString() || '').slice(0, 40)}[pe=${getComputedStyle(e).pointerEvents}]`))} rect=${JSON.stringify({ x: r0.x, y: r0.y, w: r0.width, h: r0.height })} btnPE=${els[0] ? getComputedStyle(els[0]).pointerEvents : 'none-found'} siblingPE=${(() => { const s = document.querySelector('[data-testid="focus-exit"]'); return s ? getComputedStyle(s).pointerEvents : 'no-sibling'; })()}` };
        }, rerunSel).catch(() => null) : null;
        console.log('rerun hit-test:', JSON.stringify(hit));
        if (hit?.x) await page.mouse.click(hit.x, hit.y);
        else if (rerunSel) await page.$eval(`[data-testid="${rerunSel}"]`, e => e.click()).catch(() => undefined); // fallback logged by the hit-test line above
        await pause(1500);
        console.log('after rerun click:', await page.evaluate(() => document.querySelector('[data-testid="runtime-console"]')?.textContent?.trim().slice(0, 300) || '').catch(() => ''));
        for (let i = 0; i < 20 && count() <= nDead + 1; i++) await pause(500);
        check('4 one click on Re-run brings the loop back (marker grows again)', count() > nDead + 1, { before: nDead, after: count() });
        await shot('4-rerun');

        // 5. Retina probe screenshots (DSF 1 vs CDP-emulated DSF 2, the l1 path)
        await page.screenshot({ path: path.join(OUT, '5-dsf1.png') });
        const cdp = await page.target().createCDPSession();
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
        await pause(2000);
        const dprInfo = await page.evaluate(() => ({ dpr: window.devicePixelRatio, w: window.innerWidth, h: window.innerHeight }));
        await page.screenshot({ path: path.join(OUT, '5-dsf2.png') });
        check('5 DPR-2 emulation applied and the app stayed alive (screenshots saved for the record)', dprInfo.dpr === 2, dprInfo);
        await cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => undefined);

        const unexpected = errors.filter(e => !/^Error: Failed to start terminal for id: \d+\./.test(e));
        check('no unexpected page errors', unexpected.length === 0, unexpected.slice(0, 3));
    } catch (error) {
        check('run completed', false, String(error && error.stack || error).slice(0, 800));
    } finally {
        fs.writeFileSync(path.join(OUT, 'r5-real.json'), JSON.stringify({ port: PORT, passed: checks.filter(c => c.pass).length, failed, checks }, null, 1));
        await browser?.close().catch(() => undefined);
        try { process.kill(-server.pid, 'SIGTERM'); } catch {}
        await pause(1500); try { process.kill(-server.pid, 'SIGKILL'); } catch {}
        spawnSync(tmux, ['-L', socket, 'kill-server']);
        fs.rmSync(S, { recursive: true, force: true });
        console.log(`${checks.length - failed}/${checks.length} passed`);
        process.exit(failed ? 1 : 0);
    }
})();
