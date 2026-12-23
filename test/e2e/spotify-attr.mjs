// Spotify's attribution where Akkoord shows Spotify content or plays through
// Spotify (Developer Policy II.4.1, II.5; Spotify Design Guidelines): the
// official logo, served by Akkoord itself (/brand/spotify-*.svg, never a
// CDN), the full logo at least 70 px wide or the icon at least 21 px, black
// on a light page and white on a dark one, and a link back to the item on
// Spotify that opens in a new tab and says Openen in Spotify.
//
// spotifyAttributed(page, scope, href?) returns true, or what is missing.
export function spotifyAttributed(p, scope, href = '') {
  return p.ev(`const root=document.querySelector(${JSON.stringify(scope)});if(!root)return 'no '+${JSON.stringify(scope)};
    const logo=root.querySelector('[data-sp-logo]');if(!logo)return 'no Spotify logo';
    const r=logo.getBoundingClientRect(),bg=getComputedStyle(logo).backgroundImage,kind=logo.dataset.spLogo;
    const dark=matchMedia('(prefers-color-scheme: dark)').matches&&document.documentElement.dataset.theme!=='light'||document.documentElement.dataset.theme==='dark';
    const m=/\\/brand\\/spotify-(logo|icon)-(black|white)\\.svg/.exec(bg);
    if(!m)return 'logo not self-hosted: '+bg;
    if(m[1]!==kind)return 'logo kind '+m[1]+' vs '+kind;
    if(m[2]!==(dark?'white':'black'))return 'logo colour '+m[2]+' on a '+(dark?'dark':'light')+' page';
    if(logo.getAttribute('role')!=='img'||logo.getAttribute('aria-label')!=='Spotify')return 'logo has no accessible name';
    if(kind==='logo'?r.width<70:r.width<21||r.height<21)return 'logo too small: '+r.width+'x'+r.height;
    if(r.left<-1||r.right>innerWidth+1)return 'logo off screen';
    const a=root.querySelector('a[data-sp-open]');if(!a)return 'no link back to Spotify';
    if(${JSON.stringify(href)}&&a.href!==${JSON.stringify(href)})return 'link back to '+a.href;
    if(!/^https:\\/\\/open\\.spotify\\.com\\//.test(a.href)||a.target!=='_blank'||!/noopener/.test(a.rel))return 'link back '+a.href+' '+a.target+' '+a.rel;
    if(!a.textContent.includes('Openen in Spotify'))return 'link text '+a.textContent;
    const q=a.getBoundingClientRect();if(q.width===0||q.left<-1||q.right>innerWidth+1)return 'link back off screen';
    return true`);
}

/** The logo files answer from this server as SVG. */
export function spotifyLogosServed(p) {
  return p.ev(`for(const f of ['logo-black','logo-white','icon-black','icon-white']){const r=await fetch('/brand/spotify-'+f+'.svg');
    if(!r.ok||!/svg/.test(r.headers.get('content-type')||''))return f+' '+r.status;
    const t=await r.text();if(!t.includes('<svg')||/https?:\\/\\/(?!www\\.w3\\.org)/.test(t))return f+' not a plain SVG'}
    return true`);
}
