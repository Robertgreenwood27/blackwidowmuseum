/**
 * THE WALKTHROUGH ENGINE — one renderer, one visitor, one room at a time.
 *
 * Only the room you're standing in exists. Stepping through a doorway fades
 * to black, disposes the room, builds the next from the plan and fades back.
 * That keeps a standalone headset (Quest) comfortable however large the
 * collection grows: a 20-bay gallery costs the same whether the museum has
 * 7 vaults or 70.
 *
 * Controls
 *   Headset  left stick: walk · right stick: push forward to aim a teleport
 *            arc, release to jump; left/right to snap-turn · trigger: read
 *            the case you point at, or go through the door you point at ·
 *            B / Y: set your eye height to standing (if you feel too low) ·
 *            grip (squeeze): pick up a specimen within reach; point at one
 *            and squeeze to pull it to your hand; let go and it goes home
 *   Hands    (hand tracking) pinch = trigger: read, go, pick up; pinch at
 *            the floor to step there. Hands are drawn as cotton gloves.
 *   Desktop  click to look around (mouse) · WASD / arrows to walk ·
 *            click a case to read it, a doorway to go through, a specimen
 *            to hold it (move the mouse to turn it, click to put it back)
 */
import * as THREE from "three";
import type { Plan, PlanText } from "../types";
import { ROTUNDA } from "../types";
import { loadKit, type Kit } from "./kit";
import { loadFonts, makePanel, SILK_3, type Block, type Fonts, type Panel } from "./panels";
import { buildRoom, type Action, type BuiltRoom } from "./room";
import { ellipse, type Surface } from "./palm";
import { Holding, type Grabbable } from "./grab";
import { XRControllerModelFactory } from "three/examples/jsm/webxr/XRControllerModelFactory.js";
import { XRHandModelFactory } from "three/examples/jsm/webxr/XRHandModelFactory.js";

export type EngineEvents = {
  onRoom: (roomId: string, title: string, href: string | null) => void;
  onRead: (id: string) => void;
  onXR: (presenting: boolean) => void;
  onInspect?: (holding: boolean) => void;
};

export type Engine = {
  enterVR: () => Promise<void>;
  vrSupported: Promise<boolean>;
  dispose: () => void;
};

const EYE = 1.6; // desktop eye height
const STAND = 1.65; // eye height a visitor is lifted to in a headset when the floor is unknown or they sit
const WALK = 1.7; // m/s
const SNAP = Math.PI / 6;
const FADE = 0.22; // seconds each way

