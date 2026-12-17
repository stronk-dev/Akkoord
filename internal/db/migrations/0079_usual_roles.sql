-- Keep the existing lineup until its owner chooses occasional instruments.
ALTER TABLE member_roles ADD COLUMN usual INTEGER NOT NULL DEFAULT 1 CHECK (usual IN (0, 1));
