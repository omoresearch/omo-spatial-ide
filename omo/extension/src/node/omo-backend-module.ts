import { BackendApplicationContribution } from '@theia/core/lib/node/backend-application';
import { StyleKitAssets } from './style-kit-assets'; // sky:merge
import { OpenLoopsRoute } from './open-loops-route'; // open loops v1
import { ConnectionHandler, RpcConnectionHandler } from '@theia/core/lib/common/messaging';
import { ContainerModule, injectable, inject } from '@theia/core/shared/inversify';
import { OMO_RUNTIME_PATH, OmoRuntimeService } from '../common/runtime-protocol';
import { OmoRuntimeServiceImpl } from './omo-runtime-service';
import * as path from 'node:path';
import { discoverRuntime } from './runtime-discovery';
import { RoomsPersistStore } from './rooms-persist-store'; // rooms-persist
import { OMO_ROOMS_PERSIST_PATH } from '../common/rooms-persist-protocol'; // rooms-persist
import { RuntimeHost } from './runtime-host';
import { DeskMachineStore, DeskRouter, SHARED_DESKS } from './remote-desk';
import { OMO_WEB_PATH } from '../common/web-runtime-protocol';
import { WebRuntimeService } from './web-runtime-service';
import { webConnection } from './web-connection';
import { OMO_PRESENCE_PATH } from '../common/presence-protocol';
import { OMO_TASK_WORKSPACE_PATH } from '../common/task-workspace-protocol';
import { TaskWorkspaceBackend, taskWorkspaceConnection } from './task-workspaces';
import { RoomPresence } from './room-presence';
import { OMO_GIT_REVIEW_PATH } from '../common/git-review-protocol';
import { ProjectGitReviewBackend, projectGitReviewConnection } from './git-review';
import { StandaloneSecurityContribution } from './standalone-security';
import { WsRequestValidatorContribution } from '@theia/core/lib/node/ws-request-validators';
import { OMO_WORLD_ADMIN_PATH } from '../common/world-admin-protocol'; // w2:admin
import { WorldAdminBackend, worldAdminConnection } from './world-admin-service'; // w2:admin
import { OMO_MIND_IMPORT_PATH } from '../common/mind-import-protocol'; // promise:onboarding
import { MindImportBackend, mindImportConnection } from './mind-import'; // promise:onboarding
import { EnvVariablesServer } from '@theia/core/lib/common/env-variables'; // w2:mp-client
import { FileUri } from '@theia/core/lib/common/file-uri'; // w2:mp-client
import * as nodePath from 'path'; // w2:mp-client
import { OMO_REMOTE_ROOM_PATH } from '../common/remote-room-protocol'; // w2:mp-client
import { remoteRoomConnection } from './remote-room-client'; // w2:mp-client
import { RemoteRoomTokenStore } from './remote-room-token-store'; // w2:mp-client
// w2:voice — STUN/TURN settings in the Theia config dir
import { OMO_VOICE_SETTINGS_PATH } from '../common/voice-settings-protocol';
import { VoiceSettingsStore } from './voice-settings-store';
import { OMO_AGENT_SIGNALS_PATH } from '../common/agent-signals-protocol'; // w2:agents
import { AgentSignalsBackend } from './agent-signals'; // w2:agents
import { WorkspaceServer } from '@theia/workspace/lib/common/workspace-protocol'; // promise-agent
import { OMO_PAGES_PATH } from '../common/omo-pages-protocol'; // promise-agent
import { OmoPagesStore } from './omo-pages-store'; // promise-agent
import type { Application } from 'express'; // promise-agent
import { OMO_HOME_PATH } from '../common/home-protocol'; // ide-home
import { HomeBackend, homeConnection } from './home-service'; // ide-home

export const OmoRuntimeHost = Symbol('OmoRuntimeHost');
export const OmoDeskRouter = Symbol('OmoDeskRouter');
export const OmoManagedWeb = Symbol('OmoManagedWeb');
const OmoRoomPresence = Symbol('OmoRoomPresence');
const OmoTaskWorkspaceBackend = Symbol('OmoTaskWorkspaceBackend');
const OmoStandaloneSecurity = Symbol('OmoStandaloneSecurity');
const OmoRemoteRoomTokens = Symbol('OmoRemoteRoomTokens'); // w2:mp-client
const OmoVoiceSettingsStore = Symbol('OmoVoiceSettingsStore'); // w2:voice
const OmoRoomsPersistStore = Symbol('OmoRoomsPersistStore'); // rooms-persist
const OmoAgentSignals = Symbol('OmoAgentSignals'); // w2:agents
const OmoPages = Symbol('OmoPages'); // promise-agent

