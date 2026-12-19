# Background Cycles bake of the office for the live viewer (the "slow, beautiful" half of the two-speed model).
#   CUDA_VISIBLE_DEVICES=1 blender -b out/office.blend -P blender/bake.py -- [samples=128] [lm=4096]
# Groups (object['grp'] from build.py):
#   FLOOR / ARCH / OWN : full-colour bake (diffuse colour x light, + emission)  -> viewer shows it unlit
#   CC0               : light-only bake (diffuse direct+indirect, no colour)    -> viewer multiplies the model's own textures
#   LIVE              : screens and the web wall, not baked (the viewer draws live terminals / pages there)
# Writes out/web/: office.glb, lm_<grp>.exr, bake.json
import bpy, bmesh, os, sys, math, time, json
import numpy as np
argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
SAMPLES = int(argv[0]) if argv else 128
LM = int(argv[1]) if len(argv) > 1 else 4096
ROOT = os.environ.get('OMO_OFFICE_ROOT') or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', '..', 'omo-office'); OUT = os.environ.get('OMO_BAKE_OUT') or ROOT + '/out/web'; os.makedirs(OUT, exist_ok=True)
LAYOUT_FILE = os.environ.get('OMO_LAYOUT') or ROOT + '/out/office.json'
T0 = time.time()
def log(*a): print(f'[bake {time.time() - T0:6.1f}s]', *a, flush=True)
sc = bpy.context.scene
p = bpy.context.preferences.addons['cycles'].preferences; p.compute_device_type = 'OPTIX'; p.get_devices()
for d in p.devices: d.use = d.type == 'OPTIX'
sc.render.engine = 'CYCLES'; sc.cycles.device = 'GPU'; sc.cycles.samples = SAMPLES
sc.cycles.max_bounces = 8; sc.cycles.diffuse_bounces = 5; sc.cycles.glossy_bounces = 2; sc.cycles.sample_clamp_indirect = 6.0
if os.environ.get('OMO_LOOK') == 'B': sc.cycles.max_bounces = 16; sc.cycles.diffuse_bounces = 10; sc.cycles.glossy_bounces = 4; sc.cycles.sample_clamp_indirect = 10.0  # style pass B: more GI bounces
sc.cycles.use_denoising = False

# ---------------------------------------------------------------- flatten every mesh into world space, one object per group
dg = bpy.context.evaluated_depsgraph_get()
groups = {}
for o in list(bpy.data.objects):
    if o.type != 'MESH' or o.hide_render: continue
    g = o.get('grp', 'OWN')
    groups.setdefault(g, []).append(o)
# heavy CC0 models: decimate in the joined copy (viewer + bake), never the shared source mesh
DECIM = 2500   # per part; a model is several parts and is instanced many times
log('groups', {k: len(v) for k, v in groups.items()})
JOINED = {}
for g, objs in groups.items():
    if g in ('LIVE', 'PLANT', 'INST'): continue
    bm = bmesh.new(); mats = []
    me_out = bpy.data.meshes.new('LM_' + g)
    for o in objs:
        if g == 'CC0' and len(o.data.polygons) > DECIM and not any(md.type == 'DECIMATE' for md in o.modifiers):
            md = o.modifiers.new('dec', 'DECIMATE'); md.ratio = DECIM / len(o.data.polygons)
            dg = bpy.context.evaluated_depsgraph_get()
        ev = o.evaluated_get(dg); m = ev.to_mesh()
        m.transform(o.matrix_world)
        if o.matrix_world.is_negative: m.flip_normals()
        # material remap into the joined mesh
        remap = []
        for slot in o.material_slots:
            mt = slot.material
            if mt not in mats: mats.append(mt)
            remap.append(mats.index(mt))
        tmp = bmesh.new(); tmp.from_mesh(m)
        for f in tmp.faces: f.material_index = remap[f.material_index] if remap else 0
        # bring UVMap along (CC0 textures); other groups have none
        tmp.to_mesh(m); tmp.free()
        bm.from_mesh(m)
        ev.to_mesh_clear()
    bm.to_mesh(me_out); bm.free()
    for mt in mats: me_out.materials.append(mt)
    ob = bpy.data.objects.new('LM_' + g, me_out); sc.collection.objects.link(ob)
    JOINED[g] = ob
    log('joined', g, len(me_out.polygons), 'faces', len(mats), 'materials')
# hide the originals from the bake (they now live in the joined objects); keep LIVE ones visible as emitters
for g, objs in groups.items():
    if g not in ('LIVE', 'PLANT', 'INST'):
        for o in objs: o.hide_render = True

def select_only(o):
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active = o

SIZES = {'FLOOR': LM, 'ARCH': LM, 'OWN': LM // 2, 'CC0': LM // 2}
for g, ob in JOINED.items():
    uv = ob.data.uv_layers.new(name='LM'); ob.data.uv_layers.active = uv
    select_only(ob)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.002, area_weight=0.0, correct_aspect=True, scale_to_bounds=False)
    bpy.ops.uv.pack_islands(rotate=True, margin=0.002)
    bpy.ops.object.mode_set(mode='OBJECT')
    if 'UVMap' in ob.data.uv_layers: ob.data.uv_layers['UVMap'].active_render = True
