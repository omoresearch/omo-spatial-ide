// r4: starter worlds in the Ctrl+K palette. Round-3 personas C and E lost 8 minutes looking for Open campus and the other
// starter worlds: they were only in Settings > Customise room > World template. Each starter now has a palette entry next to
// the generated worlds, and opens the same way (a preview you Apply or Discard, with the starter's own name).
import { WORLD_TEMPLATES, instantiateTemplate } from './world-templates';
import type { WorldSpec } from './world-model';

export interface StarterWorldEntry { id: string; templateId: string; label: string; hint: string }

export const STARTER_PALETTE_PREFIX = 'Open starter world: ';

export function starterWorldEntries(): StarterWorldEntry[] {
    return WORLD_TEMPLATES.map(t => ({ id: `starter-${t.id}`, templateId: t.id, label: `${STARTER_PALETTE_PREFIX}${t.label}`, hint: t.summary }));
}

/** The starter world as a full world (its own name, not the current room's). Undefined for an unknown id. */
export function starterWorld(templateId: string): WorldSpec | undefined {
    return instantiateTemplate(templateId);
}