/** promise-agent — serves pages made on demand at /omo-pages/<slug>.html (after the loopback guard). */
@injectable()
export class OmoPagesRoute implements BackendApplicationContribution {
    @inject(OmoPages) protected readonly pages!: OmoPagesStore;
    configure(app: Application): void { this.pages.route(app); }
}

/** Stops the runtime host with the backend. The tmux server and every tab keep running. */
@injectable()
export class OmoRuntimeLifecycle implements BackendApplicationContribution {
    @inject(OmoRuntimeHost) protected readonly host!: RuntimeHost;
    @inject(OmoManagedWeb) protected readonly web!: WebRuntimeService;

    @inject(OmoDeskRouter) protected readonly router!: DeskRouter;

    async onStop(): Promise<void> {
        try { await this.web.closeAll(); } finally { await Promise.all([this.host.stop(), this.router.stopAll()]); }
    }
}

export default new ContainerModule(bind => {
    bind(OmoRuntimeHost).toDynamicValue(() => new RuntimeHost(discoverRuntime(process.env), process.env)).inSingletonScope();
    // ssh-desks: saved machines (no secrets) next to the runtime data; remote hosts start on first use.
    bind(OmoDeskRouter).toDynamicValue(ctx => {
        const host = ctx.container.get<RuntimeHost>(OmoRuntimeHost);
        // follow-you: desks on a machine are shared by every Omo window ('shared'); tests pin their own share.
        const share = /^[a-z0-9]{1,24}$/.test(process.env.OMO_SPATIAL_DESK_SHARE || '') ? process.env.OMO_SPATIAL_DESK_SHARE : SHARED_DESKS;
        return new DeskRouter(host, new DeskMachineStore(path.join(host.locations.dataDir, 'machines.json')), path.dirname(host.locations.hostScript), process.env, 15000, undefined, undefined, share);
    }).inSingletonScope();
    bind(OmoManagedWeb).toDynamicValue(() => new WebRuntimeService()).inSingletonScope();
    bind(OmoRoomPresence).toDynamicValue(() => new RoomPresence()).inSingletonScope();
    bind(OmoTaskWorkspaceBackend).toDynamicValue(ctx => new TaskWorkspaceBackend(ctx.container.get<RuntimeHost>(OmoRuntimeHost))).inSingletonScope();
    bind(OmoStandaloneSecurity).toDynamicValue(() => new StandaloneSecurityContribution()).inSingletonScope();
    bind(BackendApplicationContribution).toService(OmoStandaloneSecurity);
    bind(WsRequestValidatorContribution).toService(OmoStandaloneSecurity);
    bind(ConnectionHandler).toDynamicValue(ctx => {
        const taskWorkspaces = ctx.container.get<TaskWorkspaceBackend>(OmoTaskWorkspaceBackend);
        return new RpcConnectionHandler<object>(OMO_TASK_WORKSPACE_PATH, () => taskWorkspaceConnection(taskWorkspaces));
    }).inSingletonScope();
    bind(ConnectionHandler).toDynamicValue(ctx => {
        const taskWorkspaces = ctx.container.get<TaskWorkspaceBackend>(OmoTaskWorkspaceBackend);
        return new RpcConnectionHandler<object>(OMO_GIT_REVIEW_PATH, () => projectGitReviewConnection(new ProjectGitReviewBackend(taskWorkspaces)));
    }).inSingletonScope();
    bind(ConnectionHandler).toDynamicValue(ctx => {
        const rooms=ctx.container.get<RoomPresence>(OmoRoomPresence);
        return new RpcConnectionHandler<object>(OMO_PRESENCE_PATH,proxy=>{
            const connection=rooms.connection();
            proxy.onDidCloseConnection(()=>connection.dispose());
            return connection;
        });
    }).inSingletonScope();
    // w2:admin — Hermes world admin: plans WorldProposals only; Hermes runs only on explicit, confirmed opt-in.
    bind(ConnectionHandler).toDynamicValue(ctx => {
        const host = ctx.container.get<RuntimeHost>(OmoRuntimeHost);
        const admin = new WorldAdminBackend({ leaseEnv: () => host.hermesLeaseEnvironment, projectRoot: async requested => {
            // smart-arrange — only a workspace this backend knows is read (same rule as the open-loops route)
            const server = ctx.container.get<WorkspaceServer>(WorkspaceServer);
            const known = new Set([await server.getMostRecentlyUsedWorkspace(), ...await server.getRecentWorkspaces()].filter((u): u is string => !!u));
            return known.has(requested) ? FileUri.fsPath(requested) : undefined;
        } });
        return new RpcConnectionHandler<object>(OMO_WORLD_ADMIN_PATH, () => worldAdminConnection(admin));
    }).inSingletonScope();
    // end w2:admin
    // promise:onboarding — "Bring your mind with you": reads local chats only, no network (node/mind-import.ts).
    bind(ConnectionHandler).toDynamicValue(() => new RpcConnectionHandler<object>(OMO_MIND_IMPORT_PATH, () => mindImportConnection(new MindImportBackend()))).inSingletonScope();
    // ide-home: the home screen's local facts (default folder? projects here, sample, clone, Claude Code path).
    bind(ConnectionHandler).toDynamicValue(() => { const home = new HomeBackend(); return new RpcConnectionHandler<object>(OMO_HOME_PATH, () => homeConnection(home)); }).inSingletonScope();
    // --- w2:mp-client: remote rooms. Backend connects out over WSS; member tokens in <config dir>/omo/remote-rooms.json (0600). ---
    bind(OmoRemoteRoomTokens).toDynamicValue(ctx => {
        // Resolved lazily: only a real remote-room action needs the config dir.
        return new RemoteRoomTokenStore(async () => nodePath.join(FileUri.fsPath(await ctx.container.get<EnvVariablesServer>(EnvVariablesServer).getConfigDirUri()), 'omo', 'remote-rooms.json'));
    }).inSingletonScope();
    bind(ConnectionHandler).toDynamicValue(ctx => {
        const store = ctx.container.get<RemoteRoomTokenStore>(OmoRemoteRoomTokens);
        return new RpcConnectionHandler<object>(OMO_REMOTE_ROOM_PATH, proxy => {
            const connection = remoteRoomConnection(store, { log: message => console.warn(`[omo] ${message}`) });
            proxy.onDidCloseConnection(() => connection.dispose());
            return connection;
        });
    }).inSingletonScope();
    // --- end w2:mp-client ---
    // w2:voice — one settings store per backend; the TURN secret stays here.
    bind(OmoVoiceSettingsStore).toDynamicValue(ctx => {
        // Resolved lazily (like remote rooms): only a real voice-settings call needs the config dir.
        return new VoiceSettingsStore(async () => FileUri.fsPath(await ctx.container.get<EnvVariablesServer>(EnvVariablesServer).getConfigDirUri()));
    }).inSingletonScope();
    bind(ConnectionHandler).toDynamicValue(ctx => {
        const store = ctx.container.get<VoiceSettingsStore>(OmoVoiceSettingsStore);
        return new RpcConnectionHandler<object>(OMO_VOICE_SETTINGS_PATH, () => ({ get: () => store.get(), save: (u: never) => store.save(u), iceConfig: () => store.iceConfig() }));
    }).inSingletonScope();
    // w2:agents: real agent status (Claude hook opt-in, Hermes lease, process tree) and agent check reports.
    bind(OmoAgentSignals).toDynamicValue(ctx => new AgentSignalsBackend(ctx.container.get<RuntimeHost>(OmoRuntimeHost))).inSingletonScope();
    bind(ConnectionHandler).toDynamicValue(ctx => {
        const signals = ctx.container.get<AgentSignalsBackend>(OmoAgentSignals);
        return new RpcConnectionHandler<object>(OMO_AGENT_SIGNALS_PATH, () => signals);
    }).inSingletonScope();
    // promise-agent: pages made on demand, kept in <workspace>/.omo/pages and served on the same loopback server.
    bind(OmoPages).toDynamicValue(ctx => new OmoPagesStore(async () => {
        const uri = await ctx.container.get<WorkspaceServer>(WorkspaceServer).getMostRecentlyUsedWorkspace();
        return uri ? FileUri.fsPath(uri) : undefined;
    }, Date.now, (() => { try { return path.join(discoverRuntime(process.env).dataDir, 'omo-pages-trust.json'); } catch { return undefined; } })())).inSingletonScope();
    bind(OmoPagesRoute).toSelf().inSingletonScope();
    bind(BackendApplicationContribution).toService(OmoPagesRoute);
    bind(ConnectionHandler).toDynamicValue(ctx => {
        const pages = ctx.container.get<OmoPagesStore>(OmoPages);
        return new RpcConnectionHandler<object>(OMO_PAGES_PATH, () => ({ save: (i: never) => pages.save(i), publishState: (s: never) => pages.publishState(s), list: () => pages.list() }));
    }).inSingletonScope();
    // rooms-persist: the room list, layouts and desk pointers in <data dir>/omo-rooms.json (atomic writes, .bak, corrupt fallback).
    bind(OmoRoomsPersistStore).toDynamicValue(() => new RoomsPersistStore(() => discoverRuntime(process.env).dataDir, { log: m => console.warn(`[omo] ${m}`),
        // team mode: guests share this backend, so the owner's rooms file is not served to anyone
        disabled: process.env.OMO_SPATIAL_TEAM_MODE === '1' || process.env.OMO_SPATIAL_MODE === 'team' })).inSingletonScope();
    bind(ConnectionHandler).toDynamicValue(ctx => {
        const store = ctx.container.get<RoomsPersistStore>(OmoRoomsPersistStore);
        return new RpcConnectionHandler<object>(OMO_ROOMS_PERSIST_PATH, () => ({ load: () => store.load(), save: (c: never) => store.save(c) }));
    }).inSingletonScope();
    bind(StyleKitAssets).toSelf().inSingletonScope(); // sky:merge — /omo-kits static assets
    bind(BackendApplicationContribution).toService(StyleKitAssets);
    // open loops v1 — GET /omo-loops.json: OMO_LOOPS_KANBAN (read-only demo board) or <project>/.omo/loops.json; off in team mode
    bind(OpenLoopsRoute).toDynamicValue(ctx => new OpenLoopsRoute({ projectRoot: async requested => {
        // each window asks for its OWN project (never another window's); only a workspace this backend knows is read
        if (!requested) return undefined;
        const server = ctx.container.get<WorkspaceServer>(WorkspaceServer);
        const known = new Set([await server.getMostRecentlyUsedWorkspace(), ...await server.getRecentWorkspaces()].filter((u): u is string => !!u));
        return known.has(requested) ? FileUri.fsPath(requested) : undefined;
    } })).inSingletonScope();
    bind(BackendApplicationContribution).toService(OpenLoopsRoute);
    bind(OmoRuntimeLifecycle).toSelf().inSingletonScope();
    bind(BackendApplicationContribution).toService(OmoRuntimeLifecycle);
    bind(ConnectionHandler).toDynamicValue(ctx => {
        const host = ctx.container.get<RuntimeHost>(OmoRuntimeHost);
        // One service per frontend connection, all sharing the one supervised host. When the
        // connection closes its views are detached; shells and agents keep running.
        return new RpcConnectionHandler<object>(OMO_RUNTIME_PATH, proxy => {
            const service: OmoRuntimeService = new OmoRuntimeServiceImpl(host, ctx.container.get<DeskRouter>(OmoDeskRouter));
            proxy.onDidCloseConnection(() => (service as OmoRuntimeServiceImpl).dispose());
            return service;
        });
    }).inSingletonScope();
    bind(ConnectionHandler).toDynamicValue(ctx => {
        const web = ctx.container.get<WebRuntimeService>(OmoManagedWeb);
        return new RpcConnectionHandler<object>(OMO_WEB_PATH, proxy => {
            const connection = webConnection(web);
            proxy.onDidCloseConnection(() => { void connection.dispose().catch(() => undefined); });
            return connection.service;
        });
    }).inSingletonScope();
});
