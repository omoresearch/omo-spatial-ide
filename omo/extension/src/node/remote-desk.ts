import * as cp from 'child_process';
import { RuntimeHost, RuntimeHostError } from './runtime-host';

/**
 * remote-desk spike (Kaviru, 18 Dec 2026): a desk whose terminals live on ANOTHER machine.
 *
 * The IDE already talks to its terminal host (runtime/omo_spatial_host.py) over one JSON-lines
 * stdin/stdout pipe and nothing else. So a remote desk is the SAME host started through
 * `ssh -T <target>`: same ops, same frames, same tmux persistence, now on the other machine.
 * Keys stay in the user's ssh agent / macOS Keychain (ssh's own `UseKeychain`); Omo never reads,
 * stores or forwards a key, and BatchMode means ssh never prompts (a prompt would hang the desk).
 *
 * The remote machine needs a "desk kit" in one folder: runtime/, python/ (a standalone CPython),
 * bin/tmux (the same static tmux the app bundles). Nothing goes through Homebrew or apt.
 */
export interface RemoteDesk {
    /** An ssh alias or user@host (from ~/.ssh/config or Tailscale MagicDNS). */
    target: string;
    /** Absolute path of the desk kit on the remote machine. */
    root: string;
    /** The tmux socket name on the remote machine (one per IDE). */
    socket: string;
}

const TARGET_RE = /^(?:[A-Za-z0-9._-]{1,64}@)?(?:[A-Za-z0-9](?:[A-Za-z0-9._-]{0,252})|\[[0-9A-Fa-f:.]{2,45}\])$/;
const SOCKET_RE = /^omo-[A-Za-z0-9_-]{1,48}$/;

/** Pure: accept an ssh target only when it cannot be read as an option, a second argument or a shell command. */
export function parseSshTarget(raw: string): string {
    const t = String(raw ?? '');
    if (!t || t.length > 255 || t.startsWith('-') || !TARGET_RE.test(t)) {
        throw new RuntimeHostError(`SSH target '${t.slice(0, 40)}' is not an alias or user@host`);
    }
    return t;
}

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** Pure: the ssh argv that starts the runtime host on the remote machine. */
export function remoteLaunch(desk: RemoteDesk): { file: string; args: string[] } {
    const target = parseSshTarget(desk.target);
    if (!desk.root.startsWith('/')) {
        throw new RuntimeHostError('the remote desk kit path must be absolute');
    }
    if (!SOCKET_RE.test(desk.socket)) {
        throw new RuntimeHostError(`remote tmux socket '${desk.socket}' is not allowed`);
    }
    const root = desk.root.replace(/\/+$/, '');
    const data = `${root}/data`;
    const cmd = `mkdir -p ${q(data)} && chmod 700 ${q(data)} && cd ${q(data)} && `
        + `OMO_DATA=${q(data)} OMO_TMUX_SOCKET=${q(desk.socket)} OMO_TMUX=${q(`${root}/bin/tmux`)} OMO_SLEEP_AFTER=0 `
        + `PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 `
        + `exec ${q(`${root}/python/bin/python3`)} -I -B -u ${q(`${root}/runtime/omo_spatial_host.py`)}`;
    return {
        file: 'ssh',
        args: ['-T', '-o', 'BatchMode=yes', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3',
            '-o', 'ConnectTimeout=10', '--', target, cmd]
    };
}

/**
 * The same RuntimeHost (requests, ready line, restart back-off, stop), started over ssh.
 * If the link drops, ssh exits, pending requests fail with "runtime host stopped", and the next
 * request reconnects: the remote tmux server kept every tab running meanwhile.
 */
export class RemoteRuntimeHost extends RuntimeHost {
    constructor(readonly desk: RemoteDesk, env: NodeJS.ProcessEnv = process.env, requestTimeoutMs = 20000) {
        super({ dataDir: '', tmuxSocket: desk.socket, hostScript: '' }, env, requestTimeoutMs);
        remoteLaunch(desk);                                  // validate up front
    }

    protected override launchChild(): cp.ChildProcessWithoutNullStreams {
        const { file, args } = remoteLaunch(this.desk);
        // Only what ssh itself needs: never pass the IDE's environment to the other machine.
        const env: NodeJS.ProcessEnv = {};
        for (const k of ['PATH', 'HOME', 'USER', 'LOGNAME', 'SSH_AUTH_SOCK', 'TMPDIR']) {
            if (this.env[k]) {
                env[k] = this.env[k];
            }
        }
        return cp.spawn(file, args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
    }
}
