import { t as uiText, uiAttribute } from './i18n.ts';
// Jij in {band} (Ik → Instellingen, /ik/profiel; UX §4ad): your name,
// picture, roles and what you bring, as your bandmates see you in this band.
// Rows in the Instellingen pattern (settingsui.ts); each Wijzigen unfolds its
// editor. Only your own profile can be changed. The picture pipeline (shrink +
// upload) is shared with the band logo.

import { $, esc, api, app, emit, toast, clientId, mascot, nav, owner, band, tier, may, setBandInstrument } from './core.ts';
import { icon } from './icons.ts';
import { avatar, rememberAvatars } from './avatar.ts';
import { SUGGESTED_ROLES } from './quorum.ts';
import { normRole } from './lineuppure.ts';
import { takePhoto, captureInput, takeButton } from './camera.ts';
import { showBrings } from './needs.ts';
import { roleIcon } from './roleicon.ts';
import { row, setOpen } from './settingsui.ts';
import { t } from './i18n.ts';
import { normIban } from './ibanpure.ts';
import { carryRowHtml, loadCarry, carryChange } from './carry.ts';

export const SIDE = 256; // stored picture size (px, square)
export const TYPES = ['image/png', 'image/jpeg', 'image/webp'];
let writingRoles=false, profileRequest=0;
let bandRoles: string[] = []; // roles others in the band use, offered as chips

/** Open Jij in {band} (kept for callers such as the planner's "aanpassen in profiel"). */
export function openProfile() { nav('/ik/profiel') }

/** The rows of Jij in {band}: unfolded when the person came to edit them (/ik/profiel). */
export const JIJ_ROWS = ['jij-name', 'jij-photo', 'jij-roles', 'jij-brings', 'jij-iban'];
/** A link to one row (/ik/profiel#prRoles, Begin hier's Kies je rollen; #prBrings) opens only that one, so its
 *  controls are on the first screen (J40); /ik/profiel alone opens them all. */
const ROW_OF: Record<string, string> = { '#prRoles': 'jij-roles', '#prBrings': 'jij-brings', '#prIban': 'jij-iban' };
export function unfoldProfile(hash = '') { const only = ROW_OF[hash]; for (const id of JIJ_ROWS) setOpen(id, !only || id === only) }

/** Called by ik.ts when Instellingen shows the group Jij in {band}. */
export async function showProfile() {
  const request=++profileRequest, member=app.me?.id;
  draw();
  if (!app.me) return;
  // The band's member list only for who is in it: a former member or someone waiting has no roles to pick from.
  const inBand = tier() === 'lid' || tier() === 'invaller' || tier() === 'aanhang';
  const [me, ms, rek] = await Promise.all([api('GET', '/api/me'), inBand ? api<{ id: number; avatar?: number; roles?: string[] }[]>('GET', '/api/members') : null, api<MyIban>('GET', '/api/me/rekening'), loadCarry()]);
  if(request!==profileRequest||member!==app.me?.id||writingRoles)return;
  myIban = rek.ok ? rek.j : null;
  // In place: the other groups of Instellingen compare app.me by identity while they load (account.ts).
  if (me.ok && app.me && me.j.id === app.me.id) Object.assign(app.me, me.j);
  if (ms?.ok) { rememberAvatars(ms.j as any); bandRoles = [...new Set(ms.j.flatMap(m => m.roles ?? []))] }
  draw();
  if(document.getElementById('prBrings'))void showBrings($('prBrings'));
}

/** The own account number (E53): account-wide, shown only to whoever owes you. null: not loaded (offline). */
interface MyIban { iban: string; name: string; at?: number }
let myIban: MyIban | null = null, savingIban = false;

const roles = () => app.me?.roles ?? [];
type MeT = NonNullable<typeof app.me>;
const plays = () => may('beheer') || tier() === 'invaller' && may('bezetting'); // a coach plays no part (DESIGN §10.2 "Coach")

