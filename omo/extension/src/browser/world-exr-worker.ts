/**
 * r6 — Web Worker entry: decodes the baked lightmaps and probes (EXR) off the main thread, so the editor keeps its
 * frames and keys while the room loads. Bundled on its own by browser-app (lib/frontend/omo-exr-worker.js).
 */
import { decodeExrBuffer } from './world-exr-decode';

const ctx = self as unknown as { onmessage: ((e: MessageEvent) => void) | null; postMessage(message: unknown, transfer?: Transferable[]): void };
ctx.onmessage = (event: MessageEvent) => {
    const { id, buffer } = event.data as { id: number; buffer: ArrayBuffer };
    try {
        const out = decodeExrBuffer(buffer);
        ctx.postMessage({ id, ok: true, out }, [out.data.buffer as ArrayBuffer]);
    } catch (error) {
        ctx.postMessage({ id, ok: false, error: error instanceof Error ? error.message : String(error) });
    }
};
