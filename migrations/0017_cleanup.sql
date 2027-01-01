-- Clean up after the per-league experiment: logs are shared, so entries no longer carry a league, and logged
-- days come from entries, so check-ins aren't stored.
DROP INDEX IF EXISTS entries_league_user_date;
ALTER TABLE entries DROP COLUMN league_id;
DROP TABLE IF EXISTS checkins;
