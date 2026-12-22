// rooms spike: one room per project — the rooms list and what is running in each room (pure logic).
const test = require('node:test'), assert = require('node:assert/strict');
const R = require('../lib/common/project-rooms.js');
const mem = () => { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, v), m }; };

test('recordVisit keeps one entry per folder, newest first, capped', () => {
    const s = mem();
    R.recordVisit(s, '/c/alpha/', 'alpha', 1);
    R.recordVisit(s, '/c/beta', 'beta', 2);
    R.recordVisit(s, '/c/alpha', 'alpha', 3);
    assert.deepEqual(R.readRooms(s).map(r => r.path), ['/c/alpha', '/c/beta']);
    for (let i = 0; i < 40; i++) R.recordVisit(s, `/p/${i}`, `p${i}`, 10 + i);
    assert.equal(R.readRooms(s).length, R.MAX_ROOMS);
});

test('readRooms never throws on bad data and drops invalid rows', () => {
    assert.deepEqual(R.readRooms({ getItem: () => '{oops' }), []);
    assert.deepEqual(R.readRooms({ getItem: () => JSON.stringify([{ path: 'rel', name: 'x', at: 1 }, { path: '/ok', name: 'ok', at: 2 }]) }).map(r => r.path), ['/ok']);
    assert.deepEqual(R.readRooms(undefined), []);
});

test('roomEntries: current room first and disabled-able; other rooms say what is still running there', () => {
    const visits = [{ path: '/c/beta', name: 'beta', at: 1000 }, { path: '/c/alpha', name: 'alpha', at: 500 }];
    const ws = [
        { projectUri: 'file:///c/alpha', tabs: [{ busy: true, state: 'running', kind: 'shell' }, { busy: true, state: 'running', kind: 'claude' }, { busy: false, state: 'running', kind: 'shell' }] },
        { projectUri: 'file:///c/beta', tabs: [{ busy: false, state: 'running', kind: 'shell' }] }
    ];
    const e = R.roomEntries(visits, '/c/beta', ws, 1000 + 5 * 60000);
    assert.equal(e[0].path, '/c/beta'); assert.equal(e[0].current, true); assert.match(e[0].label, /you are here/);
    assert.equal(e[1].label, 'Go to room: alpha'); assert.equal(e[1].running, 2); assert.equal(e[1].agents, 1);
    assert.match(e[1].hint, /^2 running \(1 agent\)/);
    assert.match(e[0].hint, /^nothing running/);
});

test('roomEntries adds the current project when it was never recorded; uriPath decodes spaces', () => {
    const e = R.roomEntries([], '/c/new one', [{ projectUri: 'file:///c/new%20one', tabs: [{ busy: true, state: 'running', kind: 'shell' }] }], 0);
    assert.equal(e.length, 1); assert.equal(e[0].running, 1);
    assert.equal(R.uriPath('http://x'), undefined);
});

test('generate-a-room opens only desk 1 (a shell), never more', () => {
    assert.deepEqual(R.readyDeskIds([{ id: 'terminal' }, { id: 'terminal-2' }]), ['terminal']);
    assert.deepEqual(R.readyDeskIds([]), []);
});
