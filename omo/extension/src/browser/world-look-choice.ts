/**
 * look3 (Kaviru, 19 Dec 2026: "C looks better but maybe we give the users a chance to customize") — the bright hall's
 * world look, picked per person in Settings > Room > World look (or ⌘K "World look: …").
 *
 *   C — Bright (today's look2), the default;  A — Warm painterly;  B — Realistic.
 *
 * All three ship inside the app (one office-hall kit: C at the kit root, A and B under looks/<id>/ with only the files
 * that differ), so a switch never downloads anything. The choice is a local setting (localStorage `omo.worldLook`):
 * no account, remembered across restarts on that Mac. Pure helpers here; RoomScene does the switching.
 */
export type WorldLookId = 'C' | 'A' | 'B';
export const DEFAULT_WORLD_LOOK: WorldLookId = 'C';
export const WORLD_LOOK_KEY = 'omo.worldLook';
export const WORLD_LOOK_EVENT = 'omo:world-look';

export const WORLD_LOOKS: ReadonlyArray<{ id: WorldLookId; label: string; hint: string }> = [
    { id: 'C', label: 'Bright', hint: 'Default. Clean daylight office.' },
    { id: 'A', label: 'Warm painterly', hint: 'Golden-hour light, soft painted colours.' },
    { id: 'B', label: 'Realistic', hint: 'Natural daylight, real-world materials.' }
];

export function isWorldLook(v: unknown): v is WorldLookId { return v === 'C' || v === 'A' || v === 'B'; }

/** The saved look, or the default (C) when none / unreadable / unknown. */
export function readWorldLook(storage: Pick<Storage, 'getItem'> | undefined = safeStorage()): WorldLookId {
    try { const v = storage?.getItem(WORLD_LOOK_KEY); return isWorldLook(v) ? v : DEFAULT_WORLD_LOOK; } catch { return DEFAULT_WORLD_LOOK; }
}

/** Save the look (the default is stored as C too, so a later default change does not flip a person's pick). */
export function saveWorldLook(id: WorldLookId, storage: Pick<Storage, 'setItem'> | undefined = safeStorage()): boolean {
    if (!isWorldLook(id)) return false;
    try { storage?.setItem(WORLD_LOOK_KEY, id); return true; } catch { return false; }
}

/** Files a look may override inside the office-hall kit. Anything else (plants, desk instances) is shared from the root. */
export const LOOK_FILES = ['office.glb', 'desk_proto.glb', 'sky.jpg', 'probe.exr', 'lm_arch.jpg', 'lm_own.jpg', 'lm_floor.jpg', 'lm_cc0.jpg', 'look.json'] as const;

/**
 * Kit-relative path of `file` for `look`. C is the kit root (exactly look2). A/B read their own copy when the look's
 * look.json lists it in `files`; a file it does not list falls back to the root (shared with C).
 */
export function lookFilePath(look: WorldLookId, file: string, overridden?: readonly string[]): string {
    if (look === 'C') return file;
    if (file === 'look.json') return `looks/${look}/look.json`;
    return (overridden ?? LOOK_FILES).includes(file) ? `looks/${look}/${file}` : file;
}

function safeStorage(): Storage | undefined { try { return typeof localStorage !== 'undefined' ? localStorage : undefined; } catch { return undefined; } }
