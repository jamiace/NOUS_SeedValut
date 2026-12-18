#!/bin/bash
# Bakes Cycles lighting for all stages into public/assets/env/*_lm.webp
B=${1:-/home/user/nous-src/env/NOUS-Environment/Blender}; SPP=${SPP:-12}; A=${ATLAS:-4096}; cd "$(dirname "$0")/.."; mkdir -p build/lm
ON="01_Lighting=1 02_Ventilation=1 03_Cooling=1 04_Elevator=1 05_Workshop=1 06_Office=1 Flicker=0"
OFF="01_Lighting=0 02_Ventilation=0 03_Cooling=0 04_Elevator=0 05_Workshop=0 06_Office=0 Flicker=0"
run(){ python3 tools/bake.py $B/$1.blend build/lm/$2 $SPP $A ${@:3} 2>&1 | grep -E "texel|baked|done|Error"; }
run S2 S2_on $ON && run S2 S2_off $OFF && python3 tools/lm_encode.py build/lm/S2_on public/assets/env S2_lm && python3 tools/lm_encode.py build/lm/S2_off public/assets/env S2_lm_off build/lm/S2_on && python3 -c "import json;p='public/assets/env/S2_lm.json';j=json.load(open(p));j['alt']=1;json.dump(j,open(p,'w'),separators=(',',':'))"
for s in S1 S4 S3; do run $s $s && python3 tools/lm_encode.py build/lm/$s public/assets/env ${s}_lm; done
echo ALLDONE
