"""screens.py <folder with screen-*.raw> <sheet.png> [every=1] [from=0] [to=999] [gain=1] [top=1]: top and bottom screen of each second;
in 3D the top one in red (left eye) and cyan (right eye). top=1: only that one, larger."""
import sys,pathlib,numpy as np
from PIL import Image,ImageDraw
d=pathlib.Path(sys.argv[1]); o=dict(a.split('=') for a in sys.argv[3:]); rows=[]
def load(p,w):
    v=np.fromfile(p,'<u2').reshape(w,240).T[::-1].astype(int); return np.stack([(v>>11)*255//31,((v>>5)&63)*255//63,(v&31)*255//31],-1)
for f in sorted(d.glob('screen-*-top.raw')):
    n=int(f.name[7:10])
    if n%int(o.get('every',1)) or not int(o.get('from',0))<=n<=int(o.get('to',999)): continue
    t=load(f,400); r=d/f.name.replace('top','right'); b=d/f.name.replace('top','bottom'); im=Image.new('RGB',(400,480)); s=''
    if r.exists(): q=load(r,400); s=' 3D same' if (q==t).all() else ' 3D'; t=np.stack([t[...,0],q[...,1],q[...,2]],-1)
    im.paste(Image.fromarray(np.clip(t*float(o.get('gain',1)),0,255).astype('uint8')),(0,0))
    if b.exists(): im.paste(Image.fromarray(load(b,320).astype('uint8')),(40,240))
    ImageDraw.Draw(im).text((2,466),str(n)+s,fill=(255,255,0)); rows.append(im)
only='top' in o; c,w,h=(5,400,254) if only else (8,250,300); sheet=Image.new('RGB',(c*w,h*((len(rows)+c-1)//c)))
for i,im in enumerate(rows):
    if only: im.paste(im.crop((0,466,400,480)),(0,240)); im=im.crop((0,0,400,254))
    sheet.paste(im.resize((w,h)),(w*(i%c),h*(i//c)))
sheet.save(sys.argv[2]); print(len(rows),'seconds')
