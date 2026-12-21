import { t as uiText } from './i18n.ts';
// A personal upload stays private until the musician confirms the audience.
import { api, esc, nav, toast } from './core.ts';
import { icon } from './icons.ts';
import { uploadOwn } from './ikopnames.ts';
import { releaseDialog, type TakeRef } from './releases.ts';

export const demoButton = (label: string) => `<div class="row"><button type="button" class="pri" data-demo>${icon('upload')} ${esc(label)}</button>
  <input data-demo-file type="file" accept="audio/*" hidden><span class="small" role="status" data-demo-status></span></div>`;

interface Candidate extends TakeRef { working?: boolean; shareable: boolean }
async function ready(id: number, status: HTMLElement) {
  for (let i = 0; i < 30 && status.isConnected; i++) {
    const own = await api<{ recordings: Candidate[] }>('GET', '/api/me/opnames', undefined, true);
    const x = own.ok && own.j.recordings.find(r => r.id === id);
    if (!x || !x.working || x.shareable) return x;
    status.textContent = uiText('uiLanding.luisterversieMaken');
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
}

export function bindDemo(root: HTMLElement) {
  const button = root.querySelector<HTMLButtonElement>('[data-demo]');
  if (!button) return;
  const input = root.querySelector<HTMLInputElement>('[data-demo-file]')!;
  const status = root.querySelector<HTMLElement>('[data-demo-status]')!;
  button.onclick = () => input.click();
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    input.value = '';
    button.disabled = true;
    try {
      const id = await uploadOwn(file, t => { status.textContent = t });
      if (!id) { status.textContent = uiText('uiLanding.uploadNietVoltooid'); return }
      const [x, c, page] = await Promise.all([
        ready(id, status),
        api<{ card: { on: boolean; id?: number; name: string } }>('GET', '/api/me/muzikantkaart'),
        api<{ covers_on: boolean; public_url?: string }>('GET', '/api/me/releases'),
      ]);
      if (!status.isConnected) { toast(uiText('uiLanding.jeOpnameStaatInIk')); return }
      status.innerHTML = `${uiText('uiLanding.jeOpnameIsPriveBewaard')} <a href="/ik/muzikantkaart#mkChannel-` + id + `">${uiText('uiLanding.verderOpJeMuzikantkaart')}</a>`;
      if (!x || !x.shareable || !c.ok || !page.ok) return;
      if (!c.j.card.on && c.j.card.id) {
        status.innerHTML = `${uiText('uiLanding.jeOpnameIsPriveBewaard')} <a href="/ik/muzikantkaart">${uiText('uiLanding.zetJeMuzikantkaartWeerAan')}</a>`;
        return;
      }
      const saved = await releaseDialog({ ...x, newCard: c.j.card.on ? undefined : c.j.card.name }, undefined, page.j.covers_on, page.j.public_url, true);
      if (saved) nav(saved.page);
    } finally { button.disabled = false }
  };
}
