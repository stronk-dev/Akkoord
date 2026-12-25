-- One set per gig (M18, migration 0280): a band at schema 0279 (just before 0280) whose
-- Zomerset two gigs share (last week's and next week's), a third gig
-- without a set, a fourth that begins with the previous set (M19) and a
-- set nobody plays yet. Fictional band and songs.
INSERT INTO workspaces(id,name,slug) VALUES (1,'Kustband','kustband');
INSERT INTO members(id,workspace_id,display_name) VALUES (1,1,'Anna');
INSERT INTO songs(id,workspace_id,title,artist,status) VALUES
 (1,1,'Kade','Voorbeeld','klaar'),(2,1,'Zomerregen','Voorbeeld','klaar'),(3,1,'Lantaarn','Voorbeeld','klaar'),(4,1,'Nachtbus','Voorbeeld','klaar');
INSERT INTO revisions(id,song_id,author_id,body) VALUES
 (1,1,1,'Title: Kade
Key: G
Tempo: 120

[Couplet]
G    C    D    G
'),
 (2,2,1,'Title: Zomerregen
Key: A
Tempo: 100

[Couplet]
A    D    E    A
'),
 (3,3,1,'Title: Lantaarn
Key: D
Tempo: 104

[Couplet]
D    G    A    D
'),
 (4,4,1,'Title: Nachtbus
Key: E
Tempo: 96

[Couplet]
E    A    B    E
');
UPDATE songs SET head_revision_id=id;
INSERT INTO setlists(id,workspace_id,name,body_json) VALUES
 (1,1,'Zomerset','{"items":[{"song":1},{"song":2},{"song":3}]}'),
 (2,1,'Herfstset','{"items":[{"song":4}]}');
INSERT INTO events(id,workspace_id,day,part,kind,state,place,setlist_id,start) VALUES
 (11,1,date('now','-7 days'),'avond','optreden','bevestigd','Strandpaviljoen',1,'21:00'),
 (12,1,date('now','+10 days'),'avond','optreden','bevestigd','Dorpsfeest',1,'21:00'),
 (13,1,date('now','+20 days'),'avond','optreden','bevestigd','Havencafé',NULL,'21:00'),
 (14,1,date('now','+30 days'),'avond','optreden','bevestigd','Feestzaal',NULL,'21:00');