log('uv done')

# ---------------------------------------------------------------- bake
sc.render.bake.margin = 6; sc.render.bake.margin_type = 'EXTEND'
info = {}
for g, ob in JOINED.items():
    n = SIZES[g]
    im = bpy.data.images.new('lm_' + g, n, n, float_buffer=True, alpha=False)
    added = []
    for mt in ob.data.materials:
        nd = mt.node_tree.nodes.new('ShaderNodeTexImage'); nd.image = im; mt.node_tree.nodes.active = nd; added.append((mt, nd))
    select_only(ob)
    t = time.time()
    if g == 'CC0':
        bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT', 'INDIRECT'}, uv_layer='LM', margin=6)
    else:
        bpy.ops.object.bake(type='COMBINED', pass_filter={'DIRECT', 'INDIRECT', 'DIFFUSE', 'TRANSMISSION', 'EMIT'}, uv_layer='LM', margin=6)
    log('baked', g, n, 'px in', round(time.time() - t, 1), 's')
    # OIDN denoise through the compositor
    raw = f'{OUT}/lm_{g.lower()}_raw.exr'
    s = sc.render.image_settings; s.file_format = 'OPEN_EXR'; s.color_depth = '32'; s.exr_codec = 'ZIP'; s.color_mode = 'RGB'
    im.save_render(raw, scene=sc)
    sc.use_nodes = True; nt = sc.node_tree; nt.nodes.clear()
    ni = nt.nodes.new('CompositorNodeImage'); ni.image = bpy.data.images.load(raw, check_existing=False)
    dn = nt.nodes.new('CompositorNodeDenoise'); dn.use_hdr = True
    if hasattr(dn, 'prefilter'): dn.prefilter = 'NONE'
    co = nt.nodes.new('CompositorNodeComposite')
    nt.links.new(ni.outputs['Image'], dn.inputs['Image']); nt.links.new(dn.outputs['Image'], co.inputs['Image'])
    sc.render.resolution_x = sc.render.resolution_y = n; sc.render.resolution_percentage = 100
    cam = bpy.data.objects.get('bakecam') or bpy.data.objects.new('bakecam', bpy.data.cameras.new('bakecam'))
    if cam.name not in sc.collection.objects: sc.collection.objects.link(cam)
    sc.camera = cam
    s.color_depth = '16'; s.exr_codec = 'DWAA'
    sc.view_settings.view_transform = 'Standard'; sc.view_settings.look = 'None'; sc.view_settings.exposure = 0
    out = f'{OUT}/lm_{g.lower()}.exr'; sc.render.filepath = out
    # compositor-only render: hide every object so the render pass is trivial
    hidden = [o for o in sc.objects if not o.hide_render]
    for o in hidden: o.hide_render = True
    sc.cycles.samples = 1
    bpy.ops.render.render(write_still=True)
    sc.cycles.samples = SAMPLES
    for o in hidden: o.hide_render = False
    sc.use_nodes = False
    os.remove(raw)
    px = np.empty(n * n * 4, np.float32); im.pixels.foreach_get(px); px = px.reshape(n, n, 4)[..., :3]
    info[g] = {'mean': px.mean(axis=(0, 1)).round(3).tolist(), 'p99': float(np.percentile(px, 99))}
    log('saved', out, info[g])
    for mt, nd in added: mt.node_tree.nodes.remove(nd)

# ---------------------------------------------------------------- GLB: joined groups + live surfaces
bpy.ops.object.select_all(action='DESELECT')
for ob in JOINED.values(): ob.select_set(True)
for o in groups.get('LIVE', []): o.select_set(True); o.hide_render = False
bpy.context.view_layer.objects.active = list(JOINED.values())[0]
for im in bpy.data.images:   # 1k textures in the web GLB
    if im.size[0] > 1024 and im.source == 'FILE' and not im.filepath.endswith('.hdr'):
        im.scale(1024, max(1, int(im.size[1] * 1024 / im.size[0])))
bpy.ops.export_scene.gltf(filepath=f'{OUT}/office.glb', export_format='GLB', use_selection=True, export_extras=True,
                          export_texcoords=True, export_normals=True, export_materials='EXPORT', export_image_format='JPEG',
                          export_image_quality=88, export_yup=True, export_lights=False, export_cameras=False, export_apply=True)
# plants: one small GLB of placements; the viewer loads the CC0 plant models itself and lights them with the probe
lay = json.load(open(LAYOUT_FILE))
info['plants'] = [p for p in lay['props'] if p['id'].startswith(('potted_plant', 'pachira', 'calathea'))]
info['glb_mb'] = round(os.path.getsize(f'{OUT}/office.glb') / 1e6, 1); info['samples'] = SAMPLES; info['lm'] = LM
info['seconds'] = round(time.time() - T0, 1)
json.dump(info, open(f'{OUT}/bake.json', 'w'), indent=1)
log('BAKE DONE', info)
