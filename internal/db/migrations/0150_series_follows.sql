-- The person follows the schedule, not the band or any individual date.
CREATE TABLE event_series_follows (
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    series_id INTEGER NOT NULL REFERENCES event_series(id) ON DELETE CASCADE,
    PRIMARY KEY (account_id, series_id)
);

-- detail is the schedule and the Monday of the occurrence's local week.
-- Keep the claim across devices, profile switches and unfollow/refollow.
CREATE UNIQUE INDEX scene_series_week ON scene_notices(account_id, detail)
    WHERE kind='event' AND what='series' AND event_id IS NOT NULL;
