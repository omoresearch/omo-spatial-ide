// GENERATED from omo/extension/src/common/room-host.ts (sha256 e758629cf9625cdbde9650c060b66c1b32f53e60f9da451c5f3e9656972dbbc1). Do not edit.
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isHostFolder = exports.isHostAddress = exports.ROOM_HOST_FOLDERS_MAX = exports.ROOM_HOST_FORMAT = void 0;
exports.parseRoomHost = parseRoomHost;
exports.hostFolder = hostFolder;
exports.ROOM_HOST_FORMAT = 'omo-room-host';
exports.ROOM_HOST_FOLDERS_MAX = 24;
/** A plain host name or IPv4 address. Never a user, a port, an option or a second argument. */
const ADDRESS_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,62})(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,62})){0,8}$/;
/** '~' or '~/a/b': a folder inside the person's own home, no '..', no hidden folder, no shell characters. */
const FOLDER_RE = /^~(?:\/[A-Za-z0-9_][A-Za-z0-9._ -]{0,63}){0,6}$/;
const line = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(v);
const isHostAddress = (v) => typeof v === 'string' && v.length <= 253 && ADDRESS_RE.test(v);
exports.isHostAddress = isHostAddress;
const isHostFolder = (v) => typeof v === 'string' && FOLDER_RE.test(v) && !/[ .]$/.test(v);
exports.isHostFolder = isHostFolder;
/** A clean copy (known fields only), or undefined when anything in it is not allowed: half a map could open the wrong folder. */
function parseRoomHost(raw) {
    const r = raw;
    if (!r || typeof r !== 'object' || !line(r.label, 40) || !(0, exports.isHostAddress)(r.address) || !Array.isArray(r.folders) || r.folders.length > exports.ROOM_HOST_FOLDERS_MAX)
        return undefined;
    const folders = [], seen = new Set();
    for (const f of r.folders) {
        if (!f || typeof f !== 'object' || !line(f.area, 60) || !(0, exports.isHostFolder)(f.folder))
            return undefined;
        const key = f.area.trim().toLowerCase();
        if (seen.has(key))
            return undefined;
        seen.add(key);
        folders.push({ area: f.area.trim(), folder: f.folder });
    }
    return { label: r.label.trim(), address: r.address.toLowerCase(), folders };
}
/** The folder of an area; undefined = the room owner set none, so the desk opens in the home folder and says so. */
function hostFolder(host, area) {
    const key = area?.trim().toLowerCase();
    return key ? host.folders.find(f => f.area.toLowerCase() === key)?.folder : undefined;
}
