-- League message boards: a flat, text-only feed per league, visible only to its members.
CREATE TABLE league_messages (
  id TEXT PRIMARY KEY,
  league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  -- Posts go when their author deletes their account.
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  edited_at INTEGER
);
CREATE INDEX league_messages_league_time ON league_messages(league_id, created_at);

-- When each player last read each league's board, for unread counts. With no row, posts since they joined
-- the league are unread.
CREATE TABLE message_reads (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  league_id TEXT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  read_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, league_id)
);
