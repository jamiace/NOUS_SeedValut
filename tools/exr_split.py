import sys, numpy as np, OpenEXR
from PIL import Image
src, out, ev = sys.argv[1], sys.argv[2], float(sys.argv[3])
ch = OpenEXR.File(src).channels(); g = lambda k: np.asarray(ch['ViewLayer.' + k].pixels, np.float32)[:, :, :3]
def tm(x): x = np.clip(x * 2 ** ev, 0, None); x = x / (1 + x); return (np.power(x, 1 / 2.2) * 255).astype(np.uint8)
d = (g('Diffuse Direct') + g('Diffuse Indirect')) * g('Diffuse Color'); gd = g('Glossy Direct') * g('Glossy Color'); gi = g('Glossy Indirect') * g('Glossy Color')
tiles = [g('Combined'), d, gd, gi]; H, W = d.shape[:2]; c = Image.new('RGB', (W * 2, H * 2))
for i, t in enumerate(tiles): c.paste(Image.fromarray(tm(t)), ((i % 2) * W, (i // 2) * H))
c.save(out)
for k, t in zip(('combined', 'diffuse', 'glossDirect', 'glossIndirect'), tiles): print(k, 'floor', t[300:350, 100:400].mean((0, 1)).round(4), 'cabinet', t[190:270, 230:280].mean((0, 1)).round(4))
