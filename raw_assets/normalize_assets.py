"""Normalize raw CC0 GLB models into standardized metric assets for Sunset Coast (v2).

Usage:
    blender --background --python raw_assets/normalize_assets.py
    blender --background --python raw_assets/normalize_assets.py -- --verify-image /tmp/verify_v2.png
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path
from typing import Dict, List, Tuple

import bpy
from mathutils import Euler, Vector

ROOT_DIR = Path(__file__).resolve().parent.parent
RAW_MODELS_DIR = ROOT_DIR / "raw_assets" / "models"
PUBLIC_MODELS_DIR = ROOT_DIR / "public" / "models"
MANIFEST_PATH = PUBLIC_MODELS_DIR / "manifest.json"

VEHICLE_PBR = {
    "Windows": {"roughness": 0.08, "metalness": 0.65},
    "Headlights": {
        "roughness": 0.15,
        "metalness": 0.1,
        "emission": (1.0, 0.86, 0.52),
        "emission_strength": 1.6,
    },
    "TailLights": {
        "roughness": 0.2,
        "metalness": 0.1,
        "emission": (1.0, 0.12, 0.08),
        "emission_strength": 1.35,
    },
    "Black": {"roughness": 0.85, "metalness": 0.0},
    "Grey": {"roughness": 0.45, "metalness": 0.45},
}

WINDOW_LIT_CFG = {
    "base_color": (0.98, 0.82, 0.50),
    "roughness": 0.14,
    "metalness": 0.12,
    "emission": (1.0, 0.76, 0.38),
    "emission_strength": 1.05,
}

WINDOW_DARK_CFG = {
    "base_color": (0.14, 0.21, 0.30),
    "roughness": 0.08,
    "metalness": 0.68,
    "emission": (0.0, 0.0, 0.0),
    "emission_strength": 0.0,
}

STUCCO_CREAM_CFG = {
    "base_color": (0.96, 0.92, 0.86),
    "roughness": 0.84,
    "metalness": 0.0,
}

ASSET_SPECS: Dict[str, dict] = {
    "player.glb": {
        "id": "player",
        "source": "Poly Pizza HMnuH5geEG (Man by Quaternius)",
        "target_axis": "height",
        "target_size": 1.75,
        "yaw_deg": 0.0,
        "keep_armature_actions": {
            "HumanArmature|Man_Idle": "Idle",
            "HumanArmature|Man_Walk": "Walk",
            "HumanArmature|Man_Run": "Run",
        },
        "remove_meshes": ["Icosphere"],
        "recolor": {"Shirt": "#FF2A5F"},
    },
    "car_sport.glb": {
        "id": "car_sport",
        "source": "Poly Pizza 1mkmFkAz5v (Sports Car by Quaternius)",
        "target_axis": "length",
        "target_size": 4.2,
        "yaw_deg": 0.0,
        "recolor": {"White": "#00C2B8"},
        "pbr": {**VEHICLE_PBR, "White": {"roughness": 0.22, "metalness": 0.35}},
    },
    "car_sedan.glb": {
        "id": "car_sedan",
        "source": "Poly Pizza Cz6yDaUcM9 (Car by Quaternius)",
        "target_axis": "length",
        "target_size": 4.5,
        "yaw_deg": 0.0,
        "recolor": {"Blue": "#E8BD55"},
        "pbr": {**VEHICLE_PBR, "Blue": {"roughness": 0.22, "metalness": 0.35}},
    },
    "car_suv.glb": {
        "id": "car_suv",
        "source": "Poly Pizza xsMtZhBkxL (SUV by Quaternius)",
        "target_axis": "length",
        "target_size": 4.6,
        "yaw_deg": 0.0,
        "recolor": {"White": "#3B82F6"},
        "pbr": {**VEHICLE_PBR, "White": {"roughness": 0.22, "metalness": 0.35}},
    },
    "car_police.glb": {
        "id": "car_police",
        "source": "Poly Pizza BwwnUrWGmV (Police Car by Quaternius)",
        "target_axis": "length",
        "target_size": 4.5,
        "yaw_deg": 0.0,
        "split_body_black": "Cop_Cube.001",
        "pbr": {
            **VEHICLE_PBR,
            "White": {"roughness": 0.22, "metalness": 0.35},
            "Cop_BodyBlack": {"roughness": 0.22, "metalness": 0.35},
            "BlueLights": {
                "roughness": 0.15,
                "metalness": 0.1,
                "emission": (0.15, 0.48, 1.0),
                "emission_strength": 1.6,
            },
            "WhiteLights": {
                "roughness": 0.15,
                "metalness": 0.1,
                "emission": (1.0, 0.95, 0.85),
                "emission_strength": 1.4,
            },
        },
    },
    "bldg_hotel.glb": {
        "id": "bldg_hotel",
        "source": "Poly Pizza obYD8hWLTZ (Skyscraper by Kenney)",
        "target_axis": "height",
        "target_size": 15.0,
        "yaw_deg": 0.0,
        "split_window_mat": "window",
        "lit_ratio": 0.38,
        "pbr": {
            "_defaultMat": STUCCO_CREAM_CFG,
            "border": {"base_color": (0.45, 0.48, 0.54), "roughness": 0.78},
            "trim": {"base_color": (0.72, 0.82, 0.90), "roughness": 0.65},
            "roof": {"base_color": (0.36, 0.78, 0.66), "roughness": 0.72},
        },
    },
    "bldg_apt.glb": {
        "id": "bldg_apt",
        "source": "Kenney City Kit Commercial (building-j)",
        "target_axis": "height",
        "target_size": 10.0,
        "yaw_deg": 0.0,
        "window_uv_cell": (5, 2),
        "stucco_uv_cell": (3, 1),
        "lit_ratio": 0.38,
    },
    "bldg_shop.glb": {
        "id": "bldg_shop",
        "source": "Kenney City Kit Commercial (building-k)",
        "target_axis": "height",
        "target_size": 6.5,
        "yaw_deg": 180.0,
        "window_uv_cell": (5, 2),
        "stucco_uv_cell": (3, 1),
        "lit_ratio": 0.40,
    },
    "bldg_villa.glb": {
        "id": "bldg_villa",
        "source": "Poly Pizza htvFgnVP4d (Two story house by Kenney)",
        "target_axis": "height",
        "target_size": 5.5,
        "yaw_deg": 0.0,
        "split_window_mat": "window",
        "lit_ratio": 0.38,
        "pbr": {
            "_defaultMat": {"base_color": (0.98, 0.68, 0.58), "roughness": 0.82},
            "border": {"base_color": (0.96, 0.94, 0.90), "roughness": 0.78},
            "roof": {"base_color": (0.42, 0.80, 0.68), "roughness": 0.72},
        },
    },
    "prop_palm.glb": {
        "id": "prop_palm",
        "source": "Poly Pizza DsrrAYmucG (Palm Tree by Quaternius)",
        "target_axis": "height",
        "target_size": 6.0,
        "yaw_deg": 0.0,
    },
    "prop_hydrant.glb": {
        "id": "prop_hydrant",
        "source": "Poly Pizza DKkMQbEklp (Fire Hydrant by Quaternius)",
        "target_axis": "height",
        "target_size": 0.9,
        "yaw_deg": 0.0,
    },
    "prop_crate.glb": {
        "id": "prop_crate",
        "source": "Poly Pizza NlXe0ZJGUd (Crate by Quaternius)",
        "target_axis": "height",
        "target_size": 0.8,
        "yaw_deg": 0.0,
    },
    "prop_umbrella.glb": {
        "id": "prop_umbrella",
        "source": "Kenney City Kit Commercial (detail-parasol-a)",
        "target_axis": "height",
        "target_size": 2.4,
        "yaw_deg": 0.0,
    },
    "prop_bench.glb": {
        "id": "prop_bench",
        "source": "Poly Pizza jLxjFxFRpw (Bench by Quaternius)",
        "target_axis": "height",
        "target_size": 0.9,
        "yaw_deg": 180.0,
    },
}


def srgb_to_linear(c: float) -> float:
    """Convert an sRGB channel [0, 1] to linear space."""
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def hex_to_linear_rgba(hex_color: str) -> Tuple[float, float, float, float]:
    """Convert #RRGGBB hex string to linear RGBA tuple for Blender Principled BSDF."""
    h = hex_color.lstrip("#")
    r, g, b = (int(h[i : i + 2], 16) / 255.0 for i in (0, 2, 4))
    return (srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b), 1.0)


