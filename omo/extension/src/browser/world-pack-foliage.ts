/**
 * r2 (Kaviru's Mac: "it feels laggy") — generated-world foliage draws as a cutout, never blended.
 *
 * Kyoto's tree_small_02 ships its 483k-triangle leaf mesh as alphaMode BLEND + double-sided. three.js then draws it
 * in the transparent pass (sorted, no depth write, back faces and front faces in two passes), and on the Intel MacBook
 * (Radeon 5500M, Retina) walking in Kyoto ran at 20 fps with 217 ms frames. The same leaves as an alpha-tested cutout
 * look the same at walking distance and ran at 58.5 fps (probe: baseline/kyoto-ablation, 11 Dec 2026).
 *
 * Only textured plant materials are changed (a leaf atlas whose alpha is the leaf shape). Glass, flames and
 * see-through panels inside the baked room keep their blend.
 */
import type * as THREE from 'three';

/** Alpha below this is cut (the glTF default alphaCutoff, the same as the MASK plants in the packs). */
export const FOLIAGE_ALPHA_CUTOFF = 0.5;

/** Turn a blended, textured plant material into an opaque cutout. Returns true when it changed the material. */
export function foliageCutout(m: THREE.Material): boolean {
    const mat = m as THREE.MeshStandardMaterial;
    if (!mat.transparent || !mat.map) return false;
    if (mat.opacity < 1) return false; // a really see-through material (tinted glass), not a leaf atlas
    mat.transparent = false;
    mat.depthWrite = true;
    mat.alphaTest = FOLIAGE_ALPHA_CUTOFF; // exactly the variant measured on the Intel Mac (no alpha-to-coverage)
    mat.needsUpdate = true;
    return true;
}

/**
 * r2 bug hunt (persona E: Lighthouse walk 35-38 fps on a slower laptop CPU, ~30% of the frame in three.js program look-ups
 * of the transmission pass). One transmission material makes three.js draw the whole opaque scene a second time into a
 * texture every frame. The packs use it on 3 small parts (Kyoto ShojiPaper, lighthouse lantern glass + brass). Draw them
 * without transmission: glass stays see-through (plain blend), paper and brass stay opaque. Returns true when changed.
 */
export function noTransmission(m: THREE.Material): boolean {
    const mat = m as THREE.MeshPhysicalMaterial;
    if (!mat.isMeshPhysicalMaterial || !(mat.transmission > 0)) return false;
    mat.transmission = 0;
    if (mat.transparent) { mat.opacity = Math.min(mat.opacity, 0.35); mat.depthWrite = false; }
    mat.needsUpdate = true;
    return true;
}
