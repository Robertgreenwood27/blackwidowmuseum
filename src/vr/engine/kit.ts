/**
 * THE KIT — architecture modelled in Blender (scripts/blender/build-kit.py),
 * loaded once and instanced into every room.
 *
 * Blender materials are swapped by name for cheap, standalone-headset-
 * friendly ones: no environment maps, no transmission, few lights.
 */
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

export type KitPiece = "Portal" | "Frame" | "PictureLight" | "Bench" | "Plinth" | "VitrineGlass" | "Rib";

export type Kit = { piece: (name: KitPiece) => THREE.Object3D; materials: Record<string, THREE.Material> };

export async function loadKit(): Promise<Kit> {
  const gltf = await new GLTFLoader().loadAsync("/models/museum/kit.glb");
  const materials: Record<string, THREE.Material> = {
    Lacquer: new THREE.MeshPhongMaterial({ color: 0x0e0d10, specular: 0x3a3836, shininess: 60 }),
    Brass: new THREE.MeshPhongMaterial({ color: 0x6b5330, specular: 0xd9b77a, shininess: 80 }),
    Glass: new THREE.MeshPhongMaterial({
      color: 0xbfc6cf, specular: 0xffffff, shininess: 120, transparent: true, opacity: 0.1, depthWrite: false, side: THREE.DoubleSide,
    }),
    Stone: new THREE.MeshLambertMaterial({ color: 0x141215 }),
    Felt: new THREE.MeshLambertMaterial({ color: 0x0b0a0c }),
  };
  const pieces = new Map<string, THREE.Object3D>();
  for (const child of [...gltf.scene.children]) {
    child.position.set(0, 0, 0); // laid out in a row in the .blend; irrelevant here
    child.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const name = (Array.isArray(m.material) ? m.material[0] : m.material).name.replace(/\.\d+$/, "");
      m.material = materials[name] ?? materials.Lacquer;
      if (name === "Glass") m.renderOrder = 5;
      if (m !== child) {
        // inner parts never move relative to their piece
        m.matrixAutoUpdate = false;
        m.updateMatrix();
      }
    });
    pieces.set(child.name, child);
  }
  return {
    materials,
    piece: (name) => {
      const p = pieces.get(name);
      if (!p) throw new Error(`kit.glb has no piece "${name}" — rerun scripts/blender/build-kit.py`);
      return p.clone(); // shares geometry + materials
    },
  };
}
