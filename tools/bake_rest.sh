#!/bin/bash
# S2: base (all circuits off, 4096) + light added by each circuit (2048, shared layout). S1/S3/S4: one 4096 atlas each.
B=${1:-/home/user/nous-src/env/NOUS-Environment/Blender}; SPP=${SPP:-12}; cd "$(dirname "$0")/.."; mkdir -p build/lm; O=public/assets/env
C=(01_Lighting 02_Ventilation 03_Cooling 04_Elevator 05_Workshop 06_Office)
st(){ local s="Flicker=0"; for i in 0 1 2 3 4 5; do s="$s ${C[$i]}=$([ "$i" = "$1" ] && echo 1 || echo 0)"; done; echo $s; }
run(){ python3 tools/bake.py $B/$1.blend build/lm/$2 $SPP ${@:3} 2>&1 | grep --line-buffered -E "texel|baked|done|Error"; }
run S2 S2_off 4096 $(st 9); python3 tools/lm_encode.py build/lm/S2_off $O S2_lm_full
run S2 S2_h0 2048 rects=build/lm/S2_off.json:2 $(st 9)
for i in 0 1 2 3 4 5; do run S2 S2_h$((i+1)) 2048 rects=build/lm/S2_off.json:2 $(st $i); python3 tools/lm_encode.py build/lm/S2_h$((i+1)) $O S2_lm_c$((i+1)) -build/lm/S2_h0; done
python3 - <<'P'
import json
import shutil; shutil.move('public/assets/env/S2_lm_full.webp','public/assets/env/S2_lm.webp'); p='public/assets/env/S2_lm.json'; j=json.load(open('public/assets/env/S2_lm_full.json')); j['circuits']=[json.load(open(f'public/assets/env/S2_lm_c{i}.json'))['scale'] for i in range(1,7)]; json.dump(j,open(p,'w'),separators=(',',':'))
P
for s in S1 S4 S3; do run $s $s 4096 && python3 tools/lm_encode.py build/lm/$s $O ${s}_lm; done
echo ALLDONE
