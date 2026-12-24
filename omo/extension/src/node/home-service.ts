/**
 * ide-home backend: the facts the home screen needs. Local only; see common/home-protocol.ts.
 * Git runs with no prompts, no hooks, no lazy fetch and only https/ssh transports.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { execFile } from 'node:child_process';
import { ClaudeCommand, cloneName, HomeInfo, HomeTrust, HomeProject, LAUNCHER_README_HEAD, MAX_PROJECTS, newProjectName, OmoHomeService, PROJECT_ROOTS, validCloneUrl } from '../common/home-protocol';

export interface HomeBackendOptions {
    /** The user's home directory (tests: a fixture folder). */
    home?: string;
    /** Where samples and clones go. Default: <home>/Omo (the desktop launcher's default folder). */
    homeFolder?: string;
    /** Extra folders searched for git projects (one level deep), e.g. OMO_HOME_SAMPLES in tests. */
    extraRoots?: string[];
    env?: NodeJS.ProcessEnv;
    git?: string;
}

const SAMPLE_FILES: Record<string, string> = {
    'README.md': '# hello-omo\n\nA tiny sample project to try Omo with.\n\n- `python3 hello.py` prints a greeting.\n- Change the greeting in `hello.py`, save (Ctrl+S / Cmd+S) and run it again in the terminal below.\n- Ask Claude (the panel on the right) to add a feature.\n',
    'hello.py': '#!/usr/bin/env python3\n"""hello-omo: the smallest program to try your first edit on."""\nimport sys\n\n\ndef greet(name: str) -> str:\n    return f"Hello, {name}!"\n\n\nif __name__ == "__main__":\n    print(greet(sys.argv[1] if len(sys.argv) > 1 else "world"))\n',
    '.gitignore': '__pycache__/\n'
};

/** r6: written by the desktop app's File > New Project (packaging/desktop/main-logic.cjs). */
export const NEW_PROJECT_MARKER = '.omo-project';

export class HomeBackend implements OmoHomeService {
    readonly home: string;
    readonly homeFolder: string;
    private readonly extraRoots: string[];
    private readonly env: NodeJS.ProcessEnv;
    private readonly git: string;

    constructor(options: HomeBackendOptions = {}) {
        this.env = options.env ?? process.env;
        this.home = options.home ?? this.env.HOME ?? os.homedir();
        this.homeFolder = options.homeFolder ?? path.join(this.home, 'Omo');
        this.extraRoots = (options.extraRoots ?? (this.env.OMO_HOME_SAMPLES ? [this.env.OMO_HOME_SAMPLES] : [])).filter(p => path.isAbsolute(p));
        this.git = options.git ?? 'git';
    }

    async describe(input: { root?: string }): Promise<HomeInfo> {
        const root = typeof input?.root === 'string' ? input.root : undefined;
        return { isHome: this.isLauncherFolder(root), homeFolder: this.homeFolder, home: this.home, projects: this.findProjects(root), appVersion: this.appVersion(), appPlatform: `${process.platform} ${process.arch}` };
    }

    /** The packaged app's version: packaging stamps the release version into the payload package.json files. */
    private appVersion(): string {
        const candidates = [
            path.join(__dirname, '..', '..', 'package.json'),
            path.join(__dirname, '..', '..', '..', 'package.json'),
            path.join(__dirname, '..', 'package.json'),
            path.join(__dirname, 'package.json')
        ];
        for (const file of candidates) {
            try {
                const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
                if (typeof pkg?.version === 'string' && pkg.version.trim()) return pkg.version;
            } catch { /* next layout */ }
        }
        return 'unknown';
    }

