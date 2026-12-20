import * as cp from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { RuntimeHost, RuntimeHostError } from './runtime-host';

/**
 * SSH desks (Kaviru's go "3", 20 Dec 2026; spike PR #27): a desk whose terminals run on ANOTHER machine.
 *
 * The IDE talks to its terminal host (runtime/omo_spatial_host.py) over one JSON-lines stdin/stdout pipe and
 * nothing else, so a remote desk is the SAME host started through `ssh -T <target>`: same ops, same frames, same
 * tmux persistence, now on the other machine.
 *
 * Keys: ssh's own. Omo never reads, stores or forwards a key or a password. On a Mac, ssh takes the key from the
 * ssh-agent, which loads it from the login Keychain (`ssh-add --apple-use-keychain`). BatchMode means ssh never
 * prompts, so a missing key fails fast with a plain message instead of hanging the desk.
 *
 * What the other machine needs: tmux and Python 3.11+ (found on its login PATH, or in ~/.omo-desk/bin/tmux and
 * ~/.omo-desk/python/bin/python3), and bash. The runtime scripts (~1 MB) are copied by the IDE into
 * ~/.omo-desk/runtime-<hash>, once per runtime version. Nothing listens on the network.
 */

/** A saved machine. `target` is an ssh alias (from ~/.ssh/config, Tailscale name) or user@host. */
export interface DeskMachine {
    id: string;
    label: string;
    target: string;
}

/** What a connection test found. `kind` drives the one-line message; never contains a secret. */
export type ProbeKind = 'ok' | 'unreachable' | 'unknown-host' | 'auth' | 'host-key' | 'no-tmux' | 'no-python' | 'no-bash' | 'error';
export interface ProbeResult {
    ok: boolean;
    kind: ProbeKind;
    /** One plain sentence for the person (shown in the app and on the desk). */
    message: string;
    ms: number;
    os?: string;
    arch?: string;
    tmux?: string;
    python?: string;
    agents?: string[];
}

/** Remote facts the launch needs (from the probe). Paths are absolute on the remote machine. */
export interface RemoteFacts {
    os: string;
    arch: string;
    home: string;
    path: string;
    tmux: string;
    tmuxVersion: string;
    python: string;
    pythonVersion: string;
    bash: string;
    runtime: boolean;
    pythonOld?: string;
    agents: string[];
}

const TARGET_RE = /^(?:[A-Za-z0-9._-]{1,64}@)?(?:[A-Za-z0-9](?:[A-Za-z0-9._-]{0,252})|\[[0-9A-Fa-f:.]{2,45}\])$/;
const SOCKET_RE = /^omo-[A-Za-z0-9_-]{1,48}$/;
const HASH_RE = /^[0-9a-f]{16}$/;
const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** Pure: accept an ssh target only when it cannot be read as an option, a second argument or a shell command. */
export function parseSshTarget(raw: string): string {
    const t = String(raw ?? '').trim();
    if (!t || t.length > 255 || t.startsWith('-') || !TARGET_RE.test(t)) {
        throw new RuntimeHostError(`SSH target '${String(raw ?? '').slice(0, 40)}' is not an alias or user@host`);
    }
    return t;
}

/** Single-quote for a POSIX shell (also safe in zsh). */
export const q = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;

/** The ssh options every call uses: no prompt, no tty, a bounded connect, keep-alives, first-contact host keys accepted. */
export function sshOptions(connectTimeoutS = 8): string[] {
    return ['-T', '-o', 'BatchMode=yes', '-o', `ConnectTimeout=${connectTimeoutS}`, '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3',
        // A machine seen for the first time is trusted the way `ssh` asks you to; a CHANGED key is still refused.
        '-o', 'StrictHostKeyChecking=accept-new', '-o', 'LogLevel=ERROR',
        // Whatever the person's ~/.ssh/config says: never hand this computer's agent or X display to the agents on the
        // other machine, never open the config's port forwards per desk, never run a LocalCommand here, and never
        // share or leave behind a ControlMaster (its background process would hold our pipes open).
        '-o', 'ForwardAgent=no', '-o', 'ForwardX11=no', '-o', 'ClearAllForwardings=yes', '-o', 'PermitLocalCommand=no',
        '-o', 'ControlMaster=no', '-o', 'ControlPath=none'];
}

