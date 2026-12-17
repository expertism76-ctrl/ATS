import {
  CANDIDATE_STAGES,
  EMPTY_DOC_REF,
  FIELD_LIMITS,
  NOTICE_PERIOD_OPTIONS,
  type CandidateAttachment,
  type CandidateAttachmentLabel,
  type CandidateDocRef,
  type CandidateStage,
  type Client,
  type ClientContact,
  type ClientStatus,
  type ContactStage,
  type EducationEntry,
  type Interview,
  type Job,
  type NoticePeriodOption,
  type SalaryFrequencyOption,
  type WorkHistoryEntry,
  type Candidate,
} from '../types';
import { generateCandidateNumber, generateRecordId } from '../services/firestoreService';

export type ZohoCsvFileRole =
  | 'candidates'
  | 'experience'
  | 'education'
  | 'contacts'
  | 'notes'
  | 'attachments'
  | 'ignored_tabular'
  | 'unknown';

export interface ZohoCsvFileClassification {
  fileName: string;
  sizeBytes: number;
  role: ZohoCsvFileRole;
  roleLabel: string;
  rowCount: number;
  headers: string[];
  warning?: string;
}

export interface AutoCreatedClientPreview {
  id: string;
  company_name: string;
  status: ClientStatus;
  linkedContactCount: number;
  alreadyExistsInDb: boolean;
}

export interface OrphanRowNotice {
  sourceFile: string;
  rowIndex: number;
  recordId: string;
  rawReference: string;
  reason: string;
}

export interface RelationalClientDraft {
  id: string;
  company_name: string;
  company_type: string;
  reg_number: string;
  industry: string;
  about_us: string;
  website: string;
  status: ClientStatus;
  location: string;
  estimated_deal_value: number;
  fee_terms: string;
  next_follow_up: string;
  alreadyExistsInDb: boolean;
}

export interface RelationalContactDraft {
  id: string;
  client_id: string | null;
  client_name_raw: string;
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
}

export interface RelationalCandidateDraft {
  id: string;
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
  speculative_pitch: string;
  salary_frequency: SalaryFrequencyOption;
  languages: string[];
  source_file_name: string;
  cv_parsed: boolean;
  formatted_resume_generated: boolean;
  candidate_summary_generated: boolean;
  formatted_resume_doc: CandidateDocRef;
  candidate_summary_doc: CandidateDocRef;
  attachments: CandidateAttachment[];
  inline_description_note: string;
}

export interface RelationalExperienceDraft {
  id: string;
  candidate_id: string;
  job_title: string;
  company: string;
  start_date: string;
  end_date: string;
  is_current: boolean;
  summary: string;
  industry: string;
  anonymized_summary: string;
}

export interface RelationalEducationDraft {
  id: string;
  candidate_id: string;
  degree: string;
  major: string;
  start_date: string;
  end_date: string;
  institution: string;
  currently_pursuing: boolean;
}

export interface RelationalNoteDraft {
  id: string;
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
}

export interface ZohoRelationalBundle {
  files: ZohoCsvFileClassification[];
  clients: RelationalClientDraft[];
  contacts: RelationalContactDraft[];
  candidates: RelationalCandidateDraft[];
  experience: RelationalExperienceDraft[];
  education: RelationalEducationDraft[];
  notes: RelationalNoteDraft[];
  autoCreatedClients: AutoCreatedClientPreview[];
  orphanRows: OrphanRowNotice[];
  stats: {
    candidateRows: number;
    experienceRows: number;
    educationRows: number;
    contactRows: number;
    noteRows: number;
    attachmentRows: number;
    autoCreatedClientsCount: number;
    contactsLinkedToClients: number;
    contactsUnassignedClient: number;
    experienceLinked: number;
    educationLinked: number;
    notesLinked: number;
    orphanCount: number;
    approvalConsolidatedCount: number;
  };
  warnings: string[];
}

export interface AssembledZohoCandidate {
  zohoCandidateId: string;
  legacy_code: string;
  first_name: string;
  last_name: string;
  full_name: string;
  current_job_title: string;
  current_employer: string;
  email: string;
  secondary_email: string;
  mobile: string;
  phone: string;
  linkedin_url: string;
  sharepoint_url: string;
  street: string;
  city: string;
  state_province: string;
  zip_code: string;
  country: string;
  region: string;
  municipality: string;
  current_location: string;
  citizenship: string;
  passport_number: string;
  id_number: string;
  date_of_birth: string;
  notice_period: string;
  current_salary: number;
  expected_salary: number;
  current_rate: number;
  expected_rate: number;
  rate_to_client: number;
  current_annual_package: number;
  current_benefits: string;
  annual_leave_days: number;
  salary_frequency: SalaryFrequencyOption;
  currency: string;
  experience_years: number;
  highest_qualification: string;
  candidate_summary: string;
  speculative_pitch: string;
  skill_set: string[];
  top_technical_skills: string;
  technologies_tools: string;
  certifications: string[];
  languages: string[];
  open_to_relocation: boolean;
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
  experienceRecords: RelationalExperienceDraft[];
  educationRecords: RelationalEducationDraft[];
  workHistory: WorkHistoryEntry[];
  education: EducationEntry[];
  noteRecords: RelationalNoteDraft[];
  source_file_name: string;
  cv_parsed: boolean;
  formatted_resume_generated: boolean;
  candidate_summary_generated: boolean;
  attachments: CandidateAttachment[];
  formatted_resume_doc: CandidateDocRef;
  candidate_summary_doc: CandidateDocRef;
  recruiterNotesSummary: string;
  linkedExperienceCount: number;
  linkedEducationCount: number;
  linkedNotesCount: number;
  linkedAttachmentsCount: number;
}

export interface ZohoCsvBundleSummary {
  files: ZohoCsvFileClassification[];
  candidates: AssembledZohoCandidate[];
  stats: {
    candidateRows: number;
    experienceRows: number;
    experienceMatched: number;
    educationRows: number;
    educationMatched: number;
    notesRows: number;
    notesMatched: number;
    attachmentRows: number;
    attachmentsMatched: number;
    attachmentsMappedToSlots: number;
    attachmentsLoggedToNotes: number;
    tabularFilesIgnored: number;
  };
  warnings: string[];
}

export function normalizeZohoEmail(val: string | undefined): string {
  return (val ?? '').trim().toLowerCase();
}

