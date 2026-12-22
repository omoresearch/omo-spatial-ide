import * as React from 'react';
import type { AdminController, AdminEntry } from './admin-controller';

/**
 * smart-arrange — shared by the floating Admin panel and the World Builder's Talk tab:
 *  - the ONE-TIME question "which agent may read this project?" (asked once, remembered on this device);
 *  - the reasons for each area of a code-base layout, shown above the change list.
 */
export function AgentConsent(props: { entry: AdminEntry; controller: AdminController; busy: boolean }): React.ReactElement | null {
    const consent = props.entry.plan?.consent;
    if (!consent) return null;
    const latest = props.controller.state.entries[props.controller.state.entries.length - 1]?.id === props.entry.id;
    return <div className="omo-arrange-consent" data-testid="admin-agent-consent" role="group" aria-label="Choose who reads the project">
        {consent.freeForm
            ? <p><strong>Send this request to your agent?</strong> Only this request, with no tools; you still press Apply.</p>
            : <p><strong>Who may read this project?</strong> Asked once; change it later by saying “forget my agent”.</p>}
        {latest && <div className="omo-arrange-choices">
            {consent.agents.map(a => <button type="button" key={a.id} data-testid={`admin-agent-${a.id}`} disabled={props.busy}
                onClick={() => void props.controller.chooseAgent(a.id)}>Use {a.title}</button>)}
            <button type="button" className="is-plain" data-testid="admin-agent-none" disabled={props.busy}
                onClick={() => void props.controller.chooseAgent('none')}>{consent.freeForm ? 'No, keep the built-in planner' : 'No agent: use my folders only'}</button>
        </div>}
    </div>;
}

export function ArrangeReasons(props: { entry: AdminEntry }): React.ReactElement | null {
    const plan = props.entry.plan;
    if (!plan?.reasons?.length) return null;
    return <div className="omo-arrange-reasons" data-testid="admin-reasons">
        <span className="omo-arrange-by">{plan.planner === 'agent' && plan.agent ? `Planned by your ${plan.agent === 'claude' ? 'Claude Code' : plan.agent === 'codex' ? 'Codex' : 'Hermes'}` : 'Planned from your folders'}{typeof plan.ms === 'number' ? ` · ${(plan.ms / 1000).toFixed(1)} s` : ''}</span>
        <ul>{plan.reasons.map((r, i) => { const at = r.indexOf(': '); return <li key={i}>{at > 0 ? <><b>{r.slice(0, at)}</b> {r.slice(at + 2)}</> : r}</li>; })}</ul>
    </div>;
}
