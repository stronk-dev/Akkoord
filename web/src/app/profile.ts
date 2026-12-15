// "Mijn profiel" in the inspector: name, picture and roles. Opened from the
// header (your name) and from Band. Only your own profile can be changed.

import { $, esc, api, app, emit, toast, inspector, inspectorOpen, clientId, mascot } from './core.ts';
import { icon } from './icons.ts';
import { avatar, rememberAvatars } from './avatar.ts';
import { SUGGESTED_ROLES } from './quorum.ts';

const SIDE = 256; // stored avatar size (px, square)
const TYPES = ['image/png', 'image/jpeg', 'image/webp'];
let bandRoles: string[] = []; // roles others in the band use, offered as chips
let open = false;

export async function openProfile() {
  if (!app.me) return;
  const b = inspector('Mijn profiel', () => { open = false });
  open = true;
  // The inspector body is shared: replace whatever handlers the last panel set.
  b.onclick = click; b.onchange = change; b.onsubmit = submit; b.oninput = null;
  draw();
  const [me, ms] = await Promise.all([api('GET', '/api/me'), api<{ id: number; avatar?: number; roles?: string[] }[]>('GET', '/api/members')]);
  if (me.ok && app.me && me.j.id === app.me.id) app.me = { ...app.me, ...me.j };
  if (ms.ok) { rememberAvatars(ms.j as any); bandRoles = [...new Set(ms.j.flatMap(m => m.roles ?? []))] }
  if (open) draw();
}

const roles = () => app.me?.roles ?? [];
function draw() {
  const me = app.me;
  if (!me || !open || !inspectorOpen()) return;
  const all = [...new Set([...SUGGESTED_ROLES, ...bandRoles, ...roles()])];
  $('inspB').innerHTML = `<div class="prof">
    <div class="prhead">${avatar(me, 88, 'prav')}<div class="row">
      <button class="sm" data-p="pick">${icon('upload')} ${me.avatar ? 'Andere foto' : 'Foto kiezen'}</button>
      ${me.avatar ? `<button class="sm" data-p="rmav" data-tip="Terug naar je initialen">Foto weghalen</button>` : ''}
      <input type="file" id="prFile" accept="${TYPES.join(',')}" hidden></div>
      <p class="small">PNG, JPEG of WebP. Wordt vierkant verkleind tot ${SIDE}×${SIDE} voor het verstuurd wordt. Zonder foto tonen we je initialen.</p></div>
    <label class="small" for="prName">Naam</label><input id="prName" maxlength="40" value="${esc(me.name)}">
    <h3>Mijn rollen</h3>
    <p class="small">Wat speel jij? Daarmee ziet de band in de planner of elke vereiste rol gedekt is.</p>
    <span class="chips">${all.map(r => `<button class="sm ${roles().includes(r) ? 'on' : ''}" data-prole="${esc(r)}" aria-pressed="${roles().includes(r)}">${esc(r)}</button>`).join('')}</span>
    <form id="prRoleAdd" class="row"><input id="prRoleNew" maxlength="30" placeholder="Andere rol…" aria-label="Andere rol toevoegen"><button class="sm" aria-label="Rol toevoegen" data-tip="Rol toevoegen aan jouw rollen">${icon('plus')}</button></form>
  </div>`;
}

async function saveRoles(next: string[]) {
  const r = await api<{ roles: string[] }>('PUT', '/api/planner/roles', { roles: next });
  if (!r.ok || !app.me) { toast('Opslaan lukte niet.', 5000, 'shake'); return }
  app.me = { ...app.me, roles: r.j.roles };
  draw(); emit('profile');
}

/** Center-crop and downscale to SIDE×SIDE; WebP where the browser can, else JPEG. */
async function shrink(f: Blob): Promise<Blob> {
  const bmp = await createImageBitmap(f);
  const s = Math.min(bmp.width, bmp.height);
  const c = document.createElement('canvas');
  c.width = c.height = SIDE;
  const g = c.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  const draw = () => g.drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, SIDE, SIDE);
  draw();
  const blob = (type: string) => new Promise<Blob | null>(res => c.toBlob(res, type, 0.86));
  let out = await blob('image/webp');
  if (!out || out.type !== 'image/webp') { g.fillStyle = '#fff'; g.fillRect(0, 0, SIDE, SIDE); draw(); out = await blob('image/jpeg') }
  bmp.close();
  if (!out) throw new Error('encode');
  return out;
}

async function upload(f: File) {
  const me = app.me;
  if (!me) return;
  if (!f.type.startsWith('image/')) { toast('Dat is geen afbeelding.', 5000, 'shake'); return }
  if (f.size > 25 << 20) { toast('Die foto is te groot (max. 25 MB).', 5000, 'shake'); return }
  let img: Blob;
  try { img = await shrink(f) } catch { toast('Deze afbeelding kan de browser niet lezen. Probeer PNG of JPEG.', 6000, 'shake'); return }
  const r = await fetch(`/api/members/${me.id}/avatar`, {
    method: 'PUT', credentials: 'same-origin', body: img,
    headers: { 'Content-Type': img.type, 'X-Akkoord': '1', 'X-Akkoord-Client': clientId },
  }).catch(() => null);
  if (!r?.ok) { toast(r?.status === 413 ? 'Die foto is te groot.' : 'Foto opslaan lukte niet. Ben je online?', 5000, 'shake'); return }
  const j = await r.json();
  if (app.me?.id !== me.id) return;
  app.me = { ...app.me, avatar: j.avatar };
  rememberAvatars([app.me]);
  draw(); emit('profile');
  toast('Foto opgeslagen.', 3000); mascot('nod');
}

async function click(e: MouseEvent) {
  const t = e.target as HTMLElement;
  const role = t.closest<HTMLElement>('[data-prole]')?.dataset.prole;
  if (role) { const mine = roles(); saveRoles(mine.includes(role) ? mine.filter(r => r !== role) : [...mine, role]); return }
  const a = t.closest<HTMLElement>('[data-p]')?.dataset.p;
  if (a === 'pick') $<HTMLInputElement>('prFile').click();
  if (a === 'rmav' && app.me) {
    const r = await api('DELETE', `/api/members/${app.me.id}/avatar`);
    if (!r.ok) { toast('Weghalen lukte niet.', 5000, 'shake'); return }
    app.me = { ...app.me, avatar: 0 };
    rememberAvatars([app.me]);
    draw(); emit('profile');
  }
}

async function change(e: Event) {
  const t = e.target as HTMLInputElement;
  if (t.id === 'prFile') { const f = t.files?.[0]; t.value = ''; if (f) await upload(f); return }
  if (t.id === 'prName') {
    const r = await api('PATCH', '/api/me', { name: t.value });
    if (r.ok) { app.me = { ...app.me!, ...r.j }; emit('me'); toast('Naam opgeslagen.') } else toast('Naam opslaan lukte niet.');
  }
}

function submit(e: SubmitEvent) {
  const f = e.target as HTMLFormElement;
  if (f.id !== 'prRoleAdd') return;
  e.preventDefault();
  const v = $<HTMLInputElement>('prRoleNew').value.trim().toLowerCase();
  if (v && !roles().includes(v)) saveRoles([...roles(), v]);
}
