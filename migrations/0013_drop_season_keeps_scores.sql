-- Seasons no longer choose between keeping and resetting scores: every season starts over.
ALTER TABLE leagues DROP COLUMN season_keeps_scores;
