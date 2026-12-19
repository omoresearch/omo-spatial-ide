# style pass A — a hand-painted golden-hour sky (Kaviru's right image: teal zenith, apricot horizon, big coral-lit
# cumulus with lavender bellies, a soft cloud sea below), drawn from explicit cloud blobs (each a cluster of soft
# ellipses, shaded coral at the top to lavender at the base) over a gradient. No photo: photo skies brought dark
# ground silhouettes through the glass. Writes an equirect Radiance HDR via Blender.
#   blender -b --factory-startup -noaudio -P painted_sky.py -- <out.hdr> [sun_u=0.5] [seed=7] [preview.npy]
import bpy, sys, math
import numpy as np
argv = sys.argv[sys.argv.index('--') + 1:]
OUT = argv[0]; SUN_U = float(argv[1]) if len(argv) > 1 else 0.5; rng = np.random.default_rng(int(argv[2]) if len(argv) > 2 else 7)
PREV = argv[3] if len(argv) > 3 else None
W, H = 2048, 1024
def hexc(h): return np.array([int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)], np.float32) ** 2.2
u = (np.arange(W) + 0.5) / W; v = (np.arange(H) + 0.5) / H
U, V = np.meshgrid(u, v)
el = (0.5 - V) * 180.0                                   # elevation in degrees (+90 zenith)
du = (U - SUN_U + 0.5) % 1.0 - 0.5                       # signed azimuth from the sun, in turns
sun_d = np.sqrt((du * 360) ** 2 + (el - 6) ** 2)          # degrees from a sun 6 deg up
# --- gradient: teal zenith -> aqua -> cream -> apricot horizon, warmer toward the sun
t = np.clip(el / 90, 0, 1)[..., None]
zen, aqua, cream, apri = hexc('#2f7d9e'), hexc('#7fc0bd'), hexc('#f4e2b8'), hexc('#f7a865')
sky = np.where(t > 0.45, aqua + (zen - aqua) * ((t - 0.45) / 0.55) ** 0.8,
      np.where(t > 0.12, cream + (aqua - cream) * ((t - 0.12) / 0.33), apri + (cream - apri) * (t / 0.12)))
near = np.exp(-(sun_d / 40) ** 2)[..., None]
sky = sky * (1 - 0.5 * near) + hexc('#ffc884') * 0.5 * near
sky = sky + hexc('#fff0c8') * (np.exp(-(sun_d / 4) ** 2) * 6 + np.exp(-(sun_d / 12) ** 2) * 1.2)[..., None]   # the sun + halo
# --- cloud sea below the horizon: apricot-lit near the horizon, lavender deep down
below = np.clip(-el, 0, 90)[..., None]
sea = hexc('#f2b98f') * np.exp(-below / 10) + hexc('#a593c0') * (1 - np.exp(-below / 10))
img = np.where(el[..., None] < 0, sea, sky)
# --- cumulus: explicit blobs = clusters of soft ellipses; coverage + a vertical coordinate inside each cloud for shading
cov = np.zeros((H, W), np.float32); shade = np.zeros((H, W), np.float32)
def cloud(cu, ce, width, height, puffs):
    global cov, shade
    for _ in range(puffs):
        pu = cu + rng.normal(0, width * 0.32); pe = ce + abs(rng.normal(0, height * 0.35)); r = rng.uniform(0.35, 0.7) * height
        dx = ((U - pu + 0.5) % 1.0 - 0.5) * 360 * math.cos(math.radians(max(0, pe)))
        d = np.sqrt((dx / (r * 1.5)) ** 2 + ((el - pe) / r) ** 2)
        a = np.clip((1.0 - d) * 3.0, 0, 1)
        a = a * (el > ce - height * 0.15)                   # flat cumulus base
        top = np.clip((el - (ce - height * 0.15)) / (height * 1.2), 0, 1)
        shade = np.where(a > cov, top, shade); cov = np.maximum(cov, a)
for i in range(9):   # low bank around the horizon
    cloud(rng.uniform(0, 1), rng.uniform(2, 7), rng.uniform(10, 22) / 360, rng.uniform(4, 8), 14)
for i in range(5):   # a few towering ones higher up
    cloud(rng.uniform(0, 1), rng.uniform(12, 22), rng.uniform(8, 16) / 360, rng.uniform(5, 9), 12)
for i in range(16):  # cloud-sea tops just below the horizon
    cloud(rng.uniform(0, 1), rng.uniform(-6, -1), rng.uniform(14, 30) / 360, rng.uniform(2, 4), 10)
toward = np.exp(-(np.abs(du) * 360 / 70) ** 2)
lit = np.clip(shade * 0.9 + 0.25 * toward, 0, 1)[..., None]
ccol = hexc('#8a78a8') * (1 - lit) + hexc('#ff9c78') * lit
ccol = ccol + (hexc('#ffe2b8') - ccol) * (lit ** 2 * toward[..., None] * 0.7)
img = img * (1 - cov[..., None]) + ccol * 1.1 * cov[..., None]
# aerial haze at the horizon (pink-apricot), soft
hz = np.exp(-(np.abs(el) / 3.5) ** 2)[..., None] * 0.35; img = img * (1 - hz) + hexc('#f6c9a6') * hz
img = (img * 1.5).astype(np.float32)
rgba = np.concatenate([img[::-1], np.ones((H, W, 1), np.float32)], axis=2)
im = bpy.data.images.new('painted', W, H, float_buffer=True, alpha=False); im.pixels.foreach_set(rgba.ravel())
im.filepath_raw = OUT; im.file_format = 'HDR'; im.save()
if PREV:
    p = np.clip(img / 1.5, 0, 1) ** (1 / 2.2); np.save(PREV, (p[::2, ::2] * 255).astype(np.uint8))
print('PAINTED SKY', OUT, float(img.mean()))
