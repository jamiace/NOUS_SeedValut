import bpy,sys
p=sys.argv[-1]
bpy.ops.wm.open_mainfile(filepath=p)
for c in bpy.data.collections:
    objs=c.objects
    types={}
    for o in objs: types[o.type]=types.get(o.type,0)+1
    print('COL',c.name,types)
names=sorted(o.name for o in bpy.data.objects if o.type=='MESH')
print(len(names)); print(' ; '.join(names))
print('EMPTY',[o.name for o in bpy.data.objects if o.type=='EMPTY'])
m=bpy.data.materials[0]
print('MAT',m.name,[ (n.type,n.name) for n in m.node_tree.nodes] if m.node_tree else None)
print('imgs',len(bpy.data.images),[ (i.name,i.size[:],i.filepath) for i in bpy.data.images][:8])
