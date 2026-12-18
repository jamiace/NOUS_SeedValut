from PIL import Image
import numpy as np
R='/home/user/nous-src/unity/rev/'; S='/home/user/nous/build/shots/'
pairs={'S1':[(3,'S1_0'),(4,'S1_1'),(5,'S1_2')],'S2':[(6,'S2_0_off'),(9,'S2_0_on'),(11,'S2_3_on'),(12,'S2_1_on'),(13,'S2_2_on')],'S3':[(14,'S3_0'),(15,'S3_1'),(16,'S3_2'),(17,'S3_3')],'S4':[(18,'S4_0'),(19,'S4_1'),(20,'S4_2')]}
def lum(im):
    a=np.asarray(im.convert('RGB').resize((320,180)),dtype=np.float64)/255; a=np.where(a<=.04045,a/12.92,((a+.055)/1.055)**2.4); return a@[.2126,.7152,.0722]
W,H=800,450
for st,ps in pairs.items():
    sh=Image.new('RGB',(W*len(ps),H*2+40),(12,18,22))
    for i,(p,f) in enumerate(ps):
        r=Image.open(R+f'h-{p:02d}.png').convert('RGB'); w,h=r.size; r=r.crop((0,int(h*45/532),w,int(h*483/532))).resize((W,H)); m=Image.open(S+f+'.png').convert('RGB').resize((W,H))
        sh.paste(r,(i*W,20)); sh.paste(m,(i*W,H+40)); a=lum(r); b=lum(m)
        print(st,f,'ratio p25 %.2f med %.2f p75 %.2f p90 %.2f'%tuple(np.percentile(a,k)/max(np.percentile(b,k),1e-4) for k in (25,50,75,90)))
    sh.save(S+f'compare_{st}.png')
