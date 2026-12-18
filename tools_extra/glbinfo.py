import json,struct,sys,io
from PIL import Image
for f in sys.argv[1:]:
    d=open(f,'rb').read(); n=struct.unpack('<I',d[12:16])[0]; j=json.loads(d[20:20+n]); bo=20+n+8
    prims=sum(len(m['primitives']) for m in j['meshes']); tris=0; verts=0
    for m in j['meshes']:
        for p in m['primitives']:
            tris+=j['accessors'][p['indices']]['count']//3 if 'indices' in p else 0; verts+=j['accessors'][p['attributes']['POSITION']]['count']
    tex=[]
    for im in j.get('images',[]):
        bv=j['bufferViews'][im['bufferView']]; b=d[bo+bv.get('byteOffset',0):bo+bv.get('byteOffset',0)+bv['byteLength']]
        i=Image.open(io.BytesIO(b)); tex.append((i.size[0],i.format,len(b)//1024))
    gpu=sum(t[0]*t[0]*4*1.33 for t in tex)/1e6
    print(f.split('/')[-1],'MB %.1f'%(len(d)/1e6),'prims',prims,'mats',len(j['materials']),'tris',tris,'verts',verts,'skins',len(j.get('skins',[])),'joints',len(j['skins'][0]['joints']) if j.get('skins') else 0,'anims',len(j.get('animations',[])),'| textures',len(tex),'GPU ~%.0f MB'%gpu, sorted(tex,reverse=True)[:6], 'ext',j.get('extensionsUsed'))
