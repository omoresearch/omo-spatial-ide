/**
 * sky:merge — style kits. A style kit is DATA: the look a room theme is drawn with.
 *
 *   - a shell: a baked interior (glTF + Cycles lightmaps + AO + an HDR reflection probe + a city panorama with
 *     depth) that fits a fixed floor size, served by the backend from `omo/kits/<kit>/` (see
 *     scripts/fetch-style-kits.cjs and style-kits.lock.json). Bigger floors fall back to the procedural shell
 *     of the same theme, so a grown world never breaks;
 *   - anchors: where the kit's desks and web wall stand. The IDE's own stations / web wall are placed there,
 *     so the tmux runtime drives the desk monitors unchanged;
 *   - a prop catalogue: CC0 glTF models by id. A decor entity names one with `prop` (world-model.ts);
 *   - lighting / post settings.
 *
 * Pure data, no THREE: the planner (world-admin-rules.ts, Hermes) reads the catalogue to pick kits and props.
 */
import type { DecorKind, Transform, WorldEntity, WorldSpec } from './world-model';
import type { RoomTheme } from './room-state';

export type StyleKitId = 'skyline-penthouse' | 'office-dusk' | 'office-lantern' | 'office-oak' | 'office-hall'; // office-next: Omo Office worlds folded in as kits; look-dev: the bright hall
export type PropCategory = 'plant' | 'seat' | 'table' | 'lamp' | 'shelf' | 'art' | 'storage';

export interface StyleKitProp {
    id: string;
    label: string;
    category: PropCategory;
    /** Words a person might use for it (planner). */
    words: readonly string[];
    /** Floor footprint half-size in metres at scale 1 (collision + placement). */
    half: { x: number; z: number };
    /** Scale the prop is drawn at by default (Poly Haven models are real size; plants are drawn a bit larger). */
    scale?: number;
    /** The decor kind used when the kit assets are not installed (and for its collision rectangle). */
    fallback: DecorKind;
}

export interface KitBlock { x: number; z: number; hx: number; hz: number }

/**
 * arrange-kit-furniture — a piece of the baked kit furniture that can MOVE (kits v3: its own glTF node, its own
 * lightmap/AO from the in-place bake, a baked contact-shadow decal; the floor is baked without it). It stands at
 * `home` until the world holds a decor entity with `kitGroup: id` (id `kit-<id>`), which then says where it is.
 * Old worlds (no such entity) keep every group at home: nothing to migrate.
 */
export interface KitGroup {
    id: string;
    label: string;
    /** Decor kind of its entity (fallback look / words). */
    decor: DecorKind;
    /** World spot it was baked at (rotation 0). */
    home: { x: number; z: number };
    /** Walking colliders, local to the group's origin (rotation 0 = as baked). */
    parts: readonly KitBlock[];
    /** Half size of everything drawn (rug, canopy), local: it must stay inside the shell's walls. */
    visual: { x: number; z: number };
    /** glTF nodes (kits v3 room.glb) and lamps.json lights that move with it. */
    nodes?: readonly string[];
    lamps?: readonly string[];
    /** Live CC0 prop it is (props.json index). */
    prop?: number;
    /** Contact-shadow decal file and its floor size (metres). */
    decal: { file: string; width: number; depth: number };
}

export interface StyleKit {
    id: StyleKitId;
    label: string;
    description: string;
    theme: RoomTheme;
    /** Floor size the baked shell fits exactly (metres). The world shell must not be larger to use it. */
    shell: { width: number; depth: number; ceiling: number };
    /** shape: where "by the window" lands (a free spot just inside the glass), in world metres. */
    windowSpot?: { x: number; z: number };
    /** promise-agent fix 2: the shell sides that are glazing (no screen hangs there; Omo puts pages on a solid wall). */
    glass?: readonly ('north' | 'south' | 'east' | 'west')[];
    /** Baked-file origin -> world: world = baked + offset (baked rooms are modelled from a corner). */
    offset: { x: number; z: number };
    /** Station anchors (world space, rotation 0 = facing -z). */
    desks: readonly Transform[];
    /** Web wall anchor and size. */
    webWall: { transform: Transform; width: number; height: number; elevation: number };
    /** Spawn point (world space). `pitch` (radians, negative = down) tilts the first view. */
    spawn: { x: number; z: number; yaw: number; pitch?: number };
    /** r2: where the walker arrives in this kit (default: spawn). */
    arrival?: { x: number; z: number; yaw: number; pitch?: number };
    /** A low lounge dais (real step-up surface for walking physics). */
    dais: { x: number; z: number; width: number; depth: number; height: number };
    /** The baked desk monitor in desk-local space (the IDE's live station screen covers it exactly). */
    deskScreen: { y: number; z: number; width: number; height: number };
    /** look7: desk-local box of one baked desk with its chair and monitor. With it, a desk that was removed or moved leaves no empty copy. */
    deskBox?: { x: number; back: number; front: number; y0: number; y1: number };
    /** Floor rectangles of the baked furniture that never moves (world space, axis aligned) — extra walking colliders. */
    blocks: readonly KitBlock[];
    /** arrange-kit-furniture — baked furniture and live plants that auto-arrange (and build mode) may move. */
    groups: readonly KitGroup[];
    /** arrange-kit-furniture — curated open layouts (group id -> spot), found offline by scripts/kit-layout-search.cjs. */
    layouts?: readonly Readonly<Record<string, Transform>>[];
    /** Free floor spots for extra decor in a kit world (world space). */
    decorSlots: readonly { x: number; z: number }[];
    /** The catalogue model a plain decor kind is drawn with in this kit (no entry: the procedural decor). */
    decorProps: Partial<Record<DecorKind, string>>;
    props: readonly StyleKitProp[];
    render: { exposure: number; bloom: { strength: number; radius: number; threshold: number }; overviewBloom: { strength: number; radius: number; threshold: number }; eye: number };
    /** office-proof: an Omo Office world (web-packed GLB + JPG lightmaps, no EXR/AO/probe). Lightmap group -> radiance scale from its web.json. */
    officeScales?: Readonly<Record<string, number>>;
    /** look-dev: a PBR hall bake (light-only lightmaps under real materials, baked probe, an instanced desk field, in-world signs). */
    hall?: HallKitSpec;
}