/** Only what ssh itself needs: the IDE's environment never reaches the other machine. */
export function sshEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    const out: NodeJS.ProcessEnv = {};
    for (const k of ['PATH', 'HOME', 'USER', 'LOGNAME', 'SSH_AUTH_SOCK', 'TMPDIR', 'LANG']) {
        if (env[k]) out[k] = env[k];
    }
    return out;
}

/** Pure: name the machine for messages (label, else target). */
const named = (m: { label?: string; target: string }): string => (m.label || m.target).slice(0, 60);

/** Pure: turn ssh's stderr + exit code into one plain sentence. */
export function classifySshFailure(stderr: string, code: number | null, m: { label?: string; target: string }): ProbeResult {
    const who = named(m);
    const e = stderr || '';
    const r = (kind: ProbeKind, message: string): ProbeResult => ({ ok: false, kind, message, ms: 0 });
    if (/Could not resolve hostname|Name or service not known|nodename nor servname/i.test(e)) {
        return r('unknown-host', `Can't find ${who}. Check the name, or that Tailscale (or your VPN) is on.`);
    }
    if (/Host key verification failed|REMOTE HOST IDENTIFICATION HAS CHANGED/i.test(e)) {
        return r('host-key', `${who}'s identity changed since you last connected, so Omo stopped. If you expected this, remove its old entry from ~/.ssh/known_hosts.`);
    }
    if (/Permission denied|Too many authentication failures|Authentication failed/i.test(e)) {
        return r('auth', `${who} refused your SSH key. Load it into the agent (Mac: ssh-add --apple-use-keychain ~/.ssh/id_ed25519) and make sure that machine has it in authorized_keys.`);
    }
    if (/timed out|No route to host|Network is unreachable|Connection refused|Connection closed|Connection reset|port 22/i.test(e) || code === 255) {
        return r('unreachable', `${who} is not answering on SSH. Is it awake and online, with Remote Login (SSH) turned on?`);
    }
    return r('error', `Could not start a desk on ${who}: ${(e.trim().split('\n').pop() || `ssh exited ${code}`).slice(0, 160)}`);
}

/** Pure: the probe script, run by `sh -s` on the remote machine. Prints key=value lines between markers. */
export function probeScript(runtimeHash: string): string {
    if (!HASH_RE.test(runtimeHash)) throw new RuntimeHostError('bad runtime hash');
    return [
        'echo omo-probe-v1',
        'echo "os=$(uname -s)"; echo "arch=$(uname -m)"; echo "home=$HOME"',
        // The login PATH (where Homebrew, ~/.local/bin, claude, hermes live), read without an interactive prompt.
        'LP=$("${SHELL:-/bin/sh}" -lc \'printf "\\n@@P@@%s\\n" "$PATH"\' </dev/null 2>/dev/null | sed -n \'s/^@@P@@//p\' | tail -n 1)',
        '[ -n "$LP" ] || LP="$PATH"',
        'D="$HOME/.omo-desk"',
        'PATH="$D/bin:$D/python/bin:$LP:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"; export PATH',
        'echo "path=$PATH"',
        'T=$(command -v tmux 2>/dev/null); echo "tmux=$T"; [ -n "$T" ] && echo "tmuxv=$("$T" -V 2>/dev/null)"',
        'for p in "$D/python/bin/python3" python3.14 python3.13 python3.12 python3.11 python3; do',
        '  x=$(command -v "$p" 2>/dev/null) || continue',
        // macOS's /usr/bin/python3 is a 3.9 stub that can pop an installer: never run it.
        '  case "$(uname -s):$x" in Darwin:/usr/bin/python3) echo "pyold=$x 3.9"; continue;; esac',
        '  v=$("$x" -c \'import sys;print("%d.%d"%sys.version_info[:2])\' 2>/dev/null) || continue',
        '  if "$x" -c \'import sys;sys.exit(0 if sys.version_info>=(3,11) else 1)\' 2>/dev/null; then echo "python=$x"; echo "pyv=$v"; break; else echo "pyold=$x $v"; fi',
        'done',
        'echo "bash=$(command -v bash 2>/dev/null)"',
        `[ -f "$D/runtime-${runtimeHash}/omo_spatial_host.py" ] && echo runtime=1`,
        'for a in claude hermes codex; do command -v "$a" >/dev/null 2>&1 && echo "agent=$a"; done',
        'echo omo-probe-end',
        ''
    ].join('\n');
}

