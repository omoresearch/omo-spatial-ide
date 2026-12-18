#!/usr/bin/env node
/*
 * r6 M3: "at the desk it feels like VS Code". Real app, real keys (puppeteer keyboard), seated layout:
 * each VS Code key must do what it does in VS Code, the editor must look like VS Code's default (Dark Modern),
 * and nothing unexpected sits in the editor tab row.
 *   OMO_URL=http://127.0.0.1:<port> node scripts/vscode-feel-real.cjs <evidence dir>
 */
'use strict';
const fs = require('node:fs'), path = require('node:path');
const puppeteer = require(path.join(__dirname, '../node_modules/puppeteer-core'));
const URL = process.env.OMO_URL, EV = path.resolve(process.argv[2] || 'evidence/vscode-feel');
fs.mkdirSync(EV, { recursive: true });
const pause = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`); };
(async () => {
    const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || '/opt/google/chrome/chrome', headless: 'new',
        userDataDir: fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'vsfeel-')),
        args: ['--no-sandbox', '--password-store=basic', '--use-angle=swiftshader', '--window-size=1600,1000'], defaultViewport: { width: 1600, height: 1000 } });
    const page = await browser.newPage();
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.evaluateOnNewDocument(() => { new MutationObserver(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Yes, I trust the authors')?.click()).observe(document, { childList: true, subtree: true }); });
    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    const seatedCode = () => page.evaluate(() => { const cur = document.querySelector('#theia-main-content-panel .lm-TabBar-tab.lm-mod-current'); const ed = document.querySelector('#theia-main-content-panel .monaco-editor .view-lines'); return { current: cur?.textContent.trim() ?? '', editorShown: !!ed && ed.getBoundingClientRect().width > 100 }; });
    // A seated person sees code, on first open AND after a reload (the restored layout may have the World in front).
    for (const round of ['first open', 'after reload']) {
        if (round === 'after reload') await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => !document.querySelector('.theia-preload') && document.body.classList.contains('omo-seated'), { timeout: 90000, polling: 100 });
        await pause(4000);
        const sc = await seatedCode();
        check(`Seated (${round}): a code editor is in front, not the World`, sc.editorShown && sc.current !== 'World', JSON.stringify(sc));
    }
    await page.waitForFunction(() => document.querySelector('.monaco-editor .view-lines'), { timeout: 10000, polling: 100 }).catch(() => undefined);
    await pause(500);
    const ed = await page.$('.monaco-editor .view-lines'); const b = await ed.boundingBox();
    const focusEditor = async () => { await page.mouse.click(b.x + 200, b.y + 40); await pause(200); };
    const quickInput = () => page.evaluate(() => { const w = document.querySelector('.quick-input-widget'); const i = w?.querySelector('input'); return w && getComputedStyle(w).display !== 'none' ? (i?.value ?? '') : null; });
    const closeQuick = async () => { await page.keyboard.press('Escape'); await pause(250); };
    const combo = async (...keys) => { for (const k of keys.slice(0, -1)) await page.keyboard.down(k); await page.keyboard.press(keys[keys.length - 1]); for (const k of keys.slice(0, -1).reverse()) await page.keyboard.up(k); await pause(450); };
    // Expanded = the panel shows content, not only its activity bar strip (~48 px) as VS Code keeps it.
    const expanded = area => page.evaluate(a => { const el = document.querySelector(`#theia-${a}-content-panel`); if (!el || el.classList.contains('lm-mod-hidden') || el.classList.contains('theia-mod-collapsed')) return false; const r = el.getBoundingClientRect(); return a === 'bottom' ? r.height > 60 : r.width > 80; }, area);
    const activeIn = sel => page.evaluate(s => !!document.activeElement?.closest?.(s), sel);
    const visibleView = id => page.evaluate(i => { const el = document.getElementById(i); return !!el && el.offsetParent !== null && el.getBoundingClientRect().width > 40; }, id);

    await focusEditor(); await combo('Control', 'p'); check('Ctrl+P opens Go to File', (await quickInput()) === ''); await closeQuick();
    await focusEditor(); await combo('Control', 'Shift', 'P'); check('Ctrl+Shift+P opens the Command Palette', (await quickInput())?.startsWith('>')); await closeQuick();
    await focusEditor(); const leftBefore = await expanded('left'); await combo('Control', 'b'); const leftAfter = await expanded('left');
    check('Ctrl+B toggles the sidebar', leftBefore && !leftAfter, `before ${leftBefore} after ${leftAfter}`); await combo('Control', 'b'); check('Ctrl+B brings the sidebar back', await expanded('left'));
    await focusEditor(); const botBefore = await expanded('bottom'); await combo('Control', 'j'); const botAfter = await expanded('bottom');
    check('Ctrl+J toggles the panel', botBefore !== botAfter, `before ${botBefore} after ${botAfter}`); if (!(await expanded('bottom'))) await combo('Control', 'j');
    await focusEditor(); await combo('Control', 'Shift', 'E'); check('Ctrl+Shift+E shows the Explorer', await visibleView('files') && await activeIn('#files, .theia-Files, #explorer-view-container'));
    await focusEditor(); await combo('Control', 'Shift', 'F'); check('Ctrl+Shift+F opens Search', await visibleView('search-in-workspace'));
    await focusEditor(); await combo('Control', 'Shift', 'G'); check('Ctrl+Shift+G opens Source Control', await visibleView('scm-view-container') || await visibleView('scm-view'));
    await combo('Control', 'Shift', 'E'); await pause(300);
    await focusEditor(); await combo('Control', '`'); check('Ctrl+` puts the keys in the terminal', await activeIn('.terminal-container, .xterm'));
    await focusEditor(); await combo('Control', ','); check('Ctrl+, opens Settings', await page.evaluate(() => [...document.querySelectorAll('.lm-TabBar-tabLabel')].some(t => /Settings|Preferences/.test(t.textContent))));
    await page.evaluate(() => { const t = [...document.querySelectorAll('.lm-TabBar-tab')].find(t => /Settings|Preferences/.test(t.textContent)); t?.querySelector('.lm-TabBar-tabCloseIcon')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    await pause(300);
    // Look: VS Code's default dark theme, and no unexpected "World" document among the files while seated.
    const look = await page.evaluate(() => ({ theme: document.body.className.match(/theia-(dark|light|hc)/)?.[0], themeId: (window.localStorage.getItem('theme') || ''),
        bg: getComputedStyle(document.documentElement).getPropertyValue('--theia-editor-background').trim(),
        worldTab: (() => { const t = document.getElementById('shell-tab-omo-world'); return !!t && t.offsetParent !== null && t.getBoundingClientRect().width > 0; })(),
        tabs: [...document.querySelectorAll('#theia-main-content-panel .lm-TabBar-tab')].filter(t => t.offsetParent !== null).map(t => t.textContent.trim()) }));
    check('Editor colours are VS Code Dark Modern (#1f1f1f)', /^#1f1f1f$/i.test(look.bg), `editor.background ${look.bg}`);
    check('No "World" tab among the open files while seated', !look.worldTab, `tabs ${JSON.stringify(look.tabs)}`);
    check('Stand up stays one click away (status bar)', await page.evaluate(() => [...document.querySelectorAll('#theia-statusBar .element')].some(e => /Stand up/.test(e.textContent))));
    await page.screenshot({ path: path.join(EV, 'seated.png') });
    check('No page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
    fs.writeFileSync(path.join(EV, 'vscode-feel.json'), JSON.stringify({ url: URL, results, look, errors }, null, 1));
    await browser.close();
    const failed = results.filter(r => !r.ok).length;
    console.log(`vscode-feel: ${results.length - failed}/${results.length} PASS`);
    process.exitCode = failed ? 1 : 0;
})().catch(e => { console.error(e); process.exit(1); });
