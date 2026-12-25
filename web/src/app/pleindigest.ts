import { t as uiText } from './i18n.ts';
import { escText as esc, plainBody } from './convtext.ts';
// "Deze week in je pleinen" (M67): the topics that moved this week in the
// pleinen a musician joined, one line per topic (store.Digest). The same
// lines appear at the top of Scene → Pleinen (read on request) and, when the
// person ticked it, in the week in Ik (weekly.ts). No numbers anywhere.
// Pure (no DOM): unit-tested in pleindigest.test.ts.

export interface DigestLine { topic?: number; title?: string; by: string; text: string }
export interface DigestPlein { id: number; title: string; lines: DigestLine[] }
export interface Digest { weekly: '' | 'app' | 'mail'; pleinen: DigestPlein[] }

/** One topic: its title (a link into the discussion), then who wrote last and the first line. */
export function digestLine(l: DigestLine, plein: number): string {
  const href = l.topic ? `/scene/onderwerp/${l.topic}` : `/scene/plein/${plein}`;
  const title = l.topic && l.title ? l.title : uiText('pleinWeek.inPlein');
  return `<li><a href="${href}">${esc(title)}</a> <span class="small">${esc(l.by || '?')}: ${esc(plainBody(l.text))}</span></li>`;
}

/** Per plein its title (a link to the plein) and its lines. */
export function digestGroups(ps: DigestPlein[], heading: 'h3' | 'h4'): string {
  return ps.map(p => `<${heading}><a href="/scene/plein/${p.id}">${esc(p.title)}</a></${heading}><ul class="plwlines">${p.lines.map(l => digestLine(l, p.id)).join('')}</ul>`).join('');
}

/** Scene → Pleinen: folded, the summary line names the pleinen that moved;
 *  unfolded the topics, then where else the summary lives. */
export function weekBlock(d: Digest): string {
  const names = d.pleinen.map(p => p.title).join(', ');
  const where = d.weekly === 'app' ? `<a href="/ik#week">${uiText('pleinWeek.inWeekly')}</a>`
    : d.weekly === 'mail' ? `<a href="/ik/instellingen#plRustH">${uiText('pleinWeek.inMail')}</a>`
    : `${uiText('pleinWeek.notWeekly')} <a href="/ik/instellingen#plRustH">${uiText('pleinWeek.switchOn')}</a>`;
  return `<details id="plWeek" class="plweek" data-state="${d.pleinen.length ? 'news' : 'quiet'}">
    <summary><b>${uiText('pleinWeek.title')}</b> <span class="small">${d.pleinen.length ? esc(names) : uiText('pleinWeek.quiet')}</span></summary>
    ${digestGroups(d.pleinen, 'h4')}
    <p class="small" data-weekly="${d.weekly || 'off'}">${where}</p>
  </details>`;
}

/** The block when loading it failed: the plein list below stays usable. */
export function weekFailed(): string {
  return `<p class="small plweek" id="plWeek" data-state="failed">${uiText('pleinWeek.failed')} <button type="button" class="sm" data-pa="weekretry">${uiText('uiOpnames.opnieuw')}</button></p>`;
}
