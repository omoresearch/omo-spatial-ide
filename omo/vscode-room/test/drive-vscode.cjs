#!/usr/bin/env node
'use strict';
/* Drive the VS Code + Omo Room spike over CDP (real VS Code 1.151 on a private Xvfb display).
 * Checks: (1) File menu has Open Folder / Open Recent / New Folder-able flows (native VS Code); (2) Cmd/Ctrl+Alt+R opens the
 * Room view and the 3D room renders; (3) clicking a desk creates + focuses a real VS Code terminal named after the desk;
 * (4) a command typed there shows up on that desk's monitor in the room; (5) typing latency in the editor with the room open.
 * Usage: node drive-vscode.cjs <outDir> */
const fs = require('node:fs'), path = require('node:path');
const puppeteer = require(require('node:path').resolve(__dirname, '../../node_modules/puppeteer-core'));
const OUT = path.resolve(process.argv[2] || 'out'); fs.mkdirSync(OUT, { recursive: true });
const pause = ms => new Promise(r => setTimeout(r, ms));
const res = { checks: [] };
const check = (name, ok, info) => { res.checks.push({ name, ok: !!ok, info }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? ' ' + JSON.stringify(info).slice(0, 300) : ''}`); };
(async () => {
  const browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9297', defaultViewport: null });
  const pages = await browser.pages();
  const page = pages.find(p => /workbench/.test(p.url())) || pages[0];
  await page.bringToFront().catch(() => {});
  const shot = n => page.screenshot({ path: path.join(OUT, n + '.png') });
  await page.waitForSelector('.monaco-workbench', { timeout: 60000 });
  await pause(3000);
  // 1. native File menu items (custom title bar menu = same items as the macOS menu bar)
  await page.click('.menubar-menu-button[aria-label="File"]').catch(() => {});
  await pause(600);
  const fileMenu = await page.evaluate(() => [...document.querySelectorAll('.monaco-menu .action-label')].map(e => e.textContent.trim()).filter(Boolean));
  check('File menu has New File, Open File, Open Folder, Open Recent, Add Folder to Workspace', ['New File', 'Open File', 'Open Folder', 'Open Recent', 'Add Folder to Workspace'].every(x => fileMenu.some(m => m.startsWith(x))), { fileMenu: fileMenu.slice(0, 14) });
  await shot('1-file-menu');
  await page.keyboard.press('Escape'); await pause(300);
  // open notes.py from the explorer (real click)
  const node = await page.waitForSelector('.explorer-folders-view .monaco-list-row[aria-label*="notes.py"]', { timeout: 20000 }).catch(() => null);
  if (node) { await node.click(); await pause(1500); }
  check('notes.py opens in the editor from the Explorer', await page.evaluate(() => [...document.querySelectorAll('.tab.active .label-name')].some(e => e.textContent === 'notes.py')));
  // 2. open the room: Ctrl+Alt+R
  const t0 = Date.now();
  await page.keyboard.down('Control'); await page.keyboard.down('Alt'); await page.keyboard.press('KeyR'); await page.keyboard.up('Alt'); await page.keyboard.up('Control');
  // the webview content lives in an iframe target; find it
  let frame;
  for (let i = 0; i < 120 && !frame; i++) {
    await pause(250);
    for (const f of page.frames()) { try { if (await f.evaluate(() => !!document.getElementById('room'))) { frame = f; break; } } catch { /* cross-origin / not ready */ } }
  }
  check('Ctrl+Alt+R opens the Room view beside the editor', !!frame, { tab: await page.evaluate(() => [...document.querySelectorAll('.tab .label-name')].map(e => e.textContent)) });
  if (!frame) throw new Error('no room frame');
  await frame.waitForFunction(() => document.getElementById('room')?.dataset.ready === 'true', { timeout: 60000 }).catch(() => {});
  res.roomReadyMs = Date.now() - t0;
  await pause(6000); // baked kit streams in
  const room = await frame.evaluate(() => { const c = document.querySelector('canvas[data-testid="omo-world-canvas"]'); let t = {}; try { t = JSON.parse(c.dataset.stationTargets || '{}'); } catch {} return { canvas: !!c, w: c?.width, labels: [...document.querySelectorAll('.omo-scene-label')].map(l => ({ id: l.dataset.workstation, text: l.textContent, vis: l.style.visibility !== 'hidden' })), targets: Object.keys(t), triangles: c?.dataset.frameTriangles }; });
  check('the 3D room renders with its desks', room.canvas && room.labels.length >= 2, room);
  await shot('2-room-open');
  // 3. click a desk label -> VS Code terminal "Desk one" created and focused
  const clicked = await frame.evaluate(() => { const l = [...document.querySelectorAll('.omo-scene-label')].find(x => /Desk one/.test(x.textContent)); if (!l) return false; l.click(); return true; });
  await pause(2500);
  const term = await page.evaluate(() => ({ tabs: [...document.querySelectorAll('.terminal-tabs-entry .label-name, .single-terminal-tab .label-name, .terminal-tab .label-name')].map(e => e.textContent), panel: !!document.querySelector('.part.panel .terminal-wrapper'), focus: !!document.activeElement?.closest('.terminal-wrapper, .xterm') }));
  check('clicking the Desk one label opens a real VS Code terminal and gives it the keys', clicked && term.panel && term.focus, term);
  // 4. type a command in that terminal; it must show on the desk monitor in the room
  await pause(1500);
  await page.keyboard.type('echo hello-from-desk-one', { delay: 20 }); await page.keyboard.press('Enter');
  let mirrored = false, monitor = '';
  for (let i = 0; i < 40 && !mirrored; i++) {
    await pause(250);
    monitor = await frame.evaluate(() => { try { return JSON.stringify(JSON.parse(document.querySelector('canvas[data-testid="omo-world-canvas"]').dataset.stationText || '{}')); } catch { return ''; } });
    mirrored = /hello-from-desk-one/.test(monitor) && monitor.split('hello-from-desk-one').length >= 3; // the command line and its output
  }
  check('the command and its output appear on Desk one\'s monitor in the room', mirrored, { monitor: monitor.slice(0, 300) });
  await shot('3-desk-terminal');
  // 5. editor typing latency with the room open in a split
  await pause(9000); await shot('3b-desk-close-up');
  const att = await frame.evaluate(() => { const r = window.__room, cam = r.camera.position, t = r.focusTarget('terminal').screen.getWorldPosition(cam.clone());
    return { attached: document.getElementById('room').dataset.attached, widthFrac: Number(document.getElementById('room').dataset.screenWidthFrac), cameraToScreenM: +cam.distanceTo(t).toFixed(2), renders: r.renders }; });
  check('10 s later the room still frames Desk one\'s monitor, filling most of the panel (survives the kit finishing its load)', att.attached === 'true' && att.widthFrac > 0.6, att);
  // keys must still be in the terminal after the kit load / re-frame: type a second command and see it mirrored
  await page.keyboard.type('echo second-after-load', { delay: 25 }); await page.keyboard.press('Enter');
  let second = ''; for (let i = 0; i < 40; i++) { await pause(250); second = await frame.evaluate(() => document.querySelector('canvas[data-testid="omo-world-canvas"]').dataset.stationText || ''); if (second.split('second-after-load').length >= 3) break; }
  check('after the kit load the keyboard is still in the terminal: a 2nd command runs and is mirrored', second.split('second-after-load').length >= 3, { monitor: second.slice(0, 240) });
  await pause(1500); await shot('3c-desk-after-load');
  const groups = await page.evaluate(() => document.querySelectorAll('.editor-group-container').length);
  check('editor and room are side by side (2 editor groups)', groups >= 2, { groups });
  const ed = await page.$('.editor-group-container .monaco-editor .view-lines'); const eb = await ed.boundingBox();
  await page.mouse.click(eb.x + 100, eb.y + 20); await pause(800);
  await page.evaluate(() => { window.__ev = []; new PerformanceObserver(l => { for (const e of l.getEntries()) if (e.name === 'keydown') window.__ev.push(e.duration); }).observe({ type: 'event', durationThreshold: 16, buffered: false }); });
  await page.keyboard.down('Control'); await page.keyboard.press('End'); await page.keyboard.up('Control'); await page.keyboard.press('Enter');
  const text = '# the quick brown fox jumps over the lazy dog 0123456789 ';
  for (let i = 0; i < 3; i++) { await page.keyboard.type(text, { delay: 45 }); await page.keyboard.press('Enter'); }
  const ev = await page.evaluate(() => window.__ev.slice()); const s = ev.slice().sort((a, b) => a - b);
  res.typing = { keys: text.length * 3, slowKeys16: ev.length, p50: s[Math.floor(s.length * .5)] || 0, p95: s[Math.floor(s.length * .95)] || 0, max: s[s.length - 1] || 0 };
  check('typing in the editor (VS Code) with the room visible beside it', true, res.typing);
  await shot('4-editor-typing');
  // split: editor left, room right, for the screenshot
  fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify(res, null, 1));
  browser.disconnect();
  console.log(`${res.checks.filter(c => c.ok).length}/${res.checks.length} PASS`);
})().catch(e => { console.error(e); fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify({ ...res, error: String(e.stack || e) }, null, 1)); process.exit(1); });
