#!/usr/bin/env python3
"""style pass: the hall's textures per look.  python3 look_textures.py <omo-office root> <out dir> <A|B>
A = warm painterly: soft painted (mode-filtered, posterised a little) cream/sage/honey palette, no photo grain.
B = realistic: full-detail CC0 maps, neutral real-world tints (charcoal carpet tiles, white plaster, natural oak, polished concrete)."""
import sys, os
import numpy as np
from PIL import Image, ImageFilter
A = os.path.join(sys.argv[1], 'assets', 'tex'); OUT = sys.argv[2]; LOOK = sys.argv[3]; os.makedirs(OUT, exist_ok=True)
def tint(src, name, rgb, contrast, blur=0, paint=False):
    im = Image.open(os.path.join(A, src, 'Diffuse.jpg')).convert('RGB').resize((1024, 1024), Image.LANCZOS)
    if paint:  # brushy: downsample, mode filter (flat colour patches), soft blur back up
        im = im.resize((256, 256), Image.LANCZOS).filter(ImageFilter.ModeFilter(5)).filter(ImageFilter.GaussianBlur(0.8)).resize((1024, 1024), Image.BICUBIC)
    if blur: im = im.filter(ImageFilter.GaussianBlur(blur))
    a = np.asarray(im).astype(np.float32) / 255; l = a.mean(axis=2, keepdims=True); v = 1 + (l / l.mean() - 1) * contrast
    Image.fromarray((np.clip(v * np.array(rgb), 0, 1) * 255 + .5).astype(np.uint8)).save(os.path.join(OUT, name), quality=88)
if LOOK == 'A':
    tint('wool_boucle', 'carpet.jpg', (0.46, 0.47, 0.36), 0.25, paint=True)        # sage-olive wool
    tint('wool_boucle', 'rug.jpg', (0.72, 0.46, 0.34), 0.5, paint=True)            # terracotta rug
    tint('white_plaster_02', 'plaster.jpg', (0.90, 0.84, 0.72), 0.5, paint=True)   # warm cream plaster
    tint('oak_veneer_01', 'oak.jpg', (0.70, 0.50, 0.32), 0.8, paint=True)          # honey oak
    tint('concrete_floor_02', 'concrete.jpg', (0.74, 0.66, 0.56), 0.35, paint=True)  # warm sandstone aisle
else:
    tint('wool_boucle', 'carpet.jpg', (0.20, 0.21, 0.23), 0.35, 0.4)               # charcoal carpet tiles
    tint('wool_boucle', 'rug.jpg', (0.60, 0.58, 0.54), 0.7)
    tint('white_plaster_02', 'plaster.jpg', (0.86, 0.86, 0.85), 0.5)
    tint('oak_veneer_01', 'oak.jpg', (0.68, 0.53, 0.38), 1.1)
    tint('concrete_floor_02', 'concrete.jpg', (0.55, 0.55, 0.54), 0.6)
print('textures', LOOK, '->', OUT)
