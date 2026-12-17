# Omo roadmap: from "a full IDE inside the world" to "only the world, agents run it"

Kaviru, 17 Dec 2026: *"we want to start with all, then go to a place where there will only be the world and everything
will be managed by agents."* The world stays the base the whole way. What changes from stage to stage is **how much
of the work still sits in panels** and **how much agents do for you**. Each stage ships on its own, and each one must
beat the last on the same two numbers before the next starts.

**The two numbers, measured the same way at every stage:**
- **Time to first edit.** From a cold start to a saved change in a real project, with a new user on a real Mac. Today's
  script is the "first-5-minutes" persona kit.
- **Day-2 return.** The share of invited devs who open Omo again the next day and do real work there (a commit or a
  merged agent task). It is counted from the app's own launch and commit events (opt-in), and it is the number that matters.

---

## Stage 1: "It is my editor, in a world" (now: this PR)

**What the person sees:** a native Mac app. VS Code's layout, keys and colours at a desk, with the world around the
panels. File > Open Folder / New Project / Open Recent work as in any editor.

**Panels own:** everything (files, editor, terminal, git, search, settings). **Agents own:** nothing by default.
Claude sits in the right panel and only starts when you ask.

**Exit bar to stage 2:**
- Time to first edit < 30 s on the Intel MacBook.
- Startup < 3 s to the editor (2.1 s on the PC today).
- Day-2 return ≥ 40 % of the 10 invited devs.
- No "it is not a real app" or "where is open folder" in the feedback.

## Stage 2: "The room shows my work" (the desk becomes a place)

**Moves from panels to the world:**
- Terminals become desks: a long run or a dev server gets its own monitor in the room.
- Git status lives in the room as a lamp: changed files glow and a review waits on a wall.
- Open tasks are objects you can walk to.

The editor stays a panel. Code is still text you type.

**Agents own:** one desk each. You start an agent at a desk ("fix the failing test"). It works in its own task
workspace, and its monitor shows it live. You review its diff on the wall, then merge or discard it. This is all built
today; stage 2 makes it the first thing you see, not a feature you discover.

**Measure:** the share of edits made by agents and accepted, the share of sessions that use at least one desk, and time to
first agent result.
**Exit bar:** half of active devs accept an agent diff in their first week, and day-2 return holds or rises.

## Stage 3: "I direct, agents build" (panels become optional)

**Moves from panels to agents:**
- Agents now handle routine edits, test runs, refactors and dependency bumps.
- You describe the change by voice or by typing, at the desk or while walking. A team of named agents splits it up,
  and each works at its own desk.
- The editor opens on demand: on a diff to review, or a file you point at.
- The default view is the room with live desks and one review wall.

**Agents own:** planning (the world admin becomes an LLM planner on the same checked `WorldOp`s), running, and
reporting. A summary shows at each desk and in a "where was I" panel.

**Measure:**
- Changes per hour without opening the editor.
- How often an agent's change needs a human edit.
- Time from request to merged change.

**Exit bar:** most merged changes in a week start as a request, not as typed code. Day-2 return still at or above stage 1.

## Stage 4: "Only the world" (the destination)

**What is left:** the world, the people in it, and the agents. Code is something you inspect only when you want to. It
appears in the room as a reading surface, not a workbench.

**Agents own:** the project. They write code, test it, deploy previews, keep docs and fix regressions. Agent roles
are visible as people at desks you can walk up to and talk with. They hand you decisions, not edits, and approval gates
stay human (merge, deploy, spend).

**Panels:** none by default. The "full IDE" from stage 1 is still one key away for people who want it. It is never removed,
only no longer needed.

**Measure:** decisions per day versus edits per day, project health (tests green, deploys), and day-2 return.

---

## What carries through every stage (already built, kept)
- The world model and checked `WorldOp`s: the only way the room changes, whether a person, a planner or an LLM is the source.
- tmux desks with the owned agent launch gates (no agent starts without a yes; leases and real CLIs).
- Task workspaces (each agent change is an isolated git worktree) and the review wall.
- The room server, link sharing and voice: the people side of "managed by agents".

## What this PR does for stage 1
It answers the four complaints in the reset report. Each was measured before and after:
- **Laggy:** startup 8.1 s → 2.1 s, or 29.9 s → 7.2 s at 4x CPU.
- **No obvious open folder:** a native File menu.
- **Not a real Mac app:** a native window, dock icon and Cmd keys.
- **Not what a dev is used to:** VS Code keys and colours at the desk; 14/14 key checks, up from 10/14.
