// ==========================================
// Normalized Relational Domain Types (CRM & ATS)
// Matches Cloud Firestore collections + PostgreSQL schema.sql
// ==========================================

export type ClientStatus = 'Lead' | 'Active' | 'Inactive';
export const CLIENT_STATUSES: ClientStatus[] = ['Lead', 'Active', 'Inactive'];

export type ContactStage = 'Active' | 'Lead';
export const CONTACT_STAGES: ContactStage[] = ['Active', 'Lead'];

export type JobStatus = 'Open' | 'On Hold' | 'Filled' | 'Closed';
export const JOB_STATUSES: JobStatus[] = ['Open', 'On Hold', 'Filled', 'Closed'];

export type JobType = 'Live Job' | 'Lead';
export const JOB_TYPES: JobType[] = ['Live Job', 'Lead'];

export type ApplicationStage =
  | 'Sourced'
  | 'Screened'
  | 'Submitted'
  | 'Interview'
  | 'Offer'
  | 'Placed'
  | 'Rejected';
export const APPLICATION_STAGES: ApplicationStage[] = [
  'Sourced',
  'Screened',
  'Submitted',
  'Interview',
  'Offer',
  'Placed',
  'Rejected',
];

export type InterviewFormat = 'Video' | 'In-Person' | 'Phone';
export const INTERVIEW_FORMATS: InterviewFormat[] = ['Video', 'In-Person', 'Phone'];

export type CandidateStage =
  | 'Sourced'
  | 'Screened'
  | 'Submitted'
  | 'Interview'
  | 'Offer'
  | 'Placed'
  | 'Rejected'
  | 'Archived';

export const CANDIDATE_STAGES: CandidateStage[] = [
  'Sourced',
  'Screened',
  'Submitted',
  'Interview',
  'Offer',
  'Placed',
  'Rejected',
  'Archived',
];

export type CandidateDocumentSlot = 'formatted_resume' | 'candidate_summary';

export type CandidateQualificationType = 'Qualified' | 'Unqualified';

export type CandidateAttachmentLabel =
  | 'Original CV'
  | 'ID'
  | 'Passport'
  | 'Formatted CV'
  | 'Candidate Summary';

export const CANDIDATE_ATTACHMENT_LABELS: CandidateAttachmentLabel[] = [
  'Original CV',
  'ID',
  'Passport',
  'Formatted CV',
  'Candidate Summary',
];

export type NoticePeriodOption =
  | ''
  | 'Immediately Available'
  | '2 Weeks'
  | '30 Days'
  | '1 Calendar Month';

export const NOTICE_PERIOD_OPTIONS: NoticePeriodOption[] = [
  '',
  'Immediately Available',
  '2 Weeks',
  '30 Days',
  '1 Calendar Month',
];

export type SalaryFrequencyOption = '' | 'Per Month' | 'Per Hour' | 'Per Annum';

export interface CandidateDocRef {
  fileName: string;
  url: string;
  sizeBytes: number;
  uploadedAt: string;
}

export const EMPTY_DOC_REF: CandidateDocRef = {
  fileName: '',
  url: '',
  sizeBytes: 0,
  uploadedAt: '',
};

export interface CandidateAttachment {
  id: string;
  label: CandidateAttachmentLabel;
  fileName: string;
  url: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
}

export const FIELD_LIMITS = {
  shortText: 120,
  mediumText: 240,
  longText: 4000,
  email: 180,
  url: 500,
  phone: 45,
  skillsMax: 40,
  certificationsMax: 25,
  languagesMax: 15,
  attachmentsMax: 20,
  emailBodyMax: 6000,
} as const;

// ==========================================
// 1. CLIENTS (clients)
// ==========================================
export interface Client {
  id: string;
  ownerId?: string;
  company_type: string;
  company_name: string;
  reg_number: string;
  industry: string;
  about_us: string;
  website: string;
  status: ClientStatus;
  // Agency CRM operational helpers
  location?: string;
  estimated_deal_value?: number;
  fee_terms?: string;
  next_follow_up?: string;
  created_at: unknown;
  updated_at: unknown;
}

// ==========================================
// 2. CLIENT CONTACTS (client_contacts)
// FK -> clients.id (nullable)
// Email is intentionally NOT unique (allows shared inboxes)
// ==========================================
export interface ClientContact {
  id: string;
  ownerId?: string;
  client_id: string | null;
  first_name: string;
  last_name: string;
  full_name: string;
  email: string;
  secondary_email: string;
  job_title: string;
  department: string;
  division: string;
  team: string;
  work_phone: string;
  mobile: string;
  linkedin_url: string;
  is_primary_contact: boolean;
  contact_stage: ContactStage;
  mailing_street: string;
  mailing_city: string;
  mailing_state: string;
  mailing_zip: string;
  mailing_country: string;
  owner_name: string;
  source: string;
  opt_in_status: string;
  email_opt_out: boolean;
  created_at: unknown;
  updated_at: unknown;
}