export function normalizeZohoPersonName(val: string | undefined): string {
  return (val ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function normalizeCompanyLookupKey(val: string | undefined): string {
  return (val ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function normalizeZohoPhoneDigits(val: string | undefined): string {
  const digits = (val ?? '').replace(/\D+/g, '');
  if (digits.length >= 9) {
    return digits.slice(-9);
  }
  return digits;
}

export function sanitizeZohoFirestoreId(raw: string | undefined, fallbackPrefix: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return generateRecordId(fallbackPrefix);
  const cleaned = trimmed.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  if (/^[a-zA-Z0-9_-]{1,128}$/.test(cleaned)) {
    return cleaned;
  }
  return generateRecordId(fallbackPrefix);
}

/**
 * Generates a deterministic Firestore-safe ID from a normalized company name
 * so repeated CSV imports upsert cleanly into the same `clients` document.
 */
export function deterministicClientId(companyName: string): string {
  const norm = normalizeCompanyLookupKey(companyName);
  const slug = norm
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);

  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < norm.length; i += 1) {
    const ch = norm.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hex = `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
  return `cli_${slug || 'org'}_${hex}`.slice(0, 128);
}

function normalizeHeaderKey(header: string): string {
  return header.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function cleanZohoId(raw: string | undefined): string {
  return (raw ?? '').trim();
}

function stripZcrmPrefix(id: string): string {
  return id.trim().replace(/^zcrm_/i, '');
}

function stripHtmlAndDecode(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/\s*(p|div|li|tr|h[1-6])\s*>/gi, '\n')
    .replace(/<\s*li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function stripZohoUserMarkup(raw: string): string {
  if (!raw) return '';
  const withoutCrmTags = raw.replace(/crm\[[^\]]*\]crm/gi, ' ');
  return stripHtmlAndDecode(withoutCrmTags);
}

/**
 * RFC-4180 compliant multi-line CSV parser supporting UTF-8 BOM, CRLF/LF/CR,
 * quoted commas, escaped quotes (""), and embedded newlines inside quoted values.
 */
export function parseCsvText(rawText: string): {
  headers: string[];
  rows: Record<string, string>[];
} {
  const text = rawText.replace(/^\uFEFF/, '');
  if (!text.trim()) {
    return { headers: [], rows: [] };
  }

  const matrix: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') {
        i += 1;
      }
      row.push(field);
      if (row.some((cell) => cell.trim() !== '')) {
        matrix.push(row);
      }
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      if (row.some((cell) => cell.trim() !== '')) {
        matrix.push(row);
      }
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.trim() !== '')) {
      matrix.push(row);
    }
  }

  if (matrix.length === 0) {
    return { headers: [], rows: [] };
  }

  const rawHeaders = matrix[0].map((h, idx) => h.trim() || `col_${idx + 1}`);
  const normHeaders = rawHeaders.map(normalizeHeaderKey);
  const rows: Record<string, string>[] = [];

  for (let r = 1; r < matrix.length; r += 1) {
    const values = matrix[r];
    if (!values.some((v) => v.trim() !== '')) continue;
    const obj: Record<string, string> = {};
    for (let c = 0; c < rawHeaders.length; c += 1) {
      const val = (values[c] ?? '').trim();
      const rawKey = rawHeaders[c];
      const normKey = normHeaders[c];
      obj[rawKey] = val;
      if (normKey && !(normKey in obj)) {
        obj[normKey] = val;
      }
    }
    rows.push(obj);
  }

  return { headers: rawHeaders, rows };
}

function getCol(row: Record<string, string>, aliases: string[]): string {
  for (const alias of aliases) {
    if (alias in row && row[alias]) {
      return row[alias].trim();
    }
    const norm = normalizeHeaderKey(alias);
    if (norm in row && row[norm]) {
      return row[norm].trim();
    }
  }
  return '';
}

function hasExactKey(row: Record<string, string>, alias: string): boolean {
  if (alias in row) return true;
  const norm = normalizeHeaderKey(alias);
  return norm in row;
}

function hasAnyHeader(normSet: Set<string>, candidates: string[]): boolean {
  return candidates.some((h) => normSet.has(normalizeHeaderKey(h)));
}

function parseBoolFlag(raw: string, defaultVal = false): boolean {
  const s = raw.trim().toLowerCase();
  if (!s) return defaultVal;
  return (
    s === 'true' ||
    s === 'yes' ||
    s === 'y' ||
    s === '1' ||
    s === 'approved' ||
    s === 'checked' ||
    s === 'completed' ||
    s === 'tested' ||
    s === 'on'
  );
}

function mergeBoolAliases(row: Record<string, string>, aliases: string[]): boolean {
  for (const alias of aliases) {
    const val = getCol(row, [alias]);
    if (parseBoolFlag(val, false)) return true;
  }
  return false;
}

export function detectZohoCsvRole(
  fileName: string,
  headers: string[],
  rowCount: number
): { role: ZohoCsvFileRole; roleLabel: string } {
  const lowerName = fileName.toLowerCase();
  const normSet = new Set(headers.map(normalizeHeaderKey));

  const hasNoteCols =
    hasAnyHeader(normSet, ['Note Id', 'Note Content', 'Note Title']) ||
    (hasAnyHeader(normSet, ['Parent ID', 'Parent Id']) &&
      hasAnyHeader(normSet, ['Note Content', 'Content', 'Module']));

  const hasContactCols =
    hasAnyHeader(normSet, ['Contact Id', 'Contact_Id']) ||
    (hasAnyHeader(normSet, ['Email Opt Out', 'Opt In Status', 'Client ID']) &&
      hasAnyHeader(normSet, ['First Name', 'Last Name', 'Full Name']) &&
      !hasAnyHeader(normSet, ['Candidate Id', 'Candidate Status', 'Skill Set']));

  const hasAttachmentCols =
    hasAnyHeader(normSet, ['Attachment Category', 'Attachment Owner']) ||
    (hasAnyHeader(normSet, ['File Name', 'FileName']) &&
      hasAnyHeader(normSet, ['Size', 'File Size', 'Parent ID', 'Parent Id']));

  const hasExperienceCols =
    hasAnyHeader(normSet, [
      'Occupation / Title',
      'Occupation',
      'Work Duration_From',
      'Work Duration_To',
      'Work Duration',
      'I currently work here',
    ]) ||
    (hasAnyHeader(normSet, ['Candidate Id']) &&
      hasAnyHeader(normSet, ['Company', 'Company Name']) &&
      !hasAnyHeader(normSet, ['Email', 'First Name', 'Last Name']));

  const hasEducationCols =
    hasAnyHeader(normSet, [
      'Institute / School',
      'Institute',
      'School',
      'Major / Department',
      'Degree',
      'Currently Pursuing',
    ]) && !hasAnyHeader(normSet, ['Email', 'First Name', 'Last Name']);

  const hasCandidateMasterCols =
    hasAnyHeader(normSet, ['Candidate Id', 'Record Id', 'Candidate ID']) &&
    hasAnyHeader(normSet, [
      'Email',
      'First Name',
      'Last Name',
      'Full Name',
      'Current Job Title',
      'Skill Set',
      'Candidate Status',
      'Candidate Summary',
    ]);

  if (rowCount === 0 && (lowerName.includes('tabular') || headers.length === 0)) {
    return { role: 'ignored_tabular', roleLabel: 'Empty / Tabular CSV (Skipped)' };
  }

  if (lowerName.includes('note') || hasNoteCols) {
    return { role: 'notes', roleLabel: 'Notes_001.csv (Notes)' };
  }
  if (lowerName.includes('contact') || hasContactCols) {
    return { role: 'contacts', roleLabel: 'Contacts_001.csv (Client Contacts + Clients)' };
  }
  if (lowerName.includes('attachment') || hasAttachmentCols) {
    return { role: 'attachments', roleLabel: 'Attachments CSV' };
  }
  if (lowerName.includes('experience') || hasExperienceCols) {
    return { role: 'experience', roleLabel: 'Candidates_Experience_Details.csv' };
  }
  if (lowerName.includes('education') || hasEducationCols) {
    return { role: 'education', roleLabel: 'Candidates_Educational_Details.csv' };
  }
  if (hasCandidateMasterCols || (lowerName.includes('candidate') && !lowerName.includes('tabular'))) {
    return { role: 'candidates', roleLabel: 'Candidates_001.csv (Candidates)' };
  }
  if (rowCount === 0 || lowerName.includes('tabular')) {
    return { role: 'ignored_tabular', roleLabel: 'Empty / Tabular CSV (Skipped)' };
  }

  return { role: 'unknown', roleLabel: 'Unrecognized CSV' };
}

function splitMultiValueList(raw: string, maxItems: number, maxItemLen: number): string[] {
  if (!raw.trim()) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,;\n|]+/)) {
    const cleaned = part.trim().slice(0, maxItemLen);
    const key = cleaned.toLowerCase();
    if (cleaned && !seen.has(key)) {
      seen.add(key);
      out.push(cleaned);
      if (out.length >= maxItems) break;
    }
  }
  return out;
}

function sanitizeSafeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    if (u.protocol === 'https:' || u.protocol === 'http:') {
      return u.toString().slice(0, FIELD_LIMITS.url);
    }
    return '';
  } catch {
    if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(\/.*)?$/.test(trimmed)) {
      return `https://${trimmed}`.slice(0, FIELD_LIMITS.url);
    }
    return '';
  }
}

function parseSalaryNumber(raw: string): number {
  if (!raw.trim()) return 0;
  const normalized = raw.replace(/\s+/g, '');
  const match = normalized.match(/[\d,.]+/);
  if (!match) return 0;
  let numStr = match[0];
  if (numStr.includes(',') && numStr.includes('.')) {
    numStr = numStr.replace(/,/g, '');
  } else if (numStr.includes(',')) {
    const parts = numStr.split(',');
    if (parts[parts.length - 1].length === 2 && parts.length === 2) {
      numStr = numStr.replace(',', '.');
    } else {
      numStr = numStr.replace(/,/g, '');
    }
  }
  const num = Number(numStr);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.min(100000000, Math.round(num));
}

function parseSalaryFrequency(raw: string): SalaryFrequencyOption {
  const lower = raw.trim().toLowerCase();
  if (!lower) return '';
  if (lower.includes('hour') || lower.includes('/hr') || lower === 'hourly') return 'Per Hour';
  if (lower.includes('month') || lower.includes('/mo') || lower === 'monthly') return 'Per Month';
  if (lower.includes('annum') || lower.includes('annual') || lower.includes('year')) return 'Per Annum';
  return '';
}

function normalizeNoticePeriod(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if ((NOTICE_PERIOD_OPTIONS as readonly string[]).includes(trimmed)) {
    return trimmed as NoticePeriodOption;
  }
  const lower = trimmed.toLowerCase();
  if (
    lower.includes('immediate') ||
    lower === 'asap' ||
    lower === 'now' ||
    lower === '0' ||
    lower === '0 days' ||
    lower === 'none'
  ) {
    return 'Immediately Available';
  }
  if (
    lower.includes('2 week') ||
    lower.includes('two week') ||
    lower.includes('14 day') ||
    lower.includes('1 week') ||
    lower.includes('7 day')
  ) {
    return '2 Weeks';
  }
  if (lower.includes('calendar month')) return '1 Calendar Month';
  if (
    lower.includes('30 day') ||
    lower.includes('1 month') ||
    lower.includes('one month') ||
    lower.includes('4 week')
  ) {
    return '30 Days';
  }
  return trimmed.slice(0, 80);
}

function normalizeCandidateStage(rawStatus: string): CandidateStage {
  const trimmed = rawStatus.trim();
  if (!trimmed) return 'Sourced';
  if (trimmed === 'Screening') return 'Screened';
  if (trimmed === 'Interviewing') return 'Interview';
  if ((CANDIDATE_STAGES as readonly string[]).includes(trimmed)) {
    return trimmed as CandidateStage;
  }
  const lower = trimmed.toLowerCase();
  if (lower.includes('placed') || lower.includes('hired')) return 'Placed';
  if (lower.includes('offer')) return 'Offer';
  if (lower.includes('interview')) return 'Interview';
  if (lower.includes('submit') || lower.includes('client')) return 'Submitted';
  if (lower.includes('screen') || lower.includes('qualified') || lower.includes('shortlist')) {
    return 'Screened';
  }
  if (lower.includes('reject')) return 'Rejected';
  if (lower.includes('archiv') || lower.includes('inactive')) return 'Archived';
  return 'Sourced';
}

function normalizeContactStage(rawType: string): ContactStage {
  const lower = rawType.trim().toLowerCase();
  if (lower === 'lead' || lower.includes('prospect') || lower.includes('cold')) {
    return 'Lead';
  }
  return 'Active';
}

function parseAttachmentSizeBytes(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  const match = trimmed.match(/([\d.]+)\s*(kb|mb|gb|bytes|b)?/i);
  if (!match) return 0;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value < 0) return 0;
  const unit = (match[2] ?? 'b').toLowerCase();
  let bytes = value;
  if (unit === 'kb') bytes = value * 1024;
  else if (unit === 'mb') bytes = value * 1024 * 1024;
  else if (unit === 'gb') bytes = value * 1024 * 1024 * 1024;
  return Math.max(0, Math.min(25000000, Math.round(bytes)));
}

