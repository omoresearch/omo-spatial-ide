# Look-dev: the bright hall (Kaviru, 18 Dec 2026)

Reference: xQc's off-stream office game (bright lounge, blue carpet, linear ceiling lights, a vast "B2" hall of identical desks, signs in the world instead of a HUD). We took the craft, not the horror: rooms stay bright so screens stay readable.

## What this branch adds

- **`office-hall` style kit** (`world-scene-hall-baked.ts`): one 36 × 40 m open office floor. It is baked in Blender/Cycles with the Omo Office pipeline, but every lightmap is **light-only**, so each surface keeps its real PBR material (albedo, roughness, metalness, normal map, clearcoat) and takes the baked light as irradiance.
  - A **baked HDR probe** from mid-floor gives reflections: the glossy aisle and the desk tops pick up the linear lights.
  - **140 desks**: 6 working desks (live tmux terminals on kit anchors) plus 134 drawn as one prototype through `InstancedMesh` (8 draw calls).
  - **Linear ceiling lights** are real area lights in the bake, drawn as emissive strips with a light bloom.
  - **In-world signs** (column plates, a wayfinding strip, desk and kitchenette plates) are canvas-painted PBR plates. There is no new HUD.
- **Calmer camera in the hall**: 58° walk FOV (was 65°), softer follow (move 85 ms, look 60 ms). AgX tone mapping, exposure 0.78.
- **Quality tiers** (`world-quality.ts`), picked from the GPU string. `localStorage omo.quality` overrides it.
  - high: pixel ratio up to 1.5, bloom on, GTAO contact shadows, all desks.
  - medium: pixel ratio up to 1.0, bloom on.
  - low: pixel ratio up to 0.75, no bloom pass, the nearer half of the instanced desks.
  - SwiftShader/llvmpipe and old Intel HD are low; Intel UHD/Iris and Apple M1 are medium; everything else is high.
- **Pipeline**: `scripts/hall/` holds the Blender build (`build_hall.py`), Office's bake/pack forked to bake light-only (`bake.py`, `webpack.py`), and texture/pack helpers. `scripts/hall-kit-install.cjs` installs the result into `kits/office-hall/` (git-ignored, sha256-locked). One full rebake takes about 45 s on one RTX 5060 Ti.

## Numbers (this PC, GPU Chrome)

| | v0.14.0 skyline | hall high | hall medium | hall low |
|---|---|---|---|---|
| fps idle / walking | 61 / 58 | 60 / 57 | 60 / 58 | 61 / 60 |
| fps walking, 4× CPU throttle | 57 | 58 | – | – |
| kit load (kit ms / wall ms after reload) | 5063 / 6570 | 751 / 2284 | – | – |
| kit load at 4× CPU (wall ms) | 9154 | 2499 | – | – |
| triangles | 476,726 | 288,673 | 288,673 | 164,053 |
| kit download | 95.5 MB (skyline kit) | 6.0 MB own files (19.7 MB with the shared plant models fetched from the skyline kit) | | |

- **Editor startup** (default first-run world, 3 runs, median): v0.14.0 is 7.3 s to a usable editor and the spike is 7.7 s, in the noise of a loaded host. The hall kit is never fetched for the default world (0 requests in every run).
- **Intel MacBook**: not measured. Chrome for Testing's GPU process exits when started over ssh, even through an Aqua LaunchAgent, so it needs a person at the Mac.

## Evidence

- `stills/`: 6 rows of reference | v0.14.0 | spike.
- `v014/` and `hall/`: the same scripted path in both builds.
- `results.json`: the raw numbers.
- The side-by-side video is in the Discord thread (not committed: 7 MB).
