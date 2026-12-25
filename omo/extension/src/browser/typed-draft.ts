import * as React from 'react';

/** look7 K161: text typed but not sent yet, kept on this computer per project, so a reload or restart does not lose it. */
const KEY = 'omo.typed:';
const project = (): string => { try { return decodeURIComponent(window.location.hash.slice(1)); } catch { return ''; } };
export function readTyped(box: string, where = project()): string { try { return window.localStorage.getItem(`${KEY}${box}:${where}`) ?? ''; } catch { return ''; } }
export function keepTyped(box: string, text: string, where = project()): void {
    try { const key = `${KEY}${box}:${where}`; if (text) window.localStorage.setItem(key, text.slice(0, 20_000)); else window.localStorage.removeItem(key); } catch { /* storage full or blocked */ }
}
export function useTyped(box: string): [string, (text: string) => void] {
    const [text, setText] = React.useState(() => readTyped(box));
    return [text, next => { setText(next); keepTyped(box, next); }];
}
