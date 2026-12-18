# look1 bug hunt (round 3, 19 Dec 2026): bug list

Five AI personas used the frozen look1 build (#26 + bundled Python, 73dadb40) for about 40 minutes each, each in its own memory-capped unit:
A solo developer, B agent-at-desk power user, C brand-new developer (first 60 s), D world walker, E Mac-feel tester. Raw logs: kit/run/<persona>/bugs.jsonl, verdict.md.

74 issues: blocker 3 (fixed 3), annoying 48 (fixed 20, partly 2), polish 23 (fixed 2).
By immersion: breaks 11 (fixed 10), hurts 48 (fixed 13), none 15 (fixed 1). "list" = left for later, unchanged from look1.
Several entries are the same bug seen by two or three personas (Code review symlink x4, sit-down focus x3).

All five verdicts: Esc reaches vi/Claude, agents resume after a restart (one or two clicks), far desks answer a click. Desks reachable: fixed for C, D, E; "mostly/partly" for A and B (every desk is reachable and a monitor click walks you there, but on foot the back-row desks are a zig-zag; still on the list). All five would keep using it (E: "yes, but grudgingly", mostly keys landing in the wrong place after a mode switch, the main target of these fixes).

| sev | immersion | persona | bug | fix |
|---|---|---|---|---|
| polish | hurts | a | Claude panel asks folder trust again right after the IDE workspace-trust prompt, defaulting to 'No, exit' | list |
| annoying | hurts | a | First commit on a fresh install fails: 'configure user.name and user.email' modal, no in-app way to set them | list |
| annoying | hurts | a | Code review screen dead: 'Error: runtime data directory must not be a symlink' + endless 'Reading project Git status…' when any parent of the data dir | 5482ffa |
| annoying | hurts | a | Home tip says 'Press Space to stand up … Esc to come back' but Esc while standing (not at a screen) does nothing | afd1c4e (hint now says Ctrl+Shift+L / Stand up) |
| polish | hurts | a | Typing a shell command while not attached walks you around, Space opens Shape and the rest + Enter is sent as a Shape request | cfa7621 (F no longer fires inside typing; other letters were already dropped) |
| annoying | breaks | a | Sitting down with Alt+Shift+D while attached to a desk leaves you attached: next 'Stand up' lands you full-screen on that desk and WASD types into its | 5482ffa |
| polish | hurts | a | Web-wall address/volume panel stays over the bottom of the view after Ctrl+Shift+L while you walk the hall | list |
| annoying | hurts | b | Agent monitor text unreadable beyond ~2 m; no big-type status on the monitor itself | list |
| polish | none | b | After restart the world toast says '1 desk no longer running its command' but not which desk; you must click desks to find the interrupted tab | list |
| annoying | hurts | b | Desk 2 (back-to-back with Desk 1) takes ~4 min of trial-and-error to walk to; desk rows/partitions and a pillar block the obvious routes | list (walk map checked: the Desk 2/4/6 row is reachable via x≈-1..0; click-to-walk works) |
| annoying | hurts | b | Shell loop lost on restart is not marked on its desk: Desk 2 comes back as a plain fresh prompt, teal 'idle' lamp, no 'interrupted' badge or re-run ac | list |
| annoying | breaks | b | Bell 'Go to desk' (Desk 1) puts you at a stale spot (-3.30,0.90), ~13 m from Desk 1 in Bright hall; after Walk away you're lost in the hall | 66a517d |
| polish | hurts | b | Ctrl+K 'Desk N · Walk to its screen' doesn't walk: it opens the desk overlay remotely and leaves you where you are | list |
| polish | none | b | Tasks view shows nothing about the 2 live Claude desk agents ('No task-run records... not live execution monitoring') | list |
| annoying | hurts | b | Desk lamp after restart ignores an interrupted Claude tab when the desk's active tab is the Shell: Desk 2 lamp teal/idle though its Claude tab is 'int | list |
| polish | none | b | Desk bar at 1440 px: active desk tab truncated to 'Des…' and 'Keys → to Desk 2' pill clipped to 20 px ('Keys → Des') | list |
| annoying | hurts | b | After app restarts, 'Back to my code' seats you with no editor tabs (hello.py was open before) and the 3D world fills the editor area; single-clicking | list |
| annoying | hurts | b | Physical monitor/mirror text loses the right half of every line while you're seated: pane is 160 cols, monitor shows first 80 cols, words silently dro | list |
| annoying | hurts | c | No 'New project' path anywhere on first screen or in Open-folder dialog | afd1c4e |
| polish | none | c | Ctrl+K does nothing on the home screen (brief/hints promise Ctrl+K command menu) | list |
| annoying | hurts | c | Home hint 'Press Space to stand up' is wrong where a newcomer will be: editor is focused on arrival, Space types a space into hello.py | afd1c4e |
| annoying | hurts | c | Space from file tree half-stands-up: title becomes 'World', Shape mode opens (body.omo-shaping omo-shape-open) but IDE stays in front, still seated | afd1c4e |
| annoying | hurts | c | Contradictory 'how to get back' hints: home says 'Esc to come back', world tour says 'Esc stays with the program; Ctrl+Shift+L goes back' | afd1c4e |
| annoying | breaks | c | Newcomer stuck in Shape mode without knowing it: WASD does nothing, Esc (tooltip 'Leave Shape (Esc)') didn't leave while an object was selected | d2c91d4 |
| annoying | hurts | c | Desk Claude tab opens on Claude's folder-trust prompt defaulting to 'No, exit'; a newcomer who just types a question + Enter kills Claude | list (Claude's own prompt; Omo seeds trust for IDE-trusted folders — no seed was possible for that folder) |
| annoying | hurts | c | After trust refusal, Claude says 'Run claude again' — but typing claude in the desk shell runs a different, unconfigured claude (login wizard) | list |
| polish | none | c | In Bright hall the desk top bar collapses to icon-only '+' buttons (no Shell/Claude Code/Codex labels) and truncates desk tabs to 'Des…' | list |
| annoying | hurts | c | Open folder from a window that already has a folder opens a NEW window silently; current window looks like 'Open' did nothing | 629c41f |
| polish | none | c | Open folder dialog: keyboard ArrowDown after expanding a folder selected the next sibling (hermes) not the child; Open then opened ~/hermes and a Thei | list (Theia dialog) |
| annoying | hurts | c | Opening a real folder lands in the 3D World (standing), not seated at the editor like the sample did; world is per-project so my Bright hall is gone | 3f33151 |
| annoying | hurts | c | Two separate 'trust this folder' prompts back-to-back for one Open folder (Theia workspace trust modal, then Claude's TUI trust with default 'No, exit | list |
| polish | none | c | Claude panel suggestion chips only fill the box; a newcomer clicks and waits ~10s for nothing | list |
| annoying | hurts | c | After restart the app reopens the stray 'code' folder (a window the user never wanted) with a trust modal, not the project last worked in (myapp/hello | partial: 629c41f stops the stray second window; reopening the last project after restart is still on the list |
| annoying | hurts | c | Web wall opened from Ctrl+K/panel loads the page somewhere you can't see; no 'go to wall' / marker, had to turn around blindly | list |
| annoying | hurts | c | Clone with a non-URL git address (local path) silently does nothing: no error, no spinner | list |
| polish | none | c | Window title stays 'World - <project>' while seated at the editor with no file open | list |
| blocker | breaks | c | Code review never loads: 'Error: runtime data directory must not be a symlink' while still showing 'Reading project Git status…' forever | 5482ffa |
| polish | none | c | Tasks view is jargon for a newcomer: 'Project: file:///…', 'Browser-tab-only latest records. This is not live execution, completion, or ownership moni | list |
| polish | none | c | F1 'Every shortcut' sheet omits Space (Shape), Alt+Shift+D (sit/stand) and B (Build mode); says 'Ctrl+1 or Ctrl+2: Desk one or Desk two' in a 6-desk w | list |
| annoying | hurts | c | Ctrl+K (Omo menu) does nothing while seated at the editor; hidden Shape mode then can't be left with Esc | partial: afd1c4e (seated Space no longer opens a hidden Shape; d2c91d4 Esc leaves Shape); Ctrl+K while seated still on the list |
| annoying | none | c | Ctrl+Shift+G opens Source Control but leaves focus in the editor; typing a commit message goes into hello.py (saved file got junk) | list |
| annoying | hurts | c | First commit fails on a fresh install: 'Make sure you configure your user.name and user.email in git' — sample repo was committed as Omo <omo@localhos | list |
| polish | none | c | After the failed (no git identity) commit, the message stays in the box and clicking it puts the caret mid-text; retyping produced 'add my first eadd  | list |
| polish | hurts | c | Claude panel: 'Continue it' (resume last conversation) offer was not shown right after restart; a newcomer typed and silently got a fresh session | list |
| polish | none | d | Web wall hint says 'type an address in the box above' but the address box is below it | e90710b |
| annoying | hurts | d | Walking into the desk rows: W/A stop dead with zero movement at aisle edges, no slide | list |
| blocker | breaks | d | Code review always fails: 'Error: runtime data directory must not be a symlink' (any symlinked ancestor of the data dir) | 5482ffa |
| annoying | hurts | d | Bright hall has no physical Code review screen | list |
| annoying | hurts | d | Shape 'Done' leaves you in overview camera with the Shape prompt bar still open, overlapping the web-wall panel | list |
| annoying | breaks | d | Leaving Shape teleports you back to the hall arrival point (0,18.4), losing where you were | 6fa3149 |
| blocker | breaks | d | Typing while walking: 'f' silently attaches to the nearest desk and the rest of the line + Enter RUNS in that shell | cfa7621 |
| polish | none | d | Web wall control panel closes on world switch/reload (page itself survives) | list |
| polish | hurts | d | Resume after restart needs two clicks (Resume, then a second 'Revive Claude Code' confirm) and nothing tells you the second one is waiting | list |
| annoying | hurts | d | From the far end of Bright hall the 6 working desks are indistinguishable from the 134 decor desks (no glow/marker); only the web wall stands out | list |
| polish | hurts | d | Reload / app restart always respawns you at the hall entrance (0,18.4) and detaches you from the desk you were typing at | list |
| annoying | hurts | d | Switching to another starter world and back silently throws away your Shape edits (placed plant / review screen gone) | list |
| annoying | hurts | d | Physical Code review screen says 'Walk closer' at ~4-5 m (desks answer from 17 m), and Shape let me place it where no aisle reaches it | list |
| annoying | hurts | e | Sit back down (Alt+Shift+D) does not return focus to the editor you left; keys typed go nowhere (or into file-tree filter) | 5482ffa |
| annoying | hurts | e | Ctrl+K > Open starter world: Bright hall while seated opens the World Builder preview invisibly behind the IDE | e90710b |
| annoying | breaks | e | Sitting down while attached to a busy desk monitor: keys go to Explorer tree filter, canvas still says typing=true | 5482ffa |
| annoying | hurts | e | Ctrl+K (the palette key shown in the top bar) goes into the desk shell while attached; my palette search text was typed into bash | list (by design: Esc/Ctrl keys go to the program at a desk; Ctrl+Shift+L leaves) |
| annoying | hurts | e | After app restart, desk shortcuts (Ctrl+1..6) do nothing until you click the world; focus starts on BODY | list |
| polish | hurts | e | After restart the Desk 1 physical monitor is blank and the Claude agent is not resumed until you attach and find Resume | list |
| annoying | hurts | e | Open editor tabs (hello.py, notes.md, README.md) are not restored after app restart; seated editor area is empty | list |
| polish | none | e | Ctrl+K palette has no "Stand up" / "walk" entry; only Go to > World (the brief and status bar call it Stand up) | list |
| annoying | breaks | e | Esc does not leave the web wall address field; WASD then types into the URL (focus trap) | 92fa7ef |
| polish | hurts | e | Web wall panel jumps up ~26px after a page loads (Go + Page volume row appear), so clicking where the address bar was hits a console row | list |
| annoying | hurts | e | Web wall disconnects after ~1 min (Screenshot timed out after 3000 ms) while I walk away; panel stays on screen covering the bottom third while walkin | list |
| annoying | breaks | e | G (bring panels back) leaves the world as a 605x25px sliver: World tab is filled by the 2D HUD/web-wall controls and the 3D view is pushed below the f | list (00c9b7d reverted after review: it broke the typed-command undo) |
| annoying | hurts | e | Seated Claude panel waiting on an edit approval is invisible once you stand: bell says No agent news yet | list |
| annoying | hurts | e | Esc does not close the Agents (bell) popover; neither does clicking the world | 93827a2 |
| annoying | hurts | e | Code view (Review project changes) fails: Error: runtime data directory must not be a symlink; stuck on Reading project Git status… | 5482ffa |
| annoying | hurts | e | File > Open Recent (Ctrl+R) to the default ~/Omo workspace bounces straight back to hello-omo (or does nothing) | list |
| annoying | breaks | e | File > Open Project (Omo home)… opens the home overlay with no way back to the project you are in: Esc, Alt+Shift+D do not close it, no Close/Back but | 521eb8a |
