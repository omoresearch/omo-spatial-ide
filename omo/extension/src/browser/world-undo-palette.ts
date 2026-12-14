// r4 (persona n1 23.2 min, 3 min lost): after applying a generated world there was no visible way back. Ctrl+Z works only
// inside build mode; Ctrl+K "undo" said "No command matches". The palette now lists "Undo: <the last change>" and Redo.
export interface UndoableStore { readonly canUndo: boolean; readonly canRedo: boolean; readonly undoLabel?: string; readonly proposal?: unknown }
export interface UndoEntry { id: string; group: 'Room'; label: string; hint: string; keys?: string; icon: 'refresh'; disabled: boolean; run: () => void }

export function worldUndoEntries(store: UndoableStore | undefined, canEdit: boolean, undo: () => void, redo: () => void): UndoEntry[] {
    if (!store) return [];
    const out: UndoEntry[] = [];
    const pending = !!store.proposal;
    if (store.canUndo) out.push({ id: 'world-undo', group: 'Room', label: `Undo: ${(store.undoLabel ?? 'last world change').slice(0, 60)}`,
        hint: pending ? 'Apply or discard the pending change first' : 'Puts the world back as it was; terminals keep running', keys: 'Ctrl+Z in build mode', icon: 'refresh', disabled: !canEdit || pending, run: undo });
    if (store.canRedo) out.push({ id: 'world-redo', group: 'Room', label: 'Redo world change', hint: pending ? 'Apply or discard the pending change first' : 'Puts the undone change back',
        icon: 'refresh', disabled: !canEdit || pending, run: redo });
    return out;
}