def reset_scene() -> None:
    """Clear current Blender scene completely."""
    bpy.ops.wm.read_factory_settings(use_empty=True)


def compute_world_bounds(mesh_objs: List[bpy.types.Object]) -> Tuple[Vector, Vector]:
    """Return (min_corner, max_corner) in Blender world coordinates across evaluated meshes."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    pts: List[Vector] = []
    for obj in mesh_objs:
        eval_obj = obj.evaluated_get(depsgraph)
        mesh = eval_obj.to_mesh()
        for v in mesh.vertices:
            pts.append(obj.matrix_world @ v.co)
        eval_obj.to_mesh_clear()
    if not pts:
        return Vector((0.0, 0.0, 0.0)), Vector((0.0, 0.0, 0.0))
    xs = [p.x for p in pts]
    ys = [p.y for p in pts]
    zs = [p.z for p in pts]
    return Vector((min(xs), min(ys), min(zs))), Vector((max(xs), max(ys), max(zs)))


def apply_all_transforms(objs: List[bpy.types.Object]) -> None:
    """Apply location, rotation, and scale on the given objects."""
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objs:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)


def unparent_keep_transform(objs: List[bpy.types.Object]) -> None:
    """Flatten hierarchy while preserving world transforms."""
    for obj in objs:
        if obj.parent is not None:
            world_mat = obj.matrix_world.copy()
            obj.parent = None
            obj.matrix_world = world_mat


def recolor_materials(recolor_map: Dict[str, str]) -> None:
    """Update Principled BSDF Base Color for matching material names."""
    if not recolor_map:
        return
    for mat in bpy.data.materials:
        if mat.name in recolor_map and mat.use_nodes:
            bsdf = mat.node_tree.nodes.get("Principled BSDF")
            if bsdf is not None:
                bsdf.inputs["Base Color"].default_value = hex_to_linear_rgba(
                    recolor_map[mat.name]
                )


def split_body_black_material(body_mesh_name: str) -> None:
    """Duplicate 'Black' on the vehicle body mesh so body paint can gleam while tires stay matte."""
    body_obj = bpy.data.objects.get(body_mesh_name)
    if body_obj is None or body_obj.type != "MESH":
        return
    for idx, slot in enumerate(body_obj.material_slots):
        if slot.material and slot.material.name == "Black":
            dup = slot.material.copy()
            dup.name = "Cop_BodyBlack"
            body_obj.data.materials[idx] = dup


def apply_pbr_overrides(pbr_map: Dict[str, dict]) -> None:
    """Apply base color, roughness, metalness, and optional emissive tuning to materials."""
    if not pbr_map:
        return
    for mat in bpy.data.materials:
        cfg = pbr_map.get(mat.name)
        if not cfg or not mat.use_nodes:
            continue
        bsdf = mat.node_tree.nodes.get("Principled BSDF")
        if bsdf is None:
            continue
        if "base_color" in cfg:
            r, g, b = cfg["base_color"]
            bsdf.inputs["Base Color"].default_value = (
                srgb_to_linear(r),
                srgb_to_linear(g),
                srgb_to_linear(b),
                1.0,
            )
        if "roughness" in cfg:
            bsdf.inputs["Roughness"].default_value = cfg["roughness"]
        if "metalness" in cfg:
            bsdf.inputs["Metallic"].default_value = cfg["metalness"]
        if "emission" in cfg and "Emission Color" in bsdf.inputs:
            r, g, b = cfg["emission"]
            bsdf.inputs["Emission Color"].default_value = (
                srgb_to_linear(r),
                srgb_to_linear(g),
                srgb_to_linear(b),
                1.0,
            )
        if "emission_strength" in cfg and "Emission Strength" in bsdf.inputs:
            bsdf.inputs["Emission Strength"].default_value = cfg["emission_strength"]


def make_pbr_material(name: str, cfg: dict) -> bpy.types.Material:
    """Create a standalone Principled BSDF material from a PBR config dict."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf is not None:
        if "base_color" in cfg:
            r, g, b = cfg["base_color"]
            bsdf.inputs["Base Color"].default_value = (
                srgb_to_linear(r),
                srgb_to_linear(g),
                srgb_to_linear(b),
                1.0,
            )
        if "roughness" in cfg:
            bsdf.inputs["Roughness"].default_value = cfg["roughness"]
        if "metalness" in cfg:
            bsdf.inputs["Metallic"].default_value = cfg["metalness"]
        if "emission" in cfg and "Emission Color" in bsdf.inputs:
            r, g, b = cfg["emission"]
            bsdf.inputs["Emission Color"].default_value = (
                srgb_to_linear(r),
                srgb_to_linear(g),
                srgb_to_linear(b),
                1.0,
            )
        if "emission_strength" in cfg and "Emission Strength" in bsdf.inputs:
            bsdf.inputs["Emission Strength"].default_value = cfg["emission_strength"]
    return mat


