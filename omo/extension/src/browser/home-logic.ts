/**
 * ide-home — pure decisions for "feel like home" (no Theia imports; unit-tested in extension/test/ide-home.test.cjs).
 *
 *   home    the app opened on Omo's own default folder: show the home screen (open / clone / sample / your projects)
 *   reopen  the same, but this device remembers a last project: open it straight away, like an IDE
 *   seat    a real project is open: make sure it has a room (the starter penthouse, no wizard) and seat the
 *           person at desk 1 with the normal IDE layout (files, editor, terminal, Claude) and the world behind it
 *   legacy  the opt-out (omo.home = off, set by the older real-app drivers): the old first-run flow
 */
import type { WorldSpec } from '../common/world-model';
import { placePose } from '../common/omo-agent';

export const HOME_PREF = 'omo.home';
export const LAST_PROJECT_KEY = 'omo.home.last';
/** sessionStorage: the person asked for the home screen in this window; do not bounce them back to the last project. */
export const SKIP_REOPEN_KEY = 'omo.home.skipReopen';
export const SEATED_BODY_CLASS = 'omo-seated';
export const STAND_UP_KEY = 'alt+shift+d';

type Store = Pick<Storage, 'getItem'> | undefined;

export function homeEnabled(storage: Store): boolean { try { return storage?.getItem(HOME_PREF) !== 'off'; } catch { return true; } }

export type HomeDecision = 'home' | 'reopen' | 'seat' | 'legacy';
export function decideHome(input: { enabled: boolean; isHome: boolean; hasRoom: boolean; lastProject?: string; currentProject?: string; skipReopen: boolean }): HomeDecision {
    if (!input.enabled) return 'legacy';
    if (input.isHome) {
        // A person who already built a world in the default folder keeps it (older installs): no home screen over it.
        if (input.hasRoom) return 'legacy';
        if (input.lastProject && input.lastProject !== input.currentProject && !input.skipReopen) return 'reopen';
        return 'home';
    }
    return 'seat';
}

/** The file to open first in a project the person has not opened here before: its README, else a main/index file. */
export function pickStartFile(names: readonly string[]): string | undefined {
    const lower = new Map(names.map(n => [n.toLowerCase(), n]));
    for (const want of ['readme.md', 'readme', 'readme.txt', 'readme.rst']) if (lower.has(want)) return lower.get(want);
    const code = names.filter(n => /^(main|index|app|hello)\.(py|js|ts|go|rs|rb|java|c|cpp)$/i.test(n));
    if (code.length) return code[0];
    return names.find(n => /\.(py|js|ts|go|rs|rb|java|c|cpp|md)$/i.test(n));
}

/** The code file to land in, ready to edit: a main/index/app file, else the only non-test source file at the top. */
export function pickCodeFile(names: readonly string[]): string | undefined {
    const src = names.filter(n => /\.(py|js|ts|go|rs|rb|java|c|cpp)$/i.test(n) && !/(^test_|_test\.|\.test\.|\.spec\.|^tests?\.)/i.test(n));
    return src.find(n => /^(main|index|app)\./i.test(n)) ?? src.find(n => !/^(setup|conftest|util|utils)\./i.test(n)) ?? src[0];
}

/** Where you sit: the stand spot of the world's first desk, looking at its screens (undefined: keep the spawn). */
export function seatPose(world: WorldSpec | undefined): { x: number; z: number; yaw: number; pitch: number } | undefined {
    if (!world) return undefined;
    const desk = world.entities.find(e => e.kind === 'station');
    if (!desk) return undefined;
    const p = placePose(desk, world);
    return { x: p.x, z: p.z, yaw: p.yaw, pitch: -0.08 };
}

/** Right-panel width once Claude Code runs there: room for its answers (~70 columns), never more than half the window. */
export function claudePanelWidth(windowWidth: number): number {
    return Math.round(Math.min(640, windowWidth / 2, Math.max(480, windowWidth * 7 / 18)));
}

/** "~/code/tiny-notes" for the home screen list. */
export function shortPath(full: string, home: string | undefined): string {
    if (home && (full === home || full.startsWith(home.endsWith('/') ? home : `${home}/`))) return `~${full.slice(home.replace(/\/+$/, '').length)}`;
    return full;
}

/**
 * r5 (Kaviru, for the real developers trying the IDE): Help > Send feedback opens the person's own mail
 * app with a prefilled email to support@omo.space carrying the app version and OS. Nothing is sent by
 * the app itself; the person writes the message and presses send in their mail client.
 */
export function feedbackMailto(appVersion: string, appPlatform: string): string {
    const version = (appVersion || 'unknown').trim() || 'unknown';
    const system = (appPlatform || 'unknown').trim() || 'unknown';
    const subject = encodeURIComponent(`Omo Spatial IDE feedback (${version})`);
    const body = encodeURIComponent([
        `App version: ${version}`,
        `System: ${system}`,
        '',
        'What happened:',
        '',
        'What I expected:',
        ''
    ].join('\n'));
    return `mailto:support@omo.space?subject=${subject}&body=${body}`;
}