/** "Vast: bas · Soms: zang": the roles row's value. */
function rolesValue(me: MeT): string {
  const usual = me.usual ?? [], some = (me.roles ?? []).filter(r => !usual.includes(r));
  return [usual.length ? `${t('set.rolesUsual')}: ${usual.map(esc).join(', ')}` : '', some.length ? `${t('set.rolesSome')}: ${some.map(esc).join(', ')}` : ''].filter(Boolean).join(' · ') || t('set.rolesNone');
}

function draw() {
  const me = app.me, root = document.getElementById('ikProfile');
  if (!root || !me) return;
  if (root.querySelector('#prName') && root.querySelector('#prName:focus, #prRoleNew:focus, #prIbanNr:focus, #prIbanName:focus')) {
    // Keep the field being typed in; refresh the rest.
    root.querySelector('.prhead')!.outerHTML = head(me); fillRoles(me);
    const v = root.querySelector('[data-row="jij-roles"] .srv'); if (v) v.innerHTML = rolesValue(me);
    return;
  }
  const others = (me.bands ?? []).filter(b => b.slug !== band());
  root.innerHTML = row({ id: 'jij-name', label: t('set.name'), value: esc(me.name), words: uiText('uiIk.naamName'),
      editor: `<input id="prName" maxlength="40" value="${esc(me.name)}" aria-label="${esc(t('set.name'))}">` })
    + row({ id: 'jij-photo', label: t('set.photo'), value: `${avatar(me, 24)} ${me.avatar ? t('set.photoOwn') : t('set.photoInitials')}`, words: 'foto avatar camera', editor: head(me) })
    + (plays() ? row({ id: 'jij-roles', label: t('set.roles'), value: rolesValue(me), words: uiText('uiIk.rollenInstrumentenVastSomsZang'), attrs: 'id="jijRoles"',
        editor: `<p class="small">${uiText('uiBeheer.alleen')} <b>${uiText('uiIk.vast2')}</b> ${uiText('uiIk.teltAutomatischMeeInBezetting')} <b>${uiText('uiIk.soms2')}</b> ${uiText('uiIk.kunJePerLiedjeSet')}</p>
        <div id="prRoles" data-tour="rollen"></div>
        <form id="prRoleAdd" class="row"><input id="prRoleNew" maxlength="30" placeholder="${uiAttribute('uiIk.andereRol')}" aria-label="${uiAttribute('uiIk.andereRolToevoegen')}" required><button class="sm" type="submit" value="usual">${uiText('uiIk.vast')}</button><button class="sm" type="submit" value="sometimes">${uiText('uiIk.soms')}</button></form>` })
      + row({ id: 'jij-brings', label: t('set.brings'), words: 'meenemen spullen versterker', editor: '<div id="prBrings"></div>' }) : '')
    + row({ id: 'jij-iban', label: t('iban.row'), scope: 'account', /* one IBAN for all your bands (E53), M58 */ valueId: 'prIbanVal', value: ibanValue(), words: t('iban.rowWords'), editor: ibanEditor() })
    + carryRowHtml()
    + (tier() === 'invaller' && !may('bezetting') ? `<p class="small" id="prRolesCoach">${uiText('coach.noRoles')}</p>` : '')
    + (others.length ? `<p class="small">${t('set.otherBands', { bands: others.map(b => esc(b.name)).join(', ') })} ${others.map(b => `<a href="/b/${esc(b.slug)}/ik/instellingen#jij" data-band-link>${t('set.toBand', { band: esc(b.name) })}</a>`).join(' · ')}</p>` : '');
  if (plays()) fillRoles(me);
}
function ibanValue() {
  if (!myIban) return '';
  return myIban.iban ? `<code>${esc(myIban.iban)}</code>${myIban.name ? ' · ' + esc(myIban.name) : ''}` : esc(t('iban.rowNone'));
}
function ibanEditor() {
  const v = myIban;
  return `<form id="prIban" class="prIban" novalidate>
    <p class="small">${t('iban.intro')}</p>
    <label class="field" for="prIbanNr">${t('iban.label')}</label>
    <input id="prIbanNr" name="iban" value="${esc(v?.iban ?? '')}" maxlength="42" autocomplete="off" autocapitalize="characters" spellcheck="false" autocorrect="off" placeholder="NL00 BANK 0123 4567 89" aria-describedby="prIbanMsg"${v ? '' : ' disabled'}>
    <span id="prIbanMsg" class="small" aria-live="polite"></span>
    <label class="field" for="prIbanName">${t('iban.holderLabel')}</label>
    <input id="prIbanName" name="name" value="${esc(v?.name ?? '')}" maxlength="70" autocomplete="name"${v ? '' : ' disabled'}>
    <p class="small">${t('iban.holderHint')}</p>
    <div class="row"><button class="pri sm" id="prIbanSave"${v ? '' : ' disabled'}>${t('iban.save')}</button>${v?.iban ? `<button type="button" class="sm" data-p="ibanrm">${t('iban.remove')}</button>` : ''}</div>
    ${v ? '' : `<p class="small">${t('firstday.load')}</p>`}
  </form>`;
}
/** As the person types: say whether the number checks out (only once it is long enough to judge). */
function ibanInput() {
  const nr = document.getElementById('prIbanNr') as HTMLInputElement | null, msg = document.getElementById('prIbanMsg');
  if (!nr || !msg) return;
  const raw = nr.value.replace(/\s/g, '');
  const ok = !raw || !!normIban(raw);
  nr.setAttribute('aria-invalid', String(!ok && raw.length >= 15));
  msg.textContent = !raw ? '' : ok ? t('iban.good') : raw.length >= 15 ? t('iban.bad') : '';
}
async function saveIban(remove: boolean) {
  const nr = document.getElementById('prIbanNr') as HTMLInputElement | null, nm = document.getElementById('prIbanName') as HTMLInputElement | null;
  if (!nr || !nm || savingIban) return;
  const iban = remove ? '' : nr.value.trim();
  if (iban && !normIban(iban)) { nr.setAttribute('aria-invalid', 'true'); $('prIbanMsg').textContent = t('iban.bad'); nr.focus(); return }
  savingIban = true;
  const btns = document.querySelectorAll<HTMLButtonElement>('#prIban button');
  btns.forEach(b => b.disabled = true);
  const r = await api<MyIban>('PUT', '/api/me/rekening', { iban, name: remove ? '' : nm.value });
  savingIban = false;
  btns.forEach(b => b.disabled = false);
  if (r.status === 400) { $('prIbanMsg').textContent = t('iban.bad'); nr.focus(); return }
  if (!r.ok) { toast(t('iban.failed'), 5000, 'shake'); return }
  myIban = r.j;
  (document.activeElement as HTMLElement | null)?.blur();
  draw();
  setOpen('jij-iban', false);
  toast(t(iban ? 'iban.saved' : 'iban.removed'), 3000, 'nod');
}