function inferMimeTypeFromFileName(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.docx')) {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }
  if (lower.endsWith('.doc')) return 'application/msword';
  if (lower.endsWith('.rtf')) return 'application/rtf';
  if (lower.endsWith('.txt')) return 'text/plain';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  return 'application/octet-stream';
}

function mapZohoAttachmentCategory(
  categoryRaw: string,
  fileName: string = ''
): {
  slotLabel: CandidateAttachmentLabel | null;
  categoryDisplay: string;
} {
  const trimmed = categoryRaw.trim();
  const lower = trimmed.toLowerCase();

  if (
    lower === 'zrecruit_formatted resume' ||
    lower.includes('formatted resume') ||
    lower.includes('formatted cv')
  ) {
    return { slotLabel: 'Formatted CV', categoryDisplay: trimmed || 'Zrecruit_Formatted Resume' };
  }
  if (
    lower === 'zrecruit_resume' ||
    (lower.includes('resume') && !lower.includes('formatted')) ||
    lower.includes('original cv')
  ) {
    return { slotLabel: 'Original CV', categoryDisplay: trimmed || 'Zrecruit_Resume' };
  }
  if (
    lower === 'zrecruit_id copy' ||
    lower.includes('id copy') ||
    lower === 'id' ||
    lower.includes('national id') ||
    lower.includes('sa id')
  ) {
    return { slotLabel: 'ID', categoryDisplay: trimmed || 'Zrecruit_ID Copy' };
  }
  if (lower === 'zrecruit_passport copy' || lower.includes('passport')) {
    return { slotLabel: 'Passport', categoryDisplay: trimmed || 'Zrecruit_Passport Copy' };
  }
  if (
    lower === 'zrecruit_candidate summary' ||
    lower.includes('candidate summary') ||
    lower.includes('speculative')
  ) {
    return { slotLabel: 'Candidate Summary', categoryDisplay: trimmed || 'Zrecruit_Candidate Summary' };
  }

  if (!trimmed && fileName) {
    const fLower = fileName.toLowerCase();
    if (fLower.includes('formatted') && (fLower.includes('cv') || fLower.includes('resume'))) {
      return { slotLabel: 'Formatted CV', categoryDisplay: 'Formatted CV (Inferred)' };
    }
    if (fLower.includes('passport')) {
      return { slotLabel: 'Passport', categoryDisplay: 'Passport (Inferred)' };
    }
    if (fLower.includes('summary')) {
      return { slotLabel: 'Candidate Summary', categoryDisplay: 'Candidate Summary (Inferred)' };
    }
    if (fLower.includes('cv') || fLower.includes('resume')) {
      return { slotLabel: 'Original CV', categoryDisplay: 'Resume (Inferred)' };
    }
  }

  return { slotLabel: null, categoryDisplay: trimmed || 'Zoho Attachment' };
}

