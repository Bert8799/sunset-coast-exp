"""Normalize starter-kit-v3 vehicles, rigged character, and destructible props.

Usage:
    blender --background --python raw_assets/normalize_assets.py
"""

from __future__ import annotations

import json
import math
import struct
from pathlib import Path
from typing import Dict, List, Tuple

import bmesh
import bpy
from mathutils import Matrix, Vector

ROOT_DIR = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT_DIR / "raw_assets"
RAW_V3 = RAW_DIR / "_v3"
OCEAN_CARS_BLEND = RAW_V3 / "cars.blend" if (RAW_V3 / "cars.blend").exists() else Path("/tmp/ocean-drive-ref/blender/cars.blend")
PUBLIC_MODELS = ROOT_DIR / "public" / "models"
MANIFEST_PATH = PUBLIC_MODELS / "manifest.json"

OBSOLETE_GLBS = [
    "bldg_apt.glb",
    "bldg_hotel.glb",
    "bldg_shop.glb",
    "bldg_villa.glb",
    "prop_bench.glb",
    "prop_palm.glb",
    "prop_umbrella.glb",
]


def srgb_to_linear(c: float) -> float:
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear_rgba(hex_color: str) -> Tuple[float, float, float, float]:
    h = hex_color.lstrip("#")
    r, g, b = (int(h[i : i + 2], 16) / 255.0 for i in (0, 2, 4))
    return (srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b), 1.0)


def reset_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def set_bsdf_input(bsdf: bpy.types.Node, name: str, value) -> None:
    inp = bsdf.inputs.get(name)
    if inp is not None:
        for link in list(inp.links):
            bsdf.id_data.links.remove(link)
        inp.default_value = value


def make_pbr_mat(
    name: str,
    color_hex: str | Tuple[float, float, float],
    roughness: float = 0.5,
    metallic: float = 0.0,
    coat_weight: float = 0.0,
    coat_roughness: float = 0.1,
    emission_rgb: Tuple[float, float, float] | None = None,
    emission_strength: float = 0.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf is None:
        return mat
    rgba = (
        hex_to_linear_rgba(color_hex)
        if isinstance(color_hex, str)
        else (
            srgb_to_linear(color_hex[0]),
            srgb_to_linear(color_hex[1]),
            srgb_to_linear(color_hex[2]),
            1.0,
        )
    )
    set_bsdf_input(bsdf, "Base Color", rgba)
    set_bsdf_input(bsdf, "Roughness", roughness)
    set_bsdf_input(bsdf, "Metallic", metallic)
    set_bsdf_input(bsdf, "Coat Weight", coat_weight)
    set_bsdf_input(bsdf, "Coat Roughness", coat_roughness)
    set_bsdf_input(bsdf, "Transmission Weight", 0.0)
    if emission_rgb is not None:
        set_bsdf_input(
            bsdf,
            "Emission Color",
            (
                srgb_to_linear(emission_rgb[0]),
                srgb_to_linear(emission_rgb[1]),
                srgb_to_linear(emission_rgb[2]),
                1.0,
            ),
        )
        set_bsdf_input(bsdf, "Emission Strength", emission_strength)
    return mat


def compute_bounds(objs: List[bpy.types.Object]) -> Tuple[Vector, Vector]:
    depsgraph = bpy.context.evaluated_depsgraph_get()
    pts: List[Vector] = []
    for obj in objs:
        if obj.type != "MESH":
            continue
        eval_obj = obj.evaluated_get(depsgraph)
        me = eval_obj.to_mesh()
        for v in me.vertices:
            pts.append(obj.matrix_world @ v.co)
        eval_obj.to_mesh_clear()
    if not pts:
        return Vector((0, 0, 0)), Vector((0, 0, 0))
    return (
        Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts))),
        Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts))),
    )


def apply_smooth_and_weighted_normals(objs: List[bpy.types.Object]) -> None:
    for obj in objs:
        if obj.type != "MESH" or not obj.data.polygons:
            continue
        for p in obj.data.polygons:
            p.use_smooth = True
        mod = obj.modifiers.new("WeightedNormal", "WEIGHTED_NORMAL")
        mod.keep_sharp = True
        mod.weight = 50
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.ops.object.modifier_apply(modifier=mod.name)


def join_objects(objs: List[bpy.types.Object], name: str) -> bpy.types.Object:
    meshes = [o for o in objs if o.type == "MESH" and len(o.data.polygons) > 0]
    if not meshes:
        raise RuntimeError(f"Cannot join empty mesh list for {name}")
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = name
    return joined


def flatten_and_apply(objs: List[bpy.types.Object]) -> None:
    for obj in objs:
        if obj.parent is not None:
            mw = obj.matrix_world.copy()
            obj.parent = None
            obj.matrix_world = mw
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objs:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)


def center_object_origin(obj: bpy.types.Object) -> Tuple[Vector, Vector]:
    """Recenter a mesh object's local geometry at (0,0,0) and set obj.location to its world bbox center."""
    bmin, bmax = compute_bounds([obj])
    center = 0.5 * (bmin + bmax)
    inv = obj.matrix_world.inverted()
    me = obj.data
    for v in me.vertices:
        world_pos = obj.matrix_world @ v.co
        v.co = world_pos - center
    me.update()
    obj.matrix_world = Matrix.Translation(center)
    return bmin, bmax


