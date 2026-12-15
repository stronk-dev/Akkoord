import math
def shade(p1,p2,p3,light=(-0.55,-0.65,0.8)):
    ax,ay,az=[p2[i]-p1[i] for i in range(3)];bx,by,bz=[p3[i]-p1[i] for i in range(3)]
    nx,ny,nz=ay*bz-az*by,az*bx-ax*bz,ax*by-ay*bx
    if nz<0:nx,ny,nz=-nx,-ny,-nz
    L=math.sqrt(nx*nx+ny*ny+nz*nz);lx,ly,lz=light;LL=math.sqrt(lx*lx+ly*ly+lz*lz)
    d=max(0,(nx*lx+ny*ly+nz*lz)/(L*LL))
    return d
def grey(d,lo=(74,80,90),hi=(236,240,243)):
    t=d**1.6
    return '#%02x%02x%02x'%tuple(int(lo[i]+(hi[i]-lo[i])*t) for i in range(3))
def accent(d):
    return grey(d,(150,30,18),(255,150,120))
def gem(outline,center,h_in=0.55,h_c=1.0,scale=0.55,H=60,col=grey,jit=None):
    cx,cy=center;tris=[]
    n=len(outline)
    inner=[]
    for i,(x,y) in enumerate(outline):
        k=scale+(jit[i] if jit else 0)
        inner.append((cx+(x-cx)*k,cy+(y-cy)*k))
    O=[(x,y,0) for x,y in outline];I=[(x,y,H*h_in) for x,y in inner];C=(cx,cy,H*h_c)
    out=''
    for i in range(n):
        j=(i+1)%n
        for t in [(O[i],O[j],I[i]),(I[i],O[j],I[j]),(I[i],I[j],C)]:
            c=col(shade(*t))
            pts=' '.join('%.1f,%.1f'%(p[0],p[1]) for p in t)
            out+=f'<polygon points="{pts}" fill="{c}" stroke="{c}" stroke-width="0.6" stroke-linejoin="round"/>'
    return out
# pick outline: rounded triangle, point down
def pick(cx,cy,s):
    pts=[]
    # parametric: superellipse-ish blend; use control points by hand
    base=[(-0.98,-0.55),(-0.80,-0.88),(-0.40,-1.0),(0,-1.02),(0.40,-1.0),(0.80,-0.88),(0.98,-0.55),(0.88,-0.10),(0.62,0.38),(0.32,0.78),(0,1.0),(-0.32,0.78),(-0.62,0.38),(-0.88,-0.10)]
    return [(cx+x*s,cy+y*s) for x,y in base]
J=[0.02,-0.03,0.04,0,-0.02,0.05,-0.01,0.03,-0.04,0.02,0,0.03,-0.03,0.01]
W=256
# Logo A: pick with accent center facet set
pa=pick(128,120,104)
svgA=f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {W}" width="{W}" height="{W}">'+gem(pa,(118,104),scale=0.5,H=70,jit=J)
# small red gem (root dot) on the pick
def circ(cx,cy,r,n=7,rot=0.3):
    return [(cx+r*math.cos(rot+2*math.pi*i/n),cy+r*math.sin(rot+2*math.pi*i/n)) for i in range(n)]
svgA+=f'<g stroke="#fff" stroke-width="0">'+gem(circ(128,128,26,7),(122,122),scale=0.5,H=30,col=accent)+'</g></svg>'
open('akkoord-pick.svg','w').write(svgA)
# Logo B: four finger gems in Cmaj7 drop2 shape (strings A,D,G,B frets 3,5,4,5) on faint grid, plus pick-ish? keep 4 dots + nut line
sx,sy,ox,oy=38,44,33,40
def P(s,f): return (ox+s*sx, oy+(f-2.5)*sy)
grid='<g stroke="#c9ced3" stroke-width="3" stroke-linecap="round">'
for s in range(6): grid+=f'<line x1="{ox+s*sx}" y1="{oy}" x2="{ox+s*sx}" y2="{oy+4*sy}"/>'
for f in range(5): grid+=f'<line x1="{ox}" y1="{oy+f*sy}" x2="{ox+5*sx}" y2="{oy+f*sy}"/>'
grid+='</g>'
dots=[(1,3,True),(2,5,False),(3,4,False),(4,5,False)]
svgB=f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {W}" width="{W}" height="{W}">'+grid
for i,(s,f,r) in enumerate(dots):
    x,y=P(s,f);
    svgB+=gem(circ(x,y,21,7,0.2+i*0.4),(x-3,y-4),scale=0.5,H=26,col=accent if r else grey)
svgB+='</svg>'
open('akkoord-chord.svg','w').write(svgB)
