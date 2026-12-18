# Renders one source camera with Cycles and splits the result into diffuse / glossy-direct / glossy-indirect, to see where the sheen comes from.
import bpy, sys, numpy as np
src, cam, out = sys.argv[1:4]; props = dict(x.split('=') for x in sys.argv[4:])
bpy.ops.wm.open_mainfile(filepath=src); sc = bpy.context.scene
g = next((o for o in bpy.data.objects if o.name.startswith('GRID')), None)
for k, v in props.items(): g[k] = (v == '1')
if g: g.update_tag()
sc.camera = sorted((o for o in bpy.data.objects if o.type == 'CAMERA'), key=lambda o: o.name)[int(cam)]; sc.frame_set(1)
r = sc.render; r.resolution_x, r.resolution_y, r.resolution_percentage = 640, 360, 100; sc.cycles.samples = 24; sc.cycles.device = 'CPU'; sc.cycles.use_denoising = True
vl = sc.view_layers[0]; vl.use_pass_diffuse_direct = vl.use_pass_diffuse_indirect = vl.use_pass_diffuse_color = vl.use_pass_glossy_direct = vl.use_pass_glossy_indirect = vl.use_pass_glossy_color = vl.use_pass_emit = True
sc.render.use_compositing = False
r.image_settings.media_type = 'MULTI_LAYER_IMAGE'; r.image_settings.file_format = 'OPEN_EXR_MULTILAYER'; r.filepath = out + '.exr'; bpy.ops.render.render(write_still=True)
print('rendered', out)
