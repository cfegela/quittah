-- Quittah no longer keeps Google profile photos: avatars are an initial in a colored circle.
-- Dropping the column also deletes every photo address stored so far.
ALTER TABLE users DROP COLUMN picture;