/** look-dev (Kaviru, xQc reference) — the bright hall's extras on top of the Office-format bake. World metres. */
export interface HallKitSpec {
    /** Instanced desk prototype (desk + chair + monitor), drawn once per transform with InstancedMesh. */
    instances: string;
    /** In-world signs (the reference uses signs, not a HUD): text on a panel at a wall/column face. */
    signs: readonly HallSign[];
}
export interface HallSign { text: string; sub?: string; x: number; y: number; z: number; rotation: number; width: number; height: number; tone: 'navy' | 'bronze' | 'white' }

const P = (id: string, label: string, category: PropCategory, words: string[], hx: number, hz: number, fallback: DecorKind, scale?: number): StyleKitProp =>
    ({ id, label, category, words, half: { x: hx, z: hz }, fallback, ...(scale !== undefined ? { scale } : {}) });

/** CC0 Poly Haven models (https://polyhaven.com/license), copied from the sky lab by scripts/fetch-style-kits.cjs. */
export const KIT_PROPS: readonly StyleKitProp[] = [
    P('pachira_aquatica_01', 'Money tree', 'plant', ['money tree', 'pachira', 'tree', 'big plant', 'tall plant'], 0.35, 0.35, 'plant', 1.4),
    P('potted_plant_01', 'Potted plant', 'plant', ['potted plant', 'plant', 'pot plant', 'house plant'], 0.3, 0.3, 'plant', 1.6),
    P('potted_plant_02', 'Leafy plant', 'plant', ['leafy plant', 'fern'], 0.3, 0.3, 'plant', 1.6),
    P('potted_plant_04', 'Small plant', 'plant', ['small plant', 'succulent', 'desk plant'], 0.15, 0.15, 'plant'),
    P('calathea_orbifolia_01', 'Calathea', 'plant', ['calathea', 'prayer plant'], 0.3, 0.3, 'plant', 1.8),
    P('sofa_02', 'Sofa', 'seat', ['sofa', 'couch', 'settee'], 1.15, 0.55, 'sofa'),
    P('mid_century_lounge_chair', 'Lounge chair', 'seat', ['lounge chair', 'eames chair', 'reading chair'], 0.6, 0.6, 'sofa'),
    P('modern_arm_chair_01', 'Armchair', 'seat', ['armchair', 'arm chair', 'easy chair'], 0.55, 0.5, 'sofa'),
    P('Ottoman_01', 'Ottoman', 'seat', ['ottoman', 'pouf', 'footstool'], 0.45, 0.35, 'rug'),
    P('bar_chair_round_01', 'Bar stool', 'seat', ['bar stool', 'stool', 'bar chair'], 0.25, 0.25, 'lamp'),
    P('dining_chair_02', 'Chair', 'seat', ['dining chair', 'chair'], 0.25, 0.3, 'lamp'),
    P('coffee_table_round_01', 'Coffee table', 'table', ['coffee table', 'round table', 'low table'], 0.55, 0.55, 'rug'),
    P('round_wooden_table_01', 'Round table', 'table', ['wooden table', 'meeting table', 'cafe table', 'table'], 0.6, 0.6, 'rug'),
    P('side_table_01', 'Side table', 'table', ['side table', 'end table'], 0.28, 0.25, 'lamp'),
    P('modern_coffee_table_01', 'Modern coffee table', 'table', ['modern coffee table', 'marble table'], 0.6, 0.4, 'rug'),
    P('metal_office_desk', 'Office desk', 'table', ['office desk', 'metal desk'], 1.0, 0.48, 'bookshelf'),
    P('desk_lamp_arm_01', 'Desk lamp', 'lamp', ['desk lamp', 'arm lamp', 'reading lamp'], 0.15, 0.15, 'lamp'),
    P('modern_ceiling_lamp_01', 'Pendant lamp', 'lamp', ['pendant', 'ceiling lamp', 'hanging lamp'], 0.2, 0.2, 'lamp'),
    P('steel_frame_shelves_03', 'Shelves', 'shelf', ['shelves', 'shelf', 'shelving', 'bookcase', 'bookshelf'], 0.5, 0.2, 'bookshelf'),
    P('book_encyclopedia_set_01', 'Book set', 'shelf', ['books', 'book set', 'encyclopedia'], 0.3, 0.12, 'bookshelf'),
    P('modern_wooden_cabinet', 'Cabinet', 'storage', ['cabinet', 'sideboard', 'credenza'], 1.2, 0.25, 'bookshelf'),
    P('brass_vase_01', 'Brass vase', 'art', ['brass vase', 'vase'], 0.1, 0.1, 'lamp'),
    P('ceramic_vase_01', 'Ceramic vase', 'art', ['ceramic vase', 'pottery'], 0.1, 0.1, 'lamp'),
    P('hanging_picture_frame_02', 'Picture', 'art', ['picture', 'painting', 'artwork', 'frame'], 0.6, 0.05, 'whiteboard'),
    P('standing_picture_frame_01', 'Standing frame', 'art', ['standing frame', 'photo frame', 'photo'], 0.15, 0.08, 'lamp')
];

