// SSH desks, frontend: the desk console asks the backend which machine a desk runs on, shows the remote machine's
// agents, says plainly when it fell back to this computer, and re-opens the desk when the person picks a machine.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./frontend-runtime-helpers.cjs');

const DESK = { stationId: 'terminal-1', projectUri: 'file:///p/a', name: 'Room A' };

class MachineRuntime extends H.FakeRuntime {
    constructor() {
        super();
        this.machines = [{ id: 'intel-mac', label: 'Intel Mac', target: 'intelmac' }];
        this.desks = {};
        this.remoteStatus = H.hostStatus({ profiles: ['default'], agents: [{ kind: 'shell', available: true, detail: 'bash' }, { kind: 'claude', available: true, detail: 'claude' }] });
        this.openResult = undefined;
    }
    async status(input) { this.record('status', input); return input?.workspaceId ? this.remoteStatus : this.statusValue; }
    async openWorkspace(input) {
        this.record('openWorkspace', input);
        const ws = JSON.parse(JSON.stringify(this.ws));
        const m = this.machines.find(x => x.id === this.desks[input.stationId]);
        if (m) ws.machine = this.openResult ?? { id: m.id, label: m.label, remote: true };
        return ws;
    }
    async listMachines() { this.record('listMachines'); return { machines: this.machines, desks: this.desks }; }
    async saveMachine(input) { this.record('saveMachine', input); const m = { id: 'studio', label: input.label || input.target, target: input.target }; this.machines.push(m); return m; }
    async testMachine(input) { this.record('testMachine', input); return input.target === 'intelmac' ? { ok: true, kind: 'ok', ms: 200, message: 'Connected to Intel Mac (macOS x86_64) in 0.2 s.' } : { ok: false, kind: 'auth', ms: 100, message: 'Studio refused your SSH key.' }; }
    async setDeskMachine(input) { this.record('setDeskMachine', input); if (input.machineId) this.desks[input.stationId] = input.machineId; else delete this.desks[input.stationId]; }
}

test('a desk on another machine: connecting says so, the status line names the machine, agents come from THAT machine', async () => {
    const service = new MachineRuntime();
    service.desks['terminal-1'] = 'intel-mac';
    service.pollQueue.push({ state: 'live', frame: { sequence: 1, cols: 80, rows: 22, lines: ['me@mac ~ $'] } });
    const env = H.make({ service });
    await env.controller.bind(DESK); await H.settle();
    assert.ok(env.changes.some(s => s.statusText === 'Connecting to Intel Mac over SSH…'), 'says where it connects');
    assert.deepEqual(service.named('status').map(c => c.arg), [undefined, { workspaceId: 'ws-1' }], 'second status is the remote machine');
    assert.equal(env.controller.state.deskMachine, 'intel-mac');
    assert.equal(env.controller.state.phase, 'live');
    assert.match(env.controller.state.statusText, / · on Intel Mac$/);
    assert.deepEqual(env.controller.state.host.agents.map(a => a.kind), ['shell', 'claude'], 'agents listed are the Mac ones');
    assert.equal(env.controller.state.notice, '');
});

test('a machine that could not start: one plain notice, local desk works, status line says why it is local', async () => {
    const service = new MachineRuntime();
    service.desks['terminal-1'] = 'intel-mac';
    service.openResult = { id: 'intel-mac', label: 'Intel Mac', remote: false, fallback: true, notice: 'Intel Mac is not answering on SSH. Is it awake and online, with Remote Login (SSH) turned on? This desk runs on this computer for now.' };
    service.pollQueue.push({ state: 'live', frame: { sequence: 1, cols: 80, rows: 22, lines: ['$'] } });
    const env = H.make({ service });
    await env.controller.bind(DESK); await H.settle();
    assert.equal(env.controller.state.phase, 'live');
    assert.match(env.controller.state.notice, /^Intel Mac is not answering on SSH\..*This desk runs on this computer for now\.$/);
    assert.ok(!env.controller.state.notice.includes('\n'));
    assert.match(env.controller.state.statusText, /on this computer \(Intel Mac not reachable\)$/);
    assert.equal(service.named('status').length, 1, 'local agents only');
});

test('picking a machine saves the choice and re-opens the desk there; "This computer" goes back; the test result is shown as-is', async () => {
    const service = new MachineRuntime();
    service.pollQueue.push({ state: 'live', frame: { sequence: 1, cols: 80, rows: 22, lines: ['$'] } });
    const env = H.make({ service });
    await env.controller.bind(DESK); await H.settle();
    assert.equal(env.controller.state.deskMachine, '');
    const r = await env.controller.testMachine('studio-box', 'Studio');
    assert.equal(r.kind, 'auth');
    assert.deepEqual(env.controller.state.machineTest, { target: 'studio-box', testing: false, result: r });
    await env.controller.setDeskMachine('intel-mac'); await H.settle();
    assert.deepEqual(service.named('setDeskMachine').map(c => c.arg), [{ stationId: 'terminal-1', machineId: 'intel-mac' }]);
    assert.equal(service.named('openWorkspace').length, 2, 'the desk re-opened');
    assert.match(env.controller.state.statusText, /on Intel Mac/);
    await env.controller.setDeskMachine(''); await H.settle();
    assert.equal(service.named('openWorkspace').length, 3);
    assert.doesNotMatch(env.controller.state.statusText, /Intel Mac/);
    const saved = await env.controller.saveMachine('me@studio', 'Studio');
    assert.equal(saved.id, 'studio');
    assert.ok(env.controller.state.machines.some(m => m.id === 'studio'));
});