def group_connected_polys(
    obj: bpy.types.Object, candidate_indices: List[int]
) -> List[List[int]]:
    """Group polygon indices into connected vertex-sharing islands (one per window pane)."""
    if not candidate_indices:
        return []
    cand_set = set(candidate_indices)
    vert_to_polys: Dict[int, List[int]] = {}
    for pi in candidate_indices:
        for vi in obj.data.polygons[pi].vertices:
            vert_to_polys.setdefault(vi, []).append(pi)

    visited = set()
    islands: List[List[int]] = []
    for start in candidate_indices:
        if start in visited:
            continue
        stack = [start]
        visited.add(start)
        comp: List[int] = []
        while stack:
            cur = stack.pop()
            comp.append(cur)
            for vi in obj.data.polygons[cur].vertices:
                for nb in vert_to_polys.get(vi, []):
                    if nb in cand_set and nb not in visited:
                        visited.add(nb)
                        stack.append(nb)
        islands.append(comp)
    # Sort islands deterministically by spatial center for reproducible lit/dark pattern
    islands.sort(
        key=lambda comp: (
            round(sum(obj.data.polygons[p].center.z for p in comp) / len(comp), 2),
            round(sum(obj.data.polygons[p].center.x for p in comp) / len(comp), 2),
            round(sum(obj.data.polygons[p].center.y for p in comp) / len(comp), 2),
        )
    )
    return islands


