import { ContainerModule } from '@theia/core/shared/inversify';
import { WidgetFactory } from '@theia/core/lib/browser/widget-manager';
import { bindViewContribution } from '@theia/core/lib/browser/shell/view-contribution';
import { FrontendApplicationContribution } from '@theia/core/lib/browser/frontend-application-contribution';
import { OmoDraftRecovery } from './draft-recovery';
import { fixSaveDialogEnter } from './save-dialog-enter';
import { fixFirstClickInViews } from './view-first-click';
import { ServiceConnectionProvider } from '@theia/core/lib/browser/messaging/service-connection-provider';
import { OmoRuntimeService, OMO_RUNTIME_PATH } from '../common/runtime-protocol';
import { OmoWebService, OMO_WEB_PATH } from '../common/web-runtime-protocol';
import { OmoPresenceService, OMO_PRESENCE_PATH } from '../common/presence-protocol';
import { GitReviewService, OMO_GIT_REVIEW_PATH } from '../common/git-review-protocol';
import { TaskWorkspaceService, OMO_TASK_WORKSPACE_PATH } from '../common/task-workspace-protocol';
import { OmoVoiceSettingsService, OMO_VOICE_SETTINGS_PATH } from '../common/voice-settings-protocol'; // w2:voice
import { AgentSignalsService, OMO_AGENT_SIGNALS_PATH } from '../common/agent-signals-protocol'; // w2:agents
import { OmoWorldWidget } from './omo-world-widget';
import { OmoWorldContribution } from './omo-world-contribution';
import { OmoImmersiveService } from './immersive-service';
import { WorldAdminService, OMO_WORLD_ADMIN_PATH } from '../common/world-admin-protocol'; // w2:admin
import { MindImportService, OMO_MIND_IMPORT_PATH } from '../common/mind-import-protocol'; // promise:onboarding
import { OmoPagesService, OMO_PAGES_PATH } from '../common/omo-pages-protocol'; // promise-agent
import '../../src/browser/omo-world.css';
import '../../src/browser/git-review.css';
import { OmoRemoteRoomService, OMO_REMOTE_ROOM_PATH } from '../common/remote-room-protocol'; // w2:mp-client
import { OmoLocalPresenceService, RoutedPresenceService } from './remote-room-controller'; // w2:mp-client
import '../../src/browser/remote-room.css'; // w2:mp-client
// --- ide-home: start in your project, seated at a familiar IDE layout ---
import { OmoHomeService, OMO_HOME_PATH } from '../common/home-protocol';
import { WorkspaceTrustService } from '@theia/workspace/lib/browser/workspace-trust-service';
import { OmoWorkspaceTrustService } from './home-trust';
import { OmoSeatService } from './seat-service';
import { OmoClaudeLauncher, OmoClaudePanel } from './claude-panel';
import { OmoHomeContribution } from './home-contribution';
import { CommandContribution } from '@theia/core/lib/common/command';
import { MenuContribution } from '@theia/core/lib/common/menu';
import { KeybindingContribution } from '@theia/core/lib/browser/keybinding';
import '../../src/browser/claude-panel.css';
import '../../src/browser/glass-ui.css'; // glass (Kaviru option 3): last, so it wins over the overlay styles
import { FileDialogService } from '@theia/filesystem/lib/browser/file-dialog/file-dialog-service'; // r6 desktop
import { SaveFileDialog, SaveFileDialogFactory, SaveFileDialogProps } from '@theia/filesystem/lib/browser/file-dialog/file-dialog'; // look7
import { createSaveFileDialogContainer } from '@theia/filesystem/lib/browser/file-dialog/file-dialog-container'; // look7
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { NativeFileDialogService, OmoDesktopContribution, OmoWorkspaceService, desktopBridge } from './desktop-shell'; // r6 desktop
import { OmoVscodeFeelContribution } from './vscode-feel'; // r6 M3
import { OmoRoomsPersistService, OMO_ROOMS_PERSIST_PATH } from '../common/rooms-persist-protocol'; // rooms-persist
import { OmoRoomsPersistContribution } from './rooms-persist'; // rooms-persist

