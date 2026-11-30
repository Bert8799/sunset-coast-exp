"""Normalize raw CC0 GLB models into standardized metric assets for Sunset Coast.

Usage:
    blender --background --python raw_assets/normalize_assets.py
    blender --background --python raw_assets/normalize_assets.py -- --verify-image /tmp/verify_normalized.png
"""

from __future__ import annotations

import argparse
import math
import os
import sys
from pathlib import Path
from typing import Dict, List, Tuple

import bpy
from mathutils import Euler, Vector

ROOT_DIR = Path(__file__).resolve().parent.parent
RAW_MODELS_DIR = ROOT_DIR / "raw_assets" / "models"
PUBLIC_MODELS_DIR = ROOT_DIR / "public" / "models"

ASSET_SPECS: Dict[str, dict] = {
    "player.glb": {
        "target_axis": "height",
        "target_size": 1.75,
        "yaw_deg": 0.0,
        "strip_armature": True,
        "pose_action": "HumanArmature|Man_Idle",
        "remove_meshes": ["Icosphere"],
        "recolor": {"Shirt": "#FF2A5F"},
    },
    "car_sport.glb": {
        "target_axis": "length",
        "target_size": 4.2,
        "yaw_deg": 0.0,
        "recolor": {"White": "#00C2B8"},
    },
    "car_sedan.glb": {
        "target_axis": "length",
        "target_size": 4.5,
        "yaw_deg": 0.0,
        "recolor": {"Blue": "#E8BD55"},
    },
    "car_suv.glb": {
        "target_axis": "length",
        "target_size": 4.6,
        "yaw_deg": 0.0,
        "recolor": {"White": "#3B82F6"},
    },
    "car_police.glb": {
        "target_axis": "length",
        "target_size": 4.5,
        "yaw_deg": 0.0,
    },
    "bldg_house.glb": {
        "target_axis": "height",
        "target_size": 6.5,
        "yaw_deg": 0.0,
    },
    "bldg_shop.glb": {
        "target_axis": "height",
        "target_size": 8.5,
        "yaw_deg": 0.0,
    },
    "prop_palm.glb": {
        "target_axis": "height",
        "target_size": 6.0,
        "yaw_deg": 0.0,
    },
    "prop_hydrant.glb": {
        "target_axis": "height",
        "target_size": 0.9,
        "yaw_deg": 0.0,
    },
    "prop_crate.glb": {
        "target_axis": "height",
        "target_size": 0.8,
        "yaw_deg": 0.0,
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
    """Return (min_corner, max_corner) in Blender world coordinates across meshes."""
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


def strip_armatures_and_bake(
    mesh_objs: List[bpy.types.Object], pose_action: str | None = None
) -> None:
    """Optionally select a pose action, bake armature modifiers, and remove armatures."""
    armatures = [o for o in bpy.context.scene.objects if o.type == "ARMATURE"]
    if pose_action and pose_action in bpy.data.actions:
        for arm in armatures:
            arm.data.pose_position = "POSE"
            if arm.animation_data is None:
                arm.animation_data_create()
            arm.animation_data.action = bpy.data.actions[pose_action]
        bpy.context.scene.frame_set(1)
        bpy.context.view_layer.update()

    for obj in mesh_objs:
        bpy.ops.object.select_all(action="DESELECT")
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        for mod in list(obj.modifiers):
            if mod.type == "ARMATURE":
                bpy.ops.object.modifier_apply(modifier=mod.name)

    unparent_keep_transform(mesh_objs)

    for obj in armatures:
        bpy.data.objects.remove(obj, do_unlink=True)

    for action in list(bpy.data.actions):
        bpy.data.actions.remove(action)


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


def normalize_single_asset(filename: str, spec: dict) -> dict:
    """Import raw GLB, normalize orientation/scale/origin, and export GLB."""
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

    if spec.get("strip_armature"):
        strip_armatures_and_bake(mesh_objs, spec.get("pose_action"))
        mesh_objs = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    else:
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
    # In Blender Z-up (before glTF Y-up export):
    #   Blender X -> glTF X (width)
    #   Blender Z -> glTF Y (height)
    #   Blender -Y -> glTF +Z (forward length)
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

    recolor_materials(spec.get("recolor", {}))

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
        "file": filename,
        "bytes": dst_path.stat().st_size,
        "width_x": round(final_size.x, 3),
        "length_z": round(final_size.y, 3),
        "height_y": round(final_size.z, 3),
        "min_y": round(final_bmin.z, 4),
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

    # Shaft pointing along Blender -Y (which corresponds to Three.js/glTF +Z)
    bpy.ops.mesh.primitive_cube_add(size=1.0)
    shaft = bpy.context.active_object
    shaft.name = f"{name}_shaft"
    shaft.scale = (0.14, length * 0.72, 0.05)
    shaft.location = (origin.x, origin.y - length * 0.36, 0.03)
    shaft.data.materials.append(mat)

    # Tip cone pointing toward Blender -Y
    bpy.ops.mesh.primitive_cone_add(vertices=4, radius1=0.28, depth=0.55)
    tip = bpy.context.active_object
    tip.name = f"{name}_tip"
    tip.rotation_euler = (math.radians(90), 0.0, 0.0)
    tip.scale = (1.0, 1.0, 0.3)
    tip.location = (origin.x, origin.y - length * 0.82, 0.04)
    tip.data.materials.append(mat)


def render_verification_overview(out_path: Path) -> None:
    """Re-import all 10 exported public/models/*.glb and render an overview with +Z arrows."""
    reset_scene()

    # Ground plane
    bpy.ops.mesh.primitive_plane_add(size=80.0, location=(0.0, 0.0, -0.002))
    ground = bpy.context.active_object
    g_mat = bpy.data.materials.new("GroundMat")
    g_mat.use_nodes = True
    bsdf = g_mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.18, 0.19, 0.24, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.9
    ground.data.materials.append(g_mat)

    # Place all 10 exported models in 2 rows (front row: player + 4 cars + 2 props; back row: 2 buildings + palm)
    slots = [
        ("player.glb", Vector((-10.5, -5.5, 0.0)), 2.2),
        ("car_sport.glb", Vector((-6.0, -5.5, 0.0)), 3.6),
        ("car_sedan.glb", Vector((-1.5, -5.5, 0.0)), 3.6),
        ("car_suv.glb", Vector((3.0, -5.5, 0.0)), 3.6),
        ("car_police.glb", Vector((7.5, -5.5, 0.0)), 3.6),
        ("prop_hydrant.glb", Vector((11.5, -5.5, 0.0)), 1.6),
        ("prop_crate.glb", Vector((14.0, -5.5, 0.0)), 1.6),
        ("bldg_house.glb", Vector((-7.0, 5.5, 0.0)), 5.5),
        ("bldg_shop.glb", Vector((2.5, 5.5, 0.0)), 6.0),
        ("prop_palm.glb", Vector((11.0, 5.5, 0.0)), 3.2),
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

    # Lighting matching Sunset Coastal spec
    world = bpy.data.worlds.new("SunsetWorld")
    bpy.context.scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs[0].default_value = (0.45, 0.34, 0.38, 1.0)
    bg.inputs[1].default_value = 1.2

    sun_data = bpy.data.lights.new("SunsetSun", "SUN")
    sun_data.energy = 2.6
    sun_data.color = (1.0, 0.82, 0.45)
    sun = bpy.data.objects.new("SunsetSun", sun_data)
    bpy.context.scene.collection.objects.link(sun)
    sun.rotation_euler = (math.radians(48), math.radians(15), math.radians(32))

    # Oblique front-quarter overview camera looking toward the +Z arrows
    cam_data = bpy.data.cameras.new("OverviewCam")
    cam_data.lens = 35.0
    cam = bpy.data.objects.new("OverviewCam", cam_data)
    bpy.context.scene.collection.objects.link(cam)
    bpy.context.scene.camera = cam
    cam.location = (12.0, -24.0, 15.5)
    target = Vector((1.5, -0.5, 1.8))
    cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()

    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 24
    scene.cycles.use_denoising = False
    scene.render.resolution_x = 1440
    scene.render.resolution_y = 840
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
    return parser.parse_args(argv)


def main() -> None:
    args = parse_args()
    total_bytes = 0
    print("=== Normalizing 10 GLB Assets ===")
    for fname, spec in ASSET_SPECS.items():
        stats = normalize_single_asset(fname, spec)
        total_bytes += stats["bytes"]
        print(
            f"  {stats['file']:16s} | {stats['bytes']/1024:6.1f} KB | "
            f"W(x)={stats['width_x']:5.2f}m H(y)={stats['height_y']:5.2f}m L(z)={stats['length_z']:5.2f}m | "
            f"min_y={stats['min_y']}"
        )
    print(f"Total size: {total_bytes / (1024 * 1024):.2f} MB (limit <= 10.00 MB)")

    if args.verify_image is not None:
        render_verification_overview(args.verify_image)
        print(f"Saved verification render: {args.verify_image}")


if __name__ == "__main__":
    main()
