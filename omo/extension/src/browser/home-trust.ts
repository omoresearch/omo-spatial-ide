/**
 * ide-home — no "Do you trust the authors?" prompt for folders Omo made itself: the hello-omo sample is trusted (Omo
 * wrote every file in it); the default ~/Omo folder opens restricted without asking (it holds only the launcher README
 * and the folders of your projects; trusting it would also trust every clone under it). Round-0 newcomers met that prompt twice before any code; it is
 * Theia's prompt for code someone else wrote, and these folders hold none. Every other folder still gets the prompt,
 * exactly as before (and the trust setting itself is untouched).
 */
import { injectable, inject } from '@theia/core/shared/inversify';
import { WorkspaceTrustService } from '@theia/workspace/lib/browser/workspace-trust-service';
import { OmoHomeService } from '../common/home-protocol';

@injectable()
export class OmoWorkspaceTrustService extends WorkspaceTrustService {
    @inject(OmoHomeService) protected readonly home!: OmoHomeService;

    protected override async calculateWorkspaceTrust(): Promise<boolean | undefined> {
        try {
            const uris = this.getWorkspaceUris();
            if (uris.length === 1 && uris[0].scheme === 'file') {
                const kind = await this.home.trustFor({ root: uris[0].path.fsPath() });
                if (kind === 'trust') return true;
                if (kind === 'restricted') return false; // no prompt, and nothing is added to the trusted folders
            }
        } catch { /* fall back to Theia's own rules */ }
        return super.calculateWorkspaceTrust();
    }
}
