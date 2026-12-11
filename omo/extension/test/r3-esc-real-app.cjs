/* r3 quit reason 1 (persona A): at a desk, Esc reaches the program (bash read, vi) and Ctrl+Shift+L walks away. Real shell, real keys. */
const assert = require('node:assert/strict'), path = require('node:path'), fs = require('node:fs'), os = require('node:os');
const { ROOT, openWorld, walkTo, clickStation, command, fileContents, CANVAS, pause } = require('./world-test-driver.cjs');
const { DESK_ONE } = require('./world-navigation-targets.cjs');
const lines = async p => (await p.$eval(CANVAS, e => e.dataset.terminalText || '')).split('\n').map(l => l.trim());
const waitLine = (p, want, ms = 20000) => p.waitForFunction(want => (document.querySelector('canvas[data-testid="omo-world-canvas"]').dataset.terminalText || '').split('\n').some(l => l.trim() === want), { timeout: ms }, want);
(async () => {
    let w; const out = fs.mkdtempSync(path.join(os.tmpdir(), 'omo-r3-esc-')); const file = path.join(out, 'vi-proof.txt');
    try {
        w = await openWorld('r3-esc'); const p = w.page;
        await p.evaluate(() => localStorage.removeItem('omo.escLeaves')); // the product default: Esc goes to the program
        await walkTo(p, DESK_ONE.x, DESK_ONE.z);
        // 1. A raw byte read: Esc must arrive as 0x1b.
        await command(p, 'terminal', "IFS= read -rsn1 k; printf 'GOT:%s\\n' \"$(printf %s \"$k\" | od -An -tx1 | tr -d ' ')\"");
        await pause(600);
        await p.keyboard.press('Escape');
        await waitLine(p, 'GOT:1b');
        assert.equal(await p.$eval(CANVAS, e => e.dataset.typing), 'true', 'Esc kept the keys on the desk');
        console.log('PASS: Esc at a desk reaches the program as 0x1b and keeps typing');
        // 2. vi: insert, Esc, :wq writes the file (persona A's git-commit trap).
        await p.keyboard.type(`vi -u NONE -N ${file}`); await p.keyboard.press('Enter'); await pause(1500);
        await p.keyboard.type('ihello-from-vi'); await pause(200); await p.keyboard.press('Escape'); await pause(300);
        await p.keyboard.type(':wq'); await p.keyboard.press('Enter');
        assert.equal((await fileContents(file)).trim(), 'hello-from-vi', 'vi left insert mode with Esc and :wq saved the file');
        console.log('PASS: vi insert -> Esc -> :wq saves the file (":wq" did not land in the text)');
        // 3. Ctrl+Shift+L leaves the desk and sends nothing.
        await command(p, 'terminal', "IFS= read -rsn1 -t 6 k && echo LEAKED || echo NOTHING-SENT");
        await pause(500);
        await p.keyboard.down('Control'); await p.keyboard.down('Shift'); await p.keyboard.press('KeyL'); await p.keyboard.up('Shift'); await p.keyboard.up('Control');
        await p.waitForFunction(() => document.querySelector('canvas[data-testid="omo-world-canvas"]').dataset.typing === 'false', { timeout: 5000 });
        await waitLine(p, 'NOTHING-SENT', 15000);
        assert.ok(!(await lines(p)).includes('LEAKED'));
        console.log('PASS: Ctrl+Shift+L walks away from the desk and sends no key to the shell');
        fs.writeFileSync(path.join(ROOT, 'evidence/r3-esc-real-app.json'), JSON.stringify({ pass: true, escByte: '1b', viSaved: true, leaveKey: 'Ctrl+Shift+L' }, null, 2));
    } finally { if (w) await w.dispose(); fs.rmSync(out, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