export async function startEngine(host: HTMLElement, plan: Plan, start: { room: string; at?: string }, ev: EngineEvents): Promise<Engine> {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType("local-floor");
  renderer.xr.setFoveation(0.6);
  host.appendChild(renderer.domElement);
  renderer.domElement.style.display = "block";

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x050506);
  const camera = new THREE.PerspectiveCamera(70, 1, 0.05, 120);
  camera.rotation.order = "YXZ";
  camera.position.y = EYE;
  const dolly = new THREE.Group(); // the visitor's floor: moved by walking, teleporting, turning
  dolly.add(camera);
  scene.add(dolly);

  const [kit, fonts]: [Kit, Fonts] = await Promise.all([loadKit(), loadFonts()]);
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  /* ---------------------------------------------------------------- fade */
  const fadeMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 1, depthTest: false, depthWrite: false, side: THREE.BackSide });
  const fadeMesh = new THREE.Mesh(new THREE.SphereGeometry(0.3, 16, 12), fadeMat);
  fadeMesh.renderOrder = 1000;
  camera.add(fadeMesh);
  let fadeTarget = 0;

  /* ---------------------------------------------------------------- head helpers */
  const head = new THREE.Vector3();
  const headWorld = () => camera.getWorldPosition(head);
  const headYaw = () => {
    const d = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.getWorldQuaternion(new THREE.Quaternion()));
    return Math.atan2(-d.x, -d.z);
  };
  /** Put the visitor's *head* (not the dolly origin) at x,z, facing yaw. */
  const place = (x: number, z: number, yaw: number) => {
    if (renderer.xr.isPresenting) {
      // rotate the dolly so the head faces yaw, then shift so the head lands on x,z
      dolly.rotation.y += yaw - headYaw();
      dolly.updateMatrixWorld(true);
      headWorld();
      dolly.position.x += x - head.x;
      dolly.position.z += z - head.z;
    } else {
      dolly.position.set(x, 0, z);
      dolly.rotation.y = yaw;
      pitch = 0;
    }
  };

  /* ---------------------------------------------------------------- rooms */
  let room: BuiltRoom | null = null;
  let roomId = "";
  let busy = false;
  const wait = (s: number) => new Promise((r) => setTimeout(r, s * 1000));
  const holding = new Holding(scene);

  async function goTo(next: string, at?: string) {
    if (busy || !plan.rooms[next]) return;
    busy = true;
    closeReader();
    fadeTarget = 1;
    await wait(FADE);
    const from = roomId;
    // put every specimen back before the room comes down
    stopInspecting(false);
    hands.forEach((h) => (h.held = null));
    holding.settleAll();
    room?.dispose();
    room = null;
    renderer.renderLists.dispose();
    const r = plan.rooms[next];
    room = await buildRoom(r, { plan, kit, fonts, anisotropy, palms });
    scene.add(room.group);
    scene.fog = new THREE.FogExp2(room.theme.fog, room.theme.fogDensity);
    roomId = next;
    const s = room.spawn(from || null, at);
    place(s.x, s.z, s.yaw);
    ev.onRoom(next, r.intro?.title ?? "The Rotunda", r.intro?.href ?? null);
    const url = new URL(window.location.href);
    url.searchParams.set("at", next === ROTUNDA ? "" : (at ?? next));
    if (!url.searchParams.get("at")) url.searchParams.delete("at");
    window.history.replaceState(null, "", url);
    await wait(0.05);
    fadeTarget = 0;
    busy = false;
  }

  /**
   * Leave the building for another site (Vesper). We navigate while the
   * headset session is still running: a browser that supports WebXR
   * navigation can then carry you straight into the next experience
   * (it fires "sessiongranted" there). Otherwise the session simply ends.
   * The destination is told where to send you back: this doorway.
   */
  async function leave(url: string, from: string) {
    if (busy) return;
    busy = true;
    closeReader();
    fadeTarget = 1;
    await wait(FADE + 0.1);
    const back = new URL("/vr", window.location.origin);
    back.searchParams.set("at", from);
    const to = new URL(url);
    to.searchParams.set("from", "museum");
    to.searchParams.set("return", back.toString());
    window.location.assign(to.toString());
  }

  /* ---------------------------------------------------------------- reader */
  let reader: Panel | null = null;
  function readerBlocks(t: PlanText): { left: Block[]; right: Block[] } {
    const left: Block[] = [
      { t: "label", text: [t.accession, t.hall].filter(Boolean).join(" · "), size: 22 },
      { t: "title", text: t.title, size: 84, gap: 6 },
    ];
    if (t.kicker) left.push({ t: "text", text: t.kicker, size: 36, font: "display", italic: true, color: "rgba(236,230,217,.75)" });
    if (t.summary) left.push({ t: "text", text: t.summary, size: 30, gap: 6 });
    left.push({ t: "rule" });
    if (t.figures.length) left.push({ t: "figures", items: t.figures, size: 88, gap: 4 });
    const right: Block[] = [{ t: "label", text: `Observations · ${t.observations.length}`, size: 22 }];
    right.push({
      t: "list",
      gap: 10,
      size: 27,
      items: t.observations.map((o, i) => ({ text: o.text + (o.debated ? " (debated)" : ""), mark: String(i + 1).padStart(2, "0") })),
    });
    if (t.terms.length) {
      right.push({ t: "rule", gap: 6 }, { t: "label", text: "Terms", size: 22 }, { t: "terms", items: t.terms, size: 25, gap: 8 });
    }
    right.push({ t: "rule", gap: 6 }, {
      t: "label", size: 18, color: SILK_3,
      text: `${t.sources} sources — full citations at ${t.href} on the website · Trigger / click to close`,
    });
    return { left, right };
  }
  function openReader(t: PlanText) {
    closeReader();
    const { left, right } = readerBlocks(t);
    reader = makePanel(fonts, left, { width: 2.1, columns: [right], ppm: 1000, border: true, board: "#0b0a0d", pad: 0.08, maxAnisotropy: anisotropy });
    // float it in front of the visitor at reading distance, top a little above the eyes
    headWorld();
    const yaw = headYaw();
    const dir = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
    const holder = new THREE.Group();
    holder.position.copy(head).addScaledVector(dir, 1.55);
    holder.position.y = head.y + Math.min(0.35, reader.height * 0.3);
    holder.rotation.y = yaw;
    const h = Math.min(reader.height, 2.2);
    const s = h / reader.height;
    reader.mesh.scale.setScalar(s);
    reader.mesh.position.set((-reader.width * s) / 2, 0, 0);
    // always drawn over the room, so it never clips into a frame or a wall
    reader.mesh.renderOrder = 50;
    const rm = reader.mesh.material as THREE.MeshBasicMaterial;
    rm.depthTest = false;
    rm.depthWrite = false;
    holder.add(reader.mesh);
    reader.mesh.userData.holder = holder;
    scene.add(holder);
    ev.onRead(t.id);
  }
  function closeReader() {
    if (!reader) return;
    (reader.mesh.userData.holder as THREE.Group).removeFromParent();
    reader.dispose();
    reader = null;
  }

  /* ---------------------------------------------------------------- pointing */
  const ray = new THREE.Raycaster();
  ray.far = 12;
  const pick = (origin: THREE.Vector3, dir: THREE.Vector3): { action: Action; point: THREE.Vector3 } | null => {
    if (!room) return null;
    ray.set(origin, dir);
    const hit = ray.intersectObjects(room.hits, false)[0];
    return hit ? { action: hit.object.userData.action as Action, point: hit.point } : null;
  };
  const act = (a: Action) => {
    if (a.kind === "go") void goTo(a.target);
    else if (a.kind === "leave") void leave(a.url, a.from);
    else if (a.kind === "read") openReader(a.text);
    else if (!renderer.xr.isPresenting) startInspecting(a.grab);
  };
  const trigger = (origin: THREE.Vector3, dir: THREE.Vector3) => {
    if (busy) return;
    if (reader) return closeReader();
    const p = pick(origin, dir);
    if (p) act(p.action);
  };

  /* ---------------------------------------------------------------- desktop */
  let pitch = 0;
  const keys = new Set<string>();
  const onKey = (e: KeyboardEvent) => {
    if (e.type === "keydown") keys.add(e.code);
    else keys.delete(e.code);
  };
  /* desktop: hold a specimen up in front of you and turn it with the mouse */
  let inspecting: Grabbable | null = null;
  const qa = new THREE.Quaternion();
  function startInspecting(g: Grabbable) {
    if (holding.isHeld(g)) return;
    holding.grab(g, camera);
    g.object.position.set(0, -0.03, -0.62);
    g.object.quaternion.identity(); // her underside, and the hourglass, toward you
    inspecting = g;
    ev.onInspect?.(true);
  }
  function stopInspecting(animate = true) {
    if (!inspecting) return;
    if (animate) holding.release(inspecting);
    inspecting = null;
    ev.onInspect?.(false);
  }
  const onMouseMove = (e: MouseEvent) => {
    if (document.pointerLockElement !== renderer.domElement) return;
    if (inspecting) {
      const o = inspecting.object;
      o.quaternion.premultiply(qa.setFromAxisAngle(new THREE.Vector3(0, 1, 0), e.movementX * 0.006));
      o.quaternion.premultiply(qa.setFromAxisAngle(new THREE.Vector3(1, 0, 0), e.movementY * 0.006));
      return;
    }
    dolly.rotation.y -= e.movementX * 0.0022;
    pitch = THREE.MathUtils.clamp(pitch - e.movementY * 0.0022, -1.3, 1.3);
  };
  const onClick = () => {
    if (renderer.xr.isPresenting) return;
    if (inspecting) return stopInspecting();
    if (document.pointerLockElement !== renderer.domElement) {
      renderer.domElement.requestPointerLock?.();
      return;
    }
    const o = camera.getWorldPosition(new THREE.Vector3());
    const d = camera.getWorldDirection(new THREE.Vector3());
    trigger(o, d);
  };
  window.addEventListener("keydown", onKey);
  window.addEventListener("keyup", onKey);
  document.addEventListener("mousemove", onMouseMove);
  renderer.domElement.addEventListener("click", onClick);

  // desktop crosshair target ring
  const reticle = new THREE.Mesh(
    new THREE.RingGeometry(0.012, 0.018, 24),
    new THREE.MeshBasicMaterial({ color: 0xece6d9, transparent: true, opacity: 0.8, depthTest: false }),
  );
  reticle.renderOrder = 999;
  reticle.visible = false;
  scene.add(reticle);

  /* ---------------------------------------------------------------- headset */
  type Hand = {
    ctl: THREE.Group; // target-ray space: where you point
    grip: THREE.Group; // grip space: where you hold
    handSpace: THREE.XRHandSpace; // tracked hand joints (hand tracking only)
    source: XRInputSource | null;
    beam: THREE.Line;
    dot: THREE.Mesh;
    held: Grabbable | null;
  };
  const controllerModels = new XRControllerModelFactory().setPath("/models/xr");
  // tracked hands, dressed as the white cotton gloves curators handle specimens in
  const glove = new THREE.MeshLambertMaterial({ color: 0xe9e3d6 });
  const handModels = new XRHandModelFactory(null, (model: THREE.Object3D) =>
    model.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).material = glove;
    }),
  ).setPath("/models/xr/generic-hand/");
  const beamGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1)]);
  const beamMat = new THREE.LineBasicMaterial({ color: 0xece6d9, transparent: true, opacity: 0.45 });
  const dotGeo = new THREE.SphereGeometry(0.012, 10, 8);
  const dotMat = new THREE.MeshBasicMaterial({ color: 0xece6d9 });
  const tipGeo = new THREE.SphereGeometry(0.008, 10, 8);
  const hands: Hand[] = [0, 1].map((i) => {
    const ctl = renderer.xr.getController(i);
    const beam = new THREE.Line(beamGeo, beamMat);
    beam.visible = false;
    ctl.add(beam);
    ctl.add(new THREE.Mesh(tipGeo, dotMat)); // a little silk bead at the controller tip
    const dot = new THREE.Mesh(dotGeo, dotMat);
    dot.visible = false;
    scene.add(dot);
    dolly.add(ctl);
    const grip = renderer.xr.getControllerGrip(i);
    grip.add(controllerModels.createControllerModel(grip));
    dolly.add(grip);
    const handSpace = renderer.xr.getHand(i);
    handSpace.add(handModels.createHandModel(handSpace, "mesh"));
    dolly.add(handSpace);
    const h: Hand = { ctl, grip, handSpace, source: null, beam, dot, held: null };
    ctl.addEventListener("connected", (e) => (h.source = (e as unknown as { data: XRInputSource }).data));
    ctl.addEventListener("disconnected", () => {
      if (h.held) release(h);
      h.source = null;
    });
    // trigger (or pinch): pick up what's in reach, else read / go / pull a specimen to you
    ctl.addEventListener("selectstart", () => {
      if (aiming || busy) return;
      if (reader) return closeReader();
      if (grabNear(h)) return;
      const o = ctl.getWorldPosition(new THREE.Vector3());
      const d = new THREE.Vector3(0, 0, -1).applyQuaternion(ctl.getWorldQuaternion(new THREE.Quaternion()));
      const p = pick(o, d);
      if (p?.action.kind === "hold") return grabFar(h, p.action.grab);
      if (p) return act(p.action);
      if (h.source?.hand) stepTo(o, d); // hands have no thumbsticks: pinch at the floor to step there
    });
    ctl.addEventListener("selectend", () => h.held && release(h));
    // grip button: grab only
    ctl.addEventListener("squeezestart", () => {
      if (busy || grabNear(h)) return;
      const o = ctl.getWorldPosition(new THREE.Vector3());
      const d = new THREE.Vector3(0, 0, -1).applyQuaternion(ctl.getWorldQuaternion(new THREE.Quaternion()));
      const p = pick(o, d);
      if (p?.action.kind === "hold") grabFar(h, p.action.grab);
    });
    ctl.addEventListener("squeezeend", () => h.held && release(h));
    return h;
  });

  /* ---------------------------------------------------------------- palms */
  // Each hand as a flat surface a life-size widow can walk on (palm.ts):
  // a tracked hand's palm, or, holding a controller, its face.
  type Palm = Surface & { kind: "hand" | "pad"; debug: { p: THREE.Vector3; tilt: number } | null; seen: boolean };
  const palmArea = ellipse(0.036, 0.048, -0.004);
  const padArea = ellipse(0.022, 0.022);
  const palms: Palm[] = hands.map(() => {
    const frame = new THREE.Object3D();
    scene.add(frame);
    const p: Palm = {
      frame, kind: "hand", tracked: false, speed: 0, debug: null, seen: false,
      inside: (x, z) => (p.kind === "hand" ? palmArea(x, z) : padArea(x, z)),
    };
    return p;
  });
  // the face of a Quest controller, in grip space (from the controller model's button layout)
  const PAD_AT = new THREE.Vector3(0, 0.011, -0.021);
  const PAD_Q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0.8, -0.6));
  const PALM_SKIN = 0.013; // palm surface above the joints' centre line
  const pj = (hs: THREE.XRHandSpace, n: string, out: THREE.Vector3) => {
    const j = hs.joints[n as XRHandJoint];
    return j && j.visible ? j.getWorldPosition(out) : null;
  };
  const pw = new THREE.Vector3(), pm = new THREE.Vector3(), pi = new THREE.Vector3(), pk = new THREE.Vector3();
  const pAlong = new THREE.Vector3(), pAcross = new THREE.Vector3(), pN = new THREE.Vector3(), pX = new THREE.Vector3();
  const pTo = new THREE.Vector3(), pQ = new THREE.Quaternion(), pM = new THREE.Matrix4();
  function updatePalms(dt: number) {
    hands.forEach((h, i) => {
      const p = palms[i];
      let ok = false;
      if (p.debug) {
        pTo.copy(p.debug.p);
        pQ.setFromAxisAngle(new THREE.Vector3(0, 0, 1), p.debug.tilt);
        p.kind = "hand";
        ok = true;
      } else if (renderer.xr.isPresenting && h.source?.hand) {
        const hs = h.handSpace;
        if (pj(hs, "wrist", pw) && pj(hs, "middle-finger-phalanx-proximal", pm) && pj(hs, "index-finger-phalanx-proximal", pi) && pj(hs, "pinky-finger-phalanx-proximal", pk)) {
          pAlong.subVectors(pm, pw).normalize(); // toward the fingers
          pAcross.subVectors(pi, pk);
          pN.crossVectors(pAcross, pAlong).normalize();
          if (h.source.handedness === "left") pN.negate(); // out of the palm, either hand
          const z = pAlong.negate().addScaledVector(pN, pAlong.dot(pN) * -1).normalize(); // toward the wrist
          pX.crossVectors(pN, z);
          pM.makeBasis(pX, pN, z);
          pQ.setFromRotationMatrix(pM);
          pTo.copy(pw).lerp(pm, 0.55).addScaledVector(pN, PALM_SKIN);
          p.kind = "hand";
          ok = true;
        }
      } else if (renderer.xr.isPresenting && h.source && !h.source.hand) {
        h.grip.updateWorldMatrix(true, false);
        pTo.copy(PAD_AT).applyMatrix4(h.grip.matrixWorld);
        pQ.setFromRotationMatrix(pM.extractRotation(h.grip.matrixWorld)).multiply(PAD_Q);
        p.kind = "pad";
        ok = true;
      }
      if (ok) {
        const k = p.seen ? 1 - Math.exp(-dt * 30) : 1; // tracking jitters; she shouldn't
        const moved = p.seen ? p.frame.position.distanceTo(pTo) : 0;
        p.frame.position.lerp(pTo, k);
        p.frame.quaternion.slerp(pQ, k);
        p.speed += ((p.seen ? moved / Math.max(dt, 1e-3) : 0) - p.speed) * Math.min(1, dt * 8);
        p.frame.updateMatrixWorld(true);
      }
      p.seen = ok;
      p.tracked = ok;
    });
  }

  /** Where this hand holds things: between thumb and finger, or the controller's grip. */
  const holdPoint = (h: Hand) => {
    const j = h.handSpace.joints;
    if (h.source?.hand && j["index-finger-tip"] && j["thumb-tip"]) {
      const a = j["index-finger-tip"].getWorldPosition(new THREE.Vector3());
      return a.add(j["thumb-tip"].getWorldPosition(new THREE.Vector3())).multiplyScalar(0.5);
    }
    return h.grip.getWorldPosition(new THREE.Vector3());
  };
  const holder = (h: Hand): THREE.Object3D => (h.source?.hand ? (h.handSpace.joints["wrist"] ?? h.handSpace) : h.grip);
  const buzz = (h: Hand, v = 0.45, ms = 35) => {
    const act = h.source?.gamepad?.hapticActuators?.[0] as unknown as { pulse?: (v: number, ms: number) => void } | undefined;
    act?.pulse?.(v, ms);
  };
  function grabNear(h: Hand): boolean {
    if (!room || h.held) return false;
    const p = holdPoint(h);
    const g = room.grabbables.find((x) => !holding.isHeld(x) && x.object.getWorldPosition(new THREE.Vector3()).distanceTo(p) < x.radius + 0.06);
    if (!g) return false;
    holding.grab(g, holder(h));
    h.held = g;
    buzz(h);
    return true;
  }
  function grabFar(h: Hand, g: Grabbable) {
    if (h.held || holding.isHeld(g)) return;
    // she comes to your hand, a little in front of it
    const d = new THREE.Vector3(0, 0, -1).applyQuaternion(h.ctl.getWorldQuaternion(new THREE.Quaternion()));
    holding.grab(g, holder(h), holdPoint(h).addScaledVector(d, 0.12));
    h.held = g;
    buzz(h, 0.6, 50);
  }
  function release(h: Hand) {
    if (!h.held) return;
    holding.release(h.held);
    h.held = null;
    buzz(h, 0.2, 20);
  }
  /** Step to where a pointing ray meets the floor (hand tracking). */
  function stepTo(o: THREE.Vector3, d: THREE.Vector3) {
    if (d.y > -0.05 || !room) return;
    const p = o.clone().addScaledVector(d, -o.y / d.y);
    if (p.distanceTo(o) < 10 && room.walkable(p.x, p.z)) place(p.x, p.z, headYaw());
  }

  // teleport arc
  const ARC_N = 48;
  const arcGeo = new THREE.BufferGeometry();
  arcGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(ARC_N * 3), 3));
  const arcMat = new THREE.LineBasicMaterial({ color: 0xece6d9, transparent: true, opacity: 0.8 });
  const arc = new THREE.Line(arcGeo, arcMat);
  arc.frustumCulled = false;
  arc.visible = false;
  scene.add(arc);
  const marker = new THREE.Mesh(new THREE.RingGeometry(0.18, 0.24, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xece6d9, transparent: true, opacity: 0.9 }));
  marker.visible = false;
  scene.add(marker);
  let aiming = false;
  let aimValid = false;
  const aimPoint = new THREE.Vector3();
  let snapReady = true;

  const castArc = (ctl: THREE.Group) => {
    const p = ctl.getWorldPosition(new THREE.Vector3());
    const v = new THREE.Vector3(0, 0, -1).applyQuaternion(ctl.getWorldQuaternion(new THREE.Quaternion())).multiplyScalar(7);
    const pos = arcGeo.attributes.position as THREE.BufferAttribute;
    let n = 0;
    aimValid = false;
    for (let i = 0; i < ARC_N; i++) {
      pos.setXYZ(i, p.x, p.y, p.z);
      n = i + 1;
      if (p.y <= 0.01 && i > 0) {
        aimPoint.set(p.x, 0, p.z);
        aimValid = !!room?.walkable(p.x, p.z);
        break;
      }
      p.addScaledVector(v, 0.03);
      v.y -= 9.8 * 0.03;
    }
    for (let i = n; i < ARC_N; i++) pos.setXYZ(i, p.x, p.y, p.z);
    pos.needsUpdate = true;
    arcMat.opacity = aimValid ? 0.85 : 0.25;
    marker.visible = aimValid;
    marker.position.copy(aimPoint).setY(0.01);
  };

  const vrSupported = (async () => {
    try {
      return !!(await navigator.xr?.isSessionSupported("immersive-vr"));
    } catch {
      return false;
    }
  })();

  async function enterVR() {
    if (!navigator.xr) return;
    const session = await navigator.xr.requestSession("immersive-vr", {
      optionalFeatures: ["local-floor", "bounded-floor", "hand-tracking"],
    });
    await renderer.xr.setSession(session);
    if (document.pointerLockElement) document.exitPointerLock();
    session.addEventListener("end", () => {
      ev.onXR(false);
      camera.position.set(0, EYE, 0);
      camera.rotation.set(0, 0, 0);
      dolly.rotation.y = headYawSaved;
      lift = 0;
      dolly.position.y = 0;
    });
    xrTime = 0;
    autoLifted = false;
    ev.onXR(true);
    // after the first XR frame the head pose is known; re-place the visitor where they stood
    const s = { x: dolly.position.x, z: dolly.position.z, yaw: dolly.rotation.y };
    requestAnimationFrame(() => setTimeout(() => place(s.x, s.z, s.yaw), 50));
  }
  let headYawSaved = 0;

  /*
   * Eye height. With a "local-floor" space the headset reports your head's
   * height above the real floor and nothing needs doing. Some sessions get
   * no floor (head at ~0 m, as if crawling), and seated visitors sit low.
   * So: in the first seconds, a head under 1 m is lifted to standing height
   * automatically, and B / Y re-does it whenever you like.
   */
  let lift = 0;
  let xrTime = 0;
  let autoLifted = false;
  const standUp = () => {
    lift = STAND - camera.position.y; // camera.position = tracked head pose, relative to the dolly's floor
    dolly.position.y = lift;
  };
  const pressed = new WeakMap<object, boolean>();

  /* ---------------------------------------------------------------- loop */
  const timer = new THREE.Timer();
  let t = 0;
  const fwd = new THREE.Vector3();
  const side = new THREE.Vector3();

  const tryMove = (dx: number, dz: number) => {
    if (!room) return;
    headWorld();
    // A step is fine if it lands somewhere free, or if it gets you less stuck
    // than you are: in a headset your real head can lean into a case or wall.
    const r = room;
    const now = r.intrusion(head.x, head.z);
    const ok = (x: number, z: number) => {
      const d = r.intrusion(x, z);
      return d === 0 || d < now - 1e-5;
    };
    // slide along walls: try the full step, then each axis on its own
    if (ok(head.x + dx, head.z + dz)) {
      dolly.position.x += dx;
      dolly.position.z += dz;
    } else if (ok(head.x + dx, head.z)) dolly.position.x += dx;
    else if (ok(head.x, head.z + dz)) dolly.position.z += dz;
  };

  const resize = () => {
    const w = host.clientWidth, h = host.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(host);
  resize();

  renderer.setAnimationLoop((_, frame) => {
    timer.update();
    const dt = Math.min(timer.getDelta(), 0.05);
    t += dt;
    const xr = renderer.xr.isPresenting;

    // fade
    const k = Math.min(1, dt / FADE);
    fadeMat.opacity += (fadeTarget - fadeMat.opacity) * Math.min(1, k * 2.5);
    fadeMesh.visible = fadeMat.opacity > 0.01;

    if (!xr) {
      camera.rotation.x = pitch;
      headYawSaved = dolly.rotation.y;
      // desktop walking
      const f = (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0) - (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0);
      const s = (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0) - (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0);
      if ((f || s) && !busy) {
        const yaw = dolly.rotation.y;
        fwd.set(-Math.sin(yaw), 0, -Math.cos(yaw));
        side.set(Math.cos(yaw), 0, -Math.sin(yaw));
        const run = keys.has("ShiftLeft") ? 1.8 : 1;
        tryMove((fwd.x * f + side.x * s) * WALK * run * dt, (fwd.z * f + side.z * s) * WALK * run * dt);
      }
      // what the crosshair rests on
      const p = room && !reader && !inspecting ? pick(camera.getWorldPosition(new THREE.Vector3()), camera.getWorldDirection(new THREE.Vector3())) : null;
      reticle.visible = !!p;
      if (p) {
        reticle.position.copy(p.point);
        reticle.quaternion.copy(camera.getWorldQuaternion(new THREE.Quaternion()));
        reticle.scale.setScalar(p.point.distanceTo(head) * 0.6 + 0.2);
      }
    } else if (frame) {
      reticle.visible = false;
      xrTime += dt;
      const headY = camera.position.y;
      if (!autoLifted && xrTime > 0.4 && xrTime < 4 && headY !== 0 && headY < 1.0) {
        standUp();
        autoLifted = true;
      }
      let aimingNow = false;
      for (const h of hands) {
        const gp = h.source?.gamepad;
        // pointer beam: show where it lands on a case or door
        const o = h.ctl.getWorldPosition(new THREE.Vector3());
        const d = new THREE.Vector3(0, 0, -1).applyQuaternion(h.ctl.getWorldQuaternion(new THREE.Quaternion()));
        const p = !aiming && !busy ? pick(o, d) : null;
        h.beam.visible = !!p && !reader;
        h.dot.visible = !!p && !reader;
        if (p) {
          h.beam.scale.z = o.distanceTo(p.point);
          h.dot.position.copy(p.point);
        }
        if (!gp || busy) continue;
        // B (right) or Y (left): stand up
        const b = !!gp.buttons[5]?.pressed;
        if (b && !pressed.get(gp)) standUp();
        pressed.set(gp, b);
        const ax = gp.axes[2] ?? 0, ay = gp.axes[3] ?? 0;
        if (h.source?.handedness === "left") {
          // smooth walk, relative to where you look
          if (Math.hypot(ax, ay) > 0.15) {
            const yaw = headYaw();
            fwd.set(-Math.sin(yaw), 0, -Math.cos(yaw));
            side.set(Math.cos(yaw), 0, -Math.sin(yaw));
            tryMove((fwd.x * -ay + side.x * ax) * WALK * dt, (fwd.z * -ay + side.z * ax) * WALK * dt);
          }
        } else {
          // right stick: forward = aim teleport, sideways = snap turn
          if (ay < -0.6) {
            aimingNow = true;
            castArc(h.ctl);
          }
          if (Math.abs(ax) > 0.7 && snapReady && !aiming) {
            snapReady = false;
            headWorld();
            const pivot = head.clone();
            const ang = -Math.sign(ax) * SNAP;
            dolly.position.sub(pivot).applyAxisAngle(new THREE.Vector3(0, 1, 0), ang).add(pivot);
            dolly.rotation.y += ang;
          } else if (Math.abs(ax) < 0.3) snapReady = true;
        }
      }
      if (aiming && !aimingNow && aimValid) {
        // stick released: jump (keeping your facing)
        place(aimPoint.x, aimPoint.z, headYaw());
      }
      aiming = aimingNow;
      arc.visible = aiming;
      if (!aiming) marker.visible = false;
    }

    holding.update(dt);
    updatePalms(dt);
    if (room && !busy) {
      room.update(t, dt);
      const door = room.doorAt(headWorld());
      if (door) act(door);
    }
    renderer.render(scene, camera);
  });

  await goTo(start.room, start.at);

  // /vr?debug: a console handle for testing without a headset
  //   __walk.go("venom") · __walk.read("body.hourglass.condition") · __walk.where()
  if (new URLSearchParams(window.location.search).has("debug")) {
    const find = (id: string): PlanText | null => {
      for (const r of Object.values(plan.rooms)) {
        if (r.intro?.id === id) return r.intro;
        const b = r.bays.find((x) => x.id === id);
        if (b && (b.kind === "case" || b.kind === "door")) return b;
      }
      return null;
    };
    Object.assign(window, {
      __walk: {
        go: (id: string) => goTo(id),
        read: (id: string) => { const t = find(id); if (t) openReader(t); },
        where: () => ({ room: roomId, head: headWorld().toArray(), yaw: headYaw(), intrusion: room?.intrusion(head.x, head.z) }),
        move: (x: number, z: number, yaw = 0) => place(x, z, yaw),
        hold: () => room?.grabbables[0] && startInspecting(room.grabbables[0]),
        turn: (yaw: number, pitch: number) => inspecting?.object.rotateY(yaw).rotateX(pitch),
        drop: () => stopInspecting(),
        // pretend hand i is held flat (tilt about z, radians) at a world point; palm(i) to put it away
        palm: (i: number, x?: number, y?: number, z?: number, tilt = 0) =>
          (palms[i].debug = x === undefined ? null : { p: new THREE.Vector3(x, y, z), tilt }),
        look: (p: number, fov = 70) => {
          pitch = p;
          camera.fov = fov;
          camera.updateProjectionMatrix();
        },
        held: () => room?.grabbables.map((g) => ({ held: holding.isHeld(g), parent: g.object.parent?.type, at: g.object.getWorldPosition(new THREE.Vector3()).toArray().map((v) => +v.toFixed(3)) })),
      },
    });
  }

  return {
    enterVR,
    vrSupported,
    dispose: () => {
      renderer.setAnimationLoop(null);
      ro.disconnect();
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      document.removeEventListener("mousemove", onMouseMove);
      renderer.domElement.removeEventListener("click", onClick);
      closeReader();
      room?.dispose();
      renderer.xr.getSession()?.end().catch(() => undefined);
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
