/**
 * LIFE SIZE — a widow at true scale who will walk onto your hand.
 *
 * She lives on a small stand by the Size exhibit. Hold a hand out flat, palm
 * up, beside the stand and keep it still: after a moment she notices, walks
 * to the edge and steps across. On your palm she wanders, turns back at the
 * edges, and walks uphill if you tilt it. Hold your other hand alongside and
 * she will cross to it; hold your hand by the stand and she will go home.
 *
 * Turn your hand over (or shake it, or let the headset lose it) and she
 * drops on a dragline, the way a real widow leaves a perch, and dangles below
 * it. Turn your hand back up and she climbs her line home; lower her onto
 * the stand (or your other palm) and she lets go there. Left dangling she is
 * quietly put back on her stand.
 *
 * Walking is borrowed in spirit from Vesper: no gait table. Each foot steps
 * when the body has carried it too far from its rest position, as long as
 * its neighbours are planted, and a tetrapod-ish rhythm falls out of that.
 * Legs are posed by hinge-constrained CCD on the rig's own joints.
 */
import * as THREE from "three";
import { loadWidowModel } from "@/components/entrance/widow";

export type Surface = {
  /** y = the surface normal, origin at its centre; its world matrix is kept current */
  frame: THREE.Object3D;
  /** how far (m) the frame-space point (x, z) is inside the walkable area; negative outside */
  inside: (x: number, z: number) => number;
  tracked: boolean;
  /** how fast the surface is moving, m/s (smoothed) */
  speed: number;
  /** a stand: never tilts, never vanishes */
  fixed?: boolean;
};

/** an elliptical walkable area, half-axes a (x) and b (z), centred at z = cz */
export const ellipse = (a: number, b: number, cz = 0) => (x: number, z: number) =>
  (1 - Math.hypot(x / a, (z - cz) / b)) * Math.min(a, b);

type Joint = { bone: THREE.Object3D; rest: THREE.Quaternion; axis: THREE.Vector3; angle: number; lim: number };
type Leg = {
  side: number;
  index: number;
  joints: Joint[];
  tip: THREE.Object3D;
  /** rest foot position, body space (y = 0) */
  home: THREE.Vector3;
  /** planted (or swinging) foot, surface-frame space */
  foot: THREE.Vector3;
  swing: { from: THREE.Vector3; to: THREE.Vector3; t: number } | null;
  /** off the surface (just arrived from somewhere else): step as soon as allowed */
  loose: boolean;
};

const UP = new THREE.Vector3(0, 1, 0);
const LIMITS: Record<string, number> = { Coxa: 0.6, Femur: 1.0, Patella: 0.5, Tibia: 0.7, Metatarsus: 0.7, Tarsus: 0.7 };
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** model forward is -X; rotating by yaw about +Y */
const forwardOf = (yaw: number, out: THREE.Vector3) => out.set(-Math.cos(yaw), 0, Math.sin(yaw));
const yawOf = (x: number, z: number) => Math.atan2(z, -x);

export type PalmWidow = {
  update: (dt: number, t: number, others: Surface[]) => void;
  dispose: () => void;
};

/**
 * @param stand  the surface she lives on
 * @param world  where she hangs from when dropping (the room's group)
 * @param bodyLength  metres, head to spinnerets
 */
