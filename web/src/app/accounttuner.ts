// The personal account tuner. Its count covers the visible strings, while
// Vandaag counts just the outstanding tasks. No credentials enter the SVG.
import { t, tn } from './i18n.ts';
import { esc, flat, sharp, staffSvg, MUT, LINE, statusColour } from './staff.ts';

export interface AccountState {
  recovery: boolean;
  second_way?: boolean;
  devices: number;
  mail?: '' | 'none' | 'unconfirmed' | 'confirmed';
}
type StringId = 'recovery' | 'signin' | 'mail' | 'device';
interface TuningString { id: StringId; ok: boolean; href: string }
const account = '/ik/instellingen#account';

export function accountTuning(a: AccountState) {
  const strings: TuningString[] = [
    { id: 'recovery', ok: a.recovery, href: '/ik/instellingen#personal' },
    { id: 'signin', ok: !!a.second_way, href: a.second_way ? '/ik/instellingen#aSignin' : '/ik/account?tweede=1' },
  ];
  if (a.mail) strings.push({ id: 'mail', ok: a.mail === 'confirmed', href: '/ik/instellingen#aMail' });
  strings.push({ id: 'device', ok: a.devices >= 2, href: '/ik/instellingen#devices' });
  const missing = strings.filter(s => !s.ok);
  return { strings, missing: missing.length, angle: missing.length ? -15 * missing.length : 0, href: missing[0]?.href ?? account };
}

export const accountHref = (a: AccountState) => accountTuning(a).href;
type Tuning = ReturnType<typeof accountTuning>;

/** A flat-to-sharp scale, ticking exactly once per string. Only the needle
 * inside the rotated group moves, so motion never changes the reading. */
export function gauge(state: Tuning, words: string): string {
  const ready = statusColour('klaar'), colour = state.missing ? 'var(--st-missing)' : ready;
  let body = `<path d="M22.2 52 A84 84 0 0 1 167.8 52" stroke="${LINE}" fill="none" stroke-width="1.5"/>`;
  for (let i = -4; i <= 4; i++) {
    body += `<path d="M95 10V${i ? 20 : 27}" transform="rotate(${15 * i} 95 94)" stroke="${i ? MUT : ready}" stroke-width="${i ? 1.6 : 3}"/>`;
  }
  body += flat(12, 88, 8, MUT) + sharp(178, 83, 6, MUT);
  body += `<g transform="rotate(${state.angle} 95 94)"><path class="tuneNeedle" d="M95 94V17" stroke="${colour}" stroke-width="3" stroke-linecap="round"/></g><circle cx="95" cy="94" r="6" fill="${colour}"/>`;
  return staffSvg(190, 104, words, body, 'tuneDial');
}

/** Independent links keep the settings available by keyboard, also when
 * a string is already in tune. The narrow layout uses the same controls. */
export function tuner(a: AccountState, motion: 'on' | 'off'): string {
  const state = accountTuning(a);
  const names: Record<StringId, string> = {
    recovery: t('ov.recovery'), signin: t('tune.signin'), mail: t('tune.mail'), device: t('tune.device'),
  };
  const labels: Record<StringId, string> = {
    ...names, signin: t('ov.signin'), mail: a.mail === 'confirmed' ? t('ov.mail') : t('set.mailH'), device: t('tune.otherDevice'),
  };
  const status = state.missing ? tn('tune.left', state.missing) : t('tune.ready');
  const first = state.strings.find(s => !s.ok);
  const action = first ? t('tune.next', { label: labels[first.id] }) : t('ov.account');
  const strings = state.strings.map(s => {
    const label = t(s.ok ? 'tune.done' : 'tune.todo', { label: labels[s.id] });
    return `<a class="tuneString" data-string="${s.id}" data-tuned="${s.ok}" href="${s.href}" aria-label="${esc(label)}" data-tip="${esc(label)}">
      <span aria-hidden="true">${s.ok ? '✓' : '♭'}</span>${esc(names[s.id])}</a>`;
  }).join('');
  return `<div class="tuner" data-motion="${motion}" data-missing="${state.missing}">
    <a class="tuneGauge" href="${state.href}" aria-label="${esc(status + '. ' + action)}" data-tip="${esc(action)}">
      ${gauge(state, t('tune.name', { status }))}<b>${esc(status)}</b>
    </a>
    <div class="tuneStrings">${strings}</div>
  </div>`;
}

