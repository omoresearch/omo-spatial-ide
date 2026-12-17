# Omo Room for VS Code (spike)

IDE reset spike, Dec 2026. The editor is VS Code itself. Omo adds the room as a view beside it.

- **Open:** `Ctrl+Alt+R` (macOS `Cmd+Alt+R`), or the globe button on any editor tab. The room opens beside the editor.
- **Desks are real VS Code terminals.** Click a desk in the room and VS Code opens a terminal named after that desk ("Desk one") in the project folder. The keyboard goes to that terminal, in the normal terminal panel.
- **Monitors mirror their terminals.** Each desk's monitor shows its terminal's commands and output live, read only. This uses VS Code's shell-integration stream (`onDidStartTerminalShellExecution` + `execution.read()`, a stable API since 1.93).
- **The camera follows.** Clicking a desk, or switching to its terminal in VS Code, makes the camera frame that desk's monitor. Esc steps back.
- **Nothing starts on its own.** A desk's terminal is created only when you click that desk.

The room renderer is the **same** `RoomScene` the Theia app draws (`../extension/src/browser/room-scene.ts`, 74 modules, no Theia imports), bundled for a webview. Kit assets (`/omo-kits/...`) are re-pointed at the local kits folder through `THREE.DefaultLoadingManager.setURLModifier` and a `fetch` shim.

## Build and run

```sh
cd omo/vscode-room
node build.mjs                     # out/extension.js + out/webview.js (esbuild from ../node_modules)
npx tsc -p tsconfig.json           # type check (vendored @types/vscode 1.93 in types/)
code --extensionDevelopmentPath="$PWD" /path/to/project
```

Set `omo.room.kitsPath` to an Omo `kits/` folder (with `skyline-penthouse/`) to get the baked penthouse. Without it, you get the procedural room.

## Proof (Linux, VS Code 1.151.0, real GPU, private Xvfb)

`drive-vscode.cjs` in the goal-output folder: **10/10 PASS**.

The checks:
- The File menu has New File, Open File, Open Folder, Open Recent and Add Folder to Workspace.
- The Explorer opens files.
- `Ctrl+Alt+R` opens the room beside the editor and the room renders.
- A desk click opens a "Desk one" terminal that has the keys.
- A command and its output appear on that desk's monitor.
- 10 s later the monitor is still framed, at 90% of the panel width.
- A second command still goes to the terminal and is mirrored.
- The editor and the room show side by side.
- Editor typing with the room visible: key-to-paint p50 24 ms, p95 40 ms, max 48 ms.

## Not done (spike limits)

- Not run on a Mac yet: the Intel MacBook has no VS Code installed.
- Not yet in the room:
  - walking to a desk you have not opened
  - the other desks' status lamps for agent tabs
  - the web wall, multiplayer and Shape
- The monitor mirror is line-based (commands plus output via shell integration), not a full cell grid. Full-screen TUIs (vim, Claude's own TUI) will not mirror well. Next step: a pseudoterminal-backed desk that owns the PTY bytes.
- Packaging: no `.vsix` and no Code-OSS fork build. See the brief for the shipping plan.
