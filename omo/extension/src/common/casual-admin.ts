/**
 * look7: the way people really type to the world admin ("make it bigger", "where is my terminal", "hi", "rename this to
 * Backend"). In look6 half of 32 such requests got "I did not understand". Pure rules, no agent: a line becomes either a
 * request the planner already knows (`rewrite`) or a plain answer that says what works instead (`answer`).
 */
import { roomRect, type WorldSpec } from './world-model';
import { activeKit } from './world-style-kits';
import { answerQuestion, worldSnapshot } from './omo-agent';
import { planWithRules } from './world-admin-rules';

export type Casual = { rewrite: string } | { answer: string };
const CAN = 'I can add, move, rename or remove desks, rooms, screens, sofas, plants and lamps, and tidy the room. For example: “add 2 desks”, “add a meeting room”, “move desk two left”, “arrange it based on the code base”, “undo”.';

/** The request without greetings and politeness, as it was typed. */
function bare(text: string): string {
    return text.trim().replace(/\s+/g, ' ').replace(/[.!?]+$/, '')
        .replace(/^(?:(?:pls|please|plz|ok|okay|hey|omo|now|can (?:u|you|we)|could (?:u|you|we)|i want (?:u|you) to)[, ]+)+/i, '').replace(/[, ]+(?:pls|please|plz|thanks|thx)$/i, '').trim();
}
function politeless(text: string): string { return bare(text).toLowerCase().replace(/[’']/g, ''); }
const THING = '(?:desks?|station|terminal|rooms?|wing|lounge|office|lab|lamp|light|plant|sofa|couch|rug|screen|wall|mirror|shelf|bookshelf|whiteboard|window|table|chair)\\b';
/** “rename this to X”, “call it X”: the place you are in. “rename this desk to X” is about the desk. */
const RENAME_HERE = [
    /^(?:re-?name|call|name) (?:this|it) (?:to|as) (.+)$/i, /^(?:re-?name|call|name) it (.+)$/i,
    /^(?:re-?name|call|name) this (?:place|office|room|world|project) (?:to|as) (.+)$/i,
    new RegExp(`^(?:re-?name|call|name) this (?:place|world|project) (?!${THING})(?!.*\\b(?:to|as)\\b)(.+)$`, 'i'),
    new RegExp(`^(?:re-?name|call|name) this (?!${THING})(?!.*\\b${THING}\\s+\\S)(?!.*\\b(?:to|as)\\b)(.+)$`, 'i')
];
function newNameHere(text: string): string | undefined { const s = bare(text); for (const re of RENAME_HERE) { const m = re.exec(s); if (m) return m[1]; } return undefined; }
export function casualRequest(world: WorldSpec, prompt: string): Casual | undefined {
    const text = String(prompt ?? '').trim().replace(/\s+/g, ' ');
    const s = politeless(text);
    if (/^(?:hi+|hello|hey|yo|sup|good (?:morning|evening|afternoon))(?: there)?$/.test(s)) return { answer: `Hi. ${CAN}` };
    if (/^(?:help|what (?:can|do) (?:u|you) do|what can i (?:say|ask|do)|how does this work|examples?)$/.test(s)) return { answer: CAN };
    if (/^(?:thanks?|thank (?:u|you)|thx|nice|cool|great|good)$/.test(s)) return { answer: 'You are welcome. Tell me when you want something changed.' };
    if (/^(?:where|find|locate|whats|what is|list|how many|what do i have)\b/.test(s)) {
        const mine = /^where(?:s| is| are| r) my (?:terminals?|desks?|shells?)$/.test(s) ? world.entities.filter(e => e.kind === 'station') : [];
        if (mine.length > 1) return { answer: `You have ${mine.length} desks: ${mine.slice(0, 8).map(e => `“${e.kind === 'station' ? e.station.name : e.id}”`).join(', ')}${mine.length > 8 ? ' and more' : ''}. Each has its own terminal. Press Ctrl+K and type a name to go there.` }; // look7 K89: it named one wrong desk
        const a = answerQuestion(worldSnapshot(world), s.replace(/^whats/, 'what is').replace(/^where(?:s| is| are| r) my (?:terminals?|desks?|shells?)$/, 'where is the desk'));
        if (a) return { answer: a.text.replace(/, highlighted\.$/, '. Press Ctrl+K and type its name to go there.') };
    }
    const go = /^(?:take me|bring me|go|walk|get me|show me)(?: back)? to (?:the |my )?(.+)$/.exec(s);
    if (go) return { answer: `I change the room, I do not walk you. Press Ctrl+K and type “${!world.entities.some(e => e.kind === 'room' && (e.label ?? '').toLowerCase() === go[1]) && /^(?:hq|headquarters|home|penthouse|main (?:room|place|floor|office))$/.test(go[1]) ? 'HQ' : go[1]}” to go there.` };
    const named = newNameHere(text);
    if (named) return { rewrite: `rename the world to ${named}` };
    const size = /^(?:make|get) (?:it|this|this place|everything|the place|the office)(?: a (?:bit|little|lot))?(?: much| way)? (bigger|larger|smaller)$/.exec(s);
    if (size) return { rewrite: `make the room ${size[1]}` };
    if (/^(?:put|move|bring) (?:the )?.+ (?:near|by|next to|at|to) (?:the |a )?windows?$/.test(s)) return { rewrite: s.replace(/ (?:near|by|next to|at|to) (?:the |a )?windows?$/, ' to the back wall') };
    if (/^(?:clean|tidy)\b.*(?:up|room|place|desks?|it|this)?$/.test(s) || /^(?:(?:i|we) (?:want|need) |move |put |bring |make )(?:the |all |my )*desks (?:be )?(?:closer|nearer)(?: together)?$/.test(s)) return { rewrite: 'arrange the desks in a grid' };
    if (/\b(?:library|reading room)\b/.test(s) && !/\brooms\b/.test(s) && /^(?:have|add|make|build|give me|i want|i need|we need|create)\b/.test(s)) return { rewrite: 'add a room called Library' };
    const shape = /^make (?:the |all |my |our )+desks (?:be )?(?:in |into )?(?:a |an )?(row|line|grid|u[- ]?shape|tidy|neat|straight)$/.exec(s);
    if (shape) return { rewrite: `arrange the desks in a ${/^(?:row|line|straight)$/.test(shape[1]) ? 'row' : /^u/.test(shape[1]) ? 'U-shape' : 'grid'}` };
    if (/^(?:start over|start again|reset|bring back the old (?:room|one|world)|put it back)\b/.test(s)) return { answer: 'I can take back one change at a time: say “undo”. To begin with a fresh room, press Ctrl+K and type “starter world”. You see it first, and Apply keeps it.' };
    if (/^turn (?:everything|it all|the room) around$/.test(s)) return { answer: 'Say what to turn: “turn desk one around”, or “arrange the desks in a grid” to line them all up.' };
    if (/\b(?:night|dark|darker|lighter|brighter|bright|lighting|sunset|evening|day ?time|morning)\b/.test(s) && !/\b(?:lamps?|desks?|theme)\b/.test(s)) {
        const more = 'Say “add 2 lamps” for more light inside.';
        return { answer: activeKit(world)?.hall ? `The daylight is part of the room. Press Ctrl+K and type “World look” to pick Bright, Warm painterly or Realistic. ${more}` : `I cannot change the time of day: this room's light is part of its design. ${more}` };
    }
    const like = /\blook(?:s|ing)? (?:more )?like (?:a |an |the )?(.+)$/.exec(s)?.[1];
    if (like && !/\b(?:cafe|coffee shop|home|living room)\b/.test(like)) { // look7 K118: say what is possible, do not add a sofa
        const starter = /\b(?:space|space ?station|spaceship|orbit|stars)\b/.test(like) ? 'Space station' : /\b(?:jungle|forest|rainforest|dinosaurs?)\b/.test(like) ? 'jungle' : /\b(?:penthouse|skyline|city|skyscraper)\b/.test(like) ? 'skyline' : '';
        return { answer: starter ? `That is a different world. Press Ctrl+K and type “${starter}” to see it first. Apply keeps it, and “undo” brings this one back.` : `I cannot make it look like “${like}”. I can add sofas, plants, lamps, rugs, bookshelves and whiteboards, or press Ctrl+K and type “starter world” to see other worlds.` };
    }
    if (/\b(?:ugly|boring|nicer|prettier|beautiful|cozy|cosy|cafe|coffee shop|look (?:better|nice|good|like))\b/.test(s)) return { rewrite: 'add a sofa and 2 plants and a lamp' };
    if (COLOUR_ROOM.test(s)) return { answer: 'I cannot change the colours of a room: they are part of its design. For another look, press Ctrl+K and type “starter world”. A rug or plants also change the feel: say “add a rug”.' };
    if (/\b(?:floor|walls?|ceiling)\b.*\b(?:wood|wooden|white|black|marble|colou?r|red|blue|green|brick|concrete)\b/.test(s)) return { answer: 'I cannot change the floor or wall material: it is part of the room design. A rug or a different starter world changes the feel: say “add a rug”, or press Ctrl+K and type “starter world”.' };
    return undefined;
}

/** look7 K134: “make this room blue” added a room with 3 desks. */
const COLOUR_ROOM = /^(?:make|paint|turn|colou?r|have|i want) (?:the |this |my |our )?(?:room|place|office|world|it|everything|walls?|floor)(?: in here)?(?: (?:to be|look|all|more|a (?:bit|little)))*(?: (?:light|dark|bright))? (?:red|blue|green|yellow|orange|purple|pink|white|black|gr[ae]y|brown|beige|gold|silver|colou?rful)$/;
/** look7 K148: whole worlds that are ready in Ctrl+K. “I want a mars base” went to an agent and failed; “a space station” added a desk. */
const READY_WORLDS: ReadonlyArray<readonly [RegExp, string]> = [
    [/^(?:mars|martian)(?: (?:research )?(?:base|station|colony|world|habitat))?$|^(?:research )?(?:base|station|colony) on mars$/, 'Mars'],
    [/^(?:space ?station|space ?ship|space base|space world|outer space)$/, 'Space station'],
    [/^(?:jungle|rainforest|dinosaur(?:s| jungle| world| park)?)(?: world| expedition)?$/, 'Jungle'],
    [/^(?:(?:japanese |kyoto )?tea ?house|kyoto(?: world)?)$/, 'tea house'],
    [/^light ?house(?: library| world)?$/, 'lighthouse']
];
export function readyWorld(short: string): string | undefined {
    const m = /^((?:(?:i|we) (?:want|need)|i'?d like)(?: to (?:build|make|create|have))?|give me|make(?: me| us)?|build(?: me| us)?|add|create|show me|take me to|open|switch to|change (?:it|this|the world) to|turn (?:it|this) into)(?: to (?:be|work|live) (?:in|on|at))? (?:a |an |the |my )?(.+)$/.exec(short.trim());
    if (!m || /^(?:make|create|build)/.test(m[1]) && /^jungle(?: world)?$/.test(m[2])) return undefined; // “make a jungle world” is planned
    return READY_WORLDS.find(([re]) => re.test(m[2]))?.[1];
}
/** look7 K149: a room word the planner does not know as a room. */
const ROOM_ONLY = /^(?:add|make|build|create|give|set up|(?:i|we) (?:want|need))(?: me| us)?(?: to (?:add|make|build|have))? (?:a |an |another |one |new )*(kitchen|kitchenette|gym|bedroom|bathroom|cafeteria|canteen|pantry|garage)$/;
type RulePlan = ReturnType<typeof planWithRules>;
/** The built-in answer to one line: the planner first, the casual rules only for a line it did not understand (review M3). */
export function planRequest(world: WorldSpec, prompt: string, options: Parameters<typeof planWithRules>[2] = {}): RulePlan {
    // Two whole lines the planner reads as something else: “it” and “this” mean the place you are in.
    const short = politeless(prompt), whole = !!newNameHere(prompt) || /^(?:make|get) (?:it|this|this place|everything)(?: a (?:bit|little|lot))?(?: much| way)? (?:bigger|larger|smaller)$/.test(short);
    const name = newNameHere(prompt), at = options.at; // look7 K99: inside a room, “this” is that room
    if (name && at && !/\bthis (?:world|project)\b/i.test(prompt) && world.entities.some(e => { if (e.kind !== 'room') return false; const b = roomRect(e); return at.x >= b.minX && at.x <= b.maxX && at.z >= b.minZ && at.z <= b.maxZ; })) return planWithRules(world, `rename this room to ${name}`, options);
    if (whole) { const c = casualRequest(world, prompt); if (c && 'rewrite' in c) return planWithRules(world, c.rewrite, options); }
    // look7 K116/K118: about the light or the style of this place, never a new room or a sofa
    const early = /^(?:make|get|turn|have|i want) (?:the |this |my |our )?(?:room|place|office|world|it|everything|here)(?: in here)?(?: to be| look| feel)?(?: a (?:bit|little|lot)| much| way)? (?:darker|dark|brighter|bright|lighter)$/.test(short)
        || /^(?:(?:make|get|have|let|i want|i need) )?(?:it|this|everything|(?:the |this |my |our )?(?:room|place|office|world))(?: in here)? (?:to |should )?look(?:s|ing)? (?:more )?like (?!a? ?(?:mess|this|that|it)\b)(?!.*\bwith \d)/.test(short);
    if (early || COLOUR_ROOM.test(short)) { const c = casualRequest(world, prompt); if (c) return 'answer' in c ? { ...planWithRules(world, 'hello', options), ops: [], steps: [], notes: [], summary: '', proposal: null, explanation: c.answer } : planWithRules(world, c.rewrite, options); }
    const only = ROOM_ONLY.exec(short);
    if (only) {
        const plan = planWithRules(world, `add a lounge called ${only[1][0].toUpperCase()}${only[1].slice(1)}`, options);
        return plan.ops.length ? { ...plan, explanation: `${plan.explanation} It is a lounge with that name: I have no ${only[1]} furniture.` } : plan;
    }
    const ready = readyWorld(short), named = ready && world.entities.some(e => { const l = (e.label ?? '').toLowerCase(); return !!l && (e.kind === 'room' && l.includes(ready.toLowerCase()) || new RegExp(`(?:^| )${l.replace(/[^a-z0-9 ]/g, '.')}$`).test(short)); });
    if (ready && !named) return { ...planWithRules(world, 'hello', options), ops: [], steps: [], notes: [], summary: '', proposal: null, explanation: `That is a whole world, and it is ready. Press Ctrl+K and type “${ready}”. You see it first: Apply keeps it, and “undo” brings this world back. For one more room here, say “add a room called ${ready[0].toUpperCase()}${ready.slice(1)}”.` };
    const plan = planWithRules(world, prompt, options), said = `${plan.explanation} ${plan.notes.join(' ')}`;
    const nearWindow = /could not find|Where should/i.test(said) && /\bwindows?\b/i.test(prompt);
    if (plan.proposal || !(nearWindow || /did not understand|could not tell what/i.test(said))) return plan;
    const casual = casualRequest(world, prompt);
    if (!casual) return plan;
    return 'answer' in casual ? { ...plan, ops: [], steps: [], notes: [], summary: '', proposal: null, explanation: casual.answer } : planWithRules(world, casual.rewrite, options);
}
