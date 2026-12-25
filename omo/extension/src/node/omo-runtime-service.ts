import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { HOST_USER_RE, HostDeskTarget } from '../common/host-desk';
import { isHostAddress, isHostFolder } from '../common/room-host';
import {
    AgentKind, CopyResult, FindResult, HostDeskResult, HostStatus, IdleSleepSettings, OmoRuntimeService, PASTE_MAX_BYTES, PasteResult, RuntimeClipboardNotification, ResumeResult,
    RuntimePoll, SessionWorkspace, ViewModes, WorkspaceSummary
} from '../common/runtime-protocol';
import { RuntimeLocations } from './runtime-discovery';
import { HOST_BUSY_LINE, HOST_STUCK_LINE, HostLockError, RuntimeHost } from './runtime-host';
import { assertHermesProfileTurnLeaseFree } from './hermes-profile-lease';
import { DeskMachine, DeskRouter, MachineDesks, probeMachine, ProbeResult, RemoteDeskError, runtimeHash, setAutostart } from './remote-desk';

const AGENT_KINDS: readonly AgentKind[] = ['shell', 'hermes', 'claude', 'codex', 'dsh']; // w2:agents
const INSTALL_TMUX = 'Install tmux (for example: sudo apt install tmux, or brew install tmux) or set OMO_SPATIAL_TMUX to a tmux binary.';
const INSTALL_PYTHON = 'Install Python 3 (for example: sudo apt install python3) or set OMO_SPATIAL_PYTHON.';

function requireString(value: unknown, name: string, max = 512): string {
    if (typeof value !== 'string' || !value || value.length > max) {
        throw new Error(`${name} is required`);
    }
    return value;
}

function requireSize(value: unknown, name: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new Error(`${name} must be a number`);
    }
    return Math.round(value);
}

/** A file:// project URI as a real, existing absolute directory. */
export function projectDirectory(projectUri: string): string {
    let dir: string;
    try {
        if (!projectUri.startsWith('file://')) {
            throw new Error();
        }
        dir = fileURLToPath(projectUri);
    } catch {
        throw new Error('projectUri must be a file:// URI of a local directory');
    }
    let real: string;
    try {
        real = fs.realpathSync(dir);
    } catch {
        throw new Error('the project directory does not exist');
    }
    if (!path.isAbsolute(real) || !fs.statSync(real).isDirectory()) {
        throw new Error('the project directory is not a directory');
    }
    return real;
}

/** host-lock: one plain sentence for a blocked desk folder. Never a pid, path or stack on the main surface. */
export { HOST_BUSY_LINE, HOST_STUCK_LINE };
export function blockedStatus(err: HostLockError): HostStatus {
    const busy = err.verdict === 'busy';
    return { available: false, tmux: true, python: true, profiles: [], agents: [], blocked: busy ? 'busy' : 'stuck', detail: busy ? HOST_BUSY_LINE : HOST_STUCK_LINE };
}

/**
 * Backend implementation of the frozen OmoRuntimeService contract. Single local
 * user; validates every RPC argument and forwards to the supervised host. No
 * bridge token, path to a credential, or environment value is ever returned.
 */
export class OmoRuntimeServiceImpl implements OmoRuntimeService {
    protected readonly locations: RuntimeLocations;
    protected readonly host: RuntimeHost;
    protected readonly views = new Set<string>();

    /** ssh-desks: which host serves which desk. Without a router every desk is local (as before). */
    protected readonly router?: DeskRouter;

    constructor(host: RuntimeHost, router?: DeskRouter) {
        this.host = host;
        this.locations = host.locations;
        this.router = router;
    }

    /** ssh-desks: the host that owns this workspace / view (local unless a remote desk opened it). */
    protected ws(workspaceId: unknown): RuntimeHost { return this.router ? this.router.forWorkspace(workspaceId) : this.host; }
    protected vw(viewId: unknown): RuntimeHost { return this.router ? this.router.forView(viewId) : this.host; }
    protected remember<T extends { id?: string }>(host: RuntimeHost, workspace: T): T { this.router?.rememberWorkspace(workspace?.id, host); return workspace; }

