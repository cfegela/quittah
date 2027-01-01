-- Logs are shared again: one entry counts in every league the player is in that counts that activity (custom
-- activities only in their own league). Scores still start on the day a player joined each league.
--
-- Entries logged per league since 0014 are merged. Where the same activity was logged in more than one league
-- on the same day, the league with the most entries is kept and the others dropped, so nothing counts twice.
WITH counts AS (
  SELECT user_id, date, type, COALESCE(league_id, '') AS lg, COUNT(*) AS n
  FROM entries GROUP BY user_id, date, type, COALESCE(league_id, '')
),
keep AS (
  SELECT c.user_id, c.date, c.type, (
    SELECT c2.lg FROM counts c2
    WHERE c2.user_id = c.user_id AND c2.date = c.date AND c2.type = c.type
    ORDER BY c2.n DESC, c2.lg LIMIT 1
  ) AS lg
  FROM counts c GROUP BY c.user_id, c.date, c.type
)
DELETE FROM entries WHERE NOT EXISTS (
  SELECT 1 FROM keep k
  WHERE k.user_id = entries.user_id AND k.date = entries.date AND k.type = entries.type
    AND k.lg = COALESCE(entries.league_id, '')
);

UPDATE entries SET league_id = NULL WHERE league_id IS NOT NULL;
