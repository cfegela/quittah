-- Activities a league's commissioners add. They count only in that league; players log them as
-- entries with type 'custom:<id>'. Deleting one sets deleted_at: it can't be logged any more, but
-- entries already logged keep counting so past standings don't change.
CREATE TABLE league_activities (
  id TEXT PRIMARY KEY,
  league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  emoji TEXT NOT NULL,
  unit TEXT NOT NULL,
  first_points INTEGER NOT NULL,   -- points for the first entry each day
  after_points INTEGER NOT NULL,   -- points for each entry after the first that day
  daily_max INTEGER,               -- NULL = no limit
  created_by TEXT,                 -- user id; may be a deleted user
  created_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE INDEX league_activities_league ON league_activities(league_id);
