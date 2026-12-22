/**
 * smart-arrange — the user's OWN coding agents (Claude Code, Codex, Hermes) as one-shot, tool-less planners.
 *
 * Discovery finds an installed CLI (pinned OMO_SPATIAL_<NAME>_BIN, then PATH, then the usual per-user and Homebrew
 * places); its path never leaves the backend. A run is ONE non-interactive call with exact argv (never a shell), stdin
 * carrying the prompt, cwd a fresh empty temp folder (never the project), the sanitised environment, a hard timeout that
 * kills the whole process group, and bounded output. Each CLI is started with its tools off:
 *   claude  -p --tools "" --strict-mcp-config --setting-sources "" --no-session-persistence --permission-mode dontAsk
 *   codex   exec --ephemeral --skip-git-repo-check -s read-only --disable shell_tool --disable unified_exec -c mcp_servers={}
 *   hermes  -p <profile> -z <prompt> -t bot_room --ignore-rules   (the existing admin call; lease-guarded by the caller)
 * The agent sees only the summary Omo already read (project-facts.ts), never the files themselves.
 */
import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { LocalAgentId } from '../common/world-admin-protocol';
import { LOCAL_AGENT_IDS } from '../common/world-admin-protocol';
import { isExecutable, preferredSearchPath, which } from './runtime-discovery';

export const AGENT_PLAN_TIMEOUT_MS = 150_000;
const OUTPUT_MAX = 256 * 1024;

export function findLocalAgent(id: LocalAgentId, env: NodeJS.ProcessEnv): string | undefined {
    const pinned = env[`OMO_SPATIAL_${id.toUpperCase()}_BIN`] || env[`OMO_${id.toUpperCase()}_BIN`];
    const home = env.HOME || env.USERPROFILE || '';
    const candidates = [
        pinned && path.isAbsolute(pinned) ? pinned : undefined,
        which(id, preferredSearchPath(env.PATH)),
        ...(home && path.isAbsolute(home) ? [path.join(home, '.local', 'bin', id), ...(id === 'claude' ? [path.join(home, '.claude', 'local', 'claude')] : [])] : []),
        `/opt/homebrew/bin/${id}`, `/usr/local/bin/${id}`
    ];
    if (pinned) return isExecutable(candidates[0]) ? real(candidates[0]!) : undefined; // a pin is exact: no silent fallback
    for (const c of candidates) if (isExecutable(c)) return real(c);
    return undefined;
}
const real = (f: string): string | undefined => { try { return fs.realpathSync(f); } catch { return undefined; } };

export function installedAgents(env: NodeJS.ProcessEnv): LocalAgentId[] {
    return LOCAL_AGENT_IDS.filter(id => !!findLocalAgent(id, env));
}

export interface AgentRunResult { text: string; stderr: string; code: number | null; timedOut: boolean }
export type AgentRunner = (executable: string, argv: string[], options: { env: NodeJS.ProcessEnv; cwd: string; timeoutMs: number; input?: string; outputFile?: string }) => Promise<AgentRunResult>;

/** Default runner: no shell, own process group, hard kill on timeout, bounded output; reads `outputFile` when given. */
export const spawnAgent: AgentRunner = (executable, argv, options) => new Promise(resolve => {
    let stdout = '', stderr = '', timedOut = false, settled = false;
    const child = cp.spawn(executable, argv, {
        cwd: options.cwd, env: options.env, shell: false, stdio: [options.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
        detached: process.platform !== 'win32', windowsHide: true
    });
    const kill = (): void => {
        try { if (child.pid && process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL'); }
        catch { try { child.kill('SIGKILL'); } catch { /* gone */ } }
    };
    const timer = setTimeout(() => { timedOut = true; kill(); }, options.timeoutMs);
    child.stdout!.on('data', (c: Buffer) => { stdout += c.toString('utf8'); if (stdout.length > OUTPUT_MAX) kill(); });
    child.stderr!.on('data', (c: Buffer) => { stderr += c.toString('utf8'); if (stderr.length > OUTPUT_MAX) stderr = stderr.slice(-OUTPUT_MAX / 2); });
    if (options.input !== undefined) { child.stdin!.on('error', () => undefined); child.stdin!.end(options.input); }
    const done = (code: number | null): void => {
        if (settled) return; settled = true; clearTimeout(timer);
        let text = stdout;
        if (options.outputFile) { try { const st = fs.statSync(options.outputFile); if (st.size <= OUTPUT_MAX) text = fs.readFileSync(options.outputFile, 'utf8'); } catch { /* no file: stdout */ } }
        resolve({ text: text.slice(0, OUTPUT_MAX), stderr: stderr.slice(-4000), code, timedOut });
    };
    child.on('error', error => { stderr += String(error); done(null); });
    child.on('close', code => done(code));
});

/** The exact argv for a one-shot, tool-less answer. `outFile` is where Codex writes its last message. */
export function agentArgv(id: LocalAgentId, prompt: string, opts: { profile?: string; outFile: string }): { argv: string[]; input?: string; outputFile?: string } {
    if (id === 'claude') return { argv: ['-p', '--output-format', 'text', '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence', '--permission-mode', 'dontAsk'], input: prompt };
    if (id === 'codex') return { argv: ['exec', '--ephemeral', '--skip-git-repo-check', '-s', 'read-only', '--disable', 'shell_tool', '--disable', 'unified_exec', '-c', 'mcp_servers={}', '--color', 'never', '-o', opts.outFile, '-'], input: prompt, outputFile: opts.outFile };
    return { argv: ['-p', opts.profile || 'default', '-z', prompt, '-t', 'bot_room', '--ignore-rules'] };
}

/** A plain reason for a failed agent run (never a path or a key). */
export function agentFailure(title: string, run: AgentRunResult, timeoutMs: number): string {
    const err = `${run.stderr}\n${run.text}`;
    if (run.timedOut) return `${title} did not answer within ${Math.round(timeoutMs / 1000)} seconds`;
    if (/auth|log ?in|sign ?in|signed out|credential|401|unauthori[sz]ed|time limit/i.test(err)) return `${title} is not signed in on this machine (sign in once in a terminal)`;
    if (/rate.?limit|quota|429|usage limit|overloaded/i.test(err)) return `${title} hit a usage limit`;
    if (/ENOENT|not found|EACCES/i.test(err)) return `${title} could not be started`;
    return `${title} stopped with an error${run.code === null ? '' : ` (exit ${run.code})`}`;
}

export function tempCwd(): string { return fs.mkdtempSync(path.join(os.tmpdir(), 'omo-arrange-')); }