def export_glb(
    out_path: Path,
    draco: bool = True,
    animations: bool = False,
) -> int:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format="GLB",
        export_yup=True,
        export_apply=not animations,
        export_animations=animations,
        export_animation_mode="ACTIONS" if animations else "ACTIONS",
        export_cameras=False,
        export_lights=False,
        export_draco_mesh_compression_enable=draco,
        export_draco_mesh_compression_level=6,
        export_draco_position_quantization=14,
        export_draco_normal_quantization=10,
        export_draco_texcoord_quantization=12,
    )
    return out_path.stat().st_size


def decimate_mesh(obj: bpy.types.Object, ratio: float) -> None:
    if obj.type != "MESH" or len(obj.data.polygons) < 400 or ratio >= 0.99:
        return
    mod = obj.modifiers.new("Decimate", "DECIMATE")
    mod.ratio = ratio
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.ops.object.modifier_apply(modifier=mod.name)


def downscale_images(max_dim: int = 512) -> None:
    for img in bpy.data.images:
        if img.source != "FILE" and not img.packed_file:
            continue
        w, h = img.size
        if w > max_dim or h > max_dim:
            scale = max_dim / max(w, h)
            img.scale(max(1, int(round(w * scale))), max(1, int(round(h * scale))))


def normalize_car_sport() -> dict:
    """Build car_sport.glb from Khronos CarConcept.glb with centered wheel pivots & Draco."""
    reset_scene()
    bpy.ops.import_scene.gltf(filepath=str(RAW_V3 / "CarConcept.glb"))

    drop_prefixes = (
        "Cube",
        "Light",
        "Engine",
        "BodyHoodInterior",
        "BodyHoodUnder",
        "BodyHoodTopgrill",
    )
    for obj in list(bpy.data.objects):
        if obj.type in ("CAMERA", "LIGHT") or obj.name.startswith(drop_prefixes):
            bpy.data.objects.remove(obj, do_unlink=True)

    wheel_groups = {
        "wheel_fl": "WheelFrontL",
        "wheel_fr": "WheelFrontR",
        "wheel_rl": "WheelRearL",
        "wheel_rr": "WheelRearR",
    }

    # Unparent brake pads so calipers stay fixed on the car body while wheels spin cleanly
    wheel_member_objs: Dict[str, List[bpy.types.Object]] = {k: [] for k in wheel_groups}
    for w_key, parent_name in wheel_groups.items():
        parent_obj = bpy.data.objects.get(parent_name)
        if parent_obj is None:
            raise RuntimeError(f"Missing {parent_name} in CarConcept.glb")
        for ch in list(parent_obj.children_recursive):
            if ch.type != "MESH":
                continue
            if "BrakePad" in ch.name:
                mw = ch.matrix_world.copy()
                ch.parent = None
                ch.matrix_world = mw
            else:
                wheel_member_objs[w_key].append(ch)

    all_meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    flatten_and_apply(all_meshes)
    for o in list(bpy.data.objects):
        if o.type != "MESH":
            bpy.data.objects.remove(o, do_unlink=True)

    # Decimate heavy non-silhouette meshes for SwiftShader speed & <= 3 MB budget
    for o in list(bpy.data.objects):
        if o.name.startswith("BodyWindshieldWipers"):
            decimate_mesh(o, 0.14)
        elif "Rim" in o.name:
            decimate_mesh(o, 0.28)
        elif o.name.startswith("Interior"):
            decimate_mesh(o, 0.35)
        elif "BrakePad" in o.name:
            decimate_mesh(o, 0.25)
        elif o.name.startswith("Body"):
            decimate_mesh(o, 0.55)

    # Join each wheel's tire+rim+disc into wheel_fl/fr/rl/rr
    wheels: Dict[str, bpy.types.Object] = {}
    wheel_set = set()
    for w_key, parts in wheel_member_objs.items():
        parts = [p for p in parts if p.name in bpy.data.objects]
        w_obj = join_objects(parts, w_key)
        wheels[w_key] = w_obj
        wheel_set.add(w_obj)

    body_parts = [o for o in bpy.data.objects if o.type == "MESH" and o not in wheel_set]
    body = join_objects(body_parts, "car_body")

    # Scale whole car to 4.30m length (Y extent) and place bottom-center at (0,0,0)
    all_parts = [body, *wheels.values()]
    bmin, bmax = compute_bounds(all_parts)
    length = bmax.y - bmin.y
    scale = 4.30 / length
    for o in all_parts:
        o.scale = (scale, scale, scale)
    flatten_and_apply(all_parts)

    bmin, bmax = compute_bounds(all_parts)
    cx = 0.5 * (bmin.x + bmax.x)
    cy = 0.5 * (bmin.y + bmax.y)
    offset = Vector((-cx, -cy, -bmin.z))
    for o in all_parts:
        o.location += offset
    flatten_and_apply(all_parts)

    # Upgrade materials: clearcoat Sunset Mint-Teal paint, dark reflective glass (no transmission), emissive lights
    for mat in bpy.data.materials:
        if not mat.use_nodes:
            continue
        bsdf = mat.node_tree.nodes.get("Principled BSDF")
        if bsdf is None:
            continue
        set_bsdf_input(bsdf, "Transmission Weight", 0.0)
        if mat.name.startswith("Paint 1"):
            set_bsdf_input(bsdf, "Base Color", hex_to_linear_rgba("#00C2B8"))
            set_bsdf_input(bsdf, "Roughness", 0.16)
            set_bsdf_input(bsdf, "Metallic", 0.42)
            set_bsdf_input(bsdf, "Coat Weight", 0.9)
            set_bsdf_input(bsdf, "Coat Roughness", 0.06)
        elif mat.name.startswith("Paint 2"):
            set_bsdf_input(bsdf, "Base Color", hex_to_linear_rgba("#161B24"))
            set_bsdf_input(bsdf, "Roughness", 0.2)
            set_bsdf_input(bsdf, "Metallic", 0.35)
            set_bsdf_input(bsdf, "Coat Weight", 0.8)
        elif mat.name == "Glass":
            set_bsdf_input(bsdf, "Base Color", hex_to_linear_rgba("#0D141E"))
            set_bsdf_input(bsdf, "Roughness", 0.06)
            set_bsdf_input(bsdf, "Metallic", 0.72)
            set_bsdf_input(bsdf, "Alpha", 1.0)
            mat.blend_method = "OPAQUE"
        elif mat.name == "Headlight":
            set_bsdf_input(bsdf, "Base Color", (1.0, 0.92, 0.72, 1.0))
            set_bsdf_input(bsdf, "Emission Color", (1.0, 0.88, 0.58, 1.0))
            set_bsdf_input(bsdf, "Emission Strength", 2.0)
        elif mat.name in ("Brakelight", "Signallight"):
            set_bsdf_input(bsdf, "Base Color", (0.95, 0.12, 0.08, 1.0))
            set_bsdf_input(bsdf, "Emission Color", (1.0, 0.12, 0.08, 1.0))
            set_bsdf_input(bsdf, "Emission Strength", 1.8)

    downscale_images(512)
    apply_smooth_and_weighted_normals(all_parts)

    # Center each wheel origin strictly at its bounding-box center
    wheel_radii: List[float] = []
    wheel_meta: Dict[str, dict] = {}
    for w_key, w_obj in wheels.items():
        wmin, wmax = center_object_origin(w_obj)
        wsize = wmax - wmin
        radius = 0.5 * max(wsize.y, wsize.z)
        wheel_radii.append(radius)
        wheel_meta[w_key] = {
            "center": [
                round(w_obj.location.x, 3),
                round(w_obj.location.z, 3),
                round(-w_obj.location.y, 3),
            ],
            "radius": round(radius, 3),
        }

    out_path = PUBLIC_MODELS / "car_sport.glb"
    nbytes = export_glb(out_path, draco=True)
    fmin, fmax = compute_bounds(all_parts)
    fsize = fmax - fmin
    return {
        "id": "car_sport",
        "file": "car_sport.glb",
        "path": "/models/car_sport.glb",
        "source": "Khronos glTF Sample Assets CarConcept (CC0 origin, optimized/Draco)",
        "license": "CC0 / Khronos Sample Asset",
        "bytes": nbytes,
        "bounds": {
            "width": round(fsize.x, 3),
            "height": round(fsize.z, 3),
            "length": round(fsize.y, 3),
            "minY": round(fmin.z, 4),
        },
        "wheels": {
            "nodes": ["wheel_fl", "wheel_fr", "wheel_rl", "wheel_rr"],
            "radius": round(sum(wheel_radii) / len(wheel_radii), 3),
            "positions": wheel_meta,
        },
    }