export const TUNER_CSS = `
#ovAccount,#accountTuner{container:tuning / inline-size}
#ovAccount .tmain{display:flex;align-items:baseline;justify-content:space-between;gap:4px 12px;flex-wrap:wrap}
#ovAccount .tv{font-size:15px;color:var(--accent-text)}
#ovAccount .tv::after{content:" ›"}
#ovAccount .tq{font-size:16px;color:var(--ink)}
#ovAccount .small{margin:2px 0 0}
#accountTuner:not(:empty){border-radius:12px;background:var(--card);border:1px solid var(--line);padding:10px 12px;margin:10px 0}
.filtering #accountTuner{display:none}
.tuner{display:grid;grid-template-columns: minmax(0,1fr);align-items:center;gap:10px;color:var(--st-ink)}
.tuner a{color:inherit;text-decoration:none;border-radius:10px;overflow-wrap:anywhere;font-size:14px}
.tuner a:is(:hover,:focus-visible){background:color-mix(in srgb,var(--st-ink) 7%,transparent)}
.tuner .tuneGauge{display:grid;grid-template-columns:minmax(0,1fr);justify-items:center;align-content:center;text-align:center;padding:4px;gap:5px;font-size:13px}
.tuneGauge svg{display:block;width:min(100%,190px);height:auto}
.tuneGauge b,.tuner .tuneString[data-tuned=false]{color:var(--st-missing)}
.tuner[data-missing="0"] .tuneGauge b,.tuneString[data-tuned=true] span{color:color-mix(in srgb,var(--st-kl) 72%,var(--st-ink))}
.tuneStrings{display:flex;flex-wrap:wrap;justify-content:center;gap:6px;min-width:0}
.tuner .tuneString{display:flex;align-items:center;gap:6px;min-height:44px;padding:4px 10px;max-width:100%;border:1px solid var(--st-line);border-radius:999px;font-weight:600}
.tuneString span{font-size:18px;line-height:1;font-weight:750}
.tuner .tuneString[data-tuned=false]{border-style:dashed;border-color:currentColor;font-weight:700}
@media(min-width:701px){
  @container tuning (min-width:235px){
    .tuner{grid-template-columns:minmax(0,42%) minmax(0,1fr);gap:10px}
    .tuneStrings{display:grid;justify-content:stretch;gap:0;grid-template-columns:minmax(0,1fr)}
    .tuner .tuneString{min-height:38px;border:0;border-radius:8px;padding:4px;font-size:13px}
    .tuneString::after{content:"";flex:1 0 10px;border-top:1.5px solid var(--st-kl)}
    .tuneString[data-tuned=false]::after{border-color:var(--st-missing);border-top-style:dashed}
    .tuneString:nth-child(n+3)::after{border-top-width:2.5px}
  }
  @container tuning (min-width:530px){
    .tuner{grid-template-columns:minmax(200px,32%) 1fr;gap:20px}
    .tuner .tuneString{font-size:15px;min-height:44px}
  }
}
@media(prefers-reduced-motion:no-preference){
  .tuner[data-motion=on] .tuneNeedle{transform-origin:95px 94px;animation:tuneSettle .55s ease-out}
}
@keyframes tuneSettle{0%{transform:rotate(-4deg)}45%{transform:rotate(2deg)}72%{transform:rotate(-1deg)}100%{transform:rotate(0)}}
`;