def is_island_lit(idx: int, center: Vector, lit_ratio: float) -> bool:
    """Deterministic pseudo-random check yielding varied ~38% lit windows without uniform stripes."""
    h = (
        int(round(center.x * 13.7)) * 73856093
        ^ int(round(center.y * 17.3)) * 19349663
        ^ int(round(center.z * 23.1)) * 83492791
        ^ (idx * 2654435761)
    ) & 0xFFFFFFFF
    return (h % 100) < int(lit_ratio * 100)


def split_window_material_islands(
    mesh_objs: List[bpy.types.Object], mat_name: str, lit_ratio: float
) -> None:
    """Split a shared window material into varied lit/dark glass islands."""
    lit_mat = make_pbr_material("WindowLit", WINDOW_LIT_CFG)
    dark_mat = make_pbr_material("WindowDark", WINDOW_DARK_CFG)

    for obj in mesh_objs:
        target_slots = {
            i for i, s in enumerate(obj.material_slots) if s.material and s.material.name == mat_name
        }
        if not target_slots:
            continue
        cand_polys = [p.index for p in obj.data.polygons if p.material_index in target_slots]
        islands = group_connected_polys(obj, cand_polys)
        lit_idx = len(obj.data.materials)
        obj.data.materials.append(lit_mat)
        dark_idx = len(obj.data.materials)
        obj.data.materials.append(dark_mat)
        for i, comp in enumerate(islands):
            cx = sum(obj.data.polygons[p].center.x for p in comp) / len(comp)
            cy = sum(obj.data.polygons[p].center.y for p in comp) / len(comp)
            cz = sum(obj.data.polygons[p].center.z for p in comp) / len(comp)
            chosen = lit_idx if is_island_lit(i, Vector((cx, cy, cz)), lit_ratio) else dark_idx
            for pi in comp:
                obj.data.polygons[pi].material_index = chosen


