/** world-ui — pure logic of the ⌘K palette (unit-tested; no CSS, no React). */
import type { IconName } from './icons';

export interface PaletteCommand {
    id: string;
    label: string;
    group: string;
    hint?: string;
    /** open loops v1: the hint carries what matters (card id · why · age), so the label is cut first, never the hint */
    keepHint?: boolean;
    keys?: string;
    icon?: IconName;
    disabled?: boolean;
    run(): void;
}

/** Every word of the query must appear in the label, group or hint (case-insensitive). */
export function filterCommands(commands: readonly PaletteCommand[], query: string): PaletteCommand[] {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [...commands];
    // look7 K156: “web · localhost” + Enter undid the last change, because the Undo line names the thing that changed
    const asksUndo = words.some(w => w.length > 1 && ('undo'.startsWith(w) || 'redo'.startsWith(w)) || w === 'ctrl+z');
    const hits = commands.filter(c => { if (/^world-(?:undo|redo)$/.test(c.id) && !asksUndo) return false; const text = `${c.label} ${c.group} ${c.hint ?? ''}`.toLowerCase(); return words.every(w => text.includes(w)); });
    // r2 bug hunt (persona D): typing a desk's exact name and Enter opened another desk ("Studio 2 desk 2" -> "Studio desk 2",
    // listed first). An exact label match, then a label that starts with the query, come first; the rest keep their order.
    const q = words.join(' '), rank = (c: PaletteCommand): number => { const l = c.label.toLowerCase().replace(/\s+/g, ' ').trim(); return l === q || l === `go to ${q}` ? 0 : l.startsWith(q) ? 1 : 2; };
    return hits.map((c, i) => [c, i] as const).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([c]) => c);
}

/** True when the key event should open the palette. `typing` = keys go to a terminal screen. */
export function isPaletteKey(event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>, typing: boolean): boolean {
    if (event.key.toLowerCase() !== 'k' || event.altKey || event.shiftKey) return false;
    if (event.metaKey && !event.ctrlKey) return true;
    return event.ctrlKey && !event.metaKey && !typing;
}

/**
 * r5 (personas l1 + p1): is this key event aimed at the code editor? Ctrl+K inside the editor was a
 * VS Code chord, so the Omo palette never opened from code and the search text landed in the file.
 * The palette handler may run while the world widget is hidden when the editor has the keys.
 */
export function inMonacoEditor(target: unknown): boolean {
    try {
        const el = target as { closest?: (selector: string) => unknown } | null;
        return !!el?.closest?.('.monaco-editor');
    } catch { return false; }
}

export const PALETTE_TOGGLE_EVENT = 'omo:palette-toggle';
