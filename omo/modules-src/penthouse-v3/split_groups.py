# Split the penthouse's merged baked furniture into movable groups (Omo IDE "arrange kit furniture", kits v3).
# Run on the r1 bake (the file the live kit was exported from):
#   OUT=<dir> blender -b blender/baked_r1_src.blend -P blender/split_groups.py -- [samples=128] [steps=split,floor,decals,glb]
# - LM_FURN / LM_EMIT faces of each movable group (dining set, lounge set) become their own object
#   `LM_FURN__<group>` / `LM_EMIT__<group>`, origin at the group's home centre. Their lightmap UVs are kept, so the
#   in-place furniture bake (lm_furn.exr / ao_furn.png) still lights them exactly as before.
# - The floor is re-baked (lightmap + AO) WITHOUT the movable groups, their lamps and the 8 movable live plants, so a
#   moved group leaves no ghost shadow; each group instead carries its own baked contact-shadow decal (decal_<group>.png).
# - room.glb is exported with the split nodes; groups.json records each group's home (IDE world metres) and decal size.
import bpy, bmesh, os, sys, json, math, time
import numpy as np
sys.path.insert(0, os.path.dirname(__file__))
from common import gpu_setup

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
SAMPLES = int(argv[0]) if argv else 128
STEPS = argv[1].split(',') if len(argv) > 1 else ['split', 'floor', 'decals', 'glb']
OUT = os.environ['OUT']; os.makedirs(OUT, exist_ok=True)
t0 = time.time()
def log(*a): print(f'[{time.time() - t0:7.1f}s]', *a, flush=True)
sc = bpy.context.scene
gpu_setup(sc, SAMPLES)
sc.cycles.max_bounces = 8; sc.cycles.diffuse_bounces = 5; sc.cycles.glossy_bounces = 3; sc.cycles.sample_clamp_indirect = 8.0

# IDE world (x, z) = (blender x - 9, 6 - blender y).
def to_world(x, y): return (x - 9.0, 6.0 - y)
def to_blender(x, z): return (x + 9.0, 6.0 - z)
# Movable groups: home centre + half size (world metres) = the union of the old StyleKit.blocks of the group; `pick`
# is the box (world) that claims a face island by its bounding-box centre (pendants and lamps included).
GROUPS = {
    'dining': dict(home=(-4.5, -3.3), half=(1.1, 1.1), pick=(-5.9, -3.1, -4.7, -1.9)),
    'lounge': dict(home=(6.075, -3.005), half=(2.395, 2.055), pick=(3.38, 8.78, -5.36, -0.65)),
}
LIGHTS = {'dining': ['DinePendLight0', 'DinePendLight1'], 'lounge': ['FloorLamp1', 'TableLamp0', 'TableLamp1']}
# The 8 movable live CC0 plants (props.json index -> home, world metres); 0.35 m half size.
PLANTS = {1: (3.35, -4.95), 2: (-7.7, -5.35), 3: (8.3, -0.6), 4: (-6.8, 1.0), 5: (4.0, 1.0), 6: (-1.8, -4.95), 7: (4.95, 5.45), 8: (-8.0, 5.0)}

def group_of(cx, cz):
    for g, d in GROUPS.items():
        x0, x1, z0, z1 = d['pick']
        if x0 <= cx <= x1 and z0 <= cz <= z1: return g
    return None

def select_only(objs, active):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = active