    /**
     * r5 (personas s1): Claude Code keeps folder trust in its own config (`projects[<real folder>].hasTrustDialogAccepted`
     * in `.claude.json` under $CLAUDE_CONFIG_DIR, else ~/.claude.json). The folder here is already trusted in the IDE
     * (the caller only seeds then), so record the same trust there and Claude stops asking a second time — in the panel,
     * at a desk, and after a restart. Existing config is preserved; the write is atomic (temp file + rename, mode 0600
     * because the file can hold an API-key response). Best-effort: false on any problem, never throws.
     */
    async ensureClaudeTrust(input: { root: string }): Promise<boolean> {
        const root = typeof input?.root === 'string' ? input.root : '';
        if (!root || !path.isAbsolute(root)) return false;
        let real: string;
        try {
            if (!fs.statSync(root).isDirectory()) return false;
            real = fs.realpathSync(root);
        } catch { return false; }
        const cfgDir = this.env.CLAUDE_CONFIG_DIR && path.isAbsolute(this.env.CLAUDE_CONFIG_DIR) ? this.env.CLAUDE_CONFIG_DIR : this.home;
        // r5 review S3: a symlinked ~/.claude.json (dotfile managers) must stay a symlink — write through to its target.
        let file = path.join(cfgDir, '.claude.json');
        try {
            if (fs.existsSync(file)) file = fs.realpathSync(file);
        } catch { return false; }
        const readConfig = (): Record<string, unknown> | undefined => {
            if (!fs.existsSync(file)) return {};
            try {
                const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
                return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : undefined;
            } catch { return undefined; } // existing but unreadable: the person's own Claude state, never clobber it
        };
        try {
            // Claude processes rewrite this file often; re-read right before the rename and merge onto the freshest
            // content, so a concurrent Claude write between our read and rename is not lost.
            for (let attempt = 0; attempt < 3; attempt++) {
                const data = readConfig();
                if (!data) return false;
                const before = JSON.stringify(data);
                const rawProjects = data.projects;
                const projects: Record<string, unknown> = rawProjects && typeof rawProjects === 'object' && !Array.isArray(rawProjects) ? rawProjects as Record<string, unknown> : {};
                const current = projects[real];
                const entry: Record<string, unknown> = current && typeof current === 'object' && !Array.isArray(current) ? current as Record<string, unknown> : {};
                if (entry.hasTrustDialogAccepted === true) return true;
                entry.hasTrustDialogAccepted = true;
                projects[real] = entry;
                data.projects = projects;
                fs.mkdirSync(path.dirname(file), { recursive: true });
                const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 10)}`;
                fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
                const freshest = readConfig();
                if (freshest && JSON.stringify(freshest) !== before) {
                    // Claude rewrote the file under us: drop the temp and merge onto the newest content next round.
                    try { fs.rmSync(tmp, { force: true }); } catch { /* temp cleanup is best-effort */ }
                    continue;
                }
                fs.renameSync(tmp, file);
                return true;
            }
            return false;
        } catch { return false; }
    }

    async trustFor(input: { root: string }): Promise<HomeTrust> {
        const root = typeof input?.root === 'string' ? input.root : '';
        if (!root || !path.isAbsolute(root)) return 'ask';
        let real: string, homeReal: string;
        try { real = fs.realpathSync(root); homeReal = fs.realpathSync(this.homeFolder); } catch { return 'ask'; }
        if (real === homeReal) return this.isLauncherFolder(real) ? 'restricted' : 'ask';
        if (path.dirname(real) !== homeReal) return 'ask';
        // r6: File > New Project (desktop app) — an empty project Omo made: its README and marker, nothing else.
        if (fs.existsSync(path.join(real, NEW_PROJECT_MARKER))) {
            try { return fs.readdirSync(real).filter(n => n !== '.git' && n !== '.DS_Store').every(n => n === 'README.md' || n === NEW_PROJECT_MARKER) ? 'trust' : 'ask'; } catch { return 'ask'; }
        }
        if (!/^hello-omo(-\d+)?$/.test(path.basename(real))) return 'ask';
        // The sample is trusted only while it is still Omo's own: the files Omo wrote (any edits to them are the person's).
        try {
            const names = fs.readdirSync(real).filter(n => n !== '.git' && n !== '__pycache__' && n !== '.DS_Store');
            return names.every(n => n in SAMPLE_FILES) && fs.existsSync(path.join(real, 'hello.py')) ? 'trust' : 'ask';
        } catch { return 'ask'; }
    }

    /**
     * No folder, or a folder holding nothing but the launcher's README (any README that starts with its heading). The
     * default folder itself may also hold sub-folders: that is where samples and clones go.
     */
    isLauncherFolder(root: string | undefined): boolean {
        if (!root) return true;
        let entries: string[];
        try { entries = fs.readdirSync(root).filter(e => e !== '.DS_Store'); } catch { return false; }
        let isDefault = false;
        try { isDefault = fs.realpathSync(root) === fs.realpathSync(this.homeFolder); } catch { /* no default folder yet */ }
        if (isDefault) entries = entries.filter(e => { try { return !fs.statSync(path.join(root, e)).isDirectory(); } catch { return true; } });
        if (entries.length === 0) return true;
        if (entries.length !== 1 || entries[0] !== 'README.md') return false;
        try { return fs.readFileSync(path.join(root, 'README.md'), 'utf8').slice(0, 200).startsWith(LAUNCHER_README_HEAD); } catch { return false; }
    }

    findProjects(exclude?: string): HomeProject[] {
        const seen = new Set<string>(), found: HomeProject[] = [];
        const roots = [...this.extraRoots, ...PROJECT_ROOTS.map(r => path.join(this.home, r))];
        for (const root of roots) {
            let names: string[] = [];
            try { if (!fs.statSync(root).isDirectory()) continue; names = fs.readdirSync(root); } catch { continue; }
            for (const name of names.slice(0, 400)) {
                if (name.startsWith('.')) continue;
                const dir = path.join(root, name);
                let real: string;
                try { real = fs.realpathSync(dir); } catch { continue; }
                if (seen.has(real) || (exclude && real === exclude)) continue;
                try {
                    const st = fs.statSync(path.join(dir, '.git'));
                    if (!st.isDirectory()) continue;
                    seen.add(real);
                    found.push({ name, path: real, branch: this.branchOf(dir), modified: this.modified(dir) });
                } catch { /* not a git project */ }
            }
        }
        return found.sort((a, b) => b.modified - a.modified).slice(0, MAX_PROJECTS);
    }
    private branchOf(dir: string): string | undefined {
        try { const head = fs.readFileSync(path.join(dir, '.git', 'HEAD'), 'utf8').trim(); const m = /^ref: refs\/heads\/(.{1,80})$/.exec(head); return m ? m[1] : undefined; } catch { return undefined; }
    }
    private modified(dir: string): number {
        let t = 0;
        for (const f of ['.git/index', '.git/HEAD', '.git/FETCH_HEAD', '.git/logs/HEAD']) { try { t = Math.max(t, fs.statSync(path.join(dir, f)).mtimeMs); } catch { /* missing */ } }
        return Math.round(t);
    }

    async createSample(): Promise<{ path: string }> {
        fs.mkdirSync(this.homeFolder, { recursive: true, mode: 0o755 });
        let dir = path.join(this.homeFolder, 'hello-omo');
        for (let i = 2; fs.existsSync(dir) && !this.isSample(dir); i++) dir = path.join(this.homeFolder, `hello-omo-${i}`);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir);
            for (const [name, text] of Object.entries(SAMPLE_FILES)) fs.writeFileSync(path.join(dir, name), text, { flag: 'wx' });
            await this.run(['init', '-q'], dir).catch(() => undefined);
            await this.run(['add', '-A'], dir).catch(() => undefined);
            await this.run(['-c', 'user.name=Omo', '-c', 'user.email=omo@localhost', 'commit', '-q', '--no-verify', '-m', 'hello-omo: sample project'], dir).catch(() => undefined);
        }
        return { path: fs.realpathSync(dir) };
    }
    private isSample(dir: string): boolean { return fs.existsSync(path.join(dir, 'hello.py')); }

    /** look2: Home > New project — the same empty project as the desktop File > New Project, inside ~/Omo. */
    async createProject(input: { name: string }): Promise<{ path: string }> {
        const title = String(input?.name ?? '').trim().slice(0, 80);
        const base = newProjectName(title);
        if (!base) throw new Error('Type a project name (letters or numbers).');
        fs.mkdirSync(this.homeFolder, { recursive: true, mode: 0o755 });
        let dir = path.join(this.homeFolder, base);
        for (let i = 2; fs.existsSync(dir); i++) dir = path.join(this.homeFolder, `${base}-${i}`);
        fs.mkdirSync(dir);
        fs.writeFileSync(path.join(dir, 'README.md'), `# ${title.replace(/[\r\n]/g, ' ')}\n`, { flag: 'wx' });
        fs.writeFileSync(path.join(dir, NEW_PROJECT_MARKER), 'Made by Omo (New project). Delete this file to be asked about trust like any other folder.\n', { flag: 'wx' });
        await this.run(['init', '-q'], dir).catch(() => undefined);
        if (fs.existsSync(path.join(dir, '.git'))) try { fs.mkdirSync(path.join(dir, '.git', 'info'), { recursive: true }); fs.appendFileSync(path.join(dir, '.git', 'info', 'exclude'), `\n${NEW_PROJECT_MARKER}\n`); } catch { /* no git: nothing to hide */ } // look7
        return { path: fs.realpathSync(dir) };
    }

