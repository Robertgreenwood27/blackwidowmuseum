"""
THE MUSEUM KIT — reusable architecture for the walkable (VR) museum.

Rooms themselves (floor, walls, ceiling) are generated at runtime, because
their size depends on how many exhibits a room holds. Everything that has a
*shape* worth modelling lives here, built once and instanced everywhere:

  Portal        stepped, receding doorframe (the halls glyph, built in wood)
  Frame         picture frame for a 3:2 specimen plate (1.5 x 1.0 m opening)
  PictureLight  brass gallery light that hangs over a frame
  Bench         gallery bench
  Plinth        display plinth
  VitrineGlass  glass hood that sits on a plinth
  Rib           ceiling arch for the anatomical vault (spans 8 m)

Units are metres. Blender is Z-up; the glTF exporter converts to Y-up, so
"height" here (Z) becomes Y in Three.js. Every piece is modelled facing -Y
in Blender, which arrives facing +Z in Three.js (toward the visitor).

Run headless (no UI needed):
    blender -b --factory-startup --python scripts/blender/build-kit.py

Writes public/models/museum/kit.glb and media-originals/museum-kit.blend.
Material *names* matter: the runtime swaps each for a lightweight material
by name (Lacquer, Brass, Glass, Stone, Felt).
"""
import math
import os

import bmesh
import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
OUT_GLB = os.path.join(ROOT, "public", "models", "museum", "kit.glb")
OUT_BLEND = os.path.join(ROOT, "media-originals", "museum-kit.blend")

# ---------------------------------------------------------------- scene reset
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = "METRIC"


