import { t as msg, tn, locale } from './i18n.ts';
// Oefenmaten is a view of the member's existing tick log. Date arithmetic
// uses calendar days, with the work item's local date as the only input.
import { dayKey, type WorkItem } from '../music/practice.ts';
import { esc, head, stem, restQ, playhead, fermata, lines, finalBar, staffSvg, INK, MUT, statusColour } from './staff.ts';

export function practiceBars(work: Pick<WorkItem,'done'>[], today: string, gigDay: string | undefined, weeks: number) {
  const ticks = new Map<string,number>();
  for (const w of work) if (w.done) {
    const d = dayKey(w.done);
    if (d <= today) ticks.set(d, (ticks.get(d) ?? 0) + 1);
  }
  const cursor = new Date(today + 'T12:00:00Z');
  cursor.setUTCDate(cursor.getUTCDate() - (cursor.getUTCDay()+6)%7 - (weeks-1)*7);
  const gig = gigDay && gigDay >= today ? gigDay : undefined;
  let played = 0, count = 0;
  const bars = Array.from({length:weeks}, () => Array.from({length:7}, () => {
    const day = cursor.toISOString().slice(0,10), n = ticks.get(day) ?? 0;
    cursor.setUTCDate(cursor.getUTCDate()+1);
    if (n) { played++; count += n }
    return { day, ticks:n, heads:Math.min(3,n), today:day===today, gig:day===gig, future:day>today };
  }));
  return { bars, played, count, gig };
}

const stamp = (day:string, weekday = true) => new Date(day + 'T12:00').toLocaleDateString(locale(),
  { weekday:weekday?'short':undefined, day:'numeric', month:'short' }).replaceAll('.','');
const orange = 'var(--st-jump)';
const sign = (s:string) => `<svg width="16" height="14" viewBox="0 0 16 14" aria-hidden="true">${s}</svg>`;
const target = (attr:string, label:string, cls='') =>
  `<button type="button" class="omTarget ${cls}" ${attr} aria-label="${esc(label)}" data-tip="${esc(label)}"></button>`;

export function practiceStaff(work: Pick<WorkItem,'done'>[], today:string, gigDay:string|undefined, weeks:number, start:string) {
  const {bars,played,count,gig} = practiceBars(work,today,gigDay,weeks);
  const gigLabel = gig ? msg('learn.gig', {day:stamp(gig)}) : '';
  const summary = msg('learn.summary',{weeks, days:tn('learn.activeDays',played), count, today:stamp(today)}) + (gig?' '+gigLabel+'.':'');
  // A gig beyond Sunday, or on today's playhead, gets its own destination
  // in the heading. The marks for today's session and ticks stay distinct.
  const apart = gig && (gig === today || gig > bars[weeks-1][6].day);
  const call = apart ? `<button type="button" class="sm" data-om-gig>${sign(fermata(8,11,orange))} ${esc(gigLabel)}</button>` : '';
  const body = bars.map((week,i) => {
    const current=i===weeks-1, col=current?statusColour('oefenen'):INK;
    const label=current?msg('learn.week'):stamp(week[0].day,false);
    const beats=week.map(d=>{
      const event = d.gig && !apart, session = d.today && start, note = !!d.heads;
      let mark = '';
      if (event) mark=fermata(12,21,orange)+head(12,57,{open:true,fill:orange,rx:5,ry:4})+stem(16.5,57,24,orange);
      else if (d.future) mark=head(12,57,{dash:'2 2',fill:MUT,rx:3.8,ry:3,w:1.2});
      else if (!note) mark=restQ(12,61,MUT,.68);
      else {
        for(let j=0;j<d.heads;j++) mark+=head(12,57-j*6,{rx:4.7,ry:3.6,fill:col});
        mark+=stem(16.4,57,25,col);
      }
      if (d.today) mark+=playhead(12,18,74);
      const text=event||note ? stamp(d.day) : '';
      return `<div class="omBeat${event||session||note?' action':''}" data-om-day="${d.day}"${d.today?' aria-current="date"':''}>
        <svg width="24" height="88" viewBox="0 0 24 88" aria-hidden="true">${mark}</svg>
        ${session?target('data-om-start', msg('rail.vandaag')+' · '+start,note?'upper':''):''}
        ${note?target(`data-om-log="${d.day}"`,`${text} · ${msg('learn.doneLog',{count:d.ticks})}`,session?'lower':''):''}
        ${event?target('data-om-gig',gigLabel+' · '+msg('learn.seePrep'))+`<span>${text.split(' ')[0]}</span>`:''}
      </div>`;
    });
    const actions=week.filter(d=>d.ticks||(d.today && start)||(d.gig&&!apart)).length;
    return `<div class="omWeek" style="--om-min:${(7-actions)*11+actions*44}px">
      <div class="omDays">${beats.join('')}</div>
      <time datetime="${week[0].day}">${label}</time>
    </div>`;
  }).join('');
  return `<header><b>${msg('learn.meter')}</b>${call||`<span>${msg('learn.weekCount',{weeks})}</span>`}</header>
    <div class="omScore">${body}${staffSvg(8,32,summary,lines(0,8,16,0,1,INK,.55)+finalBar(6,2,30),'omEnd')}</div>
    <div class="omLegend">
      <span>${sign(playhead(8,6,14))} ${msg('rail.vandaag')}</span>
      <span>${sign(head(8,7,{rx:4,ry:3}))} ${msg('learn.marked')}</span>
      <span>${sign(head(6,10,{rx:3.4,ry:2.6})+head(10,4,{rx:3.4,ry:2.6}))} ${msg('learn.repeat')}</span>
      <span>${sign(restQ(8,9,MUT,.46))} ${msg('learn.rest')}</span>
      ${gig?`<span>${sign(fermata(8,11,orange))} ${msg('learn.show')}</span>`:''}
    </div>`;
}

