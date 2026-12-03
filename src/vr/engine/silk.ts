/**
 * Silk for walking through: the entrance draws silk in screen pixels, which
 * shimmers in a headset as you move. Here strands have a real width in
 * metres (a few mm: thicker than real silk, which would be invisible), with
 * the same hairline-core-plus-faint-glow recipe.
 */
import * as THREE from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";

const SILK = 0xece6d9;

function mat(width: number, opacity: number) {
  const m = new LineMaterial({
    color: SILK,
    linewidth: width,
    worldUnits: true,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  m.resolution.set(2048, 2048);
  return m;
}

/** Strands as pairs of points [ax,ay,az,bx,by,bz, …]. Returns the group and a disposer. */
export function strands(positions: number[], core = 0.45, glow = 0.05, width = 0.0035) {
  const geo = new LineSegmentsGeometry().setPositions(positions);
  const mCore = mat(width, core);
  const mGlow = mat(width * 5, glow);
  const g = new THREE.Group();
  const a = new LineSegments2(geo, mGlow);
  const b = new LineSegments2(geo, mCore);
  a.renderOrder = 2;
  b.renderOrder = 3;
  g.add(a, b);
  return { group: g, dispose: () => (geo.dispose(), mCore.dispose(), mGlow.dispose()) };
}

/** Beads of glue (or dust): soft additive points with real size in metres. */
export function beads(points: number[], size: number, opacity: number, tex: THREE.Texture) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  const m = new THREE.PointsMaterial({
    color: SILK, size, map: tex, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true,
  });
  const p = new THREE.Points(geo, m);
  return { points: p, dispose: () => (geo.dispose(), m.dispose()) };
}

export function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const hash = (s: string) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7);

/**
 * A tangle: random knots in a volume, each tied to its nearest neighbours,
 * plus gumfoot lines dropped from the lowest knots to given floor points.
 */
export function tangle(
  rand: () => number,
  count: number,
  box: { x: [number, number]; y: [number, number]; z: [number, number] },
  feet: THREE.Vector3[],
): { segs: number[]; glue: number[]; knots: THREE.Vector3[] } {
  const knots: THREE.Vector3[] = [];
  const lerp = (r: [number, number]) => r[0] + rand() * (r[1] - r[0]);
  for (let i = 0; i < count; i++) knots.push(new THREE.Vector3(lerp(box.x), lerp(box.y), lerp(box.z)));
  const segs: number[] = [];
  const seen = new Set<string>();
  knots.forEach((a, i) => {
    const near = knots
      .map((b, j) => ({ j, d: a.distanceToSquared(b) }))
      .filter((o) => o.j !== i)
      .sort((p, q) => p.d - q.d)
      .slice(0, 2 + Math.floor(rand() * 3));
    for (const { j } of near) {
      const k = i < j ? `${i}-${j}` : `${j}-${i}`;
      if (seen.has(k)) continue;
      seen.add(k);
      segs.push(a.x, a.y, a.z, knots[j].x, knots[j].y, knots[j].z);
    }
  });
  const glue: number[] = [];
  for (const f of feet) {
    // tie each foot to the lowest knot near it
    const top = knots.reduce((best, k) => {
      const score = (k2: THREE.Vector3) => Math.hypot(k2.x - f.x, k2.z - f.z) + (k2.y - box.y[0]) * 0.6;
      return score(k) < score(best) ? k : best;
    });
    segs.push(top.x, top.y, top.z, f.x, f.y, f.z);
    // beads of glue on the last few centimetres: the "gum" of the gumfoot
    for (let i = 0; i < 9; i++) {
      const t = 1 - (i / 8) * 0.06 - 0.004;
      glue.push(top.x + (f.x - top.x) * t, top.y + (f.y - top.y) * t, top.z + (f.z - top.z) * t);
    }
  }
  return { segs, glue, knots };
}

/** Tie each knot to its few nearest neighbours (a cobweb's irregular mesh). */
function connect(knots: THREE.Vector3[], rand: () => number, extra = 3): number[] {
  const segs: number[] = [];
  const seen = new Set<string>();
  knots.forEach((a, i) => {
    const near = knots
      .map((b, j) => ({ j, d: a.distanceToSquared(b) }))
      .filter((o) => o.j !== i)
      .sort((p, q) => p.d - q.d)
      .slice(0, 2 + Math.floor(rand() * extra));
    for (const { j } of near) {
      const k = i < j ? `${i}-${j}` : `${j}-${i}`;
      if (seen.has(k)) continue;
      seen.add(k);
      segs.push(a.x, a.y, a.z, knots[j].x, knots[j].y, knots[j].z);
    }
  });
  return segs;
}

/**
 * A cobweb tucked into a corner where walls meet the ceiling: dense at the
 * corner, thinning outward, with some knots pinned to the surfaces so the
 * threads look anchored rather than floating.
 *   ax / az: which way is "into the room" from the corner (±1), or 0 to
 *   spread both ways along a wall-ceiling junction.
 */
export function cornerWeb(
  rand: () => number,
  corner: THREE.Vector3,
  ax: number,
  az: number,
  size: number,
  count = 26,
): { segs: number[]; knots: THREE.Vector3[] } {
  const knots: THREE.Vector3[] = [];
  const out = (a: number) => (a === 0 ? (rand() * 2 - 1) : a * Math.pow(rand(), 1.7));
  for (let i = 0; i < count; i++) {
    const k = new THREE.Vector3(
      corner.x + out(ax) * size,
      corner.y - Math.pow(rand(), 1.5) * size * 0.75,
      corner.z + out(az) * size,
    );
    // pin about a third of the knots to a surface: the ceiling or a wall
    const pin = rand();
    if (pin < 0.15) k.y = corner.y - 0.005;
    else if (pin < 0.3 && ax !== 0) k.x = corner.x + ax * 0.005;
    else if (pin < 0.38 && az !== 0) k.z = corner.z + az * 0.005;
    knots.push(k);
  }
  return { segs: connect(knots, rand, 2), knots };
}

/** A single long thread sagging between two points (a catenary, near enough). */
export function drape(a: THREE.Vector3, b: THREE.Vector3, sag: number, n = 18): number[] {
  const segs: number[] = [];
  let prev = a.clone();
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const p = a.clone().lerp(b, t);
    p.y -= sag * 4 * t * (1 - t);
    segs.push(prev.x, prev.y, prev.z, p.x, p.y, p.z);
    prev = p;
  }
  return segs;
}
