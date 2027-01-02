-- Deleting a personal activity deletes its logs (ON DELETE CASCADE); this index keeps that from scanning every log.
CREATE INDEX personal_entries_activity ON personal_entries(activity_id);
