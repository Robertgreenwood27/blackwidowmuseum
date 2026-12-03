/**
 * HOLDING THINGS — a specimen you can pick up, turn over, and let go of.
 *
 * Anything a room registers as a Grabbable can be held by a controller, a
 * tracked hand, or (on a desktop) the camera. Letting go never drops it on
 * the floor: after a breath it drifts home to its plinth, like a curator
 * putting it back. Nothing can be carried out of a room, and leaving a room
 * puts everything back at once.
 */
import * as THREE from "three";

export type Grabbable = {
  object: THREE.Object3D;
  /** reach, in metres, around the object's origin */
  radius: number;
  home: { parent: THREE.Object3D; position: THREE.Vector3; quaternion: THREE.Quaternion; scale: THREE.Vector3 };
};

/** Records where an object lives now, so it can go back there. */
export function grabbable(object: THREE.Object3D, radius: number): Grabbable {
  return {
    object,
    radius,
    home: { parent: object.parent!, position: object.position.clone(), quaternion: object.quaternion.clone(), scale: object.scale.clone() },
  };
}

const RETURN_DELAY = 0.6;
const RETURN_TIME = 1.1;

type Returning = { g: Grabbable; t: number; fromP: THREE.Vector3; fromQ: THREE.Quaternion };

export class Holding {
  private held = new Set<Grabbable>();
  private returning: Returning[] = [];
  private readonly toP = new THREE.Vector3();
  private readonly toQ = new THREE.Quaternion();
  private readonly toS = new THREE.Vector3();
  private readonly m = new THREE.Matrix4();

  constructor(private readonly world: THREE.Object3D) {}

  isHeld = (g: Grabbable) => this.held.has(g);

  /** Hold g in `hand`. With `snap`, it first flies to that world point (a grab from a distance). */
  grab(g: Grabbable, hand: THREE.Object3D, snap?: THREE.Vector3) {
    this.returning = this.returning.filter((r) => r.g !== g);
    hand.updateMatrixWorld(true);
    hand.attach(g.object); // keeps its world pose: you hold it where you caught it
    if (snap) g.object.position.copy(hand.worldToLocal(snap.clone()));
    this.held.add(g);
  }

  release(g: Grabbable) {
    if (!this.held.delete(g)) return;
    this.world.attach(g.object);
    this.returning.push({
      g,
      t: -RETURN_DELAY,
      fromP: g.object.position.clone(),
      fromQ: g.object.quaternion.clone(),
    });
  }

  update(dt: number) {
    for (const r of this.returning) {
      r.t += dt;
      if (r.t < 0) continue;
      const k = Math.min(1, r.t / RETURN_TIME);
      const e = k * k * (3 - 2 * k); // ease in and out
      const h = r.g.home;
      h.parent.updateMatrixWorld(true);
      this.m.compose(h.position, h.quaternion, h.scale).premultiply(h.parent.matrixWorld);
      this.m.decompose(this.toP, this.toQ, this.toS);
      r.g.object.position.lerpVectors(r.fromP, this.toP, e);
      r.g.object.quaternion.slerpQuaternions(r.fromQ, this.toQ, e);
      if (k >= 1) this.home(r.g);
    }
    this.returning = this.returning.filter((r) => r.t < RETURN_TIME);
  }

  /** Put everything back immediately (before a room is taken down). */
  settleAll() {
    for (const g of this.held) this.home(g);
    for (const r of this.returning) this.home(r.g);
    this.held.clear();
    this.returning = [];
  }

  private home(g: Grabbable) {
    const h = g.home;
    h.parent.add(g.object);
    g.object.position.copy(h.position);
    g.object.quaternion.copy(h.quaternion);
    g.object.scale.copy(h.scale);
  }
}
