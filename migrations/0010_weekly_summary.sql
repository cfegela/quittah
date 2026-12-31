-- Monday weekly summary emails (an AI-written recap of last week). On by default; off from Settings or the email's link.
-- Sends are deduped in reminder_log with kind 'weekly' and date = the Monday that started the summarized week.
ALTER TABLE users ADD COLUMN weekly_summary_enabled INTEGER NOT NULL DEFAULT 1;
