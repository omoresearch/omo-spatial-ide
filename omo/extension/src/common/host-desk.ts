/**
 * host desks — where a desk of a shared room runs, and in which folder. Pure rules, no I/O.
 * A host desk has its own binding, so it never shares a saved workspace with the desk of the same id on this computer.
 */
import type { WorldSpec } from './world-model';
import { roomRect } from './world-model';
import { hostFolder, type RoomHost } from './room-host';

/** What a host desk needs to open: which computer, and the folder in the person's own home there. */
export interface HostDeskTarget { /** the host backend, see RoomHost.kind */ kind: string; address: string; label: string; /** absent = the area has no folder: the home folder */ folder?: string; area?: string }
export type HostDeskFailure = 'login' | 'folder' | 'connect';
/** Login name on the host: a plain Unix account name. */
export const HOST_USER_RE = /^[A-Za-z_][A-Za-z0-9_.-]{0,31}$/;

/** The area (room) a desk stands in, by its place in the world. */
export function areaOfDesk(world: WorldSpec | undefined, station: string): string | undefined {
    const at = world?.entities.find(e => e.id === station)?.transform;
    if (!world || !at) return undefined;
    for (const e of world.entities) if (e.kind === 'room') {
        const r = roomRect(e);
        if (at.x >= r.minX && at.x <= r.maxX && at.z >= r.minZ && at.z <= r.maxZ) return e.label || undefined;
    }
    return undefined;
}
export function hostDeskTarget(host: RoomHost, world: WorldSpec | undefined, station: string): HostDeskTarget {
    const area = areaOfDesk(world, station), folder = hostFolder(host, area);
    return { kind: host.kind, address: host.address, label: host.label, ...(folder ? { folder } : {}), ...(area ? { area } : {}) };
}
/** The key of a host desk. The folder is part of it: a desk moved to another area opens there, and finds its old tabs when it moves back. */
export function hostDeskKey(roomId: string, station: string, target: HostDeskTarget): { stationId: string; projectUri: string } {
    return { stationId: `host-${station}`, projectUri: `file:///omo-room/${encodeURIComponent(roomId)}/${encodeURIComponent(target.folder ?? '~')}` };
}
/** One host, whatever its backend. */
export const sameHost = (a: HostDeskTarget | undefined, b: HostDeskTarget | undefined): boolean => a?.kind === b?.kind && a?.address === b?.address;
export function hostDeskPlace(target: HostDeskTarget): string { return target.folder && target.folder !== '~' ? target.folder : 'home folder'; }
/** An address that means "this same computer" to whoever reads it: on a host desk it is the host, not the person's own computer. */
export function isLoopbackUrl(url: string): boolean {
    try { const h = new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase(); return h === 'localhost' || h.endsWith('.localhost') || h === '::1' || h === '0.0.0.0' || /^127\./.test(h); } catch { return false; }
}
