#!/usr/bin/env node
/*
 * r6: real-app check of the Omo desktop app (Electron shell + packaged server), driven through its REAL native menu.
 *   node scripts/desktop-real.cjs <unpacked desktop dir> <evidence dir>
 * Runs on its own Xvfb display with isolated HOME/data/tmux, dialog answers from env (OMO_DESKTOP_TEST=1):
 *   1. File > New Project… creates ~/Omo/hello-desk and opens it as the project (seated, editor up)
 *   2. File > New File (Cmd+N) opens an untitled editor
 *   3. File > New Folder… asks for a name (Theia's input) and creates the folder in the project
 *   4. File > Open Folder… (native dialog answer = a second project) switches the window to it
 *   5. Open Recent lists both projects
 * Writes <evidence>/desktop-real.json and a screenshot; exits non-zero on any failed step.
 */
'use strict';
const fs = require('node:fs'), path = require('node:path'), { spawn, spawnSync } = require('node:child_process');
const [appDir, evDir] = process.argv.slice(2).map(p => path.resolve(p));
const exe = path.join(appDir, 'omo-desktop');
if (!fs.existsSync(exe)) { console.error(`no omo-desktop in ${appDir}`); process.exit(2); }
fs.mkdirSync(evDir, { recursive: true });
const R = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'omo-desktop-real-'));
const home = path.join(R, 'home'), second = path.join(R, 'second-project');
fs.mkdirSync(path.join(home, 'Omo'), { recursive: true }); fs.mkdirSync(second); fs.writeFileSync(path.join(second, 'app.py'), 'print("second")\n');
const display = process.env.OMO_DESKTOP_DISPLAY || ':95';
const xvfb = spawn('Xvfb', [display, '-screen', '0', '1600x1000x24'], { stdio: 'ignore' });
const js = (name, expr, extra = {}) => ({ name, js: expr, until: true, timeout: 60000, ...extra });
const seated = `document.body.classList.contains('omo-seated') && !!document.querySelector('.monaco-editor')`;
const steps = [
    ['File', 'New Project…'],
    js('new project opened (title + explorer)', `document.title.includes('hello-desk') && [...document.querySelectorAll('.theia-TreeNodeSegment')].some(n => n.textContent.trim() === 'README.md')`),
    js('seated at the desk with an editor', seated),
    { wait: 2500 },
    { name: 'no trust prompt for the project Omo just made', js: `![...document.querySelectorAll('.dialogTitle, .dialogContent')].some(n => /trust the authors/i.test(n.textContent))`, until: true, timeout: 1000 },
    ['File', 'New File'],
    js('untitled editor opened', `[...document.querySelectorAll('.lm-TabBar-tabLabel')].some(t => /Untitled/.test(t.textContent))`),
    { js: `(() => { document.querySelector('#files')?.focus(); return true; })()`, name: 'focus explorer' },
    ['File', 'New Folder…'],
    js('new folder name box', `!!document.querySelector('.dialogBlock .dialogContent .theia-input')`),
    { js: `(() => { const i = document.querySelector('.dialogBlock .dialogContent .theia-input'); i.value = 'src'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`, name: 'type folder name', until: true, timeout: 2000 },
    { js: `(() => { const b = document.querySelector('.dialogBlock .dialogControl button.main'); b?.click(); return !!b; })()`, name: 'confirm folder', until: true, timeout: 2000 },
    js('folder src in the explorer', `[...document.querySelectorAll('.theia-TreeNodeSegment')].some(n => n.textContent.trim() === 'src')`),
    js('folder src on disk', `true`),
    // A folder from somewhere else is someone else's code: Theia asks about trust there (accept it, as a person would).
    { js: `(() => { new MutationObserver(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Yes, I trust the authors')?.click()).observe(document, { childList: true, subtree: true }); return true; })()`, name: 'answer trust prompts from here on', until: true, timeout: 1000 },
    ['File', 'Open Folder…'],
    js('second project opened', `document.title.includes('second-project')`, { timeout: 90000 }),
    { js: `(() => { new MutationObserver(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Yes, I trust the authors')?.click()).observe(document, { childList: true, subtree: true }); return true; })()`, name: 'answer trust prompts (new page)', until: true, timeout: 5000 },
    js('second project seated', seated, { timeout: 90000 }),
    { wait: 1500 }
];
const env = { ...process.env, HOME: home, DISPLAY: display, OMO_APP_NONINTERACTIVE: '1', OMO_APP_STATE_DIR: path.join(R, 'state'), OMO_APP_LOG_DIR: path.join(R, 'logs'),
    OMO_APP_WORKSPACE: path.join(home, 'Omo'), THEIA_CONFIG_DIR: path.join(R, 'theia'), OMO_SPATIAL_DATA: path.join(R, 'data'), OMO_SPATIAL_TMUX_SOCKET: `omo-desk-real-${process.pid}`,
    OMO_DESKTOP_USER_DATA: path.join(R, 'ud'), OMO_DESKTOP_TEST: '1', OMO_DESKTOP_TEST_NEW_PROJECT: path.join(home, 'Omo', 'hello-desk'), OMO_DESKTOP_TEST_OPEN: second, OMO_DESKTOP_TEST_UNLOAD: 'leave',
    OMO_DESKTOP_SELF_TEST: path.join(evDir, 'desktop-real.json'), OMO_DESKTOP_SELF_TEST_STEPS: JSON.stringify(steps), OMO_DESKTOP_SELF_TEST_SHOT: path.join(evDir, 'desktop-real.png'),
    OMO_DESKTOP_SELF_TEST_MENU: '1' };
