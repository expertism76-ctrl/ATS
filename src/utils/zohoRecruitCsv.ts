import {
  CANDIDATE_STAGES,
  EMPTY_DOC_REF,
  FIELD_LIMITS,
  NOTICE_PERIOD_OPTIONS,
  type CandidateAttachment,
  type CandidateAttachmentLabel,
  type CandidateDocRef,
  type CandidateStage,
  type EducationEntry,
  type NoticePeriodOption,
  type SalaryFrequencyOption,
  type WorkHistoryEntry,
} from '../types';
import { generateRecordId } from '../services/firestoreService';

export type ZohoCsvFileRole =
  | 'candidates'
  | 'experience'
  | 'education'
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

export interface AssembledZohoCandidate {
  zohoCandidateId: string;
  candidateNumber: string;
  fullName: string;
  currentTitle: string;
  email: string;
  whatsappPhone: string;
  secondPhone: string;
  linkedinUrl: string;
  githubUrl: string;
  portfolioUrl: string;
  suburb: string;
  city: string;
  state: string;
  location: string;
  citizenship: string;
  passportNumber: string;
  idNumber: string;
  dateOfBirth: string;
  noticePeriod: NoticePeriodOption;
  currentSalary: number;
  salaryFrequency: SalaryFrequencyOption;
  desiredCompensation: string;
  yearsExperience: number;
  summary: string;
  speculativePitch: string;
  skills: string[];
  workHistory: WorkHistoryEntry[];
  education: EducationEntry[];
  certifications: string[];
  languages: string[];
  sourceFileName: string;
  cvParsed: boolean;
  formattedResumeGenerated: boolean;
  candidateSummaryGenerated: boolean;
  attachments: CandidateAttachment[];
  formattedResumeDoc: CandidateDocRef;
  candidateSummaryDoc: CandidateDocRef;
  stage: CandidateStage;
  recruiterNotes: string;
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

export function normalizeZohoPhoneDigits(val: string | undefined): string {
  const digits = (val ?? '').replace(/\D+/g, '');
  if (digits.length >= 9) {
    return digits.slice(-9);
  }
  return digits;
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

  // Final cell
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

function hasAnyHeader(normSet: Set<string>, candidates: string[]): boolean {
  return candidates.some((h) => normSet.has(normalizeHeaderKey(h)));
}

export function detectZohoCsvRole(
  fileName: string,
  headers: string[],
  rowCount: number
): { role: ZohoCsvFileRole; roleLabel: string } {
  const lowerName = fileName.toLowerCase();
  const normSet = new Set(headers.map(normalizeHeaderKey));

  const hasNoteCols =
    hasAnyHeader(normSet, ['Note Content', 'Note Title']) ||
    (hasAnyHeader(normSet, ['Parent ID', 'Parent Id']) &&
      hasAnyHeader(normSet, ['Note Content', 'Content', 'Created By']));

  const hasAttachmentCols =
    hasAnyHeader(normSet, ['Attachment Category', 'Attachment Owner']) ||
    (hasAnyHeader(normSet, ['File Name', 'FileName']) &&
      hasAnyHeader(normSet, ['Size', 'File Size', 'Parent ID', 'Parent Id']));

  const hasExperienceCols =
    hasAnyHeader(normSet, ['Occupation / Title', 'Occupation', 'Work Duration', 'I currently work here']) ||
    (hasAnyHeader(normSet, ['Candidate Id']) &&
      hasAnyHeader(normSet, ['Company', 'Company Name']) &&
      !hasAnyHeader(normSet, ['Email', 'First Name', 'Last Name']));

  const hasEducationCols =
    hasAnyHeader(normSet, ['Institute / School', 'Institute', 'School', 'Major / Department', 'Degree']) &&
    !hasAnyHeader(normSet, ['Email', 'First Name', 'Last Name']);

  const hasCandidateMasterCols =
    hasAnyHeader(normSet, ['Candidate Id', 'Record Id']) &&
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
    return { role: 'notes', roleLabel: 'Zoho Notes CSV' };
  }
  if (lowerName.includes('attachment') || hasAttachmentCols) {
    return { role: 'attachments', roleLabel: 'Zoho Attachments CSV' };
  }
  if (lowerName.includes('experience') || hasExperienceCols) {
    return { role: 'experience', roleLabel: 'Zoho Experience Details CSV' };
  }
  if (lowerName.includes('education') || hasEducationCols) {
    return { role: 'education', roleLabel: 'Zoho Educational Details CSV' };
  }
  if (hasCandidateMasterCols || (lowerName.includes('candidate') && !lowerName.includes('tabular'))) {
    return { role: 'candidates', roleLabel: 'Zoho Candidates Master CSV' };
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
      return u.toString().slice(0, FIELD_LIMITS.urlMax);
    }
    return '';
  } catch {
    if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(\/.*)?$/.test(trimmed)) {
      return `https://${trimmed}`.slice(0, FIELD_LIMITS.urlMax);
    }
    return '';
  }
}

