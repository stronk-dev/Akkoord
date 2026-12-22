// Recreate the rows written by 0158 from a standing pre-0158 line-up.
// The database upgrade test also exercises all intervening migrations.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

export function migratedVoices(db,singer) {
  const fix=readFileSync(new URL('../../internal/db/migrations/0194_backing_voices.sql',import.meta.url),'utf8');
  if(!db||!Number.isInteger(singer))throw Error('Missing fixture database or singer');
  const sql=`BEGIN;
    DELETE FROM band_lineup WHERE workspace_id=1;
    DELETE FROM member_roles WHERE member_id IN (SELECT id FROM members WHERE workspace_id=1);
    INSERT INTO band_lineup(workspace_id,pos,member_id,role) VALUES
      (1,1,${singer},'tweede stem'),(1,2,${singer},'backings');
    INSERT INTO member_roles(member_id,role,usual) SELECT member_id,role,1 FROM band_lineup WHERE workspace_id=1;
    ${fix}
    COMMIT;`;
  execFileSync('sqlite3',['-cmd','.timeout 5000',db,sql]);
}
