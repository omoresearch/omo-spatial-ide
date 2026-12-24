/**
 * w2:admin — the in-world "Hermes admin" protocol.
 *
 * The user asks for a change in plain words ("add a third desk for Codex and a big monitor wall
 * linked to it"). The backend answers with a WorldProposal: a list of WorldOps against the
 * world the user sent. Nothing is applied here. The user applies or discards it in the Admin
 * panel, through the world store.
 *
 * Two planners:
 *  - 'rules'  deterministic, no model, always available (default);
 *  - 'hermes' the user's local Hermes CLI, one non-interactive call with no tools. Only used when
 *    the user turned on "Use Hermes" in the Admin panel AND confirmed (`confirmedHermes: true`).
 *    The backend refuses a profile that holds a live Hermes turn lease.
 */
import type { WorldProposal, WorldSpec } from './world-model';

export const OMO_WORLD_ADMIN_PATH = '/services/omo-world-admin';
export const WorldAdminService = Symbol('WorldAdminService');

export const WORLD_ADMIN_PROMPT_MAX = 2000;
/** Hermes profile names the admin may use: lower case, the form Hermes itself resolves. */
export const WORLD_ADMIN_PROFILE_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

export type WorldAdminPlanner = 'rules' | 'hermes' | 'agent';

/** smart-arrange — an agent the user already has on this machine. Its path is never sent to the browser. */
export type LocalAgentId = 'claude' | 'codex' | 'hermes';
export const LOCAL_AGENT_IDS: readonly LocalAgentId[] = ['claude', 'codex', 'hermes'];
export const LOCAL_AGENT_TITLE: Record<LocalAgentId, string> = { claude: 'Claude Code', codex: 'Codex', hermes: 'Hermes' };
/** smart-arrange — asked once, in plain words, before an agent reads anything. */
export interface WorldAdminConsent {
    /** Installed agents, best first. Empty = none installed (the built-in layout is used). */
    agents: Array<{ id: LocalAgentId; title: string }>;
    /** What the agent gets and what it can never see. */
    reads: string;
    /** A free-form request (not a code-base arrange): the yes covers this one request only. */
    freeForm?: boolean;
}

export interface WorldAdminRequest {
    /** The world as the user sees it now. The proposal's baseRevision is this world's revision. */
    world: WorldSpec;
    prompt: string;
    /** Hermes profile for the 'hermes' planner; omitted = 'default'. Never a path. */
    profile?: string;
    /** Ask the local Hermes CLI instead of the rule-based planner. */
    useHermes?: boolean;
    /** Must be true when useHermes is true: the user confirmed the Hermes call in the panel. */
    confirmedHermes?: boolean;
    /** promise-agent fix 2: where a new web wall (a page Omo made) hangs — a solid wall spot Omo chose. Used when it fits. */
    wallSpot?: { x: number; z: number; rotation: number; elevation: number };
    /** look7: where the person stands, so “here” and “this place” mean that room. */
    at?: { x: number; z: number };
    /** smart-arrange — the project folder URI this window has open (only a workspace the backend knows is read). */
    project?: string;
    /** smart-arrange — the user's chosen local agent ('none' = built-in layout only). */
    agent?: LocalAgentId | 'none';
    /** smart-arrange — must be true for the agent to run: the user said yes to reading the project with it. */
    confirmedAgent?: boolean;
    /** smart-arrange — the user said yes to sending THIS free-form request to their agent (never implied by a saved choice). */
    agentForThis?: boolean;
    /** smart-arrange — ids pinned on this device (never moved). */
    pinned?: string[];
}

export interface WorldAdminPlan {
    /** null when nothing could be planned (see explanation / error). */
    proposal: WorldProposal | null;
    /** Plain-language answer for the conversation list. */
    explanation: string;
    planner: WorldAdminPlanner;
    /** One readable line per op, same order as proposal.ops. */
    steps: string[];
    /** Parts of the request the planner did not understand or could not do. */
    notes: string[];
    /** Set when the request was refused or the planner failed. */
    error?: string;
    /** smart-arrange — one line per area: why it is there (shown above the change list). */
    reasons?: string[];
    /** smart-arrange — which local agent made the plan (planner 'agent'). */
    agent?: LocalAgentId;
    /** smart-arrange — set instead of a proposal when the user must first choose an agent (asked once). */
    consent?: WorldAdminConsent;
    /** smart-arrange — the plan is an undo of the last change; the client undoes instead of applying ops. */
    undo?: boolean;
    /** look7: bring back the change that was just undone. 'put-back' = only when the last step was an undo, else it means undo. */
    redo?: 'redo' | 'put-back';
    /** smart-arrange — milliseconds the plan took (read + agent + planning). */
    ms?: number;
}

export interface WorldAdminHermesStatus {
    /** A Hermes executable was found on this machine. The path is never sent. */
    available: boolean;
    /** The profile currently holds a live Hermes turn lease (another turn is running). */
    busy: boolean;
    profile: string;
    message: string;
}

export interface WorldAdminService {
    plan(request: WorldAdminRequest): Promise<WorldAdminPlan>;
    /** Read-only check for the panel: is Hermes installed and is the profile free? Starts nothing. */
    hermesStatus(profile?: string): Promise<WorldAdminHermesStatus>;
}
