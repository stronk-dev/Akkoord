import { t as uiText } from './i18n.ts';
import { api, app, actToast, nav, toast } from './core.ts';
import { songListRows } from './learngigpure.ts';
import { snapshot, type PracticePart } from '../music/workplan.ts';
import { changeWork } from './workqueue.ts';
import { choose } from './choose.ts';

export async function assignSong(song: number, title: string) {
  const members = await api<{ id: number; name: string; tier?: string; roles?: string[] }[]>('GET','/api/members');
  if (!members.ok) { toast(uiText('uiLiedjes.ledenLadenLukteNiet')); return }
  // One Werklijst (M54): "mij" first puts it on one's own list, the others get it as their group.
  const me = app.me?.id ?? 0;
  const who = await choose(uiText('prepare.toLearnList', { title }), songListRows(members.j, me, uiText('learn.me')));
  if (!who) return;
  if (who.id === me) { await practiceLater(song); return }
  const r = await api('POST','/api/leerlijsten',{member:who.id,song});
  if (!r.ok) { toast(uiText('uiLiedjes.toevoegenAanDeLeerlijstLukte')); return }
  actToast(`${title} ${uiText('uiLiedjes.staatOpDeLeerlijstVan')} ${who.name}.`, [{label: uiText('copy.lists'),run:()=>nav('/band/leerlijst')}]);
}

export async function practiceLater(song: number, section = '', part?:PracticePart) {
  // An empty note keeps the existing private note on an already-open item.
  const r = await changeWork([],'POST','',{song,section,note:'',...snapshot(part)});
  if (r === false) return; // the song left the band: the werklijst queue said so
  if (!r) { toast(uiText('uiLiedjes.toevoegenAanJeWerklijstLukte')); return }
  // One list (UX §4ap): a song the band already gave you is found, not added twice.
  actToast(r !== true && r.learn ? uiText('uiLiedjes.staatAlOpJeWerklijst') : uiText('uiLiedjes.opJeEigenWerklijst'), [{label:uiText('rail.oefenen'),run:()=>nav('/oefenen?lijst=1')}]);
}
