/**
 * host desks — the computer a shared room runs its desks on, and which folder each area uses there.
 *
 * Source: `<data>/rooms/<roomId>.host.json` beside the room file, written on the host by the person who runs the room
 * (`omo-room-server host …`). The server sends it to builders and owners only.
 *
 * It holds a name, an address and folder names. It gives NO access: every person signs in to that computer with their own
 * SSH login, and the room server never sees a key, a login name, a command or a screen.
 */
export interface RoomHost {
    /** Which backend opens desks there (node/desk-host.ts). 'ssh' is the only one now; a later one can be an isolated public workspace. */
    kind: string;
    /** What people see: 'Linux PC'. */
    label: string;
    /** Where, in that backend's own terms. For 'ssh': a full host name or IPv4 address, no user name: 'my-pc.example.net'. */
    address: string;
    /** Area (room name in the world) -> folder in the person's OWN space there: '~' or '~/work/baker'. Never an absolute path. */
    folders: Array<{ area: string; folder: string }>;
}

export const ROOM_HOST_FORMAT = 'omo-room-host';
export const ROOM_HOST_FOLDERS_MAX = 24;
const KIND_RE = /^[a-z][a-z0-9-]{0,31}$/;
/** A plain host name or IPv4 address. Never a user, a port, an option or a second argument. */
const ADDRESS_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,62})(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,62})){0,8}$/;
/** '~' or '~/a/b': a folder inside the person's own home, no '..', no hidden folder, no shell characters. */
const FOLDER_RE = /^~(?:\/[A-Za-z0-9_][A-Za-z0-9._ -]{0,63}){0,6}$/;
const line = (v: unknown, max: number): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= max && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(v);

/**
 * A full name or a complete IPv4 address. Refused: this same computer (the label would lie), and a name without a dot
 * (it could be a private alias in the person's own ssh config, so a map could steer their key to another computer).
 */
export function isHostAddress(v: unknown): v is string {
    if (typeof v !== 'string' || v.length > 253 || !ADDRESS_RE.test(v)) return false;
    const parts = v.toLowerCase().split('.'), last = parts[parts.length - 1];
    if (parts.length < 2) return false;
    if (/^[0-9]/.test(last)) return parts.length === 4 && parts.every(p => /^(?:0|[1-9][0-9]{0,2})$/.test(p) && Number(p) < 256) && parts[0] !== '127' && parts[0] !== '0';
    return last !== 'localhost' && last !== 'localdomain';
}
export const isHostKind = (v: unknown): v is string => typeof v === 'string' && KIND_RE.test(v);
export const isHostFolder = (v: unknown): v is string => typeof v === 'string' && FOLDER_RE.test(v) && !/[ .]$/.test(v);

/** A clean copy (known fields only), or undefined when anything in it is not allowed: half a map could open the wrong folder. */
export function parseRoomHost(raw: unknown): RoomHost | undefined {
    const r = raw as { kind?: unknown; label?: unknown; address?: unknown; folders?: unknown };
    if (!r || typeof r !== 'object' || !isHostKind(r.kind ?? 'ssh') || !line(r.label, 40) || typeof r.address !== 'string'
        // a kind this app does not know is kept, so its desks stop with "update Omo"; dropped, they would open on the person's own computer
        || !((r.kind ?? 'ssh') === 'ssh' ? isHostAddress(r.address) : r.address.length <= 253 && ADDRESS_RE.test(r.address)) || !Array.isArray(r.folders) || r.folders.length > ROOM_HOST_FOLDERS_MAX) return undefined;
    const folders: RoomHost['folders'] = [], seen = new Set<string>();
    for (const f of r.folders as Array<{ area?: unknown; folder?: unknown }>) {
        if (!f || typeof f !== 'object' || !line(f.area, 60) || !isHostFolder(f.folder)) return undefined;
        const key = f.area.trim().toLowerCase();
        if (seen.has(key)) return undefined;
        seen.add(key); folders.push({ area: f.area.trim(), folder: f.folder });
    }
    return { kind: (r.kind ?? 'ssh') as string, label: r.label.trim(), address: r.address.toLowerCase(), folders };
}

/** The folder of an area; undefined = the room owner set none, so the desk opens in the home folder and says so. */
export function hostFolder(host: RoomHost, area: string | undefined): string | undefined {
    const key = area?.trim().toLowerCase();
    return key ? host.folders.find(f => f.area.toLowerCase() === key)?.folder : undefined;
}
