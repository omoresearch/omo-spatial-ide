import type { HostDeskFailure, HostDeskTarget } from '../common/host-desk';
import { isHostAddress } from '../common/room-host';
import type { DeskRouter } from './remote-desk';
import { RemoteDeskError } from './remote-desk';
import type { RuntimeHost } from './runtime-host';

/**
 * host desks — the one place that knows HOW a room's host is reached. Everything else (area folders, labels, desk keys,
 * the no-fallback rule) uses only this interface, so another backend can be added without touching the app.
 *
 * Now: 'ssh', the person's own login on a computer whose users trust each other.
 * Later: an isolated workspace per person or team on a public server. Strangers must never share an account space, files,
 * network or credentials on one machine, so that backend must not be 'ssh' accounts on a shared server.
 */
export interface DeskHostBackend {
    readonly kind: string;
    /** Reach this person's own space, or say why not. Never answers with this computer. */
    connect(target: HostDeskTarget, label: string, retry: boolean): Promise<DeskHostConnection | { failure: { kind: HostDeskFailure; message: string } }>;
}
export interface DeskHostConnection { /** speaks the desk runtime protocol */ host: RuntimeHost; machineId: string; /** absolute path of the person's own space there; '~' in the area map */ home: string }

/** The room's host over the person's own SSH login. */
export class SshDeskHost implements DeskHostBackend {
    readonly kind = 'ssh';
    constructor(private readonly router: DeskRouter) { }
    async connect(target: HostDeskTarget, label: string, retry: boolean): ReturnType<DeskHostBackend['connect']> {
        if (!isHostAddress(target.address)) throw new Error('that host is not allowed');
        const user = this.router.hostLogins.get(target.address);
        if (!user) return { failure: { kind: 'login', message: `This desk runs on ${label}. Enter the login name you have on it. The room invite does not give you one.` } };
        const remote = this.router.roomHost(target.address, label, user);
        if (retry) remote.clearFailure();
        try { await remote.start(); } catch (err) {
            if (err instanceof RemoteDeskError && err.probe.kind === 'auth') return { failure: { kind: 'login', message: `${label} did not accept the login “${user}”. You need your own login and SSH key there. The room invite does not give you one.` } };
            return { failure: { kind: 'connect', message: err instanceof RemoteDeskError ? err.probe.message : `The desk on ${label} could not start: ${(err as Error).message}` } };
        }
        if (!remote.remoteHome) return { failure: { kind: 'connect', message: `${label} did not say where your home folder is, so nothing was opened.` } };
        return { host: remote, machineId: remote.machine.id, home: remote.remoteHome };
    }
}
