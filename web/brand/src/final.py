exec(open('hats.py').read().split("V=[")[0])
T='translate(24 48) scale(.81)'
FAC=facets()
HAT=hat(134,70,1.15,22)
E='#0b1117';C='#fbeccb'
def static_svg(bg=None,pad=0,W=256):
    vb=f'{-pad} {-pad} {W+2*pad} {W+2*pad}'
    s=f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}" width="{W}" height="{W}">'
    s+=f'<defs><clipPath id="pk"><path d="{PATH}"/></clipPath></defs>'
    if bg:s+=f'<rect x="{-pad}" y="{-pad}" width="{W+2*pad}" height="{W+2*pad}" fill="{bg}"/>'
    s+=f'<g transform="{T}"><g clip-path="url(#pk)">{FAC}</g>{faceX("smile")}</g>{HAT}</svg>'
    return s
open('brand/akkoord-logo.svg','w').write(static_svg())
open('brand/favicon.svg','w').write(static_svg())
open('brand/akkoord-logo-tile.svg','w').write(static_svg(bg='#fff7ec',pad=28))
# animatable: ids for parts
eyes=''.join(f'<g class="eye"><circle cx="{ex}" cy="112" r="15" fill="{E}"/><circle cx="{ex+5}" cy="106" r="4" fill="{C}"/></g>' for ex in (98,158))
happy=''.join(f'<path d="M{ex-14} 116 q14 -16 28 0" stroke="{E}" stroke-width="6" stroke-linecap="round" fill="none"/>' for ex in (98,158))
wink=f'<g class="eye"><circle cx="98" cy="112" r="15" fill="{E}"/><circle cx="103" cy="106" r="4" fill="{C}"/></g><path d="M144 114 q14 -12 28 0" stroke="{E}" stroke-width="6" stroke-linecap="round" fill="none"/>'
anim=(f'<svg part="svg" viewBox="0 0 256 256" role="img" aria-label="Akkoord"><defs><clipPath id="pk"><path d="{PATH}"/></clipPath></defs>'
 f'<g id="body"><g transform="{T}"><g clip-path="url(#pk)">{FAC}</g>'
 f'<g id="cheeks" opacity="0"><ellipse cx="78" cy="140" rx="10" ry="6" fill="#e8563a" opacity=".45"/><ellipse cx="178" cy="140" rx="10" ry="6" fill="#e8563a" opacity=".45"/></g>'
 f'<g id="look"><g id="eyes">{eyes}</g><g id="happy">{happy}</g><g id="wink">{wink}</g></g>'
 f'<path id="smile" d="M110 134 h36 a18 18 0 0 1 -36 0 z" fill="{E}"/>'
 f'<path id="frown" d="M112 150 q16 -14 32 0" stroke="{E}" stroke-width="6" stroke-linecap="round" fill="none"/>'
 f'<g id="o"><ellipse cx="128" cy="146" rx="12" ry="15" fill="{E}"/><ellipse cx="128" cy="153" rx="7" ry="5" fill="#c2453a"/></g>'
 f'</g><g id="note">{HAT}</g></g></svg>')
open('anim.svg','w').write(anim)
