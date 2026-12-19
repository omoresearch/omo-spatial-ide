/**
 * look-dev (Kaviru, xQc reference) — the bright hall: a Blender/Cycles bake drawn with REAL PBR materials.
 *
 * Unlike the Office kits (full-colour radiance bakes drawn unlit), every lightmap here is LIGHT-ONLY (diffuse direct +
 * indirect, no albedo), so each surface keeps its own glTF material — albedo map, roughness, metalness, normal map,
 * clearcoat — and takes the baked light as irradiance (`lightMap`), with the probe's diffuse IBL removed (`patchBaked`)
 * so light is not counted twice. A baked HDR equirect probe from the middle of the floor gives the reflections: the
 * glossy aisle, desk tops and metal pick up the linear lights. Emissive light strips keep their HDR value for bloom.
 *
 * The desk field is instanced: one prototype GLB (desk + chair + monitor) and a transform list → one InstancedMesh per
 * prototype material (8 draw calls for 134 desks). Instances have no lightmap; they are lit by the probe's diffuse IBL
 * plus a soft baked contact shadow that is already in the floor lightmap (they stood in the bake scene). Signs are
 * canvas-painted panels in the world, no HUD.
 *
 * Assets install (not committed) into `omo/kits/office-hall/` via `scripts/hall-kit-install.cjs`.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js';
import type { HallSign, StyleKit } from '../common/world-style-kits';
import { kitAssetUrl } from '../common/world-style-kits';
import { load, patchBaked, bakedEnvironment } from './world-scene-skyline-baked';
import { adoptKitMaterial, look, lookOfficeSky, lookHallSign, lookSkyGain, HALL_SIGN_TONES } from './world-look';
import { qualityTier } from './world-quality';
import { lookFilePath, type WorldLookId } from './world-look-choice'; // look3

export interface LoadedHall { root: THREE.Group; env: THREE.Texture; triangles: number; ms: number; instances: number; look: WorldLookId }
/** style pass (Kaviru, 19 Dec) — an optional per-bake look (kits/office-hall/look.json). Absent = look2 exactly. */
export interface HallLook { id?: string; files?: string[]; scales?: Record<string, number>; exposure?: number; tone?: 'agx' | 'aces' | 'neutral'; skyGain?: number; ledGain?: number; ao?: boolean;
    bloom?: { strength: number; radius: number; threshold: number }; fog?: { color: string; density: number };
    grade?: { lift?: [number, number, number]; gain?: [number, number, number]; saturation?: number; contrast?: number; vignette?: number } }
interface HallPlant { id: string; pos: [number, number, number]; rot: number; s: number }

const GROUPS = ['arch', 'own', 'floor', 'cc0'] as const;
const HALL_SKY_YAW = Number((typeof localStorage !== 'undefined' && localStorage.getItem('omo.hallSkyYaw')) || -0.5);

/** Per-material look fixes on top of the glTF values (names from the Blender build). */
function tune(m: THREE.MeshStandardMaterial): void {
    const n = m.name;
    if (n === 'aisle_terrazzo') { m.roughness = 0.2; m.envMapIntensity = 0.9; }
    if (n === 'desk_top_white') { m.roughness = 0.42; m.envMapIntensity = 0.3; m.color.multiplyScalar(0.8); }
    if (n === 'carpet_blue' || n === 'rug_sand') { m.envMapIntensity = 0.15; if (m.normalScale) m.normalScale.set(0.6, 0.6); }
    if (n === 'plaster_white' || n === 'ceiling_white') m.envMapIntensity = 0.25;
    if (n === 'led_linear') { m.emissive.setRGB(1, 0.97, 0.92); m.emissiveIntensity = 2.2; m.toneMapped = true; }
    if (n === 'screen_off' || n === 'bezel') { m.roughness = 0.12; m.envMapIntensity = 0.8; }
}

export class HallKitLoader {
    private loaded?: Promise<LoadedHall>;
    private readonly gltf = new GLTFLoader();
    private readonly tex = new THREE.TextureLoader();
    private readonly exr = new EXRLoader();
    /** look3: `look` picks the bake (C = the kit root = look2; A/B = looks/<id>/, files they do not list are shared). */
    constructor(private readonly renderer: THREE.WebGLRenderer, private readonly kit: StyleKit, private readonly base = '', private readonly look: WorldLookId = 'C') {}
    private files?: string[];
    private url(file: string): string { return this.base + kitAssetUrl(this.kit.id, lookFilePath(this.look, file, this.files)); }

