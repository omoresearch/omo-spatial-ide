/**
 * r6 — the EXR decode itself (three's EXRLoader.parse, unchanged), shared by the Web Worker and the main-thread
 * fallback. Returns plain data that can cross postMessage (the pixel buffer is transferred, not copied).
 */
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js';

export interface DecodedExr { width: number; height: number; data: Uint16Array | Float32Array; format: number; type: number; colorSpace?: string }

export function decodeExrBuffer(buffer: ArrayBuffer): DecodedExr {
    const r = new EXRLoader().parse(buffer) as unknown as DecodedExr;
    return { width: r.width, height: r.height, data: r.data, format: r.format, type: r.type, colorSpace: r.colorSpace };
}
