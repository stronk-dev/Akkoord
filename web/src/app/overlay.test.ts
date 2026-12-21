import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Includes the shared modal and existing dialogs adopted by overlay().
// Lower a count when retiring a call. A removal in one file cannot make
// room for a new direct dialog in another.
const existing = {
  adminmachines: 5, adminvideo: 1, agendatools: 1, archiveaudio: 1, archiveclip: 1,
  archivepublic: 1, audioClick: 1, availabilityrange: 1, bandpage: 2, beheer: 4,
  broadcastcontrols: 1, bulkbronnen: 1, bulkimport: 2, camera: 1, changeproposal: 1, choose: 1,
  clicksettings: 1, coffee: 1, core: 1, crew: 1, datarights: 2, draaiboek: 1, edition: 1,
  editor: 1, gesprek: 1, import: 1, install: 1, invaller: 1, judge: 1, kiezen: 1, knip: 1,
  language: 1, lineup: 1, lineupedit: 1, login: 1, media: 1, meetikken: 1, miccheck: 1,
  muzikant: 2, needs: 1, partdecision: 1, performance: 1, played: 1, playerfull: 1,
  playstate: 1, recchanges: 1, recommend: 1, recordings: 3, recparts: 1, releaseinfo: 1,
  releases: 1, report: 1, secondway: 1, security: 1, sessies: 1, songpanels: 2, songroles: 1,
  songs: 1, spaceshare: 1, spotify: 1, stagefix: 1, stagepack: 1, tabedit: 1, tour: 1,
  trialinvite: 1, tuner: 1, tussendoor: 1, uitlijnen: 1, versions: 2,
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
