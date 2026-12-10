# Penthouse kit v3: movable baked furniture groups

These scripts run in the sky lab (`omo-sky-lab/baked-render`, next to `blender/common.py`). They turn the v1 penthouse bake into kit v3:

- `split_groups.py` splits the merged baked furniture (`LM_FURN`, `LM_EMIT`) into one node per movable group (`LM_FURN__dining`, `LM_FURN__lounge`, and so on). Each group's origin sits at its home spot.
  - The groups keep their lightmap UVs, so the existing in-place `lm_furn.exr` / `ao_furn.png` still light them.
  - The floor lightmap and AO are re-baked without the movable groups, their lamps and the 8 live plants. A moved group leaves no ghost shadow.
  - Each group gets its own baked contact-shadow decal (`decal_<group>.png`, a Cycles AO bake of the group alone).
- `bake_v3.sh` runs the split, the floor bake, the decals and the GLB export into `baked/v3/`, then denoises the floor lightmap. On this PC this takes about 1 minute on the GPU. Run it as `systemd-run --user`.
- `render_views.py` makes offline Cycles renders from the same doorway cameras as `scripts/kit-arrange-real.cjs`, before and after a layout. Always label them as renders.

Then: `node scripts/fetch-style-kits.cjs --lock --from <lab>` and `node scripts/fetch-style-kits.cjs --from <lab>`. The group data (homes, colliders, decals, curated layouts) lives in `extension/src/common/world-style-kits.ts`. The rule that moves them is `extension/src/common/auto-arrange-kit.ts`.