function fillRoles(me: MeT) {
  if (!document.getElementById('prRoles')) return;
  const all = [...new Set([...SUGGESTED_ROLES,"tweede stem",...(me.roles??[]),...bandRoles])];
  const main=me.usual??roles();
  const options=[['off',uiText('live.none')],['sometimes',t('set.rolesSome')],['usual',uiText('uiIk.vast2')]];
  $('prRoles').innerHTML =
    all.map((r,i)=>{
      const state=main.includes(r)?'usual':roles().includes(r)?'sometimes':'off';
      return `<div class="prRole" data-role-state="${state}"><span id="prLabel${i}">${roleIcon(r)}${esc(r==='zang'?uiText('uiIk.zangEigenPartij'):r==='tweede stem'?uiText('uiIk.backingZingtMee'):r)}</span>
        <div class="seg" role="group" aria-labelledby="prLabel${i}">${options.map(([value,text])=>`<button type="button" class="sm ${value===state?'on':''}" data-choice="${value}" data-instrument="${esc(r)}" ${value==='usual'?`data-prole="${esc(r)}"`:''} aria-pressed="${value===state}">${text}</button>`).join('')}</div></div>`;
    }).join('');
}
function head(me: MeT) {
  return `<div class="prhead">${avatar(me, 96, 'prav')}<div class="row">
      <button class="sm" data-p="pick">${icon('upload')} ${me.avatar ? uiText('uiIk.andereFoto') : uiText('uiOpnames.fotoKiezen')}</button>
      ${takeButton(`data-p="take" data-tip="${uiAttribute('uiBand.metDeCameraVanDit')}"`)}
      ${me.avatar ? `<button class="sm" data-p="rmav" data-tip="${uiAttribute('uiIk.terugNaarJeInitialen')}">${uiText('uiIk.fotoWeghalen')}</button>` : ''}
      <input type="file" id="prFile" accept="${TYPES.join(',')}" hidden>${captureInput('prCam', 'user')}</div>
      <p class="small">${uiText('uiIk.pngJPEGOfWebPOf')} ${SIDE}×${SIDE} ${uiText('uiIk.voorHetVerstuurdWordtZonder')}</p></div>`;
}

