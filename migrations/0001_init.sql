-- Ids are random, so they don't tell how many records exist in the businesses you don't see.
-- Money is in cents. Days are YYYY-MM-DD in the time zone of the business. Moments are ISO in UTC.

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) WITHOUT ROWID;

-- Mixed into every password in the browser. It is not a secret. See public/login.js.
INSERT INTO settings (key, value) VALUES ('salt', lower(hex(randomblob(16))));

-- People ---------------------------------------------------------------

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  name TEXT NOT NULL,
  password_hash TEXT, -- empty for the owner, whose password is a secret of the Worker
  is_owner INTEGER NOT NULL DEFAULT 0,
  sees_all INTEGER NOT NULL DEFAULT 0,
  session INTEGER NOT NULL DEFAULT 1, -- goes up to log the user out everywhere
  last_visit_at TEXT, -- to the garden page
  last_visit_sizes TEXT, -- how big each plant was then, like { "id": "bed 2" }, to tell which ones grew
  created_at TEXT NOT NULL,
  removed_at TEXT
);
CREATE UNIQUE INDEX users_by_username ON users (username) WHERE removed_at IS NULL;

CREATE TABLE businesses (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  currency TEXT NOT NULL,
  timezone TEXT NOT NULL,
  folder_url TEXT,
  plant_sizes TEXT, -- three amounts in cents, as JSON. Empty: the usual ones for the currency
  created_at TEXT NOT NULL,
  archived_at TEXT
);

CREATE TABLE members (
  user_id TEXT NOT NULL REFERENCES users (id),
  business_id TEXT NOT NULL REFERENCES businesses (id),
  PRIMARY KEY (user_id, business_id)
) WITHOUT ROWID;

CREATE TABLE invitations (
  id TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  sees_all INTEGER NOT NULL DEFAULT 0,
  businesses TEXT NOT NULL DEFAULT '[]', -- ids, as JSON
  user_id TEXT REFERENCES users (id), -- set when the code is only for choosing a new password
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE web_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id),
  session TEXT NOT NULL,
  expires_at INTEGER NOT NULL
) WITHOUT ROWID;

-- Recent logins that failed per address, and recent app registrations. See src/login.ts.
CREATE TABLE attempts (
  who TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  since INTEGER NOT NULL
) WITHOUT ROWID;

-- The CRM --------------------------------------------------------------
-- "search" holds the words of the row in lowercase and without accents.

CREATE TABLE clients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  company TEXT,
  phone TEXT,
  email TEXT,
  source TEXT,
  referred_by TEXT REFERENCES clients (id),
  extra TEXT NOT NULL DEFAULT '{}',
  search TEXT NOT NULL,
  phone_key TEXT, -- the last ten digits, to find duplicates
  email_key TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX clients_by_phone ON clients (phone_key);
CREATE INDEX clients_by_email ON clients (email_key);

CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses (id),
  name TEXT NOT NULL,
  assignee_id TEXT REFERENCES users (id),
  search TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX projects_by_business ON projects (business_id);

CREATE TABLE project_clients (
  project_id TEXT NOT NULL REFERENCES projects (id),
  client_id TEXT NOT NULL REFERENCES clients (id),
  PRIMARY KEY (project_id, client_id)
) WITHOUT ROWID;
CREATE INDEX project_clients_by_client ON project_clients (client_id);

CREATE TABLE stages (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id),
  name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('lead', 'qualified', 'proposal', 'negotiation', 'won', 'lost', 'cancelled')),
  amount INTEGER, -- quoted
  sent_on TEXT,
  expected_close_on TEXT,
  won_on TEXT,
  ended_on TEXT, -- the day it was lost or cancelled
  reason TEXT,
  created_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX stages_by_project ON stages (project_id);

CREATE TABLE charges (
  id TEXT PRIMARY KEY,
  stage_id TEXT NOT NULL REFERENCES stages (id),
  name TEXT,
  amount INTEGER NOT NULL,
  frequency TEXT NOT NULL CHECK (frequency IN ('once', 'fortnightly', 'monthly', 'every_2_months', 'every_3_months')),
  installments INTEGER NOT NULL DEFAULT 0, -- one fixed price paid in parts, so it isn't recurring income
  starts_on TEXT NOT NULL,
  ends_on TEXT,
  day INTEGER, -- the day of the month, when it isn't the one in starts_on
  created_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX charges_by_stage ON charges (stage_id);

CREATE TABLE payments (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id),
  charge_id TEXT REFERENCES charges (id), -- empty when it is an advance for the whole project
  amount INTEGER NOT NULL,
  paid_on TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users (id),
  created_at TEXT NOT NULL,
  voided_at TEXT,
  void_reason TEXT
);
CREATE INDEX payments_by_project ON payments (project_id);

CREATE TABLE notes (
  id TEXT PRIMARY KEY,
  client_id TEXT REFERENCES clients (id),
  project_id TEXT REFERENCES projects (id),
  text TEXT NOT NULL,
  search TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users (id),
  created_at TEXT NOT NULL,
  archived_at TEXT,
  CHECK (client_id IS NOT NULL OR project_id IS NOT NULL)
);
CREATE INDEX notes_by_client ON notes (client_id);
CREATE INDEX notes_by_project ON notes (project_id);

CREATE TABLE documents (
  id TEXT PRIMARY KEY,
  client_id TEXT REFERENCES clients (id),
  project_id TEXT REFERENCES projects (id),
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  search TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users (id),
  created_at TEXT NOT NULL,
  archived_at TEXT,
  CHECK (client_id IS NOT NULL OR project_id IS NOT NULL)
);
CREATE INDEX documents_by_client ON documents (client_id);
CREATE INDEX documents_by_project ON documents (project_id);

-- With a client it is a follow-up.
CREATE TABLE todos (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id),
  client_id TEXT REFERENCES clients (id),
  text TEXT NOT NULL,
  due_on TEXT,
  done_at TEXT,
  created_by TEXT NOT NULL REFERENCES users (id),
  created_at TEXT NOT NULL,
  archived_at TEXT
);
CREATE INDEX todos_by_project ON todos (project_id);
CREATE INDEX todos_by_client ON todos (client_id);

-- Who changed what. With a business, only the people who see it can read the entry.
-- "admin" entries are about people and businesses, for those who see everything.
CREATE TABLE log (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users (id),
  action TEXT NOT NULL,
  business_id TEXT REFERENCES businesses (id),
  project_id TEXT REFERENCES projects (id),
  client_id TEXT REFERENCES clients (id),
  admin INTEGER NOT NULL DEFAULT 0,
  detail TEXT NOT NULL
);
CREATE INDEX log_by_at ON log (at);
CREATE INDEX log_by_project ON log (project_id);
CREATE INDEX log_by_client ON log (client_id);
