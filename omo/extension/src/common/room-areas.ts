/**
 * shared room areas — what a room server may tell its members about the areas (rooms) of a shared world: the area name,
 * ONE state word and links to the Discord channel / threads it stands for. Never a card title, a message or a person.
 *
 * Source: `<data>/rooms/<roomId>.areas.json` beside the room file, written by the host's own tooling (read-only from
 * Discord). The server re-reads it when it changes and pushes `areas`; an older app ignores the frame.
 */
export type AreaStateWord = 'needs-you' | 'blocked' | 'done-check' | 'working' | 'quiet';
export interface AreaLink { label: string; url: string }
export interface RoomArea { name: string; state: AreaStateWord; /** when it entered this state (ms) */ since: number; links: AreaLink[] }
export interface RoomAreas { at: number; areas: RoomArea[] }

export const ROOM_AREAS_FORMAT = 'omo-room-areas';
export const ROOM_AREAS_MAX = 24;
export const AREA_LINKS_MAX = 8;
/** The host refreshes every few minutes; older than this the door signs go grey ("not updating"). */
export const ROOM_AREAS_STALE_MS = 20 * 60_000;
const STATES: readonly string[] = ['needs-you', 'blocked', 'done-check', 'working', 'quiet'];
/** Only a Discord channel or thread address: a room server can never make an app open anything else. */
const LINK_RE = /^https:\/\/discord\.com\/channels\/\d{5,25}\/\d{5,25}$/;
const text = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= 60 && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(v);
const time = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** A clean copy of an areas document (known fields only, sizes capped), or undefined when it is not one. */
export function parseRoomAreas(raw: unknown, refuse: (label: string) => boolean = () => false): RoomAreas | undefined {
    const r = raw as { at?: unknown; areas?: unknown };
    if (!r || typeof r !== 'object' || !time(r.at) || !Array.isArray(r.areas)) return undefined;
    const areas: RoomArea[] = [], seen = new Set<string>();
    for (const a of r.areas.slice(0, ROOM_AREAS_MAX) as Array<Record<string, unknown>>) {
        if (!a || typeof a !== 'object' || !text(a.name) || refuse(a.name) || !STATES.includes(a.state as string) || seen.has(a.name.trim().toLowerCase())) continue;
        seen.add(a.name.trim().toLowerCase());
        const links = (Array.isArray(a.links) ? a.links : []).slice(0, AREA_LINKS_MAX)
            .filter((l): l is AreaLink => !!l && text(l.label) && !refuse(l.label) && typeof l.url === 'string' && LINK_RE.test(l.url)).map(l => ({ label: l.label.trim(), url: l.url }));
        areas.push({ name: a.name.trim(), state: a.state as AreaStateWord, since: time(a.since) ? a.since : r.at, links });
    }
    return { at: r.at, areas };
}

/** 'Omo IDE' -> 'omo-ide': the part after `sign-` / `note-` in the ids of an area's boards. */
export const areaSlug = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** The link a click on a board opens: a `sign-<area>` board = its channel (first link); a `note-<area>-<n>` stand = the link it names. */
export function boardLink(doc: RoomAreas | undefined, board: { id: string; label?: string }): AreaLink | undefined {
    const m = /^(sign|note)-(.+)$/.exec(board.id); if (!m || !doc) return undefined;
    const slug = m[1] === 'sign' ? m[2] : m[2].replace(/-\d+$/, ''), area = doc.areas.find(a => areaSlug(a.name) === slug);
    return m[1] === 'sign' ? area?.links[0] : area?.links.find(l => l.label === board.label);
}

/** Ctrl+K: every link of the room you are in, with its area ([] outside a shared room). */
export function areaLinksFor(status: { phase: string; areas?: RoomAreas } | undefined): Array<AreaLink & { area: string }> {
    return status?.phase === 'joined' ? (status.areas?.areas ?? []).flatMap(a => a.links.map(l => ({ ...l, area: a.name }))) : [];
}
