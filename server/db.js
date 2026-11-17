// db.js — SQLite schema for the TDP Digital Ecosystem MVP
// One identity spine (membership_id) spans S1/S2/S3.
const Database = require("better-sqlite3");
const path = require("path");

const db = new Database(path.join(__dirname, "..", "tdp.db"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
-- ===== IDENTITY SPINE =====
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  membership_id TEXT UNIQUE NOT NULL,            -- MID, the spine across all segments
  name          TEXT NOT NULL,
  phone         TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'cadre'
                CHECK (role IN ('cadre','booth','mandal','constituency','leader','admin')),
  region        TEXT,                            -- booth/mandal/constituency label
  verified      INTEGER NOT NULL DEFAULT 0,      -- verified cadre get comms access
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  token_hash  TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  TEXT NOT NULL,
  revoked     INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ===== S1: PUBLIC HISTORY =====
CREATE TABLE IF NOT EXISTS timeline_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT NOT NULL,
  event_date  TEXT NOT NULL,
  end_date    TEXT,
  category    TEXT NOT NULL,
  summary     TEXT NOT NULL,
  source_ids  TEXT NOT NULL DEFAULT '[]',        -- JSON array of source ids
  verification_status TEXT NOT NULL DEFAULT 'verified'
              CHECK (verification_status IN ('verified','flagged','pending'))
);
CREATE TABLE IF NOT EXISTS election_results (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  election_year  INTEGER NOT NULL,
  election_type  TEXT NOT NULL DEFAULT 'assembly',
  jurisdiction   TEXT NOT NULL,                  -- 'undivided_ap' | 'andhra_pradesh' | 'loksabha'
  total_seats    INTEGER,
  seats_won      INTEGER,                        -- null = figure not yet source-verified
  vote_share     REAL,
  source_id      INTEGER REFERENCES sources(id),
  bifurcation_note TEXT
);
CREATE TABLE IF NOT EXISTS programmes (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  name              TEXT NOT NULL,
  description       TEXT,
  announced_date    TEXT,
  go_number         TEXT,
  beneficiary_group TEXT,
  benefit_amount    TEXT,
  status            TEXT NOT NULL DEFAULT 'announced'
                    CHECK (status IN ('announced','approved','funded','launched','active','evaluated')),
  as_of_date        TEXT,
  source_ids        TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS sources (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  publisher     TEXT NOT NULL,
  source_title  TEXT NOT NULL,
  publication_date TEXT,
  url           TEXT,
  checked_at    TEXT,
  reliability_note TEXT
);

-- ===== S2: SURVEY & REWARD ENGINE =====
CREATE TABLE IF NOT EXISTS surveys (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT NOT NULL,
  description TEXT,
  created_by  INTEGER NOT NULL REFERENCES users(id),
  status      TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','open','closed')),
  opens_at    TEXT, closes_at TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS survey_questions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  survey_id  INTEGER NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  qtext      TEXT NOT NULL,
  qtype      TEXT NOT NULL DEFAULT 'single' CHECK (qtype IN ('single','multi','text','rating')),
  options    TEXT NOT NULL DEFAULT '[]'          -- JSON array
);
CREATE TABLE IF NOT EXISTS survey_assignments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  survey_id  INTEGER NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  UNIQUE (survey_id, user_id)
);
CREATE TABLE IF NOT EXISTS survey_responses (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  survey_id   INTEGER NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  answers     TEXT NOT NULL,                     -- JSON {qid: value}
  geotag_lat  REAL, geotag_lng REAL,             -- geotagged D2D verification
  submitted_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (survey_id, user_id)
);
CREATE TABLE IF NOT EXISTS field_visits (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  booth       TEXT NOT NULL,
  lat REAL NOT NULL, lng REAL NOT NULL,
  households_reached INTEGER NOT NULL DEFAULT 0,
  notes       TEXT,
  visit_date  TEXT NOT NULL DEFAULT (datetime('now')),
  flagged     INTEGER NOT NULL DEFAULT 0         -- anti-gaming flag
);
-- Anti-gaming flags, recorded at detection time (impossible displacement,
-- duplicate response attempts). Feeds the leader anomaly-watch panel.
CREATE TABLE IF NOT EXISTS anomalies (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  kind       TEXT NOT NULL CHECK (kind IN ('impossible_displacement','duplicate_response')),
  ref_id     INTEGER,                            -- visit/survey id the flag refers to
  detail     TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS points_ledger (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  points     INTEGER NOT NULL,                   -- positive earn, negative correction
  reason      TEXT NOT NULL,                     -- 'survey_completed','field_visit','daily_cap',...
  ref_id     INTEGER,                            -- survey/visit id
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ===== S3: SECURE COMMS =====
CREATE TABLE IF NOT EXISTS channels (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  min_role   TEXT NOT NULL DEFAULT 'cadre',      -- visibility floor
  created_by INTEGER NOT NULL REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS channel_members (
  channel_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (channel_id, user_id)
);
CREATE TABLE IF NOT EXISTS messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id INTEGER REFERENCES channels(id) ON DELETE CASCADE,
  dm_to      INTEGER REFERENCES users(id),       -- set for DMs, null for channel msgs
  sender_id  INTEGER NOT NULL REFERENCES users(id),
  body       TEXT NOT NULL,
  is_broadcast INTEGER NOT NULL DEFAULT 0,        -- broadcast = leader->all-downstream
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS tasks (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  title       TEXT NOT NULL,
  description TEXT,
  assigned_by INTEGER NOT NULL REFERENCES users(id),
  assigned_to INTEGER NOT NULL REFERENCES users(id),
  due_date    TEXT,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','acknowledged'))
);
CREATE TABLE IF NOT EXISTS delivery_receipts (
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  delivered_at TEXT NOT NULL DEFAULT (datetime('now')),
  read_at    TEXT,
  PRIMARY KEY (message_id, user_id)
);

-- Indexes for the hot paths
CREATE INDEX IF NOT EXISTS idx_ledger_user ON points_ledger(user_id);
CREATE INDEX IF NOT EXISTS idx_msgs_channel ON messages(channel_id, created_at);
CREATE INDEX IF NOT EXISTS idx_visits_user ON field_visits(user_id, visit_date);
CREATE INDEX IF NOT EXISTS idx_visits_flagged ON field_visits(flagged);
CREATE INDEX IF NOT EXISTS idx_anomalies_user ON anomalies(user_id);
`);

module.exports = db;