/** Pure: parse the probe's output. Undefined when the end marker is missing (a broken login shell, a cut link). */
export function parseProbe(stdout: string): RemoteFacts | undefined {
    const lines = stdout.split('\n').slice(0, 4000).map(l => l.replace(/\r$/, ''));
    const start = lines.indexOf('omo-probe-v1');
    const end = lines.indexOf('omo-probe-end');
    if (start < 0 || end < start) return undefined;
    const f: RemoteFacts = { os: '', arch: '', home: '', path: '', tmux: '', tmuxVersion: '', python: '', pythonVersion: '', bash: '', runtime: false, agents: [] };
    for (const line of lines.slice(start + 1, end)) {
        const i = line.indexOf('=');
        if (i < 0) continue;
        const k = line.slice(0, i), v = line.slice(i + 1).trim().slice(0, k === 'path' ? 8192 : 1024);
        switch (k) {
            case 'os': f.os = v; break;
            case 'arch': f.arch = v; break;
            case 'home': f.home = v; break;
            case 'path': f.path = v; break;
            case 'tmux': f.tmux = v; break;
            case 'tmuxv': f.tmuxVersion = v; break;
            case 'python': f.python = v; break;
            case 'pyv': f.pythonVersion = v; break;
            case 'pyold': f.pythonOld = v; break;
            case 'bash': f.bash = v; break;
            case 'runtime': f.runtime = v === '1'; break;
            case 'agent': if (/^(claude|hermes|codex)$/.test(v)) f.agents.push(v); break;
        }
    }
    return f;
}

/** Pure: the plain sentence for a successful probe, or the missing-tool failure. */
export function judgeFacts(f: RemoteFacts, m: { label?: string; target: string }, ms: number): ProbeResult {
    const who = named(m);
    const system = `${f.os === 'Darwin' ? 'macOS' : f.os || 'unknown system'} ${f.arch}`.trim();
    const base = { ms, os: f.os, arch: f.arch, tmux: f.tmuxVersion || f.tmux, python: f.pythonVersion, agents: f.agents };
    const install = f.os === 'Darwin' ? 'brew install' : 'sudo apt install';
    if (!f.tmux) {
        return { ...base, ok: false, kind: 'no-tmux', message: `${who} (${system}) has no tmux. Install it there (${install} tmux), or put a tmux binary in ~/.omo-desk/bin/tmux.` };
    }
    if (!f.python) {
        const old = f.pythonOld ? ` (found only Python ${f.pythonOld.split(' ').pop()})` : '';
        return { ...base, ok: false, kind: 'no-python', message: `${who} (${system}) needs Python 3.11 or newer${old}. Install it there (${install} python3), or put one in ~/.omo-desk/python/.` };
    }
    if (!f.bash) {
        return { ...base, ok: false, kind: 'no-bash', message: `${who} (${system}) has no bash on its PATH. Install bash there.` };
    }
    if (!f.home.startsWith('/')) {
        return { ...base, ok: false, kind: 'error', message: `${who} did not report a home folder Omo can use.` };
    }
    const agents = f.agents.length ? ` Agents there: ${f.agents.join(', ')}.` : '';
    return { ...base, ok: true, kind: 'ok', message: `Connected to ${who} (${system}) in ${(ms / 1000).toFixed(1)} s. tmux and Python ${f.pythonVersion} found, so desks can run there.${agents}` };
}

/** Top-level runtime files the remote host may receive. Never dotfiles, tests or dev leftovers. */
const RUNTIME_TOP_RE = /^(?:[A-Za-z0-9_-]+\.(?:py|sh)|LICENSE|UPSTREAM\.md)$/;
/** Inside bridge/ (the bridge and its vendored pure-Python packages): code, data and licence files only. */
const BRIDGE_NAME_RE = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;
const BRIDGE_SKIP_RE = /(?:\.pyc|\.c|,cover|\.orig|\.rej|~)$/;

