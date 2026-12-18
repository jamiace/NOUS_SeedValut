# npy float atlas -> sRGB-encoded webp + meta. usage: lm_encode.py <prefix_in> <out_dir> <name> [-prefix_to_subtract]
import sys, json, numpy as np
from PIL import Image
src, outdir, name = sys.argv[1:4]
a = np.load(src + '.npy').astype(np.float32); meta = json.load(open(src + '.json'))
if len(sys.argv) > 4:  # light added by one circuit = (circuit on) - (all off), same seed so the noise cancels
    cov = (a.sum(2, keepdims=True) > 0); a = np.where(cov, np.maximum(a - np.load(sys.argv[4].lstrip('-') + '.npy').astype(np.float32), 1e-6), 0)
ref = a
def blur(v, sig):
    r = int(sig * 3) + 1; k = np.exp(-0.5 * (np.arange(-r, r + 1) / sig) ** 2); k /= k.sum()
    for ax in (0, 1):
        acc = np.zeros_like(v)
        for i, w in enumerate(k): acc += w * np.roll(v, i - r, axis=ax)
        v = acc
    return v
mask = (a.sum(2, keepdims=True) > 0).astype(np.float32)
for sig in (1.3, 3.0):  # masked gaussian: denoise inside islands, then dilate into empty gutters
    num = blur(a * mask, sig); den = blur(mask, sig); f = np.where(den > 1e-4, num / np.maximum(den, 1e-4), 0)
    a = f if sig < 2 else np.where(mask > 0, a, f); mask = np.maximum(mask, (den > 1e-4).astype(np.float32)) if sig < 2 else mask
scale = float(max(1.0, np.percentile(ref[ref > 0], 99.7))) if (ref > 0).any() else 1.0
x = np.clip(a / scale, 0, 1); x = np.where(x <= 0.0031308, x * 12.92, 1.055 * np.power(x, 1 / 2.4) - 0.055)
Image.fromarray((np.flipud(x) * 255 + 0.5).astype(np.uint8)).save(f'{outdir}/{name}.webp', quality=90, method=6)
meta['scale'] = scale; json.dump(meta, open(f'{outdir}/{name}.json', 'w'), separators=(',', ':'))
print(name, 'scale', round(scale, 3))
