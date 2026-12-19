# look-dev (Kaviru, xQc reference): one bright open office floor for the Omo IDE, built + baked in Blender.
#   CUDA_VISIBLE_DEVICES=1 blender -b --factory-startup -noaudio -P build_hall.py -- <out dir> <samples> <lightmap px> [preview]
# Same pipeline as Harry's Omo Office (build -> Cycles lightmap bake -> web pack), with three changes for PBR:
#   - every group is baked LIGHT-ONLY (diffuse direct+indirect, no albedo), so the IDE draws real PBR materials
#     (albedo map, roughness, metalness, normal map) with the lightmap as irradiance and a baked probe for reflections;
#   - the desk field is INSTANCED: one desk prototype GLB + a transform list; the instances stay in the bake scene
#     (so the floor carries their contact shadows) but are not exported in the room GLB;
#   - a baked equirect reflection/irradiance probe (probe.exr) from the middle of the floor.
# Inputs: OMO_OFFICE_ROOT (omo-office checkout, for its CC0 Poly Haven textures/models/HDRIs) and the tinted textures
# from make_textures.py (OMO_HALL_TEX). The bake/pack scripts are omo-office's bake.py/webpack.py with every group baked
# light-only. After the run: python3 pack.py <out> (JPEG + GLB shrink), then node scripts/hall-kit-install.cjs --from <out>.
# Blender axes: x east 0..W, y north 0..D, z up; glass wall along the north side (y = D).
import bpy, bmesh, math, os, sys, json, time
from mathutils import Vector
argv = sys.argv[sys.argv.index('--') + 1:]
OUT, SAMPLES, LMPX = argv[0], int(argv[1]), int(argv[2])
PREVIEW = len(argv) > 3 and argv[3] == 'preview'
HERE = os.path.dirname(os.path.abspath(__file__))
OFFICE = os.environ.get('OMO_OFFICE_ROOT') or os.path.join(HERE, '..', '..', '..', '..', 'omo-office')  # a sibling omo-office checkout (its CC0 asset folder)
A = OFFICE + '/assets'
T0 = time.time()
def stage(n): print(f'@@STAGE {n} {time.time() - T0:.1f}', flush=True)
os.makedirs(OUT, exist_ok=True)

W, D, H = 36.0, 40.0, 4.2
AISLE = 18.0           # aisle centre x
AISLE_HALF = 1.4
ROWS = [6.5 + 4.4 * k for k in range(5)]   # desk-pair centre lines (y)
PER_SIDE = 7
PITCH = 1.8

for o in list(bpy.data.objects): bpy.data.objects.remove(o, do_unlink=True)
sc = bpy.context.scene
COL = bpy.data.collections.new('Hall'); sc.collection.children.link(COL)
LAYOUT = {'name': 'Bright hall', 'room': [W, D, H], 'desks': [], 'screens': [], 'instances': [], 'webwall': None, 'spawn': None,
          'props': [], 'columns': [], 'rows': ROWS, 'aisle': [AISLE, AISLE_HALF]}
def link(o): COL.objects.link(o); return o

# ------------------------------------------------------------------ materials (UV-mapped, glTF-exportable)
def img(path, non_color=False):
    im = bpy.data.images.load(path, check_existing=True)
    if non_color: im.colorspace_settings.name = 'Non-Color'
    return im

