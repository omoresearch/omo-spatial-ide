import * as cp from 'child_process';
import * as fs from 'fs';
import * as readline from 'readline';
import { RuntimeLocations, sanitizedEnv } from './runtime-discovery';

interface Pending {
    resolve: (value: unknown) => void;
    reject: (error: Error) => void;
    timer: NodeJS.Timeout;
}

export class RuntimeHostError extends Error { }

/**
 * Supervises the Python runtime host (omo/runtime/omo_spatial_host.py) over a
 * line-delimited JSON stdio pipe. The host owns no shells: the tmux server it
 * starts daemonises on its own socket, so stopping or crashing this process (or
 * the whole Theia backend) leaves every tab running. A crashed host is
 * restarted on the next request, with a short back-off.
 */
export class RuntimeHost {
    protected child?: cp.ChildProcessWithoutNullStreams;
    protected ready?: Promise<void>;
    protected pending = new Map<number, Pending>();
    protected nextId = 1;
    protected lastStart = 0;
    protected stopping = false;

    constructor(readonly locations: RuntimeLocations, protected readonly env: NodeJS.ProcessEnv = process.env,
        protected readonly requestTimeoutMs = 20000) { }

    get pid(): number | undefined {
        return this.child?.pid;
    }

    /** Only the profile-location inputs; never expose the host's full environment. */
    get hermesLeaseEnvironment(): NodeJS.ProcessEnv {
        return { HOME: this.env.HOME, USERPROFILE: this.env.USERPROFILE,
            OMO_SPATIAL_HERMES_ROOT: this.env.OMO_SPATIAL_HERMES_ROOT };
    }