interface RoleSettings { roles:string[]; usual:string[] }
async function saveRoles(role:string, choice:string) {
  const me=app.me;
  if (!me || writingRoles) return;
  const before=roles(), usual=me.usual??before;
  const next=before.filter(x=>x!==role), fixed=usual.filter(x=>x!==role);
  if(role&&choice!=='off')next.push(role);
  if(role&&choice==='usual')fixed.push(role);
  if(next.length>12){toast(uiText('uiIk.jeKuntMaximaal12Rollen'));return}
  writingRoles=true;
  ++profileRequest;
  const box=$('prRoles');
  box.setAttribute('aria-busy','true');
  const controls=document.querySelectorAll<HTMLButtonElement>('#prRoles button,#prRoleAdd button');
  controls.forEach(b=>b.disabled=true);
  const r=await api<RoleSettings & {current?:RoleSettings}>('PUT','/api/planner/roles',{
    roles:next,usual:fixed,base_roles:before,base_usual:usual
  });
  writingRoles=false;
  box.removeAttribute('aria-busy');
  controls.forEach(b=>b.disabled=false);
  if(!app.me||app.me.id!==me.id)return;
  const saved=r.ok?r.j:r.status===409?r.j?.current:undefined;
  if(!saved){
    toast(uiText('uiIk.jeRollenZijnNietOpgeslagen'),5000,'shake');return;
  }
  app.me={...app.me,roles:saved.roles,usual:saved.usual};
  setBandInstrument(app.me.instrument ?? ''); // the grips (and Grepen → Instrument) follow the usual roles at once (P0-30)
  if(!r.ok)toast(uiText('uiIk.jeRollenZijnEldersGewijzigd'),6000,'shake');
  else if(normRole($<HTMLInputElement>('prRoleNew')?.value??'')===role||!saved.roles.includes(role))$<HTMLInputElement>('prRoleNew')&&($<HTMLInputElement>('prRoleNew').value='');
  if(box.isConnected&&$('vIk').classList.contains('active')){
    fillRoles(app.me);
    const v=document.querySelector('[data-row="jij-roles"] .srv'); if(v) v.innerHTML=rolesValue(app.me);
    const group=[...box.querySelectorAll<HTMLButtonElement>('[data-instrument]')].find(el=>el.dataset.instrument===role&&el.getAttribute('aria-pressed')==='true');
    group?.focus({preventScroll:true});
  }
  emit('profile');
  if(document.getElementById('prBrings'))void showBrings($('prBrings'));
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
  if (!f.type.startsWith('image/')) { toast(uiText('uiBand.datIsGeenAfbeelding'), 5000, 'shake'); return null }
  if (f.size > 25 << 20) { toast(uiText('uiBand.fotoTeGroot'), 5000, 'shake'); return null }
  let img: Blob;
  try { img = await shrink(f) } catch { toast(uiText('uiIk.dezeAfbeeldingKanDeBrowser'), 6000, 'shake'); return null }
  // X-Akkoord-Owner names this tab's member, like api(): the band comes from
  // the tab's path, and a tab whose account changed meanwhile is refused.
  const who = owner();
  const r = await fetch(path, {
    method: 'PUT', credentials: 'same-origin', body: img,
    headers: { 'Content-Type': img.type, 'X-Akkoord': '1', 'X-Akkoord-Client': clientId, ...(who ? { 'X-Akkoord-Owner': who } : {}) },
  }).catch(() => null);
  if (r?.status === 401 || who !== owner()) { toast(uiText('uiIk.jeBentInDitTabblad'), 6000, 'shake'); return null }
  if (!r?.ok) { toast(r?.status === 413 ? uiText('uiBand.dieFotoIsTeGroot') : uiText('uiBand.fotoOpslaanLukteNietBen'), 5000, 'shake'); return null }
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
  const choice=t.closest<HTMLElement>('[data-choice]');
  if (choice) {
    if(choice.getAttribute('aria-pressed')!=='true')void saveRoles(choice.dataset.instrument!,choice.dataset.choice!);
    return;
  }
  const a = t.closest<HTMLElement>('[data-p]')?.dataset.p;
  if (a === 'ibanrm') { void saveIban(true); return }
  if (a === 'pick') $<HTMLInputElement>('prFile').click();
  if (a === 'take') takePhoto({ input: $<HTMLInputElement>('prCam'), facing: 'user', title: uiText('uiOpnames.fotoMaken'), done: upload, pick: () => $<HTMLInputElement>('prFile').click() });
  if (a === 'rmav' && app.me) {
    const r = await api('DELETE', `/api/members/${app.me.id}/avatar`);
    if (!r.ok) { toast(uiText('uiIk.weghalenLukteNiet'), 5000, 'shake'); return }
    app.me = { ...app.me, avatar: 0 };
    rememberAvatars([app.me]);
    draw(); emit('profile');
  }
}

