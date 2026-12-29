-- Domains that we watch (examples.json, decision 0008): what became of
-- looking each one up.
CREATE TABLE watched (
	name TEXT PRIMARY KEY,
	-- The first and last days on which we learnt what DS records it had,
	-- even if that was none. NULL if we never have.
	first_looked TEXT,
	last_looked TEXT,
	-- The last day on which we tried and, if that failed, why.
	last_tried TEXT NOT NULL,
	why TEXT
) WITHOUT ROWID;

-- The spans of days on which each had a pair, with the newest proof of each. A
-- pair that went and came back has a row for each time.
CREATE TABLE watched_pairs (
	name TEXT NOT NULL,
	algorithm INTEGER NOT NULL,
	digest_type INTEGER NOT NULL,
	first TEXT NOT NULL,
	last TEXT NOT NULL,
	proved_at INTEGER NOT NULL,
	server TEXT NOT NULL,
	verdict TEXT NOT NULL,
	PRIMARY KEY (name, algorithm, digest_type, first)
) WITHOUT ROWID;