export const STYLE_KITS: readonly StyleKit[] = [{
    id: 'skyline-penthouse',
    label: 'Skyline penthouse',
    description: 'A baked glass penthouse floor above the city at dusk: three desks facing the glass, a lounge, a docs wall.',
    theme: 'skyline',
    shell: { width: 18, depth: 12, ceiling: 3.4 },
    // shape: the north glass between the two window plants (x -1.8 / 3.35), clear of the dining and lounge blocks.
    windowSpot: { x: 0.8, z: -4.6 },
    // The baked floor is glazed on the north (-z) and east (+x) sides; south and west are solid walls.
    glass: ['north', 'east'],
    offset: { x: -9, z: 6 },
    // Baked desks at blender x 4.2 / 7.6 / 11.0, y 5.0 (three z -5.0) facing south: world (x - 9, z + 6).
    desks: [{ x: -4.8, z: 1, rotation: 0 }, { x: -1.4, z: 1, rotation: 0 }, { x: 2, z: 1, rotation: 0 }],
    // The baked file's `webwall_anchor` empty: glTF node (9.2, 1.55, -0.03), extras width 4 / height 2.4 on the free
    // south wall (baked x 7.2..11.2, z 0.35..2.75 Blender) -> world x 0.2, centre y 1.55, facing into the room (-z).
    webWall: { transform: { x: 0.2, z: 5.88, rotation: Math.PI }, width: 4, height: 2.4, elevation: 0.35 },
    // world-ui (2, r4/2): the desk view ~1.1 m from the middle desk's monitor. Auto-arrange keeps its 2 m clear zone and
    // scores walking from here (the kit layouts are tuned to it), so it stays.
    spawn: { x: -1.4, z: 2.0, yaw: 0, pitch: -0.2 },
    // r2 (Kaviru's Mac: "a bit stuck ... did not see computer desks much"): the walker arrived AT the spawn above, 0.02 m
    // from the desk block (W did not move you) with two of the three desks out of view. It now arrives at the back of the
    // room on the middle desk's line, 4.5 m from the screens: all three desks are in a 16:10 walk view (65 deg vertical
    // fov = 91 deg across) and the floor ahead is clear. (From 4.3 m or nearer the outer desks leave the frame.)
    // r2 bug hunt (persona E): at z 5.4 the back wall was 0.05 m behind you (S did nothing, turning round showed a black
    // wall: "feels stuck"). At z 4.9 there is 0.55 m behind and the outer screens still sit inside the view (43 of 45.5 deg).
    arrival: { x: -1.4, z: 4.9, yaw: 0, pitch: -0.12 },
    dais: { x: 6.3, z: 3.6, width: 3.2, depth: 2.4, height: 0.18 },
    // Baked EmitScreen0..2: 0.69 x 0.40 m planes at y 1.01..1.41, baked z -5.10 (world 0.9) -> desk-local z -0.1.
    deskScreen: { y: 1.21, z: -0.094, width: 0.69, height: 0.4 },
    deskBox: { x: 1.1, back: 0.6, front: 1.15, y0: -0.01, y1: 2 }, // look7: the baked desk, chair, lamp and monitor (measured; the rug and ceiling track stay out)
    // From the glTF accessor bounds (world = baked + offset). Desks themselves are IDE stations (their own footprint).
    blocks: [
        { x: 7.0, z: 4.65, hx: 1.6, hz: 1.35 },      // bar counter + stools
        { x: -8.6, z: -4.8, hx: 0.4, hz: 1.05 }      // steel shelves (west wall, north)
    ],
    // arrange-kit-furniture (kits v3): the dining set, the lounge set and the 8 live plants move. Parts are the old
    // blocks (glTF accessor bounds), now relative to the group's home.
    groups: [
        { id: 'dining', label: 'Dining set', decor: 'rug', home: { x: -4.5, z: -3.3 }, parts: [{ x: 0, z: 0, hx: 1.1, hz: 1.1 }], visual: { x: 1.9, z: 1.4 },
            nodes: ['LM_FURN__dining', 'LM_EMIT__dining'], lamps: ['DinePendLight0', 'DinePendLight1'], decal: { file: 'decal_dining.png', width: 3.1, depth: 3.1 } },
        { id: 'lounge', label: 'Lounge', decor: 'sofa', home: { x: 6.075, z: -3.005 }, parts: [
            { x: -1.785, z: -0.465, hx: 0.61, hz: 0.57 },  // lounge chair
            { x: 0.025, z: -0.345, hx: 0.55, hz: 0.55 },   // coffee table
            { x: 1.825, z: -0.435, hx: 0.57, hz: 0.48 },   // armchair
            { x: -0.075, z: 1.535, hx: 1.13, hz: 0.52 },   // sofa
            { x: -0.075, z: -1.745, hx: 0.44, hz: 0.31 },  // ottoman
            { x: 1.875, z: 1.555, hx: 0.28, hz: 0.23 }, { x: -1.775, z: 1.555, hx: 0.28, hz: 0.23 } // side tables
        ], visual: { x: 2.41, z: 2.06 }, nodes: ['LM_FURN__lounge', 'LM_EMIT__lounge'], lamps: ['FloorLamp1', 'TableLamp0', 'TableLamp1'], decal: { file: 'decal_lounge.png', width: 5.69, depth: 5.01 } },
        // visual: the leaves' measured half size in the baked scene (blender bounds), so no leaf crosses a wall or a desk.
        ...([[1, 3.35, -4.95, 'Money tree', 0.56, 0.63], [2, -7.7, -5.35, 'Potted plant', 0.81, 0.72], [3, 8.3, -0.6, 'Leafy plant', 0.71, 0.76], [4, -6.8, 1.0, 'Calathea', 0.54, 0.57],
            [5, 4.0, 1.0, 'Leafy plant', 0.76, 0.8], [6, -1.8, -4.95, 'Money tree', 0.6, 0.56], [7, 4.95, 5.45, 'Potted plant', 0.78, 0.71], [8, -8.0, 5.0, 'Calathea', 0.49, 0.41]] as const).map(([i, x, z, label, vx, vz]) =>
            ({ id: `plant-${i}`, label, decor: 'plant' as const, home: { x, z }, parts: [{ x: 0, z: 0, hx: 0.35, hz: 0.35 }], visual: { x: vx, z: vz }, prop: i, decal: { file: `decal_plant${i}.png`, width: 1.6, depth: 1.6 } }))
    ],
    // arrange-kit-furniture: curated open layouts (scripts/kit-layout-search.cjs, then checked as the full arrange of both
    // penthouse worlds). Auto-arrange tries each one that keeps the rules in the world at hand and keeps the best.
    layouts: [
        { 'dining': { x: -4.55, z: -3.05, rotation: Math.PI / 2 }, 'lounge': { x: 6.61, z: -3.04, rotation: Math.PI / 2 }, 'plant-1': { x: 2.86, z: -5.32, rotation: 0 }, 'plant-2': { x: 8.11, z: 1.52, rotation: 0 }, 'plant-3': { x: 2.06, z: -5.24, rotation: Math.PI / 2 }, 'plant-4': { x: -8.41, z: 3.12, rotation: 0 }, 'plant-5': { x: 8.1, z: 0.81, rotation: -Math.PI / 2 }, 'plant-6': { x: -1.8, z: -4.95, rotation: 0 }, 'plant-7': { x: -8.24, z: 3.83, rotation: Math.PI / 2 }, 'plant-8': { x: -6.71, z: -5.54, rotation: 0 } }
    ],
    decorSlots: [{ x: 0.2, z: -4.4 }, { x: -3.6, z: 3.9 }, { x: 3.6, z: 3.9 }, { x: -7.2, z: -2.4 }],
    decorProps: { plant: 'potted_plant_01', sofa: 'sofa_02', bookshelf: 'steel_frame_shelves_03' },
    props: KIT_PROPS,
    render: { exposure: 1, bloom: { strength: 0.22, radius: 0.35, threshold: 2.2 }, overviewBloom: { strength: 0.12, radius: 0.3, threshold: 3 }, eye: 1.5 } // world-ui (1): clamped (nothing clips to white)
    },
    // office-proof (Kaviru's ok): Harry's Omo Office `dusk-office` (worlds/dusk-office/r1 of omo-office, web-final)
    // folded in as a style kit. Office space (x east 0..20, y north 0..12, z up) -> IDE world (x = ox - 10, z = 6 - oy):
    // the baked GLB already sits in three.js axes (x, z_up, -y), so offset {x:-10, z:6} centres it.
    // Desks are the back-to-back pairs from office.json (pos/seat_eye/screens), converted the same way; the baked
    // Screen0..5 planes sit 0.178 m in front of each desk centre (desk-local z -0.178) at y 1.048, 0.6 x 0.3375 m.
    // Web wall: office (19.865, 6.6, 1.55) facing -x -> world (9.865, -0.6), centre y 1.55, 3.2 x 1.8 m.
    // Theme stays 'skyline' for the proof (no new theme gates); activeKit picks this kit by its exact 20x12 shell.
    {
        id: 'office-dusk',
        label: 'Dusk office (Omo Office)',
        description: 'Harry\'s Blender-baked dusk office (20x12 m, six desks back to back, east web wall) as an IDE style kit: shell-only stations on its physical monitors.',
        theme: 'skyline',
        shell: { width: 20, depth: 12, ceiling: 3.6 },
        glass: ['north'],
        offset: { x: -10, z: 6 },
        desks: [
            { x: -7.8, z: 1, rotation: 0 }, { x: -7.8, z: 0.2, rotation: Math.PI },
            { x: -6, z: 1, rotation: 0 }, { x: -6, z: 0.2, rotation: Math.PI },
            { x: -4.2, z: 1, rotation: 0 }, { x: -4.2, z: 0.2, rotation: Math.PI }
        ],
        webWall: { transform: { x: 9.865, z: -0.6, rotation: -Math.PI / 2 }, width: 3.2, height: 1.8, elevation: 0.65 },
        spawn: { x: -8.6, z: 4.8, yaw: -0.838, pitch: -0.05 },
        arrival: { x: -8.6, z: 4.8, yaw: -0.838, pitch: -0.05 }, // office spawn (1.4, 1.2) yaw -48 deg, converted
        dais: { x: 6.9, z: -0.44, width: 3.4, depth: 3.2, height: 0 }, // lounge rug spot (no step in the bake)
        deskScreen: { y: 1.048, z: -0.178, width: 0.6, height: 0.3375 },
        // Baked furniture that never moves (world space): meeting table, lounge sofa/chairs, nook shelves — colliders only.
        blocks: [
            { x: 0.4, z: 3, hx: 1.1, hz: 0.85 },
            { x: 5.1, z: -0.44, hx: 0.55, hz: 1.15 },
            { x: 7.1, z: 1.16, hx: 0.55, hz: 0.55 },
            { x: 7.1, z: -2.04, hx: 0.55, hz: 0.55 }
        ],
        groups: [],
        decorSlots: [{ x: -1, z: 4.5 }, { x: 4, z: -4.5 }],
        decorProps: {},
        props: KIT_PROPS,
        render: { exposure: 1, bloom: { strength: 0.18, radius: 0.35, threshold: 3 }, overviewBloom: { strength: 0.12, radius: 0.3, threshold: 3 }, eye: 1.6 },
        officeScales: { arch: 18.6562, own: 1.3164, floor: 0.4973, cc0: 15.9141, sky: 3.3438 }
    },
    // office-next (Kaviru): Harry's Omo Office `lantern-night-studio` r1 (the night rev; r2 is the "make it day" edit),
    // converted by scripts/office-kit-export.cjs --kit office-lantern. Same 20x12x3.6 floor as office-dusk, so
    // activeKit disambiguates by desk anchors. Four desks, east web wall at office y 5.5.
    {
        id: 'office-lantern',
        label: 'Lantern night studio (Omo Office)',
        description: 'Harry\'s Blender-baked lantern-night studio (20x12 m, four desks back to back, east web wall, night city sky) as an IDE style kit.',
        theme: 'skyline',
        shell: { width: 20, depth: 12, ceiling: 3.6 },
        glass: ['north'],
        offset: { x: -10, z: 6 },
        desks: [{ x: -5.9, z: 0.4, rotation: 0 }, { x: -5.9, z: -0.4, rotation: Math.PI }, { x: -4.1, z: 0.4, rotation: 0 }, { x: -4.1, z: -0.4, rotation: Math.PI }],
        webWall: { transform: { x: 9.865, z: 0.5, rotation: -Math.PI / 2 }, width: 3.2, height: 1.8, elevation: 0.65 },
        spawn: { x: -8.6, z: 4.8, yaw: -0.838, pitch: -0.05 },
        arrival: { x: -8.6, z: 4.8, yaw: -0.838, pitch: -0.05 },
        dais: { x: 5.2, z: -0.5, width: 3.4, depth: 3.2, height: 0 },
        deskScreen: { y: 1.048, z: -0.178, width: 0.6, height: 0.3375 },
        blocks: [
            { x: 5.2, z: -0.5, hx: 1.1, hz: 1.9 },
            { x: 0, z: -4.4, hx: 1.2, hz: 0.6 },
            { x: 0, z: 5.75, hx: 1.3, hz: 0.4 }
        ],
        groups: [],
        decorSlots: [{ x: -1, z: 4.5 }, { x: 4, z: -4.5 }],
        decorProps: {},
        props: KIT_PROPS,
        render: { exposure: 1, bloom: { strength: 0.18, radius: 0.35, threshold: 3 }, overviewBloom: { strength: 0.12, radius: 0.3, threshold: 3 }, eye: 1.6 },
        officeScales: { arch: 30.8438, own: 1.8486, floor: 0.7021, cc0: 28.0625, sky: 8.5 }
    },
    // office-next (Kaviru): Harry's Omo Office `oak-tide-studio` r2 ("make it night"). Its floor is 18x10x3.4, NOT the
    // 20x12 dusk/lantern shell, so it ships as its own exact-size kit (activeKit matches the floor exactly).
    {
        id: 'office-oak',
        label: 'Oak Tide studio (Omo Office)',
        description: 'Harry\'s Blender-baked oak-tide studio (18x10 m, four desks back to back, meeting table, east web wall, night sky) as an IDE style kit.',
        theme: 'skyline',
        shell: { width: 18, depth: 10, ceiling: 3.4 },
        glass: ['north'],
        offset: { x: -9, z: 5 },
        desks: [{ x: -5.9, z: 0.4, rotation: 0 }, { x: -5.9, z: -0.4, rotation: Math.PI }, { x: -4.1, z: 0.4, rotation: 0 }, { x: -4.1, z: -0.4, rotation: Math.PI }],
        webWall: { transform: { x: 8.865, z: 1, rotation: -Math.PI / 2 }, width: 3.2, height: 1.8, elevation: 0.65 },
        spawn: { x: -7.6, z: 3.8, yaw: -0.876, pitch: -0.05 },
        arrival: { x: -7.6, z: 3.8, yaw: -0.876, pitch: -0.05 },
        dais: { x: 5.2, z: 1, width: 3.4, depth: 3.2, height: 0 },
        deskScreen: { y: 1.048, z: -0.178, width: 0.6, height: 0.3375 },
        blocks: [
            { x: 0.45, z: 0.2, hx: 1.4, hz: 1.2 },
            { x: 5.2, z: 1, hx: 1.2, hz: 1.8 },
            { x: 0.5, z: -3.3, hx: 1.2, hz: 0.6 }
        ],
        groups: [],
        decorSlots: [{ x: -1, z: 4.5 }, { x: 4, z: -4.5 }],
        decorProps: {},
        props: KIT_PROPS,
        render: { exposure: 1, bloom: { strength: 0.18, radius: 0.35, threshold: 3 }, overviewBloom: { strength: 0.12, radius: 0.3, threshold: 3 }, eye: 1.6 },
        officeScales: { arch: 31.5156, own: 2.2285, floor: 0.8848, cc0: 36.9375, sky: 8.5 }
    },
    // look-dev (Kaviru, xQc reference): one bright open office floor, 36x40 m, baked in Blender/Cycles (light-only
    // lightmaps, so the IDE draws real PBR materials under the baked light, plus a baked reflection probe).
    // 140 desks: 134 are one instanced prototype (InstancedMesh, 1 draw call per material), 6 are working desks
    // (first row west of the aisle) on kit anchors with live terminals. Linear ceiling lights, in-world signs.
    // Office space (x east 0..36, y north 0..40) -> world (x = ox - 18, z = 20 - oy). Built by scripts/hall-kit-build.
    {
        id: 'office-hall',
        label: 'Bright hall (look-dev)',
        description: 'A bright open office floor at reference quality: baked linear lights, PBR materials, 140 desks (134 instanced), in-world signs; six working shell desks by the web wall.',
        theme: 'skyline',
        shell: { width: 36, depth: 40, ceiling: 4.2 },
        glass: ['north'],
        offset: { x: -18, z: 20 },
        desks: [
            { x: -2.3, z: 13.9, rotation: 0 }, { x: -2.3, z: 13.1, rotation: Math.PI },
            { x: -4.1, z: 13.9, rotation: 0 }, { x: -4.1, z: 13.1, rotation: Math.PI },
            { x: -5.9, z: 13.9, rotation: 0 }, { x: -5.9, z: 13.1, rotation: Math.PI }
        ],
        webWall: { transform: { x: -17.865, z: 13.5, rotation: Math.PI / 2 }, width: 3.2, height: 1.8, elevation: 0.65 },
        spawn: { x: 0, z: 18.4, yaw: 0, pitch: -0.04 },
        arrival: { x: 0, z: 18.4, yaw: 0, pitch: -0.04 },
        dais: { x: 0, z: -16, width: 7, depth: 4.4, height: 0 },
        deskScreen: { y: 1.048, z: -0.178, width: 0.6, height: 0.3375 },
        // Desk clusters (back-to-back rows of 7 each side of the aisle), columns, the lounge sofas and the kitchenette counter.
        blocks: [
            ...[13.5, 9.1, 4.7, 0.3, -4.1].flatMap(z => [{ x: -7.7, z, hx: 6.22, hz: 0.8 }, { x: 7.7, z, hx: 6.22, hz: 0.8 }]),
            { x: -1.75, z: 11.3, hx: 0.3, hz: 0.3 }, { x: 1.75, z: 11.3, hx: 0.3, hz: 0.3 }, { x: -1.75, z: 2.5, hx: 0.3, hz: 0.3 }, { x: 1.75, z: 2.5, hx: 0.3, hz: 0.3 },
            { x: 0, z: -17.6, hx: 0.95, hz: 0.45 }, { x: 0, z: -14.4, hx: 0.95, hz: 0.45 }, { x: 0, z: -16, hx: 0.6, hz: 0.6 },
            { x: -17.65, z: -12.5, hx: 0.36, hz: 2.5 }
        ],
        groups: [],
        decorSlots: [{ x: -16, z: 17 }, { x: 16, z: 17 }],
        decorProps: {},
        props: KIT_PROPS,
        render: { exposure: 0.78, bloom: { strength: 0.06, radius: 0.35, threshold: 3.2 }, overviewBloom: { strength: 0.06, radius: 0.3, threshold: 3 }, eye: 1.62 },
        officeScales: { arch: 20.5, own: 7.5026, floor: 6.7812, cc0: 5.2617, sky: 3.0156 },
        hall: {
            instances: 'instances.json',
            signs: [
                { text: '03', sub: 'OPEN FLOOR', x: -1.75, y: 1.95, z: 11.61, rotation: 0, width: 0.5, height: 0.62, tone: 'navy' },
                { text: 'Desks 7-140', sub: 'quiet floor', x: 1.75, y: 1.95, z: 11.61, rotation: 0, width: 0.5, height: 0.62, tone: 'white' },
                { text: 'B', sub: 'ROW B', x: -1.75, y: 1.95, z: 2.81, rotation: 0, width: 0.5, height: 0.62, tone: 'bronze' },
                { text: 'B', sub: 'ROW B', x: 1.75, y: 1.95, z: 2.81, rotation: 0, width: 0.5, height: 0.62, tone: 'bronze' },
                { text: 'Lounge  ·  Kitchenette 30 m', x: 0, y: 3.35, z: 15.2, rotation: 0, width: 2.4, height: 0.26, tone: 'white' },
                { text: 'DESKS 1-6', sub: 'live terminals', x: -17.86, y: 2.95, z: 13.5, rotation: Math.PI / 2, width: 1.5, height: 0.42, tone: 'navy' },
                { text: 'KITCHENETTE', x: -17.86, y: 2.4, z: -12.5, rotation: Math.PI / 2, width: 1.9, height: 0.32, tone: 'bronze' }
            ]
        }
    }
];

