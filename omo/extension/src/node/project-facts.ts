/**
 * smart-arrange — a READ-ONLY summary of the open project, for "arrange it yourself, based on the code base".
 *
 * What is read:
 *   - the file LIST from `git ls-files` (tracked files only, so git-ignored files are never seen), or a bounded walk
 *     when the folder is not a Git repository;
 *   - package.json / pnpm-workspace.yaml / pyproject.toml / requirements.txt of the root and of each workspace part;
 *   - the README's title and first plain line;
 *   - recent Git activity: which folders changed in the last 90 days (`git log --name-only`, no file contents).
 * What is never read: .env files, keys and certificates, node_modules, virtualenvs, build output, anything git-ignored,
 * and the contents of any source file. Git runs with hooks and fsmonitor off and no optional locks, so reading changes
 * nothing in the repository. Every string that leaves this module is relative and passes a secret scan.
 */
import * as cp from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import type { PartKind, ProjectFacts, ProjectPart, ProjectShape } from '../common/project-arrange';
import { looksSecret } from '../common/project-arrange';

const MAX_FILES = 20000;
const MAX_MANIFEST = 256 * 1024;
const SKIP_DIR = /(^|\/)(node_modules|\.git|\.venv|venv|__pycache__|\.mypy_cache|\.pytest_cache|dist|build|out|target|coverage|\.next|\.turbo|\.cache|vendor)(\/|$)/;
const SECRET_FILE = /(^|\/)(\.env(\..*)?|[^/]*\.(pem|key|p12|pfx|crt|cer|der|keystore|jks)|id_(rsa|dsa|ecdsa|ed25519)(\.pub)?|\.npmrc|\.pypirc|\.netrc|credentials(\.json)?|secrets?(\.[a-z]+)?)$/i;
const SECRET_DIR = /(^|\/)(keys|secrets|\.ssh|certs)(\/|$)/i;
const SERVICE_DEPS = /^(express|fastify|koa|hono|@nestjs\/core|@hapi\/hapi|restify|@trpc\/server|apollo-server|graphql-yoga|elysia)$/;
const APP_DEPS = /^(next|vite|react-scripts|@remix-run\/react|nuxt|@sveltejs\/kit|astro|expo|react-native|electron|@angular\/core|vue|svelte|solid-js|gatsby)$/;
const PY_SERVICE = /\b(fastapi|flask|django|starlette|aiohttp|sanic|tornado|litestar)\b/i;

const skip = (rel: string): boolean => SKIP_DIR.test(rel) || SECRET_FILE.test(rel) || SECRET_DIR.test(rel);

function git(root: string, args: string[]): string {
    return cp.execFileSync('git', ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', '-C', root, ...args], {
        encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'],
        env: { PATH: process.env.PATH, HOME: process.env.HOME, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', LC_ALL: 'C' }
    });
}

function listFiles(root: string): { files: string[]; git: boolean } {
    try {
        const top = git(root, ['rev-parse', '--show-toplevel']).trim();
        if (fs.realpathSync(top) === fs.realpathSync(root)) {
            const out = git(root, ['ls-files', '-z', '--cached']);
            return { files: out.split('\0').filter(Boolean).filter(f => !skip(f)).slice(0, MAX_FILES), git: true };
        }
    } catch { /* not a git repo: bounded walk */ }
    const files: string[] = [];
    const walk = (rel: string, depth: number): void => {
        if (files.length >= MAX_FILES || depth > 4) return;
        let entries: fs.Dirent[] = [];
        try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
            const r = rel ? `${rel}/${e.name}` : e.name;
            if (e.name.startsWith('.') && e.name !== '.github') continue;
            if (skip(r) || e.isSymbolicLink()) continue;
            if (e.isDirectory()) walk(r, depth + 1); else if (e.isFile()) files.push(r);
        }
    };
    walk('', 0);
    return { files, git: false };
}

function readSmall(root: string, rel: string): string | undefined {
    if (skip(rel)) return undefined;
    try {
        const base = fs.realpathSync(root);
        const real = fs.realpathSync(path.join(root, rel));
        if (!real.startsWith(base + path.sep)) return undefined; // no symlink escapes
        const st = fs.statSync(real);
        if (!st.isFile() || st.size > MAX_MANIFEST) return undefined;
        return fs.readFileSync(real, 'utf8');
    } catch { return undefined; }
}

