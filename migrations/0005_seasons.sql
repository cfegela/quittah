-- A league's current or most recent season, as local dates (inclusive). Each player's days run in their own timezone.
-- NULL means the league has never had a season, and its leaderboard shows all-time totals.
ALTER TABLE leagues ADD COLUMN season_start TEXT;
ALTER TABLE leagues ADD COLUMN season_end TEXT;
