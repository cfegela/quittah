-- Daily logging reminder emails.
ALTER TABLE users ADD COLUMN reminders_enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN unsubscribe_token TEXT;
UPDATE users SET unsubscribe_token = lower(hex(randomblob(16))) WHERE unsubscribe_token IS NULL;
CREATE UNIQUE INDEX users_unsubscribe_token ON users(unsubscribe_token);

-- One row per reminder sent, so each one goes out at most once.
CREATE TABLE reminder_log (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,        -- the local day the reminder is about
  kind TEXT NOT NULL,        -- 'evening' | 'morning'
  sent_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, date, kind)
);