test('an older backend without machines: the console keeps working and shows no machine choice', async () => {
    const service = new H.FakeRuntime();
    const env = H.make({ service });
    await env.controller.bind(DESK); await H.settle();
    assert.equal(await env.controller.loadMachines(), undefined);
    assert.equal(env.controller.state.machines, undefined);
    assert.equal(service.named('openWorkspace').length, 1);
});

// follow-you desks: Your machines, Use here, autostart and the asleep status line (controller level).
class FollowRuntime extends MachineRuntime {
    constructor() { super(); this.listed = [{ machineId: 'intel-mac', label: 'Intel Mac', target: 'intelmac', state: 'awake', message: 'Connected', ms: 300, helper: true, helperKit: 'k', versionOk: true, upSeconds: 600, clients: 1, autostart: false,
        desks: [{ workspaceId: 'ws-9', name: 'Build desk', state: 'running', stations: ['terminal-2'], tabs: [{ id: 't1', name: 'Shell 1', kind: 'shell', state: 'running', busy: true }] }] }]; }
    async listMachineDesks() { this.record('listMachineDesks'); return this.listed; }
    async useSharedDesk(input) { this.record('useSharedDesk', input); this.desks[input.stationId] = input.machineId; }
    async setMachineAutostart(input) { this.record('setMachineAutostart', input); return { ok: true, on: input.on, message: input.on ? 'Autostart is on: Intel Mac starts its desk helper when you log in, and restarts it if it stops.' : 'Autostart is off on Intel Mac.' }; }
}

test('follow-you: Your machines lists shared desks; Use here binds this desk to one and re-opens it on that machine', async () => {
    const service = new FollowRuntime();
    service.pollQueue.push({ state: 'live', frame: { sequence: 1, cols: 80, rows: 22, lines: ['$'] } });
    const env = H.make({ service });
    await env.controller.bind(DESK); await H.settle();
    const list = await env.controller.loadMachineDesks();
    assert.equal(list[0].desks[0].name, 'Build desk');
    assert.equal(env.controller.state.machineDesks.length, 1);
    await env.controller.useSharedDesk('intel-mac', 'ws-9'); await H.settle();
    assert.deepEqual(service.named('useSharedDesk').map(c => c.arg), [{ stationId: 'terminal-1', projectUri: 'file:///p/a', machineId: 'intel-mac', workspaceId: 'ws-9' }]);
    assert.equal(service.named('openWorkspace').length, 2, 're-opened');
    assert.equal(env.controller.state.deskMachine, 'intel-mac');
    assert.match(env.controller.state.statusText, /on Intel Mac/);
});

test('follow-you: autostart is opt-in per machine and shows the plain result; an older backend shows no list', async () => {
    const service = new FollowRuntime();
    const env = H.make({ service });
    await env.controller.loadMachineDesks();
    await env.controller.setMachineAutostart('intel-mac', true);
    assert.deepEqual(service.named('setMachineAutostart').map(c => c.arg), [{ machineId: 'intel-mac', on: true }]);
    assert.equal(env.controller.state.machineDesks[0].autostart, true);
    assert.match(env.controller.state.machineNote.message, /^Autostart is on/);
    const old = H.make({ service: new H.FakeRuntime() });
    assert.equal(await old.controller.loadMachineDesks(), undefined);
});

test('follow-you: a remote desk whose machine stops answering says it may be asleep, then reconnects', async () => {
    const service = new FollowRuntime();
    service.desks['terminal-1'] = 'intel-mac';
    service.pollQueue.push({ state: 'live', frame: { sequence: 1, cols: 80, rows: 22, lines: ['$'] } });
    const env = H.make({ service });
    await env.controller.bind(DESK); await H.settle();
    assert.equal(env.controller.state.phase, 'live');
    service.pollQueue.push(() => { throw new Error('runtime host stopped'); });
    for (let i = 0; i < 4 && env.controller.state.phase !== 'reconnecting'; i++) await env.timers.tick();
    assert.equal(env.controller.state.phase, 'reconnecting');
    assert.match(env.controller.state.statusText, /^Not reaching Intel Mac: asleep, lid closed or offline\. Reconnecting…$/);
});
