-- Project the national forum as a separate kind through a singleton.
-- This preserves the pleinen CHECK and every existing conversation FK.
CREATE TABLE cafe (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  plein_id INTEGER NOT NULL UNIQUE REFERENCES pleinen(id),
  intro INTEGER NOT NULL REFERENCES conversations(id),
  rules INTEGER NOT NULL REFERENCES conversations(id)
);
CREATE TABLE cafe_mutes (account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE);
CREATE TABLE cafe_archives (plein_id INTEGER PRIMARY KEY REFERENCES pleinen(id) ON DELETE CASCADE);
INSERT INTO spaces(name,created_at) VALUES('Café',unixepoch()*1000);
INSERT INTO pleinen(space_id,title,kind,about,created_at)
  VALUES(last_insert_rowid(),'Café','onderwerp','Voor alle muzikanten. Stel je voor of praat mee.',unixepoch()*1000);
INSERT INTO conversations(scope,space_id,kind,title,created_at,last_at)
  SELECT 'space',space_id,'channel',title,created_at,created_at FROM pleinen WHERE id=last_insert_rowid();
INSERT INTO conversations(scope,space_id,kind,title,created_at,last_at,plein_id,topic_pin,archived_at)
  SELECT 'space',space_id,'topic','Huisregels',created_at,created_at,id,1,created_at FROM pleinen WHERE id=(SELECT max(id) FROM pleinen);
INSERT INTO conversations(scope,space_id,kind,title,created_at,last_at,plein_id,topic_pin)
  SELECT 'space',space_id,'topic','Stel je voor',created_at,created_at,id,1 FROM pleinen WHERE id=(SELECT max(id) FROM pleinen);
INSERT INTO cafe(singleton,plein_id,intro,rules)
  SELECT 1,plein_id,id,(SELECT id FROM conversations WHERE plein_id=c.plein_id AND title='Huisregels')
  FROM conversations c WHERE id=last_insert_rowid();
