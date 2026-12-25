// GENERATED from omo/extension/src/common/room-areas.ts (sha256 cc2c05991db1927bef61334fa813b9c33f1aae594afab7dcac6549481f0ea549). Do not edit.
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.areaSlug = exports.ROOM_AREAS_STALE_MS = exports.AREA_LINKS_MAX = exports.ROOM_AREAS_MAX = exports.ROOM_AREAS_FORMAT = void 0;
exports.parseRoomAreas = parseRoomAreas;
exports.boardLink = boardLink;
exports.areaLinksFor = areaLinksFor;
exports.ROOM_AREAS_FORMAT = 'omo-room-areas';
exports.ROOM_AREAS_MAX = 24;
exports.AREA_LINKS_MAX = 8;
/** The host refreshes every few minutes; older than this the door signs go grey ("not updating"). */
exports.ROOM_AREAS_STALE_MS = 20 * 60000;
const STATES = ['needs-you', 'blocked', 'done-check', 'working', 'quiet'];
/** Only a Discord channel or thread address: a room server can never make an app open anything else. */
const LINK_RE = /^https:\/\/discord\.com\/channels\/\d{5,25}\/\d{5,25}$/;
const text = (v) => typeof v === 'string' && v.trim().length > 0 && v.length <= 60 && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(v);
const time = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
/** A clean copy of an areas document (known fields only, sizes capped), or undefined when it is not one. */
function parseRoomAreas(raw, refuse = () => false) {
    const r = raw;
    if (!r || typeof r !== 'object' || !time(r.at) || !Array.isArray(r.areas))
        return undefined;
    const areas = [], seen = new Set();
    for (const a of r.areas.slice(0, exports.ROOM_AREAS_MAX)) {
        if (!a || typeof a !== 'object' || !text(a.name) || refuse(a.name) || !STATES.includes(a.state) || seen.has(a.name.trim().toLowerCase()))
            continue;
        seen.add(a.name.trim().toLowerCase());
        const links = (Array.isArray(a.links) ? a.links : []).slice(0, exports.AREA_LINKS_MAX)
            .filter((l) => !!l && text(l.label) && !refuse(l.label) && typeof l.url === 'string' && LINK_RE.test(l.url)).map(l => ({ label: l.label.trim(), url: l.url }));
        areas.push({ name: a.name.trim(), state: a.state, since: time(a.since) ? a.since : r.at, links });
    }
    return { at: r.at, areas };
}
/** 'Omo IDE' -> 'omo-ide': the part after `sign-` / `note-` in the ids of an area's boards. */
const areaSlug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
exports.areaSlug = areaSlug;
/** The link a click on a board opens: a `sign-<area>` board = its channel (first link); a `note-<area>-<n>` stand = the link it names. */
function boardLink(doc, board) {
    const m = /^(sign|note)-(.+)$/.exec(board.id);
    if (!m || !doc)
        return undefined;
    const slug = m[1] === 'sign' ? m[2] : m[2].replace(/-\d+$/, ''), area = doc.areas.find(a => (0, exports.areaSlug)(a.name) === slug);
    return m[1] === 'sign' ? area?.links[0] : area?.links.find(l => l.label === board.label);
}
/** Ctrl+K: every link of the room you are in, with its area ([] outside a shared room). */
function areaLinksFor(status) {
    return status?.phase === 'joined' ? (status.areas?.areas ?? []).flatMap(a => a.links.map(l => ({ ...l, area: a.name }))) : [];
}
