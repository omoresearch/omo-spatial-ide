#!/usr/bin/env python3
"""look-dev: finish a hall bake for the web: .npy lightmaps/sky -> JPEG, office.glb textures -> <=1k JPEG (omo-office shrink_glb).
   python3 pack.py <bake out dir> [omo-office root]"""
import sys, os, glob, subprocess
import numpy as np
from PIL import Image
OUT = sys.argv[1]; OFFICE = sys.argv[2] if len(sys.argv) > 2 else os.environ.get('OMO_OFFICE_ROOT', os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..', '..', 'omo-office'))
for f in glob.glob(OUT + '/web/*.npy') + glob.glob(OUT + '/sky/*.npy'):
    Image.fromarray(np.load(f)).save(f.replace('.npy', '.jpg'), 'JPEG', quality=86 if '/sky/' in f else 90, optimize=True, progressive=True); os.remove(f)
subprocess.run([sys.executable, os.path.join(OFFICE, 'web', 'shrink_glb.py'), OUT + '/bake/office.glb', OUT + '/web/office.glb'], check=True)
print('packed', OUT)
