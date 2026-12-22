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
        (window as unknown as { __omoRooms?: unknown }).__omoRooms = { status: this.mirror.status, flush: () => this.mirror?.flush() };
        await this.mirror.start();
    }
}