/** Files of the runtime the remote host needs (allowlist; no tests, caches or dotfiles), sorted. */
export function runtimeFiles(runtimeDir: string): string[] {
    const out: string[] = [];
    const walk = (rel: string, depth: number): void => {
        if (depth > 8) return;
        for (const e of fs.readdirSync(path.join(runtimeDir, rel), { withFileTypes: true })) {
            const r = rel ? `${rel}/${e.name}` : e.name;
            if (depth === 0) {
                if (e.isDirectory() && e.name === 'bridge') walk(r, 1);
                else if (e.isFile() && RUNTIME_TOP_RE.test(e.name)) out.push(r);
                continue;
            }
            if (!BRIDGE_NAME_RE.test(e.name) || e.name === '__pycache__' || e.name === 'tests' || BRIDGE_SKIP_RE.test(e.name)) continue;
            if (e.isDirectory()) walk(r, depth + 1);
            else if (e.isFile()) out.push(r);
        }
    };
    walk('', 0);
    if (!out.includes('omo_spatial_host.py') || !out.includes('bridge/omobridge.py')) throw new RuntimeHostError(`${runtimeDir} is not an Omo runtime folder`);
    return out.sort();
}

const hashCache = new Map<string, string>();
/** Content hash of the runtime: the remote copy is reused until the runtime changes. Cached per process. */
export function runtimeHash(runtimeDir: string): string {
    const cached = hashCache.get(runtimeDir);
    if (cached) return cached;
    const h = crypto.createHash('sha256');
    for (const rel of runtimeFiles(runtimeDir)) {
        const st = fs.statSync(path.join(runtimeDir, rel));
        h.update(`${rel}\0${st.mode & 0o111 ? 'x' : '-'}\0`);
        h.update(fs.readFileSync(path.join(runtimeDir, rel)));
        h.update('\0');
    }
    const hex = h.digest('hex').slice(0, 16);
    hashCache.set(runtimeDir, hex);
    return hex;
}

/**
 * A random id for THIS IDE install, made once and kept in its data dir, so two IDEs on one remote machine never share a
 * tmux socket or data folder (two Macs called "MacBook-Pro" with the same user name included).
 */
export function ideId(dataDir: string): string {
    const file = path.join(dataDir, 'desk-machine-id');
    try {
        const v = fs.readFileSync(file, 'utf8').trim();
        if (/^[0-9a-f]{10}$/.test(v)) return v;
    } catch { /* first use */ }
    const id = crypto.randomBytes(5).toString('hex');
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    try { fs.writeFileSync(file, id + '\n', { mode: 0o600, flag: 'wx' }); } catch {
        try {
            const v = fs.readFileSync(file, 'utf8').trim();                // another process won the race
            if (/^[0-9a-f]{10}$/.test(v)) return v;
        } catch { /* unreadable: replace below */ }
        const tmp = `${file}.${process.pid}.tmp`;                          // a damaged file: replace it, keep one id
        fs.writeFileSync(tmp, id + '\n', { mode: 0o600 });
        fs.renameSync(tmp, file);
    }
    return id;
}