def add_police_lightbar(body_obj: bpy.types.Object) -> None:
    """Create a smooth aerodynamic roof lightbar on the police car."""
    bmin, bmax = compute_bounds([body_obj])
    roof_z = bmax.z - 0.02
    bar_y = 0.12  # slightly behind B-pillar along glTF -Z/+Y axis

    def add_bar_seg(name: str, cx: float, width: float, mat: bpy.types.Material) -> bpy.types.Object:
        bpy.ops.mesh.primitive_cube_add(size=1.0)
        seg = bpy.context.active_object
        seg.name = name
        seg.scale = (width, 0.24, 0.11)
        seg.location = (cx, bar_y, roof_z + 0.055)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        bev = seg.modifiers.new("Bevel", "BEVEL")
        bev.width = 0.025
        bev.segments = 2
        bpy.ops.object.modifier_apply(modifier=bev.name)
        seg.data.materials.append(mat)
        return seg

    mat_base = make_pbr_mat("LightbarBase", "#1B1E26", roughness=0.4, metallic=0.5)
    mat_red = make_pbr_mat(
        "LightbarRed", "#FF2430", roughness=0.12, metallic=0.1, emission_rgb=(1.0, 0.12, 0.15), emission_strength=3.2
    )
    mat_blue = make_pbr_mat(
        "LightbarBlue", "#2277FF", roughness=0.12, metallic=0.1, emission_rgb=(0.12, 0.45, 1.0), emission_strength=3.2
    )
    mat_white = make_pbr_mat(
        "LightbarWhite", "#FFF6E8", roughness=0.12, metallic=0.1, emission_rgb=(1.0, 0.96, 0.88), emission_strength=2.5
    )

    segs = [
        add_bar_seg("lb_base", 0.0, 1.12, mat_base),
        add_bar_seg("lb_red", 0.34, 0.40, mat_red),
        add_bar_seg("lb_white", 0.0, 0.24, mat_white),
        add_bar_seg("lb_blue", -0.34, 0.40, mat_blue),
    ]
    segs[0].scale = (1.0, 1.0, 0.45)
    segs[0].location.z = roof_z + 0.02

    bpy.ops.object.select_all(action="DESELECT")
    for s in [body_obj, *segs]:
        s.select_set(True)
    bpy.context.view_layer.objects.active = body_obj
    bpy.ops.object.join()


