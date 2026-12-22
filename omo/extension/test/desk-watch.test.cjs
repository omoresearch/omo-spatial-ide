/* presence v1 — read-only desk watching (Kaviru's go, 22 Dec 2026).
 * Pure checks (redaction, diffing, frame bounds) plus a REAL room server with three REAL IDE room clients
 * (owner Ana, member Ben, viewer Cy) and one raw socket that tries everything a client should not do.
 * Run: node --test extension/test/desk-watch.test.cjs */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { spawn, execFileSync } = require('node:child_process');
const typescript = require('typescript');
const originalTsLoader = Module._extensions['.ts'];
Module._extensions['.ts'] = (module, filename) => {
  const output = typescript.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2022 }, fileName: filename }).outputText;
  module._compile(output, filename);
};
const { RemoteRoomClient } = require(path.resolve(__dirname, '../src/node/remote-room-client.ts'));
const DW = require(path.resolve(__dirname, '../src/common/desk-watch.ts'));
const wire = require(path.resolve(__dirname, '../src/common/room-wire-protocol.ts'));
Module._extensions['.ts'] = originalTsLoader;
const WebSocket = require('ws');
const BIN = path.resolve(__dirname, '../../server/omo-room-server.cjs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 5000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await sleep(20); } return fn(); }

function memStore() {
  const rooms = new Map(), claims = new Map();
  return {
    token: async (server, roomId) => { const e = [...rooms.values()].find(x => x.server === server && x.roomId === roomId); return e ? { token: e.token, memberId: e.memberId } : undefined; },
    save: async e => { rooms.set(`${e.server}|${e.roomId}|${e.memberId}`, e); },
    remove: async () => {}, list: async () => [...rooms.values()].map(({ token, ...rest }) => rest),
    claim: (s, r, m, c) => { const k = `${s}|${r}|${m}`; if (claims.has(k) && claims.get(k) !== c) return false; claims.set(k, c); return true; },
    release: c => { for (const [k, v] of claims) if (v === c) claims.delete(k); }
  };
}

const FAKE_KEY = 'sk-proj' + 'FAKEFAKEFAKE0123456789abcd'; // fixture only, not a real key

test('redaction hides key and token shapes, keeps paths and normal text', () => {
  assert.equal(DW.redactDeskLine('harry@desk ~/project $ ls'), 'harry@desk ~/project $ ls');
  assert.equal(DW.redactDeskLine(`export OPENAI_API_KEY=${FAKE_KEY}`), `export OPENAI_API_KEY=${DW.DESK_HIDDEN}`);
  assert.ok(!DW.redactDeskLine(`curl -H "Authorization: Bearer ${FAKE_KEY}"`).includes(FAKE_KEY));
  assert.ok(!DW.redactDeskLine('token: ghp_abcdefghijklmnopqrstuvwxyz0123').includes('ghp_'));
  assert.ok(!DW.redactDeskLine('password = hunter2').includes('hunter2'));
  assert.ok(!DW.redactDeskLine('key omo1.room.m_0123456789abcdef.secretsecretsecret').includes('secretsecret'));
  assert.equal(DW.redactDeskLine('the bearer of bad news'), 'the bearer of bad news');
});

test('redaction of long token-like lines stays fast (no regex backtracking)', () => {
  const lines = Array.from({ length: 60 }, () => 'A'.repeat(400)).concat(Array.from({ length: 60 }, () => 'a/'.repeat(200)));
  const t0 = process.hrtime.bigint();
  for (let k = 0; k < 25; k++) for (const l of lines) DW.redactDeskLine(l);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 250, `25 worst-case frames took ${ms.toFixed(1)} ms`);
  assert.equal(DW.redactDeskLine('A'.repeat(400)), 'A'.repeat(400), 'letters only: not a key');
  assert.equal(DW.redactDeskLine('ab12'.repeat(10)), DW.DESK_HIDDEN, 'mixed 40-char run: hidden');
});

