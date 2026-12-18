# Exports each stage's exact Blender view transform (AgX + look + exposure) as a 3D LUT strip so the game tone-maps identically.
# usage: python3 tools/make_lut.py <blend_dir> <out_dir>
import bpy, sys, json, numpy as np
src, out = sys.argv[1:3]; N = 48; LO, HI = -13.0, 7.0
info = {'n': N, 'lo': LO, 'hi': HI}
for st in ('S1', 'S2', 'S3', 'S4'):
    bpy.ops.wm.open_mainfile(filepath=f'{src}/{st}.blend'); sc = bpy.context.scene; vs = sc.view_settings
    g = getattr(sc, 'compositing_node_group', None)
    print(st, vs.view_transform, '|', vs.look, '| exp', vs.exposure, 'gamma', vs.gamma, '| curves', vs.use_curve_mapping, '| comp', [n.bl_idname for n in g.nodes] if g else None,
          '| filter', sc.cycles.filter_width, 'samples', sc.cycles.samples, 'res', sc.render.resolution_x, sc.render.resolution_y, flush=True)
    t = np.linspace(0, 1, N, dtype=np.float32); lin = np.power(2.0, LO + t * (HI - LO)); lin[0] = 0
    px = np.ones((N, N * N, 4), np.float32)          # row = G, column = B*N + R
    px[:, :, 0] = np.tile(lin, N)[None, :]; px[:, :, 1] = lin[:, None]; px[:, :, 2] = np.repeat(lin, N)[None, :]
    img = bpy.data.images.new('lut', N * N, N, alpha=False, float_buffer=True); img.colorspace_settings.name = 'Linear Rec.709'
    img.pixels.foreach_set(px.ravel()); r = sc.render.image_settings; r.file_format = 'PNG'; r.color_mode = 'RGB'; r.color_depth = '16'; r.compression = 15
    img.save_render(f'{out}/{st}_lut.png', scene=sc)
    bg = next((n for n in sc.world.node_tree.nodes if n.type == 'BACKGROUND'), None)
    print(st, 'world nodes', [n.type for n in sc.world.node_tree.nodes], 'bg linked', bg.inputs[0].is_linked)
    gl = next(n for n in g.nodes if n.bl_idname == 'CompositorNodeGlare')
    mixn = next((n for n in sc.world.node_tree.nodes if n.type == 'MIX_RGB'), None); env = next((n for n in sc.world.node_tree.nodes if n.type == 'TEX_ENVIRONMENT'), None)
    sky = [round(mixn.inputs[2].default_value[i] * bg.inputs[1].default_value, 5) for i in range(3)] if env and mixn else None  # HDRI multiplier
    info[st] = {'sky': sky, 'world': [round(bg.inputs[0].default_value[i] * bg.inputs[1].default_value, 5) for i in range(3)],
                'lens': [round(o.data.lens, 2) for o in sorted((o for o in bpy.data.objects if o.type == 'CAMERA'), key=lambda o: o.name)],
                'glare': {k: gl.inputs[k].default_value for k in ('Threshold', 'Strength', 'Size', 'Smoothness')}}
json.dump(info, open(f'{out}/lut.json', 'w'), separators=(',', ':'))
