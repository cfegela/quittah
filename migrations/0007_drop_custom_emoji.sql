-- Custom activities now show a red, yellow, or green flag based on their scoring, so the stored emoji is unused.
ALTER TABLE league_activities DROP COLUMN emoji;