test('differ sends a full screen first, then only changed lines; reset makes the next one full; big screens split', () => {
  const d = new DW.DeskFrameDiffer('terminal');
  const a = d.next({ lines: ['one', 'two', 'three'], cols: 80, rows: 3 });
  assert.equal(a.length, 1); assert.equal(a[0].full, true); assert.equal(a[0].lines.length, 3);
  assert.deepEqual(d.next({ lines: ['one', 'two', 'three'], cols: 80, rows: 3 }), []);
  const b = d.next({ lines: ['one', 'TWO', 'three'], cols: 80, rows: 3 });
  assert.deepEqual(b[0].lines, [[1, 'TWO']]); assert.equal(b[0].full, false);
  d.reset(); assert.equal(d.next({ lines: ['one', 'TWO', 'three'], cols: 80, rows: 3 })[0].full, true);
  const big = new DW.DeskFrameDiffer('terminal').next({ lines: Array.from({ length: 60 }, (_, i) => `${i} `.padEnd(400, 'ab ')), cols: 200, rows: 60 });
  assert.ok(big.length > 1, 'split into chunks');
  for (const f of big) assert.ok(JSON.stringify({ t: 'desk-frame', ...f }).length < 24 * 1024, 'each chunk fits the small-frame limit');
  const screen = new DW.DeskScreen(); for (const f of big) screen.apply(f);
  assert.equal(screen.lines.length, 60); assert.equal(screen.lines[59], '59 '.padEnd(400, 'ab ').replace(/\s+$/, ''));
  assert.ok(!d.next({ lines: [`k=${FAKE_KEY}`, 'x', 'y'], cols: 80, rows: 3 })[0].lines.some(([, t]) => t.includes(FAKE_KEY)), 'the sharer side redacts before sending');
});

test('frame bounds: bad desk ids, sizes and lines are refused', () => {
  assert.throws(() => DW.deskFrameBody({ desk: '../x', cols: 80, rows: 22, lines: [] }), /desk id/);
  assert.throws(() => DW.deskFrameBody({ desk: 'terminal', cols: 5000, rows: 22, lines: [] }), /size/);
  assert.throws(() => DW.deskFrameBody({ desk: 'terminal', cols: 80, rows: 3, lines: [[9, 'x']] }), /line/);
  assert.equal(wire.parseClientFrame(JSON.stringify({ t: 'desk-input', desk: 'terminal', data: 'rm -rf ~\r' })), undefined, 'no desk-input frame exists');
});

