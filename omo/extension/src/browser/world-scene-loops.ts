/**
 * open loops v1 — the door sign of a room shows that room's ONE most important open loop.
 *
 * The plaque above the main doorway (world-scene-rooms.ts) is repainted in place: the room name stays the headline, a
 * small dot and one calm line say the loop state and which card it is. No new HUD, no flashing, no red: the colours are
 * the world look's own muted accents. Repaints only when the words change (viewKey).
 */
import * as THREE from 'three';
import { BEACON_INK, INK, LOOK_TYPE, LOOP_INK as INKS, beaconMaterial, plateCanvas } from './world-look';
import type { AreaView, LoopState } from '../common/open-loops';

/** Calm state accents (the plate's own brass for "needs you"; nothing alarm-red). */
export const LOOP_INK: Record<LoopState, string> = { 'needs-you': INKS.needsYou, blocked: INKS.blocked, 'done-check': INKS.doneCheck, working: INKS.working, quiet: INKS.quiet };

/**
 * Paint a sign: the room name on top; below it a full-width band in the state's calm accent carrying the state word and
 * the card title. The band is what reads from the overview (colour at a distance), the words read from the door.
 */
export function paintLoopSign(name: string, view: AreaView | undefined, width = 1024, height = 224): THREE.CanvasTexture | undefined {
    const p = plateCanvas(width, height); if (!p) return undefined;
    const { c, texture } = p, r = height * 0.16;
    const spacing = (px: number): void => { (c as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = `${px}px`; };
    c.fillStyle = INK.plate; c.beginPath(); c.roundRect?.(6, 6, width - 12, height - 12, r); c.fill();
    c.strokeStyle = INK.plateEdge; c.lineWidth = 4; c.beginPath(); c.roundRect?.(20, 20, width - 40, height - 40, r * 0.7); c.stroke();
    c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = INK.plateText;
    if (!view) { spacing(Math.round(height * 0.04)); c.font = `500 ${Math.round(height * 0.36)}px ${LOOK_TYPE.sans}`; c.fillText(name.toUpperCase(), width / 2, height / 2 + 4, width - 120); return texture; }
    spacing(Math.round(height * 0.03)); c.font = `500 ${Math.round(height * 0.22)}px ${LOOK_TYPE.sans}`; c.fillText(name.toUpperCase(), width / 2, height * 0.3, width - 120);
    // the band: inset inside the brass rule, bottom half
    // a greyed sign (no heartbeat, or the source stopped answering) drops its colour: it must never look live
    const bx = 34, by = height * 0.5, bw = width - 68, bh = height * 0.36, accent = view.grey ? INKS.stale : LOOP_INK[view.state];
    c.save(); c.globalAlpha = view.state === 'quiet' ? 0.35 : view.grey ? 0.6 : 0.92; c.fillStyle = accent; c.beginPath(); c.roundRect?.(bx, by, bw, bh, bh * 0.3); c.fill(); c.restore();
    spacing(0); c.fillStyle = view.state === 'quiet' ? INK.plateSub : INK.plate;
    // the state word (+ a stale note) and, unless the room is shared, the loop title
    const word = view.word.toUpperCase(), sep = '  ·  ';
    c.font = `700 ${Math.round(height * 0.16)}px ${LOOK_TYPE.sans}`; const ww = c.measureText(word).width;
    c.font = `500 ${Math.round(height * 0.15)}px ${LOOK_TYPE.sans}`;
    let t = view.title; while (t && ww + c.measureText(sep + t).width > bw - 60) t = t.length > 6 ? `${t.slice(0, -2).trimEnd()}…` : '';
    const total = ww + (t ? c.measureText(sep + t).width : 0); let x = (width - total) / 2; const y = by + bh / 2 + 2;
    c.textAlign = 'left'; c.font = `700 ${Math.round(height * 0.16)}px ${LOOK_TYPE.sans}`; c.fillText(word, x, y); x += ww;
    if (t) { c.font = `500 ${Math.round(height * 0.15)}px ${LOOK_TYPE.sans}`; c.fillText(sep + t, x, y); }
    return texture;
}

/** Swap the two big faces' map of a room sign mesh (material slots 4 and 5); the old map is disposed. */
export function repaintSign(sign: THREE.Mesh, map: THREE.Texture | undefined): boolean {
    const mats = sign.material as Array<THREE.Material & { map: THREE.Texture | null }>; if (!Array.isArray(mats) || mats.length < 6 || !map) return false;
    const face = mats[4], old = face.map; face.map = map; face.needsUpdate = true;
    if (mats[5] !== face) { mats[5].map = map; mats[5].needsUpdate = true; }
    if (old && old !== map) old.dispose();
    return true;
}

/**
 * look7 (known gap of open loops v1: "which room needs me?" could not be answered from the overview): a soft, still
 * column of light over each room that needs you. Seen from the overview only; no motion, no red, never over a greyed
 * (stale) sign. One small open cylinder per room, faded to nothing at the top.
 */
export const BEACON_HEIGHT = 12;
export function wantsBeacon(view: Pick<AreaView, 'state' | 'grey'> | undefined): boolean { return !!view && view.state === 'needs-you' && !view.grey; }
export function buildBeacon(width: number, depth: number): THREE.Mesh {
    const radius = 0.55; // slim: a wide pale column fogged the desk under it
    const geometry = new THREE.CylinderGeometry(radius, radius, BEACON_HEIGHT, 28, 1, true);
    const color = new THREE.Color(BEACON_INK), at = geometry.getAttribute('position'), rgba = new Float32Array(at.count * 4);
    for (let i = 0; i < at.count; i++) { color.toArray(rgba, i * 4); rgba[i * 4 + 3] = at.getY(i) > 0 ? 0 : 0.95; }
    geometry.setAttribute('color', new THREE.BufferAttribute(rgba, 4));
    const mesh = new THREE.Mesh(geometry, beaconMaterial());
    mesh.name = 'loop-beacon'; mesh.position.set(-width / 2 + 1, BEACON_HEIGHT / 2, -depth / 2 + 1); /* back corner, clear of the desk and the sign */ mesh.renderOrder = 5; mesh.raycast = () => undefined; // never catches a click
    return mesh;
}