// ==========================================
// 3. CANDIDATES (candidates)
// ==========================================
export interface Candidate {
  id: string;
  ownerId?: string;
  legacy_code: string;
  first_name: string;
  last_name: string;
  full_name: string;
  email: string;
  secondary_email: string;
  phone: string;
  mobile: string;
  id_number: string;
  passport_number: string;
  date_of_birth: string;
  citizenship: string;
  street: string;
  city: string;
  state_province: string;
  zip_code: string;
  country: string;
  region: string;
  municipality: string;
  current_location: string;
  open_to_relocation: boolean;
  current_employer: string;
  current_job_title: string;
  experience_years: number;
  highest_qualification: string;
  notice_period: string;
  skill_set: string[];
  top_technical_skills: string;
  technologies_tools: string;
  certifications: string[];
  candidate_summary: string;
  linkedin_url: string;
  sharepoint_url: string;
  currency: string;
  current_salary: number;
  expected_salary: number;
  current_rate: number;
  expected_rate: number;
  rate_to_client: number;
  current_annual_package: number;
  current_benefits: string;
  annual_leave_days: number;
  open_to_contract: boolean;
  open_to_permanent: boolean;
  candidate_status: string;
  candidate_stage: CandidateStage;
  source: string;
  origin: string;
  is_active: boolean;
  is_hot: boolean;
  is_fresh: boolean;
  is_unqualified: boolean;
  reason_for_rejection: string;
  rating: number;
  qualified: boolean;
  technical_recruiter: string;
  sent_to_recruitment_lead: boolean;
  sent_to_technical_lead: boolean;
  tl_approved: boolean;
  rl_approved: boolean;
  assignment_completed: boolean;
  assignment_location: string;
  tech_assignment: string;
  ikm_tested: boolean;
  ikm_1_subject: string;
  ikm_1_score: string;
  ikm_1_percentile: string;
  ikm_2_subject: string;
  ikm_2_score: string;
  ikm_2_percentile: string;
  // Document Studio & Agency workflow fields
  speculative_pitch?: string;
  salary_frequency?: SalaryFrequencyOption;
  languages?: string[];
  source_file_name?: string;
  cv_parsed?: boolean;
  formatted_resume_generated?: boolean;
  candidate_summary_generated?: boolean;
  formatted_resume_doc?: CandidateDocRef;
  candidate_summary_doc?: CandidateDocRef;
  attachments?: CandidateAttachment[];
  candidate_type?: CandidateQualificationType;
  created_at: unknown;
  updated_at: unknown;
}

// ==========================================
// 4. CANDIDATE EXPERIENCE (candidate_experience)
// FK -> candidates.id
// ==========================================
export interface CandidateExperience {
  id: string; // 'TABULARROWID'
  ownerId?: string;
  candidate_id: string;
  job_title: string; // 'Occupation / Title'
  company: string;
  start_date: string; // 'Work Duration_From'
  end_date: string; // 'Work Duration_To'
  is_current: boolean;
  summary: string;
  industry?: string;
  anonymized_summary?: string;
  created_at?: unknown;
  updated_at?: unknown;
}

// ==========================================
// 5. CANDIDATE EDUCATION (candidate_education)
// FK -> candidates.id
// ==========================================
export interface CandidateEducation {
  id: string; // 'TABULARROWID'
  ownerId?: string;
  candidate_id: string;
  degree: string;
  major: string; // 'Major / Department'
  start_date: string; // 'Duration_From'
  end_date: string; // 'Duration_To'
  institution: string; // 'Institute / School'
  currently_pursuing: boolean;
  created_at?: unknown;
  updated_at?: unknown;
}

// ==========================================
// 6. JOBS (jobs)
// FK -> clients.id, hiring_manager_id -> client_contacts.id (nullable)
// ==========================================
export interface Job {
  id: string;
  ownerId?: string;
  client_id: string;
  hiring_manager_id: string | null;
  title: string;
  employment_type: string;
  location: string;
  rate_or_salary_range: string;
  status: JobStatus;
  description: string;
  // Agency requisition extensions
  job_type: JobType;
  department?: string;
  fee_percentage?: number;
  priority?: 'Normal' | 'High' | 'Urgent';
  required_skills?: string[];
  created_at: unknown;
  updated_at: unknown;
}