def material(name, rgb, rough=0.5, metal=0.0, alpha=1.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
    return m


LACQUER = material("Lacquer", (0.012, 0.011, 0.013), rough=0.35)
BRASS = material("Brass", (0.55, 0.42, 0.22), rough=0.3, metal=1.0)
GLASS = material("Glass", (0.8, 0.82, 0.85), rough=0.05, alpha=0.12)
STONE = material("Stone", (0.06, 0.055, 0.06), rough=0.8)
FELT = material("Felt", (0.03, 0.028, 0.03), rough=0.95)


def new_object(name, bm, mat, smooth=False):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
    ob = bpy.data.objects.new(name, me)
    scene.collection.objects.link(ob)
    return ob


def box(bm, cx, cy, cz, sx, sy, sz):
    """Axis-aligned box centred at (cx,cy,cz) with full sizes (sx,sy,sz)."""
    geom = bmesh.ops.create_cube(bm, size=1.0)["verts"]
    bmesh.ops.scale(bm, vec=(sx, sy, sz), verts=geom)
    bmesh.ops.translate(bm, vec=(cx, cy, cz), verts=geom)
    return geom


def bevel_all(bm, width, segments=2):
    bmesh.ops.bevel(
        bm, geom=list(bm.edges), offset=width, offset_type="OFFSET",
        segments=segments, profile=0.5, affect="EDGES", clamp_overlap=True,
    )


def frame_ring(bm, w, h, bar, depth, y0, z0=0.0):
    """A rectangular ring (opening w x h) made of four bars, lying in XZ, front face at y0."""
    cy = y0 + depth / 2
    box(bm, 0, cy, z0 + h + bar / 2, w + 2 * bar, depth, bar)  # top
    box(bm, -(w / 2 + bar / 2), cy, z0 + h / 2, bar, depth, h)  # left
    box(bm, (w / 2 + bar / 2), cy, z0 + h / 2, bar, depth, h)  # right


# ---------------------------------------------------------------- Portal
# Three receding frames, each smaller and deeper than the last: the same
# glyph the website uses on cards for exhibits with halls. Opening 1.6 x 2.6.
def build_portal():
    bm = bmesh.new()
    w, h = 1.6, 2.6
    steps = [(0.22, 0.10, 0.00), (0.14, 0.12, 0.10), (0.08, 0.14, 0.22)]
    for bar, depth, y0 in steps:
        inset = 0.22 - bar  # outer frames are wider; inner ones step in
        frame_ring(bm, w + inset * 2, h + inset, bar, depth, y0)
    # threshold plate in the floor
    box(bm, 0, 0.18, 0.004, w + 0.3, 0.36, 0.008)
    bevel_all(bm, 0.008, 1)
    ob = new_object("Portal", bm, LACQUER)
    return ob


# ---------------------------------------------------------------- Frame
def build_frame():
    bm = bmesh.new()
    w, h, bar, depth = 1.5, 1.0, 0.07, 0.06
    cy = depth / 2
    box(bm, 0, cy, h / 2 + bar / 2, w + 2 * bar, depth, bar)
    box(bm, 0, cy, -h / 2 - bar / 2, w + 2 * bar, depth, bar)
    box(bm, -(w / 2 + bar / 2), cy, 0, bar, depth, h)
    box(bm, (w / 2 + bar / 2), cy, 0, bar, depth, h)
    bevel_all(bm, 0.012, 2)
    ob = new_object("Frame", bm, LACQUER)
    # a thin brass fillet just inside the frame
    bm2 = bmesh.new()
    f = 0.008
    box(bm2, 0, 0.0, h / 2 + f / 2, w + 2 * f, 0.012, f)
    box(bm2, 0, 0.0, -h / 2 - f / 2, w + 2 * f, 0.012, f)
    box(bm2, -(w / 2 + f / 2), 0.0, 0, f, 0.012, h)
    box(bm2, (w / 2 + f / 2), 0.0, 0, f, 0.012, h)
    fillet = new_object("FrameFillet", bm2, BRASS)
    fillet.parent = ob
    return ob


# ---------------------------------------------------------------- PictureLight
# Mounted at the origin (wall point above the frame); the arm reaches out
# toward the visitor (-Y in Blender) and the bar hangs over the picture.
def build_picture_light():
    bm = bmesh.new()
    box(bm, 0, 0.01, 0, 0.12, 0.02, 0.06)  # wall plate
    # arm: a short cylinder angled out and down
    res = bmesh.ops.create_cone(bm, cap_ends=True, segments=12, radius1=0.008, radius2=0.008, depth=0.28)
    bmesh.ops.rotate(bm, verts=res["verts"], cent=(0, 0, 0),
                     matrix=__import__("mathutils").Matrix.Rotation(math.radians(70), 3, "X"))
    bmesh.ops.translate(bm, vec=(0, -0.13, -0.045), verts=res["verts"])
    # the light bar
    res = bmesh.ops.create_cone(bm, cap_ends=True, segments=16, radius1=0.022, radius2=0.022, depth=0.7)
    bmesh.ops.rotate(bm, verts=res["verts"], cent=(0, 0, 0),
                     matrix=__import__("mathutils").Matrix.Rotation(math.radians(90), 3, "Y"))
    bmesh.ops.translate(bm, vec=(0, -0.26, -0.1), verts=res["verts"])
    return new_object("PictureLight", bm, BRASS, smooth=True)


# ---------------------------------------------------------------- Bench
def build_bench():
    bm = bmesh.new()
    box(bm, 0, 0, 0.43, 1.8, 0.46, 0.05)  # top slab
    box(bm, -0.7, 0, 0.2, 0.06, 0.38, 0.4)  # legs
    box(bm, 0.7, 0, 0.2, 0.06, 0.38, 0.4)
    box(bm, 0, 0, 0.12, 1.4, 0.04, 0.04)  # stretcher
    bevel_all(bm, 0.006, 2)
    ob = new_object("Bench", bm, LACQUER)
    bm2 = bmesh.new()
    box(bm2, 0, 0, 0.4625, 1.72, 0.4, 0.015)  # felt pad
    bevel_all(bm2, 0.005, 1)
    pad = new_object("BenchPad", bm2, FELT)
    pad.parent = ob
    return ob


# ---------------------------------------------------------------- Plinth + vitrine
def build_plinth():
    bm = bmesh.new()
    box(bm, 0, 0, 0.04, 0.56, 0.56, 0.08)  # recessed base (shadow gap)
    box(bm, 0, 0, 0.53, 0.62, 0.62, 0.9)  # body
    bevel_all(bm, 0.004, 1)
    return new_object("Plinth", bm, STONE)


def build_vitrine():
    bm = bmesh.new()
    box(bm, 0, 0, 0.98 + 0.25, 0.6, 0.6, 0.5)
    # open the bottom so it reads as a hood
    for f in list(bm.faces):
        if f.normal.z < -0.9:
            bm.faces.remove(f)
    ob = new_object("VitrineGlass", bm, GLASS)
    return ob


# ---------------------------------------------------------------- Rib
# A ceiling arch for the Body vault: a flattened semicircle springing from
# the tops of two walls 8 m apart (springing line at the origin).
def build_rib():
    bm = bmesh.new()
    span, rise, seg = 8.0, 1.6, 24
    thick, depth = 0.16, 0.12
    verts_out, verts_in = [], []
    for i in range(seg + 1):
        a = math.pi * i / seg
        x = -math.cos(a) * span / 2
        z = math.sin(a) * rise
        nx, nz = -math.cos(a) / (span / 2), math.sin(a) / rise
        n = math.hypot(nx, nz)
        nx, nz = nx / n, nz / n
        verts_out.append((x + nx * thick / 2, z + nz * thick / 2))
        verts_in.append((x - nx * thick / 2, z - nz * thick / 2))
    ring = []
    for y in (-depth / 2, depth / 2):
        ring.append([bm.verts.new((x, y, z)) for x, z in verts_out])
        ring.append([bm.verts.new((x, y, z)) for x, z in verts_in])
    of, inf, ob_, ib = ring
    for i in range(seg):
        bm.faces.new((of[i], of[i + 1], ob_[i + 1], ob_[i]))  # outer (top) surface
        bm.faces.new((ib[i], ib[i + 1], inf[i + 1], inf[i]))  # inner (soffit)
        bm.faces.new((inf[i], inf[i + 1], of[i + 1], of[i]))  # front
        bm.faces.new((ob_[i], ob_[i + 1], ib[i + 1], ib[i]))  # back
    bm.normal_update()
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return new_object("Rib", bm, LACQUER, smooth=True)


pieces = [
    build_portal(),
    build_frame(),
    build_picture_light(),
    build_bench(),
    build_plinth(),
    build_vitrine(),
    build_rib(),
]

# Lay them out in a row so the .blend is pleasant to open; the runtime reads
# each piece's own geometry and ignores where it sits in the file.
for i, ob in enumerate(p for p in pieces):
    ob.location.x = i * 3.0

os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
os.makedirs(os.path.dirname(OUT_BLEND), exist_ok=True)
bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)
bpy.ops.export_scene.gltf(
    filepath=OUT_GLB,
    export_format="GLB",
    export_apply=True,
    export_yup=True,
    export_materials="EXPORT",
)
print("KIT_OK", OUT_GLB, os.path.getsize(OUT_GLB))