function buildCandidateDraftFromRow(
  row: Record<string, string>,
  preservedId: string,
  linkedAtts: Record<string, string>[] = []
): {
  candidate: RelationalCandidateDraft;
  consolidatedApprovals: boolean;
} {
  const legacy_code =
    getCol(row, ['Candidate ID', 'Candidate Number', 'Ref Number', 'Reference']).slice(0, 80) ||
    generateCandidateNumber();

  const first_name = getCol(row, ['First Name', 'First_Name']).slice(0, 120);
  const last_name = getCol(row, ['Last Name', 'Last_Name']).slice(0, 120);
  const fullNameRaw =
    getCol(row, ['Full Name', 'Candidate Name', 'Full_Name']) ||
    [first_name, last_name].filter(Boolean).join(' ');
  const full_name = fullNameRaw.slice(0, 160) || 'Unnamed Candidate';

  const email = getCol(row, ['Email', 'Email Address']).slice(0, FIELD_LIMITS.email);
  const secondary_email = getCol(row, ['Secondary Email', 'Alternate Email']).slice(0, FIELD_LIMITS.email);
  const mobile = getCol(row, ['Mobile', 'Mobile Phone', 'WhatsApp', 'Cell']).slice(0, FIELD_LIMITS.phone);
  const phone = getCol(row, ['Phone', 'Work Phone', 'Home Phone', 'Other Phone']).slice(0, FIELD_LIMITS.phone);

  const id_number = getCol(row, [
    'ID Number',
    'National ID',
    'SA ID',
    'SA ID Number',
    'Identity Number',
  ]).slice(0, 80);
  const citizenship = getCol(row, ['Citizenship', 'Nationality', 'Country of Citizenship']).slice(0, 120);
  const isSa = citizenship.toLowerCase().includes('south africa');
  const passport_number = isSa
    ? ''
    : getCol(row, ['Passport Number', 'Passport No', 'Passport']).slice(0, 80);
  const date_of_birth = getCol(row, ['Date of Birth', 'DOB', 'Birth Date']).slice(0, 40);

  const street = getCol(row, ['Street', 'Suburb', 'Address Line 1']).slice(0, 240);
  const city = getCol(row, ['City', 'Town']).slice(0, 120);
  const state_province = getCol(row, ['State', 'Province', 'State / Province']).slice(0, 120);
  const zip_code = getCol(row, ['Zip Code', 'Postal Code', 'Zip']).slice(0, 40);
  const country = getCol(row, ['Country']).slice(0, 120);
  const region = getCol(row, ['Region']).slice(0, 120);
  const municipality = getCol(row, ['Municipality']).slice(0, 120);
  const current_location = (
    getCol(row, ['Current Location', 'Location']) ||
    [street, city, state_province, country].filter(Boolean).join(', ')
  ).slice(0, 240);

  const open_to_relocation = mergeBoolAliases(row, ['Open to Relocation', 'Willing to Relocate']);
  const current_employer = getCol(row, ['Current Employer', 'Current Company', 'Employer']).slice(0, 160);
  const current_job_title = getCol(row, [
    'Current Job Title',
    'Job Title',
    'Current Title',
    'Title',
  ]).slice(0, 160);

  const rawYears = getCol(row, ['Experience in Years', 'Years of Experience', 'Total Experience']);
  const parsedYears = Number(rawYears.replace(/[^0-9.]/g, ''));
  const experience_years = Number.isFinite(parsedYears)
    ? Math.max(0, Math.min(80, Math.round(parsedYears * 10) / 10))
    : 0;

  const highest_qualification = getCol(row, [
    'Highest Qualification Held',
    'Highest Qualification',
    'Qualification',
  ]).slice(0, 240);

  const notice_period = normalizeNoticePeriod(getCol(row, ['Notice Period', 'Availability']));

  const skillRawA = getCol(row, ['Skill Set', 'Skills', 'Core Skills']);
  const top_technical_skills = getCol(row, ['Top Technical Skills', 'Primary Skills']).slice(0, 1000);
  const technologies_tools = getCol(row, [
    'Technologies, Tools, Methodologies, etc.',
    'Technologies Tools',
    'Technologies',
    'Tools',
  ]).slice(0, 2000);

  const skill_set = splitMultiValueList(
    [skillRawA, top_technical_skills, technologies_tools].filter(Boolean).join(','),
    50,
    160
  );

  const certifications = splitMultiValueList(
    getCol(row, ['Certifications, Courses and Accreditations', 'Certifications', 'Courses']),
    FIELD_LIMITS.certificationsMax,
    160
  );
  const languages = splitMultiValueList(getCol(row, ['Languages']), FIELD_LIMITS.languagesMax, 80);

  const candidate_summary = stripZohoUserMarkup(
    getCol(row, ['Candidate Summary', 'Summary', 'Executive Summary', 'Profile Summary'])
  ).slice(0, 6000);

  const linkedin_url = sanitizeSafeUrl(
    getCol(row, ['LinkedIn Profile', 'LinkedIn', 'LinkedIn URL'])
  );
  const sharepoint_url = sanitizeSafeUrl(getCol(row, ['SharePoint URL', 'SharePoint', 'Folder Link']));

  const currency = getCol(row, ['Currency']).slice(0, 20) || 'ZAR';
  const currentSalaryRaw = getCol(row, ['Current Salary', 'Current Package']);
  const current_salary = parseSalaryNumber(currentSalaryRaw);
  const expected_salary = parseSalaryNumber(
    getCol(row, ['Expected Salary', 'Desired Compensation', 'Expected Package'])
  );
  const current_rate = parseSalaryNumber(getCol(row, ['Current Rate', 'Hourly Rate']));
  const expected_rate = parseSalaryNumber(getCol(row, ['Expected Rate', 'Desired Rate']));
  const rate_to_client = parseSalaryNumber(getCol(row, ['Rate to Client', 'Client Rate', 'Bill Rate']));
  const current_annual_package = parseSalaryNumber(
    getCol(row, ['Current Annual Package', 'Annual Package', 'CTC'])
  );
  const current_benefits = getCol(row, ['Current Benefits', 'Benefits']).slice(0, 1000);
  const annual_leave_days = Math.min(
    365,
    Math.max(0, Math.round(Number(getCol(row, ['Annual Leave Days', 'Leave Days']).replace(/[^0-9.]/g, '')) || 0))
  );

  const salary_frequency = parseSalaryFrequency(
    getCol(row, ['Salary Frequency', 'Current Salary Type', 'Salary Type', 'Package Type']) || currentSalaryRaw
  );

  const open_to_contract = mergeBoolAliases(row, ['Open to Contract', 'Contract']);
  const open_to_permanent = hasExactKey(row, 'Open to Permanent')
    ? parseBoolFlag(getCol(row, ['Open to Permanent']), true)
    : true;

  const candidate_status = getCol(row, ['Candidate Status', 'Status']).slice(0, 120);
  const candidate_stage = normalizeCandidateStage(candidate_status || getCol(row, ['Stage']));
  const source = getCol(row, ['Source', 'Candidate Source']).slice(0, 120);
  const origin = getCol(row, ['Origin']).slice(0, 120);

  const is_active = hasExactKey(row, 'Is Active')
    ? parseBoolFlag(getCol(row, ['Is Active']), true)
    : candidate_stage !== 'Archived';
  const is_hot = mergeBoolAliases(row, ['Is Hot', 'Hot Candidate']);
  const is_fresh = mergeBoolAliases(row, ['Is Fresh', 'Fresh Candidate']);
  const is_unqualified = mergeBoolAliases(row, ['Is Unqualified', 'Unqualified']);
  const reason_for_rejection = getCol(row, ['Reason for Rejection', 'Rejection Reason']).slice(0, 1000);
  const rating = Math.min(100, Math.max(0, Number(getCol(row, ['Rating']).replace(/[^0-9.]/g, '')) || 0));

  const technical_recruiter = getCol(row, ['Technical Recruiter', 'Recruiter', 'Candidate Owner']).slice(0, 120);

  // Consolidate duplicate / typo Zoho approval columns:
  const sent_to_recruitment_lead = mergeBoolAliases(row, [
    'Send to Recritment Lead',
    'Send to Recruitment Lead',
    'Send To Recruitment Leads',
    'Sent to Recruitment Lead',
  ]);
  const sent_to_technical_lead = mergeBoolAliases(row, [
    'Send to Technical Lead',
    'Sent to Technical Lead',
  ]);
  const tl_approved = mergeBoolAliases(row, ['TL Approved', 'Technical Lead Approval 5', 'Technical Lead Approval']);
  const rl_approved = mergeBoolAliases(row, ['RL Approved', 'Recruitment Lead Approval']);

  const consolidatedApprovals =
    hasExactKey(row, 'Send to Recritment Lead') ||
    hasExactKey(row, 'Send To Recruitment Leads') ||
    hasExactKey(row, 'Technical Lead Approval 5') ||
    hasExactKey(row, 'Recruitment Lead Approval');

  const assignment_completed = mergeBoolAliases(row, ['Assignment Completed']);
  const assignment_location = getCol(row, ['Assignment Location']).slice(0, 500);
  const tech_assignment = getCol(row, ['Tech Assignment', 'Technical Assignment']).slice(0, 500);

  const ikm_tested = mergeBoolAliases(row, ['IKM Tested']);
  const ikm_1_subject = getCol(row, ['IKM 1 Subject']).slice(0, 160);
  const ikm_1_score = getCol(row, ['IKM 1 Score']).slice(0, 40);
  const ikm_1_percentile = getCol(row, ['IKM 1 Percentile']).slice(0, 40);
  const ikm_2_subject = getCol(row, ['IKM 2 Subject']).slice(0, 160);
  const ikm_2_score = getCol(row, ['IKM 2 Score']).slice(0, 40);
  const ikm_2_percentile = getCol(row, ['IKM 2 Percentile']).slice(0, 40);

  // Attachments if uploaded alongside candidate CSV
  const attachments: CandidateAttachment[] = [];
  let source_file_name = '';
  let formatted_resume_doc: CandidateDocRef = { ...EMPTY_DOC_REF };
  let candidate_summary_doc: CandidateDocRef = { ...EMPTY_DOC_REF };
  let formatted_resume_generated = false;
  let candidate_summary_generated = false;

  for (const att of linkedAtts) {
    const fileName = getCol(att, ['File Name', 'FileName', 'Name']).slice(0, 200);
    if (!fileName) continue;
    const rawCategory = getCol(att, ['Attachment Category', 'Category', 'Type', 'Attachment Type']);
    const { slotLabel } = mapZohoAttachmentCategory(rawCategory, fileName);
    const sizeBytes = parseAttachmentSizeBytes(getCol(att, ['Size', 'File Size']));
    const uploadedAt =
      getCol(att, ['Created Time', 'Modified Time', 'Created At']).slice(0, 60) ||
      new Date().toISOString();

    if (slotLabel) {
      if (attachments.length < FIELD_LIMITS.attachmentsMax) {
        attachments.push({
          id: generateRecordId('att'),
          label: slotLabel,
          fileName,
          url: '',
          mimeType: inferMimeTypeFromFileName(fileName),
          sizeBytes,
          uploadedAt,
        });
      }
      if (slotLabel === 'Original CV' && !source_file_name) source_file_name = fileName;
      else if (slotLabel === 'Formatted CV' && !formatted_resume_doc.fileName) {
        formatted_resume_doc = { fileName, url: '', sizeBytes, uploadedAt };
        formatted_resume_generated = true;
      } else if (slotLabel === 'Candidate Summary' && !candidate_summary_doc.fileName) {
        candidate_summary_doc = { fileName, url: '', sizeBytes, uploadedAt };
        candidate_summary_generated = true;
      }
    }
  }

  const inlineDesc = stripZohoUserMarkup(getCol(row, ['Description', 'Additional Info', 'Additional Information']));

  return {
    candidate: {
      id: preservedId,
      legacy_code,
      first_name,
      last_name,
      full_name,
      email,
      secondary_email,
      phone,
      mobile,
      id_number,
      passport_number,
      date_of_birth,
      citizenship,
      street,
      city,
      state_province,
      zip_code,
      country,
      region,
      municipality,
      current_location,
      open_to_relocation,
      current_employer,
      current_job_title,
      experience_years,
      highest_qualification,
      notice_period,
      skill_set,
      top_technical_skills,
      technologies_tools,
      certifications,
      candidate_summary,
      linkedin_url,
      sharepoint_url,
      currency,
      current_salary,
      expected_salary,
      current_rate,
      expected_rate,
      rate_to_client,
      current_annual_package,
      current_benefits,
      annual_leave_days,
      open_to_contract,
      open_to_permanent,
      candidate_status,
      candidate_stage,
      source,
      origin,
      is_active,
      is_hot,
      is_fresh,
      is_unqualified,
      reason_for_rejection,
      rating,
      qualified: mergeBoolAliases(row, ['Qualified']) || (!is_unqualified && Boolean(source_file_name)),
      technical_recruiter,
      sent_to_recruitment_lead,
      sent_to_technical_lead,
      tl_approved,
      rl_approved,
      assignment_completed,
      assignment_location,
      tech_assignment,
      ikm_tested,
      ikm_1_subject,
      ikm_1_score,
      ikm_1_percentile,
      ikm_2_subject,
      ikm_2_score,
      ikm_2_percentile,
      speculative_pitch: candidate_summary.slice(0, 4000),
      salary_frequency,
      languages,
      source_file_name,
      cv_parsed: Boolean(source_file_name || candidate_summary),
      formatted_resume_generated,
      candidate_summary_generated,
      formatted_resume_doc,
      candidate_summary_doc,
      attachments,
      inline_description_note: inlineDesc,
    },
    consolidatedApprovals,
  };
}

