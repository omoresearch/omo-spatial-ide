/* SSH desks in the real app (Kaviru's go "3"). The desk console's machine panel: test a machine that refuses the key
 * (plain line), test a good one, save it for desk one; the desk re-opens THERE and its physical monitor shows output
 * typed on the other machine; switching back to "This computer" gives a local shell again.
 * CI: a fixture `ssh` (put on the app server's PATH by ci-e2e.cjs via OMO_TEST_SSH_FIXTURE) plays the other machine.
 * Live: OMO_SSH_DESK_TARGET=<alias> uses real ssh to a real second machine instead. */
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { openWorld, walkTo, clickStation, pause, CANVAS } = require('./world-test-driver.cjs');
const { DESK_ONE } = require('./world-navigation-targets.cjs');
const LIVE = process.env.OMO_SSH_DESK_TARGET;
const GOOD = LIVE || 'fixture-box', BAD = 'nobody@fixture-refuses';
const terminalLines = p => p.$eval(CANVAS, c => (c.dataset.terminalText || '').split('\n').map(l => l.trim()));
const panelOpen = async p => {
    if (!await p.$('[data-testid="runtime-machine"]')) await p.click('[data-testid="runtime-machine-toggle"]');
    await p.waitForSelector('[data-testid="runtime-machine"]', { timeout: 10000 });
};
(async () => {
    let w; const out = { checks: [] };
    const ok = (name, pass, detail) => { out.checks.push({ name, pass: !!pass, detail }); assert.ok(pass, `${name}: ${JSON.stringify(detail)}`); console.log(`PASS ${name}`); };
    try {
        w = await openWorld('ssh-desk'); const p = w.page;
        await walkTo(p, DESK_ONE.x, DESK_ONE.z);
        await clickStation(p, 'terminal');
        await p.waitForSelector('[data-testid="in-world-terminal-output"][data-ready="true"]', { timeout: 30000 });
        await p.keyboard.press('Escape');
        await p.waitForSelector('[data-testid="runtime-machine-toggle"]', { timeout: 15000 });
        ok('the desk console offers where this desk runs, default "This computer"', /This computer/.test(await p.$eval('[data-testid="runtime-machine-toggle"]', e => e.textContent)));
        await panelOpen(p);
        // A refused key: one plain line, nothing saved, desk unchanged.
        if (!LIVE) {
            await p.type('[data-testid="runtime-machine-target"]', BAD);
            await p.click('[data-testid="runtime-machine-test"]');
            await p.waitForSelector('[data-testid="runtime-machine-result"][data-kind="auth"]', { timeout: 20000 });
            const msg = await p.$eval('[data-testid="runtime-machine-result"]', e => e.textContent);
            ok('a refused key is one plain line that says how to fix it', /refused your SSH key\. Load it into the agent/.test(msg) && !msg.includes('\n'), msg);
            await p.$eval('[data-testid="runtime-machine-target"]', e => { e.value = ''; });
            await p.click('[data-testid="runtime-machine-target"]', { clickCount: 3 }); await p.keyboard.press('Backspace');
        }
        // A good machine: the test says what it found; save and use it for this desk.
        await p.type('[data-testid="runtime-machine-target"]', GOOD);
        await p.type('[data-testid="runtime-machine-label"]', LIVE ? 'Intel Mac' : 'Fixture box');
        const t0 = Date.now();
        await p.click('[data-testid="runtime-machine-test"]');
        await p.waitForSelector('[data-testid="runtime-machine-result"][data-kind="ok"]', { timeout: 30000 });
        out.testMs = Date.now() - t0;
        { const r = await p.$eval('[data-testid="runtime-machine-result"]', e => e.textContent); ok('Test connection reports the machine and its tools', /^Connected to .* in \d+\.\d s\./.test(r) && /tmux.*✓ · Python 3\.\d+ ✓/.test(r), r); }
        await shotIfLive(p, 'machine-test');
        const t1 = Date.now();
        await p.click('[data-testid="runtime-machine-save"]');
        await p.waitForFunction(label => (document.querySelector('[data-testid="runtime-status"]')?.textContent || '').includes(`on ${label}`), { timeout: 60000 }, LIVE ? 'Intel Mac' : 'Fixture box');
        out.switchToLiveMs = Date.now() - t1;
        ok('the desk re-opens on that machine (status line names it)', true, await p.$eval('[data-testid="runtime-status"]', e => e.textContent));
        // follow-you: Your machines lists the machine as awake, with this desk on it, through its desk helper.
        await panelOpen(p);
        const t2 = Date.now();
        await p.waitForSelector('[data-testid="your-machines"] li[data-state="awake"]:not([data-testid="your-machine-local"]) [data-testid^="shared-desk-"]', { timeout: 30000 });
        out.yourMachinesMs = Date.now() - t2;
        const ym = await p.$eval('[data-testid="your-machines"]', e => e.innerText);
        out.yourMachines = ym.replace(/\/(home|Users)\/[^\s]+/g, '<path>');
        ok('Your machines shows the machine awake with its desk helper and this desk on it', /awake/.test(ym) && /desk helper up/.test(ym) && /on this desk/.test(ym), ym);
        ok('the opt-in autostart is offered and off by default', await p.$eval('[data-testid="your-machine-autostart"]', e => e.checked === false && !e.disabled));
        await shotIfLive(p, 'your-machines');
        await p.click('[data-testid="runtime-machine-toggle"]');
        // Closing the machine panel resizes the world. Click only when the desk's place on the page has settled, or the
        // click lands where the screen was before (look7: that failed the suite three times).
        const place = () => p.$eval(CANVAS, c => { const r = c.getBoundingClientRect(), t = JSON.parse(c.dataset.stationTargets || '{}').terminal; return JSON.stringify([r.left, r.top, r.width, r.height, t?.x, t?.y].map(Math.round)); });
        for (let n = 0, same = 0, was = ''; same < 5 && n < 100; n++) { const now = await place(); same = now === was ? same + 1 : 0; was = now; await pause(120); }
        // Type on the physical monitor: output comes from the other machine.
        await clickStation(p, 'terminal');
        await p.waitForSelector('[data-testid="in-world-terminal-output"][data-ready="true"]', { timeout: 30000 });
        const marker = `ssh-desk-real-${process.pid}`;
        await p.keyboard.type(`echo ${marker}; echo "U=$(uname -s) H=$HOME"`); await p.keyboard.press('Enter');
        await p.waitForFunction(m => (document.querySelector('canvas[data-testid="omo-world-canvas"]').dataset.terminalText || '').split('\n').some(l => l.trim() === m), { timeout: 30000 }, marker);
        await pause(500);
        const lines = await terminalLines(p);
        const where = lines.find(l => /^U=\S+ H=\//.test(l)) || '';
        out.remoteLine = where;
        ok('typed on the desk monitor, the command ran on the other machine', LIVE ? /^U=Darwin H=\/Users\//.test(where) : /H=.*remote home/.test(where), where);
        await shotIfLive(p, 'remote-desk');
        // Back to this computer.
        await p.keyboard.press('Escape');
        await panelOpen(p);
        await p.select('[data-testid="runtime-machine-select"]', '');
        await p.waitForFunction(() => !/ · on /.test(document.querySelector('[data-testid="runtime-status"]')?.textContent || '') && /^Live/.test(document.querySelector('[data-testid="runtime-status"]')?.textContent || ''), { timeout: 30000 });
        ok('choosing "This computer" brings the local desk back', /This computer/.test(await p.$eval('[data-testid="runtime-machine-toggle"]', e => e.textContent)));
        out.pass = true;
        fs.writeFileSync(path.resolve(__dirname, `../../evidence/ssh-desk-real-app${LIVE ? '-live' : ''}.json`), JSON.stringify({ ...out, fixtureOnly: !LIVE, modelCalls: 0 }, null, 2).replace(/\/(home|Users)\/[^"]*?\/omo-sshdesk-[A-Za-z0-9]+\//g, '<scratch>/').replace(/H=\/(Users|home)\/[^" ]+/g, 'H=/$1/<me>'));
        console.log('PASS: SSH desk picker, kind errors, remote typing and switch back in the real app');
    } finally { if (w) await w.dispose(); }
})().catch(e => { console.error(e); process.exitCode = 1; });

async function shotIfLive(p, name) {
    if (process.env.OMO_SSH_DESK_SHOTS) await p.screenshot({ path: path.join(process.env.OMO_SSH_DESK_SHOTS, `${name}.png`) });
}