setTimeout(() => {
    const t0 = Date.now();
    const r = spawnSync(exe, ['--no-sandbox', '--use-gl=angle', '--use-angle=gl-egl'], { env, cwd: appDir, timeout: 300000, encoding: 'utf8' });
    fs.writeFileSync(path.join(evDir, 'desktop-real-electron.log'), (r.stdout || '') + (r.stderr || ''));
    try { fs.copyFileSync(path.join(R, 'logs', 'omo.log'), path.join(evDir, 'desktop-real-server.log')); } catch { /* no log */ }
    let result = {}; try { result = JSON.parse(fs.readFileSync(env.OMO_DESKTOP_SELF_TEST, 'utf8')); } catch { /* none */ }
    const recentOk = (result.recentMenu || []).some(l => l.startsWith('hello-desk')) && (result.recentMenu || []).some(l => l.startsWith('second-project'));
    console.log(`${recentOk ? 'PASS' : 'FAIL'} File > Open Recent lists both projects: ${JSON.stringify(result.recentMenu)}`);
    const srcOk = fs.existsSync(path.join(home, 'Omo', 'hello-desk', 'src'));
    console.log(`${srcOk ? 'PASS' : 'FAIL'} New Folder created hello-desk/src on disk`);
    for (const s of result.steps || []) console.log(`${s.ok === false ? 'FAIL' : 'PASS'} ${s.click || s.js || JSON.stringify(s.step)}${s.ms !== undefined ? ` (${s.ms} ms)` : ''}${s.error ? ` ${s.error}` : ''}`);
    console.log(`desktop-real: ${result.ok ? 'PASS' : 'FAIL'} in ${((Date.now() - t0) / 1000).toFixed(1)} s, exit ${r.status}`);
    const left = spawnSync('pgrep', ['-f', R]).stdout?.toString().trim();
    if (left) console.log(`WARN processes left: ${left}`);
    spawnSync(process.env.OMO_SPATIAL_TMUX || 'tmux', ['-L', env.OMO_SPATIAL_TMUX_SOCKET, 'kill-server'], { stdio: 'ignore' });
    xvfb.kill();
    process.exitCode = result.ok && recentOk && srcOk && r.status === 0 ? 0 : 1;
    fs.rmSync(R, { recursive: true, force: true });
}, 800);