// =====================================================================
// Normalized Relational Multi-CSV Parser (All 5 Zoho CSVs)
// =====================================================================
export async function parseZohoRelationalFiles(
  files: File[],
  existing?: {
    clients?: Client[];
    contacts?: ClientContact[];
    candidates?: Candidate[];
    jobs?: Job[];
    interviews?: Interview[];
  }
): Promise<ZohoRelationalBundle> {
  const classifications: ZohoCsvFileClassification[] = [];
  const warnings: string[] = [];
  const orphanRows: OrphanRowNotice[] = [];

  const rawCandidates: Array<{ fileName: string; rowIndex: number; row: Record<string, string> }> = [];
  const rawExperience: Array<{ fileName: string; rowIndex: number; row: Record<string, string> }> = [];
  const rawEducation: Array<{ fileName: string; rowIndex: number; row: Record<string, string> }> = [];
  const rawContacts: Array<{ fileName: string; rowIndex: number; row: Record<string, string> }> = [];
  const rawNotes: Array<{ fileName: string; rowIndex: number; row: Record<string, string> }> = [];
  const rawAttachments: Record<string, string>[] = [];

  for (const file of files) {
    const text = await file.text();
    const { headers, rows } = parseCsvText(text);
    const { role, roleLabel } = detectZohoCsvRole(file.name, headers, rows.length);

    let warning: string | undefined;
    if (role === 'unknown') {
      warning = `Unrecognized CSV schema (${headers.slice(0, 4).join(', ') || 'empty'}); skipped.`;
      warnings.push(`${file.name}: ${warning}`);
    }

    classifications.push({
      fileName: file.name,
      sizeBytes: file.size,
      role,
      roleLabel,
      rowCount: rows.length,
      headers,
      warning,
    });

    rows.forEach((row, idx) => {
      const rowIndex = idx + 2; // 1-based including header row
      if (role === 'candidates') rawCandidates.push({ fileName: file.name, rowIndex, row });
      else if (role === 'experience') rawExperience.push({ fileName: file.name, rowIndex, row });
      else if (role === 'education') rawEducation.push({ fileName: file.name, rowIndex, row });
      else if (role === 'contacts') rawContacts.push({ fileName: file.name, rowIndex, row });
      else if (role === 'notes') rawNotes.push({ fileName: file.name, rowIndex, row });
      else if (role === 'attachments') rawAttachments.push(row);
    });
  }

  // Existing entity lookups
  const existingClientsById = new Map((existing?.clients ?? []).map((c) => [c.id, c]));
  const existingClientsByNormName = new Map<string, Client>();
  for (const c of existing?.clients ?? []) {
    const k = normalizeCompanyLookupKey(c.company_name);
    if (k && !existingClientsByNormName.has(k)) existingClientsByNormName.set(k, c);
  }
  const existingContactIds = new Set((existing?.contacts ?? []).map((c) => c.id));
  const existingCandidateIds = new Set((existing?.candidates ?? []).map((c) => c.id));
  const existingJobIds = new Set((existing?.jobs ?? []).map((j) => j.id));
  const existingInterviewIds = new Set((existing?.interviews ?? []).map((i) => i.id));

  // Build normalized ID maps so child tables resolve both `zcrm_...` and stripped IDs
  const candidateCanonicalIdByKey = new Map<string, string>();
  for (const cid of existingCandidateIds) {
    candidateCanonicalIdByKey.set(cid, cid);
    candidateCanonicalIdByKey.set(stripZcrmPrefix(cid), cid);
  }

  const attachmentsByCandidateKey = new Map<string, Record<string, string>[]>();
  for (const att of rawAttachments) {
    const rawKey = cleanZohoId(getCol(att, ['Candidate Id', 'Parent ID', 'Parent Id', 'Record Id']));
    if (!rawKey) continue;
    const sanitized = sanitizeZohoFirestoreId(rawKey, 'cand');
    const stripped = stripZcrmPrefix(sanitized);
    for (const key of [rawKey, sanitized, stripped]) {
      if (!key) continue;
      const list = attachmentsByCandidateKey.get(key) ?? [];
      list.push(att);
      attachmentsByCandidateKey.set(key, list);
    }
  }

  // 1. Parse Candidates_001.csv
  const candidates: RelationalCandidateDraft[] = [];
  const seenCandidateIds = new Set<string>();
  let approvalConsolidatedCount = 0;

  for (const entry of rawCandidates) {
    const rawId = cleanZohoId(getCol(entry.row, ['Candidate Id', 'Record Id', 'ID']));
    const preservedId = sanitizeZohoFirestoreId(rawId, 'cand');
    if (seenCandidateIds.has(preservedId)) continue;
    seenCandidateIds.add(preservedId);

    const stripped = stripZcrmPrefix(preservedId);
    candidateCanonicalIdByKey.set(preservedId, preservedId);
    if (rawId) candidateCanonicalIdByKey.set(rawId, preservedId);
    if (stripped) candidateCanonicalIdByKey.set(stripped, preservedId);

    const linkedAtts =
      attachmentsByCandidateKey.get(preservedId) ??
      attachmentsByCandidateKey.get(rawId) ??
      attachmentsByCandidateKey.get(stripped) ??
      [];

    const { candidate, consolidatedApprovals } = buildCandidateDraftFromRow(
      entry.row,
      preservedId,
      linkedAtts
    );
    if (consolidatedApprovals) approvalConsolidatedCount += 1;
    candidates.push(candidate);
  }

  const resolveCandidateFk = (row: Record<string, string>): { rawRef: string; resolvedId: string | null } => {
    const rawRef = cleanZohoId(
      getCol(row, ['Candidate Id', 'Candidate_Id', 'Parent ID', 'Parent Id', 'Record Id'])
    );
    if (!rawRef) return { rawRef: '', resolvedId: null };
    const sanitized = sanitizeZohoFirestoreId(rawRef, 'cand');
    const stripped = stripZcrmPrefix(sanitized);
    const resolved =
      candidateCanonicalIdByKey.get(rawRef) ??
      candidateCanonicalIdByKey.get(sanitized) ??
      candidateCanonicalIdByKey.get(stripped) ??
      null;
    return { rawRef, resolvedId: resolved };
  };

  // 2. Parse Candidates_Experience_Details.csv (FK -> candidates.id)
  const experience: RelationalExperienceDraft[] = [];
  const seenExpIds = new Set<string>();
  for (const entry of rawExperience) {
    const rawRowId = cleanZohoId(getCol(entry.row, ['TABULARROWID', 'Tabular Row Id', 'Id', 'ID']));
    const id = sanitizeZohoFirestoreId(rawRowId, 'exp');
    if (seenExpIds.has(id)) continue;

    const { rawRef, resolvedId } = resolveCandidateFk(entry.row);
    if (!resolvedId) {
      orphanRows.push({
        sourceFile: entry.fileName,
        rowIndex: entry.rowIndex,
        recordId: id,
        rawReference: rawRef || '(blank Candidate Id)',
        reason: 'Missing or unmatched Candidate Id in Candidates_001.csv or database.',
      });
      continue;
    }

    seenExpIds.add(id);
    const start_date = getCol(entry.row, ['Work Duration_From', 'From', 'Start Date']).slice(0, 60);
    const is_current = mergeBoolAliases(entry.row, ['I currently work here', 'Currently Working Here', 'Is Current']);
    const end_date =
      getCol(entry.row, ['Work Duration_To', 'To', 'End Date']).slice(0, 60) ||
      (is_current ? 'Present' : '');
    const summary = stripZohoUserMarkup(getCol(entry.row, ['Summary', 'Description'])).slice(0, 6000);

    experience.push({
      id,
      candidate_id: resolvedId,
      job_title: getCol(entry.row, ['Occupation / Title', 'Occupation', 'Title', 'Job Title']).slice(0, 200) || 'Role',
      company: getCol(entry.row, ['Company', 'Company Name', 'Employer']).slice(0, 200) || 'Company',
      start_date,
      end_date,
      is_current,
      summary,
      industry: getCol(entry.row, ['Industry']).slice(0, 140),
      anonymized_summary: summary,
    });
  }

  // 3. Parse Candidates_Educational_Details.csv (FK -> candidates.id)
  const education: RelationalEducationDraft[] = [];
  const seenEduIds = new Set<string>();
  for (const entry of rawEducation) {
    const rawRowId = cleanZohoId(getCol(entry.row, ['TABULARROWID', 'Tabular Row Id', 'Id', 'ID']));
    const id = sanitizeZohoFirestoreId(rawRowId, 'edu');
    if (seenEduIds.has(id)) continue;

    const { rawRef, resolvedId } = resolveCandidateFk(entry.row);
    if (!resolvedId) {
      orphanRows.push({
        sourceFile: entry.fileName,
        rowIndex: entry.rowIndex,
        recordId: id,
        rawReference: rawRef || '(blank Candidate Id)',
        reason: 'Missing or unmatched Candidate Id in Candidates_001.csv or database.',
      });
      continue;
    }

    seenEduIds.add(id);
    education.push({
      id,
      candidate_id: resolvedId,
      degree: getCol(entry.row, ['Degree', 'Qualification']).slice(0, 200),
      major: getCol(entry.row, ['Major / Department', 'Major', 'Department']).slice(0, 200),
      start_date: getCol(entry.row, ['Duration_From', 'From', 'Start Date']).slice(0, 60),
      end_date: getCol(entry.row, ['Duration_To', 'To', 'End Date']).slice(0, 60),
      institution:
        getCol(entry.row, ['Institute / School', 'Institute', 'School', 'University', 'College']).slice(0, 240) ||
        'Institution',
      currently_pursuing: mergeBoolAliases(entry.row, ['Currently Pursuing', 'In Progress']),
    });
  }

  // 4. Parse Contacts_001.csv + Auto-Extract Unique Companies into `clients`
  // Rules:
  // - In Contacts_001.csv, 'Client ID' actually holds company names.
  // - Auto-extract unique non-empty company names, assign deterministic client_id, upsert clients.
  // - Leave client_id = null when 'Client ID' is blank.
  // - Map 'Type' ('Active'/'Lead') -> contact_stage, ignore 'Contact Type'.
  // - Email is NOT strictly unique (shared inboxes allowed).
  const clientsByNormName = new Map<string, RelationalClientDraft>();
  const clientContactCounts = new Map<string, number>();
  const resolvedClientIdsSet = new Set<string>(existingClientsById.keys());
  const contacts: RelationalContactDraft[] = [];
  const seenContactIds = new Set<string>();
  const contactCanonicalIdByKey = new Map<string, string>();
  for (const cid of existingContactIds) {
    contactCanonicalIdByKey.set(cid, cid);
    contactCanonicalIdByKey.set(stripZcrmPrefix(cid), cid);
  }

  let contactsLinkedToClients = 0;
  let contactsUnassignedClient = 0;

  for (const entry of rawContacts) {
    const rawContactId = cleanZohoId(getCol(entry.row, ['Contact Id', 'Record Id', 'ID']));
    const id = sanitizeZohoFirestoreId(rawContactId, 'cnt');
    if (seenContactIds.has(id)) continue;
    seenContactIds.add(id);

    const strippedContactId = stripZcrmPrefix(id);
    contactCanonicalIdByKey.set(id, id);
    if (rawContactId) contactCanonicalIdByKey.set(rawContactId, id);
    if (strippedContactId) contactCanonicalIdByKey.set(strippedContactId, id);

    // Explicitly map 'Type' -> contact_stage, ignoring 'Contact Type'
    const rawType = getCol(entry.row, ['Type']);
    const contact_stage = normalizeContactStage(rawType);

    // 'Client ID' in Zoho Contacts_001.csv actually contains the Company Name (or blank)
    const rawCompanyName = getCol(entry.row, ['Client ID', 'Client Name', 'Company Name', 'Company', 'Account Name']).trim();
    const normCompany = normalizeCompanyLookupKey(rawCompanyName);

    let resolvedClientId: string | null = null;
    if (normCompany) {
      const existingClientMatch = existingClientsByNormName.get(normCompany);
      const batchClientMatch = clientsByNormName.get(normCompany);

      if (batchClientMatch) {
        resolvedClientId = batchClientMatch.id;
        if (contact_stage === 'Active' && batchClientMatch.status === 'Lead') {
          batchClientMatch.status = 'Active';
        }
      } else {
        const assignedId = existingClientMatch?.id ?? deterministicClientId(rawCompanyName);
        const draftClient: RelationalClientDraft = {
          id: assignedId,
          company_name: existingClientMatch?.company_name ?? rawCompanyName.slice(0, 160),
          company_type: existingClientMatch?.company_type ?? 'Client Account',
          reg_number: existingClientMatch?.reg_number ?? '',
          industry: existingClientMatch?.industry ?? '',
          about_us:
            existingClientMatch?.about_us ||
            `Auto-created from Contacts_001.csv Client ID ("${rawCompanyName.slice(0, 120)}").`,
          website: existingClientMatch?.website ?? '',
          status: existingClientMatch?.status ?? (contact_stage === 'Active' ? 'Active' : 'Lead'),
          location:
            existingClientMatch?.location ||
            [getCol(entry.row, ['Mailing City']), getCol(entry.row, ['Mailing Country'])]
              .filter(Boolean)
              .join(', ')
              .slice(0, 160),
          estimated_deal_value: existingClientMatch?.estimated_deal_value ?? 0,
          fee_terms: existingClientMatch?.fee_terms ?? '',
          next_follow_up: existingClientMatch?.next_follow_up ?? '',
          alreadyExistsInDb: Boolean(existingClientMatch),
        };
        clientsByNormName.set(normCompany, draftClient);
        resolvedClientIdsSet.add(assignedId);
        resolvedClientId = assignedId;
      }

      contactsLinkedToClients += 1;
      clientContactCounts.set(resolvedClientId, (clientContactCounts.get(resolvedClientId) ?? 0) + 1);
    } else {
      contactsUnassignedClient += 1;
    }

    const first_name = getCol(entry.row, ['First Name', 'First_Name']).slice(0, 120);
    const last_name = getCol(entry.row, ['Last Name', 'Last_Name']).slice(0, 120);
    const full_name = (
      getCol(entry.row, ['Full Name', 'Contact Name']) ||
      [first_name, last_name].filter(Boolean).join(' ')
    ).slice(0, 160) || 'Unnamed Contact';

    contacts.push({
      id,
      client_id: resolvedClientId,
      client_name_raw: rawCompanyName,
      first_name,
      last_name,
      full_name,
      email: getCol(entry.row, ['Email', 'Email Address']).slice(0, FIELD_LIMITS.email),
      secondary_email: getCol(entry.row, ['Secondary Email', 'Other Email']).slice(0, FIELD_LIMITS.email),
      job_title: getCol(entry.row, ['Job Title', 'Title', 'Designation']).slice(0, 140),
      department: getCol(entry.row, ['Department']).slice(0, 120),
      division: getCol(entry.row, ['Division']).slice(0, 120),
      team: getCol(entry.row, ['Team']).slice(0, 120),
      work_phone: getCol(entry.row, ['Work Phone', 'Phone', 'Direct Phone']).slice(0, FIELD_LIMITS.phone),
      mobile: getCol(entry.row, ['Mobile', 'Mobile Phone', 'Cell']).slice(0, FIELD_LIMITS.phone),
      linkedin_url: sanitizeSafeUrl(getCol(entry.row, ['LinkedIn', 'LinkedIn URL', 'LinkedIn Profile'])),
      is_primary_contact: mergeBoolAliases(entry.row, ['Is Primary Contact', 'Primary Contact', 'Is Primary']),
      contact_stage,
      mailing_street: getCol(entry.row, ['Mailing Street', 'Street']).slice(0, 240),
      mailing_city: getCol(entry.row, ['Mailing City', 'City']).slice(0, 120),
      mailing_state: getCol(entry.row, ['Mailing State', 'Mailing Province', 'State']).slice(0, 120),
      mailing_zip: getCol(entry.row, ['Mailing Zip', 'Mailing Postal Code', 'Zip']).slice(0, 40),
      mailing_country: getCol(entry.row, ['Mailing Country', 'Country']).slice(0, 120),
      owner_name: getCol(entry.row, ['Contact Owner', 'Owner Name', 'Owner']).slice(0, 120),
      source: getCol(entry.row, ['Contact Source', 'Source']).slice(0, 120),
      opt_in_status: getCol(entry.row, ['Opt In Status', 'Opt-in Status']).slice(0, 120),
      email_opt_out: mergeBoolAliases(entry.row, ['Email Opt Out']),
    });
  }

  const clients = Array.from(clientsByNormName.values());
  const autoCreatedClients: AutoCreatedClientPreview[] = clients.map((c) => ({
    id: c.id,
    company_name: c.company_name,
    status: c.status,
    linkedContactCount: clientContactCounts.get(c.id) ?? 0,
    alreadyExistsInDb: c.alreadyExistsInDb,
  }));

  // Helper for resolving any Note FK against imported or existing records
  const resolveValidId = (
    rawVal: string,
    lookupMap: Map<string, string>,
    directSet: Set<string>,
    prefix: string
  ): string | null => {
    const cleaned = cleanZohoId(rawVal);
    if (!cleaned) return null;
    const sanitized = sanitizeZohoFirestoreId(cleaned, prefix);
    const stripped = stripZcrmPrefix(sanitized);
    if (lookupMap.has(cleaned)) return lookupMap.get(cleaned)!;
    if (lookupMap.has(sanitized)) return lookupMap.get(sanitized)!;
    if (lookupMap.has(stripped)) return lookupMap.get(stripped)!;
    if (directSet.has(cleaned)) return cleaned;
    if (directSet.has(sanitized)) return sanitized;
    return null;
  };

  // Build client lookup map (ID or company name) for Notes
  const clientIdLookup = new Map<string, string>();
  for (const cid of resolvedClientIdsSet) {
    clientIdLookup.set(cid, cid);
    clientIdLookup.set(stripZcrmPrefix(cid), cid);
  }
  for (const c of clients) {
    clientIdLookup.set(normalizeCompanyLookupKey(c.company_name), c.id);
  }
  for (const c of existing?.clients ?? []) {
    clientIdLookup.set(normalizeCompanyLookupKey(c.company_name), c.id);
  }

  // 5. Parse Notes_001.csv (preserve Note Id, Module, Parent ID, link present FKs)
  const notes: RelationalNoteDraft[] = [];
  const seenNoteIds = new Set<string>();
  for (const entry of rawNotes) {
    const rawNoteId = cleanZohoId(getCol(entry.row, ['Note Id', 'Note_Id', 'Record Id', 'ID']));
    const id = sanitizeZohoFirestoreId(rawNoteId, 'note');
    if (seenNoteIds.has(id)) continue;

    const module = getCol(entry.row, ['Module', 'Parent Module', 'Related Module']).slice(0, 120);
    const parent_id = cleanZohoId(getCol(entry.row, ['Parent ID', 'Parent Id', 'Parent_ID'])).slice(0, 128);
    const rawCandFk = getCol(entry.row, ['Candidate Id', 'Candidate_Id']);
    const rawClientFk = getCol(entry.row, ['Client Id', 'Client_Id', 'Client ID']);
    const rawContactFk = getCol(entry.row, ['Contact ID', 'Contact Id', 'Contact_Id']);
    const rawJobFk = getCol(entry.row, ['Job Opening Id', 'Job Id', 'Job_Id']);
    const rawIntFk = getCol(entry.row, ['Interview Id', 'Interview_Id']);

    let candidate_id = resolveValidId(rawCandFk, candidateCanonicalIdByKey, existingCandidateIds, 'cand');
    let client_id = resolveValidId(rawClientFk, clientIdLookup, resolvedClientIdsSet, 'cli') ??
      (rawClientFk ? clientIdLookup.get(normalizeCompanyLookupKey(rawClientFk)) ?? null : null);
    let contact_id = resolveValidId(rawContactFk, contactCanonicalIdByKey, existingContactIds, 'cnt');
    let job_id = resolveValidId(rawJobFk, new Map(), existingJobIds, 'job');
    let interview_id = resolveValidId(rawIntFk, new Map(), existingInterviewIds, 'int');

    // Fallback: resolve Parent ID using Module when explicit FK columns are blank
    if (parent_id && !candidate_id && !client_id && !contact_id && !job_id && !interview_id) {
      const mLower = module.toLowerCase();
      if (mLower.includes('candidate')) {
        candidate_id = resolveValidId(parent_id, candidateCanonicalIdByKey, existingCandidateIds, 'cand');
      } else if (mLower.includes('contact')) {
        contact_id = resolveValidId(parent_id, contactCanonicalIdByKey, existingContactIds, 'cnt');
      } else if (mLower.includes('client') || mLower.includes('account')) {
        client_id =
          resolveValidId(parent_id, clientIdLookup, resolvedClientIdsSet, 'cli') ??
          clientIdLookup.get(normalizeCompanyLookupKey(parent_id)) ??
          null;
      } else if (mLower.includes('job')) {
        job_id = resolveValidId(parent_id, new Map(), existingJobIds, 'job');
      } else if (mLower.includes('interview')) {
        interview_id = resolveValidId(parent_id, new Map(), existingInterviewIds, 'int');
      } else {
        // Try matching by ID across known sets
        candidate_id = resolveValidId(parent_id, candidateCanonicalIdByKey, existingCandidateIds, 'cand');
        if (!candidate_id) contact_id = resolveValidId(parent_id, contactCanonicalIdByKey, existingContactIds, 'cnt');
        if (!candidate_id && !contact_id) {
          client_id = resolveValidId(parent_id, clientIdLookup, resolvedClientIdsSet, 'cli');
        }
      }
    }

    const hasAnyLinkedFk = Boolean(candidate_id || client_id || contact_id || job_id || interview_id);
    if (!hasAnyLinkedFk) {
      const attemptedRef =
        [rawCandFk, rawClientFk, rawContactFk, rawJobFk, rawIntFk, parent_id]
          .filter(Boolean)
          .join(', ') || '(no FK or Parent ID)';
      orphanRows.push({
        sourceFile: entry.fileName,
        rowIndex: entry.rowIndex,
        recordId: id,
        rawReference: `${module ? `${module}: ` : ''}${attemptedRef}`,
        reason: 'Note target entity was not found in this upload batch or existing database.',
      });
      continue;
    }

    seenNoteIds.add(id);
    const titlePart = stripZohoUserMarkup(getCol(entry.row, ['Note Title', 'Title']));
    const bodyPart = stripZohoUserMarkup(getCol(entry.row, ['Note Content', 'Content', 'Notes']));
    const content = (titlePart && bodyPart ? `${titlePart}: ${bodyPart}` : bodyPart || titlePart).slice(0, 8000);
    if (!content) continue;

    notes.push({
      id,
      owner_name: getCol(entry.row, ['Note Owner', 'Owner']).slice(0, 140),
      note_type: (getCol(entry.row, ['Note Type', 'Note Title', 'Title']) || 'Zoho Note').slice(0, 120),
      content,
      module: module || (candidate_id ? 'Candidates' : contact_id ? 'Contacts' : 'Clients'),
      parent_id: sanitizeZohoFirestoreId(
        parent_id || candidate_id || contact_id || client_id || job_id || interview_id || '',
        'ref'
      ),
      candidate_id,
      client_id,
      contact_id,
      job_id,
      interview_id,
      created_by: getCol(entry.row, ['Created By', 'Note Owner']).slice(0, 140),
    });
  }

  return {
    files: classifications,
    clients,
    contacts,
    candidates,
    experience,
    education,
    notes,
    autoCreatedClients,
    orphanRows,
    stats: {
      candidateRows: rawCandidates.length,
      experienceRows: rawExperience.length,
      educationRows: rawEducation.length,
      contactRows: rawContacts.length,
      noteRows: rawNotes.length,
      attachmentRows: rawAttachments.length,
      autoCreatedClientsCount: autoCreatedClients.filter((c) => !c.alreadyExistsInDb).length,
      contactsLinkedToClients,
      contactsUnassignedClient,
      experienceLinked: experience.length,
      educationLinked: education.length,
      notesLinked: notes.length,
      orphanCount: orphanRows.length,
      approvalConsolidatedCount,
    },
    warnings,
  };
}

