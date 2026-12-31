-- Seasons are numbered and always running. A season ends at midnight on its end date (a Sunday) in each
-- player's timezone; the next one starts on Monday with no end date, and league scores start over.
--   leagues.season_number: the current season. season_start NULL means Season 1 from when the league began.
--   league_seasons: finished seasons, with their final standings once the last day can't be logged any more.
ALTER TABLE leagues ADD COLUMN season_number INTEGER NOT NULL DEFAULT 1;

CREATE TABLE league_seasons (
  league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  start_date TEXT,           -- NULL for a Season 1 that counted everything since the league began
  end_date TEXT NOT NULL,
  standings TEXT,            -- JSON [{userId, name, score, rank}], filled in when the season is final
  finalized_at INTEGER,
  PRIMARY KEY (league_id, number)
);

-- Seasons that kept everyone's running totals now count from the league's start, like any Season 1.
UPDATE leagues SET season_start = NULL WHERE season_keeps_scores = 1;
