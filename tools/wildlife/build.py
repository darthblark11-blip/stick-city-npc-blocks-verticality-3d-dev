"""Build the editable forest wildlife collection and export its game meshes with Blender."""
import json
import math
import re
import struct
import sys
from collections import defaultdict
from pathlib import Path
from statistics import median

import bpy
import bmesh
from mathutils import Euler, Vector

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.dont_write_bytecode = True
from predators import SPECIES as PREDATORS, build as predator
from ungulates import SPECIES as UNGULATES, build as ungulate
from birds import SPECIES as BIRDS, build as bird
from small_mammals import SPECIES as SMALL, build as mammal
from reptiles import SPECIES as REPTILES, build as reptile

ROOT = HERE.parent.parent
OUT = ROOT / 'assets' / 'wildlife'
PARTS = ['body', 'head', 'tail', 'legFL', 'legFR', 'legHL', 'legHR', 'wingL', 'wingR', 'antlers']
VERTEX = struct.Struct('<3h3b3BB3x')
BUILDERS = [(PREDATORS, predator), (UNGULATES, ungulate), (BIRDS, bird), (SMALL, mammal), (REPTILES, reptile)]


def linear(value):
    return value / 12.92 if value <= .04045 else ((value + .055) / 1.055) ** 2.4


def srgb(value):
    return 12.92 * value if value <= .0031308 else 1.055 * value ** (1 / 2.4) - .055


def material(hex_color):
    name = hex_color.upper()
    mat = bpy.data.materials.get(name)
    if mat is None:
        mat = bpy.data.materials.new(name)
        rgb = bytes.fromhex(name.lstrip('#'))
        mat.diffuse_color = (*[linear(c / 255) for c in rgb], 1)
    return mat


def ring_faces(count, sides):
    faces = [tuple(reversed(range(sides)))]
    for ring in range(count - 1):
        for i in range(sides):
            a = ring * sides + i
            b = ring * sides + (i + 1) % sides
            faces.append((a, b, b + sides, a + sides))
    faces.append(tuple(range((count - 1) * sides, count * sides)))
    return faces


def pivot_for(part, coords):
    if part == 'body':
        return Vector((0, 0, 0))
    if part.startswith('wing'):
        return Vector((0.08, .20 if part == 'wingL' else -.20, .65))
    if part.startswith('leg'):
        top = max(v.z for v in coords)
        points = [v for v in coords if v.z >= top - .09]
    elif part == 'tail':
        front = max(v.x for v in coords)
        points = [v for v in coords if v.x >= front - .10]
    else:
        points = [v for v in coords if abs(v.y) < .22 and .58 < v.x < .95] or coords
    return Vector(tuple(median(v[i] for v in points) for i in range(3)))


class Model:
    """Combine named details into rigid, independently animatable Blender mesh objects."""
    def __init__(self):
        self.shapes = defaultdict(list)

    def mesh(self, name, vertices, faces, color, part='body'):
        if part not in PARTS:
            raise ValueError(f'Unknown part {part} on {name}')
        self.shapes[part].append((name, list(map(Vector, vertices)), list(faces), color))

    def loft(self, name, sections, color, part='body', sides=10):
        vertices = []
        for x, y, z, ry, rz in sections:
            for i in range(sides):
                angle = math.tau * i / sides
                vertices.append((x, y + ry * math.cos(angle), z + rz * math.sin(angle)))
        self.mesh(name, vertices, ring_faces(len(sections), sides), color, part)

    def ellipsoid(self, name, center, radii, color, part='body', rotation=(0, 0, 0), segments=10, rings=5):
        coords = [(0, 0, -1)]
        for ring in range(1, rings):
            lat = math.pi * (ring / rings - .5)
            for i in range(segments):
                angle = math.tau * i / segments
                coords.append((math.cos(lat)*math.cos(angle), math.cos(lat)*math.sin(angle), math.sin(lat)))
        coords.append((0, 0, 1))
        matrix, origin = Euler(rotation).to_matrix(), Vector(center)
        vertices = [origin + matrix @ Vector(tuple(v * r for v, r in zip(coord, radii))) for coord in coords]
        faces = []
        for i in range(segments):
            nxt = (i + 1) % segments
            faces.append((0, 1+nxt, 1+i))
            for j in range(rings-2):
                a = 1 + j*segments
                faces.append((a+i, a+nxt, a+nxt+segments, a+i+segments))
            a = 1 + (rings-2)*segments
            faces.append((a+i, a+nxt, len(coords)-1))
        self.mesh(name, vertices, faces, color, part)

    def tube(self, name, points, radii, color, part='body', sides=7):
        path = list(map(Vector, points))
        if len(path) != len(radii) or len(path) < 2:
            raise ValueError(f'Invalid tube {name}')
        vertices, across = [], None
        for i, point in enumerate(path):
            tangent = (path[min(i+1,len(path)-1)] - path[max(0,i-1)]).normalized()
            if across is None or abs(tangent.dot(across)) > .98:
                across = tangent.orthogonal().normalized()
            across = (across - tangent * tangent.dot(across)).normalized()
            up = tangent.cross(across)
            for j in range(sides):
                angle = math.tau * j / sides
                vertices.append(point + radii[i] * (across * math.cos(angle) + up * math.sin(angle)))
        self.mesh(name, vertices, ring_faces(len(path), sides), color, part)

    def finish(self, collection, root):
        for part, shapes in self.shapes.items():
            coords, faces, colors, groups = [], [], [], []
            for label, vertices, polygons, color in shapes:
                index = len(coords)
                coords.extend(vertices)
                groups.append((label, list(range(index, len(coords)))))
                for poly in polygons:
                    faces.append(tuple(index + i for i in poly))
                    colors.append(color)
            if part == 'antlers':
                head = [v for _, vertices, _, _ in self.shapes['head'] for v in vertices]
                pivot = pivot_for('head', head)
            else:
                pivot = pivot_for(part, coords)
            data = bpy.data.meshes.new(f'{root.name} {part}')
            data.from_pydata([v-pivot for v in coords], [], faces)
            palette = list(dict.fromkeys(colors))
            for color in palette:
                data.materials.append(material(color))
            for face, color in zip(data.polygons, colors):
                face.material_index = palette.index(color)
            bm = bmesh.new()
            bm.from_mesh(data)
            bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
            bm.to_mesh(data)
            bm.free()
            data.update()
            obj = bpy.data.objects.new(data.name, data)
            collection.objects.link(obj)
            obj.parent = root
            obj.location = pivot
            obj['wildlife_part'] = part
            for label, indices in groups:
                obj.vertex_groups.new(name=label).add(indices, 1, 'REPLACE')


