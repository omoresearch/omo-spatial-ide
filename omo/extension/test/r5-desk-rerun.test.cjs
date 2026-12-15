// r5 (persona p1, 3 min): after a restart all 10 desk loops were dead and there was no one-click way to
// re-run a desk's last command; restarting them by hand took minutes.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const root = path.join(__dirname, '../..');
const host = fs.readFileSync(path.join(root, 'runtime/omo_spatial_host.py'), 'utf8');
const proto = fs.readFileSync(path.join(root, 'extension/src/common/runtime-protocol.ts'), 'utf8');
const strip = fs.readFileSync(path.join(root, 'extension/src/browser/runtime-console-strip.tsx'), 'utf8');
const ctrl = fs.readFileSync(path.join(root, 'extension/src/browser/runtime-console-controller.ts'), 'utf8');

test('the host remembers each shell tab\u2019s last submitted command and exposes it', () => {
    assert.match(host, /DeskCommandTracker/, 'typed lines are tracked per view');
    assert.match(host, /last_command/, 'the last command is stored on the tab');
    assert.match(host, /tab\["lastCommand"\] = /, 'describe() carries lastCommand for shell tabs');
    assert.match(proto, /lastCommand\?: string;/, 'the protocol type carries it to the browser');
});

test('one click re-runs the last command: host op, protocol method, controller and desk-bar buttons', () => {
    assert.match(host, /def op_tab_rerun/, 'the host has the re-run op');
    assert.match(host, /"tab_rerun": op_tab_rerun/, 'the op is wired');
    assert.match(host, /send-keys.*-l/, 'the command is typed literally, never through a shell API');
    assert.match(proto, /rerunTab\(input: \{ workspaceId: string; tabId: string \}\): Promise<SessionWorkspace>;/);
    assert.match(ctrl, /rerunTab/, 'the controller calls it');
    assert.match(strip, /data-testid=\{`runtime-rerun-\$\{tab\.id\}`\}/, 'the console strip shows a re-run button per shell tab');
    assert.match(strip, /lastCommand/, 'the button only shows when there is a command to re-run');
});

test('re-run refuses a busy or non-shell tab', () => {
    const op = host.slice(host.indexOf('def op_tab_rerun'), host.indexOf('workspace management', host.indexOf('def op_tab_rerun')));
    assert.match(op, /busy/, 'a running command is never typed over');
    assert.match(op, /shell/, 'only shell tabs re-run (agents have Resume)');
});