def split_police_livery(body_obj: bpy.types.Object) -> None:
    """Split 'paint' into white doors/roof and obsidian black hood/trunk/fenders."""
    paint_idx = None
    for idx, slot in enumerate(body_obj.material_slots):
        if slot.material and slot.material.name == "paint":
            paint_idx = idx
            break
    if paint_idx is None:
        return
    white_mat = make_pbr_mat("PoliceWhite", "#F3F5F8", roughness=0.18, metallic=0.32, coat_weight=0.85, coat_roughness=0.06)
    black_mat = make_pbr_mat("PoliceBlack", "#12151C", roughness=0.18, metallic=0.38, coat_weight=0.85, coat_roughness=0.06)
    w_idx = len(body_obj.data.materials)
    body_obj.data.materials.append(white_mat)
    b_idx = len(body_obj.data.materials)
    body_obj.data.materials.append(black_mat)

    for poly in body_obj.data.polygons:
        if poly.material_index != paint_idx:
            continue
        c = body_obj.matrix_world @ poly.center
        is_door_or_roof = (-0.78 <= c.y <= 0.88) or (c.z >= 1.08)
        poly.material_index = w_idx if is_door_or_roof else b_idx


def normalize_ocean_drive_car(
    blend_root: str,
    out_file: str,
    asset_id: str,
    target_length: float,
    paint_hex: str,
    is_police: bool = False,
) -> dict:
    """Extract a Blender-modeled car from StarKnightt/ocean-drive cars.blend with centered wheels."""
    bpy.ops.wm.open_mainfile(filepath=str(OCEAN_CARS_BLEND))
    root_obj = bpy.data.objects.get(blend_root)
    if root_obj is None:
        raise RuntimeError(f"Missing {blend_root} in {OCEAN_CARS_BLEND}")

    keep_objs = set(root_obj.children_recursive) | {root_obj}
    for obj in list(bpy.data.objects):
        if obj not in keep_objs:
            bpy.data.objects.remove(obj, do_unlink=True)

    # Drop non-mesh helpers and cockpit-only needle/eye empties
    drop_suffixes = ("_driver_pelvis", "_eye", "_needle", "_steer")
    for obj in list(bpy.data.objects):
        if obj.name.endswith(drop_suffixes) or obj.type in ("CAMERA", "LIGHT"):
            bpy.data.objects.remove(obj, do_unlink=True)

    wheel_map = {
        f"{blend_root}_wheel_FL": "wheel_fl",
        f"{blend_root}_wheel_FR": "wheel_fr",
        f"{blend_root}_wheel_RL": "wheel_rl",
        f"{blend_root}_wheel_RR": "wheel_rr",
    }
    wheel_members: Dict[str, List[bpy.types.Object]] = {}
    for src_name, dst_name in wheel_map.items():
        w_empty = bpy.data.objects.get(src_name)
        if w_empty is None:
            raise RuntimeError(f"Missing {src_name} in {blend_root}")
        meshes = [c for c in w_empty.children_recursive if c.type == "MESH"]
        if w_empty.type == "MESH":
            meshes.append(w_empty)
        wheel_members[dst_name] = meshes

    all_meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    flatten_and_apply(all_meshes)
    for o in list(bpy.data.objects):
        if o.type != "MESH":
            bpy.data.objects.remove(o, do_unlink=True)

    wheels: Dict[str, bpy.types.Object] = {}
    wheel_set = set()
    for dst_name, parts in wheel_members.items():
        w_obj = join_objects([p for p in parts if p.name in bpy.data.objects], dst_name)
        wheels[dst_name] = w_obj
        wheel_set.add(w_obj)

    body_parts = [o for o in bpy.data.objects if o.type == "MESH" and o not in wheel_set]
    body = join_objects(body_parts, "car_body")

    # Tune materials for glossy clearcoat paint, dark reflective glass, emissive lights
    for mat in bpy.data.materials:
        if not mat.use_nodes:
            continue
        bsdf = mat.node_tree.nodes.get("Principled BSDF")
        if bsdf is None:
            continue
        set_bsdf_input(bsdf, "Transmission Weight", 0.0)
        if mat.name == "paint":
            set_bsdf_input(bsdf, "Base Color", hex_to_linear_rgba(paint_hex))
            set_bsdf_input(bsdf, "Roughness", 0.18)
            set_bsdf_input(bsdf, "Metallic", 0.36)
            set_bsdf_input(bsdf, "Coat Weight", 0.85)
            set_bsdf_input(bsdf, "Coat Roughness", 0.06)
        elif mat.name in ("tint", "windshield", "glass"):
            set_bsdf_input(bsdf, "Base Color", hex_to_linear_rgba("#0E141E"))
            set_bsdf_input(bsdf, "Roughness", 0.06)
            set_bsdf_input(bsdf, "Metallic", 0.72)
            set_bsdf_input(bsdf, "Alpha", 1.0)
            mat.blend_method = "OPAQUE"
        elif mat.name == "lens":
            set_bsdf_input(bsdf, "Base Color", (1.0, 0.92, 0.72, 1.0))
            set_bsdf_input(bsdf, "Emission Color", (1.0, 0.88, 0.58, 1.0))
            set_bsdf_input(bsdf, "Emission Strength", 1.8)
        elif mat.name in ("tail", "brake3"):
            set_bsdf_input(bsdf, "Base Color", (0.95, 0.12, 0.08, 1.0))
            set_bsdf_input(bsdf, "Emission Color", (1.0, 0.12, 0.08, 1.0))
            set_bsdf_input(bsdf, "Emission Strength", 1.6)
        elif mat.name == "alloy":
            set_bsdf_input(bsdf, "Base Color", hex_to_linear_rgba("#C7CDD6"))
            set_bsdf_input(bsdf, "Roughness", 0.24)
            set_bsdf_input(bsdf, "Metallic", 0.88)

    if is_police:
        split_police_livery(body)
        add_police_lightbar(body)

    all_parts = [body, *wheels.values()]
    bmin, bmax = compute_bounds(all_parts)
    scale = target_length / (bmax.y - bmin.y)
    for o in all_parts:
        o.scale = (scale, scale, scale)
    flatten_and_apply(all_parts)

    bmin, bmax = compute_bounds(all_parts)
    cx = 0.5 * (bmin.x + bmax.x)
    cy = 0.5 * (bmin.y + bmax.y)
    offset = Vector((-cx, -cy, -bmin.z))
    for o in all_parts:
        o.location += offset
    flatten_and_apply(all_parts)

    apply_smooth_and_weighted_normals(all_parts)

    wheel_radii: List[float] = []
    wheel_meta: Dict[str, dict] = {}
    for w_key, w_obj in wheels.items():
        wmin, wmax = center_object_origin(w_obj)
        wsize = wmax - wmin
        radius = 0.5 * max(wsize.y, wsize.z)
        wheel_radii.append(radius)
        wheel_meta[w_key] = {
            "center": [
                round(w_obj.location.x, 3),
                round(w_obj.location.z, 3),
                round(-w_obj.location.y, 3),
            ],
            "radius": round(radius, 3),
        }

    out_path = PUBLIC_MODELS / out_file
    nbytes = export_glb(out_path, draco=True)
    fmin, fmax = compute_bounds(all_parts)
    fsize = fmax - fmin
    return {
        "id": asset_id,
        "file": out_file,
        "path": f"/models/{out_file}",
        "source": f"StarKnightt/ocean-drive ({blend_root}, MIT)",
        "license": "MIT",
        "bytes": nbytes,
        "bounds": {
            "width": round(fsize.x, 3),
            "height": round(fsize.z, 3),
            "length": round(fsize.y, 3),
            "minY": round(fmin.z, 4),
        },
        "wheels": {
            "nodes": ["wheel_fl", "wheel_fr", "wheel_rl", "wheel_rr"],
            "radius": round(sum(wheel_radii) / len(wheel_radii), 3),
            "positions": wheel_meta,
        },
    }