def apply_commercial_building_polish(
    mesh_objs: List[bpy.types.Object],
    window_cell: Tuple[int, int] | None,
    stucco_cell: Tuple[int, int] | None,
    lit_ratio: float,
) -> None:
    """Split UV-mapped commercial window panes into lit/dark glass and brighten stucco walls."""
    lit_mat = make_pbr_material("WindowLit", WINDOW_LIT_CFG)
    dark_mat = make_pbr_material("WindowDark", WINDOW_DARK_CFG)
    stucco_mat = make_pbr_material("StuccoCream", STUCCO_CREAM_CFG)

    for obj in mesh_objs:
        if not obj.data.uv_layers.active:
            continue
        uv_layer = obj.data.uv_layers.active.data
        win_polys: List[int] = []
        stucco_polys: List[int] = []
        for poly in obj.data.polygons:
            u = sum(uv_layer[li].uv.x for li in poly.loop_indices) / len(poly.loop_indices)
            v = sum(uv_layer[li].uv.y for li in poly.loop_indices) / len(poly.loop_indices)
            cell = (int((u % 1.0) * 8), int((v % 1.0) * 4))
            if window_cell and cell == window_cell:
                win_polys.append(poly.index)
            elif stucco_cell and cell == stucco_cell:
                stucco_polys.append(poly.index)

        if stucco_polys:
            stucco_idx = len(obj.data.materials)
            obj.data.materials.append(stucco_mat)
            for pi in stucco_polys:
                obj.data.polygons[pi].material_index = stucco_idx

        if win_polys:
            islands = group_connected_polys(obj, win_polys)
            lit_idx = len(obj.data.materials)
            obj.data.materials.append(lit_mat)
            dark_idx = len(obj.data.materials)
            obj.data.materials.append(dark_mat)
            for i, comp in enumerate(islands):
                cx = sum(obj.data.polygons[p].center.x for p in comp) / len(comp)
                cy = sum(obj.data.polygons[p].center.y for p in comp) / len(comp)
                cz = sum(obj.data.polygons[p].center.z for p in comp) / len(comp)
                chosen = lit_idx if is_island_lit(i, Vector((cx, cy, cz)), lit_ratio) else dark_idx
                for pi in comp:
                    obj.data.polygons[pi].material_index = chosen


