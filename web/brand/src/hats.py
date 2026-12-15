import math
exec(open('pick3.py').read().split("pick=f'")[0])
G=['#4f8a3c','#6aa84f','#8cc26a','#3d7330']
def head(hx,hy,rx=16,ry=12,rot=-0.35):
    pts=[(hx+rx*math.cos(a)*math.cos(rot)-ry*math.sin(a)*math.sin(rot),hy+rx*math.cos(a)*math.sin(rot)+ry*math.sin(a)*math.cos(rot)) for a in [i*math.pi/3+0.3 for i in range(6)]]
    cols=[G[2],G[1],G[0],G[3],G[0],G[1]];s=''
    for i in range(6):
        a,b=pts[i],pts[(i+1)%6];s+=f'<polygon points="{a[0]:.1f},{a[1]:.1f} {b[0]:.1f},{b[1]:.1f} {hx-3},{hy-3}" fill="{cols[i]}" stroke="{cols[i]}" stroke-width=".6"/>'
    return s
def eighth(flag='flag'):
    s=f'<polygon points="11,-4 16,-4 16,-60 11,-60" fill="{G[3]}"/>'
    if flag=='flag':
        s+=f'<polygon points="16,-60 16,-46 35,-32 33,-48" fill="{G[1]}"/><polygon points="16,-46 35,-32 31,-23 16,-36" fill="{G[0]}"/>'
    elif flag=='leaf':
        s+=f'<path d="M16 -58 C34 -62 46 -46 44 -30 C30 -32 18 -42 16 -58Z" fill="{G[1]}"/><path d="M16 -58 C26 -50 36 -40 44 -30 C30 -32 18 -42 16 -58Z" fill="{G[0]}"/><path d="M18 -55 L40 -33" stroke="{G[3]}" stroke-width="1.6" fill="none"/>'
    return head(0,0)+s
def beamed():
    s=f'<polygon points="11,-4 16,-4 16,-56 11,-56" fill="{G[3]}"/><polygon points="45,-12 50,-12 50,-64 45,-64" fill="{G[3]}"/>'
    s+=f'<polygon points="11,-56 50,-64 50,-52 11,-44" fill="{G[1]}"/><polygon points="11,-44 50,-52 50,-48 11,-40" fill="{G[0]}"/>'
    return head(0,0)+head(34,-8)+s
def hat(x,y,sc,rot,kind='flag'):
    body=beamed() if kind=='beam' else eighth(kind)
    return f'<g transform="translate({x} {y}) rotate({rot}) scale({sc})">{body}</g>'
def faceX(kind):
    E='#0b1117';C='#fbeccb';s=''
    if kind in('smile','sing','grin'):
        for ex in (98,158): s+=f'<circle cx="{ex}" cy="112" r="15" fill="{E}"/><circle cx="{ex+5}" cy="106" r="4" fill="{C}"/>'
    if kind=='wink':
        s+=f'<circle cx="98" cy="112" r="15" fill="{E}"/><circle cx="103" cy="106" r="4" fill="{C}"/><path d="M144 114 q14 -12 28 0" stroke="{E}" stroke-width="6" stroke-linecap="round" fill="none"/>'
    if kind=='happy':
        for ex in (98,158): s+=f'<path d="M{ex-14} 116 q14 -16 28 0" stroke="{E}" stroke-width="6" stroke-linecap="round" fill="none"/>'
    if kind in('smile','wink','happy'): s+=f'<path d="M110 134 h36 a18 18 0 0 1 -36 0 z" fill="{E}"/>'
    if kind=='sing': s+=f'<ellipse cx="128" cy="148" rx="12" ry="15" fill="{E}"/><ellipse cx="128" cy="155" rx="7" ry="5" fill="#c2453a"/>'
    if kind=='grin': s+=f'<path d="M104 132 h48 a24 22 0 0 1 -48 0 z" fill="{E}"/><path d="M114 146 q14 10 28 0 q-4 8 -14 8 q-10 0 -14 -8z" fill="#c2453a"/>'
    if kind in('smile','wink','happy','grin'): s+=f'<ellipse cx="78" cy="140" rx="10" ry="6" fill="#e8563a" opacity=".45"/><ellipse cx="178" cy="140" rx="10" ry="6" fill="#e8563a" opacity=".45"/>' if kind!='smile' else ''
    return s
def make(name,hatsvg,face='smile',T='translate(24 48) scale(.81)'):
    body=f'<g transform="{T}"><g clip-path="url(#pk)">{facets()}</g>{faceX(face)}</g>'
    open(name+'.svg','w').write(svg(body+hatsvg))
V=[('hat-1-straight',hat(122,80,1.1,0),'smile'),
   ('hat-2-tilted',hat(134,70,1.15,22),'smile'),
   ('hat-3-jaunty',hat(96,76,1.15,-24),'wink'),
   ('hat-4-leaf',hat(128,72,1.15,12,'leaf'),'happy'),
   ('hat-5-beamed',hat(106,82,1.0,8,'beam'),'grin'),
   ('hat-6-sing',hat(132,70,1.15,16),'sing')]
for n,h,f in V: make(n,h,f)