def remove_arm_tattoos(char: bpy.types.Object, img: bpy.types.Image) -> None:
    """Paint over dark arm tattoo ink in the character diffuse texture using local clean skin tone."""
    w, h = img.size
    pixels = list(img.pixels[:])
    uv_layer = char.data.uv_layers.active
    if uv_layer is None:
        return
    uv_data = uv_layer.data
    vg_names = {g.index: g.name for g in char.vertex_groups}

    # Build a pixel mask covering Arm/ForeArm triangles on Ch42_Body (material_index == 0)
    mask = bytearray(w * h)
    for poly in char.data.polygons:
        if poly.material_index != 0:
            continue
        is_arm = False
        for li in poly.loop_indices:
            v = char.data.vertices[char.data.loops[li].vertex_index]
            best = max(v.groups, key=lambda g: g.weight, default=None)
            if best and any(k in vg_names.get(best.group, "") for k in ("Arm", "ForeArm")):
                is_arm = True
                break
        if not is_arm:
            continue
        pts = [(uv_data[li].uv.x * (w - 1), uv_data[li].uv.y * (h - 1)) for li in poly.loop_indices]
        if len(pts) < 3:
            continue
        # Triangulate fan in UV space & rasterize bounding box with 2px pad
        p0 = pts[0]
        for k in range(1, len(pts) - 1):
            p1, p2 = pts[k], pts[k + 1]
            min_x = max(0, int(math.floor(min(p0[0], p1[0], p2[0]))) - 2)
            max_x = min(w - 1, int(math.ceil(max(p0[0], p1[0], p2[0]))) + 2)
            min_y = max(0, int(math.floor(min(p0[1], p1[1], p2[1]))) - 2)
            max_y = min(h - 1, int(math.ceil(max(p0[1], p1[1], p2[1]))) + 2)
            denom = (p1[1] - p2[1]) * (p0[0] - p2[0]) + (p2[0] - p1[0]) * (p0[1] - p2[1])
            if abs(denom) < 1e-6:
                continue
            for py in range(min_y, max_y + 1):
                for px in range(min_x, max_x + 1):
                    a = ((p1[1] - p2[1]) * (px - p2[0]) + (p2[0] - p1[0]) * (py - p2[1])) / denom
                    b = ((p2[1] - p0[1]) * (px - p2[0]) + (p0[0] - p2[0]) * (py - p2[1])) / denom
                    c = 1.0 - a - b
                    if a >= -0.08 and b >= -0.08 and c >= -0.08:
                        mask[py * w + px] = 1

    # Estimate clean natural arm skin tone from the brightest warm pixels inside the arm mask
    clean_rgb: List[Tuple[float, float, float]] = []
    for idx in range(w * h):
        if not mask[idx]:
            continue
        r, g, b = pixels[idx * 4], pixels[idx * 4 + 1], pixels[idx * 4 + 2]
        luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
        if luma > 0.34 and r > b + 0.05:
            clean_rgb.append((r, g, b))
    if not clean_rgb:
        return
    clean_rgb.sort(key=lambda c: 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2])
    top = clean_rgb[len(clean_rgb) // 2 :]
    sr = sum(c[0] for c in top) / len(top)
    sg = sum(c[1] for c in top) / len(top)
    sb = sum(c[2] for c in top) / len(top)

    # Smoothly replace all tattoo ink / dark bluish marks inside the arm mask with clean skin tone
    for idx in range(w * h):
        if not mask[idx]:
            continue
        p = idx * 4
        r, g, b = pixels[p], pixels[p + 1], pixels[p + 2]
        luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
        if luma < 0.42 or (r - b) < 0.06 or abs(r - sr) + abs(g - sg) + abs(b - sb) > 0.14:
            pixels[p] = sr
            pixels[p + 1] = sg
            pixels[p + 2] = sb

    img.pixels[:] = pixels
    img.pack()


def make_neutral_shirt_texture(src_img: bpy.types.Image) -> bpy.types.Image:
    """Create a bright neutral grayscale fabric shading map so runtime color tinting stays clean."""
    w, h = src_img.size
    pixels = list(src_img.pixels[:])
    out = bpy.data.images.new("ShirtFabricShade", width=w, height=h, alpha=False)
    dst = [1.0] * len(pixels)
    for i in range(0, len(pixels), 4):
        r, g, b = pixels[i], pixels[i + 1], pixels[i + 2]
        luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
        # Lift dark/red shirt graphics into a clean 0.74..1.00 fabric shading range
        shade = min(1.0, 0.74 + luma * 0.26)
        dst[i] = shade
        dst[i + 1] = shade
        dst[i + 2] = shade
        dst[i + 3] = 1.0
    out.pixels[:] = dst
    out.pack()
    return out


def retarget_clips_to_glb(base_glb: Path, clips_glb: Path, out_glb: Path) -> None:
    """Copy Idle/Walk/Run animations from clips.glb onto player.glb by mixamorig:* node name."""
    def read_glb(path: Path) -> Tuple[dict, bytes]:
        raw = path.read_bytes()
        jlen = struct.unpack_from("<I", raw, 12)[0]
        j = json.loads(raw[20 : 20 + jlen].decode("utf-8"))
        blen = struct.unpack_from("<I", raw, 20 + jlen)[0]
        b = raw[28 + jlen : 28 + jlen + blen]
        return j, b

    pj, pb = read_glb(base_glb)
    cj, cb = read_glb(clips_glb)

    node_by_name = {n.get("name"): idx for idx, n in enumerate(pj["nodes"]) if n.get("name")}
    pb_buf = bytearray(pb)

    def copy_accessor(src_acc_idx: int) -> int:
        acc = dict(cj["accessors"][src_acc_idx])
        bv = cj["bufferViews"][acc["bufferView"]]
        comp_bytes = {5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4}[acc["componentType"]]
        elem_count = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}[acc["type"]]
        unit = comp_bytes * elem_count
        count = acc["count"]
        src_off = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
        stride = bv.get("byteStride", unit)
        chunk = bytearray()
        for i in range(count):
            pos = src_off + i * stride
            chunk.extend(cb[pos : pos + unit])
        while len(pb_buf) % 4 != 0:
            pb_buf.append(0)
        dst_off = len(pb_buf)
        pb_buf.extend(chunk)
        bv_idx = len(pj["bufferViews"])
        pj["bufferViews"].append({"buffer": 0, "byteOffset": dst_off, "byteLength": len(chunk)})
        acc["bufferView"] = bv_idx
        acc.pop("byteOffset", None)
        acc_idx = len(pj["accessors"])
        pj["accessors"].append(acc)
        return acc_idx

    clip_map = {
        "idle_standing": "Idle",
        "walk_casual_m": "Walk",
        "run_slow": "Run",
    }
    pj["animations"] = []
    acc_cache: Dict[int, int] = {}

    def cached_acc(src_idx: int) -> int:
        if src_idx not in acc_cache:
            acc_cache[src_idx] = copy_accessor(src_idx)
        return acc_cache[src_idx]

    for src_name, dst_name in clip_map.items():
        src_anim = next(a for a in cj["animations"] if a["name"] == src_name)
        new_samplers = []
        new_channels = []
        for ch in src_anim["channels"]:
            src_node = cj["nodes"][ch["target"]["node"]]
            dst_node_idx = node_by_name.get(src_node.get("name"))
            if dst_node_idx is None:
                continue
            samp = src_anim["samplers"][ch["sampler"]]
            s_idx = len(new_samplers)
            new_samplers.append(
                {
                    "input": cached_acc(samp["input"]),
                    "interpolation": samp.get("interpolation", "LINEAR"),
                    "output": cached_acc(samp["output"]),
                }
            )
            new_channels.append(
                {
                    "sampler": s_idx,
                    "target": {"node": dst_node_idx, "path": ch["target"]["path"]},
                }
            )
        pj["animations"].append({"name": dst_name, "channels": new_channels, "samplers": new_samplers})

    while len(pb_buf) % 4 != 0:
        pb_buf.append(0)
    pj["buffers"][0]["byteLength"] = len(pb_buf)
    j_bytes = json.dumps(pj, separators=(",", ":")).encode("utf-8")
    while len(j_bytes) % 4 != 0:
        j_bytes += b" "

    total_len = 12 + 8 + len(j_bytes) + 8 + len(pb_buf)
    out = bytearray()
    out.extend(struct.pack("<III", 0x46546C67, 2, total_len))
    out.extend(struct.pack("<II", len(j_bytes), 0x4E4F534A))
    out.extend(j_bytes)
    out.extend(struct.pack("<II", len(pb_buf), 0x004E4942))
    out.extend(pb_buf)
    out_glb.write_bytes(bytes(out))


