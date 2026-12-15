-- Recording editor levels (DESIGN §9), part of the edit document:
--   gain      the whole recording's volume in dB (-24..+24), on top of
--             normalising; playback and server renders apply it
--   norm      1 = normalised ("Normaliseren": the server's loudnorm copy, or
--             a browser gain from the peaks); 0 = the file's own level. On
--             for existing rows, which were listened to normalised.
--   peak_ref  dBFS of full scale (127) in the stored overview peaks, which the
--             browser scales to their loudest point; NULL = not measured
ALTER TABLE recordings ADD COLUMN gain REAL NOT NULL DEFAULT 0;
ALTER TABLE recordings ADD COLUMN norm INTEGER NOT NULL DEFAULT 1;
ALTER TABLE recordings ADD COLUMN peak_ref REAL;
