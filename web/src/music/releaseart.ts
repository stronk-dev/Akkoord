// Extract only bounded raster artwork. Never decode the entire audio file or
// expose other metadata. Broken or unsupported tags fall back to the band art.
export async function embeddedArt(source: Blob): Promise<File | undefined> {
  const max = 10 * 1024 * 1024;
  const bytes = async (p: number, n: number) => new Uint8Array(await source.slice(p, p + n).arrayBuffer());
  const num = (a: Uint8Array, p: number, sync = false) => {
    let v = 0;
    for (let i = 0; i < 4; i++) v = v * (sync ? 128 : 256) + a[p + i];
    return v;
  };
  const tag = (a: Uint8Array, p: number) => String.fromCharCode(...a.subarray(p,p+4));
  const image = (a: Uint8Array) => {
    const type = a[0] === 255 && a[1] === 216 ? 'jpeg' : tag(a,0) === '\x89PNG' ? 'png' : tag(a,8) === 'WEBP' && tag(a,0) === 'RIFF' ? 'webp' : '';
    if (type && a.length <= max) return new File([a.slice()], 'cover.' + type, { type: 'image/' + type });
  };
  const h = await bytes(0, 12);
  if (tag(h,0).startsWith('ID3') && [3,4].includes(h[3]) && !(h[5] & 0xc0)) {
    const a = await bytes(10, Math.min(num(h,6,true), max + 1024));
    for (let p = 0; p + 10 <= a.length;) {
      const n = num(a,p+4,h[3] === 4), end = p+10+n;
      if (!n || end > a.length) break;
      if (tag(a,p) === 'APIC') {
        const mime = a.indexOf(0,p+11);
        if (mime < 0 || mime >= end) break;
        const step = [1,2].includes(a[p+10]) ? 2 : 1;
        for (let i=mime+2; i < end; i+=step) {
          if (!a[i] && (step===1 || !a[i+1])) return image(a.subarray(i+step,end));
        }
      }
      p=end;
    }
  } else if (tag(h,0) === 'fLaC') {
    for (let i=0, p=4; i<128 && p+4<=source.size; i++) {
      const b=await bytes(p,4), n=num(b,0)&0xffffff;
      if ((b[0]&127)===6 && n<=max+1024) {
        const a=await bytes(p+4,n);
        let q=8+num(a,4);
        q+=20+num(a,q);
        if (q+4+num(a,q)<=a.length) return image(a.subarray(q+4,q+4+num(a,q)));
      }
      if (b[0]&128) break;
      p+=4+n;
    }
  } else if (tag(h,4)==='ftyp') {
    // Skip mdat by its declared length, including when moov is at the end.
    let p=0, end=source.size;
    for (const kind of ['moov','udta','meta','ilst','covr','data']) {
      let found=false;
      for (let i=0;i<256 && p+8<=end;i++) {
        const a=await bytes(p,16), wide=num(a,0)===1, size=wide?num(a,8)*4294967296+num(a,12):num(a,0);
        const header=wide?16:8;
        if (size<header || p+size>end) return;
        if (tag(a,4)===kind) {
          end=p+size; p+=header+(kind==='meta'?4:kind==='data'?8:0);
          found=true; break;
        }
        p+=size;
      }
      if (!found) return;
    }
    if (end>p && end-p<=max) return image(await bytes(p,end-p));
  }
}