// ==========================================
// 7. APPLICATIONS (applications)
// FK -> jobs.id, candidate_id -> candidates.id
// ==========================================
export interface Application {
  id: string;
  ownerId?: string;
  job_id: string;
  candidate_id: string;
  stage: ApplicationStage;
  status: string;
  notes: string;
  applied_at: unknown;
  updated_at: unknown;
  // Submission tracking helpers
  client_id?: string | null;
  recipient_email?: string;
  email_template_id?: string;
  email_subject?: string;
  email_body?: string;
  attached_doc_type?: CandidateDocumentSlot;
  attached_doc_name?: string;
  attached_doc_url?: string;
}

// ==========================================
// 8. INTERVIEWS (interviews)
// FK -> applications.id
// ==========================================
export interface Interview {
  id: string;
  ownerId?: string;
  application_id: string;
  scheduled_at: string;
  format: InterviewFormat;
  interviewer_names: string;
  feedback: string;
  outcome: string;
  created_at?: unknown;
  updated_at?: unknown;
}

// ==========================================
// 9. NOTES (notes)
// Nullable FKs -> candidate_id, client_id, contact_id, job_id, interview_id
// ==========================================
export interface Note {
  id: string; // 'Note Id'
  ownerId?: string;
  owner_name: string;
  note_type: string;
  content: string;
  module: string;
  parent_id: string;
  candidate_id: string | null;
  client_id: string | null;
  contact_id: string | null;
  job_id: string | null;
  interview_id: string | null;
  created_by: string;
  created_at: unknown;
  updated_at: unknown;
}

// ==========================================
// Templates & Workspace Activity Types
// ==========================================
export interface EmailTemplate {
  id: string;
  ownerId: string;
  name: string;
  targetJobType: JobType;
  isDefault: boolean;
  subject: string;
  body: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export type DocumentLayoutStyle = 'executive' | 'classic' | 'modern_split' | 'compact_brief';
export type DocumentFontFamily = 'sans' | 'serif' | 'editorial';
export type DocumentHeaderAlignment = 'left' | 'center';
export type DocumentHeadingStyle = 'underline' | 'shaded_bar' | 'minimal_caps';
export type DocumentDensity = 'compact' | 'standard' | 'spacious';
export type DocumentSkillsLayout = 'inline_dots' | 'columns';

export type DocumentSectionId =
  | 'recruiter_notes'
  | 'summary'
  | 'skills'
  | 'experience'
  | 'education'
  | 'certifications';

export const DOCUMENT_SECTION_IDS: DocumentSectionId[] = [
  'recruiter_notes',
  'summary',
  'skills',
  'experience',
  'education',
  'certifications',
];

export interface DocumentTemplate {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  documentType: CandidateDocumentSlot;
  isDefault: boolean;
  layoutStyle: DocumentLayoutStyle;
  accentColor: string;
  fontFamily: DocumentFontFamily;
  headerAlignment: DocumentHeaderAlignment;
  sectionHeadingStyle: DocumentHeadingStyle;
  density: DocumentDensity;
  skillsLayout: DocumentSkillsLayout;
  agencyBrandName: string;
  agencySubtitle: string;
  footerText: string;
  confidentialityClause: string;
  includeAgencyHeader: boolean;
  includeFooter: boolean;
  includeContactDetails: boolean;
  includeLocation: boolean;
  includeIdAndCitizenship: boolean;
  includeSalaryAndNotice: boolean;
  useAnonymizedWorkHistory: boolean;
  includeSummarySection: boolean;
  includeSkillsSection: boolean;
  includeExperienceSection: boolean;
  includeEducation: boolean;
  includeCertificationsSection: boolean;
  includeRecruiterNotes: boolean;
  sectionOrder: DocumentSectionId[];
  sectionTitles: Record<DocumentSectionId, string>;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface Activity {
  id: string;
  ownerId: string;
  entityType: 'Candidate' | 'Job' | 'Client' | 'Application' | 'Contact' | 'Note' | 'Interview';
  entityId: string;
  entityName: string;
  actionType:
    | 'CV Parsed'
    | 'Stage Moved'
    | 'Lead Converted'
    | 'Client Call'
    | 'Note Logged'
    | 'Job Created'
    | 'Contact Added'
    | 'Candidate Submitted'
    | 'Document Generated'
    | 'Document Uploaded'
    | 'Document Template Saved'
    | 'Migration Imported';
  summary: string;
  createdAt: unknown;
}

// Legacy compatibility shape used by backend AI resume/DOCX helpers
export interface WorkHistoryEntry {
  company: string;
  role: string;
  period: string;
  industry: string;
  highlights: string;
  anonymizedSummary: string;
}

export interface EducationEntry {
  institution: string;
  degree: string;
  year: string;
}
