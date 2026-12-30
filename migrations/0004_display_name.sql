-- A name the player chooses. NULL means "use the name from Google" (users.name, refreshed on each sign-in).
ALTER TABLE users ADD COLUMN display_name TEXT;
