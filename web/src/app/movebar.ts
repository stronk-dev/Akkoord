// The band's bar around a move (product V09 design §10, M2, M5–M6, M9):
// before the moment every member reads when and where; on the new server a
// lid is led to Klopt alles?, and once the band lives there to the old links
// to make again. drawPausedBar (beheer.ts) shows it.
import { locale, t as uiText } from './i18n.ts';
import { esc, bp } from './core.ts';

interface MoveMe {
  tier?: string;
  band_status?: { reason?: string; move?: { role: string; state: string; peer?: string } };
  move_planned?: { at: number; host: string };
  move_home?: { host: string; intents: number };
  workspace?: { name?: string };
}

const when = (s: number) => new Date(s * 1000).toLocaleString(locale(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** The bar's move part: a line or a link; '' when no move is near. */
export function moveBar(me: MoveMe | null): string {
  if (!me) return '';
  const here = bp('/band/instellingen#verhuizen'), lid = me.tier === 'lid';
  const mv = me.band_status?.reason === 'move' ? me.band_status.move : undefined;
  if (mv?.role === 'target' && mv.state === 'received' && lid)
    return ` <a class="btn sm pri" id="mvBarCheck" href="${esc(here)}">${esc(uiText('mvp.checkHead'))}</a>`;
  if (mv?.role === 'target' && mv.state === 'accepted' && lid)
    return ` <a class="btn sm" id="mvBarCode" href="${esc(here)}">${esc(uiText('mvp.showCode'))}</a>`;
  if (mv?.role === 'source' && lid)
    return ` <a class="btn sm" id="mvBarCode" href="${esc(here)}">${esc(uiText('mvp.showCode'))}</a>`;
  if (me.move_planned)
    return `<span id="mvPlanned">${esc(uiText('mvp.planned', { band: me.workspace?.name ?? '', when: when(me.move_planned.at), host: me.move_planned.host }))}</span>${lid ? ` <a class="btn sm" id="mvBarMore" href="${esc(here)}">${esc(uiText('mvp.more'))}</a>` : ''}`;
  if (me.move_home && lid)
    return `<span id="mvHome">${esc(uiText('mvp.homeBar', { n: String(me.move_home.intents), host: me.move_home.host }))}</span> <a class="btn sm pri" id="mvBarRelink" href="${esc(here)}">${esc(uiText('mvp.relinkHead'))}</a>`;
  return '';
}