    shell(): Promise<LoadedHall> {
        this.loaded ??= this.build();
        this.loaded.catch(() => { this.loaded = undefined; });
        return this.loaded;
    }

    private async build(): Promise<LoadedHall> {
        const t0 = performance.now();
        const q = qualityTier(this.renderer.getContext());
        // look3: a non-default look's look.json comes first (it lists which files the look overrides). It must exist:
        // a missing A/B fails the load so the scene falls back to C rather than drawing a half look.
        const preLook = this.look === 'C' ? undefined : await fetch(this.url('look.json')).then(r => { if (!r.ok) throw new Error(`look ${this.look} not installed`); return r.json() as Promise<HallLook>; });
        this.files = preLook?.files;
        const [glb, proto, sky, probe, lmEntries, plants, instances, hallLook] = await Promise.all([
            load<{ scene: THREE.Group }>(this.gltf, this.url('office.glb')),
            load<{ scene: THREE.Group }>(this.gltf, this.url('desk_proto.glb')),
            load<THREE.Texture>(this.tex, this.url('sky.jpg')),
            load<THREE.DataTexture>(this.exr, this.url('probe.exr')),
            Promise.all(GROUPS.map(async g => [g, await load<THREE.Texture>(this.tex, this.url(`lm_${g}.jpg`))] as const)),
            fetch(this.url('plants.json')).then(r => r.ok ? r.json() as Promise<HallPlant[]> : []).catch(() => [] as HallPlant[]),
            fetch(this.url(this.kit.hall?.instances ?? 'instances.json')).then(r => r.ok ? r.json() as Promise<Array<[number, number, number]>> : []).catch(() => [] as Array<[number, number, number]>),
            preLook ? Promise.resolve(preLook) : fetch(this.url('look.json')).then(r => r.ok ? r.json() as Promise<HallLook> : undefined).catch(() => undefined) // style pass; look3
        ]);
        const scales = { ...(this.kit.officeScales ?? {}), ...(hallLook?.scales ?? {}) }; // style pass: a look's own bake carries its lightmap scales
        const LM = new Map<string, THREE.Texture>();
        for (const [g, t] of lmEntries) {
            t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.channel = 1;
            t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = q.anisotropy;
            LM.set(g, t);
        }
        sky.mapping = THREE.EquirectangularReflectionMapping; sky.colorSpace = THREE.SRGBColorSpace;
        const env = bakedEnvironment(this.renderer, probe);

        const root = new THREE.Group(); root.name = 'omo-world-shell'; root.userData.styleKit = this.kit.id; root.userData.keep = true;
        const baked = new THREE.Group(); baked.name = 'omo-kit-baked'; baked.position.set(this.kit.offset.x, 0, this.kit.offset.z); root.add(baked);
        baked.add(glb.scene);
        // Inside the walk camera's far plane (400 m): at 400 m the dome was clipped and the glass showed the flat background.
        // Turned so the city half of the panorama (u ~ 0.83) sits behind the north glass.
        const dome = new THREE.Mesh(new THREE.SphereGeometry(150, 48, 24), lookOfficeSky(sky));
        dome.name = 'omo-office-sky'; dome.raycast = () => undefined; dome.rotation.y = HALL_SKY_YAW; dome.frustumCulled = false; lookSkyGain(dome.material as THREE.Material, hallLook?.skyGain ?? 2.2); root.add(dome);

        let triangles = 0;
        const cache = new Map<string, THREE.Material>();
        const archMats = new Set<THREE.Material>();
        glb.scene.traverse(node => {
            const mesh = node as THREE.Mesh; if (!mesh.isMesh) return;
            mesh.raycast = () => undefined;
            if (/^Screen\d+$/.test(mesh.name) || mesh.name === 'WebWall') { mesh.visible = false; return; }
            const grp = ((mesh.name.match(/^LM_([A-Z0-9]+)/) || [])[1] || (mesh.parent?.name.match(/^LM_([A-Z0-9]+)/) || [])[1] || '').toLowerCase();
            if (!grp) return;
            triangles += (mesh.geometry.index?.count ?? mesh.geometry.attributes.position.count) / 3;
            const lm = LM.get(grp); if (!lm) return;
            const intensity = (scales[grp] ?? 1) * Math.PI;
            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            const out = mats.map(m0 => {
                const src = m0 as THREE.MeshStandardMaterial; const key = `${grp}/${src.name}`;
                let mm = cache.get(key) as THREE.MeshStandardMaterial | undefined;
                if (!mm) {
                    mm = src.clone(); mm.lightMap = lm; mm.lightMapIntensity = intensity; patchBaked(mm); tune(mm); if (hallLook?.ledGain && mm.name === 'led_linear') mm.emissiveIntensity *= hallLook.ledGain;
                    if (mm.map) mm.map.anisotropy = q.anisotropy;
                    if (/^glass$/i.test(src.name)) { mm.transparent = true; mm.opacity = 0; mm.depthWrite = false; }
                    adoptKitMaterial(mm, `hall-${grp}`); cache.set(key, mm);
                }
                return mm;
            });
            mesh.material = out.length === 1 ? out[0] : out;
            if (grp === 'arch') for (const m of out) archMats.add(m);
        });

        // Instanced desk field: one InstancedMesh per prototype primitive. The low tier keeps the nearer half (by z).
        const W = this.kit.shell.width, D = this.kit.shell.depth, H = this.kit.shell.ceiling;
        const keep = q.instanceShare >= 1 ? instances : [...instances].sort((a, b) => b[1] - a[1]).slice(0, Math.ceil(instances.length * q.instanceShare));
        const inst = new THREE.Group(); inst.name = 'omo-hall-instances'; baked.add(inst);
        const m4 = new THREE.Matrix4(), qn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1), pos = new THREE.Vector3();
        proto.scene.updateMatrixWorld(true);
        proto.scene.traverse(node => {
            const mesh = node as THREE.Mesh; if (!mesh.isMesh) return;
            const mat = (mesh.material as THREE.MeshStandardMaterial).clone(); tune(mat); mat.envMapIntensity = Math.max(mat.envMapIntensity, 1); adoptKitMaterial(mat, 'hall-instance');
            const im = new THREE.InstancedMesh(mesh.geometry, mat, keep.length);
            const local = mesh.matrixWorld.clone();
            keep.forEach(([ox, oy, rot], i) => {
                // Blender (x, y, z-up) → baked group (x, z_up, -y); a desk's rotation about Blender z → three.js y.
                qn.setFromAxisAngle(up, THREE.MathUtils.degToRad(rot)); pos.set(ox, 0, -oy);
                m4.compose(pos, qn, one).multiply(local); im.setMatrixAt(i, m4);
            });
            im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere(); im.raycast = () => undefined; im.name = `omo-hall-inst:${mat.name}`;
            triangles += ((mesh.geometry.index?.count ?? mesh.geometry.attributes.position.count) / 3) * keep.length;
            inst.add(im);
        });

