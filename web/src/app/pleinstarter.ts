// The starter set of pleinen (P0-44) in Beheer → Moderatie → Pleinen: on a
// scene's first day the admin opens instrument and topic pleinen in one tap,
// named in the admin's language. The card lists only what is not there yet
// and is gone once every one exists; the server skips a title that exists
// (internal/server/pleinstarter.go), so a second tap never doubles one.
import { esc } from './core.ts';
import { t } from './i18n.ts';
import { icon } from './icons.ts';

export interface StarterPlein { title: string; kind: 'instrument' | 'onderwerp'; about: string }

export function starterPleinen(): StarterPlein[] {
  const inst = (title: string): StarterPlein => ({ title, kind: 'instrument', about: t('firstStep.instAbout') });
  return [
    inst(t('firstStep.pGuitar')), inst(t('firstStep.pBass')), inst(t('firstStep.pDrums')),
    inst(t('firstStep.pKeys')), inst(t('firstStep.pVocals')), inst(t('firstStep.pHorns')),
    { title: t('firstStep.pRooms'), kind: 'onderwerp', about: t('firstStep.pRoomsAbout') },
    { title: t('firstStep.pGear'), kind: 'onderwerp', about: t('firstStep.pGearAbout') },
    { title: t('firstStep.pStages'), kind: 'onderwerp', about: t('firstStep.pStagesAbout') },
    { title: t('firstStep.pRecording'), kind: 'onderwerp', about: t('firstStep.pRecordingAbout') },
  ];
}

/** The ones whose title is not taken yet (any case, any state). */
export const missingStarter = (titles: string[]) => {
  const have = new Set(titles.map(x => x.trim().toLowerCase()));
  return starterPleinen().filter(p => !have.has(p.title.toLowerCase()));
};

/** The card: open on the first day (no plein but the Café), folded later; nothing once complete. */
export function starterCard(missing: StarterPlein[], firstDay: boolean, moderators: string): string {
  if (!missing.length) return '';
  return `<details class="admcard" id="admStarter"${firstDay ? ' open' : ''}><summary>${icon('globe')} ${t('firstStep.starterTitle')}</summary>
    <p class="small">${t('firstStep.starterText')}</p>
    <p class="small"><b>${t('firstStep.starterKinds')}:</b> ${esc(missing.map(p => p.title).join(', '))}</p>
    <form class="form" id="admStarterForm">
      ${moderators ? `<label class="field"><span>${t('uiBeheer.eersteModerator')}</span><select name="owner">${moderators}</select></label>` : `<p class="small">${t('uiBeheer.erIsNogGeenMuzikant')}</p>`}
      <div class="admrow"><button class="pri"${moderators ? '' : ' disabled'}>${icon('plus')} ${t('firstStep.starterGo')}</button></div></form></details>`;
}
