import sys
from PIL import Image
ref, game, out = sys.argv[1:4]
a=Image.open(ref).convert('RGB').resize((960,540)); b=Image.open(game).convert('RGB').resize((960,540))
c=Image.new('RGB',(1920,540)); c.paste(a,(0,0)); c.paste(b,(960,0)); c.save(out)
