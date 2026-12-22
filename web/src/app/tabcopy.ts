// Display names belong to the editor. They never become part labels in a song.
import { t } from './i18n.ts';
import { storedInstrument } from './instpick.ts';
import type { TabTarget } from '../song/tabcard.ts';
import type { PasteOptions } from '../song/tabpaste.ts';

export const pasteWarnings: NonNullable<PasteOptions['warnings']> = {
  invalid: (first,last) => first===last ? t('tabsheet.invalidLine',{first}) : t('tabsheet.invalidLines',{first,last}),
  strings: (part,expected,actual) => t('tabsheet.mismatch',{part:storedInstrument(part)||t('tabsheet.everyone'),expected,actual}),
  none: () => t('tabsheet.none'),
};

export function targetLabel(target:TabTarget) {
  const section=target.section || t('uiLiedjes.liedje');
  return target.loose ? t('tabsheet.loose',{section}) :
    target.lyric ? t('tabsheet.under',{row:target.lyric}) : t('tabsheet.header',{section});
}
