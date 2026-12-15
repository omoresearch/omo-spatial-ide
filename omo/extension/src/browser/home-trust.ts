/**
 * ide-home — no "Do you trust the authors?" prompt for folders Omo made itself: the hello-omo sample is trusted (Omo
 * wrote every file in it); the default ~/Omo folder opens restricted without asking (it holds only the launcher README
 * and the folders of your projects; trusting it would also trust every clone under it). Round-0 newcomers met that prompt twice before any code; it is
 * Theia's prompt for code someone else wrote, and these folders hold none. Every other folder still gets the prompt,
 * exactly as before (and the trust setting itself is untouched).
 *
 * r5 (personas s1 + n1): trust given here is now carried to Claude Code (`ensureClaudeTrust`), so Claude does not
 * ask its own folder-trust question a second time — at first open, at a desk, and after a restart. Seeding happens
 * ONLY on an explicit decision for this folder: Omo's own sample trust, or a "Yes, I trust" answer at Theia's prompt.
 * It never seeds when IDE trust is turned off (Theia reports trusted then, which is no decision at all) or on a
 * parent/stored trust inherited without a prompt. The restricted default folder is never seeded (nothing is trusted
 * there), and seeding is best-effort: it can never block or fail the IDE's own trust decision.
 */
import { injectable, inject } from '@theia/core/shared/inversify';
import { WorkspaceTrustService } from '@theia/workspace/lib/browser/workspace-trust-service';
import { OmoHomeService } from '../common/home-protocol';

@injectable()
export class OmoWorkspaceTrustService extends WorkspaceTrustService {
    @inject(OmoHomeService) protected readonly home!: OmoHomeService;

    /** Best-effort: record this folder's IDE trust where Claude Code keeps its own. Never throws. */
    private async seedClaudeTrust(root: string): Promise<void> {
        try { await this.home.ensureClaudeTrust({ root }); } catch { /* Claude keeps asking; the IDE is unaffected */ }
    }

    /** The single workspace folder's path, when exactly one file folder is open. */
    private onlyRoot(): string | undefined {
        try {
            const uris = this.getWorkspaceUris();
            return uris.length === 1 && uris[0].scheme === 'file' ? uris[0].path.fsPath() : undefined;
        } catch { return undefined; }
    }

    /** r5 review B2: the person just answered Theia's trust prompt — that explicit yes is carried to Claude. */
    protected override async showTrustPromptDialog(): Promise<boolean> {
        const trusted = await super.showTrustPromptDialog();
        if (trusted === true) { const root = this.onlyRoot(); if (root) await this.seedClaudeTrust(root); }
        return trusted;
    }

    protected override async calculateWorkspaceTrust(): Promise<boolean | undefined> {
        try {
            const root = this.onlyRoot();
            if (root) {
                const kind = await this.home.trustFor({ root });
                if (kind === 'trust') { await this.seedClaudeTrust(root); return true; }
                if (kind === 'restricted') return false; // no prompt, and nothing is added to the trusted folders
            }
        } catch { /* fall back to Theia's own rules */ }
        // No seeding on this path: a true here can mean trust is disabled, a parent folder is trusted, or a stored
        // decision from another folder — none of which is a fresh explicit yes for this folder (review B2). The
        // prompt path above seeds at the moment the person actually answers yes.
        return super.calculateWorkspaceTrust();
    }
}