    async clone(input: { url: string }): Promise<{ path: string }> {
        const url = String(input?.url ?? '').trim();
        if (!validCloneUrl(url)) throw new Error('Paste an https:// or git@ address of a Git repository (for example https://github.com/owner/repo).');
        fs.mkdirSync(this.homeFolder, { recursive: true, mode: 0o755 });
        const base = cloneName(url);
        let dir = path.join(this.homeFolder, base);
        for (let i = 2; fs.existsSync(dir); i++) dir = path.join(this.homeFolder, `${base}-${i}`);
        try {
            await this.run(['-c', 'core.hooksPath=/dev/null', '-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always', '-c', 'protocol.ssh.allow=always',
                'clone', '--quiet', '--no-recurse-submodules', '--', url, dir], this.homeFolder, 180000);
        } catch (error) {
            fs.rmSync(dir, { recursive: true, force: true });
            const text = String(error instanceof Error ? error.message : error);
            throw new Error(/could not read Username|Authentication failed|Permission denied|terminal prompts disabled/i.test(text)
                ? 'That repository was not found, or it is private. Check the address for a typing mistake. If it is private, clone it once in a terminal (Git asks you to sign in there), then use Open folder.'
                : /not found|does not exist/i.test(text) ? 'That repository was not found. Check the address.'
                    : `Clone failed: ${text.split('\n').filter(Boolean).slice(-1)[0] ?? 'unknown error'}`);
        }
        return { path: fs.realpathSync(dir) };
    }