    async request<T>(op: string, args: object = {}): Promise<T> {
        await this.start();
        const child = this.child;
        if (!child) {
            throw new RuntimeHostError('runtime host is not running');
        }
        const id = this.nextId++;
        return new Promise<T>((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new RuntimeHostError(`runtime host did not answer '${op}' in time`));
            }, this.requestTimeoutMs);
            this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
            child.stdin.write(JSON.stringify({ id, op, args }) + '\n');
        });
    }

    start(): Promise<void> {
        if (this.ready) {
            return this.ready;
        }
        this.stopping = false;
        this.ready = this.spawnHost().catch(err => {
            this.ready = undefined;
            throw err;
        });
        return this.ready;
    }

    /** Fail fast before the restart back-off when the start can never work (local: no tmux / python3). */
    protected preflight(): void {
        const { python, tmux } = this.locations;
        if (!python || !tmux) {
            throw new RuntimeHostError(!tmux ? 'tmux is not available' : 'python3 is not available');
        }
    }

    protected async spawnHost(): Promise<void> {
        this.preflight();
        const wait = 1000 - (Date.now() - this.lastStart);
        if (wait > 0) {
            await new Promise(r => setTimeout(r, wait));     // back-off between restarts
        }
        this.lastStart = Date.now();
        this.beforeLaunch();
        const child = this.launchChild();
        this.child = child;
        await this.awaitReady(child);
    }

    /** Last check before a process starts (a remote host refuses here when it was stopped or retired meanwhile). */
    protected beforeLaunch(): void { /* local: nothing */ }

    /** Start the host process (local python3). remote-desk: RemoteRuntimeHost starts the same host through ssh. */
    protected launchChild(): cp.ChildProcessWithoutNullStreams {
        const { python, tmux, hostScript, dataDir, tmuxSocket } = this.locations;
        if (!python || !tmux) {
            throw new RuntimeHostError(!tmux ? 'tmux is not available' : 'python3 is not available');
        }
        fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
        const env: NodeJS.ProcessEnv = {
            ...sanitizedEnv(this.env),
            OMO_DATA: dataDir,
            OMO_TMUX_SOCKET: tmuxSocket,
            OMO_TMUX: tmux,
            OMO_SLEEP_AFTER: '0',
            PYTHONDONTWRITEBYTECODE: '1',
            PYTHONUNBUFFERED: '1'
        };
        if (this.locations.searchPath !== undefined) {
            // macOS: the host, tmux and every tab shell resolve bash/python/git from Homebrew first.
            env.PATH = this.locations.searchPath;
        }
        for (const key of ['OMO_HERMES_BIN', 'OMO_CLAUDE_BIN', 'OMO_CODEX_BIN', 'OMO_DSH_BIN', 'OMO_HERMES_ROOT']) { // w2:agents: OMO_SPATIAL_DSH_BIN pins dsh
            const pinned = this.env[`OMO_SPATIAL_${key.slice(4)}`];
            if (pinned) {
                env[key] = pinned;
            }
        }
        if (this.env.OMO_SPATIAL_FAULT) {
            env.OMO_SPATIAL_FAULT = this.env.OMO_SPATIAL_FAULT;
        }
        if (this.env.OMO_SPATIAL_REMEMBER_EVERY) {
            env.OMO_SPATIAL_REMEMBER_EVERY = this.env.OMO_SPATIAL_REMEMBER_EVERY;
        }
        return cp.spawn(python, ['-I', '-B', '-u', hostScript], { env, cwd: dataDir, stdio: ['pipe', 'pipe', 'pipe'] });
    }

    /** Wire the JSON-lines pipe and wait for the host's ready line (id 0). Same for a local or a remote host. */
    protected awaitReady(child: cp.ChildProcessWithoutNullStreams): Promise<void> {
        const errTail: string[] = [];
        child.stderr.on('data', (chunk: Buffer) => {
            errTail.push(chunk.toString('utf8').slice(-4096));
            if (errTail.length > 20) {
                errTail.shift();
            }
        });
        return new Promise<void>((resolve, reject) => {
            let started = false;
            // ssh-desks review: a host that never says ready (a remote .bashrc that execs another shell, a hung home
            // folder) must fail, not hang every request for that desk. Local hosts get the same bound.
            const readyTimer = this.readyTimeoutMs > 0 ? setTimeout(() => {
                if (started) return;
                started = true;
                child.kill('SIGKILL');
                reject(this.readyTimeoutError());
            }, this.readyTimeoutMs) : undefined;
            if (Number.isFinite(this.maxLineBytes)) {
                // Count bytes since the last newline: readline would buffer an endless line without limit.
                let pending = 0;
                child.stdout.on('data', (chunk: Buffer) => {
                    const nl = chunk.lastIndexOf(10);
                    pending = nl < 0 ? pending + chunk.length : chunk.length - nl - 1;
                    if (pending > this.maxLineBytes) child.kill('SIGKILL');   // a broken peer: stop it, never buffer on
                });
            }
            readline.createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', line => {
                let msg: { id?: number; ok?: boolean; result?: unknown; error?: string };
                try {
                    msg = JSON.parse(line);
                } catch {
                    return;
                }
                if (!started && msg.id === 0) {
                    started = true;
                    if (readyTimer) clearTimeout(readyTimer);
                    this.onReady(msg as { result?: { helper?: unknown } });
                    resolve();
                    return;
                }
                const p = msg.id !== undefined ? this.pending.get(msg.id) : undefined;
                if (p) {
                    this.pending.delete(msg.id!);
                    clearTimeout(p.timer);
                    if (msg.ok) {
                        p.resolve(msg.result);
                    } else {
                        p.reject(new RuntimeHostError(String(msg.error || 'runtime host error')));
                    }
                }
            });
            child.on('error', err => {
                if (!started) {
                    started = true;
                    if (readyTimer) clearTimeout(readyTimer);
                    reject(new RuntimeHostError(`runtime host could not start: ${err.message}`));
                }
            });
            child.on('exit', code => {
                if (this.child === child) {
                    this.child = undefined;
                    this.ready = undefined;
                }
                for (const [id, p] of this.pending) {
                    clearTimeout(p.timer);
                    p.reject(new RuntimeHostError('runtime host stopped'));
                    this.pending.delete(id);
                }
                if (!started) {
                    started = true;
                    if (readyTimer) clearTimeout(readyTimer);
                    reject(this.startFailure(code, errTail.join('')));
                }
            });
        });
    }

    /** The host said ready (follow-you: a remote helper adds who it is and its version). */
    protected onReady(_ready: { result?: { helper?: unknown } }): void { /* local: nothing */ }

    /** Longest pipe line accepted from the host. Local: unbounded (unchanged); a remote host sets a bound. */
    protected get maxLineBytes(): number { return Infinity; }
    /** How long a starting host may take to say ready. Local: no bound (unchanged); a remote host sets one. */
    protected get readyTimeoutMs(): number { return 0; }
    protected readyTimeoutError(): RuntimeHostError { return new RuntimeHostError(`runtime host did not start within ${Math.round(this.readyTimeoutMs / 1000)} s`); }
    protected startFailure(code: number | null, stderr: string): RuntimeHostError {
        const tail = stderr.trim().split('\n').slice(-3).join(' ');
        return new RuntimeHostError(`runtime host exited (${code}) during start: ${tail}`);
    }

    /** Stop the host process. Views close; the tmux server and every tab keep running. */
    async stop(): Promise<void> {
        const child = this.child;
        this.stopping = true;
        if (!child) {
            return;
        }
        const exited = new Promise<void>(resolve => child.once('exit', () => resolve()));
        try {
            child.stdin.write(JSON.stringify({ id: -1, op: 'shutdown' }) + '\n');
            child.stdin.end();
        } catch {
            // already closing
        }
        const timer = setTimeout(() => child.kill('SIGTERM'), 3000);
        await exited;
        clearTimeout(timer);
    }
}
