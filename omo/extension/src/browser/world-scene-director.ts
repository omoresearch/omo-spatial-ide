/**
 * World Director — draws a generated world pack (common/world-pack.ts) in the IDE: the baked glTF with its Cycles
 * lightmaps + AO (any number of groups), the HDR probe as the environment, the vista panorama with depth as the
 * parallax backdrop, live plants (shared glTF clones), lamps and glass panes. Served read-only from
 * /omo-kits/worlds/<id>/ (node/style-kit-assets.ts generic kit route). Meshopt-compressed GLBs are decoded.
 *
 * The baked meshes never take clicks or sightlines (the IDE desks and web walls own interaction); walking collision
 * comes from packBlocks() (walls with door gaps + big props), not from the meshes.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { WorkerExrLoader } from './world-exr'; // r6: EXR decodes in a worker
import { worldLoadGate } from './world-load-gate'; // r6: editor first, world after
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { WorldPack } from '../common/world-pack';
import { packArrival, packBlocks, packOffset, worldPackUrl } from '../common/world-pack';
import { bakedEnvironment, bakedMaterial, load } from './world-scene-skyline-baked';
import type { KitTextures } from './world-scene-skyline-baked';
import { adoptKitMaterial, look, lookCityBackdrop, prepareCityTextures } from './world-look';
import { foliageCutout, noTransmission } from './world-pack-foliage'; // r2: blended leaves -> cutout (Intel Mac Kyoto 20 -> 58 fps)

export interface LoadedPack {
    pack: WorldPack;
    root: THREE.Group;
    env: THREE.Texture;
    blocks: ReturnType<typeof packBlocks>;
    /** IDE-space spawn (x, z, yaw radians). */
    spawn: { x: number; z: number; yaw: number; pitch: number };
    triangles: number;
    /** r2: blended plant materials drawn as cutouts. */
    cutouts: number;
    ms: number;
}
interface PackProp { id: string; url: string; matrix_blender: number[][]; part?: string | null }
interface PackLamp { pos: [number, number, number]; color: [number, number, number]; intensity: number; distance: number }

/** Blender (x, y, z-up) -> three (x, z, -y), in pack space (before the centring offset). */
const b2t = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, z, -y);

export class DirectorPackLoader {
    private loaded?: Promise<LoadedPack>;
    private readonly gltf = new GLTFLoader();
    private readonly exr = new WorkerExrLoader();
    private readonly tex = new THREE.TextureLoader();
    constructor(private readonly renderer: THREE.WebGLRenderer, readonly id: string, private readonly base = '') {
        this.gltf.setMeshoptDecoder(MeshoptDecoder);
    }
    private url(file: string): string { return this.base + worldPackUrl(this.id, file); }

    pack(): Promise<LoadedPack> {
        this.loaded ??= this.build();
        this.loaded.catch(() => { this.loaded = undefined; });
        return this.loaded;
    }

