# joins build/vid_3d and build/vid_sheet side by side with burnt-in labels -> build/shots/fog_compare.mp4
import os, subprocess
from PIL import Image, ImageDraw, ImageFont
R='/home/user/nous/build/'; F=lambda s: ImageFont.truetype('/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc', s)
a=sorted(os.listdir(R+'vid_3d')); b=sorted(os.listdir(R+'vid_sheet')); n=min(len(a),len(b)); os.makedirs(R+'vid_join',exist_ok=True)
def seg(i):
    if i<20: return '① 走廊，站在 B 門口（門開著）'
    if i<106: return '② 沿走廊走到 A 門口'
    if i<167: return '③ 從開著的門走進 A 房'
    if i<192: return '④ A 房：排風開著，但門沒關 → 沒有作用'
    return '⑤ A 房：關門＋排風 → 雪霧降到一半'
for i in range(n):
    sh=Image.new('RGB',(1920+12,540+64+56),(8,14,18)); d=ImageDraw.Draw(sh)
    sh.paste(Image.open(R+'vid_3d/'+a[i]),(0,64)); sh.paste(Image.open(R+'vid_sheet/'+b[i]),(972,64))
    d.rectangle((0,0,960,64),fill=(18,70,48)); d.text((20,12),'左：3D 霧體 ＋ 鏡頭前白片',font=F(36),fill=(190,255,215))
    d.rectangle((972,0,1932,64),fill=(84,54,12)); d.text((992,12),'右：只有鏡頭前白片（沒有 3D 霧體）',font=F(36),fill=(255,226,160))
    d.text((20,612),seg(i),font=F(32),fill=(235,240,244))
    sh.save(R+f'vid_join/{i:04d}.jpg',quality=93)
subprocess.run(['ffmpeg','-y','-loglevel','error','-framerate','20','-i',R+'vid_join/%04d.jpg','-c:v','libx264','-pix_fmt','yuv420p','-crf','18',R+'shots/fog_compare.mp4'],check=True)
print(n)
