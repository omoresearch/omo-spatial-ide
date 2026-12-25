/** look7 K137: recovery copies of unsaved files. Browser storage only; never sent anywhere and never in the rooms file. */
export const DRAFT_PREFIX = 'omo.draft.v1:';
export const DRAFT_KEEP_MS = 30 * 86_400_000;
export interface Draft { root: string; uri: string; text: string; /** mark of the text on disk when the edit began */ base: string; at: number }
export const draftKey = (owner: string, uri: string): string => `${DRAFT_PREFIX}${owner}:${uri}`;
/** Length and FNV-1a, line ends ignored: enough to see that a file changed. */
export function textMark(text: string): string {
    const t = text.replace(/\r\n/g, '\n'); let h = 0x811c9dc5;
    for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 0x01000193);
    return `${t.length}:${(h >>> 0).toString(16)}`;
}
export function parseDraft(raw: string | null, now: number): Draft | undefined {
    try {
        const d = JSON.parse(raw ?? '') as Draft;
        if (typeof d.root !== 'string' || typeof d.uri !== 'string' || !/^(?:file|untitled):/.test(d.uri) || typeof d.text !== 'string' || typeof d.at !== 'number') return undefined;
        return now - d.at > DRAFT_KEEP_MS ? undefined : { ...d, base: typeof d.base === 'string' ? d.base : '' };
    } catch { return undefined; }
}
/** The file still holds the text the edit began with. */
export const sameBase = (draft: Draft, disk: string | undefined): boolean => disk !== undefined && !!draft.base && textMark(disk) === draft.base;
/** Files that hold keys: no plain-text copy of them is kept. */
export const isSecretFile = (uri: string): boolean => /(?:^|\/)(?:\.env[^/]*|[^/]*\.(?:pem|key|p12|pfx)|id_(?:rsa|dsa|ecdsa|ed25519)|\.npmrc|\.netrc|\.pgpass|credentials)$/i.test(uri);
