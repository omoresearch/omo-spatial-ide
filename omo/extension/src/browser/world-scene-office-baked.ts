/**
 * office-proof — Harry's Omo Office `dusk-office` drawn inside the IDE as a style kit.
 *
 * The Office bake differs from the skyline kit in the ways that matter here, so it gets its own loader beside
 * `world-scene-skyline-baked.ts` (same shell contract: a Group in WORLD space, an env texture, triangles + load ms):
 *   - lightmaps are web JPGs, not EXRs, and there is no AO map or HDR probe: the JPG is the full-colour Cycles
 *     radiance bake (albedo x light), drawn exactly as Office's own viewer draws it (white x lightmap at the
 *     recorded per-group scale; CC0 groups keep their model map under the light) — see `lookOfficeBaked`;
 *   - the environment is the world's equirect sky JPG (PMREM + a backdrop dome), not a baked probe;
 *   - the GLB's own Screen0..5 / WebWall planes are hidden: the IDE's live station screens and web wall stand on
 *     the kit anchors over the baked monitors, so tmux desks drive the physical monitors unchanged;
 *   - live plants come from the world's plants list (Office draws them as live CC0 models too). For the proof they
 *     load from the skyline kit's installed CC0 catalogue; a real kit export bundles them into the office kit.
 * Assets are installed (not committed) into `omo/kits/office-dusk/` by `scripts/office-kit-export.cjs`.
 * If any asset is missing the load rejects and the procedural shell stays, like the skyline kit.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { StyleKit, StyleKitId } from '../common/world-style-kits';
import { kitAssetUrl } from '../common/world-style-kits';
import { load } from './world-scene-skyline-baked';
import { adoptKitMaterial, look, lookOfficeBaked, lookOfficeSky } from './world-look';

interface LoadedOfficeKit { root: THREE.Group; env: THREE.Texture; triangles: number; ms: number }
interface OfficePlant { id: string; pos: [number, number, number]; rot: number; s: number }

const GROUPS = ['arch', 'own', 'floor', 'cc0'] as const;

export class OfficeKitLoader {
    private loaded?: Promise<LoadedOfficeKit>;
    private readonly gltf = new GLTFLoader();
    private readonly tex = new THREE.TextureLoader();
    constructor(private readonly renderer: THREE.WebGLRenderer, private readonly kit: StyleKit, private readonly base = '') {}
    get id(): StyleKitId { return this.kit.id; }
    private url(file: string): string { return this.base + kitAssetUrl(this.kit.id, file); }

    shell(): Promise<LoadedOfficeKit> {
        this.loaded ??= this.build();
        this.loaded.catch(() => { this.loaded = undefined; });
        return this.loaded;
    }

    private async build(): Promise<LoadedOfficeKit> {
        const t0 = performance.now();
        const scales = this.kit.officeScales ?? {};
        const [glb, sky, lmEntries, plants] = await Promise.all([
            load<{ scene: THREE.Group }>(this.gltf, this.url('office.glb')),
            load<THREE.Texture>(this.tex, this.url('sky.jpg')),
            Promise.all(GROUPS.map(async g => [g, await load<THREE.Texture>(this.tex, this.url(`lm_${g}.jpg`))] as const)),
            fetch(this.url('plants.json')).then(r => r.ok ? r.json() as Promise<OfficePlant[]> : []).catch(() => [] as OfficePlant[])
        ]);
        // office viewer: JPEG rows are top-down = glTF UV v (no flip), decoded to linear by the GPU.
        const LM = new Map<string, THREE.Texture>();
        for (const [g, t] of lmEntries) {
            t.colorSpace = THREE.SRGBColorSpace; t.flipY = false;
            t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8;
            LM.set(g, t);
        }
        sky.mapping = THREE.EquirectangularReflectionMapping; sky.colorSpace = THREE.SRGBColorSpace;
        const pmrem = new THREE.PMREMGenerator(this.renderer);
        const env = pmrem.fromEquirectangular(sky).texture; pmrem.dispose();

        const root = new THREE.Group(); root.name = 'omo-world-shell'; root.userData.styleKit = this.kit.id; root.userData.keep = true;
        const baked = new THREE.Group(); baked.name = 'omo-kit-baked';
        baked.position.set(this.kit.offset.x, 0, this.kit.offset.z); root.add(baked);
        const room = glb.scene; baked.add(room);

        // Sky dome seen through the glass (world space, centred on the room).
        const dome = new THREE.Mesh(new THREE.SphereGeometry(80, 32, 16), lookOfficeSky(sky));
        dome.name = 'omo-office-sky'; dome.raycast = () => undefined; root.add(dome);

        let triangles = 0;
        const cache = new Map<string, THREE.Material>();
        const archMats = new Set<THREE.Material>();
        room.traverse(node => {
            const mesh = node as THREE.Mesh; if (!mesh.isMesh) return;
            mesh.raycast = () => undefined; // the IDE entities own interaction and walking collision
            if (/^Screen\d+$/.test(mesh.name) || mesh.name === 'WebWall') { mesh.visible = false; return; }
            const grp = (mesh.name.match(/^LM_([A-Z0-9]+)/) || [])[1];
            if (!grp) return;
            triangles += (mesh.geometry.index?.count ?? mesh.geometry.attributes.position.count) / 3;
            const lm0 = LM.get(grp.toLowerCase()); if (!lm0) return;
            const ch = mesh.geometry.attributes.uv1 ? 1 : 0;
            const lm = ch === lm0.channel ? lm0 : (() => { const t = lm0.clone(); t.channel = ch; t.needsUpdate = true; return t; })();
            const intensity = (scales[grp.toLowerCase()] ?? 1) * Math.PI;
            const shared = grp === 'CC0';
            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            const out = mats.map(m0 => {
                const key = `${grp}/${(m0 as THREE.MeshStandardMaterial).name}`;
                let mm = cache.get(key);
                if (!mm) {
                    mm = lookOfficeBaked(m0 as THREE.MeshStandardMaterial, lm, intensity, shared);
                    if (/glass/i.test((m0 as THREE.MeshStandardMaterial).name)) { { const b = mm as { transparent: boolean; opacity: number; depthWrite: boolean }; b.transparent = true; b.opacity = 0; b.depthWrite = false; } }
                    cache.set(key, mm);
                }
                return mm;
            });
            mesh.material = out.length === 1 ? out[0] : out;
            if (grp === 'ARCH') for (const m of out) archMats.add(m);
        });

        // North glass pane (the baked glass draws nothing, as in Office's viewer): a faint tint + reflection layer.
        const W = this.kit.shell.width, D = this.kit.shell.depth, H = this.kit.shell.ceiling;
        for (const mt of [look('glass.kit.tint').clone(), look('glass.kit.reflect').clone()]) { // own copies: they get the kit's clipping plane
            adoptKitMaterial(mt, 'glass');
            const pane = new THREE.Mesh(new THREE.PlaneGeometry(W, H - 0.17), mt);
            pane.position.set(W / 2, H / 2, -D - 0.055); pane.renderOrder = 20; pane.raycast = () => undefined;
            baked.add(pane);
        }

        // Live plants (Office positions are Blender x east / y north / z up; the baked group is already three.js axes).
        const plantScenes = new Map<string, THREE.Group>();
        await Promise.all([...new Set(plants.map(p => p.id))].map(async id => {
            try {
                const g = await load<{ scene: THREE.Group }>(this.gltf, this.base + kitAssetUrl('skyline-penthouse', `cc0/${id}/${id}.gltf`));
                g.scene.traverse(n => { const m = n as THREE.Mesh; if (m.isMesh) { m.raycast = () => undefined; const mat = m.material as THREE.MeshStandardMaterial; if (mat) { mat.envMapIntensity = 0.6; adoptKitMaterial(mat, 'office-plant'); } } });
                plantScenes.set(id, g.scene);
            } catch { /* a missing plant model: the room still draws */ }
        }));
        for (const p of plants) {
            const src = plantScenes.get(p.id); if (!src) continue;
            const o = src.clone(true);
            o.position.set(p.pos[0], p.pos[2], -p.pos[1]); o.rotation.y = THREE.MathUtils.degToRad(p.rot); o.scale.setScalar(p.s || 1);
            o.traverse(n => { n.raycast = () => undefined; });
            baked.add(o);
        }

        // Overview dollhouse cut, as the skyline kit: one clipping plane per material class on userData.
        const cut = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1e4); root.userData.cutPlane = cut;
        const wallCut = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1e4); root.userData.wallCutPlane = wallCut;
        baked.traverse(n => {
            const m = (n as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined; if (!m) return;
            for (const mt of Array.isArray(m) ? m : [m]) mt.clippingPlanes = [archMats.has(mt) ? wallCut : cut];
        });
        return { root, env, triangles: Math.round(triangles), ms: Math.round(performance.now() - t0) };
    }
}
