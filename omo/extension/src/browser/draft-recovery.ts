import { inject, injectable } from '@theia/core/shared/inversify';
import { FrontendApplicationContribution } from '@theia/core/lib/browser/frontend-application-contribution';
import { FrontendApplicationStateService } from '@theia/core/lib/browser/frontend-application-state';
import { MessageService } from '@theia/core/lib/common/message-service';
import URI from '@theia/core/lib/common/uri';
import { EditorManager } from '@theia/editor/lib/browser/editor-manager';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { MonacoEditorModel } from '@theia/monaco/lib/browser/monaco-editor-model';
import { MonacoTextModelService } from '@theia/monaco/lib/browser/monaco-text-model-service';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { Draft, DRAFT_PREFIX, draftKey, parseDraft, textMark } from '../common/draft-recovery';

/** One small table. `strict` puts each copy on disk at once; window storage reached the disk only after about 40 s. */
class DraftStore {
    private db?: Promise<IDBDatabase>;
    private open(): Promise<IDBDatabase> {
        return this.db ??= new Promise((resolve, reject) => {
            const r = indexedDB.open('omo-drafts', 1);
            r.onupgradeneeded = () => { r.result.createObjectStore('drafts'); };
            r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error);
        });
    }
    private async run(work: (store: IDBObjectStore) => void): Promise<void> {
        const db = await this.open();
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction('drafts', 'readwrite', { durability: 'strict' });
            tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error);
            work(tx.objectStore('drafts'));
        });
    }
    put(key: string, value: string): Promise<void> { return this.run(s => { s.put(value, key); }); }
    remove(key: string): Promise<void> { return this.run(s => { s.delete(key); }); }
    async all(): Promise<Array<[string, string]>> {
        const db = await this.open();
        return new Promise((resolve, reject) => {
            const out: Array<[string, string]> = [], r = db.transaction('drafts').objectStore('drafts').openCursor();
            r.onsuccess = () => { const c = r.result; if (!c) { resolve(out); return; } out.push([String(c.key), String(c.value)]); c.continue(); };
            r.onerror = () => reject(r.error);
        });
    }
}

/**
 * look7 K137: an unsaved edit was lost when the app was killed. A copy of each unsaved file stays in this browser's
 * storage until the file is saved or closed. After a crash the person is asked; nothing is ever saved for them.
 */
@injectable()
export class OmoDraftRecovery implements FrontendApplicationContribution {
    @inject(MonacoTextModelService) protected readonly models!: MonacoTextModelService;
    @inject(EditorManager) protected readonly editors!: EditorManager;
    @inject(FileService) protected readonly files!: FileService;
    @inject(WorkspaceService) protected readonly workspace!: WorkspaceService;
    @inject(MessageService) protected readonly messages!: MessageService;
    @inject(FrontendApplicationStateService) protected readonly appState!: FrontendApplicationStateService;
    private readonly owner = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    private warned = false;
    private readonly store = new DraftStore();
    private forget(key: string): void { void this.store.remove(key).catch(() => undefined); }

    onStart(): void {
        // Held while this window lives, so a second window never offers files that are open and unsaved here.
        void navigator.locks?.request(`${DRAFT_PREFIX}${this.owner}`, () => new Promise<void>(() => undefined)).catch(() => undefined);
        this.models.models.forEach(m => this.follow(m));
        this.models.onDidCreate(m => this.follow(m));
        void this.appState.reachedState('ready').then(() => this.offer()).catch(error => console.warn('Omo draft recovery', error));
    }

    private root(): string { return this.workspace.workspace?.resource.toString() ?? ''; }

    private follow(model: MonacoEditorModel): void {
        if (!model.uri.startsWith('file:')) return;
        const key = draftKey(this.owner, model.uri);
        let base = model.dirty ? '' : textMark(model.getText()), timer: number | undefined;
        const write = (): void => {
            timer = undefined;
            if (!model.dirty) return;
            const draft: Draft = { root: this.root(), uri: model.uri, text: model.getText(), base, at: Date.now() };
            void this.store.put(key, JSON.stringify(draft)).catch(() => {
                if (!this.warned) { this.warned = true; void this.messages.warn('Omo cannot keep a recovery copy of your unsaved changes. Save often.'); }
            });
        };
        const drop = (): void => { window.clearTimeout(timer); timer = undefined; this.forget(key); };
        model.onDidChangeContent(() => { if (timer === undefined) timer = window.setTimeout(write, 500); });
        model.onDirtyChanged(() => { if (!model.dirty) { base = textMark(model.getText()); drop(); } });
        model.onDispose(drop); // closed with "Don't Save"
    }

    private async offer(): Promise<void> {
        const locks = navigator.locks ? (await navigator.locks.query()).held ?? [] : [], live = new Set(locks.map(l => l.name));
        const found: Array<{ key: string; draft: Draft }> = [];
        for (const [key, raw] of await this.store.all()) {
            const owner = key.slice(DRAFT_PREFIX.length).split(':')[0];
            if (owner === this.owner || live.has(`${DRAFT_PREFIX}${owner}`)) continue;
            const draft = parseDraft(raw, Date.now());
            if (!draft) { this.forget(key); continue; }
            if (draft.root !== this.root()) continue; // offered when that project opens
            const disk = await this.disk(draft.uri);
            if (disk === draft.text) { this.forget(key); continue; }
            found.push({ key, draft });
        }
        if (!found.length) return;
        const names = [...new Set(found.map(f => new URI(f.draft.uri).path.base))], shown = names.slice(0, 3).join(', ') + (names.length > 3 ? ` and ${names.length - 3} more` : '');
        const choice = await this.messages.warn(`Omo closed before you saved ${shown}. Your changes are kept.`, { timeout: 0 }, 'Bring back', 'Throw away');
        if (choice === 'Throw away') { found.forEach(f => this.forget(f.key)); return; }
        if (choice !== 'Bring back') return; // asked again next time
        found.sort((a, b) => a.draft.at - b.draft.at);
        for (const { key, draft } of found) await this.restore(key, draft);
    }

    private async disk(uri: string): Promise<string | undefined> { try { return (await this.files.read(new URI(uri))).value; } catch { return undefined; } }

    private async restore(key: string, draft: Draft): Promise<void> {
        const name = new URI(draft.uri).path.base;
        try {
            const disk = await this.disk(draft.uri);
            if (disk === undefined) await this.files.create(new URI(draft.uri), ''); // the file is gone: an empty one to hold the text
            await this.editors.open(new URI(draft.uri), { mode: 'activate' });
            const model = this.models.get(draft.uri);
            if (!model) throw new Error('the editor did not open');
            if (model.dirty) { void this.messages.warn(`${name} already has new unsaved changes, so the kept copy was not put in. Save it and reopen Omo to get the copy.`); return; }
            const text = model.textEditorModel;
            text.pushStackElement(); text.pushEditOperations([], [{ range: text.getFullModelRange(), text: draft.text }], () => null); text.pushStackElement();
            await this.store.put(draftKey(this.owner, draft.uri), JSON.stringify({ ...draft, at: Date.now() })); // first the new copy, then the old one goes
            this.forget(key);
            if (disk !== undefined && draft.base && textMark(disk) !== draft.base) void this.messages.warn(`${name} also changed on disk after your edit. Your text is in the editor and is not saved. Undo shows the version on disk.`, { timeout: 0 });
        } catch (error) { void this.messages.error(`Could not bring back ${name}: ${error instanceof Error ? error.message : String(error)}. The copy is still kept.`); }
    }
}