def normalize_player() -> dict:
    """Build smooth rigged player.glb with Idle/Walk/Run clips and tintable Shirt material."""
    reset_scene()
    bpy.ops.import_scene.gltf(filepath=str(RAW_V3 / "people" / "bryce.glb"))

    for name in ("Camera", "Light", "Cube", "Icosphere", "bryce"):
        obj = bpy.data.objects.get(name)
        if obj is not None:
            bpy.data.objects.remove(obj, do_unlink=True)

    arm = bpy.data.objects.get("Armature")
    char = bpy.data.objects.get("bryce_L1")
    if arm is None or char is None:
        raise RuntimeError("Missing Armature or bryce_L1 in bryce.glb")
    char.name = "Character"

    for p in char.data.polygons:
        p.use_smooth = True

    # Split Shirt polygons (Color.r ~ 0.25) into a dedicated tintable 'Shirt' material,
    # then strip the Mixamo zone Color attribute/Mix node so skin, shorts, sneakers, and hair use real diffuse textures.
    col_attr = char.data.color_attributes.get("Color")
    body_mat = bpy.data.materials.get("Ch42_Body")
    if col_attr is not None and body_mat is not None:
        shirt_mat = body_mat.copy()
        shirt_mat.name = "Shirt"
        nt = shirt_mat.node_tree
        bsdf = nt.nodes.get("Principled BSDF")
        diff_node = next(
            (n for n in nt.nodes if n.type == "TEX_IMAGE" and n.image and "Diffuse" in n.image.name),
            None,
        )
        if bsdf is not None and diff_node is not None:
            neutral_img = make_neutral_shirt_texture(diff_node.image)
            diff_node.image = neutral_img
            for link in list(bsdf.inputs["Base Color"].links):
                nt.links.remove(link)
            mix = nt.nodes.new("ShaderNodeMix")
            mix.data_type = "RGBA"
            mix.blend_type = "MULTIPLY"
            mix.inputs["Factor"].default_value = 1.0
            mix.inputs[7].default_value = hex_to_linear_rgba("#FF2A5F")
            nt.links.new(diff_node.outputs["Color"], mix.inputs[6])
            nt.links.new(mix.outputs[2], bsdf.inputs["Base Color"])

        shirt_idx = len(char.data.materials)
        char.data.materials.append(shirt_mat)
        for poly in char.data.polygons:
            if poly.material_index != 0:
                continue
            avg_r = sum(col_attr.data[li].color[0] for li in poly.loop_indices) / len(poly.loop_indices)
            if 0.12 <= avg_r <= 0.38:
                poly.material_index = shirt_idx

    # Clean Ch42_Body and Ch42_Hair: wire real Diffuse Image directly into Principled BSDF Base Color
    for mat_name in ("Ch42_Body", "Ch42_Hair"):
        mat = bpy.data.materials.get(mat_name)
        if mat and mat.use_nodes:
            nt = mat.node_tree
            bsdf = nt.nodes.get("Principled BSDF")
            diff_node = next(
                (n for n in nt.nodes if n.type == "TEX_IMAGE" and n.image and "Diffuse" in n.image.name),
                None,
            )
            if bsdf is not None and diff_node is not None:
                if mat_name == "Ch42_Body":
                    remove_arm_tattoos(char, diff_node.image)
                for link in list(bsdf.inputs["Base Color"].links):
                    nt.links.remove(link)
                nt.links.new(diff_node.outputs["Color"], bsdf.inputs["Base Color"])
            if mat_name == "Ch42_Hair" and bsdf is not None and "Alpha" in bsdf.inputs:
                nt.links.new(diff_node.outputs["Alpha"], bsdf.inputs["Alpha"])

    if col_attr is not None:
        char.data.color_attributes.remove(col_attr)

    # Scale Armature cleanly to 1.75m height and bottom-center at (0,0,0)
    bpy.context.view_layer.update()
    bmin, bmax = compute_bounds([char])
    scale = 1.75 / (bmax.z - bmin.z)
    arm.scale = (arm.scale.x * scale, arm.scale.y * scale, arm.scale.z * scale)
    bpy.context.view_layer.update()

    bmin, bmax = compute_bounds([char])
    cx = 0.5 * (bmin.x + bmax.x)
    cy = 0.5 * (bmin.y + bmax.y)
    arm.location += Vector((-cx, -cy, -bmin.z))
    bpy.context.view_layer.update()

    base_glb = RAW_V3 / "people" / "player_base.glb"
    out_path = PUBLIC_MODELS / "player.glb"
    export_glb(base_glb, draco=False, animations=False)
    retarget_clips_to_glb(base_glb, RAW_V3 / "people" / "clips.glb", out_path)

    fmin, fmax = compute_bounds([char])
    fsize = fmax - fmin
    return {
        "id": "player",
        "file": "player.glb",
        "path": "/models/player.glb",
        "source": "StarKnightt/ocean-drive Mixamo Bryce + clips (MIT / Mixamo runtime)",
        "license": "MIT + Mixamo royalty-free runtime",
        "bytes": out_path.stat().st_size,
        "bounds": {
            "width": round(fsize.x, 3),
            "height": round(fsize.z, 3),
            "length": round(fsize.y, 3),
            "minY": round(fmin.z, 4),
        },
        "animations": ["Idle", "Walk", "Run"],
        "tintableMaterial": "Shirt",
    }


