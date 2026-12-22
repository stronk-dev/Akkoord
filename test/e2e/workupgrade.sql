-- A band's releases as written at schema 0194, before songs carried their
-- own attribution (0195_song_work). Fictional band and songs.
--   Nachtvlinder: an original released without the old tick; the artist
--     field holds the band's own name in capitals. It must stay unknown.
--   Regen: a cover of another artist, released without the tick.
--   Ochtend: an original released with the tick.
INSERT INTO workspaces(id,name,slug) VALUES (1,'Maanzaad','maanzaad');
INSERT INTO members(id,workspace_id,display_name) VALUES (1,1,'Anna');
INSERT INTO songs(id,workspace_id,title,artist,status) VALUES
 (1,1,'Nachtvlinder','MAANZAAD','klaar'),(2,1,'Regen','Koper','klaar'),(3,1,'Ochtend','','klaar');
INSERT INTO revisions(id,song_id,author_id,body) VALUES
 (1,1,1,'Title: Nachtvlinder
Artist: MAANZAAD

[Couplet]
Am   F    C    G
'),
 (2,2,1,'Title: Regen
Artist: Koper

[Couplet]
D    A    Bm   G
'),
 (3,3,1,'Title: Ochtend

[Couplet]
C    G    Am   F
');
UPDATE songs SET head_revision_id=id;
INSERT INTO recordings(id,workspace_id,name,day,uploaded_by,ext,mime,size,received,state,duration,visibility,kind,song_id) VALUES
 (1,1,'Nachtvlinder','2026-11-02',1,'wav','audio/wav',44,44,'published',12,'band','home',1),
 (2,1,'Regen','2026-11-02',1,'wav','audio/wav',44,44,'published',12,'band','home',2),
 (3,1,'Ochtend','2026-11-02',1,'wav','audio/wav',44,44,'published',12,'band','home',3);
INSERT INTO releases(id,workspace_id,recording_id,title,day,audience,own_work,kind,state,created_by,created_at,updated_at) VALUES
 (1,1,1,'Nachtvlinder','2026-11-02','aanhang',0,'demo','live',1,unixepoch()*1000-86400000,unixepoch()*1000-86400000),
 (2,1,2,'Regen','2026-11-02','aanhang',0,'demo','live',1,unixepoch()*1000-86400000,unixepoch()*1000-86400000),
 (3,1,3,'Ochtend','2026-11-02','aanhang',1,'demo','live',1,unixepoch()*1000-86400000,unixepoch()*1000-86400000);
