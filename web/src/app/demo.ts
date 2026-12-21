import { t as uiText } from './i18n.ts';
// A personal upload stays private until the musician confirms the audience.
import { api, app, esc, nav, toast } from './core.ts';
import { icon } from './icons.ts';
import { publishPersonal, uploadOwn } from './ikopnames.ts';
import type { TakeRef } from './releases.ts';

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
      const account = app.me?.account;
      const active = () => status.isConnected && account === app.me?.account;
      const id = await uploadOwn(file, t => { if (active()) status.textContent = t }, account);
      if (account !== app.me?.account) return;
      if (!id) { status.textContent = uiText('uiLanding.uploadNietVoltooid'); return }
      const x = await ready(id, status);
      if (!active()) { if (account === app.me?.account) toast(uiText('uiLanding.jeOpnameStaatInIk')); return }
      status.innerHTML = `${uiText('uiLanding.jeOpnameIsPriveBewaard')} <a href="/ik/opnames#upload-${id}">${uiText('firstchannel.go')}</a>`;
      if (!x || !x.shareable) return;
      const saved = await publishPersonal(x, active, () => {
        status.innerHTML = `${uiText('uiLanding.jeOpnameIsPriveBewaard')} <a href="/ik/muzikantkaart#mkPublish-${id}">${uiText('uiLanding.zetJeMuzikantkaartWeerAan')}</a>`;
      });
      if (saved && active()) nav(saved.page);
    } finally { button.disabled = false }
  };
}
