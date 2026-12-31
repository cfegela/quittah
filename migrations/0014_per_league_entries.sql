-- Leagues are scored separately: every entry belongs to the league it was logged in, and a player's score
-- in a league starts on the day they joined it.
ALTER TABLE entries ADD COLUMN league_id TEXT REFERENCES leagues(id) ON DELETE CASCADE;

-- Existing entries move to each player's oldest league (usually their Default league).
UPDATE entries SET league_id = (
  SELECT m.league_id FROM league_members m WHERE m.user_id = entries.user_id ORDER BY m.joined_at LIMIT 1
);

-- That oldest league keeps the player's whole history, so it counts from when they signed up.
UPDATE league_members SET joined_at = (SELECT u.created_at FROM users u WHERE u.id = league_members.user_id)
WHERE joined_at > (SELECT u.created_at FROM users u WHERE u.id = league_members.user_id)
  AND league_id = (
    SELECT m.league_id FROM league_members m WHERE m.user_id = league_members.user_id ORDER BY m.joined_at LIMIT 1
  );

CREATE INDEX entries_league_user_date ON entries(league_id, user_id, date);

-- The league Home shows and logs into. NULL means the player's oldest league.
ALTER TABLE users ADD COLUMN current_league_id TEXT;
