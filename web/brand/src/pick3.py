import math,random
import numpy as np
from scipy.spatial import Delaunay
def bez(p0,p1,p2,p3,t):
    u=1-t;return (u**3*p0[0]+3*u*u*t*p1[0]+3*u*t*t*p2[0]+t**3*p3[0], u**3*p0[1]+3*u*u*t*p1[1]+3*u*t*t*p2[1]+t**3*p3[1])
SEG=[((128,234),(110,234),(42,154),(28,106)),((28,106),(14,56),(58,22),(128,22)),((128,22),(198,22),(242,56),(228,106)),((228,106),(214,154),(146,234),(128,234))]
PATH="M128 234 C110 234 42 154 28 106 C14 56 58 22 128 22 C198 22 242 56 228 106 C214 154 146 234 128 234 Z"
def boundary(n_per=5,grow=1.06):
    pts=[]
    for s in SEG:
        for i in range(n_per):
            x,y=bez(*s,i/n_per); pts.append((128+(x-128)*grow,128+(y-128)*grow))
    return pts
def interior(seed=7,n=11):
    rnd=random.Random(seed);pts=[]
    while len(pts)<n:
        x,y=rnd.uniform(45,211),rnd.uniform(40,205)
        # inside approx: width shrinks toward bottom
        half=95*(1-max(0,(y-110))/140)
        if abs(x-128)>half: continue
        if all((x-a)**2+(y-b)**2>34**2 for a,b in pts): pts.append((x,y))
    return pts
PAL=[(122,32,28),(160,46,34),(196,72,40),(226,108,44),(240,144,58),(246,178,86),(250,214,140)]
def col(t):
    t=min(.999,max(0,t))*(len(PAL)-1);i=int(t);f=t-i;a,b=PAL[i],PAL[i+1]
    return '#%02x%02x%02x'%tuple(int(a[k]+(b[k]-a[k])*f) for k in range(3))
def facets(seed=7):
    pts=np.array(boundary()+interior(seed));tri=Delaunay(pts);rnd=random.Random(seed*3)
    out=''
    for s in tri.simplices:
        p=pts[s];cx,cy=p.mean(0)
        t=0.5+((cx-128)*0.55-(cy-128)*0.75)/210+rnd.uniform(-0.11,0.11)
        c=col(t)
        out+='<polygon points="%s" fill="%s" stroke="%s" stroke-width="0.7" stroke-linejoin="round"/>'%(' '.join('%.1f,%.1f'%tuple(q) for q in p),c,c)
    return out
def face(mouth='smile'):
    s=''
    for ex in (98,158):
        s+=f'<circle cx="{ex}" cy="112" r="15" fill="#0b1117"/><circle cx="{ex+5}" cy="106" r="4" fill="#fbeccb"/>'
    if mouth=='smile': s+='<path d="M110 134 h36 a18 18 0 0 1 -36 0 z" fill="#0b1117"/>'
    else: s+='<ellipse cx="128" cy="148" rx="13" ry="16" fill="#0b1117"/><ellipse cx="128" cy="155" rx="7" ry="5" fill="#c2453a"/>'
    return s
def note(x,y,sc=1):
    g=['#4f8a3c','#6aa84f','#8cc26a','#3d7330']
    s=f'<g transform="translate({x} {y}) scale({sc}) rotate(-12)">'
    # stem + flag
    s+=f'<polygon points="10,-4 15,-4 15,-58 10,-58" fill="{g[3]}"/>'
    s+=f'<polygon points="15,-58 15,-44 34,-30 32,-46" fill="{g[1]}"/><polygon points="15,-44 34,-30 30,-22 15,-34" fill="{g[0]}"/>'
    # head as 6 facets
    hx,hy,rx,ry=0,0,16,12;pts=[(hx+rx*math.cos(a),hy+ry*math.sin(a)) for a in [i*math.pi/3+0.3 for i in range(6)]]
    cols=[g[2],g[1],g[0],g[3],g[0],g[1]]
    for i in range(6):
        a,b=pts[i],pts[(i+1)%6];s+=f'<polygon points="{a[0]:.1f},{a[1]:.1f} {b[0]:.1f},{b[1]:.1f} {hx-3},{hy-3}" fill="{cols[i]}" stroke="{cols[i]}" stroke-width=".6"/>'
    return s+'</g>'
def svg(body,W=256):
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {W}" width="{W}" height="{W}"><defs><clipPath id="pk"><path d="{PATH}"/></clipPath></defs>{body}</svg>'
pick=f'<g clip-path="url(#pk)">{facets()}</g>'
open('pick-a-plain.svg','w').write(svg(pick))
open('pick-b-face.svg','w').write(svg(pick+face('smile')))
open('pick-c-sing.svg','w').write(svg(f'<g transform="translate(14 22) scale(.86)">{pick}{face("sing")}</g>'+note(206,92,1.0)))
# in-betweens: smile face + chunkier note tucked into the pick
open('pick-d.svg','w').write(svg(f'<g transform="translate(14 40) scale(.84)">{pick}{face("smile")}</g>'+note(194,90,1.2)))
open('pick-e.svg','w').write(svg(f'<g transform="translate(24 48) scale(.81)">{pick}{face("smile")}</g>'+f'<g transform="rotate(16 150 56)">'+note(140,78,1.1)+'</g>'))
