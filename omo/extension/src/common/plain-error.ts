/**
 * look7: every message a person can see says what happened and what to do, never a class name, a pid, an errno, a path or
 * a protocol word. Raw text stays in the log (console.warn). Text we do not know passes through cleaned, so a useful
 * sentence written elsewhere is never hidden.
 */
const RULES: ReadonlyArray<[RegExp, string]> = [
    [/no such device|NotFoundError|Requested device not found/i, 'no microphone was found. Connect one, then try again'],
    [/NotAllowedError/i, 'the microphone is not allowed. On a Mac: System Settings > Privacy & Security > Microphone, turn on Omo'],
    [/NotReadableError|Could not start audio source/i, 'another app is using the microphone. Close it, then try again'],
    [/no such (?:view|tab)|view is not live|(?:detached or closed)/i, 'this screen was closed. Click the desk to open it again'],
    [/no such workspace/i, 'this desk was closed. Click it to open it again'],
    [/runtime host (?:is not running|is stopping|exited|could not|did not start)|EPIPE|ECONNRESET/i, 'the desk service stopped. It starts again by itself; if it does not, quit Omo and open it again. Your desks keep running'],
    [/runtime host did not answer|\btimed out\b|ETIMEDOUT/i, 'it took too long to answer. Try again'],
    [/spawn (?:\S*\/)?git ENOENT/i, 'Git is not installed, or the project folder was moved. On a Mac, run “xcode-select --install” in a terminal, then try again'],
    [/spawn \S+ ENOENT/i, 'a program it needs is not installed'],
    [/project directory does not exist|ENOENT/i, 'the folder or file is not there any more. It was moved, renamed or deleted'],
    [/EACCES|EPERM|operation not permitted|permission denied/i, 'this computer did not allow it. Check the permissions of that folder'],
    [/ENOSPC|no space left/i, 'the disk is full. Free some space, then try again'],
    [/too many open views/i, 'too many screens are open. Close one first'],
    [/tmux (?:session server could not start|could not|created|pane)|tmux panes could not/i, 'the terminal did not start. Try again; if it happens again, quit Omo and open it again'],
    [/turn-lease state is held/i, 'this Hermes profile is busy with another task. Wait for it to finish, or pick another profile'],
    [/turn-lease state is unavailable|state database is absent/i, 'Hermes is not set up for this profile yet. Run “hermes” once in a terminal'],
    [/Failed to fetch|NetworkError|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|connection (?:got )?disposed|socket hang up|WebSocket (?:is|connection)/i, 'there is no connection. Check the network, then try again'],
    [/^Entity .+ is invalid|does not fit inside the world/i, 'something would not fit there'],
    [/Invalid (?:room|task|chat|voice|tab|create|workspace|desk|world|member|frame)|not valid JSON|JSON object|Unexpected token/i, 'the data was not readable. Try again']
];
export function plainError(error: unknown): string {
    const raw = (error instanceof Error ? error.message : String(error ?? '')).trim();
    const text = raw.replace(/^(?:Uncaught )?(?:\w*Error|\w*Exception): /, '').replace(/^Request '[\w./]+' failed(?: with message)?:?\s*/i, '');
    const name = error instanceof Error || (typeof error === 'object' && error !== null && 'name' in error) ? String((error as Error).name) : ''; // browsers put NotAllowedError in the name
    const known = RULES.find(([re]) => re.test(name) || re.test(raw));
    if (known) return known[1];
    const line = text.split('\n')[0].replace(/\s*\(?\bpid \d+\)?/gi, '').replace(/(?<![\w:/])(?:\/[\w.@~-]+){3,}/g, 'that file').replace(/[.\s]+$/, '').trim();
    return line && line !== 'undefined' && line !== '[object Object]' ? line.slice(0, 220) : 'something went wrong. Try again';
}
/** The same as a sentence of its own: "The disk is full. Free some space, then try again." */
export function plainSentence(error: unknown): string { const t = plainError(error); return `${t[0].toUpperCase()}${t.slice(1)}${/[.!?]$/.test(t) ? '' : '.'}`; }