def mat(name, color=(0.8, 0.8, 0.8), rough=0.5, metal=0.0, tex=None, normal=None, nstrength=0.5, emit=None, emit_s=0.0, coat=0.0, uvscale=1.0):
    if name in bpy.data.materials: return bpy.data.materials[name]
    m = bpy.data.materials.new(name); m.use_nodes = True; m['uvscale'] = uvscale
    N = m.node_tree.nodes; L = m.node_tree.links; b = N['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1); b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal; b.inputs['Coat Weight'].default_value = coat
    if tex:
        t = N.new('ShaderNodeTexImage'); t.image = img(tex); L.new(t.outputs[0], b.inputs['Base Color'])
    if normal:
        n = N.new('ShaderNodeTexImage'); n.image = img(normal, True); nm = N.new('ShaderNodeNormalMap'); nm.inputs['Strength'].default_value = nstrength
        L.new(n.outputs[0], nm.inputs['Color']); L.new(nm.outputs[0], b.inputs['Normal'])
    if emit is not None:
        b.inputs['Emission Color'].default_value = (*emit, 1); b.inputs['Emission Strength'].default_value = emit_s
    return m

TX = os.environ.get('OMO_HALL_TEX') or (HERE + '/tex/')   # tinted CC0 textures from make_textures.py
M = {
    'carpet': mat('carpet_blue', tex=TX + 'carpet.jpg', normal=A + '/tex/wool_boucle/nor_gl.jpg', nstrength=0.2, rough=0.95, uvscale=0.5),
    'aisle': mat('aisle_terrazzo', tex=TX + 'concrete.jpg', normal=A + '/tex/concrete_floor_02/nor_gl.jpg', nstrength=0.15, rough=0.22, uvscale=6.0),
    'plaster': mat('plaster_white', tex=TX + 'plaster.jpg', normal=A + '/tex/white_plaster_02/nor_gl.jpg', nstrength=0.2, rough=0.85, uvscale=3.0),
    'ceiling': mat('ceiling_white', (0.86, 0.86, 0.85), 0.9),
    'oak': mat('oak', tex=TX + 'oak.jpg', normal=A + '/tex/oak_veneer_01/nor_gl.jpg', nstrength=0.3, rough=0.45, coat=0.15, uvscale=1.2),
    'desk_top': mat('desk_top_white', (0.80, 0.80, 0.78), 0.35, coat=0.2),
    'steel': mat('steel_graphite', (0.05, 0.05, 0.055), 0.4, metal=0.85),
    'bronze': mat('bronze', (0.55, 0.38, 0.22), 0.3, metal=1.0),
    'chrome': mat('chrome', (0.8, 0.8, 0.82), 0.15, metal=1.0),
    'bezel': mat('bezel', (0.02, 0.02, 0.022), 0.3, metal=0.2),
    'screen_off': mat('screen_off', (0.01, 0.012, 0.015), 0.08),
    'kb': mat('keyboard', (0.82, 0.82, 0.80), 0.45),
    'fabric': mat('fabric_chair', (0.12, 0.15, 0.22), 0.9),
    'mesh_back': mat('mesh_back', (0.06, 0.065, 0.07), 0.7),
    'felt': mat('felt_screen', (0.16, 0.24, 0.40), 0.95),
    'rug': mat('rug_sand', tex=TX + 'rug.jpg', normal=A + '/tex/wool_boucle/nor_gl.jpg', nstrength=0.9, rough=0.98, uvscale=0.6),
    'glass': mat('glass', (0.85, 0.9, 0.92), 0.0),
    'housing': mat('light_housing', (0.75, 0.75, 0.74), 0.5, metal=0.3),
    'led': mat('led_linear', (1.0, 1.0, 1.0), 0.5, emit=(1.0, 0.97, 0.92), emit_s=8.0),
    'stone': mat('stone_counter', (0.90, 0.89, 0.86), 0.18, coat=0.4),
    'concrete': mat('terrace', tex=TX + 'concrete.jpg', rough=0.8, uvscale=3.0),
}

# style pass (Kaviru, 19 Dec): OMO_LOOK = A (warm painterly) | B (realistic, Lumen-like) | unset (look2, unchanged).
# Each look overrides a few material values (Principled inputs) after the table; textures come from OMO_HALL_TEX.
LOOK = os.environ.get('OMO_LOOK', '')
LOOK_MATS = {
    'A': {'ceiling_white': dict(color=(0.86, 0.80, 0.70), rough=0.95), 'desk_top_white': dict(color=(0.80, 0.72, 0.60), rough=0.6, coat=0.0),
          'steel_graphite': dict(color=(0.22, 0.14, 0.09), rough=0.5, metal=0.3), 'fabric_chair': dict(color=(0.20, 0.30, 0.30), rough=0.95),
          'mesh_back': dict(color=(0.14, 0.20, 0.21), rough=0.9), 'felt_screen': dict(color=(0.62, 0.52, 0.40), rough=0.98),
          'light_housing': dict(color=(0.78, 0.70, 0.58), rough=0.7, metal=0.0), 'keyboard': dict(color=(0.84, 0.78, 0.68), rough=0.6),
          'led_linear': dict(emit=(1.0, 0.80, 0.58)), 'aisle_terrazzo': dict(rough=0.55), 'chrome': dict(color=(0.55, 0.40, 0.26), rough=0.4),
          'bronze': dict(rough=0.45), 'stone_counter': dict(color=(0.86, 0.80, 0.70), rough=0.5, coat=0.0)},
    'B': {'ceiling_white': dict(color=(0.84, 0.84, 0.83), rough=0.92), 'desk_top_white': dict(color=(0.78, 0.78, 0.76), rough=0.3, coat=0.35),
          'steel_graphite': dict(color=(0.04, 0.04, 0.045), rough=0.32, metal=0.9), 'fabric_chair': dict(color=(0.08, 0.13, 0.24), rough=0.9), 'mesh_back': dict(color=(0.05, 0.06, 0.08), rough=0.6),
          'felt_screen': dict(color=(0.40, 0.42, 0.40), rough=0.97), 'keyboard': dict(color=(0.80, 0.80, 0.79), rough=0.4), 'led_linear': dict(emit=(1.0, 0.98, 0.95)), 'aisle_terrazzo': dict(rough=0.14)},
}
def _set(m, color=None, rough=None, metal=None, coat=None, emit=None):
    b = m.node_tree.nodes['Principled BSDF']
    if color is not None: b.inputs['Base Color'].default_value = (*color, 1)
    if rough is not None: b.inputs['Roughness'].default_value = rough
    if metal is not None: b.inputs['Metallic'].default_value = metal
    if coat is not None: b.inputs['Coat Weight'].default_value = coat
    if emit is not None: b.inputs['Emission Color'].default_value = (*emit, 1)
for _n, _v in LOOK_MATS.get(LOOK, {}).items():
    if _n in bpy.data.materials: _set(bpy.data.materials[_n], **_v)

# ------------------------------------------------------------------ geometry helpers (boxes with metre-scaled cube UVs)
def box(name, x0, y0, z0, x1, y1, z1, m, bevel=0.0):
    me = bpy.data.meshes.new(name)
    v = [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0), (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
    f = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    me.from_pydata(v, [], f); me.update()
    s = float(m.get('uvscale', 1.0)); uv = me.uv_layers.new(name='UVMap')
    for poly in me.polygons:
        nx, ny, nz = (abs(c) for c in poly.normal)
        for li in poly.loop_indices:
            co = me.vertices[me.loops[li].vertex_index].co
            uv.data[li].uv = (co.x / s, co.y / s) if nz >= max(nx, ny) else (co.y / s, co.z / s) if nx >= ny else (co.x / s, co.z / s)
    o = link(bpy.data.objects.new(name, me)); o.data.materials.append(m)
    if bevel:
        bv = o.modifiers.new('bev', 'BEVEL'); bv.width = bevel; bv.segments = 2; bv.limit_method = 'ANGLE'
    return o

def plane_uv(name, w, h, m):
    me = bpy.data.meshes.new(name)
    me.from_pydata([(-w/2, 0, -h/2), (w/2, 0, -h/2), (w/2, 0, h/2), (-w/2, 0, h/2)], [], [(0, 1, 2, 3)])
    me.uv_layers.new(name='UVMap')
    for i, uv in enumerate([(0, 0), (1, 0), (1, 1), (0, 1)]): me.uv_layers[0].data[i].uv = uv
    me.update(); o = link(bpy.data.objects.new(name, me)); o.data.materials.append(m); return o

LIB = {}
def load_model(mid):
    if mid in LIB: return LIB[mid]
    import glob
    f = glob.glob(f'{A}/models/{mid}/*.gltf')[0]
    before = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=f)
    new = [o for o in bpy.data.objects if o not in before]; bpy.context.view_layer.update()
    parts = [(o.name, o.data, o.matrix_world.copy()) for o in new if o.type == 'MESH']
    for o in new: bpy.data.objects.remove(o, do_unlink=True)
    LIB[mid] = parts; return parts

def place(mid, x, y, rot=0.0, z=0.0, s=1.0):
    root = link(bpy.data.objects.new(mid, None)); root.location = (x, y, z); root.rotation_euler = (0, 0, math.radians(rot)); root.scale = (s, s, s)
    for pname, me, mw in load_model(mid):
        o = link(bpy.data.objects.new(pname, me)); o.parent = root; o.matrix_parent_inverse.identity(); o.matrix_basis = mw.copy()
        o['grp'] = 'PLANT' if mid.startswith(('potted_plant', 'pachira', 'calathea')) else 'CC0'
    LAYOUT['props'].append({'id': mid, 'pos': [x, y, z], 'rot': rot, 's': s})
    return root

def rotp(lx, ly, rot):
    r = math.radians(rot); return (lx * math.cos(r) - ly * math.sin(r), lx * math.sin(r) + ly * math.cos(r))

# ------------------------------------------------------------------ desk prototype (one mesh, materials per face; user looks +y)
def desk_parts(prefix, with_screen):
    """Boxes of one desk + task chair in desk-local space (desk centre at origin, user on the -y side looking +y)."""
    P = []
    P.append(box(f'{prefix}top', -0.80, -0.40, 0.715, 0.80, 0.40, 0.745, M['desk_top'], 0.006))
    for sx in (-1, 1): P.append(box(f'{prefix}leg{sx}', sx * 0.74 - 0.03, -0.36, 0.0, sx * 0.74 + 0.03, 0.36, 0.715, M['steel'], 0.004))
    P.append(box(f'{prefix}beam', -0.72, 0.28, 0.62, 0.72, 0.31, 0.70, M['steel']))
    P.append(box(f'{prefix}mbase', -0.13, 0.12, 0.745, 0.13, 0.30, 0.757, M['steel'], 0.004))
    P.append(box(f'{prefix}mneck', -0.03, 0.24, 0.745, 0.03, 0.27, 1.06, M['steel'], 0.004))
    P.append(box(f'{prefix}mbez', -0.315, 0.18, 0.86, 0.315, 0.205, 1.235, M['bezel'], 0.004))
    if with_screen: P.append(box(f'{prefix}scr', -0.30, 0.175, 0.879, 0.30, 0.1785, 1.216, M['screen_off']))
    P.append(box(f'{prefix}kb', -0.21, -0.16, 0.745, 0.21, -0.02, 0.765, M['kb'], 0.004))
    P.append(box(f'{prefix}mouse', 0.30, -0.10, 0.745, 0.36, -0.02, 0.775, M['kb'], 0.012))
    # task chair, pushed in a little, facing the desk (+y)
    cy = -0.62
    for k in range(5):
        a = math.radians(k * 72); arm = box(f'{prefix}cleg{k}', -0.025, 0, 0.06, 0.025, 0.32, 0.09, M['steel'], 0.008)
        arm.rotation_euler = (0, 0, a); arm.location = (0, cy, 0); P.append(arm)
    P.append(box(f'{prefix}ccol', -0.03, cy - 0.03, 0.09, 0.03, cy + 0.03, 0.42, M['chrome'], 0.005))
    P.append(box(f'{prefix}cseat', -0.25, cy - 0.24, 0.42, 0.25, cy + 0.24, 0.50, M['fabric'], 0.035))
    back = box(f'{prefix}cback', -0.23, -0.03, 0.60 - 0.02, 0.23, 0.03, 1.02, M['mesh_back'], 0.03)
    back.location = (0, cy - 0.25, 0); back.rotation_euler = (math.radians(8), 0, 0); P.append(back)
    P.append(box(f'{prefix}cspine', -0.03, cy - 0.25, 0.44, 0.03, cy - 0.20, 0.62, M['steel'], 0.008))
    return P

def join(objs, name):
    """Apply modifiers + transforms and join into one mesh object."""
    dg = bpy.context.evaluated_depsgraph_get(); bm = bmesh.new(); mats = []
    for o in objs:
        ev = o.evaluated_get(dg); m = ev.to_mesh(); m.transform(o.matrix_world)
        remap = []
        for slot in o.material_slots:
            if slot.material not in mats: mats.append(slot.material)
            remap.append(mats.index(slot.material))
        tmp = bmesh.new(); tmp.from_mesh(m)
        for f in tmp.faces: f.material_index = remap[f.material_index] if remap else 0
        tmp.to_mesh(m); tmp.free(); bm.from_mesh(m); ev.to_mesh_clear()
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    for mt in mats: me.materials.append(mt)
    for o in objs: bpy.data.objects.remove(o, do_unlink=True)
    return link(bpy.data.objects.new(name, me))

PROTO = join(desk_parts('proto_', True), 'DeskProto')
PROTO.hide_render = True; PROTO['grp'] = 'PROTO'

# ------------------------------------------------------------------ architecture
box('Floor', -0.5, -0.5, -0.3, W + 0.5, D + 0.2, 0.0, M['carpet'])
box('AisleFloor', AISLE - AISLE_HALF, 0.0, 0.0, AISLE + AISLE_HALF, D - 7.5, 0.004, M['aisle'])
box('CrossAisle', 0.0, D - 8.0, 0.0, W, D - 7.5, 0.004, M['aisle'])
box('Ceiling', -0.5, -0.5, H, W + 0.5, D + 0.5, H + 0.3, M['ceiling'])
T = 0.25
box('WallBack', -0.5, -T, 0, W + 0.5, 0, H, M['plaster'])
box('WallWest', -T, 0, 0, 0, D, H, M['plaster'])
box('WallEast', W, 0, 0, W + T, D, H, M['plaster'])
box('SkB', 0.0, 0.0, 0.0, W, 0.012, 0.08, M['steel']); box('SkW', 0.0, 0.0, 0.0, 0.012, D, 0.08, M['steel']); box('SkE', W - 0.012, 0, 0, W, D, 0.08, M['steel'])
# oak feature band on the east wall behind the lounge + bronze door portals on the back wall
box('SlatBack', W - 0.05, D - 12.0, 0.0, W, D - 0.3, H, M['oak'])
for i, px in enumerate((6.0, AISLE, W - 6.0)):
    box(f'Portal{i}L', px - 1.0, 0.0, 0.0, px - 0.9, 0.12, 2.6, M['bronze']); box(f'Portal{i}R', px + 0.9, 0.0, 0.0, px + 1.0, 0.12, 2.6, M['bronze'])
    box(f'Portal{i}T', px - 1.0, 0.0, 2.5, px + 1.0, 0.12, 2.6, M['bronze'])
    box(f'Door{i}', px - 0.9, 0.0, 0.0, px + 0.9, 0.04, 2.5, M['oak'])
# columns (signs go on their south faces in the IDE)
for cy in (ROWS[1] - 2.2, ROWS[3] - 2.2):
    for cx in (AISLE - AISLE_HALF - 0.35, AISLE + AISLE_HALF + 0.35):
        box(f'Col{cx:.1f}_{cy:.1f}', cx - 0.3, cy - 0.3, 0, cx + 0.3, cy + 0.3, H, M['plaster'], 0.01)
        LAYOUT['columns'].append([cx, cy])
# glass wall with slim mullions (north)
box('Sill', -0.5, D - 0.02, 0, W + 0.5, D + 0.25, 0.05, M['steel'])
box('Head', -0.5, D - 0.02, H - 0.15, W + 0.5, D + 0.25, H, M['steel'])
for i in range(13):
    x = i * W / 12; box(f'Mull{i}', x - 0.03, D, 0, x + 0.03, D + 0.12, H, M['steel'])
g = box('Glass', 0, D + 0.05, 0.05, W, D + 0.06, H - 0.15, M['glass']); g.hide_render = True
box('Terrace', -0.5, D + 0.25, -0.35, W + 0.5, D + 4.0, -0.05, M['concrete'])
box('Parapet', -0.5, D + 3.9, 0.95, W + 0.5, D + 4.0, 1.0, M['steel'])

# linear ceiling lights: recessed housings + emissive strips running north-south over every desk column and the aisle
LINES = [AISLE - AISLE_HALF - 0.9 - PITCH * k for k in range(0, PER_SIDE, 2)] + [AISLE + AISLE_HALF + 0.9 + PITCH * k for k in range(0, PER_SIDE, 2)] + [AISLE]
LAYOUT['lines'] = sorted(LINES)
for i, lx in enumerate(sorted(LINES)):
    y0, y1 = 1.0, D - 9.0
    box(f'SlotH{i}', lx - 0.09, y0, H - 0.06, lx + 0.09, y1, H - 0.001, M['housing'])
    box(f'Slot{i}', lx - 0.06, y0 + 0.03, H - 0.065, lx + 0.06, y1 - 0.03, H - 0.06, M['led'])
for j in range(int(D / 1.2)):
    box(f'TileY{j}', 0.0, j * 1.2, H - 0.02, W, j * 1.2 + 0.03, H - 0.001, M['steel'])
# lounge: a big square ring light
for i, (a, b, c, d) in enumerate([(AISLE - 4, D - 6.5, AISLE + 4, D - 6.4), (AISLE - 4, D - 1.6, AISLE + 4, D - 1.5), (AISLE - 4, D - 6.5, AISLE - 3.9, D - 1.5), (AISLE + 3.9, D - 6.5, AISLE + 4, D - 1.5)]):
    box(f'SlotR{i}', a, b, H - 0.065, c, d, H - 0.06, M['led'])

# ------------------------------------------------------------------ desk field
WORK = set()   # (row, side, k) of the six working desks: first row, west of the aisle, three nearest the aisle
for k in range(3): WORK.add((0, -1, k))
wi = 0
for r, ry in enumerate(ROWS):
    for side in (-1, 1):
        for k in range(PER_SIDE):
            x = AISLE + side * (AISLE_HALF + 0.9 + PITCH * k)
            for face in ('N', 'S'):
                y = ry - 0.4 if face == 'N' else ry + 0.4
                rot = 0 if face == 'N' else 180
                if (r, side, k) in WORK:
                    parts = desk_parts(f'w{wi}_', False)
                    grp = bpy.data.objects.new(f'Desk{wi}', None); link(grp); grp.location = (x, y, 0); grp.rotation_euler = (0, 0, math.radians(rot))
                    for p in parts: p.parent = grp
                    bpy.context.view_layer.update()
                    for p in parts: p['grp'] = 'OWN'
                    sm = M['screen_off']
                    s = plane_uv(f'Screen{wi}', 0.60, 0.3375, sm); s.parent = grp; s.location = (0, 0.1785, 1.0475); s['grp'] = 'LIVE'
                    sx, sy = rotp(0, 0.1785, rot); fx, fy = rotp(0, -1, rot); ex, ey = rotp(0, -0.62, rot)
                    LAYOUT['screens'].append({'id': f'desk{wi}', 'kind': 'terminal', 'pos': [round(x + sx, 3), round(y + sy, 3), 1.048], 'rotY': rot, 'size': [0.6, 0.3375], 'facing': [round(fx, 3), round(fy, 3)]})
                    LAYOUT['desks'].append({'id': f'desk{wi}', 'pos': [round(x, 3), round(y, 3)], 'rot': rot, 'seat_eye': [round(x + ex, 3), round(y + ey, 3), 1.2]})
                    wi += 1
                else:
                    o = link(bpy.data.objects.new(f'Inst{len(LAYOUT["instances"])}', PROTO.data)); o.location = (x, y, 0); o.rotation_euler = (0, 0, math.radians(rot)); o['grp'] = 'INST'
                    LAYOUT['instances'].append([round(x, 3), round(y, 3), rot])
        # felt divider along the back-to-back line of every cluster
        x0 = AISLE + side * (AISLE_HALF + 0.9); x1 = AISLE + side * (AISLE_HALF + 0.9 + PITCH * (PER_SIDE - 1))
        lo, hi = min(x0, x1) - 0.82, max(x0, x1) + 0.82
        box(f'Divider{r}{side}', lo, ry - 0.015, 0.745, hi, ry + 0.015, 1.12, M['felt'], 0.005)
        LAYOUT.setdefault('clusters', []).append([round(lo, 3), round(ry - 1.45, 3), round(hi, 3), round(ry + 1.45, 3)])

# ------------------------------------------------------------------ lounge + kitchenette (north, by the glass)
LY = D - 4.0
box('Rug', AISLE - 3.6, LY - 2.3, 0.0, AISLE + 3.6, LY + 2.3, 0.012, M['rug'], 0.004)
place('sofa_02', AISLE, LY + 1.6, 180)
place('sofa_02', AISLE, LY - 1.6, 0)
place('modern_arm_chair_01', AISLE - 2.5, LY, 90 + 10); place('modern_arm_chair_01', AISLE + 2.5, LY, -90 - 10)
place('coffee_table_round_01', AISLE, LY, 0, s=0.9)
place('ceramic_vase_02', AISLE, LY, 0, z=0.45, s=0.9)
for (px, py, s_, mid) in [(0.8, D - 0.8, 1.6, 'potted_plant_01'), (W - 0.8, D - 0.8, 1.6, 'potted_plant_01'), (AISLE - 4.6, D - 0.7, 1.4, 'potted_plant_02'),
                          (AISLE + 4.6, D - 0.7, 1.4, 'potted_plant_02'), (0.8, 1.0, 1.4, 'potted_plant_02'), (W - 0.8, 1.0, 1.4, 'potted_plant_02'),
                          (AISLE - 2.6, 0.7, 1.3, 'potted_plant_01'), (AISLE + 2.6, 0.7, 1.3, 'potted_plant_01')]:
    place(mid, px, py, (px * 37) % 360, s=s_)
# kitchenette: stone counter along the west wall at the north end
KX0, KY0 = 0.0, D - 10.0
box('Counter', KX0, KY0, 0.0, KX0 + 0.7, KY0 + 5.0, 0.9, M['oak'])
box('CounterTop', KX0, KY0 - 0.02, 0.9, KX0 + 0.72, KY0 + 5.02, 0.94, M['stone'])
for i in range(4): place('bar_chair_round_01', KX0 + 1.25, KY0 + 0.8 + i * 1.15, 90)

# ------------------------------------------------------------------ web wall on the west wall beside the working desks
at = ROWS[0]
wpos, wrot = (0.135, at, 1.55), 90
box('WebFrame', 0.08, at - 1.64, 0.61, 0.13, at + 1.64, 2.49, M['bezel'], 0.01)
LAYOUT['webwall'] = {'pos': list(wpos), 'rotY': wrot, 'size': [3.2, 1.8], 'facing': [1, 0]}
ww = plane_uv('WebWall', 3.2, 1.8, M['screen_off']); ww.location = wpos; ww.rotation_euler = (0, 0, math.radians(wrot)); ww['grp'] = 'LIVE'

# ------------------------------------------------------------------ lighting (bright day + linear lights)
SKY = os.environ.get('OMO_HDRI', 'hotel_rooftop_balcony_4k')
world = sc.world or bpy.data.worlds.new('World'); sc.world = world; world.use_nodes = True
wn = world.node_tree.nodes; wl = world.node_tree.links; wn.clear()
tc = wn.new('ShaderNodeTexCoord'); mp = wn.new('ShaderNodeMapping'); env = wn.new('ShaderNodeTexEnvironment')
bg = wn.new('ShaderNodeBackground'); out = wn.new('ShaderNodeOutputWorld')
env.image = img(os.environ.get('OMO_HDRI_FILE') or f'{A}/hdri/{SKY}.hdr'); mp.inputs['Rotation'].default_value = (0, 0, math.radians(float(os.environ.get('OMO_SKY_ROT', '200'))))
wl.new(tc.outputs['Generated'], mp.inputs[0]); wl.new(mp.outputs[0], env.inputs[0]); wl.new(env.outputs[0], bg.inputs[0]); wl.new(bg.outputs[0], out.inputs[0])
bg.inputs[1].default_value = float(os.environ.get('OMO_SKY_GAIN', '3.5'))
def area(name, loc, size, w, col, rot=(0, 0, 0), sy=None):
    l = bpy.data.lights.new(name, 'AREA'); l.energy = w; l.color = col; l.shape = 'RECTANGLE'; l.size = size
    if sy: l.size_y = sy
    o = link(bpy.data.objects.new(name, l)); o.location = loc; o.rotation_euler = rot; return o
neutral = {'A': (0.92, 0.93, 1.0), 'B': (1.0, 0.95, 0.88)}.get(LOOK, (1.0, 0.96, 0.90))  # A: cool ceiling light, warm sun = the warm/cool split
LINE_W = {'A': 240.0, 'B': 520.0}.get(LOOK, 1700.0)
for i, lx in enumerate(sorted(LINES)):   # each linear fixture: a long thin area light just under the strip
    area(f'Line{i}', (lx, (1.0 + D - 9.0) / 2, H - 0.08), 0.12, LINE_W, neutral, sy=D - 10.0)
area('LoungeRing', (AISLE, D - 4.0, H - 0.08), 8.0, 900.0, (1.0, 0.92, 0.82), sy=5.0)
area('SkyFill', (W / 2, D - 0.15, H / 2), W - 0.5, {'A': 700.0, 'B': 1200.0}.get(LOOK, 2500.0), {'A': (0.62, 0.72, 1.0), 'B': (0.82, 0.88, 1.0)}.get(LOOK, (0.80, 0.86, 1.0)), rot=(math.radians(90), 0, 0), sy=H - 0.3)
# style pass: a real sun through the north glass (A: low warm golden-hour key; B: higher neutral daylight), baked into the light-only maps
if LOOK in ('A', 'B'):
    sd = bpy.data.lights.new('Sun', 'SUN'); sd.energy = float(os.environ.get('OMO_SUN', {'A': '120', 'B': '75'}[LOOK])); sd.color = {'A': (1.0, 0.70, 0.45), 'B': (1.0, 0.96, 0.90)}[LOOK]; sd.angle = math.radians({'A': 2.5, 'B': 0.8}[LOOK])
    so = link(bpy.data.objects.new('Sun', sd)); el = math.radians({'A': 9, 'B': 19}[LOOK]); az = math.radians({'A': 38, 'B': -38}[LOOK])  # A: low sun straight down the aisle (long column shadows toward the arrival view)
    # light travels from the north (+y) sky into the room: direction = -(cos el sin az, cos el cos az, sin el)
    from mathutils import Vector as _V
    d = -_V((math.cos(el) * math.sin(az), math.cos(el) * math.cos(az), math.sin(el))); so.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()

area('BackWash', (W / 2, 0.4, H - 0.05), W - 2.0, 700.0, neutral, sy=0.15)

LAYOUT['spawn'] = {'pos': [AISLE, 1.6, 1.6], 'yaw': 0.0}
LAYOUT['hdri'] = SKY; LAYOUT['mood'] = {'hdri': SKY}
for o in COL.objects:
    if o.type != 'MESH' or 'grp' in o: continue
    n = o.name
    if n.startswith(('Screen', 'WebWall')): o['grp'] = 'LIVE'
    elif n in ('Floor', 'AisleFloor', 'CrossAisle', 'Terrace') or n.startswith('Rug'): o['grp'] = 'FLOOR'
    elif n.startswith(('Wall', 'Ceiling', 'Col', 'Mull', 'Sill', 'Head', 'Sk', 'Parapet', 'Slot', 'Glass', 'Portal', 'Door', 'WebFrame')): o['grp'] = 'ARCH'
    else: o['grp'] = 'OWN'
json.dump(LAYOUT, open(OUT + '/hall.json', 'w'), indent=1)
stage('built')
print('BUILD OK objects', len(bpy.data.objects), 'instances', len(LAYOUT['instances']), 'working', len(LAYOUT['desks']), flush=True)

# ------------------------------------------------------------------ desk prototype GLB (instanced in the IDE, real PBR, no lightmap)
bpy.ops.object.select_all(action='DESELECT')
proto_copy = link(bpy.data.objects.new('DeskProtoExport', PROTO.data.copy()))
proto_copy.select_set(True); bpy.context.view_layer.objects.active = proto_copy
bpy.ops.export_scene.gltf(filepath=OUT + '/desk_proto.glb', export_format='GLB', use_selection=True, export_texcoords=True, export_normals=True,
                          export_materials='EXPORT', export_image_format='JPEG', export_yup=True, export_apply=True)
bpy.data.objects.remove(proto_copy, do_unlink=True)

if PREVIEW:   # quick Cycles still from the spawn (a RENDER, for look iteration only; never shown as the app)
    sc.render.engine = 'CYCLES'
    p = bpy.context.preferences.addons['cycles'].preferences; p.compute_device_type = 'OPTIX'; p.get_devices()
    for d in p.devices: d.use = d.type == 'OPTIX'
    sc.cycles.device = 'GPU'; sc.cycles.samples = SAMPLES; sc.cycles.use_denoising = True
    cam = link(bpy.data.objects.new('Cam', bpy.data.cameras.new('Cam'))); cam.data.lens = 21
    cam.location = tuple(float(x) for x in (os.environ.get('OMO_PREV_CAM') or f'{AISLE},1.6,1.6').split(',')); cam.rotation_euler = (math.radians(float((os.environ.get('OMO_PREV_PITCH') or '88'))), 0, math.radians(float((os.environ.get('OMO_PREV_YAW') or '0')))); sc.camera = cam
    sc.view_settings.view_transform = 'AgX'; sc.view_settings.exposure = float(os.environ.get('OMO_EXPO', '0'))
    sc.render.resolution_x, sc.render.resolution_y = 1280, 720
    sc.render.filepath = OUT + '/preview_render.png'; bpy.ops.render.render(write_still=True)
    print('PREVIEW', OUT + '/preview_render.png', flush=True)
    sys.exit(0)

# ------------------------------------------------------------------ bake (Office's bake.py, every group light-only) + probe
stage('bake')
os.environ['OMO_BAKE_OUT'] = OUT + '/bake'; os.environ['OMO_LAYOUT'] = OUT + '/hall.json'
src = open(HERE + '/bake.py').read()
src = src.replace("    if g == 'CC0':\n        bpy.ops.object.bake(type='DIFFUSE'", "    if True:\n        bpy.ops.object.bake(type='DIFFUSE'")
src = src.replace("info['plants'] = [p for p in lay['props'] if p['id'].startswith(('potted_plant', 'pachira', 'calathea'))]",
                  "info['plants'] = [{**p, 'part': None} for p in lay['props'] if p['id'].startswith(('potted_plant', 'pachira', 'calathea'))]")
sys.argv = ['blender', '--', str(SAMPLES), str(LMPX)]
exec(compile(src, 'bake.py', 'exec'), {'__name__': '__omo__'})
stage('probe')
sc.render.engine = 'CYCLES'; sc.cycles.samples = max(64, SAMPLES // 2); sc.cycles.use_denoising = True
for o in sc.objects:
    if o.get('grp') in ('INST',): o.hide_render = False
cam = link(bpy.data.objects.new('ProbeCam', bpy.data.cameras.new('ProbeCam')))
cam.data.type = 'PANO'
try: cam.data.panorama_type = 'EQUIRECTANGULAR'
except Exception: cam.data.cycles.panorama_type = 'EQUIRECTANGULAR'
cam.location = (AISLE, D / 2, 1.6); cam.rotation_euler = (math.pi / 2, 0, 0); cam.data.clip_start = 0.05; cam.data.clip_end = 5000; sc.camera = cam
sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = 1024, 512, 100
s = sc.render.image_settings; s.file_format = 'OPEN_EXR'; s.color_depth = '16'; s.exr_codec = 'DWAA'; s.color_mode = 'RGB'
sc.view_settings.view_transform = 'Standard'; sc.view_settings.look = 'None'; sc.view_settings.exposure = 0
sc.use_nodes = False
sc.render.filepath = OUT + '/bake/probe.exr'; bpy.ops.render.render(write_still=True)
stage('pack')
os.environ['OMO_WEB_OUT'] = OUT + '/web'; os.environ['OMO_SKY_DIR'] = OUT + '/sky'
exec(compile(open(HERE + '/webpack.py').read(), 'webpack.py', 'exec'), {'__name__': '__omo__'})
stage('done')