function parseSalaryNumber(raw: string): number {
  if (!raw.trim()) return 0;
  // Extract first reasonable numeric group (handles "R 65,000.00", "ZAR 850000", "75 000")
  const normalized = raw.replace(/\s+/g, '');
  const match = normalized.match(/[\d,.]+/);
  if (!match) return 0;
  let numStr = match[0];
  // If both commas and dots exist, assume commas are thousands separators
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
  if (lower.includes('hour') || lower.includes('/hr') || lower === 'hourly') {
    return 'Per Hour';
  }
  if (lower.includes('month') || lower.includes('/mo') || lower === 'monthly') {
    return 'Per Month';
  }
  return '';
}

function normalizeNoticePeriod(raw: string): {
  normalized: NoticePeriodOption;
  unmappedRaw: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) return { normalized: '', unmappedRaw: '' };
  if ((NOTICE_PERIOD_OPTIONS as readonly string[]).includes(trimmed)) {
    return { normalized: trimmed as NoticePeriodOption, unmappedRaw: '' };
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
    return { normalized: 'Immediately Available', unmappedRaw: '' };
  }
  if (
    lower.includes('2 week') ||
    lower.includes('two week') ||
    lower.includes('14 day') ||
    lower.includes('1 week') ||
    lower.includes('7 day')
  ) {
    return { normalized: '2 Weeks', unmappedRaw: '' };
  }
  if (lower.includes('calendar month')) {
    return { normalized: '1 Calendar Month', unmappedRaw: '' };
  }
  if (
    lower.includes('30 day') ||
    lower.includes('1 month') ||
    lower.includes('one month') ||
    lower.includes('4 week')
  ) {
    return { normalized: '30 Days', unmappedRaw: '' };
  }

  return { normalized: '', unmappedRaw: trimmed };
}

