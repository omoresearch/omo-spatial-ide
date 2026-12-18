/**
 * look-dev — quality tiers. One tier per session, picked from the GPU the first time the world draws, overridable
 * with localStorage `omo.quality` = high | medium | low (Settings can write it later). What each tier changes:
 *   high   — pixel ratio up to 1.5, bloom on, every instanced desk, 8x anisotropy;
 *   medium — pixel ratio up to 1.0, bloom on, every instanced desk, 4x anisotropy;
 *   low    — pixel ratio up to 0.75, no bloom pass, only the nearer half of the instanced desks, 2x anisotropy.
 * Software renderers (SwiftShader, llvmpipe) and old integrated GPUs land on low; Intel UHD/Iris and Apple M1 base on
 * medium; everything else on high. The dynamic-resolution governor still steps down from the tier's cap under load.
 */
export type QualityTier = 'high' | 'medium' | 'low';
export interface QualitySettings { tier: QualityTier; maxPixelRatio: number; bloom: boolean; instanceShare: number; anisotropy: number; reason: string }

const SETTINGS: Record<QualityTier, Omit<QualitySettings, 'tier' | 'reason'>> = {
    high: { maxPixelRatio: 1, bloom: true, instanceShare: 1, anisotropy: 8 }, // look2: 1x on Retina (Intel Mac: frames >20 ms per walk 110 -> 42 at 1x)
    medium: { maxPixelRatio: 1, bloom: true, instanceShare: 1, anisotropy: 4 },
    low: { maxPixelRatio: 0.75, bloom: false, instanceShare: 0.5, anisotropy: 2 }
};

/** Pure: the tier for a GPU renderer string (WEBGL_debug_renderer_info), unit-tested. */
export function tierForRenderer(renderer: string): { tier: QualityTier; reason: string } {
    const r = renderer.toLowerCase();
    if (!r) return { tier: 'medium', reason: 'unknown GPU' };
    if (/swiftshader|llvmpipe|softpipe|software|microsoft basic render/.test(r)) return { tier: 'low', reason: 'software renderer' };
    if (/intel\(r\) hd graphics [2-5]\d{2}\b|intel hd graphics [2-5]\d{2}\b|gma|mali-[gt][0-7]\d\b|adreno \(tm\) [3-5]\d{2}\b/.test(r)) return { tier: 'low', reason: 'older integrated GPU' };
    if (/intel|uhd|iris|apple m1(?! (pro|max|ultra))|apple gpu|mali|adreno|powervr/.test(r)) return { tier: 'medium', reason: 'integrated GPU' };
    return { tier: 'high', reason: 'discrete or high-end GPU' };
}

export function qualityFor(tier: QualityTier, reason: string): QualitySettings { return { tier, reason, ...SETTINGS[tier] }; }

let chosen: QualitySettings | undefined;
/** The session's tier (cached). Reads the override first, then the GPU string from `gl`. */
export function qualityTier(gl?: WebGLRenderingContext | WebGL2RenderingContext): QualitySettings {
    if (chosen) return chosen;
    let override = '';
    try { override = (typeof localStorage !== 'undefined' && localStorage.getItem('omo.quality')) || ''; } catch { /* no storage */ }
    if (override === 'high' || override === 'medium' || override === 'low') return chosen = qualityFor(override, 'set by omo.quality');
    let name = '';
    try { const ext = gl?.getExtension('WEBGL_debug_renderer_info'); name = ext && gl ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '') : String(gl?.getParameter(gl.RENDERER) || ''); } catch { /* blocked */ }
    const t = tierForRenderer(name);
    return chosen = qualityFor(t.tier, `${t.reason}${name ? ` (${name.slice(0, 60)})` : ''}`);
}
