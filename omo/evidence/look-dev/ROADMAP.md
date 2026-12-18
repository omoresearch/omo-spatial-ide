# Look-dev roadmap: every room at hall quality (Kaviru, 18 Dec 2026)

## Where we are

- **Today, v0.14.0:** about 4.5/10 against the xQc reference (strict vision review). It is a warm night penthouse; its lamps and pendants are decoration that light nothing. The room is small, the materials are flat, and the scene has HUD toasts and labels.
- **This spike:** about 6/10. It has the right language: bright, blue low-pile carpet, linear lights, rows of desks, signs on columns.
  - It still lacks per-desk variation (every desk and chair is cloned), a strong hero vista, and a true floor-to-ceiling sense of scale.
  - Its signs are still too few.
  - Its overview floats over a photo.

## What it takes to bring every room here (ordered by look gained per day)

1. **One kit grammar, not one-off bakes.** Turn `scripts/hall/build_hall.py` into a few building blocks: floor bay, desk cluster, lounge, kitchenette, corridor and sign set.
   - The world document picks the blocks.
   - The same 45 s bake runs for any layout.
   - This is the World Director "modular build" step, aimed at offices.
2. **Instancing everywhere.** Repeated things (desks, chairs, ceiling fixtures, plants) become prototypes plus transforms.
   - The 134-desk field costs 8 draw calls, so a 1,000-desk "B2" hall is realistic on the medium tier.
3. **Light-only bake plus PBR as the default path.** Any kit or room module should keep its materials and take the baked light, rather than drawing a full-colour radiance bake unlit.
   - Reflections and glossy floors then come for free from the probe.
4. **Signs as data.** The world document carries room names; the kit places the plates (column, door and wayfinding strip).
   - The floating HUD labels and toasts go away in walk mode.
5. **Variation pass.** Per-instance tint, chair rotation, monitor-on/off and a few desk props, all driven by a seed. Everything stays instanced.
6. **Building exterior.** A facade and slab edge for the overview, plus a parallax city layer at the window. The skyline kit's depth panorama already does this.
7. **Tiers on every kit.** `world-quality.ts` already exists. Wire it to all kits and record measured fps per tier on a real Intel MacBook (this needs someone at the Mac).

Rough size: steps 1 to 4 are about 1 to 1.5 weeks for one builder; steps 5 to 7 are another week.

## How this fits "start with everything, end with only the world and agents"

- **Now:** the IDE opens editor-first (reset round 2). The world is one view.
- **Next:** each project gets a hall-quality floor generated from its world document. Desks are live terminals and agents sit at them. Signs are the room and project names.
- **End state:**
  - The world is the workspace. Signs and desks replace panels.
  - You walk to a desk to work and look across the floor to see what agents are doing.
  - The editor becomes the desk's screen, not a separate window.
- The quality tiers are what keep that end state fast enough to live in all day.
