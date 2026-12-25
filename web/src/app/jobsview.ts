import { locale, t as uiText, uiTable } from './i18n.ts';
// Beheer → Machines → Verwerking in words: the views, a run's length and its
// attempts. Pure, so the sentences are tested.

// Only the fixed error codes are exposed to operators.
export const reasonLabels:Record<string,string> = uiTable(() => ({ decode:uiText('uiBeheer.bestandKonNietGelezenWorden'), input:uiText('uiBeheer.bestandKonNietGelezenWorden'), encode:uiText('uiBeheer.kopieMakenMislukte'), gpu:uiText('journeyAdmin.workerJobGpu'), disk:uiText('journeyAdmin.workerDisk'), timeout:uiText('journeyAdmin.workerTimeout'), cancelled:uiText('journeyAdmin.workerCancel') }));

export type RunView = 'running'|'queued'|'failed'|'today';
/** The Verwerking views, in the order the page shows them. */
export const runViews:[RunView,string][] = uiTable(() => ([['running',uiText('uiBeheer.bezig2')],['queued',uiText('journeyAdmin.workerWaiting')],['failed',uiText('beheer.jobsFailed')],['today',uiText('uiBeheer.klaarVandaag')]]));
/** What kind of subject a job works on; never which one. */
export const classLabels:Record<string,string> = uiTable(() => ({ recording:uiText('journeyAdmin.workerRecording'), photo:uiText('journeyAdmin.workerPhoto'), video:'video' }));

/** The view a list opens on: what needs attention first, then what moves. */
export function firstView(c:Partial<Record<RunView,number>>):RunView {
  return (['failed','running','queued'] as RunView[]).find(v=>(c[v]||0)>0)||'today';
}

/** A run's length in words: "4 s", "2 min", "1,5 uur". */
export function duration(ms:number) {
  const s=ms/1000;
  if(s<1)return '< 1 s';
  if(s<90)return `${Math.round(s)} s`;
  if(s<5400)return `${Math.round(s/60)} min`;
  return `${(s/3600).toLocaleString(locale(),{maximumFractionDigits:1})} ${uiText('journeyAdmin.workerHours')}`;
}

export interface JobTimes { state:string; since:number; updated?:number; started?:number; next?:number; attempt:number; ran_ms?:number }
/** How long a job has taken, which attempt it is on and when a waiting
 *  retry starts, each '' when there is nothing to say. */
export function jobTimes(j:JobTimes, now:number) {
  const took=j.state==='leased'&&j.started?`${uiText('uiBeheer.bezigSinds2')} ${duration(now-j.started)}`
    :j.state==='queued'?uiText('journeyAdmin.workerQueued',{time:duration(now-(j.updated||j.since))})
    :j.state==='done'&&j.ran_ms?uiText('journeyAdmin.workerRan',{time:duration(j.ran_ms)})
    :j.state==='failed'&&j.ran_ms?uiText('journeyAdmin.workerStop',{time:duration(j.ran_ms)}):'';
  const tries=j.attempt>1?uiText('journeyAdmin.workerAttempt',{n:j.attempt}):'';
  const next=j.state==='queued'&&j.next&&j.next>now?`${j.attempt>0?uiText('uiBeheer.volgendePoging'):uiText('journeyAdmin.workerStarts')} ${uiText('uiBeheer.over')} ${duration(j.next-now)}`:'';
  return {took,tries,next};
}
