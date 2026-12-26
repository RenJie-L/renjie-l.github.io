"""Bake one mesh per linked set in a disposable background Blender session."""
import sys
from math import sin, cos
from pathlib import Path

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree


def acceleration(objects):
    verts, faces = [], []
    for obj in objects:
        mesh = obj.data
        start = len(verts)
        verts.extend(obj.matrix_world @ v.co for v in mesh.vertices)
        faces.extend(tuple(start + i for i in f.vertices) for f in mesh.polygons)
    return BVHTree.FromPolygons(verts, faces)


def hemisphere(samples):
    # Cosine-weighted distribution with a golden-angle azimuth.
    for i in range(samples):
        a = i * 2.39996
        z = ((i + .5) / samples) ** .5
        r = (1 - z * z) ** .5
        yield Vector((r * cos(a), r * sin(a), z))


def bake(obj, bvh, probes, material):
    mesh = obj.data
    attr = mesh.color_attributes.new(name="COLOR_0", type="BYTE_COLOR", domain="CORNER")
    colors = [tuple(m.diffuse_color) for m in mesh.materials]
    emissive = [int(m.name[:2]) >= 8 for m in mesh.materials]
    rot = obj.matrix_world.to_3x3()
    for face in mesh.polygons:
        color = colors[face.material_index]
        if not emissive[face.material_index]:
            normal = rot @ face.normal
            center = obj.matrix_world @ face.center + .025 * normal
            basis = normal.to_track_quat('Z', 'Y')
            shade = 0
            for p in probes:
                distance = bvh.ray_cast(center, basis @ p, 8.5)[3]
                if distance is not None:
                    shade += 1 / (1 + distance * .43)
            occlusion = max(.16, 1.0 - 1.11 * shade / len(probes))
            variation = .93 + .07 * sin(face.index * 256.982)
            color = (*(v * occlusion * variation for v in color[:3]), 1)
        for loop in face.loop_indices:
            attr.data[loop].color = color
    mesh.color_attributes.active_color = attr
    mesh.color_attributes.render_color_index = 0
    mesh.materials.clear()
    mesh.materials.append(material)
    mesh.update()


def export(folder):
    folder.mkdir(exist_ok=True, parents=True)
    objects = list(bpy.data.collections["PE-01  /  主装配"].all_objects)
    assert len(objects) == len({o["part"] for o in objects})
    bpy.ops.object.select_all(action='DESELECT')
    material = bpy.data.materials.new("PE-01 / Weathered steel")
    material.use_nodes = True
    node = next(n for n in material.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    node.inputs["Base Color"].default_value = (1, 1, 1, 1)
    node.inputs["Metallic"].default_value = .39
    node.inputs["Roughness"].default_value = .68
    bvh = acceleration(objects)
    probes = list(hemisphere(18))
    baked = set()
    for obj in objects:
        if obj.data not in baked:
            bake(obj, bvh, probes, material)
            baked.add(obj.data)
        obj.select_set(True)
        obj.name = obj["part"] + "_" + obj["name_zh"]
        obj.modifiers.clear()
    (folder / 'plate.png').write_bytes(bpy.data.images["PE01_Plate"].packed_file.data)
    bpy.ops.export_scene.gltf(
        filepath=str(folder / 'web.glb'), export_format='GLB', use_selection=True,
        export_apply=False, export_yup=True, export_extras=False, export_normals=True,
        export_vertex_color='ACTIVE', export_materials='EXPORT', export_animations=False,
        export_cameras=False, export_lights=False, export_texcoords=True,
    )


if __name__ == "__main__":
    if not bpy.app.background:
        raise RuntimeError("Run in background mode to preserve the editable master")
    export(Path(sys.argv[sys.argv.index('--') + 1]))
