# Applies the stage's exported view-transform LUT to Cycles passes: writes <out>_combined.png, _diffuse.png, _gloss.png
import sys, json, numpy as np, OpenEXR
from PIL import Image
src, stage, out = sys.argv[1:4]
info = json.load(open('public/assets/env/lut.json')); N, lo, hi = info['n'], info['lo'], info['hi']
L = np.array(Image.open(f'public/assets/env/{stage}_lut.png').convert('RGB'))  # rows: G (top = max), cols: B*N+R
def apply(x):
    t = np.clip((np.log2(np.maximum(x, 1e-7)) - lo) / (hi - lo), 0, 1) * (N - 1); i = np.rint(t).astype(int)
    return L[N - 1 - i[..., 1], i[..., 2] * N + i[..., 0]]
ch = OpenEXR.File(src).channels(); g = lambda k: np.asarray(ch['ViewLayer.' + k].pixels, np.float32)[:, :, :3]
d = (g('Diffuse Direct') + g('Diffuse Indirect')) * g('Diffuse Color') + g('Emission'); gl = (g('Glossy Direct') + g('Glossy Indirect')) * g('Glossy Color')
for k, v in (('combined', g('Combined')), ('diffuse', d), ('gloss', gl)): Image.fromarray(apply(v)).save(f'{out}_{k}.png')
