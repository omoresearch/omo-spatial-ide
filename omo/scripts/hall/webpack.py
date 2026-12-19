# Web-size the baked office: EXR lightmaps -> scaled sRGB JPEGs, HDRI -> JPEG backdrop, GLB textures -> 512-1024 px JPEG.
# The browser decodes sRGB JPEG to linear, so storing (v / S) ** (1/2.2) and multiplying by S restores linear light
# up to S (S = 99.7th percentile per map; the few brighter texels are lamp faces and clip harmlessly).
# Run inside Blender (needs EXR/HDR reading): blender -b -P blender/webpack.py
import bpy, os, json, struct, io, hashlib, time
import numpy as np
ROOT = os.environ.get('OMO_OFFICE_ROOT') or os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', '..', 'omo-office'); SRC = os.environ.get('OMO_BAKE_OUT') or ROOT + '/out/web'; DST = os.environ.get('OMO_WEB_OUT') or ROOT + '/out/web2'; os.makedirs(DST, exist_ok=True)
T0 = time.time()
info = json.load(open(SRC + '/bake.json'))
scales = {}

def save_jpg(arr, path, q=86):
    # Blender rows are bottom-up; write top-down 8-bit RGB as .npy and let PIL encode (blender's JPEG path re-applies view transforms)
    np.save(path.replace('.jpg', '.npy'), (np.clip(arr[::-1], 0, 1) * 255 + 0.5).astype(np.uint8))

def encode(px, pct=99.95):
    S = float(np.percentile(px[px > 1e-5], pct)) if (px > 1e-5).any() else 1.0
    return np.clip(px / S, 0, 1) ** (1 / 2.2), S

for g in ['arch', 'own', 'floor', 'cc0']:
    im = bpy.data.images.load(f'{SRC}/lm_{g}.exr', check_existing=False)
    n = im.size[0]; px = np.empty(n * n * 4, np.float32); im.pixels.foreach_get(px); px = px.reshape(n, n, 4)[..., :3]
    bpy.data.images.remove(im)
    enc, S = encode(px)
    save_jpg(enc.astype(np.float32), f'{DST}/lm_{g}.jpg', 88)
    scales[g] = round(S, 4)
    print('lm', g, n, 'S', round(S, 3), flush=True)

LAY = json.load(open(os.environ.get('OMO_LAYOUT') or ROOT + '/out/office.json'))
HN = (LAY.get('mood') or {}).get('hdri', 'sunset_jhbcentral_4k')
hdri = os.environ.get('OMO_HDRI_FILE') or f'{ROOT}/assets/hdri/{HN}.hdr'  # style pass: the painted sky
SKYD = os.environ.get('OMO_SKY_DIR') or ROOT + '/worlds/_sky'; os.makedirs(SKYD, exist_ok=True)
if os.path.exists(f'{SKYD}/{HN}.json'):   # each sky is packed once and shared by every world that uses it
    scales['sky'] = json.load(open(f'{SKYD}/{HN}.json'))['S']; hdri = None
scales['sky_name'] = HN
if hdri:
    im = bpy.data.images.load(hdri, check_existing=False); w, h = im.size
    px = np.empty(w * h * 4, np.float32); im.pixels.foreach_get(px); px = px.reshape(h, w, 4)[..., :3]; bpy.data.images.remove(im)
    enc, S = encode(px, 99.5)
    save_jpg(enc.astype(np.float32), f'{SKYD}/{HN}.jpg', 84); scales['sky'] = round(S, 4); json.dump({'S': round(S, 4)}, open(f'{SKYD}/{HN}.json', 'w'))
    print('sky', w, h, 'S', round(S, 3), flush=True)
json.dump({'scales': scales, 'plants': info.get('plants', [])}, open(DST + '/web.json', 'w'), indent=1)
print('WEBPACK LM DONE', round(time.time() - T0, 1), 's')
