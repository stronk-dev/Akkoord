import { api, actToast, nav, toast } from './core.ts';
import { snapshot, type PracticePart } from '../music/workplan.ts';
import { changeWork } from './workqueue.ts';
import { choose } from './choose.ts';

export async function assignSong(song: number, title: string) {
  const members = await api<{ id: number; name: string; tier?: string; roles?: string[] }[]>('GET','/api/members');
  if (!members.ok) { toast('Leden laden lukte niet.'); return }
  const who = await choose('Op leerlijst · ' + title, members.j
    .filter(m => !m.tier || m.tier === 'lid' || m.tier === 'invaller')
    .map(m => ({ id: m.id, name: m.name, detail: m.roles?.join(' · ') })));
  if (!who) return;
  const r = await api('POST','/api/leerlijsten',{member:who.id,song});
  if (!r.ok) { toast('Toevoegen aan de leerlijst lukte niet.'); return }
  actToast(`${title} staat op de leerlijst van ${who.name}.`, [{label:'Leerlijsten',run:()=>nav('/band/leerlijst')}]);
}

export async function practiceLater(song: number, section = '', part?:PracticePart) {
  // An empty note keeps the existing private note on an already-open item.
  const r = await changeWork([],'POST','',{song,section,note:'',...snapshot(part)});
  if (!r) { toast('Toevoegen aan je werklijst lukte niet.'); return }
  // One list (UX §4ap): a song the band already gave you is found, not added twice.
  actToast(r !== true && r.learn ? 'Staat al op je werklijst, bij de liedjes van de band.' : 'Op je eigen werklijst.', [{label:'Oefenen',run:()=>nav('/oefenen?lijst=1')}]);
}
