import sys
from PIL import Image, ImageDraw, ImageFont
n,out=sys.argv[1:3]
im=Image.new("RGB",(360,200),"white");d=ImageDraw.Draw(im)
import glob
f=[x for x in glob.glob("/usr/share/fonts/**/*.ttf",recursive=True) if "Sans" in x and "Bold" in x] or glob.glob("/usr/share/fonts/**/*.ttf",recursive=True)
d.text((30,40),n,fill="black",font=ImageFont.truetype(f[0],110) if f else None)
im.save(out)
