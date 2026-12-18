# usage: lm_rgb9e5.py in.exr out.rgb9e5.gz — half-float RGB lightmap -> GL_RGB9_E5 words (row order as three's EXRLoader delivers it), gzip
import sys, gzip, numpy as np, OpenEXR, Imath
f = OpenEXR.InputFile(sys.argv[1]); dw = f.header()['dataWindow']; W = dw.max.x - dw.min.x + 1; H = dw.max.y - dw.min.y + 1
a = np.stack([np.frombuffer(f.channel(c, Imath.PixelType(Imath.PixelType.HALF)), dtype=np.float16).astype(np.float64) for c in 'RGB'], 1).reshape(H, W, 3)
a = a[::-1]  # EXRLoader fills its buffer bottom row first (flipY = false texture)
a = np.clip(np.nan_to_num(a), 0, 65408.0)
m = a.max(2); e = np.where(m > 0, np.floor(np.log2(np.maximum(m, 1e-300))) + 1 + 15, 0); e = np.maximum(e, 0)
d = np.power(2.0, e - 24); up = np.floor(m / d + 0.5) == 512; e = e + up; d = d * np.where(up, 2, 1)
q = np.floor(a / d[..., None] + 0.5).astype(np.uint32)
w = (q[..., 0] | (q[..., 1] << 9) | (q[..., 2] << 18) | (e.astype(np.uint32) << 27)).astype('<u4')
with gzip.open(sys.argv[2], 'wb', compresslevel=9) as g: g.write(w.tobytes())
print(W, H)
