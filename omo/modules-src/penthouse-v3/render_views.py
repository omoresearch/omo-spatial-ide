# arrange-kit-furniture: Cycles renders (offline, LABELLED AS RENDERS) of the penthouse from the same doorway cameras
# as scripts/kit-arrange-real.cjs, before and after the auto-arrange layout. Uses the v3 split scene (split.blend).
# Run: LAYOUT=<json of group -> {x,z,rotation} in IDE world metres> OUT=<dir> TAG=<name> blender -b baked/v3/split.blend -P blender/render_views.py -- [samples]
import bpy, os, sys, json, math
from mathutils import Vector, Euler
sys.path.insert(0, os.path.dirname(__file__))
from common import gpu_setup
argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
S = int(argv[0]) if argv else 96
OUT = os.environ['OUT']; TAG = os.environ.get('TAG', 'render'); os.makedirs(OUT, exist_ok=True)
sc = bpy.context.scene; gpu_setup(sc, S); sc.cycles.use_denoising = True
sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = 1440, 900, 100
sc.render.image_settings.file_format = 'PNG'; sc.render.image_settings.color_mode = 'RGB'; sc.render.image_settings.color_depth = '8'
sc.view_settings.view_transform = 'AgX' if 'AgX' in [v.identifier for v in sc.view_settings.bl_rna.properties['view_transform'].enum_items] else 'Filmic'
def to_blender(x, z): return (x + 9.0, 6.0 - z)
HOME = {'dining': (-4.5, -3.3), 'lounge': (6.075, -3.005)}
PLANTS = {1: (3.35, -4.95), 2: (-7.7, -5.35), 3: (8.3, -0.6), 4: (-6.8, 1.0), 5: (4.0, 1.0), 6: (-1.8, -4.95), 7: (4.95, 5.45), 8: (-8.0, 5.0)}
LIGHTS = {'dining': ['DinePendLight0', 'DinePendLight1'], 'lounge': ['FloorLamp1', 'TableLamp0', 'TableLamp1']}
layout = json.loads(os.environ.get('LAYOUT', '{}'))
# Group pivots: an empty at each home; parent the group's objects to it, then move the empty.
def pivot(name, home, objs):
    e = bpy.data.objects.new('pivot_' + name, None); sc.collection.objects.link(e)
    bx, by = to_blender(*home); e.location = (bx, by, 0)
    bpy.context.view_layer.update()
    for o in objs:
        mw = o.matrix_world.copy(); o.parent = e; o.matrix_parent_inverse = e.matrix_world.inverted(); o.matrix_world = mw
    return e
def place(e, t, home):
    bx, by = to_blender(t['x'], t['z']); e.location = (bx, by, 0)
    # IDE rotation (about +y, three.js) -> Blender rotation about +z: same sign (x right, IDE z = -blender y)
    e.rotation_euler = Euler((0, 0, t['rotation']))
for g, home in HOME.items():
    objs = [o for o in bpy.data.objects if o.name.endswith('__' + g)] + [bpy.data.objects[n] for n in LIGHTS[g] if n in bpy.data.objects]
    e = pivot(g, home, objs)
    if g in layout: place(e, layout[g], home)
for i, home in PLANTS.items():
    objs = []
    for o in bpy.data.collections['Props'].objects:
        if o.type != 'MESH': continue
        bb = [o.matrix_world @ Vector(c) for c in o.bound_box]
        cx, cz = sum(v.x for v in bb) / 8 - 9, 6 - sum(v.y for v in bb) / 8
        if abs(cx - home[0]) < 0.9 and abs(cz - home[1]) < 0.9: objs.append(o)
    e = pivot(f'plant{i}', home, objs)
    if f'plant-{i}' in layout: place(e, layout[f'plant-{i}'], home)
# The IDE's own floor lightmap is baked WITHOUT the groups; here Cycles path-traces everything live (the ceiling of the look).
VIEWS = {'spawn': (-1.4, 2.0, 0.0, -0.2), 'lounge': (-1.0, 4.3, -0.95, -0.12), 'dining': (2.5, 4.3, 0.75, -0.12)}
cam = bpy.data.cameras.new('cam'); cam.sensor_fit = 'VERTICAL'; cam.lens_unit = 'FOV'; cam.angle = math.radians(65)  # the IDE walking camera: three.js fov 65 deg VERTICAL (room-scene.ts setNavigation)
co = bpy.data.objects.new('cam', cam); sc.collection.objects.link(co); sc.camera = co
for name, (x, z, yaw, pitch) in VIEWS.items():
    bx, by = to_blender(x, z); co.location = (bx, by, 1.5)
    # three.js yaw 0 looks along -z (= blender +y); Blender camera looks down -Z local: rotate X 90deg to look at +y, then yaw about Z
    co.rotation_euler = Euler((math.pi / 2 + pitch, 0, yaw), 'XYZ')
    sc.render.filepath = os.path.join(OUT, f'{TAG}-{name}.png')
    bpy.ops.render.render(write_still=True)
    print('RENDERED', sc.render.filepath, flush=True)