        // Glass: the baked pane draws nothing; a faint tint + reflection layer on the north side.
        for (const mt of [look('glass.kit.tint').clone()]) { // tint only: an additive reflection layer mirrored the bright interior probe and greyed out the view
            adoptKitMaterial(mt, 'glass'); (mt as THREE.MeshStandardMaterial).opacity = 0.05;
            const pane = new THREE.Mesh(new THREE.PlaneGeometry(W, H - 0.2), mt);
            pane.position.set(W / 2, H / 2, -D - 0.055); pane.renderOrder = 20; pane.raycast = () => undefined; baked.add(pane);
        }

        // Live plants (CC0, from the skyline kit's catalogue), lit by the probe.
        const plantScenes = new Map<string, THREE.Group>();
        await Promise.all([...new Set(plants.map(p => p.id))].map(async id => {
            try {
                const g = await load<{ scene: THREE.Group }>(this.gltf, this.base + kitAssetUrl('skyline-penthouse', `cc0/${id}/${id}.gltf`));
                g.scene.traverse(n => { const m = n as THREE.Mesh; if (m.isMesh) { m.raycast = () => undefined; const mat = m.material as THREE.MeshStandardMaterial; if (mat) { mat.envMapIntensity = 0.9; adoptKitMaterial(mat, 'hall-plant'); } } });
                plantScenes.set(id, g.scene);
            } catch { /* a missing plant: the room still draws */ }
        }));
        for (const p of plants) {
            const src = plantScenes.get(p.id); if (!src) continue;
            const o = src.clone(true); o.position.set(p.pos[0], p.pos[2], -p.pos[1]); o.rotation.y = THREE.MathUtils.degToRad(p.rot); o.scale.setScalar(p.s || 1);
            o.traverse(n => { n.raycast = () => undefined; }); baked.add(o);
        }