def normalize_animated_player(filename: str, spec: dict) -> dict:
    """Normalize rigged player.glb while preserving Idle/Walk/Run skeletal animations."""
    src_path = RAW_MODELS_DIR / filename
    dst_path = PUBLIC_MODELS_DIR / filename

    reset_scene()
    bpy.ops.import_scene.gltf(filepath=str(src_path))

    for obj in list(bpy.context.scene.objects):
        if obj.type in ("CAMERA", "LIGHT"):
            bpy.data.objects.remove(obj, do_unlink=True)

    for name in spec.get("remove_meshes", []):
        obj = bpy.data.objects.get(name)
        if obj is not None:
            bpy.data.objects.remove(obj, do_unlink=True)

    armatures = [o for o in bpy.context.scene.objects if o.type == "ARMATURE"]
    mesh_objs = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not armatures or not mesh_objs:
        raise RuntimeError("Expected armature and mesh in player.glb")
    arm = armatures[0]

    # Filter and rename kept actions
    keep_map: Dict[str, str] = spec["keep_armature_actions"]
    kept_names: List[str] = []
    for action in list(bpy.data.actions):
        if action.name in keep_map:
            action.name = keep_map[action.name]
            action.use_fake_user = True
            kept_names.append(action.name)
        else:
            bpy.data.actions.remove(action)

    # Set Idle pose at frame 1 to measure exact standing bounds
    arm.data.pose_position = "POSE"
    if arm.animation_data is None:
        arm.animation_data_create()
    if "Idle" in bpy.data.actions:
        arm.animation_data.action = bpy.data.actions["Idle"]
    bpy.context.scene.frame_set(1)
    bpy.context.view_layer.update()

    # Scale parent RootNode (or armature) without applying armature scale so bone location fcurves remain proportional
    root_obj = arm.parent if arm.parent is not None else arm
    bmin, bmax = compute_world_bounds(mesh_objs)
    height = (bmax - bmin).z
    scale_factor = spec["target_size"] / height
    root_obj.scale = (
        root_obj.scale.x * scale_factor,
        root_obj.scale.y * scale_factor,
        root_obj.scale.z * scale_factor,
    )
    yaw_rad = math.radians(spec.get("yaw_deg", 0.0))
    if abs(yaw_rad) > 1e-6:
        root_obj.rotation_euler.z += yaw_rad
    bpy.context.view_layer.update()

    bmin, bmax = compute_world_bounds(mesh_objs)
    cx = 0.5 * (bmin.x + bmax.x)
    cy = 0.5 * (bmin.y + bmax.y)
    root_obj.location += Vector((-cx, -cy, -bmin.z))
    bpy.context.view_layer.update()

    recolor_materials(spec.get("recolor", {}))

    PUBLIC_MODELS_DIR.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(dst_path),
        export_format="GLB",
        export_yup=True,
        export_animations=True,
        export_animation_mode="ACTIONS",
        export_nla_strips=False,
        export_cameras=False,
        export_lights=False,
    )

    final_bmin, final_bmax = compute_world_bounds(mesh_objs)
    final_size = final_bmax - final_bmin
    return {
        "id": spec["id"],
        "file": filename,
        "path": f"/models/{filename}",
        "source": spec["source"],
        "license": "CC0 1.0",
        "bytes": dst_path.stat().st_size,
        "bounds": {
            "width": round(final_size.x, 3),
            "height": round(final_size.z, 3),
            "length": round(final_size.y, 3),
            "minY": round(final_bmin.z, 4),
        },
        "animations": sorted(kept_names),
    }


def normalize_single_asset(filename: str, spec: dict) -> dict:
    """Import raw GLB, normalize orientation/scale/origin, and export GLB."""
    if spec.get("keep_armature_actions"):
        return normalize_animated_player(filename, spec)

    src_path = RAW_MODELS_DIR / filename
    dst_path = PUBLIC_MODELS_DIR / filename
    if not src_path.exists():
        raise FileNotFoundError(f"Missing raw asset: {src_path}")

    reset_scene()
    bpy.ops.import_scene.gltf(filepath=str(src_path))

    for obj in list(bpy.context.scene.objects):
        if obj.type in ("CAMERA", "LIGHT"):
            bpy.data.objects.remove(obj, do_unlink=True)

    for name in spec.get("remove_meshes", []):
        obj = bpy.data.objects.get(name)
        if obj is not None:
            bpy.data.objects.remove(obj, do_unlink=True)

    mesh_objs = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not mesh_objs:
        raise RuntimeError(f"No mesh objects found in {src_path}")

    unparent_keep_transform(mesh_objs)
    for obj in list(bpy.context.scene.objects):
        if obj.type != "MESH":
            bpy.data.objects.remove(obj, do_unlink=True)

    apply_all_transforms(mesh_objs)

    yaw_rad = math.radians(spec.get("yaw_deg", 0.0))
    if abs(yaw_rad) > 1e-6:
        rot_mat = Euler((0.0, 0.0, yaw_rad), "XYZ").to_matrix().to_4x4()
        for obj in mesh_objs:
            obj.matrix_world = rot_mat @ obj.matrix_world
        apply_all_transforms(mesh_objs)

    bmin, bmax = compute_world_bounds(mesh_objs)
    size = bmax - bmin
    axis = spec["target_axis"]
    current_dim = size.z if axis == "height" else size.y
    if current_dim <= 1e-6:
        raise RuntimeError(f"Zero target dimension for {filename}: {size}")

    scale_factor = spec["target_size"] / current_dim
    for obj in mesh_objs:
        obj.scale = (scale_factor, scale_factor, scale_factor)
    apply_all_transforms(mesh_objs)

    bmin, bmax = compute_world_bounds(mesh_objs)
    center_x = 0.5 * (bmin.x + bmax.x)
    center_y = 0.5 * (bmin.y + bmax.y)
    min_z = bmin.z
    offset = Vector((-center_x, -center_y, -min_z))
    for obj in mesh_objs:
        obj.location += offset
    apply_all_transforms(mesh_objs)

    if spec.get("split_body_black"):
        split_body_black_material(spec["split_body_black"])
    if spec.get("split_window_mat"):
        split_window_material_islands(
            mesh_objs, spec["split_window_mat"], spec.get("lit_ratio", 0.38)
        )
    if spec.get("window_uv_cell") or spec.get("stucco_uv_cell"):
        apply_commercial_building_polish(
            mesh_objs,
            spec.get("window_uv_cell"),
            spec.get("stucco_uv_cell"),
            spec.get("lit_ratio", 0.38),
        )
    recolor_materials(spec.get("recolor", {}))
    apply_pbr_overrides(spec.get("pbr", {}))

    PUBLIC_MODELS_DIR.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(dst_path),
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_animations=False,
        export_cameras=False,
        export_lights=False,
    )

    final_bmin, final_bmax = compute_world_bounds(mesh_objs)
    final_size = final_bmax - final_bmin
    return {
        "id": spec["id"],
        "file": filename,
        "path": f"/models/{filename}",
        "source": spec["source"],
        "license": "CC0 1.0",
        "bytes": dst_path.stat().st_size,
        "bounds": {
            "width": round(final_size.x, 3),
            "height": round(final_size.z, 3),
            "length": round(final_size.y, 3),
            "minY": round(final_bmin.z, 4),
        },
    }