def normalize_prop(
    filename: str,
    asset_id: str,
    source: str,
    target_height: float,
    bevel_width: float = 0.0,
) -> dict:
    """Normalize destructible props with smooth shading, bevels, and Draco compression."""
    reset_scene()
    bpy.ops.import_scene.gltf(filepath=str(RAW_V3 / filename))
    meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    flatten_and_apply(meshes)
    for o in list(bpy.data.objects):
        if o.type != "MESH":
            bpy.data.objects.remove(o, do_unlink=True)
    obj = join_objects(meshes, asset_id)

    bmin, bmax = compute_bounds([obj])
    scale = target_height / (bmax.z - bmin.z)
    obj.scale = (scale, scale, scale)
    flatten_and_apply([obj])

    bmin, bmax = compute_bounds([obj])
    cx = 0.5 * (bmin.x + bmax.x)
    cy = 0.5 * (bmin.y + bmax.y)
    obj.location += Vector((-cx, -cy, -bmin.z))
    flatten_and_apply([obj])

    if bevel_width > 0.0:
        bev = obj.modifiers.new("Bevel", "BEVEL")
        bev.width = bevel_width
        bev.segments = 2
        bpy.ops.object.modifier_apply(modifier=bev.name)

    apply_smooth_and_weighted_normals([obj])
    out_path = PUBLIC_MODELS / filename
    nbytes = export_glb(out_path, draco=True)
    fmin, fmax = compute_bounds([obj])
    fsize = fmax - fmin
    return {
        "id": asset_id,
        "file": filename,
        "path": f"/models/{filename}",
        "source": source,
        "license": "CC0 1.0",
        "bytes": nbytes,
        "bounds": {
            "width": round(fsize.x, 3),
            "height": round(fsize.z, 3),
            "length": round(fsize.y, 3),
            "minY": round(fmin.z, 4),
        },
    }


