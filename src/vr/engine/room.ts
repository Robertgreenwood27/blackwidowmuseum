/**
 * ROOMS — one builder for every gallery in the museum.
 *
 * A gallery is a rectangle (the Rotunda is an octagon). You enter through
 * the near wall; exhibits hang in bays down both long walls; the far wall
 * carries the room's own title, plate and (for vaults) the door onward.
 * An exhibit with halls is a bay that is a doorway: its halls are the next
 * room. Sizes come from the plan, character from the theme.
 *
 * Coordinates: metres, floor at y = 0. A rectangular room spans
 * x ∈ [-W/2, W/2] and z ∈ [-L, 0]; the entrance is at (0, 0, 0).
 *
 * Everything on a wall is built in a "slot": a frame whose origin is on the
 * wall's inner face, with local +z pointing into the room and local +x along
 * the wall. Bays, doors and placards are authored once, in slot space.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Bay, Plan, PlanText, Room } from "../types";
import type { Kit } from "./kit";
import { glowTexture, makePanel, SILK_3, type Block, type Fonts, type Panel } from "./panels";
import { beads, cornerWeb, drape, hash, rng, strands, tangle } from "./silk";
import { hallsTheme, themeFor, type Theme } from "./themes";
import { loadWidow, type Widow } from "@/components/entrance/widow";
import { ellipse, palmWidow, type Surface } from "./palm";
import { grabbable, type Grabbable } from "./grab";

export type Action =
  | { kind: "read"; text: PlanText }
  | { kind: "go"; target: string }
  /** leave the building for another site; `from` is the doorway, so visitors can be sent back to it */
  | { kind: "leave"; url: string; from: string }
  | { kind: "hold"; grab: Grabbable };

export type BuiltRoom = {
  group: THREE.Group;
  /** meshes a pointer can hit; each carries userData.action */
  hits: THREE.Mesh[];
  theme: Theme;
  /** specimens a visitor can pick up (filled in as they load) */
  grabbables: Grabbable[];
  /** can a visitor stand here? */
  walkable: (x: number, z: number) => boolean;
  /**
   * How far (m) a point is inside furniture or outside the room; 0 when free.
   * A headset tracks your real head, so you can lean into a case or a wall;
   * a step that reduces this is always allowed, so you can never get stuck.
   */
  intrusion: (x: number, z: number) => number;
  /** if the head has stepped through a doorway, where does it lead? */
  doorAt: (head: THREE.Vector3) => Action | null;
  spawn: (from: string | null, at?: string) => { x: number; z: number; yaw: number };
  update: (t: number, dt: number) => void;
  dispose: () => void;
};

export type BuildContext = {
  plan: Plan;
  kit: Kit;
  fonts: Fonts;
  anisotropy: number;
  /** the visitor's palms (or controllers), as surfaces a life-size widow can walk onto */
  palms: Surface[];
};

/* ---------------------------------------------------------------- layout */
const ROW = 3.4; // bay pitch along a wall
const ENTRY = 3.6; // entrance → first bay
const FAR = 4.6; // last bay → far wall
const DOOR_W = 1.6;
const DOOR_H = 2.6;
const WALL_T = 0.2;
const IMG_X = -0.72; // plate centre within a bay
const IMG_Y = 1.62;

type Slot = { group: THREE.Group; inv: THREE.Matrix4 };
/** bays the wall is cut open for: doors to halls, and doors out of the building */
/** the case that gets a life-size widow on a stand */
const LIFE_SIZE = "body.size";

const opens = (b: Bay) => b.kind === "door" || b.kind === "external";

type DoorRec = { slot: Slot; target: string; action: Action };

const yawFacing = (dx: number, dz: number) => Math.atan2(-dx, -dz);

/* ---------------------------------------------------------------- textures */
function floorTexture(pattern: Theme["pattern"], color: number, seed: number, anisotropy: number): THREE.Texture {
  const S = 512; // one tile of texture = 2 m of floor
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const g = c.getContext("2d")!;
  const base = new THREE.Color(color).multiplyScalar(2);
  const rand = rng(seed);
  const shade = (k: number) => `#${base.clone().multiplyScalar(k).getHexString()}`;
  g.fillStyle = shade(1);
  g.fillRect(0, 0, S, S);
  const grout = "rgba(0,0,0,.55)";
  const slabs = (w: number, h: number, offsetRows: boolean) => {
    for (let y = 0; y < S; y += h) {
      const off = offsetRows && (y / h) % 2 ? w / 2 : 0;
      for (let x = -w; x < S + w; x += w) {
        g.fillStyle = shade(0.82 + rand() * 0.36);
        g.fillRect(x + off, y, w, h);
        g.fillStyle = grout;
        g.fillRect(x + off, y, w, 2);
        g.fillRect(x + off, y, 2, h);
      }
    }
  };
  switch (pattern) {
    case "stone": slabs(256, 256, true); break;
    case "slate": slabs(170, 128, true); break;
    case "tiles": slabs(128, 128, false); break;
    case "boards": slabs(256, 51.2, true); break;
    case "terrazzo": {
      for (let i = 0; i < 2600; i++) {
        g.fillStyle = shade(0.5 + rand() * 1.4);
        g.globalAlpha = 0.5;
        g.fillRect(rand() * S, rand() * S, 1 + rand() * 3, 1 + rand() * 3);
      }
      g.globalAlpha = 1;
      break;
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  return t;
}

let coveTex: THREE.Texture | null = null;
function coveTexture(): THREE.Texture {
  if (coveTex) return coveTex;
  const c = document.createElement("canvas");
  c.width = 4;
  c.height = 128;
  const g = c.getContext("2d")!;
  const grd = g.createLinearGradient(0, 0, 0, 128);
  grd.addColorStop(0, "rgba(255,255,255,1)");
  grd.addColorStop(0.25, "rgba(255,255,255,.45)");
  grd.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 4, 128);
  coveTex = new THREE.CanvasTexture(c);
  return coveTex;
}

/* ---------------------------------------------------------------- walls */
/** A straight wall with door openings; built in slot-ish space (x along, interior face at z=0). */
function wallGeometry(from: number, to: number, height: number, openings: number[]): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  const boxAt = (x0: number, x1: number, y0: number, y1: number) => {
    if (x1 - x0 < 0.001 || y1 - y0 < 0.001) return;
    out.push(new THREE.BoxGeometry(x1 - x0, y1 - y0, WALL_T).translate((x0 + x1) / 2, (y0 + y1) / 2, -WALL_T / 2));
  };
  const ops = [...openings].sort((a, b) => a - b);
  let x = from;
  for (const o of ops) {
    boxAt(x, o - DOOR_W / 2, 0, height);
    boxAt(o - DOOR_W / 2, o + DOOR_W / 2, DOOR_H, height);
    x = o + DOOR_W / 2;
  }
  boxAt(x, to, 0, height);
  return out;
}