def roster():
    pattern = r"^wildlifeSpecies\('([^']+)', [^\n]*?, '[^']+', '[^']+', \d+, (\d+),"
    text = (ROOT / 'game.js').read_text()
    return {species: int(size) for species, size in re.findall(pattern, text, re.M)}


def build_collection(sizes):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    builders = {species: build for ids, build in BUILDERS for species in ids}
    if set(sizes) != set(builders):
        raise ValueError(f'Roster mismatch: {set(sizes) ^ set(builders)}')
    for i, species in enumerate(sorted(sizes, key=sizes.get, reverse=True)):
        coll = bpy.data.collections.new(species.replace('_', ' ').title())
        bpy.context.scene.collection.children.link(coll)
        root = bpy.data.objects.new(species, None)
        coll.objects.link(root)
        root['wildlife_species'] = species
        root.empty_display_size = .15
        root.location = ((i % 5)*4.6, -(i//5)*4.7, 0)
        model = Model()
        builders[species](model, species)
        model.finish(coll, root)
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == 'VIEW_3D':
                space = area.spaces.active
                space.shading.color_type = 'MATERIAL'
                space.overlay.show_overlays = False
                space.region_3d.view_location = (6,-1,.75)
                space.region_3d.view_distance = 15
                space.region_3d.view_rotation = Euler((math.radians(63),0,math.radians(12))).to_quaternion()
    bpy.context.view_layer.update()


def export_scene(sizes):
    header = {'parts':PARTS, 'models':{}}
    packed = bytearray()
    roots = sorted((ob for ob in bpy.context.scene.objects if 'wildlife_species' in ob),
                   key=lambda ob: ob['wildlife_species'])
    for root in roots:
        species = root['wildlife_species']
        first = len(packed)//VERTEX.size
        pivots = [[0.,0.,0.] for _ in PARTS]
        bounds = [math.inf]*3 + [-math.inf]*3
        for obj in sorted(root.children, key=lambda ob: ob.name):
            part = obj.get('wildlife_part')
            if part not in PARTS:
                continue
            group = PARTS.index(part)
            transform = root.matrix_world.inverted() @ obj.matrix_world
            pivots[group] = [round(v,5) for v in transform.translation]
            normal_matrix = transform.to_3x3().inverted().transposed()
            evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
            data = evaluated.to_mesh()
            data.calc_loop_triangles()
            coords = [transform @ v.co for v in data.vertices]
            colors = [tuple(round(255 * max(0.,min(1.,srgb(v)))) for v in mat.diffuse_color[:3])
                      for mat in data.materials]
            for tri in data.loop_triangles:
                if tri.area < 1.e-10:
                    continue
                normal = (normal_matrix @ tri.normal).normalized()
                n = [round(v*127) for v in normal]
                rgb = colors[tri.material_index]
                for index in tri.vertices:
                    pos = coords[index]
                    for axis, val in enumerate(pos):
                        bounds[axis] = min(bounds[axis],val)
                        bounds[axis+3] = max(bounds[axis+3],val)
                    packed.extend(VERTEX.pack(*[round(v*4096) for v in pos], *n, *rgb, group))
            evaluated.to_mesh_clear()
        count = len(packed)//VERTEX.size-first
        if not count:
            raise ValueError(f'Empty animal {species}')
        header['models'][species] = dict(first=first, count=count, pivots=pivots,
                                          bounds=[round(v,5) for v in bounds])
    if set(header['models']) != set(sizes):
        raise ValueError('The editable scene and the game roster differ')
    meta = json.dumps(header,separators=(',',':'),allow_nan=False).encode()
    (OUT/'forest-wildlife.bin').write_bytes(struct.pack('<I',len(meta))+meta+bytes(-len(meta)%4)+packed)
    print(f"Exported {len(roots)} species, {len(packed)//48:,} triangles")


if __name__ == '__main__':
    OUT.mkdir(parents=True,exist_ok=True)
    sizes = roster()
    if '--export-only' not in sys.argv:
        build_collection(sizes)
        bpy.context.preferences.filepaths.save_version = 0
        bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'forest-wildlife.blend'), compress=True)
    export_scene(sizes)