export const PROP_ID_RE = /^[A-Za-z0-9_]{1,48}$/;
/** r2: the pose the walker arrives at in a kit world (arrival, else the spawn). */
export function kitArrival(kit: StyleKit): { x: number; z: number; yaw: number; pitch: number } { const a = kit.arrival ?? kit.spawn; return { x: a.x, z: a.z, yaw: a.yaw, pitch: a.pitch ?? 0 }; }
export function styleKit(id: string | undefined): StyleKit | undefined { return STYLE_KITS.find(k => k.id === id); }
/** The kit a theme is drawn with (undefined: the theme's procedural look only). */
export function kitForTheme(theme: RoomTheme | undefined): StyleKit | undefined { return STYLE_KITS.find(k => k.theme === theme); }
export function kitProp(id: string | undefined): StyleKitProp | undefined { return KIT_PROPS.find(p => p.id === id); }
/**
 * True when the baked shell of `kit` draws this world: a closed shell of exactly the baked floor size, no rooms inside.
 * HQ floors: floor rooms (RoomEntity.floor) stand far away above the city, not inside the shell, so they do not count.
 */
export function kitShellFits(kit: StyleKit, world: Pick<WorldSpec, 'shell'> & { entities?: readonly WorldEntity[] }): boolean {
    return !world.shell.open && Math.abs(world.shell.width - kit.shell.width) < 0.01 && Math.abs(world.shell.depth - kit.shell.depth) < 0.01
        && !(world.entities ?? []).some(e => e.kind === 'room' && !e.floor);
}
/** The kit that draws this world's shell (theme kit + exact fit), if any. */
export function activeKit(world: Pick<WorldSpec, 'shell'> & { entities?: readonly WorldEntity[] }): StyleKit | undefined {
    // office-next: more than one kit may share a theme AND a floor size (office-dusk and office-lantern are both
    // 20x12 skyline), so among exact fits the kit whose desk anchors the world's stations stand on wins; with no
    // anchored stations the first exact fit keeps the proof-era behaviour.
    const fits = STYLE_KITS.filter(k => k.theme === world.shell.theme && kitShellFits(k, world));
    if (fits.length <= 1) return fits[0];
    const stations = (world.entities ?? []).filter(e => e.kind === 'station');
    let best: StyleKit | undefined, bestScore = 0;
    for (const k of fits) {
        const score = stations.filter(st => kitDeskIndex(k, st.transform) >= 0).length;
        if (score > bestScore) { best = k; bestScore = score; }
    }
    return best ?? fits[0];
}
/** Index of the kit desk anchor a transform stands on (within 5 cm, same facing), else -1. */
export function kitDeskIndex(kit: StyleKit, t: Transform): number {
    const turn = (a: number): number => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    return kit.desks.findIndex(d => Math.abs(d.x - t.x) < 0.05 && Math.abs(d.z - t.z) < 0.05 && Math.abs(turn(d.rotation) - turn(t.rotation)) < 0.01);
}
/** True when a web wall stands on the kit's web-wall anchor. */
export function onKitWebWall(kit: StyleKit, t: Transform): boolean {
    const a = kit.webWall.transform;
    return Math.abs(a.x - t.x) < 0.05 && Math.abs(a.z - t.z) < 0.05;
}
/** The catalogue prop a decor entity is drawn with in `kit`: its own `prop`, else the kit's model for its kind. */
export function decorPropFor(kit: StyleKit | undefined, e: { decor: DecorKind; prop?: string }): StyleKitProp | undefined {
    if (e.prop) return kitProp(e.prop);
    const id = kit?.decorProps[e.decor];
    return id ? kitProp(id) : undefined;
}
/** Best catalogue prop for a phrase ('a money tree', 'two armchairs'), longest word match first. */
export function propForPhrase(text: string): StyleKitProp | undefined {
    const lower = text.toLowerCase();
    let best: { prop: StyleKitProp; len: number; at: number } | undefined;
    for (const prop of KIT_PROPS) for (const w of [prop.id.toLowerCase(), ...prop.words]) {
        const at = lower.search(new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?\\b`));
        if (at >= 0 && (!best || w.length > best.len)) best = { prop, len: w.length, at };
    }
    return best?.prop;
}
/** A decor entity for a catalogue prop. */
export function propEntity(id: string, prop: StyleKitProp, transform: Transform, label?: string): WorldEntity {
    return { id, kind: 'decor', decor: prop.fallback, prop: prop.id, transform, label: label ?? prop.label, ...(prop.scale !== undefined ? { scale: prop.scale } : {}) };
}
/** Entity id of a kit group. */
export const kitGroupEntityId = (g: Pick<KitGroup, 'id'>): string => `kit-${g.id}`;
/** The kit group a decor entity moves (any kit). */
/**
 * The kit group an entity places. With `world`, only a group of the kit that draws that world counts (elsewhere the
 * entity is plain decor, drawn and colliding as its decor kind); the entity id must be kit-<group>.
 */
export function kitGroupOf(e: { kind: string; id?: string; kitGroup?: string }, world?: Pick<WorldSpec, 'shell'> & { entities?: readonly WorldEntity[] }): KitGroup | undefined {
    if (e.kind !== 'decor' || !e.kitGroup || (e.id !== undefined && e.id !== `kit-${e.kitGroup}`)) return undefined;
    const kits = world ? [activeKit(world)].filter((k): k is StyleKit => !!k) : STYLE_KITS;
    for (const k of kits) { const g = k.groups.find(x => x.id === e.kitGroup); if (g) return g; }
    return undefined;
}
/** Bounding rectangle of a group's parts, local (left/right along x, front/back along z). */
export function kitGroupRect(g: KitGroup): { left: number; right: number; front: number; back: number } {
    return { left: Math.min(...g.parts.map(p => p.x - p.hx)), right: Math.max(...g.parts.map(p => p.x + p.hx)), front: Math.min(...g.parts.map(p => p.z - p.hz)), back: Math.max(...g.parts.map(p => p.z + p.hz)) };
}
/** Where each group of `kit` stands in `world`: its entity's transform, else home. */
export function kitGroupPlaces(kit: StyleKit, world: Pick<WorldSpec, 'entities'>): Map<string, Transform> {
    const out = new Map<string, Transform>();
    for (const g of kit.groups) out.set(g.id, { x: g.home.x, z: g.home.z, rotation: 0 });
    for (const e of world.entities) { const g = e.kind === 'decor' && e.kitGroup ? kit.groups.find(x => x.id === e.kitGroup) : undefined; if (g) out.set(g.id, { ...e.transform }); }
    return out;
}
/** Walking colliders of the kit that are NOT entities: the fixed blocks plus every group still at home without an entity. */
export function kitBlocksFor(kit: StyleKit, world: Pick<WorldSpec, 'entities'>): KitBlock[] {
    const has = new Set(world.entities.flatMap(e => e.kind === 'decor' && e.kitGroup ? [e.kitGroup] : []));
    return [...kit.blocks, ...kit.groups.filter(g => !has.has(g.id)).flatMap(g => g.parts.map(p => ({ x: g.home.x + p.x, z: g.home.z + p.z, hx: p.hx, hz: p.hz })))];
}
/** The decor entity that places a kit group at `transform`. */
export function kitGroupEntity(g: KitGroup, transform: Transform): WorldEntity {
    return { id: kitGroupEntityId(g), kind: 'decor', decor: g.decor, kitGroup: g.id, label: g.label, transform: { ...transform } };
}

/** Asset URL (served by the backend StyleKitAssets contribution). */
export function kitAssetUrl(kit: StyleKitId, file: string): string { return `/omo-kits/${kit}/${file}`; }
export function propAssetUrl(kit: StyleKitId, prop: string): string { return kitAssetUrl(kit, `cc0/${prop}/${prop}.gltf`); }
