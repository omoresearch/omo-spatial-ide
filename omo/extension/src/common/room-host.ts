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
    /** What people see: 'Linux PC'. */
    label: string;
    /** SSH address, no user name: 'my-pc.tailnet.ts.net'. */
    address: string;
    /** Area (room name in the world) -> folder in the person's OWN home on that computer: '~' or '~/work/baker'. */
    folders: Array<{ area: string; folder: string }>;
}

export const ROOM_HOST_FORMAT = 'omo-room-host';
export const ROOM_HOST_FOLDERS_MAX = 24;
/** A plain host name or IPv4 address. Never a user, a port, an option or a second argument. */
const ADDRESS_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,62})(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,62})){0,8}$/;
/** '~' or '~/a/b': a folder inside the person's own home, no '..', no hidden folder, no shell characters. */
const FOLDER_RE = /^~(?:\/[A-Za-z0-9_][A-Za-z0-9._ -]{0,63}){0,6}$/;
const line = (v: unknown, max: number): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= max && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(v);

export const isHostAddress = (v: unknown): v is string => typeof v === 'string' && v.length <= 253 && ADDRESS_RE.test(v);
export const isHostFolder = (v: unknown): v is string => typeof v === 'string' && FOLDER_RE.test(v) && !/[ .]$/.test(v);

/** A clean copy (known fields only), or undefined when anything in it is not allowed: half a map could open the wrong folder. */
export function parseRoomHost(raw: unknown): RoomHost | undefined {
    const r = raw as { label?: unknown; address?: unknown; folders?: unknown };
    if (!r || typeof r !== 'object' || !line(r.label, 40) || !isHostAddress(r.address) || !Array.isArray(r.folders) || r.folders.length > ROOM_HOST_FOLDERS_MAX) return undefined;
    const folders: RoomHost['folders'] = [], seen = new Set<string>();
    for (const f of r.folders as Array<{ area?: unknown; folder?: unknown }>) {
        if (!f || typeof f !== 'object' || !line(f.area, 60) || !isHostFolder(f.folder)) return undefined;
        const key = f.area.trim().toLowerCase();
        if (seen.has(key)) return undefined;
        seen.add(key); folders.push({ area: f.area.trim(), folder: f.folder });
    }
    return { label: r.label.trim(), address: r.address.toLowerCase(), folders };
}

/** The folder of an area; undefined = the room owner set none, so the desk opens in the home folder and says so. */
export function hostFolder(host: RoomHost, area: string | undefined): string | undefined {
    const key = area?.trim().toLowerCase();
    return key ? host.folders.find(f => f.area.toLowerCase() === key)?.folder : undefined;
}
