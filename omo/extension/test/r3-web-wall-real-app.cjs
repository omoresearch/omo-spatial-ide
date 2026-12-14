/* r3 quit reason 6 (persona C): the web wall's address box opens a real page, and a page that does not load says why. Local fixture only. */
const assert = require('node:assert/strict'), http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const { ROOT, openWorld } = require('./world-test-driver.cjs');
(async () => {
    const server = http.createServer((req, res) => {
        if (req.url === '/missing') { res.statusCode = 404; res.end('nope'); return; }
        res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><title>R3 WALL OK</title><body style="background:#135ce0">ok</body>');
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    let w;
    const open = async (p, url) => {
        await p.$eval('[data-testid="web-address"]', e => { e.focus(); e.select(); });
        await p.keyboard.press('Backspace'); await p.type('[data-testid="web-address"]', url); await p.click('[data-testid="web-open"]');
    };
    try {
        w = await openWorld('r3-web'); const p = w.page;
        await p.click('[data-testid="station-web-controls"]'); await p.waitForSelector('[data-testid="web-address"]');
        // 1. a bad address is refused in the box, before anything loads
        await open(p, 'file:///etc/passwd');
        await p.waitForSelector('[data-testid="web-address-error"]', { timeout: 5000 });
        assert.match(await p.$eval('[data-testid="web-address-error"]', e => e.textContent), /not allowed/);
        console.log('PASS: a file: address is refused in the address box with the reason');
        // 2. a real page loads and shows its title
        await open(p, `${base}/`);
        await p.waitForFunction(() => document.querySelector('[data-testid="web-status"]')?.textContent === 'R3 WALL OK', { timeout: 30000 });
        assert.equal(await p.$('[data-testid="web-page-error"]'), null);
        console.log('PASS: the address box opens a real page (title shown)');
        // 3. HTTP 404 is shown, not called live
        await open(p, `${base}/missing`);
        await p.waitForSelector('[data-testid="web-page-error"]', { timeout: 30000 });
        assert.match(await p.$eval('[data-testid="web-page-error"]', e => e.textContent), /answered 404/);
        assert.equal(await p.$eval('[data-testid="web-status"]', e => e.textContent), 'Page did not load');
        console.log('PASS: a 404 page says "answered 404" and the status says the page did not load');
        // 4. nothing listening
        const dead = http.createServer(); await new Promise(r => dead.listen(0, '127.0.0.1', r)); const port = dead.address().port; await new Promise(r => dead.close(r));
        await open(p, `127.0.0.1:${port}`);
        await p.waitForFunction(port => (document.querySelector('[data-testid="web-page-error"]')?.textContent || '').includes(`Nothing is answering at 127.0.0.1:${port}`), { timeout: 30000 }, port);
        console.log('PASS: an address with no server says nothing is answering');
        fs.writeFileSync(path.join(ROOT, 'evidence/r3-web-wall-real-app.json'), JSON.stringify({ pass: true, checks: ['bad address refused', 'real page title', '404 shown', 'refused connection shown'] }, null, 2));
    } finally { if (w) await w.dispose(); await new Promise(r => server.close(r)); }
})().catch(e => { console.error(e); process.exitCode = 1; });
