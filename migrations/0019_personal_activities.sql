-- Personal activities: a player's own, unscored things to track, flagged green (do more) or red (avoid).
-- Only the player sees them. Their logs live apart from `entries`, so no league score or check-in sees them.
CREATE TABLE personal_activities (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  flag TEXT NOT NULL CHECK (flag IN ('green', 'red')),
  created_at INTEGER NOT NULL
);
CREATE INDEX personal_activities_user ON personal_activities(user_id);

-- Deleting a personal activity deletes its logs.
CREATE TABLE personal_entries (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  activity_id TEXT NOT NULL REFERENCES personal_activities(id) ON DELETE CASCADE,
  date TEXT NOT NULL,        -- player's local YYYY-MM-DD
  created_at INTEGER NOT NULL
);
CREATE INDEX personal_entries_user_date ON personal_entries(user_id, date);