// =====================================================================
// Legacy Zoho Candidate Assembler (used by ZohoCsvImportPanel)
// =====================================================================
export async function parseAndAssembleZohoCsvFiles(
  files: File[]
): Promise<ZohoCsvBundleSummary> {
  const relational = await parseZohoRelationalFiles(files);

  const expByCand = new Map<string, RelationalExperienceDraft[]>();
  for (const exp of relational.experience) {
    const list = expByCand.get(exp.candidate_id) ?? [];
    list.push(exp);
    expByCand.set(exp.candidate_id, list);
  }

  const eduByCand = new Map<string, RelationalEducationDraft[]>();
  for (const edu of relational.education) {
    const list = eduByCand.get(edu.candidate_id) ?? [];
    list.push(edu);
    eduByCand.set(edu.candidate_id, list);
  }

  const notesByCand = new Map<string, RelationalNoteDraft[]>();
  for (const note of relational.notes) {
    if (!note.candidate_id) continue;
    const list = notesByCand.get(note.candidate_id) ?? [];
    list.push(note);
    notesByCand.set(note.candidate_id, list);
  }

  const candidates: AssembledZohoCandidate[] = relational.candidates.map((c) => {
    const exps = expByCand.get(c.id) ?? [];
    const edus = eduByCand.get(c.id) ?? [];
    const cNotes = notesByCand.get(c.id) ?? [];

    const workHistory: WorkHistoryEntry[] = exps.slice(0, 15).map((e) => ({
      company: e.company,
      role: e.job_title,
      period: [e.start_date, e.end_date].filter(Boolean).join(' – '),
      industry: e.industry,
      highlights: e.summary.slice(0, 1200),
      anonymizedSummary: e.anonymized_summary.slice(0, 1200),
    }));

    const education: EducationEntry[] = edus.slice(0, 10).map((ed) => ({
      institution: ed.institution,
      degree: [ed.degree, ed.major].filter(Boolean).join(' — '),
      year: [ed.start_date, ed.end_date].filter(Boolean).join(' – '),
    }));

    const recruiterNotesSummary = [
      c.inline_description_note,
      ...cNotes.map((n) => `[${n.note_type}] ${n.content}`),
    ]
      .filter(Boolean)
      .join('\n\n')
      .slice(0, 4000);

    return {
      zohoCandidateId: c.id,
      legacy_code: c.legacy_code,
      first_name: c.first_name,
      last_name: c.last_name,
      full_name: c.full_name,
      current_job_title: c.current_job_title,
      current_employer: c.current_employer,
      email: c.email,
      secondary_email: c.secondary_email,
      mobile: c.mobile,
      phone: c.phone,
      linkedin_url: c.linkedin_url,
      sharepoint_url: c.sharepoint_url,
      street: c.street,
      city: c.city,
      state_province: c.state_province,
      zip_code: c.zip_code,
      country: c.country,
      region: c.region,
      municipality: c.municipality,
      current_location: c.current_location,
      citizenship: c.citizenship,
      passport_number: c.passport_number,
      id_number: c.id_number,
      date_of_birth: c.date_of_birth,
      notice_period: c.notice_period,
      current_salary: c.current_salary,
      expected_salary: c.expected_salary,
      current_rate: c.current_rate,
      expected_rate: c.expected_rate,
      rate_to_client: c.rate_to_client,
      current_annual_package: c.current_annual_package,
      current_benefits: c.current_benefits,
      annual_leave_days: c.annual_leave_days,
      salary_frequency: c.salary_frequency,
      currency: c.currency,
      experience_years: c.experience_years,
      highest_qualification: c.highest_qualification,
      candidate_summary: c.candidate_summary,
      speculative_pitch: c.speculative_pitch,
      skill_set: c.skill_set,
      top_technical_skills: c.top_technical_skills,
      technologies_tools: c.technologies_tools,
      certifications: c.certifications,
      languages: c.languages,
      open_to_relocation: c.open_to_relocation,
      open_to_contract: c.open_to_contract,
      open_to_permanent: c.open_to_permanent,
      candidate_status: c.candidate_status,
      candidate_stage: c.candidate_stage,
      source: c.source,
      origin: c.origin,
      is_active: c.is_active,
      is_hot: c.is_hot,
      is_fresh: c.is_fresh,
      is_unqualified: c.is_unqualified,
      reason_for_rejection: c.reason_for_rejection,
      rating: c.rating,
      qualified: c.qualified,
      technical_recruiter: c.technical_recruiter,
      sent_to_recruitment_lead: c.sent_to_recruitment_lead,
      sent_to_technical_lead: c.sent_to_technical_lead,
      tl_approved: c.tl_approved,
      rl_approved: c.rl_approved,
      assignment_completed: c.assignment_completed,
      assignment_location: c.assignment_location,
      tech_assignment: c.tech_assignment,
      ikm_tested: c.ikm_tested,
      ikm_1_subject: c.ikm_1_subject,
      ikm_1_score: c.ikm_1_score,
      ikm_1_percentile: c.ikm_1_percentile,
      ikm_2_subject: c.ikm_2_subject,
      ikm_2_score: c.ikm_2_score,
      ikm_2_percentile: c.ikm_2_percentile,
      experienceRecords: exps,
      educationRecords: edus,
      workHistory,
      education,
      noteRecords: cNotes,
      source_file_name: c.source_file_name,
      cv_parsed: c.cv_parsed,
      formatted_resume_generated: c.formatted_resume_generated,
      candidate_summary_generated: c.candidate_summary_generated,
      attachments: c.attachments,
      formatted_resume_doc: c.formatted_resume_doc,
      candidate_summary_doc: c.candidate_summary_doc,
      recruiterNotesSummary,
      linkedExperienceCount: exps.length,
      linkedEducationCount: edus.length,
      linkedNotesCount: cNotes.length,
      linkedAttachmentsCount: c.attachments.length,
    };
  });

  const attachmentsMappedToSlots = candidates.reduce((s, c) => s + c.attachments.length, 0);

  return {
    files: relational.files,
    candidates,
    stats: {
      candidateRows: relational.stats.candidateRows,
      experienceRows: relational.stats.experienceRows,
      experienceMatched: relational.stats.experienceLinked,
      educationRows: relational.stats.educationRows,
      educationMatched: relational.stats.educationLinked,
      notesRows: relational.stats.noteRows,
      notesMatched: relational.notes.filter((n) => Boolean(n.candidate_id)).length,
      attachmentRows: relational.stats.attachmentRows,
      attachmentsMatched: attachmentsMappedToSlots,
      attachmentsMappedToSlots,
      attachmentsLoggedToNotes: 0,
      tabularFilesIgnored: relational.files.filter((f) => f.role === 'ignored_tabular').length,
    },
    warnings: relational.warnings,
  };
}
