-- 0158 gave every legacy row a required part, including backing vocals.
-- Match the backing instrument and its catalogue aliases, never lead vocals.
UPDATE band_lineup SET own_part=0 WHERE own_part=1 AND lower(trim(role)) IN
 ('tweede stem','backing','backings','backing vocals','backingvocals','achtergrondzang','koor','harmoniezang','harmony','harmonies','samenzang','stem');
UPDATE event_lineup SET own_part=0 WHERE own_part=1 AND lower(trim(role)) IN
 ('tweede stem','backing','backings','backing vocals','backingvocals','achtergrondzang','koor','harmoniezang','harmony','harmonies','samenzang','stem');
