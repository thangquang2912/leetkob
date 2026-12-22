export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  user_id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin', 'ta', 'student')),
  display_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT
);

CREATE TABLE IF NOT EXISTS classes (
  class_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  invite_code TEXT UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS class_members (
  class_id TEXT NOT NULL REFERENCES classes(class_id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('ta', 'student')),
  PRIMARY KEY (class_id, user_id)
);

CREATE TABLE IF NOT EXISTS labs (
  lab_id TEXT PRIMARY KEY,
  class_id TEXT NOT NULL REFERENCES classes(class_id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  statement TEXT NOT NULL,
  deadline TEXT,
  cpu_time_limit_ms INTEGER NOT NULL DEFAULT 1000,
  memory_limit_mb INTEGER NOT NULL DEFAULT 256,
  published_at TEXT,
  created_by TEXT NOT NULL REFERENCES users(user_id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS lab_tests (
  test_id TEXT PRIMARY KEY,
  lab_id TEXT NOT NULL REFERENCES labs(lab_id) ON DELETE CASCADE,
  test_index INTEGER NOT NULL,
  input_text TEXT NOT NULL,
  expected_output TEXT NOT NULL,
  UNIQUE (lab_id, test_index)
);

CREATE TABLE IF NOT EXISTS lab_constraints (
  constraint_id TEXT NOT NULL,
  lab_id TEXT NOT NULL REFERENCES labs(lab_id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  deduction REAL NOT NULL,
  sort_order INTEGER NOT NULL,
  PRIMARY KEY (lab_id, constraint_id)
);

CREATE TABLE IF NOT EXISTS submissions (
  submission_id TEXT PRIMARY KEY,
  lab_id TEXT NOT NULL REFERENCES labs(lab_id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES users(user_id),
  source_code TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('queued', 'judging', 'judged', 'error')),
  judge_verdict TEXT,
  compile_output TEXT,
  submitted_at TEXT NOT NULL,
  judged_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_submissions_student
  ON submissions(lab_id, student_id, submitted_at);

-- FAQ-02: only a student's latest submission to a lab counts, whatever its verdict. The review
-- queue, the pass sample, Publish and the marks read counted submissions only.
CREATE VIEW IF NOT EXISTS counted_submissions AS
SELECT s.submission_id, s.lab_id, s.status
  FROM submissions s
 WHERE NOT EXISTS (
   SELECT 1 FROM submissions newer
    WHERE newer.lab_id = s.lab_id
      AND newer.student_id = s.student_id
      AND (newer.submitted_at > s.submitted_at
           OR (newer.submitted_at = s.submitted_at AND newer.rowid > s.rowid))
 );

CREATE TABLE IF NOT EXISTS submission_test_results (
  submission_id TEXT NOT NULL REFERENCES submissions(submission_id) ON DELETE CASCADE,
  test_index INTEGER NOT NULL,
  verdict TEXT NOT NULL,
  time_ms INTEGER NOT NULL,
  memory_kb INTEGER,
  PRIMARY KEY (submission_id, test_index)
);

CREATE TABLE IF NOT EXISTS judge_jobs (
  job_id TEXT PRIMARY KEY,
  submission_id TEXT NOT NULL UNIQUE REFERENCES submissions(submission_id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK(status IN ('queued', 'running', 'done', 'failed')),
  worker_id TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT
);

CREATE TABLE IF NOT EXISTS constraint_verdicts (
  submission_id TEXT NOT NULL REFERENCES submissions(submission_id) ON DELETE CASCADE,
  constraint_id TEXT NOT NULL,
  verdict TEXT NOT NULL CHECK(verdict IN ('pass', 'violation', 'unsure')),
  evidence_json TEXT NOT NULL,
  deduction REAL NOT NULL,
  decided_by TEXT NOT NULL CHECK(decided_by IN ('hard_rule', 'model', 'limit')),
  unsure_reason TEXT,
  reason TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (submission_id, constraint_id)
);

CREATE TABLE IF NOT EXISTS review_queue (
  review_id TEXT PRIMARY KEY,
  lab_id TEXT NOT NULL REFERENCES labs(lab_id) ON DELETE CASCADE,
  submission_id TEXT NOT NULL REFERENCES submissions(submission_id) ON DELETE CASCADE,
  constraint_id TEXT NOT NULL,
  reason TEXT NOT NULL CHECK(reason IN ('violation', 'unsure', 'sampled_pass')),
  status TEXT NOT NULL CHECK(status IN ('pending', 'reviewed')),
  ta_verdict TEXT CHECK(ta_verdict IN ('pass', 'violation') OR ta_verdict IS NULL),
  ta_evidence_json TEXT,
  ta_note TEXT,
  reviewed_by TEXT REFERENCES users(user_id),
  reviewed_at TEXT,
  queued_at TEXT NOT NULL,
  UNIQUE (submission_id, constraint_id)
);

CREATE TABLE IF NOT EXISTS llm_call_logs (
  call_id TEXT PRIMARY KEY,
  lab_id TEXT NOT NULL REFERENCES labs(lab_id) ON DELETE CASCADE,
  submission_id TEXT NOT NULL REFERENCES submissions(submission_id) ON DELETE CASCADE,
  solution TEXT NOT NULL,
  constraints_sent_json TEXT NOT NULL,
  prompt TEXT NOT NULL,
  model TEXT NOT NULL,
  provider_request_id TEXT,
  prompt_tokens INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL,
  latency_ms INTEGER NOT NULL,
  estimated_cost_usd REAL NOT NULL,
  raw_response TEXT,
  error TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  audit_id TEXT PRIMARY KEY,
  lab_id TEXT NOT NULL REFERENCES labs(lab_id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL REFERENCES users(user_id),
  action TEXT NOT NULL,
  target_id TEXT NOT NULL,
  old_value_json TEXT,
  new_value_json TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS appeals (
  appeal_id TEXT PRIMARY KEY,
  lab_id TEXT NOT NULL REFERENCES labs(lab_id) ON DELETE CASCADE,
  submission_id TEXT NOT NULL REFERENCES submissions(submission_id) ON DELETE CASCADE,
  constraint_id TEXT NOT NULL,
  student_id TEXT NOT NULL REFERENCES users(user_id),
  message TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('open', 'accepted', 'rejected')),
  created_at TEXT NOT NULL,
  UNIQUE (submission_id, constraint_id)
);

CREATE INDEX IF NOT EXISTS idx_appeals_lab ON appeals(lab_id, created_at);

-- Append-only: who changed an appeal, when and why. Rows are never updated or deleted.
CREATE TABLE IF NOT EXISTS appeal_events (
  event_seq INTEGER PRIMARY KEY AUTOINCREMENT,
  appeal_id TEXT NOT NULL REFERENCES appeals(appeal_id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK(action IN ('opened', 'accepted', 'rejected', 'reopened')),
  actor_id TEXT NOT NULL REFERENCES users(user_id),
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_appeal_events_appeal ON appeal_events(appeal_id, event_seq);

CREATE TABLE IF NOT EXISTS job_trace_contexts (
  job_id TEXT PRIMARY KEY REFERENCES judge_jobs(job_id) ON DELETE CASCADE,
  traceparent TEXT NOT NULL
);

-- One row per Idempotency-Key a student sent for a lab. A retry with the same key gets the
-- submission the first request made, so a client that retries never creates a second one.
CREATE TABLE IF NOT EXISTS submission_requests (
  lab_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  request_key TEXT NOT NULL,
  submission_id TEXT NOT NULL UNIQUE REFERENCES submissions(submission_id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (lab_id, student_id, request_key)
);
`;
