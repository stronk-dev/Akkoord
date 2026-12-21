import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Forms built with formDialog() share one creation site. These older
// callers already use overlay() directly with a custom header, saved
// focus or resource lifecycle. Pin both the count and the adoption.
const adopted = {
  adminvideo: 1, archiveaudio: 1, archiveclip: 1, archivepublic: 1,
  broadcastcontrols: 1, changeproposal: 1, choose: 1, editor: 1, import: 1,
  songpanels: 2, songroles: 1, songs: 1, stagefix: 1, stagepack: 1,
  tabedit: 1, tuner: 1, versions: 2,
};

// Native surfaces with a distinct lifecycle. Each exception is one call.
const existing = {
  ...adopted,
  core: 1, // shared formDialog factory
  agendatools: 1, // Escape first aborts the in-progress agenda calculation
  judge: 1, // keyboard grading and its playback session own Escape
  lineupedit: 1, // each staffing change replaces the entire form and header
  login: 1, // sign-in history controls Back and the next authentication step
  media: 1, // lightbox with full-screen controls and swipe navigation
  meetikken: 1, // the beat recorder consumes keys while the clock runs
  miccheck: 1, // standalone input check outside the app shell, tears down audio
  performance: 1, // timing editor with a waveform and its own keyboard transport
  playerfull: 1, // expanded dock, keeps playing across collapse and navigation
  playstate: 1, // live pitch adjustment has a distinct cancel and restore path
  recchanges: 1, // recording comparison repaints the waveform and title per change
  tour: 1, // anchored walkthrough with per-step focus and history
  uitlijnen: 1, // two synchronized tracks and a draggable time ruler
};

test('new overlays reuse the shell controls in UX §3', () => {
  const src = fileURLToPath(new URL('../', import.meta.url));
  const baseline = new Map(Object.entries(existing).map(([name, count]) => [join('app', name + '.ts'), count]));
  const issues: string[] = [];
  for (const file of readdirSync(src, { recursive: true })) {
    if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue;
    const source = readFileSync(join(src, file), 'utf8');
    const calls = [...source.matchAll(/\bcreateElement\s*\(\s*(['"`])dialog\1/gi)];
    const limit = baseline.get(file) ?? 0;
    const name = file.slice(4, -3);
    if (Object.hasOwn(adopted, name) && ((source.match(/\boverlay\s*\(/g)?.length ?? 0) < limit || /\.showModal\s*\(/.test(source))) {
      issues.push(`${file}: keep custom dialogs on overlay().`);
    }
    if (calls.length > limit) {
      const lines = calls.map(m => source.slice(0, m.index).split('\n').length);
      issues.push(`${file} lines ${lines.join(', ')}: ${calls.length} direct dialogs, expected ${limit}. Reuse menu(), modal() or inspector().`);
    } else if (calls.length < limit) {
      issues.push(`${file}: lower the dialog baseline to ${calls.length}.`);
    }
    baseline.delete(file);
  }
  for (const file of baseline.keys()) issues.push(`${file}: remove the retired dialog baseline.`);
  assert.deepEqual(issues, []);
});