function normalizeCandidateStage(rawStatus: string): CandidateStage {
  const trimmed = rawStatus.trim();
  if (!trimmed) return 'Sourced';
  if ((CANDIDATE_STAGES as readonly string[]).includes(trimmed)) {
    return trimmed as CandidateStage;
  }
  const lower = trimmed.toLowerCase();
  if (lower.includes('placed') || lower.includes('hired')) return 'Placed';
  if (lower.includes('offer')) return 'Offer';
  if (lower.includes('interview')) return 'Interviewing';
  if (lower.includes('submit')) return 'Submitted';
  if (lower.includes('screen') || lower.includes('qualified') || lower.includes('shortlist')) {
    return 'Screening';
  }
  if (lower.includes('archiv') || lower.includes('reject') || lower.includes('inactive')) {
    return 'Archived';
  }
  return 'Sourced';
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

  // Fallback by filename only when Zoho Category column is blank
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

function formatByteLabel(bytes: number): string {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function sortTimeMs(rawDate: string): number {
  if (!rawDate) return 0;
  const parsed = Date.parse(rawDate);
  return Number.isFinite(parsed) ? parsed : 0;
}

export async function parseAndAssembleZohoCsvFiles(
  files: File[]
): Promise<ZohoCsvBundleSummary> {
  const classifications: ZohoCsvFileClassification[] = [];
  const warnings: string[] = [];

  const candidateRows: Record<string, string>[] = [];
  const experienceRows: Record<string, string>[] = [];
  const educationRows: Record<string, string>[] = [];
  const noteRows: Record<string, string>[] = [];
  const attachmentRows: Record<string, string>[] = [];
  let tabularFilesIgnored = 0;

  for (const file of files) {
    const text = await file.text();
    const { headers, rows } = parseCsvText(text);
    const { role, roleLabel } = detectZohoCsvRole(file.name, headers, rows.length);

    let warning: string | undefined;
    if (role === 'unknown') {
      warning = `Unrecognized CSV structure (${headers.slice(0, 5).join(', ') || 'no headers'}); ignored.`;
      warnings.push(`${file.name}: ${warning}`);
    } else if (role === 'ignored_tabular') {
      tabularFilesIgnored += 1;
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

    if (role === 'candidates') candidateRows.push(...rows);
    else if (role === 'experience') experienceRows.push(...rows);
    else if (role === 'education') educationRows.push(...rows);
    else if (role === 'notes') noteRows.push(...rows);
    else if (role === 'attachments') attachmentRows.push(...rows);
  }

  if (candidateRows.length === 0) {
    warnings.push(
      'No Zoho Candidates master CSV rows found. Include Candidates_001.csv (with Candidate Id) so child records can be assembled.'
    );
  }

  // Build lookup indexes by exact Candidate Id and stripped zcrm_ ID
  const validIdsExact = new Set<string>();
  const exactIdByStripped = new Map<string, string>();
  for (const row of candidateRows) {
    const cid = cleanZohoId(getCol(row, ['Candidate Id', 'Record Id', 'ID']));
    if (cid) {
      validIdsExact.add(cid);
      const stripped = stripZcrmPrefix(cid);
      if (stripped && !exactIdByStripped.has(stripped)) {
        exactIdByStripped.set(stripped, cid);
      }
    }
  }

  const resolveJoinId = (row: Record<string, string>, allowParentFallback: boolean): string => {
    const primary = cleanZohoId(getCol(row, ['Candidate Id', 'Candidate_Id']));
    const fallback = allowParentFallback
      ? cleanZohoId(getCol(row, ['Parent ID', 'Parent Id', 'Parent_ID', 'Parent Record Id', 'Record Id']))
      : '';
    const candidateKey = primary || fallback;
    if (!candidateKey) return '';
    if (validIdsExact.has(candidateKey)) return candidateKey;
    const stripped = stripZcrmPrefix(candidateKey);
    return exactIdByStripped.get(stripped) || candidateKey;
  };

  // Group child rows by Candidate Id
  const experienceByCandidate = new Map<string, Record<string, string>[]>();
  let experienceMatched = 0;
  for (const row of experienceRows) {
    const joinId = resolveJoinId(row, true);
    if (!joinId) continue;
    const list = experienceByCandidate.get(joinId) ?? [];
    list.push(row);
    experienceByCandidate.set(joinId, list);
    if (validIdsExact.has(joinId)) experienceMatched += 1;
  }

  const educationByCandidate = new Map<string, Record<string, string>[]>();
  let educationMatched = 0;
  for (const row of educationRows) {
    const joinId = resolveJoinId(row, true);
    if (!joinId) continue;
    const list = educationByCandidate.get(joinId) ?? [];
    list.push(row);
    educationByCandidate.set(joinId, list);
    if (validIdsExact.has(joinId)) educationMatched += 1;
  }

  const notesByCandidate = new Map<string, Record<string, string>[]>();
  let notesMatched = 0;
  for (const row of noteRows) {
    const joinId = resolveJoinId(row, true);
    if (!joinId) continue;
    const list = notesByCandidate.get(joinId) ?? [];
    list.push(row);
    notesByCandidate.set(joinId, list);
    if (validIdsExact.has(joinId)) notesMatched += 1;
  }

  const attachmentsByCandidate = new Map<string, Record<string, string>[]>();
  let attachmentsMatched = 0;
  for (const row of attachmentRows) {
    const joinId = resolveJoinId(row, true);
    if (!joinId) continue;
    const list = attachmentsByCandidate.get(joinId) ?? [];
    list.push(row);
    attachmentsByCandidate.set(joinId, list);
    if (validIdsExact.has(joinId)) attachmentsMatched += 1;
  }

  let attachmentsMappedToSlots = 0;
  let attachmentsLoggedToNotes = 0;

  const candidates: AssembledZohoCandidate[] = candidateRows.map((row, idx) => {
    const zohoCandidateId =
      cleanZohoId(getCol(row, ['Candidate Id', 'Record Id', 'ID'])) || `zoho_row_${idx + 1}`;
    const candidateNumber = getCol(row, ['Candidate ID', 'Candidate Number', 'Ref Number', 'Reference']);

    const firstName = getCol(row, ['First Name', 'First_Name']);
    const lastName = getCol(row, ['Last Name', 'Last_Name']);
    const fullNameRaw =
      getCol(row, ['Full Name', 'Candidate Name', 'Full_Name']) ||
      [firstName, lastName].filter(Boolean).join(' ');
    const fullName = fullNameRaw.slice(0, FIELD_LIMITS.nameMax) || 'Unnamed Candidate';

    const email = getCol(row, ['Email', 'Email Address', 'Secondary Email']).slice(
      0,
      FIELD_LIMITS.emailMax
    );
    const whatsappPhone = getCol(row, ['Mobile', 'Mobile Phone', 'WhatsApp', 'Cell']).slice(
      0,
      FIELD_LIMITS.phoneMax
    );
    const secondPhone = getCol(row, ['Phone', 'Work Phone', 'Home Phone', 'Other Phone']).slice(
      0,
      FIELD_LIMITS.phoneMax
    );
    const currentTitle = getCol(row, [
      'Current Job Title',
      'Job Title',
      'Current Title',
      'Title',
    ]).slice(0, FIELD_LIMITS.nameMax);

    const linkedinUrl = sanitizeSafeUrl(
      getCol(row, ['LinkedIn Profile', 'LinkedIn', 'LinkedIn URL'])
    );
    const githubUrl = sanitizeSafeUrl(getCol(row, ['GitHub', 'GitHub URL']));
    const portfolioUrl = sanitizeSafeUrl(getCol(row, ['Website', 'Portfolio', 'Portfolio URL']));

    const suburb = getCol(row, ['Street', 'Suburb', 'Address Line 1']).slice(0, 120);
    const city = getCol(row, ['City', 'Town']).slice(0, 120);
    const state = getCol(row, ['State', 'Province', 'Region']).slice(0, 120);
    const country = getCol(row, ['Country']).slice(0, 80);
    const location = (
      getCol(row, ['Location', 'Current Location']) ||
      [suburb, city, state, country].filter(Boolean).join(', ')
    ).slice(0, FIELD_LIMITS.locationMax);

    const citizenship = getCol(row, ['Citizenship', 'Nationality', 'Country of Citizenship']).slice(
      0,
      80
    );
    const idNumber = getCol(row, [
      'ID Number',
      'National ID',
      'SA ID',
      'SA ID Number',
      'Identity Number',
    ]).slice(0, 60);
    const isSa = citizenship.toLowerCase().includes('south africa');
    const passportNumber = isSa
      ? ''
      : getCol(row, ['Passport Number', 'Passport No', 'Passport']).slice(0, 60);
    const dateOfBirth = getCol(row, ['Date of Birth', 'DOB', 'Birth Date']).slice(0, 40);

    const rawYears = getCol(row, ['Experience in Years', 'Years of Experience', 'Total Experience']);
    const parsedYears = Number(rawYears.replace(/[^0-9.]/g, ''));
    const yearsExperience = Number.isFinite(parsedYears)
      ? Math.max(0, Math.min(70, Math.round(parsedYears * 10) / 10))
      : 0;

    const currentSalaryRaw = getCol(row, [
      'Current Salary',
      'Current Annual Package',
      'Current Package',
    ]);
    const currentSalary = parseSalaryNumber(currentSalaryRaw);
    const salaryFreqRaw = getCol(row, [
      'Salary Frequency',
      'Current Salary Type',
      'Salary Type',
      'Package Type',
    ]);
    const salaryFrequency = parseSalaryFrequency(salaryFreqRaw || currentSalaryRaw);

    const expectedSalaryRaw = getCol(row, ['Expected Salary', 'Desired Compensation', 'Expected Package']);
    const expectedFreqRaw = getCol(row, ['Expected Salary Frequency', 'Expected Salary Type']);
    const desiredCompensation = [expectedSalaryRaw, expectedFreqRaw]
      .filter(Boolean)
      .join(' ')
      .trim()
      .slice(0, 80);

    const rawNotice = getCol(row, ['Notice Period', 'Availability']);
    const { normalized: noticePeriod, unmappedRaw: unmappedNotice } = normalizeNoticePeriod(rawNotice);

    const skillRawA = getCol(row, ['Skill Set', 'Skills', 'Core Skills']);
    const skillRawB = getCol(row, [
      'Technologies, Tools, Methodologies, etc.',
      'Technologies',
      'Tools',
    ]);
    const skills = splitMultiValueList(
      [skillRawA, skillRawB].filter(Boolean).join(','),
      FIELD_LIMITS.skillsMax,
      80
    );

    const certRaw = getCol(row, [
      'Certifications, Courses and Accreditations',
      'Certifications',
      'Courses',
    ]);
    const certifications = splitMultiValueList(certRaw, FIELD_LIMITS.certificationsMax, 100);
    const languages = splitMultiValueList(
      getCol(row, ['Languages']),
      FIELD_LIMITS.languagesMax,
      60
    );

    const rawSummary = stripZohoUserMarkup(
      getCol(row, ['Candidate Summary', 'Summary', 'Executive Summary', 'Profile Summary'])
    );
    const summary = rawSummary.slice(0, FIELD_LIMITS.summaryMax);

    // Linked Experience -> workHistory
    const linkedExp = experienceByCandidate.get(zohoCandidateId) ?? [];
    const workHistory: WorkHistoryEntry[] = linkedExp
      .map((exp) => {
        const from = getCol(exp, ['From', 'Start Date']);
        const to =
          getCol(exp, ['To', 'End Date']) ||
          (getCol(exp, ['I currently work here']).toLowerCase() === 'true' ? 'Present' : '');
        const period =
          getCol(exp, ['Work Duration', 'Duration', 'Period']) ||
          [from, to].filter(Boolean).join(' – ');
        const highlights = stripZohoUserMarkup(
          getCol(exp, ['Summary', 'Description', 'Highlights'])
        ).slice(0, 1200);

        return {
          company: getCol(exp, ['Company', 'Company Name', 'Employer']).slice(0, 120) || 'Company',
          role:
            getCol(exp, ['Occupation / Title', 'Occupation', 'Title', 'Job Title']).slice(0, 120) ||
            'Role',
          period: period.slice(0, 80),
          industry: getCol(exp, ['Industry']).slice(0, 100),
          highlights,
          anonymizedSummary: highlights,
        };
      })
      .slice(0, FIELD_LIMITS.workHistoryMax);

    // Linked Education -> education
    const linkedEdu = educationByCandidate.get(zohoCandidateId) ?? [];
    const education: EducationEntry[] = linkedEdu
      .map((edu) => {
        const degreePart = getCol(edu, ['Degree', 'Qualification']);
        const majorPart = getCol(edu, ['Major / Department', 'Major', 'Department']);
        const degree = [degreePart, majorPart].filter(Boolean).join(' — ').slice(0, 140);
        const from = getCol(edu, ['From', 'Start Date']);
        const to = getCol(edu, ['To', 'End Date']);
        const year = (
          getCol(edu, ['Duration', 'Year', 'Graduation Year']) ||
          [from, to].filter(Boolean).join(' – ')
        ).slice(0, 40);

        return {
          institution:
            getCol(edu, ['Institute / School', 'Institute', 'School', 'University', 'College']).slice(
              0,
              140
            ) || 'Institution',
          degree,
          year,
        };
      })
      .slice(0, FIELD_LIMITS.educationMax);

    // Linked Attachments -> CandidateAttachment[] + slot docs
    const linkedAtts = attachmentsByCandidate.get(zohoCandidateId) ?? [];
    const attachments: CandidateAttachment[] = [];
    const extraAttachmentMetaLines: string[] = [];
    let sourceFileName = '';
    let formattedResumeDoc: CandidateDocRef = { ...EMPTY_DOC_REF };
    let candidateSummaryDoc: CandidateDocRef = { ...EMPTY_DOC_REF };
    let formattedResumeGenerated = false;
    let candidateSummaryGenerated = false;

    for (const att of linkedAtts) {
      const fileName = getCol(att, ['File Name', 'FileName', 'Name']).slice(0, 200);
      if (!fileName) continue;

      const rawCategory = getCol(att, ['Attachment Category', 'Category', 'Type', 'Attachment Type']);
      const { slotLabel, categoryDisplay } = mapZohoAttachmentCategory(rawCategory, fileName);
      const sizeBytes = parseAttachmentSizeBytes(getCol(att, ['Size', 'File Size']));
      const uploadedAt =
        getCol(att, ['Created Time', 'Modified Time', 'Created At']).slice(0, 60) ||
        new Date().toISOString();

      if (slotLabel) {
        if (attachments.length < 20) {
          attachments.push({
            id: generateRecordId('att'),
            label: slotLabel,
            fileName,
            url: '',
            mimeType: inferMimeTypeFromFileName(fileName),
            sizeBytes,
            uploadedAt,
          });
          attachmentsMappedToSlots += 1;
        }
        if (slotLabel === 'Original CV' && !sourceFileName) {
          sourceFileName = fileName;
        } else if (slotLabel === 'Formatted CV' && !formattedResumeDoc.fileName) {
          formattedResumeDoc = { fileName, url: '', sizeBytes, uploadedAt };
          formattedResumeGenerated = true;
        } else if (slotLabel === 'Candidate Summary' && !candidateSummaryDoc.fileName) {
          candidateSummaryDoc = { fileName, url: '', sizeBytes, uploadedAt };
          candidateSummaryGenerated = true;
        }
      } else {
        attachmentsLoggedToNotes += 1;
        extraAttachmentMetaLines.push(
          `- [${categoryDisplay}] ${fileName} (${formatByteLabel(sizeBytes)}${uploadedAt ? `, ${uploadedAt}` : ''})`
        );
      }
    }

    // Linked Notes + Description/Additional Info -> recruiterNotes
    const noteSections: string[] = [];
    const description = stripZohoUserMarkup(getCol(row, ['Description']));
    const additionalInfo = stripZohoUserMarkup(
      getCol(row, ['Additional Info', 'Additional Information', 'Comments'])
    );
    if (description) noteSections.push(description);
    if (additionalInfo) noteSections.push(`Additional Info: ${additionalInfo}`);
    if (unmappedNotice) noteSections.push(`Notice Period (Zoho): ${unmappedNotice}`);
    if (currentSalaryRaw && !salaryFrequency) {
      noteSections.push(`Zoho Package: ${currentSalaryRaw}`);
    }

    const linkedNotes = [...(notesByCandidate.get(zohoCandidateId) ?? [])].sort((a, b) => {
      const ta = sortTimeMs(getCol(a, ['Created Time', 'Modified Time']));
      const tb = sortTimeMs(getCol(b, ['Created Time', 'Modified Time']));
      return ta - tb;
    });

    if (linkedNotes.length > 0) {
      const formattedNotes = linkedNotes
        .map((n) => {
          const timestamp = getCol(n, ['Created Time', 'Modified Time']);
          const author = getCol(n, ['Created By', 'Note Owner', 'Owner']);
          const title = stripZohoUserMarkup(getCol(n, ['Note Title', 'Title']));
          const content = stripZohoUserMarkup(getCol(n, ['Note Content', 'Content', 'Notes']));
          if (!title && !content) return '';
          const headerParts = [timestamp ? `[${timestamp}]` : '', author ? `(${author})` : '']
            .filter(Boolean)
            .join(' ');
          const body = title && content ? `${title}: ${content}` : title || content;
          return headerParts ? `${headerParts} ${body}` : body;
        })
        .filter(Boolean);
      if (formattedNotes.length > 0) {
        noteSections.push(`Zoho Notes:\n${formattedNotes.join('\n')}`);
      }
    }

    if (extraAttachmentMetaLines.length > 0) {
      noteSections.push(`Zoho Other Attachments:\n${extraAttachmentMetaLines.join('\n')}`);
    }

    const recruiterNotes = noteSections.join('\n\n').slice(0, FIELD_LIMITS.notesMax);
    const stage = normalizeCandidateStage(getCol(row, ['Candidate Status', 'Status', 'Stage']));

    return {
      zohoCandidateId,
      candidateNumber,
      fullName,
      currentTitle,
      email,
      whatsappPhone,
      secondPhone,
      linkedinUrl,
      githubUrl,
      portfolioUrl,
      suburb,
      city,
      state,
      location,
      citizenship,
      passportNumber,
      idNumber,
      dateOfBirth,
      noticePeriod,
      currentSalary,
      salaryFrequency,
      desiredCompensation,
      yearsExperience,
      summary,
      speculativePitch: summary,
      skills,
      workHistory,
      education,
      certifications,
      languages,
      sourceFileName,
      cvParsed: Boolean(sourceFileName || workHistory.length > 0 || summary),
      formattedResumeGenerated,
      candidateSummaryGenerated,
      attachments,
      formattedResumeDoc,
      candidateSummaryDoc,
      stage,
      recruiterNotes,
      linkedExperienceCount: workHistory.length,
      linkedEducationCount: education.length,
      linkedNotesCount: linkedNotes.length,
      linkedAttachmentsCount: linkedAtts.length,
    };
  });

  return {
    files: classifications,
    candidates,
    stats: {
      candidateRows: candidateRows.length,
      experienceRows: experienceRows.length,
      experienceMatched,
      educationRows: educationRows.length,
      educationMatched,
      notesRows: noteRows.length,
      notesMatched,
      attachmentRows: attachmentRows.length,
      attachmentsMatched,
      attachmentsMappedToSlots,
      attachmentsLoggedToNotes,
      tabularFilesIgnored,
    },
    warnings,
  };
}