def make_red_arrow(name: str, origin: Vector, length: float = 2.6) -> None:
    """Create a bright red arrow on the ground pointing along glTF +Z (Blender -Y)."""
    mat = bpy.data.materials.get("RedArrowMat")
    if mat is None:
        mat = bpy.data.materials.new("RedArrowMat")
        mat.use_nodes = True
        bsdf = mat.node_tree.nodes.get("Principled BSDF")
        bsdf.inputs["Base Color"].default_value = (0.95, 0.02, 0.02, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.4

    bpy.ops.mesh.primitive_cube_add(size=1.0)
    shaft = bpy.context.active_object
    shaft.name = f"{name}_shaft"
    shaft.scale = (0.14, length * 0.72, 0.05)
    shaft.location = (origin.x, origin.y - length * 0.36, 0.03)
    shaft.data.materials.append(mat)

    bpy.ops.mesh.primitive_cone_add(vertices=4, radius1=0.28, depth=0.55)
    tip = bpy.context.active_object
    tip.name = f"{name}_tip"
    tip.rotation_euler = (math.radians(90), 0.0, 0.0)
    tip.scale = (1.0, 1.0, 0.3)
    tip.location = (origin.x, origin.y - length * 0.82, 0.04)
    tip.data.materials.append(mat)


def render_verification_overview(out_path: Path) -> None:
    """Re-import all 14 exported public/models/*.glb and render an overview with +Z arrows."""
    reset_scene()

    bpy.ops.mesh.primitive_plane_add(size=100.0, location=(0.0, 0.0, -0.002))
    ground = bpy.context.active_object
    g_mat = bpy.data.materials.new("GroundMat")
    g_mat.use_nodes = True
    bsdf = g_mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.18, 0.19, 0.24, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.9
    ground.data.materials.append(g_mat)

    slots = [
        ("player.glb", Vector((-15.0, -6.5, 0.0)), 2.0),
        ("car_sport.glb", Vector((-10.5, -6.5, 0.0)), 3.5),
        ("car_sedan.glb", Vector((-6.0, -6.5, 0.0)), 3.5),
        ("car_suv.glb", Vector((-1.5, -6.5, 0.0)), 3.5),
        ("car_police.glb", Vector((3.0, -6.5, 0.0)), 3.5),
        ("prop_umbrella.glb", Vector((7.5, -6.5, 0.0)), 1.8),
        ("prop_bench.glb", Vector((11.5, -6.5, 0.0)), 1.8),
        ("prop_hydrant.glb", Vector((14.5, -6.5, 0.0)), 1.5),
        ("prop_crate.glb", Vector((17.0, -6.5, 0.0)), 1.5),
        ("bldg_hotel.glb", Vector((-16.5, 8.5, 0.0)), 5.0),
        ("bldg_apt.glb", Vector((-5.5, 8.5, 0.0)), 5.5),
        ("bldg_shop.glb", Vector((7.0, 8.5, 0.0)), 4.5),
        ("bldg_villa.glb", Vector((17.5, 8.5, 0.0)), 4.5),
        ("prop_palm.glb", Vector((25.0, 8.5, 0.0)), 3.2),
    ]

    for fname, pos, arrow_len in slots:
        path = PUBLIC_MODELS_DIR / fname
        before = set(bpy.context.scene.objects)
        bpy.ops.import_scene.gltf(filepath=str(path))
        imported = [o for o in bpy.context.scene.objects if o not in before]
        for obj in imported:
            if obj.parent is None:
                obj.location += pos
        make_red_arrow(fname, pos, length=arrow_len)

    world = bpy.data.worlds.new("SunsetWorld")
    bpy.context.scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs[0].default_value = (0.50, 0.36, 0.38, 1.0)
    bg.inputs[1].default_value = 1.3

    sun_data = bpy.data.lights.new("SunsetSun", "SUN")
    sun_data.energy = 2.6
    sun_data.color = (1.0, 0.82, 0.45)
    sun = bpy.data.objects.new("SunsetSun", sun_data)
    bpy.context.scene.collection.objects.link(sun)
    sun.rotation_euler = (math.radians(48), math.radians(15), math.radians(32))

    cam_data = bpy.data.cameras.new("OverviewCam")
    cam_data.lens = 35.0
    cam = bpy.data.objects.new("OverviewCam", cam_data)
    bpy.context.scene.collection.objects.link(cam)
    bpy.context.scene.camera = cam
    cam.location = (18.0, -34.0, 18.0)
    target = Vector((2.5, 0.5, 3.0))
    cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()

    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 24
    scene.cycles.use_denoising = False
    scene.render.resolution_x = 1600
    scene.render.resolution_y = 900
    out_path.parent.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = str(out_path)
    bpy.ops.render.render(write_still=True)


def parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(description="Normalize raw GLB assets.")
    parser.add_argument(
        "--verify-image",
        type=Path,
        default=None,
        help="Optional path to render a combined verification overview PNG.",
    )
    parser.add_argument(
        "--only",
        nargs="+",
        default=None,
        help="Optional subset of GLB filenames to re-export (keeps other manifest entries).",
    )
    return parser.parse_args(argv)


def main() -> None:
    args = parse_args()
    existing_by_file = {}
    if MANIFEST_PATH.exists():
        try:
            existing_data = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
            existing_by_file = {e["file"]: e for e in existing_data.get("models", [])}
        except Exception:
            existing_by_file = {}

    only_set = set(args.only) if args.only else None
    total_bytes = 0
    manifest_entries = []
    print("=== Normalizing GLB Assets (v2) ===")
    for fname, spec in ASSET_SPECS.items():
        if only_set is not None and fname not in only_set and fname in existing_by_file:
            entry = existing_by_file[fname]
        else:
            entry = normalize_single_asset(fname, spec)
        total_bytes += entry["bytes"]
        manifest_entries.append(entry)
        b = entry["bounds"]
        print(
            f"  {entry['file']:16s} | {entry['bytes']/1024:6.1f} KB | "
            f"W(x)={b['width']:5.2f}m H(y)={b['height']:5.2f}m L(z)={b['length']:5.2f}m | "
            f"minY={b['minY']}"
        )

    manifest = {
        "version": 2,
        "units": "meters",
        "upAxis": "+Y",
        "forwardAxis": "+Z",
        "origin": "bottom-center",
        "totalBytes": total_bytes,
        "models": manifest_entries,
    }
    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Total size: {total_bytes / (1024 * 1024):.2f} MB (limit <= 15.00 MB)")
    print(f"Updated manifest: {MANIFEST_PATH}")

    if args.verify_image is not None:
        render_verification_overview(args.verify_image)
        print(f"Saved verification render: {args.verify_image}")


if __name__ == "__main__":
    main()