def main() -> None:
    PUBLIC_MODELS.mkdir(parents=True, exist_ok=True)
    for old in OBSOLETE_GLBS:
        p = PUBLIC_MODELS / old
        if p.exists():
            p.unlink()

    entries = [
        normalize_player(),
        normalize_car_sport(),
        normalize_ocean_drive_car("sedan", "car_sedan.glb", "car_sedan", 4.50, "#E8BD55"),
        normalize_ocean_drive_car("suv", "car_suv.glb", "car_suv", 4.60, "#3B82F6"),
        normalize_ocean_drive_car("crossover", "car_police.glb", "car_police", 4.55, "#F3F5F8", is_police=True),
        normalize_prop("prop_hydrant.glb", "prop_hydrant", "Poly Pizza DKkMQbEklp (Fire Hydrant by Quaternius)", 0.90, 0.0),
        normalize_prop("prop_crate.glb", "prop_crate", "Poly Pizza NlXe0ZJGUd (Crate by Quaternius)", 0.80, 0.025),
    ]

    manifest = {
        "version": 3,
        "units": "meters",
        "upAxis": "+Y",
        "forwardAxis": "+Z",
        "origin": "bottom-center",
        "totalBytes": sum(e["bytes"] for e in entries),
        "models": entries,
    }
    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    for e in entries:
        print(f"Exported {e['file']:16s} {e['bytes'] / 1024:7.1f} KB  bounds={e['bounds']}")


if __name__ == "__main__":
    main()
