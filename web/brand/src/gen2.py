import math
exec(open('gen.py').read().split('# pick outline')[0])
def fan(outline,apex,H,col=grey):
    out='';n=len(outline);A=(apex[0],apex[1],H)
    for i in range(n):
        a=(*outline[i],0);b=(*outline[(i+1)%n],0);c=col(shade(a,b,A))
        out+='<polygon points="%s" fill="%s" stroke="%s" stroke-width="0.8" stroke-linejoin="round"/>'%(' '.join('%.1f,%.1f'%p[:2] for p in (a,b,A)),c,c)
    return out
def circ(cx,cy,r,n=6,rot=0):
    return [(cx+r*math.cos(rot+2*math.pi*i/n),cy+r*math.sin(rot+2*math.pi*i/n)) for i in range(n)]
W=256
# simple pick: 8 points
P=[(30,58),(80,24),(176,24),(226,58),(206,128),(160,196),(128,232),(96,196),(50,128)]
P=[(28,70),(62,30),(128,16),(194,30),(228,70),(206,146),(128,238),(50,146)]
apex=(128,104)
def pickSVG(gemR=24,bg=None):
    s=f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {W}" width="{W}" height="{W}">'
    if bg:s+=f'<rect width="{W}" height="{W}" rx="48" fill="{bg}"/>'
    s+=fan(P,apex,110)
    if gemR:s+=fan(circ(*apex,gemR,6,math.pi/6),(apex[0]-2,apex[1]-3),22,accent)
    return s+'</svg>'
open('akkoord-pick.svg','w').write(pickSVG())
# chord small variant: 3 frets, 4 strings shown, big gems, thick lines
def chordSVG(full=True):
    s=f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {W}" width="{W}" height="{W}">'
    if full:
        strings,frets,sx,sy,ox,oy,r,lw=6,4,38,44,33,40,21,3
        dots=[(1,1,True),(2,3,False),(3,2,False),(4,3,False)]
    else:
        strings,frets,sx,sy,ox,oy,r,lw=4,3,58,70,41,22,29,8
        dots=[(0,1,True),(1,3,False),(2,2,False),(3,3,False)]
    s+=f'<g stroke="#b9bfc6" stroke-width="{lw}" stroke-linecap="round">'
    for i in range(strings):s+=f'<line x1="{ox+i*sx}" y1="{oy}" x2="{ox+i*sx}" y2="{oy+frets*sy}"/>'
    for f in range(frets+1):s+=f'<line x1="{ox}" y1="{oy+f*sy}" x2="{ox+(strings-1)*sx}" y2="{oy+f*sy}"/>'
    s+='</g>'
    for k,(st,f,red) in enumerate(dots):
        x,y=ox+st*sx,oy+(f-0.5)*sy
        s+=fan(circ(x,y,r,6,math.pi/6+k*0.15),(x-r*0.12,y-r*0.18),r*1.1,accent if red else grey)
    return s+'</svg>'
open('akkoord-chord.svg','w').write(chordSVG(True))
open('akkoord-chord-small.svg','w').write(chordSVG(False))
