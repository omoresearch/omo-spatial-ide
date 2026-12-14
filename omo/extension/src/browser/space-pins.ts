/**
 * space:arrange B — pinned things: ids the user placed by hand and wants auto-arrange to leave alone. Kept on this
 * device only (localStorage `omo.pins.v1:<world store key>`), never in the shared WorldSpec, so the room server, the
 * world file and other members are unaffected.
 */
const PREFIX = 'omo.pins.v1:';
const ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
type Store = Pick<Storage, 'getItem' | 'setItem'>;
const defaultStore = (): Store | undefined => { try { return typeof localStorage === 'undefined' ? undefined : localStorage; } catch { return undefined; } };

export function readPins(worldKey: string, storage: Store | undefined = defaultStore()): Set<string> {
    try {
        const raw = storage?.getItem(PREFIX + worldKey); if (!raw) return new Set();
        const list: unknown = JSON.parse(raw);
        return new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string' && ID.test(x)).slice(0, 256) : []);
    } catch { return new Set(); }
}
export function writePins(worldKey: string, pins: ReadonlySet<string>, storage: Store | undefined = defaultStore()): void {
    try { storage?.setItem(PREFIX + worldKey, JSON.stringify([...pins].filter(x => ID.test(x)).slice(0, 256))); } catch { /* storage full or blocked: pins stay as they were */ }
}