export const METER_CSS = `
#prMaten{min-width:0;padding:8px 10px;border:1px solid var(--st-line);border-radius:14px;background:var(--card);font-size:12px;color:var(--st-mut)}
#prMaten header{display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap}
#prMaten header b{font:700 14px Archivo,sans-serif;color:var(--st-ink)}
#prMaten [data-om-gig].sm{display:flex;align-items:center;gap:6px;min-height:44px}
.omScore{display:flex;flex-wrap:wrap;position:relative;padding-right:8px}
.omEnd{position:absolute;bottom:calc(16px + 15px);right:0}
.omWeek{flex:1 0 var(--om-min);min-width:0;max-width:100%}
.omWeek time{display:block;line-height:16px;padding-left:4px;font-size:11px}
.omWeek:last-of-type time,.omBeat span{color:var(--st-shift);font-weight:750}
.omDays{position:relative;display:flex;background:linear-gradient(transparent 56px,var(--st-mut) 56px 57px,transparent 57px)}
.omWeek+.omWeek .omDays:before{content:'';position:absolute;left:0;top:43px;height:28px;border-left:1px solid var(--st-mut)}
.omBeat{flex:1 1 11px;min-width:0;position:relative;height:88px}
.omBeat.action{flex-basis:44px;min-width:min(44px,14.2857%)}
.omBeat>svg,.omBeat span{position:absolute;top:0;left:50%;transform:translateX(-50%);pointer-events:none}
.omBeat span{top:71px;font-size:11px}
#prMaten .omTarget{position:absolute;inset:0;width:100%;height:88px;min-width:0;min-height:44px;padding:0;border:0;background:transparent;border-radius:8px}
#prMaten .omTarget.upper,#prMaten .omTarget.lower{height:44px}
#prMaten .omTarget.lower{top:44px}
#prMaten .omTarget:is(:hover,:focus-visible){background:color-mix(in srgb,var(--st-oef) 10%,transparent);outline:2px solid var(--st-oef);outline-offset:-2px}
.omLegend,.omLegend span{display:flex;align-items:center;flex-wrap:wrap;gap:4px}
.omLegend{margin-top:5px;gap:4px 12px;font-size:11.5px}
`;
