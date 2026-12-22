// One line for a public night (publicnight.go, P0-40): "Open jam · De Kade ·
// za 20 dec. · 20:30" in the interface language. Erbij vragen (aanvraag.ts)
// shows it with the request; Beheer → Aanvragen beside the request.
import { locale, t } from './i18n.ts';

export interface NightLine { kind: string; host: string; day: string; part?: string; start?: string }

export function nightLabel(n: NightLine): string {
  const d = new Date(n.day + 'T12:00:00');
  const day = isNaN(+d) ? n.day : d.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'long' });
  const time = n.start || (n.part === 'middag' || n.part === 'avond' ? t('night.part.' + n.part) : '');
  return [t('night.kind.' + n.kind), n.host, day, time].filter(Boolean).join(' · ');
}
