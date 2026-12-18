# Bake Cycles lighting (direct+indirect diffuse, no albedo) of a NOUS .blend into one lightmap atlas.
# usage: python3 tools/bake.py <S?.blend> <out_prefix> [samples] [atlas] [prop=value ...]
import bpy, sys, math, json, time, numpy as np
a = sys.argv[1:]; src, out = a[0], a[1]; samples = int(a[2]) if len(a) > 2 else 16; ATLAS = int(a[3]) if len(a) > 3 else 4096
opts = dict(x.split('=') for x in a[4:]); RECTS = opts.pop('rects', None); props = opts
t0 = time.time(); bpy.ops.wm.open_mainfile(filepath=src); sc = bpy.context.scene
for o in list(bpy.data.objects):
    c = o.users_collection[0].name[:2] if o.users_collection else ''
    if c == '07' or o.type == 'CAMERA': bpy.data.objects.remove(o, do_unlink=True)
if props:
    g = next(o for o in bpy.data.objects if o.name.startswith('GRID'))
    for k, v in props.items(): g[k] = (v == '1') if isinstance(g[k], bool) else type(g[k])(float(v))
    g.update_tag(); sc.frame_set(1)
meshes = [o for o in bpy.data.objects if o.type == 'MESH' and len(o.data.uv_layers) >= 2 and o.data.polygons]
def area(o):
    s = o.scale; return sum(p.area for p in o.data.polygons) * abs(s[0] * s[1] * s[2]) ** (2 / 3)
ar = {o.name: area(o) for o in meshes}
def sizes(k): return {n: int(min(1024, max(32, 2 ** round(math.log2(max(1e-6, math.sqrt(v) * k)))))) for n, v in ar.items()}
def pack(sz):  # shelf packing of power-of-two tiles, largest first
    x = y = h = 0; rects = {}
    for n, s in sorted(sz.items(), key=lambda t: -t[1]):
        if x + s > ATLAS: x = 0; y += h; h = 0
        if y + s > ATLAS: return None
        rects[n] = (x, y, s); x += s; h = max(h, s)
    return rects
k = 64.0
if RECTS:  # reuse another bake's layout at 1/div resolution so both atlases share the same UVs
    f, div = RECTS.split(':'); div = int(div); src_r = json.load(open(f))['rects']
    rects = {n: (x // div, y // div, s // div) for n, (x, y, s) in src_r.items()}; meshes = [o for o in meshes if o.name in rects]
else:
    while True:
        rects = pack(sizes(k))
        if rects: break
        k *= 0.9
print('texel density', round(k, 1), 'px/m, objects', len(meshes), flush=True)
sc.render.engine = 'CYCLES'; cy = sc.cycles; cy.device = 'CPU'; cy.samples = samples; cy.use_denoising = True; cy.use_adaptive_sampling = False
cy.max_bounces = 4; cy.diffuse_bounces = 3; cy.glossy_bounces = 1; cy.transmission_bounces = 2; cy.volume_bounces = 0; cy.caustics_reflective = False; cy.caustics_refractive = False
sc.render.threads_mode = 'AUTO'
bk = sc.render.bake; bk.use_pass_direct = True; bk.use_pass_indirect = True; bk.use_pass_color = False; bk.margin = 4; bk.use_clear = True; bk.target = 'IMAGE_TEXTURES'
bpy.ops.object.select_all(action='DESELECT')
for o in meshes:
    o.hide_render = False; o.hide_viewport = False; o.hide_set(False); o.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
bpy.ops.object.make_single_user(object=True, obdata=True, material=True)
imgs = {}
for o in meshes:
    s = rects[o.name][2]; img = bpy.data.images.new('LM_' + o.name, s, s, alpha=False, float_buffer=True); imgs[o.name] = img
    uv = o.data.uv_layers; uv.active = uv[1]
    if not o.material_slots or any(sl.material is None for sl in o.material_slots):
        m = bpy.data.materials.new('LMfill'); m.use_nodes = True
        if not o.material_slots: o.data.materials.append(m)
        for sl in o.material_slots:
            if sl.material is None: sl.material = m
    for sl in o.material_slots:
        m = sl.material
        if not m.use_nodes: m.use_nodes = True
        for nd in m.node_tree.nodes:  # bake irradiance for every surface: metals have no diffuse lobe and would bake black
            if nd.type == 'BSDF_PRINCIPLED':
                i = nd.inputs['Metallic']
                for l in list(i.links): m.node_tree.links.remove(l)
                i.default_value = 0.0
        n = m.node_tree.nodes.new('ShaderNodeTexImage'); n.image = img; m.node_tree.nodes.active = n; n.select = True
print('setup', round(time.time() - t0), 's; baking...', flush=True)
bpy.ops.object.bake(type='DIFFUSE')
print('baked', round(time.time() - t0), 's', flush=True)
atlas = np.zeros((ATLAS, ATLAS, 3), np.float32)
for o in meshes:
    x, y, s = rects[o.name]; px = np.array(imgs[o.name].pixels[:], np.float32).reshape(s, s, 4)[:, :, :3]; atlas[y:y + s, x:x + s] = px
np.save(out + '.npy', atlas.astype(np.float16))
json.dump({'size': ATLAS, 'rects': rects}, open(out + '.json', 'w'))
print('done', round(time.time() - t0), 's', 'mean', float(atlas.mean()), 'p99', float(np.percentile(atlas, 99)), flush=True)