/** Pure: the ssh argv that starts the runtime host on the remote machine. */
export function remoteLaunch(target: string, facts: RemoteFacts, hash: string, ide: string): { file: string; args: string[] } {
    const t = parseSshTarget(target);
    if (!HASH_RE.test(hash)) throw new RuntimeHostError('bad runtime hash');
    const socket = `omo-desk-${ide}`;
    if (!SOCKET_RE.test(socket)) throw new RuntimeHostError(`remote tmux socket '${socket}' is not allowed`);
    for (const p of [facts.home, facts.tmux, facts.python]) {
        if (!p.startsWith('/') || /[\u0000-\u001f\u007f'\\]/.test(p)) throw new RuntimeHostError('the remote machine reported a path Omo cannot use');
    }
    if (/[\u0000-\u001f\u007f'\\]/.test(facts.path)) throw new RuntimeHostError('the remote machine reported a PATH Omo cannot use');
    const desk = `${facts.home.replace(/\/+$/, '')}/.omo-desk`;
    const data = `${desk}/data-${ide}`;
    const lang = facts.os === 'Darwin' ? 'en_US.UTF-8' : 'C.UTF-8';
    const cmd = `umask 077; mkdir -p ${q(data)} && cd ${q(data)} && exec env `
        + `PATH=${q(facts.path)} LANG=${q(lang)} OMO_DATA=${q(data)} OMO_TMUX_SOCKET=${q(socket)} OMO_TMUX=${q(facts.tmux)} OMO_SLEEP_AFTER=0 `
        + `PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 `
        + `${q(facts.python)} -I -B -u ${q(`${desk}/runtime-${hash}/omo_spatial_host.py`)}`;
    // sshd runs the command with the account's login shell (zsh, fish, ...): hand it one POSIX sh command instead.
    return { file: 'ssh', args: [...sshOptions(), '--', t, `/bin/sh -c ${q(cmd)}`] };
}

interface RunResult { code: number | null; stdout: string; stderr: string; ms: number; timedOut: boolean }

/** Run ssh with a hard deadline. Input (if any) is written to its stdin and closed. */
export function runSsh(args: string[], env: NodeJS.ProcessEnv, input: string | NodeJS.ReadableStream | undefined, deadlineMs: number): Promise<RunResult> {
    const t0 = Date.now();
    return new Promise(resolve => {
        const child = cp.spawn('ssh', args, { env: sshEnv(env), stdio: ['pipe', 'pipe', 'pipe'] });
        let stdout = '', stderr = '', timedOut = false, done = false;
        // The deadline resolves on its own: a killed ssh can leave a ProxyCommand child holding the pipes open.
        const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); child.stdout.destroy(); child.stderr.destroy(); finish(null); }, deadlineMs);
        const finish = (code: number | null): void => {
            if (done) return;
            done = true; clearTimeout(timer);
            resolve({ code, stdout, stderr, ms: Date.now() - t0, timedOut });
        };
        child.stdout.on('data', (d: Buffer) => { if (stdout.length < 256 * 1024) stdout += d.toString('utf8'); });
        child.stderr.on('data', (d: Buffer) => { if (stderr.length < 64 * 1024) stderr += d.toString('utf8'); });
        child.on('error', err => { stderr += `\n${err.message}`; finish(127); });
        child.on('close', code => finish(code));
        child.stdin.on('error', () => undefined);
        if (input === undefined) child.stdin.end();
        else if (typeof input === 'string') child.stdin.end(input);
        else input.pipe(child.stdin);
    });
}

export interface ProbeOutcome { result: ProbeResult; facts?: RemoteFacts }

/** Connection test: reachability, the key, then the tools. Bounded (~15 s worst case); never prompts. */
export async function probeMachine(m: { label?: string; target: string }, hash: string, env: NodeJS.ProcessEnv = process.env, deadlineMs = 15000): Promise<ProbeOutcome> {
    let target: string;
    try { target = parseSshTarget(m.target); } catch (e) {
        return { result: { ok: false, kind: 'error', message: (e as Error).message, ms: 0 } };
    }
    const r = await runSsh([...sshOptions(), '--', target, 'sh -s'], env, probeScript(hash), deadlineMs);
    const facts = parseProbe(r.stdout);
    if (!facts) {
        if (r.timedOut) return { result: { ok: false, kind: 'unreachable', message: `${named(m)} did not answer within ${Math.round(deadlineMs / 1000)} s. Is it awake and online?`, ms: r.ms } };
        return { result: { ...classifySshFailure(r.stderr, r.code, m), ms: r.ms } };
    }
    return { result: judgeFacts(facts, m, r.ms), facts };
}

/** Copy the runtime scripts to ~/.omo-desk/runtime-<hash> (atomic: unpack beside it, then rename). */
export async function uploadRuntime(target: string, runtimeDir: string, hash: string, env: NodeJS.ProcessEnv = process.env): Promise<void> {
    const t = parseSshTarget(target);
    if (!HASH_RE.test(hash)) throw new RuntimeHostError('bad runtime hash');
    const files = runtimeFiles(runtimeDir);
    const tar = cp.spawn('tar', ['-czf', '-', '-C', runtimeDir, ...files], { stdio: ['ignore', 'pipe', 'ignore'], env: { PATH: env.PATH || '/usr/bin:/bin', COPYFILE_DISABLE: '1' } });
    const script = `umask 077; D="$HOME/.omo-desk"; mkdir -p "$D" && T=$(mktemp -d "$D/.up-XXXXXX") && tar -xzf - -C "$T" `
        + `&& { if [ -d "$D/runtime-${hash}" ]; then rm -rf "$T"; else mv "$T" "$D/runtime-${hash}"; fi; }`
        // keep this version and the one before it (a second IDE may still run it); older copies go
        + ` && { ls -1dt "$D"/runtime-* 2>/dev/null | tail -n +3 | while IFS= read -r old; do rm -rf "$old"; done; true; }`;
    const r = await runSsh([...sshOptions(), '--', t, `/bin/sh -c ${q(script)}`], env, tar.stdout, 60000);
    if (tar.exitCode === null) tar.kill('SIGKILL');
    if (r.code !== 0) throw new RuntimeHostError(`could not copy the desk runtime: ${(r.stderr.trim().split('\n').pop() || `exit ${r.code}`).slice(0, 160)}`);
}

/** A failed remote start that carries the probe's plain message. */
export class RemoteDeskError extends RuntimeHostError {
    constructor(readonly probe: ProbeResult) { super(probe.message); }
}

/**
 * The same RuntimeHost (requests, ready line, restart back-off, stop), started over ssh. Before every (re)start it
 * probes the machine and copies the runtime if this version is not there yet. If the link drops, ssh exits, pending
 * requests fail with "runtime host stopped", and the next request reconnects: the remote tmux server kept every tab
 * running meanwhile.
 */
export class RemoteRuntimeHost extends RuntimeHost {
    protected facts?: RemoteFacts;
    /** The last probe (for status / messages). */
    lastProbe?: ProbeResult;
    /** After a failed start, further requests fail at once with the same reason until this time (no probe storm). */
    protected failedUntil = 0;
    protected lastFailure?: RemoteDeskError;
    /** Set when the machine was edited or removed: this host never starts again. */
    protected retiredReason?: string;

    constructor(readonly machine: DeskMachine, readonly runtimeDir: string, env: NodeJS.ProcessEnv, readonly ide: string,
        requestTimeoutMs = 20000, readonly retryAfterMs = 15000) {
        super({ dataDir: '', tmuxSocket: `omo-desk-${ide}`, hostScript: '' }, env, requestTimeoutMs);
        parseSshTarget(machine.target);                                 // validate up front
        if (!/^[0-9a-z]{1,40}$/.test(ide)) throw new RuntimeHostError('bad IDE id');
    }

    get remoteHome(): string | undefined {
        return this.facts?.home;
    }

    get running(): boolean { return this.pid !== undefined; }

    /** Stop and never start again (the machine was edited or removed). Open desks then say so instead of reconnecting. */
    retire(reason: string): Promise<void> {
        this.retiredReason = reason;
        return this.stop();
    }

    /** The person fixed something (a passing connection test, a new choice): try again on the next click. */
    clearFailure(): void { this.lastFailure = undefined; this.failedUntil = 0; }

    /** A renamed machine: later messages use the new name. */
    rename(label: string): void { (this.machine as { label: string }).label = label; }

    /** Refuse to start a process when this host was stopped or retired while it probed or uploaded. */
    protected override beforeLaunch(): void {
        if (this.retiredReason) throw new RemoteDeskError({ ok: false, kind: 'error', ms: 0, message: this.retiredReason });
        if (this.stopping) throw new RuntimeHostError('the desk connection was closed while it was starting');
    }

    protected override get maxLineBytes(): number { return 16 * 1024 * 1024; }
    protected override get readyTimeoutMs(): number { return 25000; }
    protected override readyTimeoutError(): RuntimeHostError {
        return new RemoteDeskError({ ok: false, kind: 'error', ms: this.readyTimeoutMs,
            message: `${named(this.machine)} connected but its desk did not start within 25 s. A login script there may be starting another shell or waiting for input.` });
    }
    protected override startFailure(code: number | null, stderr: string): RuntimeHostError {
        const c = classifySshFailure(stderr, code, this.machine);
        return new RemoteDeskError(c.kind === 'error' ? { ...c, message: `The desk on ${named(this.machine)} stopped while starting: ${(stderr.trim().split('\n').pop() || `exit ${code}`).slice(0, 160)}` } : c);
    }

    protected override preflight(): void { /* the probe checks the remote tools */ }

    protected override async spawnHost(): Promise<void> {
        if (this.retiredReason) throw new RemoteDeskError({ ok: false, kind: 'error', ms: 0, message: this.retiredReason });
        if (this.lastFailure && Date.now() < this.failedUntil) throw this.lastFailure;
        try {
            const hash = runtimeHash(this.runtimeDir);
            const { result, facts } = await probeMachine(this.machine, hash, this.env);
            this.lastProbe = result;
            if (!result.ok || !facts) throw new RemoteDeskError(result);
            this.beforeLaunch();
            if (!facts.runtime) await uploadRuntime(this.machine.target, this.runtimeDir, hash, this.env);
            this.facts = { ...facts, runtime: true };
            await super.spawnHost();
            if (this.retiredReason || this.stopping) {          // retired/stopped while it was waiting for ready
                await super.stop();
                throw new RemoteDeskError({ ok: false, kind: 'error', ms: 0, message: this.retiredReason || 'the desk connection was closed while it was starting' });
            }
            this.lastFailure = undefined;
        } catch (err) {
            this.lastFailure = err instanceof RemoteDeskError ? err
                : new RemoteDeskError({ ok: false, kind: 'error', ms: 0, message: `The desk on ${named(this.machine)} could not start: ${(err as Error).message}` });
            this.failedUntil = Date.now() + this.retryAfterMs;
            throw this.lastFailure;
        }
    }

    /**
     * Remove this IDE's desks from the other machine: stop its tmux server (every tab there ends) and delete its data
     * folder. Only for an explicit "forget" and for tests; closing the IDE keeps remote tabs running, like local ones.
     */
    async forgetRemote(): Promise<void> {
        const facts = this.facts;
        await this.stop();
        if (!facts) return;
        const desk = `${facts.home.replace(/\/+$/, '')}/.omo-desk`;
        const cmd = `${q(facts.tmux)} -L ${q(`omo-desk-${this.ide}`)} kill-server 2>/dev/null; rm -rf ${q(`${desk}/data-${this.ide}`)}; true`;
        await runSsh([...sshOptions(), '--', parseSshTarget(this.machine.target), `/bin/sh -c ${q(cmd)}`], this.env, undefined, 15000);
    }

    protected override launchChild(): cp.ChildProcessWithoutNullStreams {
        if (!this.facts) throw new RuntimeHostError('the remote machine was not checked yet');
        const { file, args } = remoteLaunch(this.machine.target, this.facts, runtimeHash(this.runtimeDir), this.ide);
        return cp.spawn(file, args, { env: sshEnv(this.env), stdio: ['pipe', 'pipe', 'pipe'] });
    }
}

/** Pure: validate a machine record from the browser. */
export function cleanMachine(raw: Partial<DeskMachine>, existingIds: string[] = []): DeskMachine {
    const target = parseSshTarget(String(raw?.target ?? ''));
    const label = String(raw?.label ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40) || target;
    let id = String(raw?.id ?? '');
    if (!ID_RE.test(id)) {
        const base = (label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'machine').slice(0, 30);
        id = base; let n = 2;
        while (existingIds.includes(id)) id = `${base}-${n++}`;
    }
    return { id, label, target };
}

interface MachinesFile { machines: DeskMachine[]; desks: Record<string, string> }

/** Saved machines and which desk runs where. One small JSON file (0600) in the IDE's data dir. No secrets in it. */
export class DeskMachineStore {
    constructor(readonly file: string) { }

    read(): MachinesFile {
        try {
            const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
            const machines: DeskMachine[] = [];
            for (const m of Array.isArray(raw?.machines) ? raw.machines.slice(0, 32) : []) {
                try { machines.push(cleanMachine(m, machines.map(x => x.id))); } catch { /* skip a bad row */ }
            }
            const desks: Record<string, string> = {};
            for (const [k, v] of Object.entries(raw?.desks && typeof raw.desks === 'object' ? raw.desks : {})) {
                if (typeof v === 'string' && machines.some(m => m.id === v) && k.length <= 128) desks[k] = v;
            }
            return { machines, desks };
        } catch {
            return { machines: [], desks: {} };
        }
    }

    protected write(data: MachinesFile): void {
        fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
        const tmp = `${this.file}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(data, undefined, 1), { mode: 0o600 });
        fs.renameSync(tmp, this.file);
    }

    list(): DeskMachine[] { return this.read().machines; }
    get(id: string): DeskMachine | undefined { return this.read().machines.find(m => m.id === id); }

    save(raw: Partial<DeskMachine>): DeskMachine {
        const data = this.read();
        const others = data.machines.filter(m => m.id !== raw?.id);
        if (others.length >= 32) throw new RuntimeHostError('at most 32 machines');
        const m = cleanMachine(raw, others.map(x => x.id));
        data.machines = [...others, m];
        this.write(data);
        return m;
    }

    remove(id: string): void {
        const data = this.read();
        data.machines = data.machines.filter(m => m.id !== id);
        for (const [k, v] of Object.entries(data.desks)) if (v === id) delete data.desks[k];
        this.write(data);
    }

    deskMachine(stationId: string): DeskMachine | undefined {
        const data = this.read();
        const id = data.desks[stationId];
        return id ? data.machines.find(m => m.id === id) : undefined;
    }

    setDesk(stationId: string, machineId: string): void {
        const data = this.read();
        if (machineId && !data.machines.some(m => m.id === machineId)) throw new RuntimeHostError('no such machine');
        if (machineId) data.desks[stationId] = machineId; else delete data.desks[stationId];
        this.write(data);
    }
}

/** Which host serves which desk. "This computer" is the default for every desk. */
export class DeskRouter {
    protected readonly remotes = new Map<string, RemoteRuntimeHost>();
    protected readonly byWorkspace = new Map<string, RuntimeHost>();
    protected readonly byView = new Map<string, RuntimeHost>();
    protected ideValue?: string;

    constructor(readonly local: RuntimeHost, readonly store: DeskMachineStore, readonly runtimeDir: string,
        protected readonly env: NodeJS.ProcessEnv = process.env, readonly retryAfterMs = 15000,
        protected readonly makeRemote?: (m: DeskMachine) => RemoteRuntimeHost, ide?: string) {
        this.ideValue = ide;
    }

    /** Made on first remote use only: people with only local desks never get a file written. */
    get ide(): string { return this.ideValue ??= ideId(path.dirname(this.store.file)); }

    /** Forget a cached failure for this machine (a passing test, a fresh choice). */
    clearFailure(machineId: string): void { this.remotes.get(machineId)?.clearFailure(); }
    rename(machineId: string, label: string): void { this.remotes.get(machineId)?.rename(label); }

    /** The host for this machine; a machine whose target changed gets a new host (the old one is retired). */
    remoteFor(machine: DeskMachine): RemoteRuntimeHost {
        let h = this.remotes.get(machine.id);
        if (h && h.machine.target !== machine.target) { this.retire(machine.id, `${h.machine.label} was changed. Click the desk to connect again.`); h = undefined; }
        if (!h) {
            h = this.makeRemote ? this.makeRemote(machine) : new RemoteRuntimeHost(machine, this.runtimeDir, this.env, this.ide, 20000, this.retryAfterMs);
            this.remotes.set(machine.id, h);
        }
        return h;
    }

    /** A machine was edited or removed: its host stops for good; open desks on it say so (never silently reconnect). */
    retire(machineId: string, reason: string): void {
        const h = this.remotes.get(machineId);
        if (!h) return;
        this.remotes.delete(machineId);
        void h.retire(reason).catch(() => undefined);
    }

    isRemote(host: RuntimeHost): boolean { return host !== this.local; }
    /** A remote host that is not connected: nothing to detach there, and no reason to reconnect just to say goodbye. */
    idle(host: RuntimeHost): boolean { return host instanceof RemoteRuntimeHost && !host.running; }
    /** The environment ssh runs with (connection tests use the same one as desks). */
    get sshEnvironment(): NodeJS.ProcessEnv { return this.env; }
    rememberWorkspace(id: string | undefined, host: RuntimeHost): void { if (id) this.byWorkspace.set(id, host); }
    rememberView(id: string | undefined, host: RuntimeHost): void { if (id) this.byView.set(id, host); }
    forgetView(id: string): void { this.byView.delete(id); }
    forWorkspace(id: unknown): RuntimeHost { return (typeof id === 'string' && this.byWorkspace.get(id)) || this.local; }
    forView(id: unknown): RuntimeHost { return (typeof id === 'string' && this.byView.get(id)) || this.local; }

    async stopAll(): Promise<void> {
        await Promise.all([...this.remotes.values()].map(h => h.stop().catch(() => undefined)));
    }

    /** Tests and an explicit "forget": stop every remote tmux server this IDE started and remove its data there. */
    async forgetAll(): Promise<void> {
        await Promise.all([...this.remotes.values()].map(h => h.forgetRemote().catch(() => undefined)));
    }
}
