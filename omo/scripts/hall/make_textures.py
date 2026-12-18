#!/usr/bin/env python3
"""look-dev: tinted 1k CC0 textures for the bright hall (blue low-pile carpet, sand rug, plaster, oak, light concrete).
   python3 make_textures.py <omo-office root> <out tex dir>"""
import sys, os
import numpy as np
from PIL import Image, ImageFilter
A = os.path.join(sys.argv[1], 'assets', 'tex'); OUT = sys.argv[2]; os.makedirs(OUT, exist_ok=True)
def tint(src, name, rgb, contrast, blur=0):
    im = Image.open(os.path.join(A, src, 'Diffuse.jpg')).convert('RGB').resize((1024, 1024), Image.LANCZOS)
    if blur: im = im.filter(ImageFilter.GaussianBlur(blur))
    a = np.asarray(im).astype(np.float32) / 255; l = a.mean(axis=2, keepdims=True); v = 1 + (l / l.mean() - 1) * contrast
    Image.fromarray((np.clip(v * np.array(rgb), 0, 1) * 255 + .5).astype(np.uint8)).save(os.path.join(OUT, name), quality=88)
tint('wool_boucle', 'carpet.jpg', (0.17, 0.25, 0.42), 0.14, 1.2)
tint('wool_boucle', 'rug.jpg', (0.66, 0.62, 0.55), 0.7)
tint('white_plaster_02', 'plaster.jpg', (0.84, 0.84, 0.82), 0.4)
tint('oak_veneer_01', 'oak.jpg', (0.66, 0.50, 0.34), 1.0)
tint('concrete_floor_02', 'concrete.jpg', (0.50, 0.50, 0.49), 0.35)
print('textures ->', OUT)
