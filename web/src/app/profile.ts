// Ik → Mijn profiel (/ik): name, picture and roles. A page of its own, opened
// from the menu behind your picture in the header. Only your own profile can
// be changed. The picture pipeline (shrink + upload) is shared with the band logo.

import { $, esc, api, app, emit, toast, clientId, mascot, nav } from './core.ts';
import { icon } from './icons.ts';
import { avatar, rememberAvatars } from './avatar.ts';
import { SUGGESTED_ROLES } from './quorum.ts';
import { takePhoto, captureInput, takeButton } from './camera.ts';

export const SIDE = 256; // stored picture size (px, square)
export const TYPES = ['image/png', 'image/jpeg', 'image/webp'];
let bandRoles: string[] = []; // roles others in the band use, offered as chips

/** Open Mijn profiel (kept for callers such as the planner's "aanpassen in profiel"). */
export function openProfile() { nav('/ik') }

/** Called by ik.ts when /ik is shown. */
export async function showProfile() {
  draw();
  if (!app.me) return;
  const [me, ms] = await Promise.all([api('GET', '/api/me'), api<{ id: number; avatar?: number; roles?: string[] }[]>('GET', '/api/members')]);
  if (me.ok && app.me && me.j.id === app.me.id) app.me = { ...app.me, ...me.j };
  if (ms.ok) { rememberAvatars(ms.j as any); bandRoles = [...new Set(ms.j.flatMap(m => m.roles ?? []))] }
  draw();
}

const roles = () => app.me?.roles ?? [];
type MeT = NonNullable<typeof app.me>;

function draw() {
  const me = app.me, root = $('ikProfile');
  if (!me) {
    root.innerHTML = `<h2>Mijn profiel</h2><p>Je bent niet aangemeld bij een band. Je profiel (naam, foto, rollen) hoort bij je bandaccount.</p>
      <p class="row"><a class="btn" href="/band">Naar Band</a><a class="btn" href="/ik/account">Account herstellen</a></p>`;
    return;
  }
  if (root.querySelector('#prName') && root.querySelector('#prName:focus, #prRoleNew:focus')) {
    // Keep the field being typed in; refresh the rest.
    root.querySelector('.prhead')!.outerHTML = head(me); fillRoles(me); return;
  }
  root.innerHTML = `<h2>Mijn profiel</h2><p class="small">Zo zien je bandleden je: in de ledenlijst, de planner, bij aantekeningen en wie er meekijkt.</p><div class="prof">
    ${head(me)}
    <label class="small" for="prName">Naam</label><input id="prName" maxlength="40" value="${esc(me.name)}">
    <div class="fullonly"><h3>Mijn rollen</h3>
    <p class="small">Wat speel jij? Daarmee ziet de band in de planner of elke vereiste rol gedekt is.</p>
    <span class="chips" id="prRoles"></span>
    <form id="prRoleAdd" class="row"><input id="prRoleNew" maxlength="30" placeholder="Andere rol…" aria-label="Andere rol toevoegen"><button class="sm" aria-label="Rol toevoegen" data-tip="Rol toevoegen aan jouw rollen">${icon('plus')}</button></form></div>
  </div>`;
  fillRoles(me);
}
function fillRoles(me: MeT) {
  const all = [...new Set([...SUGGESTED_ROLES, ...bandRoles, ...(me.roles ?? [])])];
  $('prRoles').innerHTML = all.map(r => `<button class="sm ${roles().includes(r) ? 'on' : ''}" data-prole="${esc(r)}" aria-pressed="${roles().includes(r)}">${esc(r)}</button>`).join('');
}
function head(me: MeT) {
  return `<div class="prhead">${avatar(me, 96, 'prav')}<div class="row">
      <button class="sm" data-p="pick">${icon('upload')} ${me.avatar ? 'Andere foto' : 'Foto kiezen'}</button>
      ${takeButton('data-p="take" data-tip="Met de camera van dit apparaat"')}
      ${me.avatar ? `<button class="sm" data-p="rmav" data-tip="Terug naar je initialen">Foto weghalen</button>` : ''}
      <input type="file" id="prFile" accept="${TYPES.join(',')}" hidden>${captureInput('prCam', 'user')}</div>
      <p class="small">PNG, JPEG of WebP, of een foto met de camera. Wordt vierkant verkleind tot ${SIDE}×${SIDE} voor het verstuurd wordt. Zonder foto tonen we je initialen.</p></div>`;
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
  const paint = () => g.drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, SIDE, SIDE);
  paint();
  const blob = (type: string) => new Promise<Blob | null>(res => c.toBlob(res, type, 0.86));
  let out = await blob('image/webp');
  if (!out || out.type !== 'image/webp') { g.fillStyle = '#fff'; g.fillRect(0, 0, SIDE, SIDE); paint(); out = await blob('image/jpeg') }
  bmp.close();
  if (!out) throw new Error('encode');
  return out;
}

/** Shrink a picked image and PUT it to path. Returns the JSON reply, or null after a toast. */
export async function uploadPicture(f: File, path: string): Promise<any | null> {
  if (!f.type.startsWith('image/')) { toast('Dat is geen afbeelding.', 5000, 'shake'); return null }
  if (f.size > 25 << 20) { toast('Die foto is te groot (max. 25 MB).', 5000, 'shake'); return null }
  let img: Blob;
  try { img = await shrink(f) } catch { toast('Deze afbeelding kan de browser niet lezen. Probeer PNG of JPEG.', 6000, 'shake'); return null }
  const r = await fetch(path, {
    method: 'PUT', credentials: 'same-origin', body: img,
    headers: { 'Content-Type': img.type, 'X-Akkoord': '1', 'X-Akkoord-Client': clientId },
  }).catch(() => null);
  if (!r?.ok) { toast(r?.status === 413 ? 'Die foto is te groot.' : 'Foto opslaan lukte niet. Ben je online?', 5000, 'shake'); return null }
  return r.json();
}

async function upload(f: File) {
  const me = app.me;
  if (!me) return;
  const j = await uploadPicture(f, `/api/members/${me.id}/avatar`);
  if (!j || app.me?.id !== me.id) return;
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
  if (a === 'take') takePhoto({ input: $<HTMLInputElement>('prCam'), facing: 'user', title: 'Foto maken', done: upload, pick: () => $<HTMLInputElement>('prFile').click() });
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
  if (t.id === 'prFile' || t.id === 'prCam') { const f = t.files?.[0]; t.value = ''; if (f) await upload(f); return }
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

export function initProfile() {
  const root = $('ikProfile');
  root.addEventListener('click', click);
  root.addEventListener('change', change);
  root.addEventListener('submit', submit);
}
