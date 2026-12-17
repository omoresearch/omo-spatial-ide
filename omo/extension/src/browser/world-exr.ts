/**
 * r6 — EXR textures decoded in a Web Worker (`omo-exr-worker.js` next to the frontend bundle). Same texture as three's
 * EXRLoader/DataTextureLoader produce (data, size, format, type, colour space, clamp + linear filtering), so every
 * baked material path is unchanged. If the worker cannot start (old webview, missing file) the decode falls back to
 * the main thread, as before, and says so once in the console. URLs go through THREE.DefaultLoadingManager so a page
 * served from file:// (the desktop app) re-points /omo-kits/ like every other loader.
 */
import * as THREE from 'three';
import { decodeExrBuffer, type DecodedExr } from './world-exr-decode';

const WORKER_URL = 'omo-exr-worker.js';
let worker: Worker | undefined | null; // null = unavailable, use the main thread
let nextId = 1;
const pending = new Map<number, { resolve: (d: DecodedExr) => void; reject: (e: Error) => void; buffer: ArrayBuffer }>();

function fallback(reason: string): void {
    if (worker === null) return;
    worker = null;
    console.warn(`[omo] EXR worker unavailable (${reason}); decoding on the main thread`);
    for (const [id, p] of pending) { pending.delete(id); try { p.resolve(decodeExrBuffer(p.buffer)); } catch (e) { p.reject(e as Error); } }
}
function getWorker(): Worker | null {
    if (worker !== undefined) return worker;
    try {
        if (typeof Worker === 'undefined') { fallback('no Worker'); return null; }
        const w = new Worker(new URL(WORKER_URL, document.baseURI).toString());
        w.onmessage = (event: MessageEvent) => {
            const { id, ok, out, error } = event.data as { id: number; ok: boolean; out?: DecodedExr; error?: string };
            const p = pending.get(id); if (!p) return;
            pending.delete(id);
            if (ok && out) p.resolve(out); else p.reject(new Error(error || 'EXR decode failed'));
        };
        w.onerror = event => { event.preventDefault?.(); fallback(event.message || 'worker error'); };
        worker = w;
        try { document.documentElement.dataset.omoExrWorker = 'on'; } catch { /* no DOM */ }
    } catch (e) { fallback(e instanceof Error ? e.message : String(e)); }
    return worker ?? null;
}

/** Decode one EXR file (an ArrayBuffer) in the worker, or on the main thread when no worker is available. */
export function decodeExr(buffer: ArrayBuffer): Promise<DecodedExr> {
    const w = getWorker();
    if (!w) return Promise.resolve().then(() => decodeExrBuffer(buffer));
    return new Promise((resolve, reject) => {
        const id = nextId++;
        // Keep a copy only for the fallback path (the worker receives the original by transfer).
        pending.set(id, { resolve, reject, buffer: buffer.slice(0) });
        w.postMessage({ id, buffer }, [buffer]);
    });
}

export function exrTexture(d: DecodedExr): THREE.DataTexture {
    const t = new THREE.DataTexture(d.data, d.width, d.height, d.format as THREE.PixelFormat, d.type as THREE.TextureDataType);
    t.wrapS = THREE.ClampToEdgeWrapping; t.wrapT = THREE.ClampToEdgeWrapping;
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.anisotropy = 1;
    if (d.colorSpace !== undefined) t.colorSpace = d.colorSpace as THREE.ColorSpace;
    t.needsUpdate = true;
    return t;
}

/** Drop-in for `new EXRLoader()` in the kit loaders: `load(url, ok, progress, fail)`. */
export class WorkerExrLoader {
    load(url: string, onLoad: (t: THREE.DataTexture) => void, _progress?: undefined, onError?: (e: unknown) => void): void {
        const resolved = THREE.DefaultLoadingManager.resolveURL(url);
        fetch(resolved).then(r => { if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.arrayBuffer(); })
            .then(decodeExr).then(d => onLoad(exrTexture(d)), e => onError?.(e));
    }
}
