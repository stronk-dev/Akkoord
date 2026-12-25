// Encryption of originals away from this server (W90, DESIGN §9
// "Encryption at rest"): with an S3 bucket configured, Beheer → Machines →
// Opslag van opnames shows Versleuteling *Aan* with what that means for
// the provider. A recording placed only on S3 lands in the bucket sealed
// (AKVLT001 with a key id, no readable audio) and plays back unchanged.
// The admin switches it off with two taps: the line says new originals go
// readable to the provider, config.json keeps the choice, the next
// recording is stored in plaintext and both still play; the count says
// 1 versleuteld · 1 niet versleuteld. On again reuses the key and the
// line names the one plain file that stays. No response carries a key.
// 1440 and 390 px, light and dark.
// usage: node test/e2e/seal.mjs <baseURL> <setup invite> <akkoord binary> <db>   (see run.sh)
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { page, check, finish, sleep } from './cdp.mjs';
const [base, invite, bin, db] = process.argv.slice(2);
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', db, q], { encoding: 'utf8' }).trim();
const admin = (...args) => execFileSync(bin, ['admin', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const bucket = join(db + '.s3', 'akkoord', 'originals');
const storage = join(dirname(db), 'storage', 's3'); // the bucket's own key set (M65)
const box = '#admStorage [data-seal]';
const SHOTS = process.env.E2E_SHOTS;

const upload = (p, name) => p.ev(`const rate=8000,n=rate*3,b=new Uint8Array(44+n*2),v=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
  tag(0,'RIFF');v.setUint32(4,36+n*2,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
  v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,n*2,true);
  for(let i=0;i<n;i++)v.setInt16(44+i*2,Math.round(6000*Math.sin(2*Math.PI*330*i/rate)),true);
  let r=await (await fetch('/api/recordings',{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({name:'${name}',day:'2026-12-20',part:'avond',size:b.length,type:'audio/wav'})})).json();
  await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
  r=await (await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}})).json();
  const sum=[...new Uint8Array(await crypto.subtle.digest('SHA-256',b))].map(x=>x.toString(16).padStart(2,'0')).join('');
  return {id:r.id,ext:r.ext,sum,size:b.length}`);

// Waits until the recording's only copy is on S3 and returns its object.
const onS3 = async id => {
  for (let i = 0; i < 120; i++) {
    const row = sql(`SELECT object_key||'|'||local_ok||'|'||s3_ok FROM recording_copies WHERE recording_id=${id}`);
    const [key, local, remote] = row.split('|');
    if (key && local === '0' && remote === '1') return readFileSync(join(bucket, key));
    await sleep(250);
  }
  return null;
};
const keyId = obj => obj && obj.length >= 160 && obj.subarray(0, 8).toString() === 'AKVLT001' ? obj.subarray(16, 64).toString().replace(/\0+$/, '') : null;
const plays = (p, r) => p.ev(`const res=await fetch('/api/recordings/${r.id}/audio');const b=new Uint8Array(await res.arrayBuffer());
  const sum=[...new Uint8Array(await crypto.subtle.digest('SHA-256',b))].map(x=>x.toString(16).padStart(2,'0')).join('');
  const part=await fetch('/api/recordings/${r.id}/audio',{headers:{Range:'bytes=44-99'}});
  return res.ok&&sum==='${r.sum}'&&part.status===206&&(await part.arrayBuffer()).byteLength===56`);
const keyFiles = () => readdirSync(join(storage, 'keys')).filter(f => f.endsWith('.key'));
const noKeys = body => keyFiles().every(f => { const k = readFileSync(join(storage, 'keys', f)); const id = f.replace(/\.key$/, '');
  return !body.includes(k.toString('hex')) && !body.includes(k.toString('base64')) && (id === 'integrity' || !body.includes(id)) });
const shots = async (p, name) => {
  for (const dark of [false, true]) for (const [w, h] of [[390, 844], [1440, 900]]) {
    await p.size(w, h);
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    await sleep(300);
    check(await p.ev(`const b=document.querySelector('${box}');if(!b)return false;b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();
      const s=b.querySelector('[data-seal-switch]').getBoundingClientRect();return r.width>0&&b.scrollWidth<=b.clientWidth+1&&s.right<=r.right+1&&s.height>=32`),
      `${name}: the block fits at ${w}px ${dark ? 'dark' : 'light'}`);
    if (SHOTS) await p.shot(`${SHOTS}/seal-${name}-${w}-${dark ? 'dark' : 'light'}.png`);
  }
  await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await p.size(1440, 900);
};

try {
  const p = await page(base);
  await p.join(invite, 'Anna');
  admin('grant', '-account', sql('SELECT min(id) FROM accounts'), '-data', db);
  check(await p.ev(`return (await fetch('/api/admin/storage',{method:'PUT',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({band:0,policy:'s3'})})).ok`), 'the server keeps originals only on S3');
  await p.go('/beheer?tab=machines');
  check(await p.until(`const b=document.querySelector('${box}');return b?.dataset.on==='1'&&b.querySelector('[data-seal-state]').textContent==='Aan'&&b.querySelector('[data-seal-line]').textContent.includes('S3-opslag')&&b.textContent.includes('alleen voor nieuwe bestanden')`, 15000),
    'Opslag van opnames: Versleuteling Aan, the provider sees only unreadable files, the switch is for new files', await p.ev(`return document.querySelector('#admStorage')?.textContent`));

  const first = await upload(p, 'Eerste');
  const sealed = await onS3(first.id);
  check(!!keyId(sealed), 'the S3 original is sealed (AKVLT001 with a key id)', sealed?.subarray(0, 16).toString('hex'));
  check(await plays(p, first), 'the sealed original plays back unchanged, ranges too');
  const before = keyFiles().length;

  await p.go('/beheer?tab=machines');
  await p.until(`return !!document.querySelector('${box} [data-seal-switch]')`, 15000);
  check(await p.until(`return document.querySelector('${box} [data-seal-count]')?.textContent.includes('1 versleuteld · 0 niet versleuteld')`, 20000),
    'the first look at a store in use counts by itself', await p.ev(`return document.querySelector('${box}')?.textContent`));
  await shots(p, 'on');
  await p.click(`${box} [data-seal-switch]`);
  check(await p.ev(`return document.querySelector('${box} [data-seal-switch]').textContent==='Echt uitzetten?'`), 'off asks for a second tap');
  await p.click(`${box} [data-seal-switch]`);
  check(await p.until(`const b=document.querySelector('${box}');return b?.dataset.on==='0'&&b.querySelector('.admpill.warn')?.textContent==='Uit'&&b.querySelector('[data-seal-line]').textContent.includes('leesbaar')`, 15000),
    'Uit: the line says new originals go readable to the provider', await p.ev(`return document.querySelector('${box}')?.textContent`));
  check(JSON.parse(readFileSync(join(storage, 'config.json'), 'utf8')).active_key === '', 'the choice is kept in the storage settings');
  check(sql(`SELECT detail FROM admin_log WHERE action='storage_encryption' ORDER BY id DESC LIMIT 1`) === 's3 off', 'the switch is in the audit log');

  const second = await upload(p, 'Tweede');
  const plain = await onS3(second.id);
  check(keyId(plain) === '', 'with encryption off the next original is stored in plaintext', plain?.subarray(0, 64).toString('hex'));
  check(await plays(p, first) && await plays(p, second), 'both originals still play');

  await p.go('/beheer?tab=machines');
  await p.until(`return !!document.querySelector('${box} [data-seal-recount]')`, 15000);
  await p.click(`${box} [data-seal-recount]`);
  check(await p.until(`return document.querySelector('${box} [data-seal-count]')?.textContent.includes('1 versleuteld · 1 niet versleuteld')`, 20000),
    'the count: 1 versleuteld · 1 niet versleuteld', await p.ev(`return document.querySelector('${box} [data-seal-count]')?.textContent`));
  await shots(p, 'off');

  await p.click(`${box} [data-seal-switch]`);
  check(await p.until(`const b=document.querySelector('${box}');return b?.dataset.on==='1'&&b.textContent.includes('1 bestand van eerder staat er onversleuteld')`, 15000),
    'on again: the one plain file that stays is named', await p.ev(`return document.querySelector('${box}')?.textContent`));
  check(keyFiles().length === before, 'switching on again reuses the key');
  const third = await upload(p, 'Derde');
  check(!!keyId(await onS3(third.id)), 'the next original is sealed again');
  const bodies = await p.ev(`return (await Promise.all(['/api/admin/storage','/api/admin/machines/overview','/api/admin/log'].map(async u=>await (await fetch(u)).text()))).join('\\n')`);
  check(noKeys(bodies), 'no admin response carries a key or key id');
  await p.go('/beheer?tab=machines');
  check(await p.until(`return document.querySelector('${box} [data-seal-count]')?.textContent.includes('2 versleuteld · 1 niet versleuteld')`, 20000),
    'a new copy on the store makes the next look count again: 2 versleuteld · 1 niet versleuteld', await p.ev(`return document.querySelector('${box} [data-seal-count]')?.textContent`));
  await shots(p, 'again');
} catch (e) {
  check(false, 'seal journey', e?.stack || String(e));
}
finish();
