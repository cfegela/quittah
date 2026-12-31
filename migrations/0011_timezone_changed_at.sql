-- When the player last changed their timezone (ms since epoch). Changes are limited to one a week, so a
-- timezone switch can't be used to reopen days that have closed or to log days that haven't happened yet.
ALTER TABLE users ADD COLUMN timezone_changed_at INTEGER;