test('real room server: share, watch, roles, who-watches, remove, stop, leave — and no input path', { timeout: 90000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'omo-deskwatch-'));
  const DATA = path.join(tmp, 'data'), TRACE = path.join(tmp, 'frames.jsonl');
  const owner = /\b(omo1\.\S+)/.exec(execFileSync(process.execPath, [BIN, 'create-room', '--data', DATA, '--id', 'desk-room', '--name', 'Desk room', '--owner', 'Ana'], { encoding: 'utf8' }))[1];
  const srv = spawn(process.execPath, [BIN, '--data', DATA, '--host', '127.0.0.1', '--port', '0', '--quiet', '--trace-frames', TRACE], { stdio: ['ignore', 'pipe', 'inherit'] });
  const info = await new Promise((r, j) => { srv.stdout.once('data', d => r(JSON.parse(d))); srv.once('exit', c => j(new Error(`server exited ${c}`))); });
  const clients = [];
  const client = () => { const c = new RemoteRoomClient({ store: memStore(), handshakeMs: 5000 }); clients.push(c); return c; };
  try {
    const Ana = client(); await Ana.host({ server: info.url, ownerToken: owner, roomId: 'desk-room' }, { name: 'Ana' });
    const Ben = client(); await Ben.joinCode(info.url, (await Ana.createInvite({ ttlMinutes: 30, role: 'member' })).code, { name: 'Ben' });
    const Cy = client(); await Cy.joinCode(info.url, (await Ana.createInvite({ ttlMinutes: 30, role: 'viewer' })).code, { name: 'Cy' });
    const ana = Ana.status().selfId, ben = Ben.status().selfId, cy = Cy.status().selfId;
    assert.equal(Cy.status().role, 'viewer');

    // Roles: a viewer cannot share (client says why; the server refuses too).
    await assert.rejects(Cy.shareDesk('terminal', true), /viewer/);
    // Nothing shared yet: watching is refused.
    await assert.rejects(Ben.watchDesk(ana, 'terminal', true), /not shared/);

    // Ana shares; everyone sees only member + desk + a state word.
    await Ana.shareDesk('terminal', true, 'working');
    await until(() => Ben.deskView().shares.length === 1 && Cy.deskView().shares.length === 1);
    assert.deepEqual(Ben.deskView().shares.map(s => [s.member, s.desk, s.state, s.memberName]), [[ana, 'terminal', 'working', 'Ana']]);
    assert.deepEqual(Object.keys(Ben.deskView().shares[0]).sort(), ['desk', 'member', 'memberName', 'state']);
    await assert.rejects(Ana.watchDesk(ana, 'terminal', true), /own desk/);

    // Ana's screen is NOT sent while nobody watches.
    assert.equal(Ana.pushDeskScreen('terminal', { lines: ['nobody-watching-yet'], cols: 80, rows: 3 }), 0);

    // A viewer may watch; Ana sees who.
    await Cy.watchDesk(ana, 'terminal', true);
    await until(() => Ana.deskView().mine[0]?.watchers.length === 1);
    assert.deepEqual(Ana.deskView().mine[0].watchers.map(w => w.name), ['Cy']);
    const t0 = Date.now();
    assert.equal(Ana.pushDeskScreen('terminal', { lines: ['ana@desk $ echo hi', 'hi', `OPENAI_API_KEY=${FAKE_KEY}`], cols: 80, rows: 3 }), 1);
    await until(() => Cy.deskView().watching[0]?.lines[1] === 'hi');
    const localMs = Date.now() - t0;
    const seen = Cy.deskView().watching[0];
    assert.deepEqual(seen.lines.slice(0, 2), ['ana@desk $ echo hi', 'hi']);
    assert.ok(!seen.lines.join('\n').includes(FAKE_KEY) && seen.lines[2].includes(DW.DESK_HIDDEN), 'key hidden');
    assert.equal(Ben.deskView().watching.length, 0, 'Ben did not choose to watch, so he gets no screen');
    assert.ok(localMs < 1000, `loopback type-to-watcher ${localMs} ms`);

    // Ben (member) watches too: he gets the FULL screen at once, not just later changes.
    await Ben.watchDesk(ana, 'terminal', true);
    await until(() => Ana.deskView().mine[0]?.watchers.length === 2);
    Ana.pushDeskScreen('terminal', { lines: ['ana@desk $ echo hi', 'hi', `OPENAI_API_KEY=${FAKE_KEY}`], cols: 80, rows: 3 });
    await until(() => Ben.deskView().watching[0]?.lines[0] === 'ana@desk $ echo hi');
    assert.equal(Ben.deskView().watching[0].lines[1], 'hi');

    // Raw socket as Ben: everything a watcher might try is refused or ignored by the server.
    const benToken = (await Ben.options.store.token(info.url, 'desk-room')).token;
    Ben.dispose(); // the raw socket replaces Ben's connection
    const raw = new WebSocket(`${info.url.replace(/^http/, 'ws')}/omo-room/v1/ws`);
    const got = []; raw.on('message', d => got.push(JSON.parse(String(d))));
    await new Promise(r => raw.once('open', r));
    raw.send(JSON.stringify({ t: 'hello', rid: 'hello', proto: 1, client: { app: 'omo-ide', version: 'test' }, auth: { kind: 'member', roomId: 'desk-room', token: benToken } }));
    await until(() => got.some(f => f.t === 'welcome'));
    raw.send(JSON.stringify({ t: 'join', rid: 'join', name: 'Ben' }));
    await until(() => got.some(f => f.t === 'room'));
    assert.ok(got.some(f => f.t === 'desk-shares' && f.shares.length === 1), 'join snapshot carries the shared desk list');
    for (const t of ['desk-input', 'input', 'paste', 'desk-paste', 'desk-resize', 'resize']) raw.send(JSON.stringify({ t, desk: 'terminal', member: ana, data: 'rm -rf ~\r', text: 'rm -rf ~' }));
    raw.send(JSON.stringify({ t: 'desk-frame', desk: 'terminal', cols: 80, rows: 3, full: true, seq: 1, lines: [[0, 'FORGED BY BEN']] }));
    await until(() => got.some(f => f.t === 'error' && /Share this desk first/.test(f.message)));
    await sleep(200);
    assert.ok(!Cy.deskView().watching[0].lines.includes('FORGED BY BEN'), 'a non-sharer cannot inject frames');
    // Server-side redaction: a frame that skips the IDE redaction (raw socket as the SHARER would) is still cleaned.
    raw.send(JSON.stringify({ t: 'desk-share', rid: 'bs1', desk: 'ben-desk', on: true, state: 'idle' }));
    await until(() => got.some(f => f.t === 'desk-ack' && f.rid === 'bs1'));
    await Cy.watchDesk(ben, 'ben-desk', true);
    await until(() => got.some(f => f.t === 'desk-watchers' && f.desk === 'ben-desk' && f.watchers.length === 1));
    raw.send(JSON.stringify({ t: 'desk-frame', desk: 'ben-desk', cols: 80, rows: 3, full: true, seq: 1, lines: [[0, `export TOKEN=${FAKE_KEY}`], [1, 'plain line']] }));
    await until(() => Cy.deskView().watching.find(w => w.desk === 'ben-desk')?.lines[1] === 'plain line');
    assert.ok(!Cy.deskView().watching.find(w => w.desk === 'ben-desk').lines[0].includes(FAKE_KEY), 'server hid the key a raw sharer sent');
    raw.close(); await sleep(200);
    await until(() => Cy.deskView().watching.find(w => w.desk === 'ben-desk')?.ended === 'left');
    assert.equal(Cy.deskView().watching.find(w => w.desk === 'ben-desk').ended, 'left', 'sharer left -> watch ends');
    await Cy.watchDesk(ben, 'ben-desk', false);

    // Ana removes Cy: Cy is told, cannot re-watch until re-shared.
    await Ana.removeDeskWatcher('terminal', cy);
    await until(() => Cy.deskView().watching[0]?.ended === 'removed');
    await assert.rejects(Cy.watchDesk(ana, 'terminal', true), /stopped you watching/);
    await until(() => Ana.deskView().mine[0]?.watchers.length === 0);
    assert.equal(Ana.deskView().mine[0].watchers.length, 0);
    assert.equal(Ana.pushDeskScreen('terminal', { lines: ['after-remove'], cols: 80, rows: 3 }), 0, 'nothing sent once nobody watches');

    // Stop sharing: new viewers are refused; a fresh share lets Cy back in; Stop ends it for watchers.
    await Ana.shareDesk('terminal', false);
    await until(() => Cy.deskView().shares.length === 0);
    await Ana.shareDesk('terminal', true, 'idle');
    await Cy.watchDesk(ana, 'terminal', true);
    await Ana.shareDesk('terminal', false);
    await until(() => Cy.deskView().watching.find(w => w.desk === 'terminal')?.ended === 'unshared');
    assert.equal(Cy.deskView().watching.find(w => w.desk === 'terminal').ended, 'unshared');

    // Role change: a member who shares and is then made a viewer stops sharing at once.
    const Dee = client(); await Dee.joinCode(info.url, (await Ana.createInvite({ ttlMinutes: 30, role: 'member' })).code, { name: 'Dee' });
    await Dee.shareDesk('terminal', true, 'idle');
    await until(() => Cy.deskView().shares.some(s => s.member === Dee.status().selfId));
    await Ana.setMemberRole(Dee.status().selfId, 'viewer');
    await until(() => !Cy.deskView().shares.some(s => s.member === Dee.status().selfId));
    assert.ok(!Cy.deskView().shares.some(s => s.member === Dee.status().selfId), 'demoted to viewer -> share dropped');

    // Review fixes. B2: a state update never re-shares a stopped desk (client and server).
    await Dee.shareDesk('terminal', false).catch(() => undefined);
    await Ana.shareDesk('terminal', true, 'idle');
    await until(() => Cy.deskView().shares.some(s => s.member === ana));
    await Ana.shareDesk('terminal', false);
    await Ana.setDeskState('terminal', 'working');           // client: no-op, not shared
    Ana.send({ t: 'desk-state', desk: 'terminal', state: 'working' }); // server: ignored for a desk that is not shared
    await sleep(300);
    assert.ok(!Cy.deskView().shares.some(s => s.member === ana), 'Stop then a state update: still not shared');
    // State word follows the desk for a live share, and only the word crosses.
    await Ana.shareDesk('terminal', true, 'idle');
    await Ana.setDeskState('terminal', 'working');
    await until(() => Cy.deskView().shares.find(s => s.member === ana)?.state === 'working');
    assert.equal(Cy.deskView().shares.find(s => s.member === ana).state, 'working');
    // S2: removing a watcher who is not a member is refused (no unbounded server list).
    await assert.rejects(Ana.removeDeskWatcher('terminal', 'm_' + 'e'.repeat(16)), /No such member/);
    // B1: Stop while the connection is down wins: the backend forgets the share at once and never replays it.
    Ana.ws.close();
    await until(() => Ana.status().phase === 'reconnecting');
    const v = await Ana.shareDesk('terminal', false);
    assert.equal(v.mine.length, 0, 'Stop is local first, even offline');
    await until(() => Ana.status().phase === 'joined', 15000);
    await sleep(400);
    assert.ok(!Cy.deskView().shares.some(s => s.member === ana), 'reconnect does not bring a stopped share back');
    // Review 2, S-new-1: Stop sent while the link is down reaches the server on reconnect, and watchers are told.
    await Ana.shareDesk('terminal', true, 'idle');
    await Cy.watchDesk(ana, 'terminal', true).catch(() => undefined); // Cy may still be on the "removed" list from earlier: re-shared after Stop, so allowed
    await until(() => Ana.deskView().mine[0]?.watchers.length === 1);
    const anaWs = Ana.ws; anaWs.send = () => { throw new Error('link down'); }; // half-open: the server still thinks Ana is here
    Ana.ws.readyState; // (unchanged)
    await Ana.shareDesk('terminal', false);                  // request fails -> pending stop
    assert.equal(Ana.deskView().mine.length, 0);
    assert.ok(Cy.deskView().shares.some(s => s.member === ana), 'server has not heard the Stop yet (ghost)');
    anaWs.close();                                           // reconnect -> pending stop is sent first
    await until(() => Ana.status().phase === 'joined', 15000);
    await until(() => !Cy.deskView().shares.some(s => s.member === ana), 5000);
    assert.ok(!Cy.deskView().shares.some(s => s.member === ana), 'the ghost share is gone after reconnect');
    await until(() => Cy.deskView().watching.find(w => w.member === ana && w.desk === 'terminal')?.ended === 'unshared', 5000);
    // S1: a sharer demoted to viewer learns the share ended (own IDE too).
    const Eve = client(); await Eve.joinCode(info.url, (await Ana.createInvite({ ttlMinutes: 30, role: 'member' })).code, { name: 'Eve' });
    await Eve.shareDesk('terminal', true, 'idle');
    assert.equal(Eve.deskView().mine.length, 1);
    await Ana.setMemberRole(Eve.status().selfId, 'viewer');
    await until(() => Eve.deskView().mine.length === 0);
    assert.equal(Eve.deskView().mine.length, 0, 'demoted sharer\'s IDE dropped its share');

    // The trace never carried the fixture key in clear.
    await sleep(100);
    const trace = fs.existsSync(TRACE) ? fs.readFileSync(TRACE, 'utf8') : '';
    assert.ok(trace.length > 0, 'trace written');
    const rows = trace.split('\n').filter(Boolean).map(l => JSON.parse(l));
    assert.ok(!rows.filter(r => r.dir === 'out').some(r => r.text.includes(FAKE_KEY)), 'the server never sent the fixture key to anyone');
    // Inbound, only the raw socket's deliberately unredacted frame carries it; the IDE client (Ana) redacted hers before sending.
    assert.equal(rows.filter(r => r.dir === 'in' && r.text.includes(FAKE_KEY)).length, 1, 'only the raw test frame arrived unredacted');
  } finally {
    for (const c of clients) { try { c.dispose(); } catch { /* ignore */ } }
    srv.kill('SIGTERM'); await new Promise(r => srv.once('exit', r));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
