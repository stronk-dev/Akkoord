import { t as uiText } from './i18n.ts';
import { api, actToast, nav, toast } from './core.ts';
import { snapshot, type PracticePart } from '../music/workplan.ts';
import { changeWork } from './workqueue.ts';
import type { Moment } from '../music/practice.ts';
import { fmtClock } from '../song/parse.ts';
import { choose } from './choose.ts';

export async function assignSong(song: number, title: string) {
  const members = await api<{ id: number; name: string; tier?: string; roles?: string[] }[]>('GET','/api/members');
  if (!members.ok) { toast(uiText('uiLiedjes.ledenLadenLukteNiet')); return }
  const who = await choose(uiText('prepare.toLearnList', { title }), members.j
    .filter(m => !m.tier || m.tier === 'lid' || m.tier === 'invaller')
    .map(m => ({ id: m.id, name: m.name, detail: m.roles?.join(' · ') })));
  if (!who) return;
  const r = await api('POST','/api/leerlijsten',{member:who.id,song});
  if (!r.ok) { toast(uiText('uiLiedjes.toevoegenAanDeLeerlijstLukte')); return }
  actToast(`${title} ${uiText('uiLiedjes.staatOpDeLeerlijstVan')} ${who.name}.`, [{label: uiText('copy.lists'),run:()=>nav('/band/leerlijst')}]);
}

/** The song (or a section, a part, a take moment: M45) on my own werklijst. */
export async function practiceLater(song: number, section = '', part?:PracticePart, moment?:Moment|null) {
  // An empty note keeps the existing private note on an already-open item.
  const at = moment ? { take: moment.take, start: moment.start, end: moment.end } : {};
  const r = await changeWork([],'POST','',{song,section:moment?.section||section,note:'',...snapshot(part),...at});
  if (r === false) return; // the song left the band: the werklijst queue said so
  if (!r) { toast(uiText('uiLiedjes.toevoegenAanJeWerklijstLukte')); return }
  // One list (UX §4ap): a song the band already gave you is found, not added twice.
  actToast(r !== true && r.learn ? uiText('uiLiedjes.staatAlOpJeWerklijst') : moment ? uiText('moment.added', { from: fmtClock(moment.start), to: fmtClock(moment.end) }) : uiText('uiLiedjes.opJeEigenWerklijst'), [{label:uiText('rail.oefenen'),run:()=>nav('/oefenen?lijst=1')}]);
}
