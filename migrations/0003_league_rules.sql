-- Co-commissioners. The commissioner is still leagues.owner_id.
ALTER TABLE league_members ADD COLUMN role TEXT NOT NULL DEFAULT 'member'; -- 'member' | 'co'

-- History of which activities each league counts. The latest row is the current rule set;
-- earlier rows let past weeks keep the rules that applied when they ended.
CREATE TABLE league_rule_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  effective_at INTEGER NOT NULL,   -- ms since epoch
  disabled TEXT NOT NULL,          -- JSON array of activity types turned off
  changed_by TEXT                  -- user id; may be a deleted user
);
CREATE INDEX league_rule_changes_league ON league_rule_changes(league_id, effective_at);