    async claude(): Promise<ClaudeCommand> {
        const pinned = this.env.OMO_SPATIAL_CLAUDE_BIN;
        const candidates = [pinned, ...(this.env.PATH ?? '').split(path.delimiter).filter(d => path.isAbsolute(d)).map(d => path.join(d, 'claude')),
            path.join(this.home, '.local', 'bin', 'claude'), path.join(this.home, '.claude', 'local', 'claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude'];
        for (const c of candidates) {
            if (!c) continue;
            try { if (fs.statSync(c).isFile()) { fs.accessSync(c, fs.constants.X_OK); return { path: c, args: this.claudeModeArgs(), hint: '' }; } } catch { /* next */ }
        }
        return { hint: 'Claude Code is not installed. Install it with: npm install -g @anthropic-ai/claude-code (then reopen this panel).' };
    }

    /**
     * Kaviru's pick ("manual"): Claude inside the IDE starts in manual mode, so it asks before every edit, instead of
     * Claude Code's own auto mode. A person who set their own `permissions.defaultMode` in Claude's settings keeps it.
     */
    private claudeModeArgs(): string[] {
        const dir = this.env.CLAUDE_CONFIG_DIR && path.isAbsolute(this.env.CLAUDE_CONFIG_DIR) ? this.env.CLAUDE_CONFIG_DIR : path.join(this.home, '.claude');
        try {
            const mode = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'))?.permissions?.defaultMode;
            if (typeof mode === 'string' && mode.trim()) return [];
        } catch { /* no or unreadable settings: manual */ }
        return ['--permission-mode', 'manual'];
    }

    private run(args: string[], cwd: string, timeout = 30000): Promise<string> {
        const env: NodeJS.ProcessEnv = { ...this.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '', GIT_NO_LAZY_FETCH: '1',
            GIT_SSH_COMMAND: 'ssh -oBatchMode=yes', GIT_CONFIG_NOSYSTEM: '1' };
        return new Promise((resolve, reject) => execFile(this.git, args, { cwd, env, timeout, maxBuffer: 1 << 20 }, (err, stdout, stderr) => err ? reject(new Error(`${stderr || err.message}`)) : resolve(stdout)));
    }
}

/** Only the four public methods reach the RPC peer (frozen, no prototype). */
export function homeConnection(backend: OmoHomeService): OmoHomeService {
    return Object.freeze(Object.assign(Object.create(null), {
        describe: (input: { root?: string }) => backend.describe(input),
        trustFor: (input: { root: string }) => backend.trustFor(input),
        ensureClaudeTrust: (input: { root: string }) => backend.ensureClaudeTrust(input),
        createSample: () => backend.createSample(),
        createProject: (input: { name: string }) => backend.createProject(input),
        clone: (input: { url: string }) => backend.clone(input),
        claude: () => backend.claude()
    }));
}