    async status(input?: { workspaceId?: string }): Promise<HostStatus> {
        // ssh-desks: the status of the machine that runs this desk (agents and profiles THERE).
        const owner = input?.workspaceId ? this.ws(input.workspaceId) : this.host;
        if (owner !== this.host) {
            try { return await owner.request<HostStatus>('status'); } catch (err) {
                return { available: false, tmux: true, python: true, profiles: [], agents: [], detail: `remote desk unavailable: ${(err as Error).message}` };
            }
        }
        const { tmux, python } = this.locations;
        if (!tmux || !python) {
            const missing = !tmux ? INSTALL_TMUX : INSTALL_PYTHON;
            return {
                available: false, tmux: !!tmux, python: !!python, profiles: [],
                agents: AGENT_KINDS.filter(kind => kind !== 'dsh').map(kind => ({ kind, available: false, detail: 'the terminal runtime is unavailable', installHint: missing })), // w2:agents: dsh is listed only when installed
                detail: `${!tmux ? 'tmux' : 'python3'} was not found. ${missing}`
            };
        }
        try {
            return await this.host.request<HostStatus>('status');
        } catch (err) {
            if (err instanceof HostLockError) return blockedStatus(err);
            return {
                available: false, tmux: true, python: true, profiles: [], agents: [],
                detail: `runtime host unavailable: ${(err as Error).message}`
            };
        }
    }

    /**
     * host-lock: the Try again button. Every start already replaces a leftover; this forgets the remembered "busy"
     * verdict and starts again (the other Omo may have been closed meanwhile). Never stops a host that a window uses.
     */
    async fixHost(): Promise<HostStatus> {
        this.host.clearLockVerdict();   // look again now (the other Omo may be closed); the start replaces a leftover
        return this.status();
    }

    async setIdleSleep(input: { authorized: boolean; afterSeconds?: number }): Promise<IdleSleepSettings> {
        if (typeof input?.authorized !== 'boolean') throw new Error('authorized must be true or false');
        const afterSeconds = input.authorized ? input.afterSeconds : undefined;
        if (input.authorized && (typeof afterSeconds !== 'number' || !Number.isFinite(afterSeconds))) {
            throw new Error('afterSeconds is required when idle sleep is authorized');
        }
        return this.host.request('sleep_configure', { authorized: input.authorized, afterSeconds });
    }

    async openWorkspace(input: { stationId: string; projectUri: string; name: string; profile?: string }): Promise<SessionWorkspace> {
        const stationId = requireString(input?.stationId, 'stationId', 128);
        const projectUri = requireString(input?.projectUri, 'projectUri', 4096);
        const projectDir = projectDirectory(projectUri);
        const name = typeof input.name === 'string' ? input.name.slice(0, 80) : '';
        const profile = typeof input.profile === 'string' ? input.profile.slice(0, 64) : '';
        const machine = this.router?.store.deskMachine(stationId);
        if (this.router && machine) {
            // ssh-desks: this desk runs on another machine. Any failure says why in one line and falls back to local.
            // A machine that just failed answers at once from its cooldown (15 s), so a down machine never stalls a click.
            const remote = this.router.remoteFor(machine);
            let reason: string;
            try {
                await remote.start();
                const home = remote.remoteHome || '/';
                // The project URI stays the desk's key; the shells start in the remote home folder.
                // A profile chosen from THIS computer's list is not sent: the remote machine uses its own default.
                const ws = await remote.request<SessionWorkspace>('open', { stationId, projectUri, projectDir: home, name, profile: '' });
                return { ...this.remember(remote, ws), machine: { id: machine.id, label: machine.label, remote: true } };
            } catch (err) {
                reason = err instanceof RemoteDeskError ? err.probe.message : `The desk on ${machine.label} could not start: ${(err as Error).message}`;
            }
            const ws = await this.host.request<SessionWorkspace>('open', { stationId, projectUri, projectDir, name, profile });
            return { ...this.remember(this.host, ws), machine: { id: machine.id, label: machine.label, remote: false, fallback: true, notice: `${reason} This desk runs on this computer for now.` } };
        }
        return this.remember(this.host, await this.host.request<SessionWorkspace>('open', { stationId, projectUri, projectDir, name, profile }));
    }

