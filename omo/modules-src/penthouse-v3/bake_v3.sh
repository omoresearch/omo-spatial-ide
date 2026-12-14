#!/bin/bash
# kits v3: split movable furniture groups + floor re-bake without them + contact-shadow decals. Output baked/v3/.
set -e; cd "$(dirname "$0")"
# baked_r1_src.blend = a copy of r1_backup/baked.blend.r1 one folder up, so its relative ../assets texture paths resolve (in r1_backup/ they do not, and the GLB loses its parquet/rug/marble maps).
O=$PWD/baked/v3; mkdir -p "$O"
OUT=$O blender -b blender/baked_r1_src.blend -P blender/split_groups.py -- ${1:-256} split,floor,decals,glb 2>&1 | grep -E "^\[|Error|Traceback"
blender -b -P blender/denoise.py -- "$O/raw/lm_floor.exr" "$O/lm_floor.exr" 2>&1 | grep DENOISED
echo PIPELINE DONE