async function change(e: Event) {
  const t = e.target as HTMLInputElement;
  if (t.id === 'prFile' || t.id === 'prCam') { const f = t.files?.[0]; t.value = ''; if (f) await upload(f); return }
  if (await carryChange(t)) return;
  if (t.id === 'prName') {
    const r = await api('PATCH', '/api/me', { name: t.value });
    if (r.ok) { app.me = { ...app.me!, ...r.j }; emit('me'); toast(uiText('uiIk.naamOpgeslagen')) } else toast(uiText('uiIk.naamOpslaanLukteNiet'));
  }
}

function submit(e: SubmitEvent) {
  const f = e.target as HTMLFormElement;
  if (f.id === 'prIban') { e.preventDefault(); void saveIban(false); return }
  if (f.id !== 'prRoleAdd') return;
  e.preventDefault();
  const v = normRole($<HTMLInputElement>('prRoleNew').value); // "Drummer" is drums, as in the band's roles (J49)
  if(v) void saveRoles(v,(e.submitter as HTMLButtonElement)?.value||'sometimes');
}

/** Events on the settings page (ik.ts): the rows are redrawn inside it. */
export function initProfile(root: HTMLElement) {
  root.addEventListener('click', click);
  root.addEventListener('change', change);
  root.addEventListener('submit', submit);
  root.addEventListener('input', e => { if ((e.target as HTMLElement).id === 'prIbanNr') ibanInput() });
}
