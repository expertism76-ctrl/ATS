// ==========================================
// PostgreSQL DDL Generator (`schema.sql`)
// Produces a normalized relational schema matching the 9 CRM & ATS entities.
// ==========================================

export const POSTGRES_SCHEMA_SQL = `-- Expertism CRM & ATS Relational Schema (PostgreSQL 15+)
-- Generated from normalized application data model

BEGIN;

-- 1. CLIENTS
CREATE TABLE IF NOT EXISTS clients (
  id                TEXT PRIMARY KEY,
  company_type      TEXT NOT NULL DEFAULT '',
  company_name      TEXT NOT NULL,
  reg_number        TEXT NOT NULL DEFAULT '',
  industry          TEXT NOT NULL DEFAULT '',
  about_us          TEXT NOT NULL DEFAULT '',
  website           TEXT NOT NULL DEFAULT '',
  status            TEXT NOT NULL DEFAULT 'Lead' CHECK (status IN ('Lead', 'Active', 'Inactive')),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_clients_company_name ON clients (LOWER(company_name));
CREATE INDEX IF NOT EXISTS idx_clients_status ON clients (status);

-- 2. CLIENT CONTACTS (email is intentionally NOT unique to support shared inboxes)
CREATE TABLE IF NOT EXISTS client_contacts (
  id                  TEXT PRIMARY KEY, -- Preserves legacy Zoho 'Contact Id'
  client_id           TEXT REFERENCES clients (id) ON DELETE SET NULL,
  first_name          TEXT NOT NULL DEFAULT '',
  last_name           TEXT NOT NULL DEFAULT '',
  full_name           TEXT NOT NULL DEFAULT '',
  email               TEXT NOT NULL DEFAULT '',
  secondary_email     TEXT NOT NULL DEFAULT '',
  job_title           TEXT NOT NULL DEFAULT '',
  department          TEXT NOT NULL DEFAULT '',
  division            TEXT NOT NULL DEFAULT '',
  team                TEXT NOT NULL DEFAULT '',
  work_phone          TEXT NOT NULL DEFAULT '',
  mobile              TEXT NOT NULL DEFAULT '',
  linkedin_url        TEXT NOT NULL DEFAULT '',
  is_primary_contact  BOOLEAN NOT NULL DEFAULT FALSE,
  contact_stage       TEXT NOT NULL DEFAULT 'Active' CHECK (contact_stage IN ('Active', 'Lead')),
  mailing_street      TEXT NOT NULL DEFAULT '',
  mailing_city        TEXT NOT NULL DEFAULT '',
  mailing_state       TEXT NOT NULL DEFAULT '',
  mailing_zip         TEXT NOT NULL DEFAULT '',
  mailing_country     TEXT NOT NULL DEFAULT '',
  owner_name          TEXT NOT NULL DEFAULT '',
  source              TEXT NOT NULL DEFAULT '',
  opt_in_status       TEXT NOT NULL DEFAULT '',
  email_opt_out       BOOLEAN NOT NULL DEFAULT FALSE,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_client_contacts_client_id ON client_contacts (client_id);
CREATE INDEX IF NOT EXISTS idx_client_contacts_email ON client_contacts (LOWER(email));

-- 3. CANDIDATES
CREATE TABLE IF NOT EXISTS candidates (
  id                        TEXT PRIMARY KEY, -- Preserves legacy Zoho 'Candidate Id'
  legacy_code               TEXT NOT NULL DEFAULT '', -- Zoho 'Candidate ID' (e.g. CAN-123)
  first_name                TEXT NOT NULL DEFAULT '',
  last_name                 TEXT NOT NULL DEFAULT '',
  full_name                 TEXT NOT NULL DEFAULT '',
  email                     TEXT NOT NULL DEFAULT '',
  secondary_email           TEXT NOT NULL DEFAULT '',
  phone                     TEXT NOT NULL DEFAULT '',
  mobile                    TEXT NOT NULL DEFAULT '',
  id_number                 TEXT NOT NULL DEFAULT '',
  passport_number           TEXT NOT NULL DEFAULT '',
  date_of_birth             TEXT NOT NULL DEFAULT '',
  citizenship               TEXT NOT NULL DEFAULT '',
  street                    TEXT NOT NULL DEFAULT '',
  city                      TEXT NOT NULL DEFAULT '',
  state_province            TEXT NOT NULL DEFAULT '',
  zip_code                  TEXT NOT NULL DEFAULT '',
  country                   TEXT NOT NULL DEFAULT '',
  region                    TEXT NOT NULL DEFAULT '',
  municipality              TEXT NOT NULL DEFAULT '',
  current_location          TEXT NOT NULL DEFAULT '',
  open_to_relocation        BOOLEAN NOT NULL DEFAULT FALSE,
  current_employer          TEXT NOT NULL DEFAULT '',
  current_job_title         TEXT NOT NULL DEFAULT '',
  experience_years          NUMERIC(6, 2) NOT NULL DEFAULT 0,
  highest_qualification     TEXT NOT NULL DEFAULT '',
  notice_period             TEXT NOT NULL DEFAULT '',
  skill_set                 TEXT[] NOT NULL DEFAULT '{}',
  top_technical_skills      TEXT NOT NULL DEFAULT '',
  technologies_tools        TEXT NOT NULL DEFAULT '',
  certifications            TEXT[] NOT NULL DEFAULT '{}',
  candidate_summary         TEXT NOT NULL DEFAULT '',
  linkedin_url              TEXT NOT NULL DEFAULT '',
  sharepoint_url            TEXT NOT NULL DEFAULT '',
  currency                  TEXT NOT NULL DEFAULT 'ZAR',
  current_salary            NUMERIC(14, 2) NOT NULL DEFAULT 0,
  expected_salary           NUMERIC(14, 2) NOT NULL DEFAULT 0,
  current_rate              NUMERIC(14, 2) NOT NULL DEFAULT 0,
  expected_rate             NUMERIC(14, 2) NOT NULL DEFAULT 0,
  rate_to_client            NUMERIC(14, 2) NOT NULL DEFAULT 0,
  current_annual_package    NUMERIC(14, 2) NOT NULL DEFAULT 0,
  current_benefits          TEXT NOT NULL DEFAULT '',
  annual_leave_days         INTEGER NOT NULL DEFAULT 0,
  open_to_contract          BOOLEAN NOT NULL DEFAULT FALSE,
  open_to_permanent         BOOLEAN NOT NULL DEFAULT TRUE,
  candidate_status          TEXT NOT NULL DEFAULT '',
  candidate_stage           TEXT NOT NULL DEFAULT 'Sourced',
  source                    TEXT NOT NULL DEFAULT '',
  origin                    TEXT NOT NULL DEFAULT '',
  is_active                 BOOLEAN NOT NULL DEFAULT TRUE,
  is_hot                    BOOLEAN NOT NULL DEFAULT FALSE,
  is_fresh                  BOOLEAN NOT NULL DEFAULT FALSE,
  is_unqualified            BOOLEAN NOT NULL DEFAULT FALSE,
  reason_for_rejection      TEXT NOT NULL DEFAULT '',
  rating                    NUMERIC(4, 2) NOT NULL DEFAULT 0,
  qualified                 BOOLEAN NOT NULL DEFAULT FALSE,
  technical_recruiter       TEXT NOT NULL DEFAULT '',
  sent_to_recruitment_lead  BOOLEAN NOT NULL DEFAULT FALSE,
  sent_to_technical_lead    BOOLEAN NOT NULL DEFAULT FALSE,
  tl_approved               BOOLEAN NOT NULL DEFAULT FALSE,
  rl_approved               BOOLEAN NOT NULL DEFAULT FALSE,
  assignment_completed      BOOLEAN NOT NULL DEFAULT FALSE,
  assignment_location       TEXT NOT NULL DEFAULT '',
  tech_assignment           TEXT NOT NULL DEFAULT '',
  ikm_tested                BOOLEAN NOT NULL DEFAULT FALSE,
  ikm_1_subject             TEXT NOT NULL DEFAULT '',
  ikm_1_score               TEXT NOT NULL DEFAULT '',
  ikm_1_percentile          TEXT NOT NULL DEFAULT '',
  ikm_2_subject             TEXT NOT NULL DEFAULT '',
  ikm_2_score               TEXT NOT NULL DEFAULT '',
  ikm_2_percentile          TEXT NOT NULL DEFAULT '',
  created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_candidates_legacy_code ON candidates (legacy_code);
CREATE INDEX IF NOT EXISTS idx_candidates_email ON candidates (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_candidates_stage ON candidates (candidate_stage);

-- 4. CANDIDATE EXPERIENCE
CREATE TABLE IF NOT EXISTS candidate_experience (
  id            TEXT PRIMARY KEY, -- Preserves legacy 'TABULARROWID'
  candidate_id  TEXT NOT NULL REFERENCES candidates (id) ON DELETE CASCADE,
  job_title     TEXT NOT NULL DEFAULT '', -- 'Occupation / Title'
  company       TEXT NOT NULL DEFAULT '',
  start_date    TEXT NOT NULL DEFAULT '', -- 'Work Duration_From'
  end_date      TEXT NOT NULL DEFAULT '', -- 'Work Duration_To'
  is_current    BOOLEAN NOT NULL DEFAULT FALSE,
  summary       TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_candidate_experience_candidate_id ON candidate_experience (candidate_id);

-- 5. CANDIDATE EDUCATION
CREATE TABLE IF NOT EXISTS candidate_education (
  id                  TEXT PRIMARY KEY, -- Preserves legacy 'TABULARROWID'
  candidate_id        TEXT NOT NULL REFERENCES candidates (id) ON DELETE CASCADE,
  degree              TEXT NOT NULL DEFAULT '',
  major               TEXT NOT NULL DEFAULT '', -- 'Major / Department'
  start_date          TEXT NOT NULL DEFAULT '', -- 'Duration_From'
  end_date            TEXT NOT NULL DEFAULT '', -- 'Duration_To'
  institution         TEXT NOT NULL DEFAULT '', -- 'Institute / School'
  currently_pursuing  BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_candidate_education_candidate_id ON candidate_education (candidate_id);

-- 6. JOBS
CREATE TABLE IF NOT EXISTS jobs (
  id                    TEXT PRIMARY KEY,
  client_id             TEXT NOT NULL REFERENCES clients (id) ON DELETE CASCADE,
  hiring_manager_id     TEXT REFERENCES client_contacts (id) ON DELETE SET NULL,
  title                 TEXT NOT NULL,
  employment_type       TEXT NOT NULL DEFAULT 'Full-Time',
  location              TEXT NOT NULL DEFAULT '',
  rate_or_salary_range  TEXT NOT NULL DEFAULT '',
  status                TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'On Hold', 'Filled', 'Closed')),
  description           TEXT NOT NULL DEFAULT '',
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_jobs_client_id ON jobs (client_id);
CREATE INDEX IF NOT EXISTS idx_jobs_hiring_manager_id ON jobs (hiring_manager_id);
CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs (status);

-- 7. APPLICATIONS
CREATE TABLE IF NOT EXISTS applications (
  id            TEXT PRIMARY KEY,
  job_id        TEXT NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
  candidate_id  TEXT NOT NULL REFERENCES candidates (id) ON DELETE CASCADE,
  stage         TEXT NOT NULL DEFAULT 'Sourced' CHECK (stage IN ('Sourced', 'Screened', 'Submitted', 'Interview', 'Offer', 'Placed', 'Rejected')),
  status        TEXT NOT NULL DEFAULT 'Active',
  notes         TEXT NOT NULL DEFAULT '',
  applied_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_applications_job_id ON applications (job_id);
CREATE INDEX IF NOT EXISTS idx_applications_candidate_id ON applications (candidate_id);
CREATE INDEX IF NOT EXISTS idx_applications_stage ON applications (stage);

-- 8. INTERVIEWS
CREATE TABLE IF NOT EXISTS interviews (
  id                 TEXT PRIMARY KEY,
  application_id     TEXT NOT NULL REFERENCES applications (id) ON DELETE CASCADE,
  scheduled_at       TIMESTAMPTZ NOT NULL,
  format             TEXT NOT NULL DEFAULT 'Video' CHECK (format IN ('Video', 'In-Person', 'Phone')),
  interviewer_names  TEXT NOT NULL DEFAULT '',
  feedback           TEXT NOT NULL DEFAULT '',
  outcome            TEXT NOT NULL DEFAULT 'Scheduled'
);

CREATE INDEX IF NOT EXISTS idx_interviews_application_id ON interviews (application_id);

-- 9. NOTES
CREATE TABLE IF NOT EXISTS notes (
  id            TEXT PRIMARY KEY, -- Preserves legacy Zoho 'Note Id'
  owner_name    TEXT NOT NULL DEFAULT '',
  note_type     TEXT NOT NULL DEFAULT '',
  content       TEXT NOT NULL DEFAULT '',
  module        TEXT NOT NULL DEFAULT '',
  parent_id     TEXT NOT NULL DEFAULT '',
  candidate_id  TEXT REFERENCES candidates (id) ON DELETE CASCADE,
  client_id     TEXT REFERENCES clients (id) ON DELETE CASCADE,
  contact_id    TEXT REFERENCES client_contacts (id) ON DELETE CASCADE,
  job_id        TEXT REFERENCES jobs (id) ON DELETE CASCADE,
  interview_id  TEXT REFERENCES interviews (id) ON DELETE CASCADE,
  created_by    TEXT NOT NULL DEFAULT '',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notes_candidate_id ON notes (candidate_id);
CREATE INDEX IF NOT EXISTS idx_notes_client_id ON notes (client_id);
CREATE INDEX IF NOT EXISTS idx_notes_contact_id ON notes (contact_id);
CREATE INDEX IF NOT EXISTS idx_notes_job_id ON notes (job_id);
CREATE INDEX IF NOT EXISTS idx_notes_interview_id ON notes (interview_id);

COMMIT;
`;

export function downloadSchemaSql(fileName = 'schema.sql'): void {
  const blob = new Blob([POSTGRES_SCHEMA_SQL], { type: 'application/sql;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