export default new ContainerModule((bind, _unbind, _isBound, rebind) => {
    // rooms-persist: bound FIRST so its initialize() (restore rooms from disk) runs before any other contribution reads storage.
    bind(OmoRoomsPersistService).toDynamicValue(ctx => ServiceConnectionProvider.createProxy<OmoRoomsPersistService>(ctx.container, OMO_ROOMS_PERSIST_PATH)).inSingletonScope();
    fixSaveDialogEnter(); // look7 K146
    fixFirstClickInViews(); // look7 K152
    bind(OmoDraftRecovery).toSelf().inSingletonScope(); // look7 K137
    bind(FrontendApplicationContribution).toService(OmoDraftRecovery);
    bind(OmoRoomsPersistContribution).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(OmoRoomsPersistContribution);
    bind(OmoRuntimeService).toDynamicValue(ctx => ServiceConnectionProvider.createProxy<OmoRuntimeService>(ctx.container, OMO_RUNTIME_PATH)).inSingletonScope();
    bind(OmoWebService).toDynamicValue(ctx => ServiceConnectionProvider.createProxy<OmoWebService>(ctx.container, OMO_WEB_PATH)).inSingletonScope();
    // w2:mp-client: OmoPresenceService is now the ROUTED service (local room-presence or remote room), so
    // PresenceController, VoiceHub, HudHub, chat and avatars work unchanged for both kinds of room.
    bind(OmoLocalPresenceService).toDynamicValue(ctx => ServiceConnectionProvider.createProxy<OmoPresenceService>(ctx.container, OMO_PRESENCE_PATH)).inSingletonScope();
    bind(OmoRemoteRoomService).toDynamicValue(ctx => ServiceConnectionProvider.createProxy<OmoRemoteRoomService>(ctx.container, OMO_REMOTE_ROOM_PATH)).inSingletonScope();
    bind(RoutedPresenceService).toDynamicValue(ctx => new RoutedPresenceService(ctx.container.get<OmoPresenceService>(OmoLocalPresenceService), ctx.container.get<OmoRemoteRoomService>(OmoRemoteRoomService))).inSingletonScope();
    bind(OmoPresenceService).toService(RoutedPresenceService);
    bind(GitReviewService).toDynamicValue(ctx=>ServiceConnectionProvider.createProxy<GitReviewService>(ctx.container,OMO_GIT_REVIEW_PATH)).inSingletonScope();
    bind(TaskWorkspaceService).toDynamicValue(ctx => ServiceConnectionProvider.createProxy<TaskWorkspaceService>(ctx.container, OMO_TASK_WORKSPACE_PATH)).inSingletonScope();
    bind(OmoVoiceSettingsService).toDynamicValue(ctx => ServiceConnectionProvider.createProxy<OmoVoiceSettingsService>(ctx.container, OMO_VOICE_SETTINGS_PATH)).inSingletonScope(); // w2:voice
    bind(AgentSignalsService).toDynamicValue(ctx => ServiceConnectionProvider.createProxy<AgentSignalsService>(ctx.container, OMO_AGENT_SIGNALS_PATH)).inSingletonScope(); // w2:agents
    bind(OmoImmersiveService).toSelf().inSingletonScope(); // omo immersive lane
    bind(WorldAdminService).toDynamicValue(ctx => ServiceConnectionProvider.createProxy<WorldAdminService>(ctx.container, OMO_WORLD_ADMIN_PATH)).inSingletonScope(); // w2:admin
    bind(MindImportService).toDynamicValue(ctx => ServiceConnectionProvider.createProxy<MindImportService>(ctx.container, OMO_MIND_IMPORT_PATH)).inSingletonScope(); // promise:onboarding
    bind(OmoPagesService).toDynamicValue(ctx => ServiceConnectionProvider.createProxy<OmoPagesService>(ctx.container, OMO_PAGES_PATH)).inSingletonScope(); // promise-agent
    bind(OmoWorldWidget).toSelf();
    bind(WidgetFactory).toDynamicValue(context => ({ id: OmoWorldWidget.ID,
        createWidget: () => context.container.get(OmoWorldWidget) })).inSingletonScope();
    bindViewContribution(bind, OmoWorldContribution);
    // ide-home
    bind(OmoHomeService).toDynamicValue(ctx => ServiceConnectionProvider.createProxy<OmoHomeService>(ctx.container, OMO_HOME_PATH)).inSingletonScope();
    rebind(WorkspaceTrustService).to(OmoWorkspaceTrustService).inSingletonScope();
    bind(OmoSeatService).toSelf().inSingletonScope();
    bind(OmoClaudeLauncher).toSelf().inSingletonScope();
    bind(WidgetFactory).toDynamicValue(ctx => ({ id: OmoClaudeLauncher.ID, createWidget: () => ctx.container.get(OmoClaudeLauncher) })).inSingletonScope();
    bind(OmoClaudePanel).toSelf().inSingletonScope();
    bind(OmoHomeContribution).toSelf().inSingletonScope();
    for (const id of [CommandContribution, KeybindingContribution, MenuContribution, FrontendApplicationContribution]) bind(id).toService(OmoHomeContribution);
    bind(FrontendApplicationContribution).toService(OmoWorldContribution);
    // r6: the Omo desktop app (native window + menus). Native open/save dialogs only inside it; the commands always exist.
    bind(OmoDesktopContribution).toSelf().inSingletonScope();
    for (const id of [CommandContribution, FrontendApplicationContribution]) bind(id).toService(OmoDesktopContribution);
    bind(OmoVscodeFeelContribution).toSelf().inSingletonScope(); // r6 M3: VS Code keys at the desk
    for (const id of [CommandContribution, KeybindingContribution]) bind(id).toService(OmoVscodeFeelContribution);
    if (desktopBridge()) { bind(NativeFileDialogService).toSelf().inSingletonScope(); rebind(FileDialogService).toService(NativeFileDialogService); }
    // look7 K115: Save As starts in the Name field with the name selected; the folder tree had the keys, so a typed name was lost
    rebind(SaveFileDialogFactory).toFactory(ctx => (props: SaveFileDialogProps) => {
        const dialog = createSaveFileDialogContainer(ctx.container, props).get(SaveFileDialog);
        const open = dialog as unknown as { onActivateRequest(msg: unknown): void }, base = open.onActivateRequest.bind(dialog);
        open.onActivateRequest = msg => {
            const field = dialog.node.querySelector<HTMLInputElement>('.theia-FileNamePanel input');
            if (!field) { base(msg); return; }
            field.focus(); const dot = field.value.lastIndexOf('.'); field.setSelectionRange(0, dot > 0 ? dot : field.value.length);
        };
        return dialog;
    });
    rebind(WorkspaceService).to(OmoWorkspaceService).inSingletonScope(); // host-lock: no false "unsaved changes" veto on Quit
});