export async function palmWidow(stand: Surface, world: THREE.Object3D, bodyLength: number): Promise<PalmWidow> {
  const { model, dispose: disposeModel } = await loadWidowModel();
  model.updateMatrixWorld(true);
  const pos = (name: string) => {
    const o = model.getObjectByName(name);
    return o ? new THREE.Vector3().setFromMatrixPosition(o.matrixWorld) : null;
  };
  const head = pos("HeadReference")!;
  const spin = pos("Spinneret_Center")!;
  const centre = pos("BodyCenter") ?? head.clone().lerp(spin, 0.5);
  const L = bodyLength;
  const s = L / Math.abs(spin.x - head.x);

  const tipNames = ["L1", "L2", "L3", "L4", "R1", "R2", "R3", "R4"];
  const footY = tipNames.reduce((a, id) => a + (pos(`Leg_${id}_FootTip`)?.y ?? 0), 0) / 8;
  const offset = new THREE.Vector3(centre.x, footY, centre.z);

  // body: origin on the surface under her centre, facing the model's -X
  const body = new THREE.Group();
  model.scale.setScalar(s);
  model.position.copy(offset).multiplyScalar(-s);
  body.add(model);
  model.traverse((o) => (o.frustumCulled = false));

  // a soft contact shadow, so she sits on the surface instead of floating over it
  const shadowTex = (() => {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const g = c.getContext("2d")!;
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, "rgba(0,0,0,.55)");
    r.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = r;
    g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  })();
  const shadowMat = new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false });
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(L * 2.4, L * 1.9), shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.0004;
  body.add(shadow);

  const legs: Leg[] = tipNames.map((id) => {
    const chain = ["Coxa", "Femur", "Patella", "Tibia", "Metatarsus", "Tarsus"]
      .map((seg) => ({ seg, bone: model.getObjectByName(`Leg_${id}_${seg}`) }))
      .filter((x): x is { seg: string; bone: THREE.Object3D } => !!x.bone);
    const homeModel = pos(`FootHome_${id}`) ?? pos(`Leg_${id}_FootTip`)!;
    const home = homeModel.sub(offset).multiplyScalar(s).setY(0);
    return {
      side: id[0] === "L" ? -1 : 1,
      index: Number(id[1]),
      joints: chain.map(({ seg, bone }) => ({
        bone,
        rest: bone.quaternion.clone(),
        // the rig's hinge is local X; the coxa swings about local Z (dorsal)
        axis: seg === "Coxa" ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0),
        angle: 0,
        lim: LIMITS[seg] ?? 0.6,
      })),
      tip: model.getObjectByName(`Leg_${id}_FootTip`)!,
      home,
      foot: new THREE.Vector3(),
      swing: null,
      loose: false,
    };
  });
  const neighbours = (a: Leg, b: Leg) =>
    (a.side === b.side && Math.abs(a.index - b.index) === 1) || (a.side !== b.side && a.index === b.index);
  const abdomen = model.getObjectByName("Abdomen");
  const abdomenRest = abdomen?.quaternion.clone();
  const spinneret = model.getObjectByName("Spinneret_Center")!;

  /* ------------------------------------------------------------ her state */
  let surface = stand;
  let mode: "surface" | "dangle" = "surface";
  const at = new THREE.Vector3(); // on the surface, frame space (y = 0)
  let yaw = Math.random() * Math.PI * 2;
  let speed = 0;
  let target: THREE.Vector3 | null = null;
  let pause = 1;
  let lift = 0; // body height above the plane right after stepping across, eased to 0
  let cooldown = 0; // after crossing, she stays a while
  let aboard = 0; // seconds on this surface; the stand only calls her back after a good while
  let curious = 0;
  let flipped = 0;
  let lost = 0;

  const SPEED = 2.1 * L;
  const STEP = 0.32 * L;
  const SWING = 0.1;
  const LIFT = 0.22 * L;
  const LEAD = 0.08;

  // scratch
  const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3();
  const pj = new THREE.Vector3(), pe = new THREE.Vector3(), aw = new THREE.Vector3(), cr = new THREE.Vector3();
  const qa = new THREE.Quaternion(), qb = new THREE.Quaternion();
  const inv = new THREE.Matrix4();
  const fwd = new THREE.Vector3();
  const goalW = new THREE.Vector3(); // an IK target (solveLeg uses the v* scratch vectors itself)

  const normalY = (f: THREE.Object3D) => v4.set(0, 1, 0).transformDirection(f.matrixWorld).y;
  const toLocal = (f: THREE.Object3D, worldPoint: THREE.Vector3) => worldPoint.applyMatrix4(inv.copy(f.matrixWorld).invert());

  const desiredFoot = (leg: Leg, out: THREE.Vector3) => {
    out.copy(leg.home).applyAxisAngle(UP, yaw).add(at);
    forwardOf(yaw, fwd);
    return out.addScaledVector(fwd, speed * LEAD).setY(0);
  };

  /** settle on surface `to`: frame-space point p, facing frame-space direction d */
  const settle = (to: Surface, p: THREE.Vector3, d: THREE.Vector3 | null, keepFeet: boolean) => {
    to.frame.updateWorldMatrix(true, false);
    // feet: from wherever they are in the world, into the new frame, to be stepped down properly
    const feetWorld = legs.map((leg) => (keepFeet ? leg.tip.getWorldPosition(new THREE.Vector3()) : null));
    surface = to;
    mode = "surface";
    at.set(p.x, 0, p.z);
    lift = THREE.MathUtils.clamp(p.y, -0.02, 0.03);
    if (d && Math.hypot(d.x, d.z) > 1e-6) yaw = yawOf(d.x, d.z);
    to.frame.add(body);
    body.position.set(at.x, lift, at.z);
    body.quaternion.setFromAxisAngle(UP, yaw);
    legs.forEach((leg, i) => {
      leg.swing = null;
      if (feetWorld[i]) {
        leg.foot.copy(toLocal(to.frame, feetWorld[i]!));
        leg.loose = true;
      } else {
        desiredFoot(leg, leg.foot);
        leg.loose = false;
      }
    });
    target = null;
    pause = 0.4;
    aboard = 0;
    curious = 0;
    flipped = 0;
    lost = 0;
  };

  const goHome = () => {
    settle(stand, v1.set((Math.random() - 0.5) * 0.04, 0, (Math.random() - 0.5) * 0.04), null, false);
    rope.visible = false;
  };

  /* ------------------------------------------------------------ dragline */
  const ropeGeo = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(6), 3));
  const ropeMat = new THREE.LineBasicMaterial({ color: 0xece6d9, transparent: true, opacity: 0.55 });
  const rope = new THREE.Line(ropeGeo, ropeMat);
  rope.frustumCulled = false;
  rope.visible = false;
  world.add(rope);
  let anchorOn: Surface | null = null;
  const anchorLocal = new THREE.Vector3();
  const anchorWorld = new THREE.Vector3();
  const end = new THREE.Vector3();
  const endPrev = new THREE.Vector3();
  let ropeLen = 0;
  let dangling = 0;

  const drop = (keepAnchor: boolean) => {
    body.updateWorldMatrix(true, true);
    spinneret.getWorldPosition(end);
    endPrev.copy(end);
    anchorWorld.copy(end);
    anchorOn = keepAnchor ? surface : null;
    if (anchorOn) anchorLocal.copy(at);
    world.attach(body);
    mode = "dangle";
    ropeLen = 0.004;
    dangling = 0;
    rope.visible = true;
  };

  /* ------------------------------------------------------------ legs */
  const solveLeg = (leg: Leg, targetWorld: THREE.Vector3) => {
    for (let it = 0; it < 4; it++) {
      for (let j = leg.joints.length - 1; j >= 0; j--) {
        const J = leg.joints[j];
        pj.setFromMatrixPosition(J.bone.matrixWorld);
        pe.setFromMatrixPosition(leg.tip.matrixWorld);
        aw.copy(J.axis).transformDirection(J.bone.matrixWorld);
        v1.subVectors(pe, pj);
        v2.subVectors(targetWorld, pj);
        v1.addScaledVector(aw, -v1.dot(aw));
        v2.addScaledVector(aw, -v2.dot(aw));
        if (v1.lengthSq() < 1e-14 || v2.lengthSq() < 1e-14) continue;
        const ang = Math.atan2(aw.dot(cr.crossVectors(v1, v2)), v1.dot(v2));
        J.angle = THREE.MathUtils.clamp(J.angle + ang * 0.7, -J.lim, J.lim);
        J.bone.quaternion.copy(J.rest).multiply(qa.setFromAxisAngle(J.axis, J.angle));
        J.bone.updateMatrixWorld(true);
      }
      if (pe.setFromMatrixPosition(leg.tip.matrixWorld).distanceToSquared(targetWorld) < (0.02 * L) ** 2) break;
    }
  };

  const relaxLegs = (k: number) => {
    for (const leg of legs)
      for (const J of leg.joints) {
        J.angle *= 1 - k;
        J.bone.quaternion.copy(J.rest).multiply(qa.setFromAxisAngle(J.axis, J.angle));
      }
  };

  const stepFeet = (dt: number) => {
    // finish swings
    for (const leg of legs) {
      if (!leg.swing) continue;
      const w = leg.swing;
      w.t = Math.min(1, w.t + dt / SWING);
      const e = w.t * w.t * (3 - 2 * w.t);
      leg.foot.lerpVectors(w.from, w.to, e);
      leg.foot.y += Math.sin(Math.PI * e) * LIFT;
      if (w.t >= 1) {
        leg.foot.copy(w.to);
        leg.swing = null;
      }
    }
    // start new ones: the legs that have drifted furthest, if their neighbours are down
    const swinging = legs.filter((l) => l.swing);
    if (swinging.length >= 4) return;
    const wants = legs
      .filter((l) => !l.swing)
      .map((l) => ({ l, d: desiredFoot(l, new THREE.Vector3()) }))
      .map((x) => ({ ...x, drift: x.l.loose ? 1e3 : Math.hypot(x.l.foot.x - x.d.x, x.l.foot.z - x.d.z) }))
      .filter((x) => x.drift > STEP)
      .sort((a, b) => b.drift - a.drift);
    for (const { l, d } of wants) {
      if (swinging.length >= 4) break;
      if (swinging.some((o) => neighbours(o, l))) continue;
      l.swing = { from: l.foot.clone(), to: d, t: 0 };
      l.loose = false;
      swinging.push(l);
    }
  };

  /* ------------------------------------------------------------ deciding */
  const pickWander = () => {
    for (let i = 0; i < 16; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 0.6 * L + Math.random() * 3.5 * L;
      const x = at.x + Math.cos(a) * r, z = at.z + Math.sin(a) * r;
      if (surface.inside(x, z) > 0.9 * L) return new THREE.Vector3(x, 0, z);
    }
    return new THREE.Vector3(0, 0, 0); // the middle is always fine
  };

  /** another surface, held still and flat close by */
  const lure = (others: Surface[]) => {
    body.getWorldPosition(v3);
    let best: Surface | null = null;
    let bestD = 0.12;
    for (const o of [stand, ...others]) {
      if (o === surface || !o.tracked || o.speed > 0.3 || normalY(o.frame) < 0.55) continue;
      if (o === stand && aboard < 15) continue; // she's only just arrived on your hand
      const l = toLocal(o.frame, v1.copy(v3));
      if (Math.abs(l.y) > 0.06) continue;
      // distance to the nearest walkable edge of that surface
      const d = Math.max(0, -o.inside(l.x, l.z));
      if (d < bestD) {
        bestD = d;
        best = o;
      }
    }
    return best;
  };

  const crossing = (others: Surface[]) => {
    // the point just ahead of her head: is it on something else?
    // (her legs span about three body lengths, so she can reach across a small gap)
    forwardOf(yaw, fwd);
    for (const reach of [0.7, 1.6, 2.5]) {
      v1.copy(at).addScaledVector(fwd, reach * L);
      surface.frame.localToWorld(v1);
      for (const o of [stand, ...others]) {
        if (o === surface || !o.tracked || normalY(o.frame) < 0.4) continue;
        const l = toLocal(o.frame, v2.copy(v1));
        if (Math.abs(l.y) < 0.03 && o.inside(l.x, l.z) > 0.15 * L) return { o, reach };
      }
    }
    return null;
  };

  const updateSurface = (dt: number, t: number, others: Surface[]) => {
    const f = surface.frame;
    f.updateWorldMatrix(true, false);
    const ny = normalY(f);
    cooldown = Math.max(0, cooldown - dt);
    aboard += dt;

    if (!surface.fixed) {
      lost = surface.tracked ? 0 : lost + dt;
      flipped = ny < -0.15 ? flipped + dt : 0;
      if (lost > 0.35) return drop(false);
      if (flipped > 0.5 || surface.speed > 1.8) return drop(true);
    }

    // where to go
    let goal: THREE.Vector3 | null = null;
    let leaving = false;
    if (!surface.fixed && ny < 0.5) {
      // tilted: walk uphill, as spiders do
      const u = v2.set(0, 1, 0).transformDirection(inv.copy(f.matrixWorld).invert());
      const n = Math.hypot(u.x, u.z) || 1;
      goal = v3.set(at.x + (u.x / n) * 2 * L, 0, at.z + (u.z / n) * 2 * L);
      if (surface.inside(goal.x, goal.z) < 0.5 * L) goal = null;
      target = null;
    } else {
      const o = cooldown > 0 ? null : lure(others);
      curious = o ? curious + dt : 0;
      if (o && curious > 0.6) {
        // head for the nearest edge toward it
        o.frame.getWorldPosition(v2);
        const l = toLocal(f, v2);
        const d = Math.hypot(l.x - at.x, l.z - at.z) || 1;
        goal = v3.set(at.x + ((l.x - at.x) / d) * 3 * L, 0, at.z + ((l.z - at.z) / d) * 3 * L);
        leaving = true;
        target = null;
      } else {
        if (target && Math.hypot(target.x - at.x, target.z - at.z) < 0.3 * L) {
          target = null;
          pause = 0.6 + Math.random() * 2.6;
        }
        if (!target && (pause -= dt) <= 0) target = pickWander();
        goal = target;
      }
    }

    // turn, then walk
    let want = 0;
    if (goal) {
      const dx = goal.x - at.x, dz = goal.z - at.z;
      const err = wrap(yawOf(dx, dz) - yaw);
      yaw += THREE.MathUtils.clamp(err, -3.2 * dt, 3.2 * dt);
      if (Math.abs(err) < 0.5) want = SPEED * Math.min(1, Math.hypot(dx, dz) / L + (leaving ? 1 : 0.25));
    }
    speed += (want - speed) * Math.min(1, dt * 6);
    forwardOf(yaw, fwd);
    const nx = at.x + fwd.x * speed * dt, nz = at.z + fwd.z * speed * dt;
    if (surface.inside(nx, nz) > 0.25 * L) at.set(nx, 0, nz);
    else {
      const c = crossing(others);
      if (c) {
        const o = c.o;
        v1.copy(at).addScaledVector(fwd, (c.reach - 0.2) * L);
        surface.frame.localToWorld(v1);
        const p = toLocal(o.frame, v1.clone());
        forwardOf(yaw, v2).transformDirection(surface.frame.matrixWorld);
        const d = v2.transformDirection(inv.copy(o.frame.matrixWorld).invert());
        settle(o, p, d, true);
        cooldown = 3.5;
        return;
      }
      speed = 0;
      target = null;
    }

    lift *= Math.exp(-dt * 9);
    body.position.set(at.x, lift, at.z);
    body.quaternion.setFromAxisAngle(UP, yaw);
    stepFeet(dt);

    // a little life in the abdomen
    if (abdomen && abdomenRest)
      abdomen.quaternion.copy(abdomenRest).multiply(qb.setFromAxisAngle(v1.set(1, 0, 0), Math.sin(t * 1.3) * 0.02));

    body.updateWorldMatrix(true, true);
    for (const leg of legs) solveLeg(leg, goalW.copy(leg.foot).applyMatrix4(f.matrixWorld));
  };

  const updateDangle = (dt: number, others: Surface[]) => {
    dangling += dt;
    const live = anchorOn && anchorOn.tracked;
    if (live) {
      anchorOn!.frame.updateWorldMatrix(true, false);
      anchorWorld.copy(anchorLocal).applyMatrix4(anchorOn!.frame.matrixWorld);
    }
    const climb = live && dangling > 0.8 && normalY(anchorOn!.frame) > 0.35;
    if (climb) ropeLen -= 0.07 * dt;
    else ropeLen = Math.min(0.3, ropeLen + 0.14 * dt);

    // a pendulum on a line: verlet, then keep within the line's length
    const vx = (end.x - endPrev.x) * 0.995, vy = (end.y - endPrev.y) * 0.995, vz = (end.z - endPrev.z) * 0.995;
    endPrev.copy(end);
    end.x += vx;
    end.y += vy - 9.8 * dt * dt;
    end.z += vz;
    v1.subVectors(end, anchorWorld);
    if (v1.length() > ropeLen) end.copy(anchorWorld).addScaledVector(v1.normalize(), ropeLen);

    // hang from the spinnerets, head down, slowly turning on the line
    yaw += 0.35 * dt;
    body.quaternion.setFromAxisAngle(UP, yaw).multiply(qb.setFromAxisAngle(v2.set(0, 0, 1), Math.PI / 2));
    relaxLegs(Math.min(1, dt * 3));
    body.updateWorldMatrix(true, true);
    spinneret.getWorldPosition(v2);
    body.position.add(v3.subVectors(end, v2));
    body.updateWorldMatrix(true, true);

    const p = ropeGeo.attributes.position as THREE.BufferAttribute;
    p.setXYZ(0, anchorWorld.x, anchorWorld.y, anchorWorld.z);
    p.setXYZ(1, end.x, end.y, end.z);
    p.needsUpdate = true;
    // the line lives in the room's group; the room sits at the origin, so world = local

    // back up the line
    if (climb && ropeLen < 0.6 * L) {
      rope.visible = false;
      return settle(anchorOn!, anchorLocal.clone().setY(0.004), null, true);
    }
    // lowered onto something flat
    body.getWorldPosition(v3);
    v3.y -= 0.3 * L;
    for (const o of [stand, ...others]) {
      if (!o.tracked || normalY(o.frame) < 0.5) continue;
      const l = toLocal(o.frame, v1.copy(v3));
      if (l.y > -0.008 && l.y < 0.02 && o.inside(l.x, l.z) > 0.5 * L) {
        rope.visible = false;
        settle(o, l.clone(), null, true);
        cooldown = 3;
        return;
      }
    }
    // nobody came for her
    if (dangling > 12 && !climb) goHome();
  };

  goHome();
  if (new URLSearchParams(window.location.search).has("debug"))
    Object.assign(window, {
      __palm: () => ({
        mode,
        on: surface === stand ? "stand" : "palm",
        at: body.getWorldPosition(new THREE.Vector3()).toArray().map((n) => +n.toFixed(4)),
        rope: +ropeLen.toFixed(3),
        swinging: legs.filter((l) => l.swing).length,
        feetErr: +Math.max(...legs.map((l) => l.tip.getWorldPosition(new THREE.Vector3()).distanceTo(l.foot.clone().applyMatrix4(surface.frame.matrixWorld)))).toFixed(4),
      }),
    });

  return {
    update: (dt, t, others) => {
      dt = Math.min(dt, 0.05);
      if (mode === "dangle") updateDangle(dt, others);
      else updateSurface(dt, t, others);
    },
    dispose: () => {
      body.removeFromParent();
      rope.removeFromParent();
      ropeGeo.dispose();
      ropeMat.dispose();
      shadow.geometry.dispose();
      shadowMat.dispose();
      shadowTex.dispose();
      disposeModel();
    },
  };
}
