-- One watch link per night and per musician card (P0-32). The key only
-- locates the night or card: /kijken/{key} repeats every audience check on
-- each request and shows Komend, Nu live, Afgelopen or Terugkijken. It is
-- made once Live is switched on for the night, or the card is shown, and
-- stays the same across streams so a link shared before the night still
-- works during and after it. The triggers avoid OR IGNORE: an outer
-- statement's own conflict clause would override it (an upsert aborts, a
-- REPLACE would give the night a new key).
CREATE TABLE watch_links (
 key TEXT PRIMARY KEY,
 event_id INTEGER UNIQUE REFERENCES events(id) ON DELETE CASCADE,
 account_id INTEGER UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
 CHECK ((event_id IS NULL) <> (account_id IS NULL))
);
CREATE TRIGGER watch_link_live_new AFTER INSERT ON live_settings WHEN new.enabled BEGIN
 INSERT INTO watch_links(key,event_id) SELECT lower(hex(randomblob(16))),new.event_id
  WHERE NOT EXISTS(SELECT 1 FROM watch_links WHERE event_id=new.event_id);
END;
CREATE TRIGGER watch_link_live_on AFTER UPDATE OF enabled ON live_settings WHEN new.enabled BEGIN
 INSERT INTO watch_links(key,event_id) SELECT lower(hex(randomblob(16))),new.event_id
  WHERE NOT EXISTS(SELECT 1 FROM watch_links WHERE event_id=new.event_id);
END;
CREATE TRIGGER watch_link_card_new AFTER INSERT ON musician_cards WHEN new.shown BEGIN
 INSERT INTO watch_links(key,account_id) SELECT lower(hex(randomblob(16))),new.account_id
  WHERE NOT EXISTS(SELECT 1 FROM watch_links WHERE account_id=new.account_id);
END;
CREATE TRIGGER watch_link_card_on AFTER UPDATE OF shown ON musician_cards WHEN new.shown BEGIN
 INSERT INTO watch_links(key,account_id) SELECT lower(hex(randomblob(16))),new.account_id
  WHERE NOT EXISTS(SELECT 1 FROM watch_links WHERE account_id=new.account_id);
END;
INSERT INTO watch_links(key,event_id) SELECT lower(hex(randomblob(16))),event_id FROM live_settings WHERE enabled;
INSERT INTO watch_links(key,account_id) SELECT lower(hex(randomblob(16))),account_id FROM musician_cards WHERE shown;
