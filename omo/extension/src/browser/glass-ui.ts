/**
 * glass (Kaviru, 21 Dec 2026, option 3: "cmd + k i like it lets make it a little bit glassy" → "3 lets do 3").
 *
 * Frosted glass ONLY on floating UI: the ⌘K palette, menus and dropdowns, the top bar, toasts and notices, the desk
 * switcher and other popups. Code surfaces (editor, terminals, git diff) stay solid: glass-ui.css never names them,
 * and seated.css paints them opaque.
 *
 * The tint follows the World look on screen (C Bright default, A Warm painterly, B Realistic). It falls back to a SOLID
 * panel (never a slow or unreadable one) when: the GPU runs the low quality tier, the engine has no backdrop-filter,
 * or the person asked the OS for reduced transparency.
 *
 * The state lives on <html> as data-omo-glass="on|off" and data-omo-glass-look="C|A|B". Before the world has drawn
 * (editor-first start) neither attribute is set and every overlay keeps its old style, so startup does not change.
 * Pure helpers here (unit-tested); RoomScene calls applyGlassUi.
 */
import type { WorldLookId } from './world-look-choice';
import type { QualityTier } from './world-quality';

export type GlassMode = 'on' | 'off';
export interface GlassPlan { mode: GlassMode; look: WorldLookId; reason: string }
export interface GlassEnv { look: WorldLookId; tier: QualityTier; backdrop: boolean; reducedTransparency: boolean }

/** Tint per World look: rgb of the glass, its alpha, and the top-edge light. With the backdrop darkened to 46 % inside the
 *  filter, the main text keeps ≥ 4.5:1 even over a pure-white background (see glass-ui.test.cjs). */
export const GLASS_TINTS: Readonly<Record<WorldLookId, { rgb: readonly [number, number, number]; alpha: number; edge: string; label: string }>> = {
    C: { rgb: [16, 26, 40], alpha: 0.42, edge: 'rgba(220, 236, 255, .22)', label: 'Bright: cool daylight glass' },
    A: { rgb: [34, 24, 17], alpha: 0.42, edge: 'rgba(255, 222, 186, .24)', label: 'Warm painterly: amber glass' },
    B: { rgb: [24, 25, 27], alpha: 0.42, edge: 'rgba(236, 236, 232, .20)', label: 'Realistic: neutral smoke glass' }
};
/** Primary and secondary text used on the glass (secondary is lifted from the solid token set for the lighter glass). */
/** The blur also darkens what is behind (backdrop-filter brightness), so the glass can stay light and text keeps contrast. */
export const GLASS_BACKDROP_BRIGHTNESS = 0.46;
export const GLASS_TEXT = { main: '#ecf1f4', second: '#d3dbe0', third: '#c7d0d6' } as const;

export function glassPlan(env: GlassEnv): GlassPlan {
    const look = env.look === 'A' || env.look === 'B' ? env.look : 'C';
    if (env.tier === 'low') return { mode: 'off', look, reason: 'low quality tier' };
    if (!env.backdrop) return { mode: 'off', look, reason: 'no backdrop-filter' };
    if (env.reducedTransparency) return { mode: 'off', look, reason: 'reduced transparency' };
    return { mode: 'on', look, reason: 'glass' };
}

/** Does this engine draw backdrop-filter? (Safari/WebKit before 18 needs the -webkit- prefix.) */
export function backdropSupported(css: { supports(property: string, value: string): boolean } | undefined = typeof CSS !== 'undefined' ? CSS : undefined): boolean {
    try { return !!css && (css.supports('backdrop-filter', 'blur(2px)') || css.supports('-webkit-backdrop-filter', 'blur(2px)')); } catch { return false; }
}

export function prefersReducedTransparency(): boolean {
    try { return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-transparency: reduce)').matches; } catch { return false; }
}

/** Write the plan on <html>. Returns true when something changed (so callers do not touch the DOM every frame). */
export function applyGlassUi(plan: GlassPlan, root: { dataset: Record<string, string | undefined> } | undefined = typeof document !== 'undefined' ? document.documentElement : undefined): boolean {
    if (!root) return false;
    if (root.dataset.omoGlass === plan.mode && root.dataset.omoGlassLook === plan.look) return false;
    root.dataset.omoGlass = plan.mode; root.dataset.omoGlassLook = plan.look; root.dataset.omoGlassReason = plan.reason;
    return true;
}

/** The world is gone (scene disposed): drop the state, so menus, quick pick and toasts go back to their old style. */
export function clearGlassUi(root: { dataset: Record<string, string | undefined> } | undefined = typeof document !== 'undefined' ? document.documentElement : undefined): void {
    if (!root) return; delete root.dataset.omoGlass; delete root.dataset.omoGlassLook; delete root.dataset.omoGlassReason;
}

/** WCAG relative luminance and contrast, for the tests and the design notes. */
export function luminance(rgb: readonly number[]): number {
    const c = rgb.map(v => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
export function contrast(a: readonly number[], b: readonly number[]): number {
    const la = luminance(a), lb = luminance(b); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
/** The glass composited over a background colour (the worst case for light text is pure white). */
export function over(look: WorldLookId, background: readonly number[], sheen = 0): number[] {
    const t = GLASS_TINTS[look]; return t.rgb.map((v, i) => { const g = v * t.alpha + background[i] * GLASS_BACKDROP_BRIGHTNESS * (1 - t.alpha); return Math.round(g * (1 - sheen) + 255 * sheen); });
}
/** Highlight fill of a selected row (palette item, active menu / select row): white at this alpha over the glass. */
export const GLASS_HIGHLIGHT = 0.09;
/** The white top sheen at its strongest (glass-ui.css --omo-gl-sheen). */
export const GLASS_SHEEN = 0.05;
export function hexRgb(hex: string): number[] { const h = hex.replace('#', ''); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); }