/* ================================================================ build */
export async function buildRoom(room: Room, ctx: BuildContext): Promise<BuiltRoom> {
  const { kit, fonts, anisotropy, plan } = ctx;
  const vaultTheme = themeFor(room.theme);
  const theme = room.kind === "halls" ? hallsTheme(vaultTheme) : vaultTheme;
  const rand = rng(hash(room.id));
  const group = new THREE.Group();
  const bin: { dispose: () => void }[] = [];
  const hits: THREE.Mesh[] = [];
  const animators: ((t: number, dt: number) => void)[] = [];
  const doors: DoorRec[] = [];
  const grabbables: Grabbable[] = [];
  const bayFronts = new Map<string, Slot>();
  /** furniture footprints you can't walk through: [minX, minZ, maxX, maxZ] (+ a body's width) */
  const blocks: [number, number, number, number][] = [];
  const block = (x: number, z: number, hx: number, hz: number) => blocks.push([x - hx - 0.18, z - hz - 0.18, x + hx + 0.18, z + hz + 0.18]);
  const glow = glowTexture();

  /* ---------- shared materials for this room ---------- */
  // surfaces a little lighter than the theme swatch: dark, but never a void
  const wallMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(theme.wall).multiplyScalar(2.2) });
  const ceilMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(theme.ceiling).multiplyScalar(2.4) });
  const voidMat = new THREE.MeshBasicMaterial({ color: 0x020203, side: THREE.BackSide });
  const washMat = new THREE.MeshBasicMaterial({
    color: theme.wash, map: glow, transparent: true, opacity: theme.washOpacity, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const poolMat = washMat.clone();
  poolMat.opacity = theme.washOpacity * 1.1;
  // cove light: a soft glow along the top of every wall, as if lit from a hidden trough
  const coveMat = new THREE.MeshBasicMaterial({
    color: theme.wash, map: coveTexture(), transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const hitMat = new THREE.MeshBasicMaterial({ visible: false });
  bin.push(wallMat, ceilMat, voidMat, washMat, poolMat, hitMat, coveMat);

  const plane = (w: number, h: number) => {
    const g = new THREE.PlaneGeometry(w, h);
    bin.push(g);
    return g;
  };

  const slot = (x: number, z: number, rotY: number): Slot => {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    group.add(g);
    g.updateMatrixWorld(true);
    return { group: g, inv: g.matrixWorld.clone().invert() };
  };

  const panel = (blocks: Block[], o: Parameters<typeof makePanel>[2]): Panel => {
    const p = makePanel(fonts, blocks, { maxAnisotropy: anisotropy, ...o });
    bin.push(p);
    return p;
  };

  const hit = (parent: THREE.Object3D, w: number, h: number, x: number, y: number, z: number, action: Action) => {
    const m = new THREE.Mesh(plane(w, h), hitMat);
    m.position.set(x, y, z);
    m.userData.action = action;
    parent.add(m);
    hits.push(m);
  };

  /** A specimen plate: image in a Blender frame, with its picture light and wash. */
  const plate = (parent: THREE.Object3D, src: string | undefined, x: number, y: number, scale: number, dim = false) => {
    const frame = kit.piece("Frame");
    frame.position.set(x, y, 0.06);
    frame.scale.setScalar(scale);
    parent.add(frame);
    const mat = new THREE.MeshBasicMaterial({ color: 0x0a090b, toneMapped: false });
    bin.push(mat);
    const img = new THREE.Mesh(plane(1.5 * scale, 1.0 * scale), mat);
    img.position.set(x, y, 0.03);
    parent.add(img);
    if (src) {
      new THREE.TextureLoader().load(src, (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = anisotropy;
        const a = tex.image.width / tex.image.height;
        // cover-fit any aspect into the 3:2 opening
        if (a > 1.5) { tex.repeat.set(1.5 / a, 1); tex.offset.set((1 - 1.5 / a) / 2, 0); }
        else if (a < 1.5) { tex.repeat.set(1, a / 1.5); tex.offset.set(0, (1 - a / 1.5) / 2); }
        mat.map = tex;
        mat.color.set(dim ? 0x5a5a5a : 0xffffff);
        mat.needsUpdate = true;
        bin.push(tex);
      });
    }
    if (!dim) {
      const light = kit.piece("PictureLight");
      light.position.set(x, y + 0.64 * scale, 0);
      light.scale.setScalar(Math.min(scale, 1.2));
      parent.add(light);
      const wash = new THREE.Mesh(plane(2.6 * scale, 2.3 * scale), washMat);
      wash.position.set(x, y + 0.1, 0.012);
      parent.add(wash);
    }
    return img;
  };

  /** Floor pool of light in front of a slot. */
  const pool = (parent: THREE.Object3D, x: number, w = 2.6) => {
    const m = new THREE.Mesh(plane(w, 2.0), poolMat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.006, 1.0);
    parent.add(m);
  };

  /** A doorway: Blender portal, a dark passage beyond, its lintel label, a hit plane. */
  /** `target` is a room id, or a URL when `leaveFrom` (the doorway's id) is set: a door out of the building. */
  const doorway = (s: Slot, target: string, lintel: Block[], glimpse?: string, leaveFrom?: string) => {
    const action: Action = leaveFrom ? { kind: "leave", url: target, from: leaveFrom } : { kind: "go", target };
    const g = s.group;
    const portal = kit.piece("Portal");
    portal.position.set(0, 0, 0.16);
    g.add(portal);
    const tunnel = new THREE.Mesh(new THREE.BoxGeometry(DOOR_W, DOOR_H, 2.4), voidMat);
    bin.push(tunnel.geometry);
    tunnel.position.set(0, DOOR_H / 2, -WALL_T - 1.2);
    g.add(tunnel);
    if (glimpse) {
      // what's through the door, glimpsed dimly at the end of the passage
      const mat = new THREE.MeshBasicMaterial({ color: 0x000000, toneMapped: false, transparent: true, opacity: 0.55 });
      bin.push(mat);
      const img = new THREE.Mesh(plane(1.2, 0.8), mat);
      img.position.set(0, 1.5, -WALL_T - 2.3);
      g.add(img);
      new THREE.TextureLoader().load(glimpse, (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        mat.map = tex;
        mat.color.set(0xffffff);
        mat.needsUpdate = true;
        bin.push(tex);
      });
    }
    const beyond = new THREE.Mesh(plane(DOOR_W * 1.6, DOOR_H), washMat);
    beyond.position.set(0, 1.2, -WALL_T - 2.35);
    g.add(beyond);
    const label = panel(lintel, { width: 2.6, board: null, center: true, pad: 0.02, ppm: 900 });
    label.mesh.position.set(-1.3, Math.min(theme.height - 0.12, 2.98 + label.height), 0.17);
    g.add(label.mesh);
    hit(g, DOOR_W, DOOR_H, 0, DOOR_H / 2, 0.02, action);
    pool(g, 0, 2.2);
    doors.push({ slot: s, target, action });
  };

  const placardBlocks = (b: PlanText, compact: boolean): Block[] => {
    const blocks: Block[] = [
      { t: "label", text: [b.accession, b.hall].filter(Boolean).join(" · "), size: 19 },
      { t: "title", text: b.title, size: compact ? 54 : 64, gap: 6 },
    ];
    if (b.kicker) blocks.push({ t: "text", text: b.kicker, size: 30, font: "display", italic: true, color: "rgba(236,230,217,.7)" });
    blocks.push({ t: "rule", gap: 4 });
    if (b.figures.length) blocks.push({ t: "figures", items: b.figures.slice(0, 2), size: compact ? 76 : 88, gap: 6 });
    const obs = b.observations.slice(0, compact ? 2 : 3);
    if (obs.length) blocks.push({ t: "list", items: obs.map((o) => ({ text: o.text })), size: 25, gap: 8 });
    blocks.push({
      t: "label",
      text: `Trigger / click · read all ${b.observations.length} observations · ${b.sources} sources`,
      size: 16,
      color: SILK_3,
      gap: 10,
    });
    if (b.image?.pending) blocks.push({ t: "label", text: "Generated image · pending curatorial review", size: 15, color: SILK_3 });
    return blocks;
  };

  /* ---------- one bay ---------- */
  const buildBay = (s: Slot, b: Bay) => {
    const g = s.group;
    bayFronts.set(b.id, s);
    if (b.kind === "door") {
      doorway(
        s,
        b.target,
        [
          { t: "label", text: `${b.accession} · Exhibit with halls · ${b.halls} halls`, size: 22 },
          { t: "title", text: b.title, size: 76, gap: 4 },
          ...(b.kicker ? [{ t: "text", text: b.kicker, size: 32, font: "display", italic: true, color: "rgba(236,230,217,.7)" } as Block] : []),
        ],
        b.image?.src,
      );
      return;
    }
    if (b.kind === "external") {
      doorway(
        s,
        b.url,
        [
          { t: "label", text: b.note, size: 22 },
          { t: "title", text: b.title, size: 92, gap: 4 },
          { t: "text", text: b.kicker, size: 34, font: "display", italic: true, color: "rgba(236,230,217,.75)" },
        ],
        b.glimpse,
        b.id,
      );
      return;
    }
    if (b.kind === "planned") {
      plate(g, undefined, IMG_X, IMG_Y, 1, true);
      const p = panel(
        [
          { t: "label", text: "In preparation", size: 22 },
          { t: "title", text: b.title, size: 56, gap: 8, color: "rgba(236,230,217,.55)" },
          { t: "label", text: b.accession, size: 18, color: SILK_3, gap: 6 },
        ],
        { width: 1.5, minHeight: 1.0, board: null, center: true, middle: true },
      );
      p.mesh.position.set(IMG_X - 0.75, IMG_Y + 0.5, 0.035);
      g.add(p.mesh);
      return;
    }
    plate(g, b.image?.src, IMG_X, IMG_Y, 1);
    if (b.id === LIFE_SIZE) lifeSize(s, b);
    const p = panel(placardBlocks(b, true), { width: 1.0, border: true });
    p.mesh.position.set(0.3, Math.max(2.22, 0.75 + p.height), 0.025);
    g.add(p.mesh);
    hit(g, 3.1, 2.0, -0.2, 1.55, 0.3, { kind: "read", text: b });
    pool(g, -0.2);
  };

  /* ---------- lights ---------- */
  // ground colour = light bouncing back up off the floor, so ceilings aren't a void
  const hemi = new THREE.HemisphereLight(theme.light, 0x3a332c, 1.6 * theme.lightIntensity);
  const key = new THREE.DirectionalLight(theme.light, 1.3 * theme.lightIntensity);
  key.position.set(1.5, 6, 2);
  const fill = new THREE.DirectionalLight(theme.light, 0.55 * theme.lightIntensity);
  fill.position.set(-2, 3, -4);
  group.add(hemi, key, fill);

  /** a cove strip along one wall, in slot space */
  const cove = (s: Slot, from: number, to: number, H: number) => {
    const m = new THREE.Mesh(plane(to - from, 1.6), coveMat);
    m.position.set((from + to) / 2, H - 0.8, 0.015);
    s.group.add(m);
  };

  let walkable: BuiltRoom["walkable"];
  let outside: (x: number, z: number) => number;
  let spawnDefault: { x: number; z: number; yaw: number };
  
  if (room.kind === "rotunda") {
    /* ============================================================ ROTUNDA */
    const R = 7.5;
    const H = theme.height;
    const sides = 8;
    const side = 2 * R * Math.tan(Math.PI / sides);
    const wallGeos: THREE.BufferGeometry[] = [];
    const normals: THREE.Vector2[] = [];
    for (let k = 0; k < sides; k++) {
      const a = (k * 2 * Math.PI) / sides;
      const cx = Math.sin(a) * R, cz = -Math.cos(a) * R;
      normals.push(new THREE.Vector2(Math.sin(a), -Math.cos(a)));
      const s = slot(cx, cz, -a);
      const isDoor = k > 0 && k - 1 < room.bays.length;
      const m = s.group.matrixWorld;
      wallGeos.push(...wallGeometry(-side / 2 - 0.3, side / 2 + 0.3, H, isDoor ? [0] : []).map((gg) => gg.applyMatrix4(m)));
      cove(s, -side / 2, side / 2, 5.2);
      if (isDoor) {
        const b = room.bays[k - 1];
        if (b.kind !== "door") continue;
        bayFronts.set(b.id, s);
        doorway(
          s,
          b.target,
          [
            { t: "label", text: `${b.hall} · ${b.accession}`, size: 24 },
            { t: "title", text: b.title, size: 92, gap: 4 },
            ...(b.kicker ? [{ t: "text", text: b.kicker, size: 34, font: "display", italic: true, color: "rgba(236,230,217,.7)" } as Block] : []),
          ],
          b.image?.src,
        );
      } else if (k === 0) {
        const st = plan.stats;
        const p = panel(
          [
            { t: "label", text: "Latrodectus · a permanent collection", size: 26 },
            { t: "title", text: "The Black Widow Museum", size: 170, gap: 10 },
            { t: "text", text: "One genus. Every question.", size: 56, font: "display", italic: true, color: "rgba(236,230,217,.75)", gap: 8 },
            { t: "rule", gap: 20 },
            { t: "label", text: `${st.vaults} vaults · ${st.open} exhibits open · ${st.observations} sourced observations`, size: 24, gap: 12 },
            { t: "label", text: "Every doorway is a vault. Step through one.", size: 22, color: SILK_3, gap: 16 },
          ],
          { width: 5.4, board: null, center: true, ppm: 800 },
        );
        p.mesh.position.set(-2.7, 3.9, 0.02);
        s.group.add(p.mesh);
        const wash = new THREE.Mesh(plane(6.5, 4), washMat);
        wash.position.set(0, 2.6, 0.01);
        s.group.add(wash);
      }
    }
    const wallGeo = mergeGeometries(wallGeos);
    wallGeos.forEach((gg) => gg.dispose());
    bin.push(wallGeo);
    group.add(new THREE.Mesh(wallGeo, wallMat));

    const rFloor = R / Math.cos(Math.PI / sides) + 0.4;
    const floorTex = floorTexture(theme.pattern, theme.floor, hash(room.id), anisotropy);
    floorTex.repeat.set(rFloor, rFloor);
    const floorMat = new THREE.MeshLambertMaterial({ map: floorTex });
    bin.push(floorTex, floorMat);
    const floorGeo = new THREE.CircleGeometry(rFloor, sides, Math.PI / sides).rotateX(-Math.PI / 2);
    const ceilGeo = new THREE.CircleGeometry(rFloor, sides, Math.PI / sides).rotateX(Math.PI / 2).translate(0, H, 0);
    bin.push(floorGeo, ceilGeo);
    group.add(new THREE.Mesh(floorGeo, floorMat), new THREE.Mesh(ceilGeo, ceilMat));

    outside = (x, z) => Math.max(0, ...normals.map((n) => n.x * x + n.y * z - (R - 0.35)));
    walkable = (x, z) => outside(x, z) === 0;
    spawnDefault = { x: 0, z: 5.2, yaw: 0 };

    // the web: a tangle in the dome, gumfoot lines down to each vault door
    const feet = room.bays.map((_, i) => {
      const a = ((i + 1) * 2 * Math.PI) / sides;
      return new THREE.Vector3(Math.sin(a) * (R - 1.6) + 0.6 * Math.cos(a), 0.004, -Math.cos(a) * (R - 1.6) + 0.6 * Math.sin(a));
    });
    const t = tangle(rand, 170, { x: [-R + 1, R - 1], y: [5.6, H - 0.4], z: [-R + 1, R - 1] }, feet);
    // the widow hangs from it, centre stage
    const hang = new THREE.Vector3(0, 2.75, 0);
    for (let i = 0; i < 5; i++) {
      const k = t.knots[Math.floor(rand() * t.knots.length)];
      t.segs.push(hang.x + (rand() - 0.5) * 0.2, hang.y + 0.35, hang.z + (rand() - 0.5) * 0.2, k.x * 0.3, k.y, k.z * 0.3);
    }
    const web = strands(t.segs, 0.35, 0.04, 0.004);
    bin.push(web);
    group.add(web.group);
    const glue = beads(t.glue, 0.035, 0.9, glow);
    bin.push(glue);
    group.add(glue.points);
    const floorPool = new THREE.Mesh(plane(7, 7), poolMat);
    floorPool.rotation.x = -Math.PI / 2;
    floorPool.position.y = 0.006;
    group.add(floorPool);
    // an oculus of soft light in the dome, and the pool it throws under her
    const oculus = new THREE.Mesh(new THREE.CircleGeometry(1.6, 48).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x3a3833, toneMapped: false }));
    oculus.position.y = H - 0.02;
    bin.push(oculus.geometry, oculus.material as THREE.Material);
    group.add(oculus);
    centrepieceWidow(hang, 2.2);
  } else {
    /* ============================================================ GALLERY */
    const W = theme.width;
    const H = theme.height;
    const rows = Math.max(1, Math.ceil(room.bays.length / 2));
    const L = Math.max(11, ENTRY + (rows - 1) * ROW + FAR);
    const onwardX = W / 2 - 1.9;

    const sNear = slot(0, 0, Math.PI);
    const sFar = slot(0, -L, 0);
    const bays = room.bays.map((b, i) => {
      const left = i % 2 === 0;
      const z = -(ENTRY + Math.floor(i / 2) * ROW);
      return { b, z, left, s: slot(left ? -W / 2 : W / 2, z, left ? Math.PI / 2 : -Math.PI / 2) };
    });

    // walls, with openings where doors are
    const geos: THREE.BufferGeometry[] = [];
    const add = (s: Slot, from: number, to: number, openings: number[]) =>
      geos.push(...wallGeometry(from, to, H, openings).map((gg) => gg.applyMatrix4(s.group.matrixWorld)));
    add(sNear, -W / 2 - WALL_T, W / 2 + WALL_T, [0]);
    add(sFar, -W / 2 - WALL_T, W / 2 + WALL_T, room.onward ? [onwardX] : []);
    // side walls: slot local x runs along the wall; left wall local x = depth, right wall local x = -depth
    const sLeft = slot(-W / 2, 0, Math.PI / 2);
    const sRight = slot(W / 2, 0, -Math.PI / 2);
    add(sLeft, 0, L, bays.filter((x) => x.left && opens(x.b)).map((x) => -x.z));
    add(sRight, -L, 0, bays.filter((x) => !x.left && opens(x.b)).map((x) => x.z));
    const wallGeo = mergeGeometries(geos);
    geos.forEach((gg) => gg.dispose());
    bin.push(wallGeo);
    group.add(new THREE.Mesh(wallGeo, wallMat));
    cove(sLeft, 0, L, H);
    cove(sRight, -L, 0, H);
    cove(sNear, -W / 2, W / 2, H);
    cove(sFar, -W / 2, W / 2, H);

    const floorTex = floorTexture(theme.pattern, theme.floor, hash(room.id), anisotropy);
    floorTex.repeat.set(W / 2, L / 2);
    const floorMat = new THREE.MeshLambertMaterial({ map: floorTex });
    bin.push(floorTex, floorMat);
    const floor = new THREE.Mesh(plane(W, L), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0, -L / 2);
    const ceil = new THREE.Mesh(plane(W, L), ceilMat);
    ceil.rotation.x = Math.PI / 2;
    ceil.position.set(0, H, -L / 2);
    group.add(floor, ceil);

    // entrance (back) and onward doors
    if (room.back) {
      doorway(sNear, room.back.room, [
        { t: "label", text: "Return to", size: 22 },
        { t: "title", text: room.back.title, size: 64, gap: 4 },
      ]);
    }
    if (room.onward) {
      const so = slot(onwardX, -L, 0);
      doorway(so, room.onward.room, [
        { t: "label", text: "Next vault", size: 22 },
        { t: "title", text: room.onward.title, size: 64, gap: 4 },
      ]);
    }

    bays.forEach(({ b, s }) => buildBay(s, b));

    // far wall: the room's own title, plate and placard
    if (room.intro) {
      const intro = room.intro;
      const hasOnward = !!room.onward;
      const imgX = hasOnward ? -2.4 : -1.5;
      const head = panel(
        [
          {
            t: "label",
            text: room.kind === "vault" ? `Vault ${room.numeral} · ${intro.accession} · ${theme.name}` : [intro.accession, `Exhibit with halls · ${room.bays.length} halls`].join(" · "),
            size: 24,
          },
          { t: "title", text: intro.title, size: room.kind === "vault" ? 150 : 110, gap: 6 },
        ],
        { width: 7, board: null, center: true, ppm: 800 },
      );
      head.mesh.position.set(-3.5, H - 0.3, 0.02);
      sFar.group.add(head.mesh);
      plate(sFar.group, intro.image?.src, imgX, 1.75, 1.35);
      const pw = hasOnward ? 1.75 : 2.1;
      const blocks: Block[] = [];
      if (intro.kicker) blocks.push({ t: "text", text: intro.kicker, size: 34, font: "display", italic: true, color: "rgba(236,230,217,.75)" });
      if (intro.summary) blocks.push({ t: "text", text: intro.summary, size: 28, gap: 4 });
      blocks.push({ t: "rule" });
      if (intro.figures.length) blocks.push({ t: "figures", items: intro.figures.slice(0, 4), size: 80, gap: 4 });
      blocks.push({
        t: "label",
        text: `Trigger / click · read all ${intro.observations.length} observations · ${intro.sources} sources`,
        size: 16, color: SILK_3, gap: 8,
      });
      const p = panel(blocks, { width: pw, border: true });
      const px = imgX + 1.15;
      p.mesh.position.set(px, Math.min(H - 1.1, Math.max(2.45, 0.7 + p.height)), 0.025);
      sFar.group.add(p.mesh);
      hit(sFar.group, px + pw - (imgX - 1.1), 2.2, (imgX - 1.1 + px + pw) / 2, 1.6, 0.3, { kind: "read", text: intro });
      pool(sFar.group, imgX + 1.0, 4.5);
    }

    outside = (x, z) => Math.max(0, -W / 2 + 0.35 - x, x - (W / 2 - 0.35), z + 0.35, -L + 0.35 - z);
    walkable = (x, z) => outside(x, z) === 0;
    spawnDefault = { x: 0, z: -1.6, yaw: 0 };

    // benches down the middle, between bay rows (clear of the centrepiece)
    const midZ = -L / 2;
    for (let r = 0; r < rows; r += 2) {
      const z = -(ENTRY + r * ROW + ROW / 2);
      if (theme.centrepiece && Math.abs(z - midZ) < 2.2) continue;
      if (z < -L + FAR) continue;
      const bench = kit.piece("Bench");
      bench.rotation.y = Math.PI / 2;
      bench.position.set(0, 0, z);
      group.add(bench);
      block(0, z, 0.23, 0.9);
    }

    if (theme.centrepiece === "widow" || theme.centrepiece === "drop") {
      const plinth = kit.piece("Plinth");
      plinth.position.set(0, 0, midZ);
      const glass = kit.piece("VitrineGlass");
      glass.position.set(0, 0, midZ);
      group.add(plinth, glass);
      block(0, midZ, 0.31, 0.31);
      const spot = new THREE.Mesh(plane(2.4, 2.4), poolMat);
      spot.rotation.x = -Math.PI / 2;
      spot.position.set(0, 0.006, midZ);
      group.add(spot);
      if (theme.centrepiece === "widow") centrepieceWidow(new THREE.Vector3(0, 1.26, midZ), 0.42);
      else {
        // venom: one drop, the room's only red
        const geo = new THREE.SphereGeometry(0.045, 24, 16);
        const pos = geo.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          const y = pos.getY(i);
          const k = y > 0 ? 1 - (y / 0.045) * 0.55 : 1; // pull the top into a point
          pos.setX(i, pos.getX(i) * k);
          pos.setZ(i, pos.getZ(i) * k);
          pos.setY(i, y > 0 ? y * 1.6 : y);
        }
        geo.computeVertexNormals();
        const m = new THREE.MeshPhongMaterial({ color: 0x8f0f0b, emissive: 0xe3241c, emissiveIntensity: 0.55, shininess: 120, specular: 0xffffff });
        const drop = new THREE.Mesh(geo, m);
        drop.position.set(0, 1.22, midZ);
        const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xe3241c, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending }));
        halo.scale.setScalar(0.5);
        halo.position.copy(drop.position);
        bin.push(geo, m, halo.material);
        group.add(drop, halo);
        animators.push((t) => {
          drop.rotation.y = t * 0.4;
          const p = 0.5 + 0.5 * Math.sin(t * 1.3);
          m.emissiveIntensity = 0.4 + p * 0.35;
          halo.material.opacity = 0.22 + p * 0.2;
        });
      }
    }

    buildFeature(theme, W, H, L, bays.map((x) => ({ z: x.z, left: x.left, door: opens(x.b) })));
    if (theme.feature !== "silk") ceilingWebs(W, H, L);
  }

  /* ---------------------------------------------------------------- ceiling webs */
  /*
   * Every gallery is a little inhabited: cobwebs in the top corners, smaller
   * ones along the wall-ceiling junctions, and a few long threads sagging
   * across the room, the kind a widow lays down when she's exploring.
   * Tangle-style and irregular, never an orb.
   */
  function ceilingWebs(W: number, H: number, L: number) {
    const segs: number[] = [];
    const knots: THREE.Vector3[] = [];
    const add = (r: { segs: number[]; knots: THREE.Vector3[] }) => (segs.push(...r.segs), knots.push(...r.knots));
    for (const [x, z] of [[-W / 2, 0], [W / 2, 0], [-W / 2, -L], [W / 2, -L]] as const) {
      add(cornerWeb(rand, new THREE.Vector3(x, H, z), x < 0 ? 1 : -1, z === 0 ? -1 : 1, 1.7 + rand() * 0.9, 48));
    }
    for (const x of [-W / 2, W / 2]) {
      for (let z = -3 - rand() * 3; z > -L + 3; z -= 4 + rand() * 5) {
        if (rand() < 0.35) continue;
        add(cornerWeb(rand, new THREE.Vector3(x, H, z), x < 0 ? 1 : -1, 0, 0.8 + rand() * 0.8, 24));
      }
    }
    // long draped threads, wall to wall and corner to corner
    const n = 3 + Math.floor(L / 9);
    for (let i = 0; i < n; i++) {
      const z1 = -1 - rand() * (L - 2);
      const z2 = z1 + (rand() - 0.5) * 6;
      const a = new THREE.Vector3(-W / 2 + 0.01, H - 0.05 - rand() * 0.5, z1);
      const b = new THREE.Vector3(W / 2 - 0.01, H - 0.05 - rand() * 0.5, Math.max(-L + 0.5, Math.min(-0.5, z2)));
      segs.push(...drape(a, b, 0.25 + rand() * 0.7));
    }
    const s = strands(segs, 0.55, 0.07, 0.0032);
    // a little caught light at the knots
    const k = beads(knots.flatMap((v) => [v.x, v.y, v.z]), 0.018, 0.75, glow);
    bin.push(s, k);
    group.add(s.group, k.points);
  }

  /* ---------------------------------------------------------------- features */
  function buildFeature(th: Theme, W: number, H: number, L: number, bayInfo: { z: number; left: boolean; door: boolean }[]) {
    switch (th.feature) {
      case "ribs": {
        for (let z = -ROW / 2; z > -L; z -= ROW) {
          const rib = kit.piece("Rib");
          rib.position.set(0, H - 1.6, z);
          rib.scale.set(W / 8, 1, 1);
          group.add(rib);
        }
        break;
      }
      case "lab": {
        const geo = plane(0.9, 0.9);
        const m = new THREE.MeshBasicMaterial({ color: 0xcfd8e2, toneMapped: false });
        bin.push(m);
        const spots: THREE.Vector3[] = [];
        for (let z = -2; z > -L + 1; z -= 2.6) for (const x of [-W / 4, W / 4]) spots.push(new THREE.Vector3(x, H - 0.01, z));
        const inst = new THREE.InstancedMesh(geo, m, spots.length);
        const mtx = new THREE.Matrix4();
        const rot = new THREE.Matrix4().makeRotationX(Math.PI / 2);
        spots.forEach((p, i) => inst.setMatrixAt(i, mtx.copy(rot).setPosition(p)));
        group.add(inst);
        bin.push(inst);
        break;
      }
      case "silk": {
        const feet: THREE.Vector3[] = [];
        for (let z = -2.2; z > -L + 2; z -= 2.2 + rand() * 1.2) feet.push(new THREE.Vector3((rand() - 0.5) * (W - 4), 0.004, z));
        const t = tangle(rand, Math.round(L * 9), { x: [-W / 2 + 0.3, W / 2 - 0.3], y: [H - 1.8, H - 0.1], z: [-L + 0.3, -0.3] }, feet);
        const s = strands(t.segs, 0.35, 0.04);
        const glue = beads(t.glue, 0.03, 0.9, glow);
        bin.push(s, glue);
        group.add(s.group, glue.points);
        break;
      }
      case "rings": {
        // vibration: rings travelling out across the floor, as a widow feels the web
        const m = new THREE.ShaderMaterial({
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(0xece6d9) } },
          vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
          fragmentShader: `
            varying vec2 vUv; uniform float uTime; uniform vec3 uColor;
            void main(){
              float r = length(vUv - 0.5) * 2.0;
              float w = fract(r * 3.0 - uTime * 0.35);
              float ring = smoothstep(0.0, 0.03, w) * (1.0 - smoothstep(0.03, 0.09, w));
              float fade = (1.0 - smoothstep(0.55, 1.0, r));
              gl_FragColor = vec4(uColor * ring * fade * 0.22, 1.0);
            }`,
        });
        bin.push(m);
        const disc = new THREE.Mesh(plane(Math.min(W, L) - 1, Math.min(W, L) - 1), m);
        disc.rotation.x = -Math.PI / 2;
        disc.position.set(0, 0.008, -L / 2);
        group.add(disc);
        animators.push((t) => (m.uniforms.uTime.value = t));
        break;
      }
      case "sacs": {
        // egg sacs as lanterns, each on its own thread
        const geo = new THREE.SphereGeometry(1, 20, 14);
        const m = new THREE.MeshLambertMaterial({ color: 0xd8cfbf, emissive: 0x3d372c });
        bin.push(geo, m);
        const threads: number[] = [];
        const sacs: { mesh: THREE.Mesh; base: THREE.Vector3; ph: number }[] = [];
        for (let z = -2.4; z > -L + 1.5; z -= 1.4 + rand() * 1.0) {
          const x = (rand() - 0.5) * (W - 4.5);
          const y = 2.5 + rand() * (H - 3.3);
          const r = 0.09 + rand() * 0.07;
          const mesh = new THREE.Mesh(geo, m);
          mesh.scale.set(r, r * 1.08, r);
          mesh.position.set(x, y, z);
          const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xf2e7cf, transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending }));
          halo.scale.setScalar(r * 7);
          mesh.add(halo);
          halo.scale.divide(mesh.scale);
          bin.push(halo.material);
          group.add(mesh);
          threads.push(x, y + r, z, x, H, z);
          sacs.push({ mesh, base: mesh.position.clone(), ph: rand() * 6 });
        }
        const s = strands(threads, 0.35, 0.03);
        bin.push(s);
        group.add(s.group);
        animators.push((t) => sacs.forEach((s) => (s.mesh.position.x = s.base.x + Math.sin(t * 0.5 + s.ph) * 0.015)));
        break;
      }
      case "cabinet": {
        // panelled dado and brass picture rails, interrupted by doorways
        const brass = kit.materials.Brass;
        const panelMat = new THREE.MeshLambertMaterial({ color: 0x120e0c });
        bin.push(panelMat);
        for (const b of bayInfo) {
          if (b.door) continue;
          const x = b.left ? -W / 2 : W / 2;
          const dir = b.left ? 1 : -1;
          const dado = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.95, ROW - 0.05), panelMat);
          dado.position.set(x + dir * 0.015, 0.475, b.z);
          const r1 = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, ROW - 0.05), brass);
          r1.position.set(x + dir * 0.03, 0.96, b.z);
          const r2 = r1.clone();
          r2.position.y = 2.75;
          bin.push(dado.geometry, r1.geometry);
          group.add(dado, r1, r2);
        }
        break;
      }
      case "beams": {
        const m = new THREE.MeshLambertMaterial({ color: 0x24190f });
        const beam = new THREE.BoxGeometry(W, 0.3, 0.24);
        bin.push(m, beam);
        for (let z = -0.85; z > -L; z -= 1.7) {
          const b = new THREE.Mesh(beam, m);
          b.position.set(0, H - 0.15, z);
          group.add(b);
        }
        // pendant lamps down the centre line
        const shade = new THREE.ConeGeometry(0.16, 0.18, 20, 1, true);
        const bulbGeo = new THREE.SphereGeometry(0.035, 12, 8);
        const bulbMat = new THREE.MeshBasicMaterial({ color: 0xffe2b0, toneMapped: false });
        bin.push(shade, bulbGeo, bulbMat);
        const cords: number[] = [];
        for (let z = -2.6; z > -L + 1.5; z -= 3.4) {
          const y = H - 1.35;
          const s = new THREE.Mesh(shade, kit.materials.Brass);
          s.position.set(0, y, z);
          const bulb = new THREE.Mesh(bulbGeo, bulbMat);
          bulb.position.set(0, y - 0.06, z);
          const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xf6dcb5, transparent: true, opacity: 0.4, depthWrite: false, blending: THREE.AdditiveBlending }));
          halo.scale.setScalar(1.3);
          halo.position.copy(bulb.position);
          bin.push(halo.material);
          group.add(s, bulb, halo);
          cords.push(0, y + 0.09, z, 0, H - 0.3, z);
        }
        const c = strands(cords, 0.25, 0.0, 0.006);
        bin.push(c);
        group.add(c.group);
        break;
      }
      default:
        break;
    }
  }

  /* ---------------------------------------------------------------- life size */
  /**
   * A small stand in front of the Size case with a true-scale female on it,
   * who will walk onto a visitor's palm (see palm.ts). Her body length is the
   * middle of the case's own first figure (female body length).
   */
  function lifeSize(s: Slot, b: PlanText) {
    const nums = (b.figures[0]?.value.match(/[\d.]+/g) ?? []).map(Number).filter((n) => n > 0);
    const mm = nums.length ? Math.round(((Math.min(...nums) + Math.max(...nums)) / 2) * 2) / 2 : 12;
    const X = 0.95, Z = 0.62, TOP = 1.02, R = 0.13;
    const g = s.group;
    const lacquer = new THREE.MeshStandardMaterial({ color: 0x141117, roughness: 0.45 });
    const bone = new THREE.MeshStandardMaterial({ color: 0xd9d1c1, roughness: 0.9 });
    const brass = new THREE.MeshStandardMaterial({ color: 0x8a6a3a, roughness: 0.35, metalness: 0.9 });
    const column = new THREE.BoxGeometry(0.24, TOP - 0.03, 0.24);
    const top = new THREE.CylinderGeometry(R, R, 0.025, 40);
    const ring = new THREE.TorusGeometry(R, 0.006, 8, 48);
    bin.push(lacquer, bone, brass, column, top, ring);
    const c = new THREE.Mesh(column, lacquer);
    c.position.set(X, (TOP - 0.03) / 2, Z);
    const t = new THREE.Mesh(top, bone);
    t.position.set(X, TOP - 0.0125, Z);
    const r = new THREE.Mesh(ring, brass);
    r.rotation.x = Math.PI / 2;
    r.position.set(X, TOP - 0.012, Z);
    g.add(c, t, r);
    const label = panel(
      [
        { t: "label", text: "Life size", size: 15 },
        { t: "text", text: `${mm} mm of body, from the figures above. In a headset: hold a hand out flat beside her, palm up, and keep still.`, size: 17 },
      ],
      { width: 0.2, board: null, pad: 0.008, ppm: 1600 },
    );
    label.mesh.position.set(X - 0.1, TOP - 0.07, Z + 0.121);
    g.add(label.mesh);
    const w = new THREE.Vector3(X, 0, Z).applyMatrix4(g.matrixWorld);
    block(w.x, w.z, R, R);

    const frame = new THREE.Object3D();
    frame.position.set(X, TOP, Z);
    g.add(frame);
    const stand: Surface = { frame, inside: ellipse(R - 0.008, R - 0.008), tracked: true, speed: 0, fixed: true };
    let pw: Awaited<ReturnType<typeof palmWidow>> | null = null;
    let gone = false;
    bin.push({ dispose: () => { gone = true; pw?.dispose(); } });
    palmWidow(stand, group, mm / 1000)
      .then((x) => {
        if (gone) return x.dispose();
        pw = x;
        animators.push((time, dt) => x.update(dt, time, ctx.palms));
      })
      .catch((e) => console.warn("life-size widow", e));
  }

  /* ---------------------------------------------------------------- the widow */
  function centrepieceWidow(at: THREE.Vector3, span: number) {
    let w: Widow | null = null;
    let gone = false;
    bin.push({ dispose: () => { gone = true; w?.dispose(); } });
    loadWidow()
      .then((widow) => {
        if (gone) return widow.dispose();
        w = widow;
        const box = new THREE.Box3().setFromObject(widow.root);
        const size = box.getSize(new THREE.Vector3());
        widow.root.scale.setScalar(span / Math.max(size.x, size.y, size.z));
        widow.root.position.copy(at);
        // hourglass toward the room's entrance (or, in the rotunda, toward where you arrive)
        group.add(widow.root);
        animators.push((t) => widow.update(t));
        // a specimen in a case is small enough to hold; the giant in the rotunda is not
        if (span < 1) {
          const g = grabbable(widow.root, span * 0.75);
          grabbables.push(g);
          // something to point at (or click) from a distance
          const m = new THREE.Mesh(new THREE.SphereGeometry(span * 0.6, 12, 8), hitMat);
          bin.push(m.geometry);
          m.position.copy(at);
          m.userData.action = { kind: "hold", grab: g } satisfies Action;
          group.add(m);
          hits.unshift(m); // ahead of the case's own hit planes
        }
      })
      .catch((err) => console.warn("[walkthrough] widow failed to load", err));
  }

  /* ---------------------------------------------------------------- API */
  const inThroat = (x: number, z: number) => {
    const p = new THREE.Vector3(x, 0, z);
    return doors.some((d) => {
      const l = throat(p, d);
      return Math.abs(l.x) < DOOR_W / 2 - 0.15 && l.z > -1.0 && l.z < 0.8;
    });
  };
  function intrusion(x: number, z: number): number {
    let d = 0;
    for (const [a, b, c, e] of blocks) if (x > a && x < c && z > b && z < e) d += Math.min(x - a, c - x, z - b, e - z);
    // you may step into a doorway's throat (and through it)
    if (!walkable(x, z) && !inThroat(x, z)) d += outside(x, z) + 0.001;
    return d;
  }
  const v = new THREE.Vector3();
  const throat = (p: THREE.Vector3, d: DoorRec) => {
    v.copy(p).applyMatrix4(d.slot.inv);
    return v;
  };
  const front = (s: Slot, dist: number) => {
    const p = new THREE.Vector3(0, 0, dist).applyMatrix4(s.group.matrixWorld);
    const n = new THREE.Vector3(0, 0, 1).transformDirection(s.group.matrixWorld);
    return { p, n };
  };

  return {
    group,
    hits,
    theme,
    grabbables,
    walkable: (x, z) => intrusion(x, z) === 0,
    intrusion,
    doorAt: (head) => {
      for (const d of doors) {
        const l = throat(head, d);
        if (Math.abs(l.x) < DOOR_W / 2 && l.z < -0.3 && l.z > -2) return d.action;
      }
      return null;
    },
    spawn: (from, at) => {
      if (at) {
        const s = bayFronts.get(at);
        if (s) {
          // back from a door out of the building: step in from it, facing the room
          if (at.startsWith("external.")) {
            const { p, n } = front(s, 1.4);
            return { x: p.x, z: p.z, yaw: yawFacing(n.x, n.z) };
          }
          const { p, n } = front(s, 1.9);
          return { x: p.x, z: p.z, yaw: yawFacing(-n.x, -n.z) };
        }

      }
      if (from) {
        const d = doors.find((dd) => dd.target === from);
        // arrive just inside the door you came through, facing into the room
        if (d) {
          const { p, n } = front(d.slot, 1.4);
          return { x: p.x, z: p.z, yaw: yawFacing(n.x, n.z) };
        }
      }
      return spawnDefault;
    },
    update: (t, dt) => animators.forEach((a) => a(t, dt)),
    dispose: () => {
      group.removeFromParent();
      bin.forEach((b) => b.dispose());
    },
  };
}
