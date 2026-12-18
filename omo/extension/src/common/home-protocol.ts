/**
 * ide-home — "feel like home": the first launch opens YOUR project, not a place.
 *
 * The backend answers four things for the home screen, all local to this machine:
 *   describe(root)  is the open folder Omo's own default folder (~/Omo with only the launcher README, or none)?
 *                   plus the git projects found in the usual places (~/code, ~/dev, ~/projects, ...), newest first.
 *   createSample()  writes a tiny sample project (~/Omo/hello-omo) and returns its path.
 *   clone(url)      git clone of an https:// or git@ URL into ~/Omo/<name> (no prompts, no hooks, no file/ext protocols).
 *   claude()        the Claude Code command for the Claude panel, or why it is missing.
 * Nothing here starts an agent, sends anything, or reads file contents beyond a README's first line and .git/HEAD.
 */
export const OMO_HOME_PATH = '/services/omo-home';
export const OmoHomeService = Symbol('OmoHomeService');

/** The README the desktop launcher writes into a new default folder (packaging/desktop-launch.cjs ensureWorkspace). */
export const LAUNCHER_README_HEAD = '# Omo workspace';
export const MAX_PROJECTS = 8;
/** Folders (under the home directory) searched one level deep for git projects. */
export const PROJECT_ROOTS = ['code', 'dev', 'projects', 'Projects', 'src', 'repos', 'git', 'work', 'Developer', 'Documents/GitHub', 'Omo'];

export interface HomeProject { name: string; path: string; branch?: string; modified: number }
export interface HomeInfo {
    /** The open folder is Omo's own default folder (or no folder is open): show the home screen. */
    isHome: boolean;
    /** Where new samples and clones go (the default Omo folder). */
    homeFolder: string;
    /** The user's home directory (for "~/..." paths on the home screen). */
    home: string;
    /** Git projects on this computer, newest first (at most MAX_PROJECTS). */
    projects: HomeProject[];
    /** r5: the running app version (stamped into the packaged payload) and host platform, for Send feedback. */
    appVersion: string;
    appPlatform: string;
}
/** `args` go before the first prompt (the permission mode: manual unless the person set their own default). */
export interface ClaudeCommand { path?: string; args?: string[]; hint: string }
export type HomeTrust = 'trust' | 'restricted' | 'ask';

export interface OmoHomeService {
    describe(input: { root?: string }): Promise<HomeInfo>;
    /**
     * Trust for folders Omo made itself, without Theia's prompt: 'trust' for the hello-omo sample (Omo wrote every file),
     * 'restricted' for the default folder itself (nothing to run there; trusting it would trust every clone under it),
     * 'ask' for everything else (Theia's own prompt, unchanged).
     */
    trustFor(input: { root: string }): Promise<HomeTrust>;
    /**
     * r5 (personas s1): the folder is trusted in the IDE already, so record that trust where Claude Code
     * keeps its own (`projects[<folder>].hasTrustDialogAccepted` in the config file Claude reads), so
     * Claude does not ask a second time. Only ever called for a folder the person trusted in the IDE.
     * Best-effort: resolves false when seeding was not possible; never throws.
     */
    ensureClaudeTrust(input: { root: string }): Promise<boolean>;
    createSample(): Promise<{ path: string }>;
    /** look2: an empty git project ~/Omo/<name> (README + the New Project marker), never overwriting a folder. */
    createProject(input: { name: string }): Promise<{ path: string }>;
    clone(input: { url: string }): Promise<{ path: string }>;
    claude(): Promise<ClaudeCommand>;
}

/** https://host/owner/repo(.git) or git@host:owner/repo(.git). No file:, ext::, local paths, options or spaces. */
export function validCloneUrl(url: string): boolean {
    const u = url.trim();
    if (u.length > 300 || /\s/.test(u) || u.startsWith('-')) return false;
    return /^https:\/\/[A-Za-z0-9.-]+(:\d+)?\/[A-Za-z0-9._~\/-]+$/.test(u) || /^git@[A-Za-z0-9.-]+:[A-Za-z0-9._~\/-]+$/.test(u);
}
/** look2: the folder name a new project gets: lower-case words joined by '-', safe characters only, at most 60. */
export function newProjectName(name: string): string {
    return String(name ?? '').trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[.-]+|[.-]+$/g, '').replace(/-{2,}/g, '-').slice(0, 60).replace(/[.-]+$/, '');
}
/** The folder name a clone gets: the last path part without .git, safe characters only. */
export function cloneName(url: string): string {
    const last = url.trim().replace(/\/+$/, '').split(/[\/:]/).pop() ?? '';
    const name = last.replace(/\.git$/i, '').replace(/[^A-Za-z0-9._-]/g, '-').replace(/^[.-]+/, '').slice(0, 60);
    return name || 'project';
}