        // In-world signs (world space).
        for (const s of this.kit.hall?.signs ?? []) root.add(buildSign(s));

        // Overview dollhouse cut, like the other kits.
        const cut = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1e4); root.userData.cutPlane = cut;
        const wallCut = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1e4); root.userData.wallCutPlane = wallCut;
        root.traverse(n => {
            const m = (n as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined; if (!m || n === dome) return;
            for (const mt of Array.isArray(m) ? m : [m]) mt.clippingPlanes = [archMats.has(mt) ? wallCut : cut];
        });
        root.userData.quality = q.tier; root.userData.instances = keep.length; root.userData.hallLook = hallLook; // style pass
        root.userData.worldLook = this.look; // look3
        return { root, env, triangles: Math.round(triangles), ms: Math.round(performance.now() - t0), instances: keep.length, look: this.look };
    }
}

/** A painted wall/column sign: big number or word, small caption, thin edge, at its world pose (palette + material: world-look). */
export function buildSign(s: HallSign): THREE.Mesh {
    const px = 512, w = Math.round(px * Math.min(4, s.width / s.height)), h = px;
    const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d')!;
    const t = HALL_SIGN_TONES[s.tone];
    g.fillStyle = t.bg; g.fillRect(0, 0, w, h);
    g.fillStyle = t.edge; g.fillRect(0, h - 10, w, 10);
    g.fillStyle = t.fg; g.textAlign = 'center'; g.textBaseline = 'middle';
    const big = s.sub ? h * 0.5 : h * 0.52;
    g.font = `600 ${Math.round(big)}px Inter, "Helvetica Neue", Arial, sans-serif`;
    let size = big; while (g.measureText(s.text).width > w * 0.88 && size > 20) { size -= 8; g.font = `600 ${Math.round(size)}px Inter, "Helvetica Neue", Arial, sans-serif`; }
    g.fillText(s.text, w / 2, s.sub ? h * 0.42 : h * 0.5);
    if (s.sub) { g.fillStyle = t.sub; g.font = `500 ${Math.round(h * 0.11)}px Inter, "Helvetica Neue", Arial, sans-serif`; g.fillText(s.sub.toUpperCase(), w / 2, h * 0.8); }
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(s.width, s.height), lookHallSign(tex));
    mesh.position.set(s.x, s.y, s.z); mesh.rotation.y = s.rotation; mesh.name = `omo-hall-sign:${s.text}`; mesh.raycast = () => undefined;
    mesh.userData.ownsMap = true; mesh.userData.sign = s.text;
    return mesh;
}

const TEX_SLOTS = ['map', 'lightMap', 'emissiveMap', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'alphaMap', 'clearcoatNormalMap'] as const;
/**
 * look3 review — free everything one hall load created: its cloned materials (tagged lookShared, which disposeTree skips
 * on purpose for real shared recipes), every texture slot on them, geometry and instance buffers. Plants too: each hall
 * load fetches its own copy of the CC0 plant models (its own GLTFLoader), so nothing in the root is shared.
 */
export function freeHallLook(root: THREE.Object3D): void {
    const mats = new Set<THREE.Material>(), tex = new Set<THREE.Texture>(), geos = new Set<THREE.BufferGeometry>();
    root.traverse(n => {
        const m = n as THREE.Mesh; if (!m.isMesh) return;
        const list = (Array.isArray(m.material) ? m.material : [m.material]) as THREE.Material[];
        geos.add(m.geometry); if ((m as THREE.InstancedMesh).isInstancedMesh) (m as THREE.InstancedMesh).dispose();
        for (const x of list) { if (!x) continue; mats.add(x); for (const k of TEX_SLOTS) { const t = (x as unknown as Record<string, THREE.Texture | null | undefined>)[k]; if (t && (t as THREE.Texture).isTexture) tex.add(t); } }
    });
    for (const g of geos) g.dispose(); for (const t of tex) t.dispose(); for (const m of mats) m.dispose();
}
/** look3 review — the baked probe is a PMREM render target's texture: disposing only the texture leaves the target alive. */
export function freeHallEnv(env: THREE.Texture): void { const rt = (env as THREE.Texture & { renderTarget?: { dispose(): void } | null }).renderTarget; if (rt) rt.dispose(); else env.dispose(); }
