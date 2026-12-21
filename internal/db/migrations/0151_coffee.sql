-- Personal introductions use the contact inbox. Neither party's band
-- membership is part of the invitation.
ALTER TABLE contact_requests ADD COLUMN kind TEXT NOT NULL DEFAULT 'contact' CHECK(kind IN ('contact','coffee'));
ALTER TABLE contact_requests ADD COLUMN preference TEXT NOT NULL DEFAULT '' CHECK(preference IN ('','day','evening','weekend','jam'));
ALTER TABLE contact_requests ADD COLUMN from_label TEXT NOT NULL DEFAULT '';
CREATE INDEX contact_coffee_pair ON contact_requests(from_account,to_account,created_at) WHERE kind='coffee';