interface Pkg { name?: string; scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string>; workspaces?: string[] | { packages?: string[] } }
function readPkg(root: string, rel: string): Pkg | undefined {
    const text = readSmall(root, rel); if (!text) return undefined;
    try { const v = JSON.parse(text); return v && typeof v === 'object' && !Array.isArray(v) ? v as Pkg : undefined; } catch { return undefined; }
}
const clean = (s: unknown, max = 60): string | undefined => {
    if (typeof s !== 'string') return undefined;
    // eslint-disable-next-line no-control-regex
    const v = s.replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
    return v && !looksSecret(v) ? v : undefined;
};

/** Expand simple workspace globs ("apps/*", "packages/ui") against the file list: dirs holding a package.json. */
function expandWorkspaces(patterns: string[], files: string[]): string[] {
    const dirs = new Set<string>();
    const pkgDirs = files.filter(f => f.endsWith('/package.json')).map(f => f.slice(0, -'/package.json'.length));
    for (const raw of patterns.slice(0, 50)) {
        if (typeof raw !== 'string') continue;
        const p = raw.replace(/^\.\//, '').replace(/\/+$/, '');
        if (!p || p.startsWith('!') || p.includes('..')) continue;
        const re = new RegExp('^' + p.split('/').map(seg => seg === '**' ? '.*' : seg.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')).join('/') + '$');
        for (const d of pkgDirs) if (re.test(d)) dirs.add(d);
    }
    return [...dirs].sort();
}

function pnpmWorkspaces(text: string | undefined): string[] {
    if (!text) return [];
    const out: string[] = []; let inPk = false;
    for (const line of text.split('\n')) {
        if (/^packages\s*:/.test(line)) { inPk = true; continue; }
        if (inPk) { const m = /^\s*-\s*['"]?([^'"#]+?)['"]?\s*(#.*)?$/.exec(line); if (m) out.push(m[1].trim()); else if (/^\S/.test(line)) inPk = false; }
    }
    return out;
}

function partKind(rel: string, pkg: Pkg | undefined): PartKind {
    const deps = Object.keys({ ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) });
    const top = rel.split('/')[0];
    if (/^(services?|apis?|servers?|backend|workers?|functions)$/.test(top) || (deps.some(d => SERVICE_DEPS.test(d)) && !deps.some(d => APP_DEPS.test(d)))) return 'service';
    if (/^(shared|common|core|lib|libs|utils?|types|config)$/.test(rel.split('/').pop() ?? '') && !pkg?.scripts?.dev && !pkg?.scripts?.start) return 'lib';
    if (/^(apps?|web|frontend|sites?|clients?)$/.test(top) || deps.some(d => APP_DEPS.test(d)) || !!pkg?.scripts?.dev || !!pkg?.scripts?.start) return 'app';
    if (/^(tests?|e2e|__tests__|spec)$/.test(top)) return 'tests';
    if (/^(docs?|documentation)$/.test(top)) return 'docs';
    if (/^(infra|deploy|ops|terraform|k8s|charts|\.github)$/.test(top)) return 'infra';
    return 'lib';
}

function stackOf(pkg: Pkg | undefined): string[] {
    const deps = Object.keys({ ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) });
    const known = ['next', 'react', 'vite', 'vue', 'svelte', 'astro', 'electron', 'express', 'fastify', 'koa', 'hono', '@nestjs/core', 'prisma', 'drizzle-orm', 'vitest', 'jest', 'playwright', 'tailwindcss'];
    return deps.filter(d => known.includes(d)).map(d => d.replace('@nestjs/core', 'nest')).slice(0, 5);
}

function runner(files: string[]): 'npm' | 'pnpm' | 'yarn' | 'bun' {
    return files.includes('pnpm-lock.yaml') ? 'pnpm' : files.includes('yarn.lock') ? 'yarn' : files.includes('bun.lockb') || files.includes('bun.lock') ? 'bun' : 'npm';
}
function scriptCmd(pm: string, script: string, ws?: string): string {
    if (ws) return pm === 'pnpm' ? `pnpm --filter ${ws} ${script}` : pm === 'yarn' ? `yarn workspace ${ws} ${script}` : pm === 'bun' ? `bun run --filter ${ws} ${script}` : `npm run ${script} -w ${ws}`;
    if (script === 'test') return `${pm} test`;
    return pm === 'yarn' ? `yarn ${script}` : `${pm} run ${script}`;
}

function recentByDir(root: string, isGit: boolean, tracked: ReadonlySet<string>): Map<string, number> {
    const counts = new Map<string, number>();
    if (!isGit) return counts;
    try {
        const out = git(root, ['log', '--since=90.days', '-n', '300', '--name-only', '--pretty=format:%x00']);
        for (const commit of out.split('\0')) {
            const seen = new Set<string>();
            for (const f of commit.split('\n').map(s => s.trim()).filter(Boolean).filter(f => !skip(f) && tracked.has(f))) { // only files tracked now, with the same filter as the file list
                const parts = f.split('/');
                for (let i = 1; i <= Math.min(2, parts.length - 1); i++) seen.add(parts.slice(0, i).join('/'));
                seen.add('.');
            }
            for (const d of seen) counts.set(d, (counts.get(d) ?? 0) + 1);
        }
    } catch { /* no history */ }
    return counts;
}

function readme(root: string, files: string[]): string | undefined {
    const rel = files.find(f => /^readme(\.md|\.rst|\.txt)?$/i.test(f)); if (!rel) return undefined;
    const text = readSmall(root, rel); if (!text) return undefined;
    const lines = text.split('\n').map(l => l.trim()).filter(l => l && !looksSecret(l));
    const title = lines.find(l => l.startsWith('#'))?.replace(/^#+\s*/, '');
    const line = lines.find(l => !l.startsWith('#') && !l.startsWith('!') && !l.startsWith('[') && !l.startsWith('<') && l.length > 8);
    return clean([title, line].filter(Boolean).join(' — '), 160);
}

/** Read the project at `root` (read-only). Never throws for a bad project; returns shape 'unknown' instead. */
export async function readProjectFacts(root: string): Promise<ProjectFacts> {
    const { files, git: isGit } = listFiles(root);
    const recent = recentByDir(root, isGit, new Set(files));
    const rootPkg = files.includes('package.json') ? readPkg(root, 'package.json') : undefined;
    const pm = runner(files);
    const name = clean(rootPkg?.name) ?? clean(path.basename(root)) ?? 'project';
    const countUnder = (dir: string): number => dir === '.' ? files.length : files.filter(f => f.startsWith(dir + '/')).length;
    const parts: ProjectPart[] = [];
    const ws = rootPkg?.workspaces;
    const wsPatterns = [...(Array.isArray(ws) ? ws : Array.isArray(ws?.packages) ? ws!.packages! : []),
        ...pnpmWorkspaces(files.includes('pnpm-workspace.yaml') ? readSmall(root, 'pnpm-workspace.yaml') : undefined)];
    let wsDirs = expandWorkspaces(wsPatterns, files);
    const listed = new Set(wsDirs);
    // A top-level folder with its own package.json that the workspaces do not list (e.g. an app kept beside a
    // framework monorepo) is a part too; recent activity decides whether it makes the cut.
    if (wsDirs.length) for (const f of files) {
        const m = /^([^/]+)\/package\.json$/.exec(f);
        if (m && !wsDirs.includes(m[1]) && !wsDirs.some(d => d.startsWith(m[1] + '/'))) wsDirs.push(m[1]);
    }
    if (!wsDirs.length) wsDirs = files.filter(f => /^(apps|packages|services|libs)\/[^/]+\/package\.json$/.test(f)).map(f => f.slice(0, -'/package.json'.length));
    const hasPy = files.some(f => /^(pyproject\.toml|setup\.py|setup\.cfg|requirements\.txt)$/.test(f));
    const shape: ProjectShape = wsDirs.length >= 2 ? 'monorepo' : rootPkg ? 'single-app' : hasPy ? 'python' : files.length ? 'other' : 'unknown';

    let test: string | undefined, build: string | undefined;
    if (shape === 'monorepo') {
        // The busiest parts first (recent commits, then size), so a big monorepo shows where the work is, not the alphabet.
        const ranked = [...wsDirs].sort((a, b) => (recent.get(b) ?? 0) - (recent.get(a) ?? 0) || countUnder(b) - countUnder(a) || a.localeCompare(b));
        for (const dir of ranked.slice(0, 12)) {
            const pkg = readPkg(root, `${dir}/package.json`);
            const wsName = clean(pkg?.name) ?? dir;
            const s = pkg?.scripts ?? {};
            // A folder the workspaces do not list runs from inside it.
            const cmd = (script: string): string => listed.has(dir) ? scriptCmd(pm, script, wsName) : `cd ${dir} && ${scriptCmd(pm, script)}`;
            parts.push({ path: dir, name: clean(pkg?.name?.replace(/^@[^/]+\//, '')) ?? path.basename(dir), kind: partKind(dir, pkg), stack: stackOf(pkg), files: countUnder(dir),
                recent: recent.get(dir) ?? 0, dev: s.dev ? cmd('dev') : s.start ? cmd('start') : undefined,
                test: s.test ? cmd('test') : undefined, build: s.build ? cmd('build') : undefined });
        }
        test = rootPkg?.scripts?.test ? scriptCmd(pm, 'test') : undefined;
        build = rootPkg?.scripts?.build ? scriptCmd(pm, 'build') : undefined;
    } else if (shape === 'single-app') {
        const s = rootPkg?.scripts ?? {};
        test = s.test ? scriptCmd(pm, 'test') : undefined; build = s.build ? scriptCmd(pm, 'build') : undefined;
        parts.push({ path: '.', name, kind: partKind('.', rootPkg) === 'service' ? 'service' : 'app', stack: stackOf(rootPkg), files: files.length, recent: recent.get('.') ?? 0,
            dev: s.dev ? scriptCmd(pm, 'dev') : s.start ? scriptCmd(pm, 'start') : undefined, test, build });
        // Big top folders of a single app (src/components, src/app, ...) are its parts too.
        const sub = [...new Set(files.filter(f => /^src\/[^/]+\//.test(f)).map(f => f.split('/').slice(0, 2).join('/')))]
            .map(d => ({ d, n: countUnder(d) })).filter(x => x.n >= 1).sort((a, b) => b.n - a.n).slice(0, 4);
        for (const { d, n } of sub) parts.push({ path: d, name: path.basename(d), kind: 'lib', stack: [], files: n, recent: recent.get(d) ?? 0 });
    } else if (shape === 'python') {
        const pyproject = readSmall(root, 'pyproject.toml') ?? '';
        const reqs = readSmall(root, 'requirements.txt') ?? '';
        const pkgDirs = [...new Set(files.filter(f => /^(src\/)?[A-Za-z_]\w*\/__init__\.py$/.test(f)).map(f => f.slice(0, -'/__init__.py'.length)))]
            .filter(d => !/^(src\/)?tests?$/.test(d));
        const service = PY_SERVICE.test(pyproject + '\n' + reqs);
        const cli = /^\s*\[project\.scripts\]\s*\n\s*([\w.-]+)\s*=/m.exec(pyproject)?.[1];
        const fw = (pyproject + '\n' + reqs).match(PY_SERVICE)?.[0]?.toLowerCase();
        pkgDirs.sort((a, b) => (recent.get(b) ?? 0) - (recent.get(a) ?? 0) || countUnder(b) - countUnder(a));
        const main = pkgDirs.find(d => !/^(src\/)?(scripts?|tools?|bin)$/.test(d)) ?? pkgDirs[0];
        for (const d of pkgDirs.slice(0, 6)) parts.push({ path: d, name: path.basename(d), kind: service && d === main ? 'service' : 'lib', stack: fw && d === main ? [fw] : [],
            files: countUnder(d), recent: recent.get(d) ?? 0, dev: clean(cli) });
        test = /\[tool\.pytest|pytest/.test(pyproject + reqs) || files.some(f => /^tests?\//.test(f)) ? 'pytest' : undefined;
        if (!parts.length) parts.push({ path: '.', name, kind: 'lib', stack: [], files: files.length, recent: recent.get('.') ?? 0 });
    } else if (files.length) {
        parts.push({ path: '.', name, kind: 'app', stack: [], files: files.length, recent: recent.get('.') ?? 0 });
    }
    // Top-level tests / docs / infra folders are their own parts in every shape.
    for (const t of [...new Set(files.filter(f => f.includes('/')).map(f => f.split('/')[0]))]) {
        const kind = partKind(t, undefined);
        if ((kind === 'tests' || kind === 'docs' || kind === 'infra') && !parts.some(p => p.path === t)) parts.push({ path: t, name: t, kind, stack: [], files: countUnder(t), recent: recent.get(t) ?? 0 });
    }
    const facts: ProjectFacts = { name, shape, parts: parts.slice(0, 16), test: clean(test), build: clean(build), readme: readme(root, files), files: files.length, git: isGit };
    // Last line of defence: nothing absolute, nothing that looks like a key.
    const text = JSON.stringify(facts);
    if (text.includes(root) || looksSecret(text)) return { name: 'project', shape, parts: facts.parts.map(p => ({ ...p, dev: undefined, test: undefined, build: undefined })), files: facts.files, git: isGit };
    return facts;
}
