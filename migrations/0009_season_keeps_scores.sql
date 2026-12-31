-- 1 when the season keeps everyone's all-time running totals instead of counting only its own days.
-- The standings still freeze when the season ends.
ALTER TABLE leagues ADD COLUMN season_keeps_scores INTEGER NOT NULL DEFAULT 0;
