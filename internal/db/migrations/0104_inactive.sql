-- Long-unused accounts (Beheer → Mensen → Lang niet gebruikt, store/
-- inactive.go): an account's last use also counts what it wrote. These
-- indexes make "the newest message, song revision or recording by this
-- member" one index lookup per member, so the list stays cheap. No new
-- data is stored.
CREATE INDEX members_account ON members(account_id) WHERE account_id IS NOT NULL;
CREATE INDEX messages_author ON messages(author_id, created_at) WHERE author_id IS NOT NULL;
CREATE INDEX revisions_author ON revisions(author_id, created_at) WHERE author_id IS NOT NULL;
CREATE INDEX recordings_uploader ON recordings(uploaded_by, created_at) WHERE uploaded_by IS NOT NULL;
