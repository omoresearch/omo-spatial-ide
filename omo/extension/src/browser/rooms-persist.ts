import { inject, injectable } from '@theia/core/shared/inversify';
import { FrontendApplicationContribution } from '@theia/core/lib/browser/frontend-application-contribution';
import { OmoRoomsPersistService } from '../common/rooms-persist-protocol';
import { RoomsStorageMirror } from './rooms-storage-mirror';

@injectable()
export class OmoRoomsPersistContribution implements FrontendApplicationContribution {
    @inject(OmoRoomsPersistService) protected readonly service!: OmoRoomsPersistService;
    protected mirror?: RoomsStorageMirror;

    /** Runs before any view opens (Theia awaits initialize), so the world reads restored rooms. */
    async initialize(): Promise<void> {
        let storage: Storage | undefined; try { storage = window.localStorage; } catch { storage = undefined; }
        this.mirror = new RoomsStorageMirror(this.service, storage);
        // a slow first load restored rooms after the views opened on defaults: reload once so they read the rooms
        // (window storage and the journal are already consistent; a session flag stops a reload loop)
        this.mirror.onLateRestore = () => {
            try { if (window.sessionStorage.getItem('omo.rooms.lateReload') === '1') return; window.sessionStorage.setItem('omo.rooms.lateReload', '1'); } catch { return; }
            console.warn('[omo] rooms restored from disk after start-up; reloading once');
            window.location.reload();
        };
        (window as unknown as { __omoRooms?: unknown }).__omoRooms = { status: this.mirror.status, flush: () => this.mirror?.flush() };
        await this.mirror.start();
        // the guard only stops a reload loop: once a start merges on time (e.g. the reloaded page), clear it
        if (this.mirror.status.merged && !this.mirror.status.late) { try { window.sessionStorage.removeItem('omo.rooms.lateReload'); } catch { /* none */ } }
    }
}