def split(obname):
    for g in GROUPS:
        ob = bpy.data.objects[obname]; me = ob.data; mw = ob.matrix_world
        bm = bmesh.new(); bm.from_mesh(me); bm.faces.ensure_lookup_table()
        seen = bytearray(len(bm.faces)); mask = [False] * len(bm.faces)
        for f in bm.faces:
            if seen[f.index]: continue
            stack = [f]; seen[f.index] = 1; isl = []
            while stack:
                h = stack.pop(); isl.append(h.index)
                for e in h.edges:
                    for k in e.link_faces:
                        if not seen[k.index]: seen[k.index] = 1; stack.append(k)
            xs = []; ys = []; hs = []
            for i in isl:
                for v in bm.faces[i].verts: p = mw @ v.co; xs.append(p.x); ys.append(p.y); hs.append(p.z)
            cx, cz = to_world((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2)
            # ceiling downlight discs (LM_EMIT, all above 3 m) belong to the ceiling, not to the furniture below them
            if obname == 'LM_EMIT' and min(hs) > 3.0: continue
            if group_of(cx, cz) == g:
                for i in isl: mask[i] = True
        bm.free()
        n = sum(mask)
        if not n: log('split', obname, g, 'no faces'); continue
        select_only([ob], ob)
        before = set(bpy.data.objects)
        bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_mode(type='FACE'); bpy.ops.mesh.select_all(action='DESELECT')
        ebm = bmesh.from_edit_mesh(me); ebm.faces.ensure_lookup_table()
        for i, on in enumerate(mask):
            if on: ebm.faces[i].select_set(True)
        ebm.select_flush_mode(); bmesh.update_edit_mesh(me)
        bpy.ops.mesh.separate(type='SELECTED'); bpy.ops.object.mode_set(mode='OBJECT')
        new = [o for o in bpy.data.objects if o not in before][0]
        new.name = f'{obname}__{g}'; new.data.name = f'{obname}__{g}'
        bx, by = to_blender(*GROUPS[g]['home'])
        sc.cursor.location = (bx, by, 0.0)
        select_only([new], new); bpy.ops.object.origin_set(type='ORIGIN_CURSOR')
        log('split', obname, '->', new.name, n, 'faces', 'origin', tuple(round(c, 3) for c in new.location))

def movable_objects():
    objs = [o for o in bpy.data.objects if '__' in o.name and o.name.split('__')[0] in ('LM_FURN', 'LM_EMIT')]
    lights = [bpy.data.objects[n] for g in LIGHTS.values() for n in g if n in bpy.data.objects]
    return objs, lights

def plant_objects():
    out = {i: [] for i in PLANTS}
    for o in bpy.data.collections['Props'].objects:
        if o.type != 'MESH': continue
        bb = [o.matrix_world @ __import__('mathutils').Vector(c) for c in o.bound_box]
        cx, cz = to_world(sum(v.x for v in bb) / 8, sum(v.y for v in bb) / 8)
        for i, (hx, hz) in PLANTS.items():
            if abs(cx - hx) < 0.9 and abs(cz - hz) < 0.9: out[i].append(o); break
    return out

def bake_image(ob, name, n, kind, float_buffer):
    im = bpy.data.images.new(name, n, n, float_buffer=float_buffer, alpha=False)
    nodes = []
    for slot in ob.material_slots:
        m = slot.material; nd = m.node_tree.nodes.new('ShaderNodeTexImage'); nd.image = im
        m.node_tree.nodes.active = nd; nodes.append((m, nd))
    select_only([ob], ob)
    if kind == 'DIFFUSE': bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT', 'INDIRECT'}, uv_layer='LM', margin=8)
    else: bpy.ops.object.bake(type='AO', uv_layer='LM', margin=8)
    for m, nd in nodes: m.node_tree.nodes.remove(nd)
    return im

def save_exr(im, path):
    s = sc.render.image_settings; s.file_format = 'OPEN_EXR'; s.color_depth = '16'; s.exr_codec = 'DWAA'; s.color_mode = 'RGB'
    im.save_render(path, scene=sc)

if 'split' in STEPS:
    split('LM_FURN'); split('LM_EMIT')

sc.render.bake.margin = 8; sc.render.bake.margin_type = 'EXTEND'
sc.render.bake.use_pass_direct = True; sc.render.bake.use_pass_indirect = True; sc.render.bake.use_pass_color = False

if 'floor' in STEPS:
    objs, lights = movable_objects(); plants = [o for l in plant_objects().values() for o in l]
    hidden = objs + lights + plants
    for o in hidden: o.hide_render = True
    log('floor bake: hiding', len(objs), 'group objects,', len(lights), 'lamps,', len(plants), 'plant meshes')
    fl = bpy.data.objects['LM_FLOOR']
    im = bake_image(fl, 'lm_floor_v3', 2048, 'DIFFUSE', True)
    os.makedirs(os.path.join(OUT, 'raw'), exist_ok=True)
    save_exr(im, os.path.join(OUT, 'raw', 'lm_floor.exr'))
    px = np.array(im.pixels[:]).reshape(2048, 2048, 4)[..., :3]
    log('floor lightmap', 'mean', px.mean(axis=(0, 1)).round(3))
    gpu_setup(sc, 64); sc.world.light_settings.distance = 0.6
    ao = bake_image(fl, 'ao_floor_v3', 1024, 'AO', False)
    ao.filepath_raw = os.path.join(OUT, 'ao_floor.png'); ao.file_format = 'PNG'; ao.save()
    log('floor AO', np.array(ao.pixels[:]).reshape(1024, 1024, 4)[..., 0].mean().round(3))
    for o in hidden: o.hide_render = False
    gpu_setup(sc, SAMPLES)

def decal(name, home, half, casters, px):
    """Contact shadow of `casters` on a floor quad round `home` (world metres): AO baked with only the casters visible."""
    mx, mz = half[0] + 0.45, half[1] + 0.45
    bx, by = to_blender(*home)
    me = bpy.data.meshes.new('decal_' + name)
    me.from_pydata([(bx - mx, by - mz, 0.016), (bx + mx, by - mz, 0.016), (bx + mx, by + mz, 0.016), (bx - mx, by + mz, 0.016)], [], [(0, 1, 2, 3)])
    uv = me.uv_layers.new(name='LM')
    # u along world +x, v along world -z (blender +y): image row 0 (top, after flip) = world -z side
    for li, (u, v) in enumerate([(0, 0), (1, 0), (1, 1), (0, 1)]): uv.data[li].uv = (u, v)
    mat = bpy.data.materials.new('decal_' + name); mat.use_nodes = True; me.materials.append(mat)
    q = bpy.data.objects.new('decal_' + name, me); sc.collection.objects.link(q)
    keep = set(casters) | {q}
    hidden = [o for o in bpy.data.objects if o.type == 'MESH' and o not in keep and not o.hide_render]
    for o in hidden: o.hide_render = True
    im = bake_image(q, 'decal_' + name, px, 'AO', False)
    for o in hidden: o.hide_render = False
    a = np.array(im.pixels[:]).reshape(px, px, 4)[..., 0]
    # Keep only the contact darkening: 1 = no shadow. Fade to 1 at the quad's edge so it never shows a seam.
    yy, xx = np.mgrid[0:px, 0:px] / (px - 1)
    edge = np.clip(np.minimum.reduce([xx, 1 - xx, yy, 1 - yy]) / 0.08, 0, 1)
    a = 1 - (1 - np.clip(a, 0, 1)) * edge
    out = np.ones((px, px, 4), np.float32); out[..., 0] = out[..., 1] = out[..., 2] = a
    im.pixels[:] = out.ravel()
    im.filepath_raw = os.path.join(OUT, f'decal_{name}.png'); im.file_format = 'PNG'; im.save()
    bpy.data.objects.remove(q)
    log('decal', name, px, 'px', 'min', round(float(a.min()), 3), 'mean', round(float(a.mean()), 3))
    return {'size': [round(2 * mx, 3), round(2 * mz, 3)]}

meta = {'groups': {}, 'plants': {}}
if 'decals' in STEPS:
    gpu_setup(sc, 64); sc.world.light_settings.distance = 0.6
    objs, _ = movable_objects()
    for g, d in GROUPS.items():
        casters = [o for o in objs if o.name.endswith('__' + g)]
        meta['groups'][g] = {'home': list(d['home']), 'half': list(d['half']), **decal(g, d['home'], d['half'], casters, 512)}
    for i, objs_i in plant_objects().items():
        meta['plants'][str(i)] = {'home': list(PLANTS[i]), **decal(f'plant{i}', PLANTS[i], (0.35, 0.35), objs_i, 128)}
    json.dump(meta, open(os.path.join(OUT, 'groups.json'), 'w'), indent=1)
    gpu_setup(sc, SAMPLES)

if 'glb' in STEPS:
    sel = [o for o in bpy.data.objects if o.type == 'MESH' and o.name.startswith('LM_')]
    select_only(sel, sel[0])
    for o in bpy.data.objects:
        if o.type == 'EMPTY' and (o.name.endswith('_anchor') or o.name.startswith('seat_')): o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, 'room.glb'), export_format='GLB', use_selection=True, export_extras=True,
                              export_texcoords=True, export_normals=True, export_materials='EXPORT',
                              export_image_format='JPEG', export_image_quality=88, export_yup=True,
                              export_lights=False, export_cameras=False, export_apply=True)
    log('glb done', [o.name for o in sel])
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, 'split.blend'))
log('ALL DONE')
