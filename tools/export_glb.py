import bpy,sys
src,dst=sys.argv[-2],sys.argv[-1]
bpy.ops.wm.open_mainfile(filepath=src)
for o in bpy.data.objects:
    if o.name.startswith('GRID'):
        for k in list(o.keys()):
            if k[:2] in ('01','02','03','04','05','06'): o[k]=True
            if k=='Flicker': o[k]=False
        o.update_tag(); bpy.context.scene.frame_set(1); bpy.context.view_layer.update()
kill=[]
for c in bpy.data.collections:
    if c.name[:2] in ('04','05','06','07'):
        kill+=list(c.objects)
for o in kill: bpy.data.objects.remove(o,do_unlink=True)
for o in bpy.data.objects:
    o.hide_viewport=False; o.hide_render=False; o.hide_set(False)
bpy.ops.export_scene.gltf(filepath=dst,export_format='GLB',export_image_format='AUTO',
    export_apply=True,export_yup=True,export_animations=False,export_cameras=False,export_lights=False,
    export_extras=False,export_texcoords=True,export_normals=True,export_tangents=False,use_visible=False)