    private async build(): Promise<LoadedPack> {
        await worldLoadGate.whenOpen(); // r6: editor first, world after
        const t0 = performance.now();
        const pack = await fetch(this.url('pack.json')).then(r => { if (!r.ok) throw new Error(`world pack ${this.id}: ${r.status}`); return r.json() as Promise<WorldPack>; });
        const groups = pack.groups;
        const [glb, probe, vista, vistaD, lms, aos] = await Promise.all([
            load<{ scene: THREE.Group }>(this.gltf, this.url('room.glb')),
            load<THREE.DataTexture>(this.exr, this.url('probe.exr')),
            load<THREE.Texture>(this.tex, this.url('vista.jpg')), load<THREE.Texture>(this.tex, this.url('vista_depth.png')),
            Promise.all(groups.map(g => load<THREE.DataTexture>(this.exr, this.url(`lm_${g.toLowerCase()}.exr`)))),
            Promise.all(groups.map(g => load<THREE.Texture>(this.tex, this.url(`ao_${g.toLowerCase()}.png`))))
        ]);
        const [lamps, props] = await Promise.all([
            fetch(this.url('lamps.json')).then(r => r.ok ? r.json() as Promise<PackLamp[]> : []).catch(() => [] as PackLamp[]),
            fetch(this.url('props.json')).then(r => r.ok ? r.json() as Promise<PackProp[]> : []).catch(() => [] as PackProp[])
        ]);
        const maps: KitTextures = { lm: {}, ao: {} };
        groups.forEach((g, i) => {
            const l = lms[i], a = aos[i];
            l.channel = 1; l.repeat.set(1, -1); l.offset.set(0, 1); l.anisotropy = 4; l.colorSpace = THREE.LinearSRGBColorSpace; l.needsUpdate = true;
            a.channel = 1; a.flipY = false; a.colorSpace = THREE.NoColorSpace; a.needsUpdate = true;
            maps.lm['LM_' + g] = l; maps.ao['LM_' + g] = a;
        });
        const env = bakedEnvironment(this.renderer, probe);
        prepareCityTextures(vista, vistaD);
        const { cx, cy } = packOffset(pack);
        const expo = pack.view?.expo ?? 1;

        const root = new THREE.Group(); root.name = 'omo-world-pack'; root.userData.worldPack = pack.id; root.userData.keep = true;
        const baked = new THREE.Group(); baked.name = 'omo-pack-baked'; baked.position.set(-cx, 0, cy); root.add(baked);
        const room = glb.scene; baked.add(room);
        const pc = b2t(pack.panoCentre[0], pack.panoCentre[1], pack.panoCentre[2]).add(new THREE.Vector3(-cx, 0, cy));
        const backdrop = lookCityBackdrop(vista, vistaD, pc);
        const bu = (backdrop.material as THREE.ShaderMaterial).uniforms;
        bu.haze.value = 0; bu.horizon.value = 2; bu.gain.value = pack.view?.vistaexp ?? 1;
        backdrop.name = 'omo-pack-backdrop'; root.add(backdrop);

        const cut = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1e4); root.userData.packCut = cut; root.userData.packCeiling = pack.ceiling;
        const cache = new Map<string, THREE.Material>();
        let cutouts = 0; // r2: plant cutouts + materials drawn without transmission (declared before the room loop uses it)
        let triangles = 0;
        room.traverse(node => {
            const mesh = node as THREE.Mesh; if (!mesh.isMesh) return;
            let g: THREE.Object3D | null = mesh; while (g && !/^LM_/.test(g.name)) g = g.parent;
            const grp = g ? g.name.replace(/\.\d+$/, '') : '';
            triangles += (mesh.geometry.index?.count ?? mesh.geometry.attributes.position.count) / 3;
            mesh.castShadow = false; mesh.receiveShadow = false; mesh.raycast = () => undefined; mesh.userData.sharedGeometry = true;
            const m0 = mesh.material as THREE.MeshStandardMaterial;
            const key = `${grp}/${m0.name}`;
            if (!cache.has(key)) {
                const m = bakedMaterial(m0, grp, maps);
                if (m.lightMap) m.lightMapIntensity *= expo;
                m.envMap = env; m.envMapIntensity = /Wall|Ceiling/.test(m.name) ? 0.25 : 0.6;
                if (/^Emit/.test(m.name)) m.emissiveIntensity = /Cove/.test(m.name) ? 1.2 : 2.0;
                m.clippingPlanes = [cut];
                if (noTransmission(m)) cutouts++; // r2: no second scene pass for 3 small glass/paper parts
                cache.set(key, m);
            }
            mesh.material = cache.get(key)!;
        });
        for (const L of lamps) {
            const pl = new THREE.PointLight(new THREE.Color(...L.color), L.intensity * 0.8, L.distance, 2);
            pl.position.set(...L.pos); baked.add(pl);
        }
        const tint = look('glass.kit.tint').clone(); adoptKitMaterial(tint, 'glass'); tint.userData.look = 'glass.kit.tint'; tint.clippingPlanes = [cut];
        for (const g of pack.glass) {
            const L = g.hi - g.lo, mid = (g.lo + g.hi) / 2;
            const p = new THREE.Mesh(new THREE.PlaneGeometry(L, g.h), tint);
            if (g.axis === 'x') p.position.copy(b2t(mid, g.at, g.h / 2)); else { p.position.copy(b2t(g.at, mid, g.h / 2)); p.rotation.y = Math.PI / 2; }
            p.renderOrder = 20; p.raycast = () => undefined; baked.add(p);
        }
        // live plants: one glTF per url, cloned; Blender world matrix -> three: C * M * C^-1
        const urls = [...new Set(props.map(p => p.url))];
        const scenes = new Map(await Promise.all(urls.map(async u => [u, await load<{ scene: THREE.Group }>(this.gltf, this.url(u)).then(s => s.scene, () => undefined)] as const)));
        const C = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1), Ci = C.clone().invert();
        for (const p of props) {
            const src = scenes.get(p.url); if (!src) continue;
            const o = src.clone(true);
            if (p.part) { const keep = new Set<THREE.Object3D>(); o.traverse(c => { if (c.name && c.name.startsWith(p.part!)) c.traverse(d => keep.add(d)); }); if (keep.size) o.traverse(c => { if ((c as THREE.Mesh).isMesh && !keep.has(c)) c.visible = false; }); }
            const r = p.matrix_blender, Mb = new THREE.Matrix4().set(...(r[0] as [number, number, number, number]), ...(r[1] as [number, number, number, number]), ...(r[2] as [number, number, number, number]), ...(r[3] as [number, number, number, number]));
            o.matrixAutoUpdate = false; o.matrix.copy(C.clone().multiply(Mb).multiply(Ci));
            o.traverse(n => { n.raycast = () => undefined; const mm = n as THREE.Mesh; if (mm.isMesh) { mm.userData.sharedGeometry = true; const mt = adoptKitMaterial((mm.material as THREE.Material).clone(), 'pack-plant'); if (foliageCutout(mt) || noTransmission(mt)) cutouts++; mt.clippingPlanes = [cut]; mm.material = mt; } });
            baked.add(o);
        }
        // r2: arrive where the desks are in real sight (the pack's own spawn is the entrance hall facing a wall)
        const a = packArrival(pack);
        const spawn = { x: a.x, z: a.z, yaw: a.yaw, pitch: -0.08 };
        return { pack, root, env, blocks: packBlocks(pack), spawn, triangles: Math.round(triangles), cutouts, ms: Math.round(performance.now() - t0) };
    }
}