    // --- host desks: a shared room's desk on the room's host computer ---
    /**
     * Opens on the host with this person's own SSH login, or returns why not. There is NO fallback to this computer: a
     * desk that says "on Linux PC" must never run anywhere else. Not to be merged with openWorkspace, which falls back.
     */
    async openHostDesk(input: { stationId: string; projectUri: string; name: string; host: HostDeskTarget; retry?: boolean }): Promise<HostDeskResult> {
        if (!this.router) throw new Error('host desks are not available here');
        const stationId = requireString(input?.stationId, 'stationId', 128);
        const projectUri = requireString(input?.projectUri, 'projectUri', 4096);
        const address = input.host?.address, folder = input.host?.folder ?? '~';
        if (!isHostAddress(address) || !isHostFolder(folder)) throw new Error('that host is not allowed');
        const label = typeof input.host.label === 'string' && input.host.label.trim() ? input.host.label.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 40) : address;
        const user = this.router.hostLogins.get(address);
        if (!user) return { failure: { kind: 'login', message: `This desk runs on ${label}. Enter the login name you have on it. The room invite does not give you one.` } };
        const remote = this.router.roomHost(address, label, user);
        if (input.retry) remote.clearFailure();
        try { await remote.start(); } catch (err) {
            if (err instanceof RemoteDeskError && err.probe.kind === 'auth') return { failure: { kind: 'login', message: `${label} did not accept the login “${user}”. You need your own login and SSH key there. The room invite does not give you one.` } };
            return { failure: { kind: 'connect', message: err instanceof RemoteDeskError ? err.probe.message : `The desk on ${label} could not start: ${(err as Error).message}` } };
        }
        const home = remote.remoteHome;
        if (!home) return { failure: { kind: 'connect', message: `${label} did not say where your home folder is, so nothing was opened.` } };
        const projectDir = folder === '~' ? home : `${home.replace(/\/+$/, '')}/${folder.slice(2)}`;
        try {
            const ws = await remote.request<SessionWorkspace>('open', { stationId, projectUri, projectDir, name: typeof input.name === 'string' ? input.name.slice(0, 80) : '', profile: '' });
            return { workspace: { ...this.remember(remote, ws), machine: { id: remote.machine.id, label, remote: true } } };
        } catch (err) {
            if (/project directory does not exist/.test((err as Error).message)) return { failure: { kind: 'folder', message: `There is no folder ${folder} in your home on ${label}. Make it there, or ask the room owner. Nothing was opened.` } };
            return { failure: { kind: 'connect', message: `The desk on ${label} could not open: ${(err as Error).message}` } };
        }
    }
    async hostLogin(input: { address: string }): Promise<string> {
        return this.router && isHostAddress(input?.address) ? this.router.hostLogins.get(input.address) : '';
    }
    async setHostLogin(input: { address: string; user: string }): Promise<void> {
        if (!this.router) throw new Error('host desks are not available here');
        const user = typeof input?.user === 'string' ? input.user.trim() : '';
        if (user && !HOST_USER_RE.test(user)) throw new Error('Type only your login name on that computer, like “sam”');
        this.router.hostLogins.set(input?.address, user);
    }

    // --- ssh-desks: saved machines, the connection test and the desk -> machine choice ---
    async listMachines(): Promise<{ machines: DeskMachine[]; desks: Record<string, string> }> {
        return this.router ? this.router.store.read() : { machines: [], desks: {} };
    }

    async saveMachine(input: { id?: string; label?: string; target: string }): Promise<DeskMachine> {
        if (!this.router) throw new Error('machines are not available here');
        const before = input?.id ? this.router.store.get(input.id) : undefined;
        const m = this.router.store.save({ id: input?.id, label: input?.label, target: input?.target });
        if (before && before.target !== m.target) this.router.retire(m.id, `${before.label} was changed to ${m.target}. Click the desk to connect again.`);
        else if (before && before.label !== m.label) this.router.rename(m.id, m.label);
        this.router.clearFailure(m.id);
        return m;
    }

    async removeMachine(id: string): Promise<void> {
        if (!this.router) return;
        const m = this.router.store.get(requireString(id, 'id', 40));
        this.router.store.remove(id);
        if (m) this.router.retire(m.id, `${m.label} was removed from your machines. Click the desk to open it on this computer.`);
    }

    async testMachine(input: { label?: string; target: string }): Promise<ProbeResult> {
        const runtimeDir = this.router?.runtimeDir ?? path.dirname(this.locations.hostScript);
        const target = String(input?.target ?? '');
        const { result } = await probeMachine({ label: typeof input?.label === 'string' ? input.label.slice(0, 40) : '', target },
            runtimeHash(runtimeDir), this.router?.sshEnvironment ?? process.env);
        // A passing test means the person fixed it: saved machines with this target try again on the next click.
        if (result.ok && this.router) for (const m of this.router.store.list()) if (m.target === target.trim()) this.router.clearFailure(m.id);
        return result;
    }

    async setDeskMachine(input: { stationId: string; machineId: string }): Promise<void> {
        if (!this.router) throw new Error('machines are not available here');
        const machineId = typeof input?.machineId === 'string' ? input.machineId : '';
        this.router.store.setDesk(requireString(input?.stationId, 'stationId', 128), machineId);
        if (machineId) this.router.clearFailure(machineId);
    }

    // --- follow-you desks: Your machines, shared desks, opt-in autostart ---
    async listMachineDesks(): Promise<MachineDesks[]> {
        return this.router ? this.router.machineDesks() : [];
    }

    async useSharedDesk(input: { stationId: string; projectUri: string; machineId: string; workspaceId: string }): Promise<void> {
        if (!this.router) throw new Error('machines are not available here');
        const stationId = requireString(input?.stationId, 'stationId', 128);
        const projectUri = requireString(input?.projectUri, 'projectUri', 4096);
        const workspaceId = requireString(input?.workspaceId, 'workspaceId', 64);
        const machine = this.router.store.get(requireString(input?.machineId, 'machineId', 40));
        if (!machine) throw new Error('no such machine');
        const remote = this.router.remoteFor(machine);
        this.router.clearFailure(machine.id);
        await remote.start();
        // Every remote desk's shells start in that machine's home folder, so a shared desk binds there.
        await remote.request('station_bind', { stationId, projectUri, projectDir: remote.remoteHome || '/', workspaceId });
        this.router.store.setDesk(stationId, machine.id);
    }

    async setMachineAutostart(input: { machineId: string; on: boolean }): Promise<{ ok: boolean; on: boolean; message: string }> {
        if (!this.router) throw new Error('machines are not available here');
        if (typeof input?.on !== 'boolean') throw new Error('on must be true or false');
        const machine = this.router.store.get(requireString(input?.machineId, 'machineId', 40));
        if (!machine) throw new Error('no such machine');
        return setAutostart(machine, input.on, runtimeHash(this.router.runtimeDir), this.router.sshEnvironment);
    }

    async getWorkspace(workspaceId: string): Promise<SessionWorkspace> {
        return this.ws(workspaceId).request('get', { workspaceId: requireString(workspaceId, 'workspaceId', 64) });
    }

    private async workspaceForAgent(workspaceId: string, tabId?: string): Promise<{ workspace: SessionWorkspace; profile: string; kind?: AgentKind }> {
        const workspace = await this.ws(workspaceId).request<SessionWorkspace>('get', { workspaceId });
        const tab = tabId ? workspace.tabs.find(item => item.id === tabId) : undefined;
        if (tabId && !tab) throw new Error('no such tab');
        // A tab launches with its captured profile; only a new tab uses the workspace default.
        return { workspace, profile: tab?.profile || workspace.profile || 'default', kind: tab?.kind };
    }

    private assertHermesLeaseFree(profile: string, workspaceId?: string): void {
        // ssh-desks: a remote desk's Hermes profiles live on that machine; its guarded launcher checks the lease there.
        if (this.router && workspaceId && this.router.isRemote(this.router.forWorkspace(workspaceId))) return;
        // The host receives the same OMO_SPATIAL_HERMES_ROOT and uses it for
        // Hermes tabs. This read is local, read-only and never touches auth data.
        assertHermesProfileTurnLeaseFree(profile, this.host.hermesLeaseEnvironment ?? process.env);
    }

    async newTab(input: { workspaceId: string; kind: AgentKind; name?: string; profile?: string; confirmedStart: boolean }): Promise<SessionWorkspace> {
        if (!AGENT_KINDS.includes(input?.kind)) {
            throw new Error('kind must be shell, hermes, claude, codex or dsh'); // w2:agents
        }
        const workspaceId = requireString(input.workspaceId, 'workspaceId', 64);
        if (input.kind === 'hermes') {
            if (input.confirmedStart !== true) throw new Error('starting hermes needs an explicit confirmed start');
            const current = await this.workspaceForAgent(workspaceId);
            this.assertHermesLeaseFree(typeof input.profile === 'string' && input.profile ? input.profile : current.profile, workspaceId);
        }
        return this.ws(workspaceId).request('tab_new', {
            workspaceId, kind: input.kind,
            name: typeof input.name === 'string' ? input.name.slice(0, 80) : '',
            // Omit an unchosen profile so the host captures the workspace profile at
            // creation; an empty string would mean an explicit default profile.
            ...(typeof input.profile === 'string' && input.profile ? { profile: input.profile.slice(0, 64) } : {}),
            confirmedStart: input.confirmedStart === true
        });
    }

    async renameTab(input: { workspaceId: string; tabId: string; name: string }): Promise<SessionWorkspace> {
        return this.ws(input?.workspaceId).request('tab_rename', {
            workspaceId: requireString(input?.workspaceId, 'workspaceId', 64), tabId: requireString(input.tabId, 'tabId', 64),
            name: requireString(input.name, 'name', 80)
        });
    }

    async closeTab(input: { workspaceId: string; tabId: string; confirmedClose: boolean }): Promise<SessionWorkspace> {
        return this.ws(input?.workspaceId).request('tab_close', {
            workspaceId: requireString(input?.workspaceId, 'workspaceId', 64), tabId: requireString(input.tabId, 'tabId', 64),
            confirmedClose: input.confirmedClose === true
        });
    }

    async reviveTab(input: { workspaceId: string; tabId: string; confirmedStart: boolean }): Promise<SessionWorkspace> {
        const workspaceId = requireString(input?.workspaceId, 'workspaceId', 64);
        const tabId = requireString(input.tabId, 'tabId', 64);
        if (input.confirmedStart !== true) throw new Error('reviving a tab starts it again; confirm the start first');
        const current = await this.workspaceForAgent(workspaceId, tabId);
        if (current.kind === 'hermes') this.assertHermesLeaseFree(current.profile, workspaceId);
        return this.ws(workspaceId).request('tab_revive', {
            workspaceId, tabId,
            confirmedStart: true
        });
    }

    async rerunTab(input: { workspaceId: string; tabId: string }): Promise<SessionWorkspace> {
        return this.ws(input?.workspaceId).request('tab_rerun', {
            workspaceId: requireString(input?.workspaceId, 'workspaceId', 64), tabId: requireString(input.tabId, 'tabId', 64)
        });
    }

    async attach(input: { workspaceId: string; tabId: string; cols: number; rows: number; stationId?: string }): Promise<{ viewId: string; stationId?: string; tabId: string }> {
        const stationId = input?.stationId === undefined ? undefined : requireString(input.stationId, 'stationId', 128);
        const owner = this.ws(input?.workspaceId);
        const result = await owner.request<{ viewId: string; stationId?: string; tabId: string }>('attach', {
            workspaceId: requireString(input?.workspaceId, 'workspaceId', 64), tabId: requireString(input.tabId, 'tabId', 64),
            cols: requireSize(input.cols, 'cols'), rows: requireSize(input.rows, 'rows'), ...(stationId === undefined ? {} : { stationId })
        });
        this.views.add(result.viewId);
        this.router?.rememberView(result.viewId, owner);
        return result;
    }

    async takeClipboardNotification(input: { viewId: string }): Promise<RuntimeClipboardNotification | undefined> {
        const result = await this.vw(input?.viewId).request<RuntimeClipboardNotification | null>('clipboard_pending', {
            viewId: requireString(input?.viewId, 'viewId', 64)
        });
        return result || undefined;
    }

    async poll(input: { viewId: string; afterSequence: number }): Promise<RuntimePoll> {
        const after = typeof input?.afterSequence === 'number' && Number.isFinite(input.afterSequence) ? input.afterSequence : 0;
        try {
            const result = await this.vw(input?.viewId).request<RuntimePoll>('poll', { viewId: requireString(input?.viewId, 'viewId', 64), afterSequence: after, waitMs: 250 });
            if (result.state === 'detached') {
                this.views.delete(input.viewId);
                this.router?.forgetView(input.viewId);
            }
            return result;
        } catch (err) {
            return { state: 'error', detail: (err as Error).message };
        }
    }

    async input(input: { viewId: string; data: string }): Promise<void> {
        if (typeof input?.data !== 'string') {
            throw new Error('data must be a string');
        }
        await this.vw(input.viewId).request('input', { viewId: requireString(input.viewId, 'viewId', 64), data: input.data });
    }

    async resize(input: { viewId: string; cols: number; rows: number }): Promise<void> {
        await this.vw(input?.viewId).request('resize', {
            viewId: requireString(input?.viewId, 'viewId', 64), cols: requireSize(input.cols, 'cols'), rows: requireSize(input.rows, 'rows')
        });
    }

    async detach(viewId: string): Promise<void> {
        this.views.delete(viewId);
        const owner = this.vw(viewId);
        this.router?.forgetView(viewId);
        if (this.router?.idle(owner)) return;      // a disconnected remote has no view left to detach: never reconnect for it
        await owner.request('detach', { viewId: requireString(viewId, 'viewId', 64) });
    }

    // --- advanced parity: thin validated forwards to the host (the bridge enforces limits) ---
    async listWorkspaces(): Promise<WorkspaceSummary[]> {
        const local = await this.host.request<WorkspaceSummary[]>('ws_list');
        local.forEach(w => this.router?.rememberWorkspace(w.id, this.host));
        return local;
    }

    async renameWorkspace(input: { workspaceId: string; name: string }): Promise<SessionWorkspace> {
        return this.ws(input?.workspaceId).request('ws_rename', { workspaceId: requireString(input?.workspaceId, 'workspaceId', 64), name: requireString(input.name, 'name', 80) });
    }

    async deleteWorkspace(input: { workspaceId: string; confirmedDelete: boolean; confirmedBusy?: boolean }): Promise<{ deleted: boolean; detail: string }> {
        return this.ws(input?.workspaceId).request('ws_delete', {
            workspaceId: requireString(input?.workspaceId, 'workspaceId', 64),
            confirmedDelete: input.confirmedDelete === true, confirmedBusy: input.confirmedBusy === true
        });
    }

    async bindStation(input: { stationId: string; projectUri: string; workspaceId: string }): Promise<SessionWorkspace> {
        const stationId = requireString(input?.stationId, 'stationId', 128);
        const projectUri = requireString(input.projectUri, 'projectUri', 4096);
        return this.ws(input.workspaceId).request('station_bind', {
            stationId, projectUri, projectDir: projectDirectory(projectUri), workspaceId: requireString(input.workspaceId, 'workspaceId', 64)
        });
    }

    async setWorkspaceProfile(input: { workspaceId: string; profile: string }): Promise<SessionWorkspace> {
        return this.ws(input?.workspaceId).request('ws_profile', {
            workspaceId: requireString(input?.workspaceId, 'workspaceId', 64), profile: typeof input.profile === 'string' ? input.profile.slice(0, 64) : ''
        });
    }

    async setKeepAwake(input: { workspaceId: string; on: boolean }): Promise<SessionWorkspace> {
        return this.ws(input?.workspaceId).request('ws_keep_awake', { workspaceId: requireString(input?.workspaceId, 'workspaceId', 64), on: input.on === true });
    }

    async resumeAgent(input: { workspaceId: string; tabId: string; confirmedStart: boolean }): Promise<ResumeResult> {
        const workspaceId = requireString(input?.workspaceId, 'workspaceId', 64);
        const tabId = requireString(input.tabId, 'tabId', 64);
        if (input.confirmedStart !== true) throw new Error('resuming an agent starts it; confirm the start first');
        const current = await this.workspaceForAgent(workspaceId, tabId);
        if (current.kind === 'hermes') this.assertHermesLeaseFree(current.profile, workspaceId);
        return this.ws(workspaceId).request('agent_resume', {
            workspaceId, tabId,
            confirmedStart: true
        });
    }

    async scroll(input: { viewId: string; lines: number }): Promise<ViewModes> {
        return this.vw(input?.viewId).request('scroll', { viewId: requireString(input?.viewId, 'viewId', 64), lines: requireSize(input.lines, 'lines') });
    }

    async wheel(input: { viewId: string; notches: number; x?: number; y?: number }): Promise<ViewModes> {
        return this.vw(input?.viewId).request('wheel', {
            viewId: requireString(input?.viewId, 'viewId', 64), notches: requireSize(input.notches, 'notches'),
            x: typeof input.x === 'number' && Number.isFinite(input.x) ? Math.round(input.x) : 0,
            y: typeof input.y === 'number' && Number.isFinite(input.y) ? Math.round(input.y) : 0
        });
    }

    async find(input: { viewId: string; query: string; step: number }): Promise<FindResult> {
        if (typeof input?.query !== 'string') {
            throw new Error('query must be a string');
        }
        return this.vw(input.viewId).request('find', {
            viewId: requireString(input.viewId, 'viewId', 64), query: input.query.slice(0, 200),
            step: typeof input.step === 'number' && Number.isFinite(input.step) ? Math.sign(input.step) : 0
        });
    }

    async copyText(input: { viewId: string; x1: number; y1: number; x2: number; y2: number; unit?: 'char' | 'word' | 'line' }): Promise<CopyResult> {
        return this.vw(input?.viewId).request('copy', {
            viewId: requireString(input?.viewId, 'viewId', 64),
            x1: requireSize(input.x1, 'x1'), y1: requireSize(input.y1, 'y1'), x2: requireSize(input.x2, 'x2'), y2: requireSize(input.y2, 'y2'),
            unit: input.unit === 'word' || input.unit === 'line' ? input.unit : 'char'
        });
    }

    async clearHistory(input: { viewId: string; confirmedClear: boolean }): Promise<ViewModes> {
        return this.vw(input?.viewId).request('clear_history', { viewId: requireString(input?.viewId, 'viewId', 64), confirmedClear: input.confirmedClear === true });
    }

    async paste(input: { viewId: string; text: string }): Promise<PasteResult> {
        if (typeof input?.text !== 'string') {
            throw new Error('text must be a string');
        }
        if (Buffer.byteLength(input.text, 'utf8') > PASTE_MAX_BYTES) {
            throw new Error(`paste too large (the limit is ${PASTE_MAX_BYTES / 1024} KiB)`);
        }
        return this.vw(input.viewId).request('paste', { viewId: requireString(input.viewId, 'viewId', 64), text: input.text });
    }

    /** Detach this connection's views only; the tabs keep running. */
    async detachAll(): Promise<void> {
        const ids = [...this.views];
        this.views.clear();
        await Promise.all(ids.map(id => { const owner = this.vw(id); this.router?.forgetView(id); return this.router?.idle(owner) ? undefined : owner.request('detach', { viewId: id }).catch(() => undefined); }));
    }

    dispose(): void {
        void this.detachAll();
    }

    stopHost(): Promise<void> {
        return this.host.stop();
    }
}
