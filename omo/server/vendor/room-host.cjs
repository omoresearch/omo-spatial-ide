// GENERATED from omo/extension/src/common/room-host.ts (sha256 f6c14b86859f0155b8a2fc74db07dc36aef0f39b28c20466ea0e5fc915b86f5e). Do not edit.
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isHostFolder = exports.isHostKind = exports.ROOM_HOST_FOLDERS_MAX = exports.ROOM_HOST_FORMAT = void 0;
exports.isHostAddress = isHostAddress;
exports.parseRoomHost = parseRoomHost;
exports.hostFolder = hostFolder;
exports.ROOM_HOST_FORMAT = 'omo-room-host';
exports.ROOM_HOST_FOLDERS_MAX = 24;
const KIND_RE = /^[a-z][a-z0-9-]{0,31}$/;
/** A plain host name or IPv4 address. Never a user, a port, an option or a second argument. */
const ADDRESS_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,62})(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,62})){0,8}$/;
/** '~' or '~/a/b': a folder inside the person's own home, no '..', no hidden folder, no shell characters. */
const FOLDER_RE = /^~(?:\/[A-Za-z0-9_][A-Za-z0-9._ -]{0,63}){0,6}$/;
const line = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(v);
/**
 * A full name or a complete IPv4 address. Refused: this same computer (the label would lie), and a name without a dot
 * (it could be a private alias in the person's own ssh config, so a map could steer their key to another computer).
 */
function isHostAddress(v) {
    if (typeof v !== 'string' || v.length > 253 || !ADDRESS_RE.test(v))
        return false;
    const parts = v.toLowerCase().split('.'), last = parts[parts.length - 1];
    if (parts.length < 2)
        return false;
    if (/^[0-9]/.test(last))
        return parts.length === 4 && parts.every(p => /^(?:0|[1-9][0-9]{0,2})$/.test(p) && Number(p) < 256) && parts[0] !== '127' && parts[0] !== '0';
    return last !== 'localhost' && last !== 'localdomain';
}
const isHostKind = (v) => typeof v === 'string' && KIND_RE.test(v);
exports.isHostKind = isHostKind;
const isHostFolder = (v) => typeof v === 'string' && FOLDER_RE.test(v) && !/[ .]$/.test(v);
exports.isHostFolder = isHostFolder;
/** A clean copy (known fields only), or undefined when anything in it is not allowed: half a map could open the wrong folder. */
function parseRoomHost(raw) {
    const r = raw;
    if (!r || typeof r !== 'object' || !(0, exports.isHostKind)(r.kind ?? 'ssh') || !line(r.label, 40) || typeof r.address !== 'string'
        // a kind this app does not know is kept, so its desks stop with "update Omo"; dropped, they would open on the person's own computer
        || !((r.kind ?? 'ssh') === 'ssh' ? isHostAddress(r.address) : r.address.length <= 253 && ADDRESS_RE.test(r.address)) || !Array.isArray(r.folders) || r.folders.length > exports.ROOM_HOST_FOLDERS_MAX)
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
    return { kind: (r.kind ?? 'ssh'), label: r.label.trim(), address: r.address.toLowerCase(), folders };
}
/** The folder of an area; undefined = the room owner set none, so the desk opens in the home folder and says so. */
function hostFolder(host, area) {
    const key = area?.trim().toLowerCase();
    return key ? host.folders.find(f => f.area.toLowerCase() === key)?.folder : undefined;
}
