import {
  collection,
  count,
  deleteDoc,
  doc,
  documentId,
  getAggregateFromServer,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  sum,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import { evaluateCandidateQualification, SUBMISSION_LOCK_TOOLTIP } from '../utils/candidateQualification';
import {
  APPLICATION_STAGES,
  CLIENT_STATUSES,
  CONTACT_STAGES,
  DOCUMENT_SECTION_IDS,
  EMPTY_DOC_REF,
  FIELD_LIMITS,
  INTERVIEW_FORMATS,
  JOB_STATUSES,
  type Activity,
  type Application,
  type ApplicationStage,
  type Candidate,
  type CandidateAttachment,
  type CandidateDocRef,
  type CandidateDocumentSlot,
  type CandidateEducation,
  type CandidateExperience,
  type CandidateQualificationType,
  type CandidateStage,
  type Client,
  type ClientContact,
  type ClientStatus,
  type ContactStage,
  type DocumentSectionId,
  type DocumentTemplate,
  type EmailTemplate,
  type Interview,
  type InterviewFormat,
  type Job,
  type JobStatus,
  type JobType,
  type Note,
  type SalaryFrequencyOption,
} from '../types';

export const DEFAULT_PAGE_SIZE = 25;

// ==========================================
// Helper & Sanitization Utilities
// ==========================================

export function isMissingIndexError(error: unknown): boolean {
  const anyErr = error as { code?: string; message?: string } | null;
  const code = String(anyErr?.code || '').toLowerCase();
  const msg = String(anyErr?.message || '').toLowerCase();
  return (
    code === 'failed-precondition' ||
    code.includes('failed-precondition') ||
    msg.includes('requires an index') ||
    msg.includes('create_composite')
  );
}

export function generateRecordId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 10)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`;
}

export function sanitizeRecordId(raw: string | undefined | null, prefix: string): string {
  const trimmed = (raw ?? '').trim();
  if (/^[a-zA-Z0-9_-]{1,128}$/.test(trimmed)) {
    return trimmed;
  }
  return generateRecordId(prefix);
}

export function generateCandidateNumber(): string {
  const digits = Math.floor(10000 + Math.random() * 90000);
  return `EXP-${digits}`;
}

export function clamp(str: unknown, max: number): string {
  return String(str ?? '').trim().slice(0, max);
}

function clampNullableId(val: unknown): string | null {
  const s = clamp(val, 128);
  return s && /^[a-zA-Z0-9_-]{1,128}$/.test(s) ? s : null;
}

function safeNumber(val: unknown, max = 100000000): number {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(n, max);
}

function cleanStringArray(arr: unknown, maxItems: number, maxLen = 160): string[] {
  if (typeof arr === 'string') {
    return arr
      .split(/[,;\n]/)
      .map((s) => s.trim().slice(0, maxLen))
      .filter(Boolean)
      .slice(0, maxItems);
  }
  if (!Array.isArray(arr)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of arr) {
    const s = clamp(item, maxLen);
    const key = s.toLowerCase();
    if (s && !seen.has(key)) {
      seen.add(key);
      out.push(s);
    }
    if (out.length >= maxItems) break;
  }
  return out;
}

function cleanDocRef(raw: unknown): CandidateDocRef {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_DOC_REF };
  const obj = raw as Record<string, unknown>;
  return {
    fileName: clamp(obj.fileName, 200),
    url: clamp(obj.url, 400),
    sizeBytes: Math.min(25000000, Math.max(0, Number(obj.sizeBytes) || 0)),
    uploadedAt: clamp(obj.uploadedAt, 60),
  };
}

function cleanAttachments(raw: unknown): CandidateAttachment[] {
  if (!Array.isArray(raw)) return [];
  const allowed = new Set(['Original CV', 'ID', 'Passport', 'Formatted CV', 'Candidate Summary']);
  const out: CandidateAttachment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const fileName = clamp(obj.fileName, 200);
    const label = String(obj.label || '');
    if (!fileName || !allowed.has(label)) continue;
    out.push({
      id: clamp(obj.id, 128) || generateRecordId('att'),
      label: label as CandidateAttachment['label'],
      fileName,
      url: clamp(obj.url, 400),
      mimeType: clamp(obj.mimeType, 120) || 'application/octet-stream',
      sizeBytes: Math.min(25000000, Math.max(0, Number(obj.sizeBytes) || 0)),
      uploadedAt: clamp(obj.uploadedAt, 60) || new Date().toISOString(),
    });
    if (out.length >= FIELD_LIMITS.attachmentsMax) break;
  }
  return out;
}

function timestampToMillis(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  if (typeof ts === 'string') {
    const ms = Date.parse(ts);
    return Number.isNaN(ms) ? 0 : ms;
  }
  if (typeof ts === 'object' && ts !== null) {
    if ('toMillis' in ts && typeof (ts as { toMillis: () => number }).toMillis === 'function') {
      return (ts as { toMillis: () => number }).toMillis();
    }
    if ('seconds' in ts && typeof (ts as { seconds: number }).seconds === 'number') {
      return (ts as { seconds: number }).seconds * 1000;
    }
  }
  return 0;
}

export function normalizeSalaryFrequency(raw: unknown): SalaryFrequencyOption {
  const s = String(raw || '').trim();
  if (s === 'Per Month' || s === 'Per Hour' || s === 'Per Annum') return s;
  return '';
}

export function normalizeCandidateStage(raw: unknown): CandidateStage {
  const s = String(raw || '').trim();
  if (s === 'Screening') return 'Screened';
  if (s === 'Interviewing') return 'Interview';
  if (
    s === 'Sourced' ||
    s === 'Screened' ||
    s === 'Submitted' ||
    s === 'Interview' ||
    s === 'Offer' ||
    s === 'Placed' ||
    s === 'Rejected' ||
    s === 'Archived'
  ) {
    return s;
  }
  return 'Sourced';
}

export function normalizeClientStatus(raw: unknown): ClientStatus {
  const s = String(raw || '').trim();
  if ((CLIENT_STATUSES as string[]).includes(s)) return s as ClientStatus;
  if (s === 'Customer' || s === 'Active Client' || s === 'Retained') return 'Active';
  return 'Lead';
}

export function normalizeJobStatus(raw: unknown): JobStatus {
  const s = String(raw || '').trim();
  if ((JOB_STATUSES as string[]).includes(s)) return s as JobStatus;
  if (s === 'Archived') return 'Closed';
  if (s === 'Interviewing' || s === 'Offer Pending') return 'Open';
  return 'Open';
}

export function normalizeApplicationStage(raw: unknown): ApplicationStage {
  const s = String(raw || '').trim();
  if ((APPLICATION_STAGES as string[]).includes(s)) return s as ApplicationStage;
  if (s === 'Interviewing') return 'Interview';
  if (s === 'Shortlisted' || s === 'Screening') return 'Screened';
  if (s === 'Withdrawn') return 'Rejected';
  return 'Sourced';
}

// ==========================================
// Default Email & Document Templates
// ==========================================
export const DEFAULT_EMAIL_TEMPLATES: Omit<EmailTemplate, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>[] = [
  {
    name: 'Live Job — Formal Candidate Submission',
    targetJobType: 'Live Job',
    isDefault: true,
    subject: 'Candidate Submission: {{candidateName}} ({{candidateNumber}}) — {{jobTitle}}',
    body: `Hi {{contactName}},\n\nPlease find attached the formatted resume for {{candidateName}} ({{candidateNumber}}) for the {{jobTitle}} opportunity at {{companyName}}.\n\nCurrent Role: {{currentTitle}}\nNotice Period: {{noticePeriod}}\nCompensation: {{salaryDisplay}}\nCore Competencies: {{skillsSummary}}\n\nPlease let us know your availability for an introductory interview.\n\nKind regards,\nExpertism Recruitment`,
  },
  {
    name: 'Lead — Speculative Anonymized Candidate Pitch',
    targetJobType: 'Lead',
    isDefault: true,
    subject: 'Confidential Talent Brief ({{candidateNumber}}) — {{currentTitle}}',
    body: `Hi {{contactName}},\n\nAhead of our upcoming discussion regarding {{jobTitle}} at {{companyName}}, please find attached an anonymized Candidate Summary ({{candidateNumber}}).\n\nOverview:\n{{speculativePitch}}\n\nNotice Period: {{noticePeriod}}\nTarget Compensation: {{salaryDisplay}}\nKey Skills: {{skillsSummary}}\n\nLet us know if you would like to review the full profile or arrange an exploratory call.\n\nKind regards,\nExpertism Recruitment`,
  },
];

export const DEFAULT_DOCUMENT_SECTION_TITLES: Record<DocumentSectionId, string> = {
  recruiter_notes: 'Recruiter Screening Notes',
  summary: 'Executive Summary',
  skills: 'Core Competencies & Technical Stack',
  experience: 'Professional Experience',
  education: 'Education & Qualifications',
  certifications: 'Certifications & Languages',
};

export const DEFAULT_DOCUMENT_TEMPLATES: Omit<DocumentTemplate, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>[] = [
  {
    name: 'Expertism Formal Resume (Live Job)',
    description: 'Clean executive dossier with full candidate identity, employer names, and compliance.',
    documentType: 'formatted_resume',
    isDefault: true,
    layoutStyle: 'executive',
    accentColor: '#1D4ED8',
    fontFamily: 'sans',
    headerAlignment: 'left',
    sectionHeadingStyle: 'underline',
    density: 'standard',
    skillsLayout: 'columns',
    agencyBrandName: 'Expertism',
    agencySubtitle: 'Executive Search & Technical Recruitment',
    footerText: 'Confidential Candidate Dossier · Prepared by Expertism',
    confidentialityClause:
      'Confidentiality Notice: Presented exclusively to the named hiring organization for recruitment evaluation.',
    includeAgencyHeader: true,
    includeFooter: true,
    includeContactDetails: true,
    includeLocation: true,
    includeIdAndCitizenship: true,
    includeSalaryAndNotice: true,
    useAnonymizedWorkHistory: false,
    includeSummarySection: true,
    includeSkillsSection: true,
    includeExperienceSection: true,
    includeEducation: true,
    includeCertificationsSection: true,
    includeRecruiterNotes: false,
    sectionOrder: ['summary', 'skills', 'experience', 'education', 'certifications', 'recruiter_notes'],
    sectionTitles: { ...DEFAULT_DOCUMENT_SECTION_TITLES },
  },
  {
    name: 'Expertism Discreet Candidate Summary (Lead)',
    description: 'Anonymized speculative profile stripping candidate name, direct contacts, and employers.',
    documentType: 'candidate_summary',
    isDefault: true,
    layoutStyle: 'modern_split',
    accentColor: '#0F172A',
    fontFamily: 'sans',
    headerAlignment: 'left',
    sectionHeadingStyle: 'shaded_bar',
    density: 'standard',
    skillsLayout: 'inline_dots',
    agencyBrandName: 'Expertism',
    agencySubtitle: 'Speculative Talent Brief · Confidential',
    footerText: 'Identity & Employer Names Redacted · Expertism',
    confidentialityClause:
      'Speculative Introduction: Candidate identity, direct contact channels, and employer names are withheld pending interview request.',
    includeAgencyHeader: true,
    includeFooter: true,
    includeContactDetails: false,
    includeLocation: true,
    includeIdAndCitizenship: true,
    includeSalaryAndNotice: true,
    useAnonymizedWorkHistory: true,
    includeSummarySection: true,
    includeSkillsSection: true,
    includeExperienceSection: true,
    includeEducation: true,
    includeCertificationsSection: true,
    includeRecruiterNotes: true,
    sectionOrder: ['summary', 'skills', 'experience', 'education', 'certifications', 'recruiter_notes'],
    sectionTitles: {
      ...DEFAULT_DOCUMENT_SECTION_TITLES,
      summary: 'Speculative Candidate Overview',
      experience: 'Anonymized Sector Experience',
    },
  },
];

// ==========================================
// 1. CLIENTS Normalizer, Builder & CRUD
// ==========================================
export type ClientInput = Omit<Client, 'id' | 'ownerId' | 'created_at' | 'updated_at'>;

export function normalizeClientRecord(id: string, data: Record<string, unknown>): Client {
  return {
    id,
    ownerId: clamp(data.ownerId, 128),
    company_type: clamp(data.company_type ?? data.relationshipType, 120),
    company_name: clamp(data.company_name ?? data.companyName, 160) || 'Unnamed Company',
    reg_number: clamp(data.reg_number, 80),
    industry: clamp(data.industry, 120),
    about_us: clamp(data.about_us ?? data.notes, 4000),
    website: clamp(data.website, 300),
    status: normalizeClientStatus(data.status ?? data.relationshipType),
    location: clamp(data.location, 160),
    estimated_deal_value: safeNumber(data.estimated_deal_value ?? data.estimatedDealValue),
    fee_terms: clamp(data.fee_terms ?? data.feeTerms, 120),
    next_follow_up: clamp(data.next_follow_up ?? data.nextFollowUp, 40),
    created_at: data.created_at ?? data.createdAt ?? null,
    updated_at: data.updated_at ?? data.updatedAt ?? null,
  };
}

export function buildSanitizedClientPayload(ownerId: string, input: Partial<ClientInput>) {
  return {
    ownerId,
    company_type: clamp(input.company_type, 120),
    company_name: clamp(input.company_name, 160) || 'Unnamed Company',
    reg_number: clamp(input.reg_number, 80),
    industry: clamp(input.industry, 120),
    about_us: clamp(input.about_us, 4000),
    website: clamp(input.website, 300),
    status: normalizeClientStatus(input.status),
    location: clamp(input.location, 160),
    estimated_deal_value: safeNumber(input.estimated_deal_value),
    fee_terms: clamp(input.fee_terms, 120),
    next_follow_up: clamp(input.next_follow_up, 40),
  };
}

export async function createClientRecord(ownerId: string, input: ClientInput): Promise<string> {
  const clientId = generateRecordId('cli');
  const payload = buildSanitizedClientPayload(ownerId, input);
  const batch = writeBatch(db);
  batch.set(doc(db, 'clients', clientId), {
    ...payload,
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  });
  batch.set(doc(db, 'activities', generateRecordId('act')), {
    ownerId,
    entityType: 'Client',
    entityId: clientId,
    entityName: clamp(payload.company_name, 140),
    actionType: 'Note Logged',
    summary: clamp(`Added ${payload.status} client "${payload.company_name}"`, 500),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
    return clientId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `clients/${clientId}`);
  }
}

export async function updateClientRecord(
  ownerId: string,
  clientId: string,
  input: ClientInput
): Promise<void> {
  const payload = buildSanitizedClientPayload(ownerId, input);
  const { ownerId: _ignore, ...updatable } = payload;
  try {
    await updateDoc(doc(db, 'clients', clientId), {
      ...updatable,
      updated_at: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `clients/${clientId}`);
  }
}

export async function updateClientStatus(params: {
  ownerId: string;
  clientId: string;
  companyName: string;
  status: ClientStatus;
  nextFollowUp?: string;
}): Promise<void> {
  const batch = writeBatch(db);
  const patch: Record<string, unknown> = {
    status: params.status,
    updated_at: serverTimestamp(),
  };
  if (typeof params.nextFollowUp === 'string') {
    patch.next_follow_up = clamp(params.nextFollowUp, 40);
  }
  batch.update(doc(db, 'clients', params.clientId), patch);
  batch.set(doc(db, 'activities', generateRecordId('act')), {
    ownerId: params.ownerId,
    entityType: 'Client',
    entityId: params.clientId,
    entityName: clamp(params.companyName, 140) || 'Client',
    actionType: params.status === 'Active' ? 'Lead Converted' : 'Stage Moved',
    summary: clamp(`Updated "${params.companyName}" status to ${params.status}`, 500),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `clients/${params.clientId}`);
  }
}

export async function deleteClientRecord(ownerId: string, clientId: string): Promise<void> {
  try {
    const [contactsSnap, jobsSnap, notesSnap] = await Promise.all([
      getDocs(query(collection(db, 'client_contacts'), where('ownerId', '==', ownerId), where('client_id', '==', clientId))),
      getDocs(query(collection(db, 'jobs'), where('ownerId', '==', ownerId), where('client_id', '==', clientId))),
      getDocs(query(collection(db, 'notes'), where('ownerId', '==', ownerId), where('client_id', '==', clientId))),
    ]);

    const batch = writeBatch(db);
    for (const cDoc of contactsSnap.docs) {
      batch.update(cDoc.ref, { client_id: null, updated_at: serverTimestamp() });
    }
    for (const jDoc of jobsSnap.docs) {
      batch.delete(jDoc.ref);
    }
    for (const nDoc of notesSnap.docs) {
      batch.delete(nDoc.ref);
    }
    batch.delete(doc(db, 'clients', clientId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `clients/${clientId}`);
  }
}

// ==========================================
// 2. CLIENT CONTACTS Normalizer, Builder & CRUD
// ==========================================
export type ClientContactInput = Omit<ClientContact, 'id' | 'ownerId' | 'created_at' | 'updated_at'>;

export function normalizeClientContactRecord(id: string, data: Record<string, unknown>): ClientContact {
  const firstName = clamp(data.first_name, 120);
  const lastName = clamp(data.last_name, 120);
  const derivedFull = [firstName, lastName].filter(Boolean).join(' ').trim();
  const fullName = clamp(data.full_name ?? data.fullName, 160) || derivedFull || 'Unnamed Contact';
  const stageRaw = String(data.contact_stage ?? 'Active').trim();
  const contactStage: ContactStage = stageRaw === 'Lead' ? 'Lead' : 'Active';

  return {
    id,
    ownerId: clamp(data.ownerId, 128),
    client_id: clampNullableId(data.client_id ?? data.clientId),
    first_name: firstName,
    last_name: lastName,
    full_name: fullName,
    email: clamp(data.email, 180),
    secondary_email: clamp(data.secondary_email, 180),
    job_title: clamp(data.job_title ?? data.jobTitle, 140),
    department: clamp(data.department, 120),
    division: clamp(data.division, 120),
    team: clamp(data.team, 120),
    work_phone: clamp(data.work_phone ?? data.phone, 45),
    mobile: clamp(data.mobile ?? data.mobilePhone, 45),
    linkedin_url: clamp(data.linkedin_url ?? data.linkedinUrl, 500),
    is_primary_contact: Boolean(data.is_primary_contact ?? data.isPrimary),
    contact_stage: contactStage,
    mailing_street: clamp(data.mailing_street, 240),
    mailing_city: clamp(data.mailing_city, 120),
    mailing_state: clamp(data.mailing_state, 120),
    mailing_zip: clamp(data.mailing_zip, 40),
    mailing_country: clamp(data.mailing_country, 120),
    owner_name: clamp(data.owner_name, 120),
    source: clamp(data.source, 120),
    opt_in_status: clamp(data.opt_in_status, 120),
    email_opt_out: Boolean(data.email_opt_out),
    created_at: data.created_at ?? data.createdAt ?? null,
    updated_at: data.updated_at ?? data.updatedAt ?? null,
  };
}

export function buildSanitizedClientContactPayload(
  ownerId: string,
  input: Partial<ClientContactInput>
) {
  const first_name = clamp(input.first_name, 120);
  const last_name = clamp(input.last_name, 120);
  const combined = [first_name, last_name].filter(Boolean).join(' ').trim();
  const full_name = clamp(input.full_name, 160) || combined || 'Unnamed Contact';
  const contact_stage: ContactStage = input.contact_stage === 'Lead' ? 'Lead' : 'Active';

  return {
    ownerId,
    client_id: clampNullableId(input.client_id),
    first_name,
    last_name,
    full_name,
    email: clamp(input.email, 180),
    secondary_email: clamp(input.secondary_email, 180),
    job_title: clamp(input.job_title, 140),
    department: clamp(input.department, 120),
    division: clamp(input.division, 120),
    team: clamp(input.team, 120),
    work_phone: clamp(input.work_phone, 45),
    mobile: clamp(input.mobile, 45),
    linkedin_url: clamp(input.linkedin_url, 500),
    is_primary_contact: Boolean(input.is_primary_contact),
    contact_stage,
    mailing_street: clamp(input.mailing_street, 240),
    mailing_city: clamp(input.mailing_city, 120),
    mailing_state: clamp(input.mailing_state, 120),
    mailing_zip: clamp(input.mailing_zip, 40),
    mailing_country: clamp(input.mailing_country, 120),
    owner_name: clamp(input.owner_name, 120),
    source: clamp(input.source, 120),
    opt_in_status: clamp(input.opt_in_status, 120),
    email_opt_out: Boolean(input.email_opt_out),
  };
}

export async function createClientContactRecord(
  ownerId: string,
  input: ClientContactInput
): Promise<string> {
  const contactId = generateRecordId('cnt');
  const payload = buildSanitizedClientContactPayload(ownerId, input);
  const batch = writeBatch(db);
  batch.set(doc(db, 'client_contacts', contactId), {
    ...payload,
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  });
  batch.set(doc(db, 'activities', generateRecordId('act')), {
    ownerId,
    entityType: 'Contact',
    entityId: contactId,
    entityName: clamp(payload.full_name, 140),
    actionType: 'Contact Added',
    summary: clamp(`Added contact "${payload.full_name}" (${payload.contact_stage})`, 500),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
    return contactId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `client_contacts/${contactId}`);
  }
}

export async function updateClientContactRecord(
  ownerId: string,
  contactId: string,
  input: ClientContactInput
): Promise<void> {
  const payload = buildSanitizedClientContactPayload(ownerId, input);
  const { ownerId: _ignore, ...updatable } = payload;
  try {
    await updateDoc(doc(db, 'client_contacts', contactId), {
      ...updatable,
      updated_at: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `client_contacts/${contactId}`);
  }
}

export async function updateClientContactEnrichment(
  contactId: string,
  patch: { email?: string; work_phone?: string; mobile?: string }
): Promise<{ email?: string; work_phone?: string; mobile?: string }> {
  const updates: Record<string, unknown> = {
    updated_at: serverTimestamp(),
  };
  const applied: { email?: string; work_phone?: string; mobile?: string } = {};

  if (patch.email !== undefined) {
    const cleanEmail = clamp(patch.email, 180);
    updates.email = cleanEmail;
    applied.email = cleanEmail;
  }
  if (patch.work_phone !== undefined) {
    const cleanWorkPhone = clamp(patch.work_phone, 45);
    updates.work_phone = cleanWorkPhone;
    applied.work_phone = cleanWorkPhone;
  }
  if (patch.mobile !== undefined) {
    const cleanMobile = clamp(patch.mobile, 45);
    updates.mobile = cleanMobile;
    applied.mobile = cleanMobile;
  }

  try {
    await updateDoc(doc(db, 'client_contacts', contactId), updates);
    return applied;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `client_contacts/${contactId}`);
  }
}

export async function deleteClientContactRecord(ownerId: string, contactId: string): Promise<void> {
  try {
    const [jobsSnap, notesSnap] = await Promise.all([
      getDocs(query(collection(db, 'jobs'), where('ownerId', '==', ownerId), where('hiring_manager_id', '==', contactId))),
      getDocs(query(collection(db, 'notes'), where('ownerId', '==', ownerId), where('contact_id', '==', contactId))),
    ]);
    const batch = writeBatch(db);
    for (const jDoc of jobsSnap.docs) {
      batch.update(jDoc.ref, { hiring_manager_id: null, updated_at: serverTimestamp() });
    }
    for (const nDoc of notesSnap.docs) {
      batch.delete(nDoc.ref);
    }
    batch.delete(doc(db, 'client_contacts', contactId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `client_contacts/${contactId}`);
  }
}

// ==========================================
// 3. CANDIDATES Normalizer, Builder & CRUD
// ==========================================
export type CandidateInput = Omit<Candidate, 'id' | 'ownerId' | 'created_at' | 'updated_at'>;

export function normalizeCandidateRecord(id: string, data: Record<string, unknown>): Candidate {
  const firstName = clamp(data.first_name, 120);
  const lastName = clamp(data.last_name, 120);
  const derivedFull = [firstName, lastName].filter(Boolean).join(' ').trim();
  const fullName = clamp(data.full_name ?? data.fullName, 160) || derivedFull || 'Unnamed Candidate';

  const normalized: Candidate = {
    id,
    ownerId: clamp(data.ownerId, 128),
    legacy_code: clamp(data.legacy_code ?? data.candidateNumber, 80) || generateCandidateNumber(),
    first_name: firstName,
    last_name: lastName,
    full_name: fullName,
    email: clamp(data.email, 180),
    secondary_email: clamp(data.secondary_email, 180),
    phone: clamp(data.phone ?? data.secondPhone, 45),
    mobile: clamp(data.mobile ?? data.whatsappPhone, 45),
    id_number: clamp(data.id_number ?? data.idNumber, 80),
    passport_number: clamp(data.passport_number ?? data.passportNumber, 80),
    date_of_birth: clamp(data.date_of_birth ?? data.dateOfBirth, 40),
    citizenship: clamp(data.citizenship, 120),
    street: clamp(data.street ?? data.suburb, 240),
    city: clamp(data.city, 120),
    state_province: clamp(data.state_province ?? data.state, 120),
    zip_code: clamp(data.zip_code, 40),
    country: clamp(data.country, 120),
    region: clamp(data.region, 120),
    municipality: clamp(data.municipality, 120),
    current_location: clamp(data.current_location ?? data.location, 240),
    open_to_relocation: Boolean(data.open_to_relocation),
    current_employer: clamp(data.current_employer, 160),
    current_job_title: clamp(data.current_job_title ?? data.currentTitle, 160),
    experience_years: safeNumber(data.experience_years ?? data.yearsExperience, 80),
    highest_qualification: clamp(data.highest_qualification, 240),
    notice_period: clamp(data.notice_period ?? data.noticePeriod, 80),
    skill_set: cleanStringArray(data.skill_set ?? data.skills, 50, 160),
    top_technical_skills: clamp(data.top_technical_skills, 1000),
    technologies_tools: clamp(data.technologies_tools, 2000),
    certifications: cleanStringArray(data.certifications, 25, 160),
    candidate_summary: clamp(data.candidate_summary ?? data.summary, 6000),
    linkedin_url: clamp(data.linkedin_url ?? data.linkedinUrl, 500),
    sharepoint_url: clamp(data.sharepoint_url, 500),
    currency: clamp(data.currency, 20) || 'ZAR',
    current_salary: safeNumber(data.current_salary ?? data.currentSalary),
    expected_salary: safeNumber(data.expected_salary),
    current_rate: safeNumber(data.current_rate, 10000000),
    expected_rate: safeNumber(data.expected_rate, 10000000),
    rate_to_client: safeNumber(data.rate_to_client, 10000000),
    current_annual_package: safeNumber(data.current_annual_package),
    current_benefits: clamp(data.current_benefits, 1000),
    annual_leave_days: safeNumber(data.annual_leave_days, 365),
    open_to_contract: Boolean(data.open_to_contract),
    open_to_permanent: data.open_to_permanent === undefined ? true : Boolean(data.open_to_permanent),
    candidate_status: clamp(data.candidate_status, 120),
    candidate_stage: normalizeCandidateStage(data.candidate_stage ?? data.stage),
    source: clamp(data.source, 120),
    origin: clamp(data.origin, 120),
    is_active: data.is_active === undefined ? true : Boolean(data.is_active),
    is_hot: Boolean(data.is_hot),
    is_fresh: Boolean(data.is_fresh),
    is_unqualified: Boolean(data.is_unqualified),
    reason_for_rejection: clamp(data.reason_for_rejection, 1000),
    rating: safeNumber(data.rating, 100),
    qualified: Boolean(data.qualified),
    technical_recruiter: clamp(data.technical_recruiter, 120),
    sent_to_recruitment_lead: Boolean(data.sent_to_recruitment_lead),
    sent_to_technical_lead: Boolean(data.sent_to_technical_lead),
    tl_approved: Boolean(data.tl_approved),
    rl_approved: Boolean(data.rl_approved),
    assignment_completed: Boolean(data.assignment_completed),
    assignment_location: clamp(data.assignment_location, 500),
    tech_assignment: clamp(data.tech_assignment, 500),
    ikm_tested: Boolean(data.ikm_tested),
    ikm_1_subject: clamp(data.ikm_1_subject, 160),
    ikm_1_score: clamp(data.ikm_1_score, 40),
    ikm_1_percentile: clamp(data.ikm_1_percentile, 40),
    ikm_2_subject: clamp(data.ikm_2_subject, 160),
    ikm_2_score: clamp(data.ikm_2_score, 40),
    ikm_2_percentile: clamp(data.ikm_2_percentile, 40),
    speculative_pitch: clamp(data.speculative_pitch ?? data.speculativePitch, 4000),
    salary_frequency: normalizeSalaryFrequency(data.salary_frequency ?? data.salaryFrequency),
    languages: cleanStringArray(data.languages, 15, 80),
    source_file_name: clamp(data.source_file_name ?? data.sourceFileName, 200),
    cv_parsed: Boolean(data.cv_parsed ?? data.cvParsed),
    formatted_resume_generated: Boolean(data.formatted_resume_generated ?? data.formattedResumeGenerated),
    candidate_summary_generated: Boolean(data.candidate_summary_generated ?? data.candidateSummaryGenerated),
    formatted_resume_doc: cleanDocRef(data.formatted_resume_doc ?? data.formattedResumeDoc),
    candidate_summary_doc: cleanDocRef(data.candidate_summary_doc ?? data.candidateSummaryDoc),
    attachments: cleanAttachments(data.attachments),
    candidate_type:
      data.candidate_type === 'Qualified' || data.candidateType === 'Qualified' || Boolean(data.qualified)
        ? 'Qualified'
        : 'Unqualified',
    created_at: data.created_at ?? data.createdAt ?? null,
    updated_at: data.updated_at ?? data.updatedAt ?? null,
  };

  return normalized;
}

export function buildSanitizedCandidatePayload(
  ownerId: string,
  input: Partial<CandidateInput>,
  experienceCountHint?: number
) {
  const first_name = clamp(input.first_name, 120);
  const last_name = clamp(input.last_name, 120);
  const combined = [first_name, last_name].filter(Boolean).join(' ').trim();
  const full_name = clamp(input.full_name, 160) || combined || 'Unnamed Candidate';

  const base = {
    ownerId,
    legacy_code: clamp(input.legacy_code, 80) || generateCandidateNumber(),
    first_name,
    last_name,
    full_name,
    email: clamp(input.email, 180),
    secondary_email: clamp(input.secondary_email, 180),
    phone: clamp(input.phone, 45),
    mobile: clamp(input.mobile, 45),
    id_number: clamp(input.id_number, 80),
    passport_number: clamp(input.passport_number, 80),
    date_of_birth: clamp(input.date_of_birth, 40),
    citizenship: clamp(input.citizenship, 120),
    street: clamp(input.street, 240),
    city: clamp(input.city, 120),
    state_province: clamp(input.state_province, 120),
    zip_code: clamp(input.zip_code, 40),
    country: clamp(input.country, 120),
    region: clamp(input.region, 120),
    municipality: clamp(input.municipality, 120),
    current_location: clamp(input.current_location, 240),
    open_to_relocation: Boolean(input.open_to_relocation),
    current_employer: clamp(input.current_employer, 160),
    current_job_title: clamp(input.current_job_title, 160),
    experience_years: safeNumber(input.experience_years, 80),
    highest_qualification: clamp(input.highest_qualification, 240),
    notice_period: clamp(input.notice_period, 80),
    skill_set: cleanStringArray(input.skill_set, 50, 160),
    top_technical_skills: clamp(input.top_technical_skills, 1000),
    technologies_tools: clamp(input.technologies_tools, 2000),
    certifications: cleanStringArray(input.certifications, 25, 160),
    candidate_summary: clamp(input.candidate_summary, 6000),
    linkedin_url: clamp(input.linkedin_url, 500),
    sharepoint_url: clamp(input.sharepoint_url, 500),
    currency: clamp(input.currency, 20) || 'ZAR',
    current_salary: safeNumber(input.current_salary),
    expected_salary: safeNumber(input.expected_salary),
    current_rate: safeNumber(input.current_rate, 10000000),
    expected_rate: safeNumber(input.expected_rate, 10000000),
    rate_to_client: safeNumber(input.rate_to_client, 10000000),
    current_annual_package: safeNumber(input.current_annual_package),
    current_benefits: clamp(input.current_benefits, 1000),
    annual_leave_days: safeNumber(input.annual_leave_days, 365),
    open_to_contract: Boolean(input.open_to_contract),
    open_to_permanent: input.open_to_permanent === undefined ? true : Boolean(input.open_to_permanent),
    candidate_status: clamp(input.candidate_status, 120),
    candidate_stage: normalizeCandidateStage(input.candidate_stage),
    source: clamp(input.source, 120),
    origin: clamp(input.origin, 120),
    is_active: input.is_active === undefined ? true : Boolean(input.is_active),
    is_hot: Boolean(input.is_hot),
    is_fresh: Boolean(input.is_fresh),
    is_unqualified: Boolean(input.is_unqualified),
    reason_for_rejection: clamp(input.reason_for_rejection, 1000),
    rating: safeNumber(input.rating, 100),
    qualified: Boolean(input.qualified),
    technical_recruiter: clamp(input.technical_recruiter, 120),
    sent_to_recruitment_lead: Boolean(input.sent_to_recruitment_lead),
    sent_to_technical_lead: Boolean(input.sent_to_technical_lead),
    tl_approved: Boolean(input.tl_approved),
    rl_approved: Boolean(input.rl_approved),
    assignment_completed: Boolean(input.assignment_completed),
    assignment_location: clamp(input.assignment_location, 500),
    tech_assignment: clamp(input.tech_assignment, 500),
    ikm_tested: Boolean(input.ikm_tested),
    ikm_1_subject: clamp(input.ikm_1_subject, 160),
    ikm_1_score: clamp(input.ikm_1_score, 40),
    ikm_1_percentile: clamp(input.ikm_1_percentile, 40),
    ikm_2_subject: clamp(input.ikm_2_subject, 160),
    ikm_2_score: clamp(input.ikm_2_score, 40),
    ikm_2_percentile: clamp(input.ikm_2_percentile, 40),
    speculative_pitch: clamp(input.speculative_pitch, 4000),
    salary_frequency: normalizeSalaryFrequency(input.salary_frequency),
    languages: cleanStringArray(input.languages, 15, 80),
    source_file_name: clamp(input.source_file_name, 200),
    cv_parsed: Boolean(input.cv_parsed || input.source_file_name),
    formatted_resume_generated: Boolean(input.formatted_resume_generated),
    candidate_summary_generated: Boolean(input.candidate_summary_generated),
    formatted_resume_doc: cleanDocRef(input.formatted_resume_doc),
    candidate_summary_doc: cleanDocRef(input.candidate_summary_doc),
    attachments: cleanAttachments(input.attachments),
  };

  const evalRes = evaluateCandidateQualification(base, experienceCountHint);
  const candidate_type: CandidateQualificationType =
    base.qualified || evalRes.allQualified ? 'Qualified' : 'Unqualified';

  return {
    ...base,
    qualified: candidate_type === 'Qualified',
    candidate_type,
  };
}

export async function createCandidateRecord(
  ownerId: string,
  input: Partial<CandidateInput>,
  experienceCountHint = 0
): Promise<string> {
  const candId = generateRecordId('cand');
  const payload = buildSanitizedCandidatePayload(ownerId, input, experienceCountHint);
  const batch = writeBatch(db);
  batch.set(doc(db, 'candidates', candId), {
    ...payload,
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  });
  batch.set(doc(db, 'activities', generateRecordId('act')), {
    ownerId,
    entityType: 'Candidate',
    entityId: candId,
    entityName: clamp(payload.full_name, 140),
    actionType: payload.cv_parsed ? 'CV Parsed' : 'Note Logged',
    summary: clamp(`Added candidate ${payload.full_name} (${payload.legacy_code})`, 500),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
    return candId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `candidates/${candId}`);
  }
}

export async function updateCandidateRecord(
  ownerId: string,
  candidateId: string,
  input: Partial<CandidateInput>,
  experienceCountHint?: number
): Promise<void> {
  const payload = buildSanitizedCandidatePayload(ownerId, input, experienceCountHint);
  const { ownerId: _ignore, ...updatable } = payload;
  try {
    await updateDoc(doc(db, 'candidates', candidateId), {
      ...updatable,
      updated_at: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `candidates/${candidateId}`);
  }
}

export async function updateCandidateStage(params: {
  ownerId: string;
  candidateId: string;
  candidateName: string;
  stage: CandidateStage;
}): Promise<void> {
  const batch = writeBatch(db);
  batch.update(doc(db, 'candidates', params.candidateId), {
    candidate_stage: params.stage,
    updated_at: serverTimestamp(),
  });
  batch.set(doc(db, 'activities', generateRecordId('act')), {
    ownerId: params.ownerId,
    entityType: 'Candidate',
    entityId: params.candidateId,
    entityName: clamp(params.candidateName, 140),
    actionType: 'Stage Moved',
    summary: clamp(`Moved ${params.candidateName} to ${params.stage}`, 500),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `candidates/${params.candidateId}`);
  }
}

export async function updateCandidateDocumentSlot(params: {
  ownerId: string;
  candidate: Candidate;
  slot: CandidateDocumentSlot;
  docRef: CandidateDocRef;
  systemGenerated?: boolean;
  experienceCount?: number;
}): Promise<{ candidateType: CandidateQualificationType; attachments: CandidateAttachment[] }> {
  const isSummary = params.slot === 'candidate_summary';
  const targetLabel = isSummary ? 'Candidate Summary' : 'Formatted CV';
  const cleanRef = cleanDocRef(params.docRef);
  const hasFile = Boolean(cleanRef.fileName);

  const existingAtts = Array.isArray(params.candidate.attachments) ? params.candidate.attachments : [];
  const nextAtts = existingAtts.filter((a) => a.label !== targetLabel);
  if (hasFile) {
    nextAtts.push({
      id: generateRecordId('att'),
      label: targetLabel,
      fileName: cleanRef.fileName,
      url: cleanRef.url,
      mimeType: cleanRef.fileName.toLowerCase().endsWith('.docx')
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : 'application/pdf',
      sizeBytes: cleanRef.sizeBytes,
      uploadedAt: cleanRef.uploadedAt || new Date().toISOString(),
    });
  }

  const nextCandidate: Candidate = {
    ...params.candidate,
    attachments: nextAtts.slice(0, FIELD_LIMITS.attachmentsMax),
    formatted_resume_doc: isSummary ? params.candidate.formatted_resume_doc : cleanRef,
    candidate_summary_doc: isSummary ? cleanRef : params.candidate.candidate_summary_doc,
    formatted_resume_generated: isSummary
      ? Boolean(params.candidate.formatted_resume_generated)
      : hasFile && Boolean(params.systemGenerated || params.candidate.formatted_resume_generated),
    candidate_summary_generated: isSummary
      ? hasFile && Boolean(params.systemGenerated || params.candidate.candidate_summary_generated)
      : Boolean(params.candidate.candidate_summary_generated),
  };

  const evalRes = evaluateCandidateQualification(nextCandidate, params.experienceCount);
  const patch: Record<string, unknown> = {
    attachments: nextCandidate.attachments,
    candidate_type: evalRes.candidateType,
    qualified: evalRes.allQualified,
    updated_at: serverTimestamp(),
  };
  if (isSummary) {
    patch.candidate_summary_doc = cleanRef;
    patch.candidate_summary_generated = nextCandidate.candidate_summary_generated;
  } else {
    patch.formatted_resume_doc = cleanRef;
    patch.formatted_resume_generated = nextCandidate.formatted_resume_generated;
  }

  const batch = writeBatch(db);
  batch.update(doc(db, 'candidates', params.candidate.id), patch);
  batch.set(doc(db, 'activities', generateRecordId('act')), {
    ownerId: params.ownerId,
    entityType: 'Candidate',
    entityId: params.candidate.id,
    entityName: clamp(params.candidate.full_name, 140),
    actionType: hasFile ? 'Document Generated' : 'Note Logged',
    summary: clamp(
      hasFile
        ? `Saved ${targetLabel} (${cleanRef.fileName}) for ${params.candidate.full_name}`
        : `Removed ${targetLabel} for ${params.candidate.full_name}`,
      500
    ),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return {
      candidateType: evalRes.candidateType,
      attachments: nextCandidate.attachments || [],
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `candidates/${params.candidate.id}`);
  }
}

export async function updateCandidateAttachmentsAndFlags(params: {
  ownerId: string;
  candidate: Candidate;
  attachments: CandidateAttachment[];
  cvParsed?: boolean;
  sourceFileName?: string;
  activitySummary?: string;
  experienceCount?: number;
}): Promise<CandidateQualificationType> {
  const cleanAtts = cleanAttachments(params.attachments);
  const nextCandidate: Candidate = {
    ...params.candidate,
    attachments: cleanAtts,
    cv_parsed: params.cvParsed ?? params.candidate.cv_parsed,
    source_file_name: params.sourceFileName ?? params.candidate.source_file_name,
  };
  const evalRes = evaluateCandidateQualification(nextCandidate, params.experienceCount);

  const batch = writeBatch(db);
  batch.update(doc(db, 'candidates', params.candidate.id), {
    attachments: cleanAtts,
    cv_parsed: Boolean(nextCandidate.cv_parsed),
    source_file_name: clamp(nextCandidate.source_file_name, 200),
    candidate_type: evalRes.candidateType,
    qualified: evalRes.allQualified,
    updated_at: serverTimestamp(),
  });
  if (params.activitySummary) {
    batch.set(doc(db, 'activities', generateRecordId('act')), {
      ownerId: params.ownerId,
      entityType: 'Candidate',
      entityId: params.candidate.id,
      entityName: clamp(params.candidate.full_name, 140),
      actionType: 'Document Uploaded',
      summary: clamp(params.activitySummary, 500),
      createdAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
    return evalRes.candidateType;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `candidates/${params.candidate.id}`);
  }
}

export async function deleteCandidateRecord(ownerId: string, candidateId: string): Promise<void> {
  try {
    const [expSnap, eduSnap, appSnap, noteSnap] = await Promise.all([
      getDocs(query(collection(db, 'candidate_experience'), where('ownerId', '==', ownerId), where('candidate_id', '==', candidateId))),
      getDocs(query(collection(db, 'candidate_education'), where('ownerId', '==', ownerId), where('candidate_id', '==', candidateId))),
      getDocs(query(collection(db, 'applications'), where('ownerId', '==', ownerId), where('candidate_id', '==', candidateId))),
      getDocs(query(collection(db, 'notes'), where('ownerId', '==', ownerId), where('candidate_id', '==', candidateId))),
    ]);

    const batch = writeBatch(db);
    for (const d of expSnap.docs) batch.delete(d.ref);
    for (const d of eduSnap.docs) batch.delete(d.ref);
    for (const d of appSnap.docs) batch.delete(d.ref);
    for (const d of noteSnap.docs) batch.delete(d.ref);
    batch.delete(doc(db, 'candidates', candidateId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `candidates/${candidateId}`);
  }
}

// ==========================================
// 4. CANDIDATE EXPERIENCE Normalizer, Builder & CRUD
// ==========================================
export type CandidateExperienceInput = Omit<CandidateExperience, 'id' | 'ownerId' | 'created_at' | 'updated_at'>;

export function normalizeCandidateExperienceRecord(
  id: string,
  data: Record<string, unknown>
): CandidateExperience {
  return {
    id,
    ownerId: clamp(data.ownerId, 128),
    candidate_id: clamp(data.candidate_id, 128),
    job_title: clamp(data.job_title, 200),
    company: clamp(data.company, 200),
    start_date: clamp(data.start_date, 60),
    end_date: clamp(data.end_date, 60),
    is_current: Boolean(data.is_current),
    summary: clamp(data.summary, 6000),
    industry: clamp(data.industry, 140),
    anonymized_summary: clamp(data.anonymized_summary, 6000),
    created_at: data.created_at ?? null,
    updated_at: data.updated_at ?? null,
  };
}

export function buildSanitizedCandidateExperiencePayload(
  ownerId: string,
  input: Partial<CandidateExperienceInput>
) {
  return {
    ownerId,
    candidate_id: clamp(input.candidate_id, 128),
    job_title: clamp(input.job_title, 200),
    company: clamp(input.company, 200),
    start_date: clamp(input.start_date, 60),
    end_date: clamp(input.end_date, 60),
    is_current: Boolean(input.is_current),
    summary: clamp(input.summary, 6000),
    industry: clamp(input.industry, 140),
    anonymized_summary: clamp(input.anonymized_summary, 6000),
  };
}

export async function fetchCandidateExperience(
  ownerId: string,
  candidateId: string
): Promise<CandidateExperience[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'candidate_experience'),
        where('ownerId', '==', ownerId),
        where('candidate_id', '==', candidateId),
        limit(100)
      )
    );
    return snap.docs
      .map((d) => normalizeCandidateExperienceRecord(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => Number(b.is_current) - Number(a.is_current) || b.start_date.localeCompare(a.start_date));
  } catch (error) {
    if (isMissingIndexError(error)) {
      const snap = await getDocs(
        query(collection(db, 'candidate_experience'), where('ownerId', '==', ownerId), limit(500))
      );
      return snap.docs
        .map((d) => normalizeCandidateExperienceRecord(d.id, d.data() as Record<string, unknown>))
        .filter((e) => e.candidate_id === candidateId)
        .sort((a, b) => Number(b.is_current) - Number(a.is_current) || b.start_date.localeCompare(a.start_date));
    }
    handleFirestoreError(error, OperationType.LIST, 'candidate_experience');
  }
}

export async function createCandidateExperienceRecord(
  ownerId: string,
  input: CandidateExperienceInput
): Promise<string> {
  const id = generateRecordId('exp');
  const payload = buildSanitizedCandidateExperiencePayload(ownerId, input);
  try {
    await setDoc(doc(db, 'candidate_experience', id), {
      ...payload,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `candidate_experience/${id}`);
  }
}

export async function updateCandidateExperienceRecord(
  ownerId: string,
  expId: string,
  input: CandidateExperienceInput
): Promise<void> {
  const payload = buildSanitizedCandidateExperiencePayload(ownerId, input);
  const { ownerId: _ignore, ...updatable } = payload;
  try {
    await updateDoc(doc(db, 'candidate_experience', expId), {
      ...updatable,
      updated_at: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `candidate_experience/${expId}`);
  }
}

export async function deleteCandidateExperienceRecord(expId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'candidate_experience', expId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `candidate_experience/${expId}`);
  }
}

// ==========================================
// 5. CANDIDATE EDUCATION Normalizer, Builder & CRUD
// ==========================================
export type CandidateEducationInput = Omit<CandidateEducation, 'id' | 'ownerId' | 'created_at' | 'updated_at'>;

export function normalizeCandidateEducationRecord(
  id: string,
  data: Record<string, unknown>
): CandidateEducation {
  return {
    id,
    ownerId: clamp(data.ownerId, 128),
    candidate_id: clamp(data.candidate_id, 128),
    degree: clamp(data.degree, 200),
    major: clamp(data.major, 200),
    start_date: clamp(data.start_date, 60),
    end_date: clamp(data.end_date, 60),
    institution: clamp(data.institution, 240),
    currently_pursuing: Boolean(data.currently_pursuing),
    created_at: data.created_at ?? null,
    updated_at: data.updated_at ?? null,
  };
}

export function buildSanitizedCandidateEducationPayload(
  ownerId: string,
  input: Partial<CandidateEducationInput>
) {
  return {
    ownerId,
    candidate_id: clamp(input.candidate_id, 128),
    degree: clamp(input.degree, 200),
    major: clamp(input.major, 200),
    start_date: clamp(input.start_date, 60),
    end_date: clamp(input.end_date, 60),
    institution: clamp(input.institution, 240),
    currently_pursuing: Boolean(input.currently_pursuing),
  };
}

export async function fetchCandidateEducation(
  ownerId: string,
  candidateId: string
): Promise<CandidateEducation[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'candidate_education'),
        where('ownerId', '==', ownerId),
        where('candidate_id', '==', candidateId),
        limit(100)
      )
    );
    return snap.docs
      .map((d) => normalizeCandidateEducationRecord(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => Number(b.currently_pursuing) - Number(a.currently_pursuing) || b.end_date.localeCompare(a.end_date));
  } catch (error) {
    if (isMissingIndexError(error)) {
      const snap = await getDocs(
        query(collection(db, 'candidate_education'), where('ownerId', '==', ownerId), limit(500))
      );
      return snap.docs
        .map((d) => normalizeCandidateEducationRecord(d.id, d.data() as Record<string, unknown>))
        .filter((e) => e.candidate_id === candidateId)
        .sort((a, b) => Number(b.currently_pursuing) - Number(a.currently_pursuing) || b.end_date.localeCompare(a.end_date));
    }
    handleFirestoreError(error, OperationType.LIST, 'candidate_education');
  }
}

export async function createCandidateEducationRecord(
  ownerId: string,
  input: CandidateEducationInput
): Promise<string> {
  const id = generateRecordId('edu');
  const payload = buildSanitizedCandidateEducationPayload(ownerId, input);
  try {
    await setDoc(doc(db, 'candidate_education', id), {
      ...payload,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `candidate_education/${id}`);
  }
}

export async function updateCandidateEducationRecord(
  ownerId: string,
  eduId: string,
  input: CandidateEducationInput
): Promise<void> {
  const payload = buildSanitizedCandidateEducationPayload(ownerId, input);
  const { ownerId: _ignore, ...updatable } = payload;
  try {
    await updateDoc(doc(db, 'candidate_education', eduId), {
      ...updatable,
      updated_at: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `candidate_education/${eduId}`);
  }
}

export async function deleteCandidateEducationRecord(eduId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'candidate_education', eduId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `candidate_education/${eduId}`);
  }
}

// ==========================================
// 6. JOBS Normalizer, Builder & CRUD
// ==========================================
export type JobInput = Omit<Job, 'id' | 'ownerId' | 'created_at' | 'updated_at'>;

export function normalizeJobRecord(id: string, data: Record<string, unknown>): Job {
  const jobType: JobType = data.job_type === 'Lead' || data.jobType === 'Lead' ? 'Lead' : 'Live Job';
  const priorityRaw = String(data.priority || 'Normal');
  const priority: 'Normal' | 'High' | 'Urgent' =
    priorityRaw === 'Urgent' || priorityRaw === 'High' ? priorityRaw : 'Normal';

  return {
    id,
    ownerId: clamp(data.ownerId, 128),
    client_id: clamp(data.client_id ?? data.clientId, 128),
    hiring_manager_id: clampNullableId(data.hiring_manager_id),
    title: clamp(data.title, 160) || 'Untitled Role',
    employment_type: clamp(data.employment_type ?? data.employmentType, 80) || 'Full-Time',
    location: clamp(data.location, 140),
    rate_or_salary_range: clamp(data.rate_or_salary_range ?? data.compensationRange, 120),
    status: normalizeJobStatus(data.status),
    description: clamp(data.description, 6000),
    job_type: jobType,
    department: clamp(data.department, 100),
    fee_percentage: safeNumber(data.fee_percentage ?? data.feePercentage, 100),
    priority,
    required_skills: cleanStringArray(data.required_skills ?? data.requiredSkills, 30, 120),
    created_at: data.created_at ?? data.createdAt ?? null,
    updated_at: data.updated_at ?? data.updatedAt ?? null,
  };
}

export function buildSanitizedJobPayload(ownerId: string, input: Partial<JobInput>) {
  const priority: 'Normal' | 'High' | 'Urgent' =
    input.priority === 'Urgent' || input.priority === 'High' ? input.priority : 'Normal';
  const job_type: JobType = input.job_type === 'Lead' ? 'Lead' : 'Live Job';

  return {
    ownerId,
    client_id: clamp(input.client_id, 128),
    hiring_manager_id: clampNullableId(input.hiring_manager_id),
    title: clamp(input.title, 160) || 'Untitled Role',
    employment_type: clamp(input.employment_type, 80) || 'Full-Time',
    location: clamp(input.location, 140),
    rate_or_salary_range: clamp(input.rate_or_salary_range, 120),
    status: normalizeJobStatus(input.status),
    description: clamp(input.description, 6000),
    job_type,
    department: clamp(input.department, 100),
    fee_percentage: safeNumber(input.fee_percentage, 100),
    priority,
    required_skills: cleanStringArray(input.required_skills, 30, 120),
  };
}

export async function createJobRecord(ownerId: string, input: JobInput): Promise<string> {
  const jobId = generateRecordId('job');
  const payload = buildSanitizedJobPayload(ownerId, input);
  const batch = writeBatch(db);
  batch.set(doc(db, 'jobs', jobId), {
    ...payload,
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  });
  batch.set(doc(db, 'activities', generateRecordId('act')), {
    ownerId,
    entityType: 'Job',
    entityId: jobId,
    entityName: clamp(payload.title, 140),
    actionType: 'Job Created',
    summary: clamp(`Opened ${payload.job_type}: ${payload.title}`, 500),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
    return jobId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `jobs/${jobId}`);
  }
}

export async function updateJobRecord(
  ownerId: string,
  jobId: string,
  input: JobInput
): Promise<void> {
  const payload = buildSanitizedJobPayload(ownerId, input);
  const { ownerId: _ignore, ...updatable } = payload;
  try {
    await updateDoc(doc(db, 'jobs', jobId), {
      ...updatable,
      updated_at: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `jobs/${jobId}`);
  }
}

export async function updateJobStatus(jobId: string, status: JobStatus): Promise<void> {
  try {
    await updateDoc(doc(db, 'jobs', jobId), {
      status,
      updated_at: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `jobs/${jobId}`);
  }
}

export async function deleteJobRecord(ownerId: string, jobId: string): Promise<void> {
  try {
    const [appSnap, noteSnap] = await Promise.all([
      getDocs(query(collection(db, 'applications'), where('ownerId', '==', ownerId), where('job_id', '==', jobId))),
      getDocs(query(collection(db, 'notes'), where('ownerId', '==', ownerId), where('job_id', '==', jobId))),
    ]);
    const batch = writeBatch(db);
    for (const d of appSnap.docs) batch.delete(d.ref);
    for (const d of noteSnap.docs) batch.delete(d.ref);
    batch.delete(doc(db, 'jobs', jobId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `jobs/${jobId}`);
  }
}

// ==========================================
// 7. APPLICATIONS Normalizer, Builder & CRUD
// ==========================================
export type ApplicationInput = Omit<Application, 'id' | 'ownerId' | 'applied_at' | 'updated_at'>;

export function normalizeApplicationRecord(id: string, data: Record<string, unknown>): Application {
  const rawDocType = String(data.attached_doc_type ?? data.attachedDocType ?? '');
  const attached_doc_type: CandidateDocumentSlot | undefined =
    rawDocType === 'formatted_resume' || rawDocType === 'candidate_summary' ? rawDocType : undefined;

  return {
    id,
    ownerId: clamp(data.ownerId, 128),
    job_id: clamp(data.job_id ?? data.jobId, 128),
    candidate_id: clamp(data.candidate_id ?? data.candidateId, 128),
    stage: normalizeApplicationStage(data.stage ?? data.status),
    status: clamp(data.status, 80) || 'Active',
    notes: clamp(data.notes, 4000),
    client_id: clampNullableId(data.client_id ?? data.clientId),
    recipient_email: clamp(data.recipient_email ?? data.recipientEmail, 180),
    email_template_id: clamp(data.email_template_id ?? data.emailTemplateId, 128),
    email_subject: clamp(data.email_subject ?? data.emailSubject, 240),
    email_body: clamp(data.email_body ?? data.emailBody, 6000),
    attached_doc_type,
    attached_doc_name: clamp(data.attached_doc_name ?? data.attachedDocName, 200),
    attached_doc_url: clamp(data.attached_doc_url ?? data.attachedDocUrl, 400),
    applied_at: data.applied_at ?? data.submittedAt ?? null,
    updated_at: data.updated_at ?? data.updatedAt ?? null,
  };
}

export function buildSanitizedApplicationPayload(
  ownerId: string,
  input: Partial<ApplicationInput>
) {
  const docType =
    input.attached_doc_type === 'formatted_resume' || input.attached_doc_type === 'candidate_summary'
      ? input.attached_doc_type
      : '';
  return {
    ownerId,
    job_id: clamp(input.job_id, 128),
    candidate_id: clamp(input.candidate_id, 128),
    stage: normalizeApplicationStage(input.stage),
    status: clamp(input.status, 80) || 'Active',
    notes: clamp(input.notes, 4000),
    client_id: clampNullableId(input.client_id),
    recipient_email: clamp(input.recipient_email, 180),
    email_template_id: clamp(input.email_template_id, 128),
    email_subject: clamp(input.email_subject, 240),
    email_body: clamp(input.email_body, 6000),
    attached_doc_type: docType,
    attached_doc_name: clamp(input.attached_doc_name, 200),
    attached_doc_url: clamp(input.attached_doc_url, 400),
  };
}

export async function createApplicationRecord(
  ownerId: string,
  input: ApplicationInput
): Promise<string> {
  const appId = generateRecordId('app');
  const payload = buildSanitizedApplicationPayload(ownerId, input);
  try {
    await setDoc(doc(db, 'applications', appId), {
      ...payload,
      applied_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });
    return appId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `applications/${appId}`);
  }
}

export async function updateApplicationStage(
  applicationId: string,
  stage: ApplicationStage,
  status?: string
): Promise<void> {
  const patch: Record<string, unknown> = {
    stage,
    updated_at: serverTimestamp(),
  };
  if (typeof status === 'string') {
    patch.status = clamp(status, 80) || 'Active';
  }
  try {
    await updateDoc(doc(db, 'applications', applicationId), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `applications/${applicationId}`);
  }
}

export async function deleteApplicationRecord(ownerId: string, applicationId: string): Promise<void> {
  try {
    const intSnap = await getDocs(
      query(collection(db, 'interviews'), where('ownerId', '==', ownerId), where('application_id', '==', applicationId))
    );
    const batch = writeBatch(db);
    for (const d of intSnap.docs) batch.delete(d.ref);
    batch.delete(doc(db, 'applications', applicationId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `applications/${applicationId}`);
  }
}

export interface CandidateSubmissionItem {
  candidate: Candidate;
  attachedDocType: CandidateDocumentSlot;
  attachedDocName: string;
  attachedDocUrl: string;
  emailSubject: string;
  emailBody: string;
}

export async function submitCandidatesToJob(params: {
  ownerId: string;
  job: Job;
  clientName: string;
  recipientEmail: string;
  emailTemplateId: string;
  items: CandidateSubmissionItem[];
  experienceCountByCandidateId?: Record<string, number>;
}): Promise<string[]> {
  for (const item of params.items) {
    const expCount = params.experienceCountByCandidateId?.[item.candidate.id];
    const evalResult = evaluateCandidateQualification(item.candidate, expCount);
    if (item.candidate.candidate_type !== 'Qualified' && !evalResult.allQualified) {
      throw new Error(
        `Submission locked for ${item.candidate.full_name}: ${SUBMISSION_LOCK_TOOLTIP}`
      );
    }
  }

  const applicationIds: string[] = [];
  const SUB_CHUNK_SIZE = 150;

  for (let i = 0; i < params.items.length; i += SUB_CHUNK_SIZE) {
    const chunk = params.items.slice(i, i + SUB_CHUNK_SIZE);
    const batch = writeBatch(db);

    for (const item of chunk) {
      const appId = generateRecordId('app');
      applicationIds.push(appId);

      batch.set(doc(db, 'applications', appId), {
        ownerId: params.ownerId,
        job_id: params.job.id,
        candidate_id: item.candidate.id,
        stage: 'Submitted',
        status: 'Submitted to Client',
        notes: clamp(`Submitted ${item.attachedDocName} to ${params.clientName}`, 4000),
        client_id: params.job.client_id || null,
        recipient_email: clamp(params.recipientEmail, 180),
        email_template_id: clamp(params.emailTemplateId, 128),
        email_subject: clamp(item.emailSubject, 240) || `Candidate Submission — ${params.job.title}`,
        email_body: clamp(item.emailBody, 6000) || 'Please find candidate submission attached.',
        attached_doc_type: item.attachedDocType,
        attached_doc_name: clamp(item.attachedDocName, 200),
        attached_doc_url: clamp(item.attachedDocUrl, 400),
        applied_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });

      batch.update(doc(db, 'candidates', item.candidate.id), {
        candidate_stage: 'Submitted',
        updated_at: serverTimestamp(),
      });

      const docLabel =
        item.attachedDocType === 'candidate_summary' ? 'Candidate Summary' : 'Formatted Resume';
      batch.set(doc(db, 'activities', generateRecordId('act')), {
        ownerId: params.ownerId,
        entityType: 'Application',
        entityId: appId,
        entityName: clamp(`${item.candidate.full_name} → ${params.job.title}`, 140),
        actionType: 'Candidate Submitted',
        summary: clamp(
          `Submitted ${item.candidate.legacy_code} to ${params.clientName} (${params.job.job_type}) with ${docLabel}`,
          500
        ),
        createdAt: serverTimestamp(),
      });
    }

    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'applications-batch');
    }
  }

  return applicationIds;
}

// ==========================================
// 8. INTERVIEWS Normalizer, Builder & CRUD
// ==========================================
export type InterviewInput = Omit<Interview, 'id' | 'ownerId' | 'created_at' | 'updated_at'>;

export function normalizeInterviewRecord(id: string, data: Record<string, unknown>): Interview {
  const formatRaw = String(data.format || 'Video');
  const format: InterviewFormat = (INTERVIEW_FORMATS as string[]).includes(formatRaw)
    ? (formatRaw as InterviewFormat)
    : 'Video';

  return {
    id,
    ownerId: clamp(data.ownerId, 128),
    application_id: clamp(data.application_id, 128),
    scheduled_at: clamp(data.scheduled_at, 80),
    format,
    interviewer_names: clamp(data.interviewer_names, 300),
    feedback: clamp(data.feedback, 4000),
    outcome: clamp(data.outcome, 120) || 'Scheduled',
    created_at: data.created_at ?? null,
    updated_at: data.updated_at ?? null,
  };
}

export function buildSanitizedInterviewPayload(
  ownerId: string,
  input: Partial<InterviewInput>
) {
  const format: InterviewFormat =
    input.format && (INTERVIEW_FORMATS as string[]).includes(input.format) ? input.format : 'Video';
  return {
    ownerId,
    application_id: clamp(input.application_id, 128),
    scheduled_at: clamp(input.scheduled_at, 80) || new Date().toISOString().slice(0, 16),
    format,
    interviewer_names: clamp(input.interviewer_names, 300),
    feedback: clamp(input.feedback, 4000),
    outcome: clamp(input.outcome, 120) || 'Scheduled',
  };
}

export async function fetchInterviewsByApplication(
  ownerId: string,
  applicationId: string
): Promise<Interview[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'interviews'),
        where('ownerId', '==', ownerId),
        where('application_id', '==', applicationId),
        limit(100)
      )
    );
    return snap.docs
      .map((d) => normalizeInterviewRecord(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => b.scheduled_at.localeCompare(a.scheduled_at));
  } catch (error) {
    if (isMissingIndexError(error)) {
      const snap = await getDocs(
        query(collection(db, 'interviews'), where('ownerId', '==', ownerId), limit(500))
      );
      return snap.docs
        .map((d) => normalizeInterviewRecord(d.id, d.data() as Record<string, unknown>))
        .filter((i) => i.application_id === applicationId)
        .sort((a, b) => b.scheduled_at.localeCompare(a.scheduled_at));
    }
    handleFirestoreError(error, OperationType.LIST, 'interviews');
  }
}

export async function createInterviewRecord(
  ownerId: string,
  input: InterviewInput
): Promise<string> {
  const intId = generateRecordId('int');
  const payload = buildSanitizedInterviewPayload(ownerId, input);
  const batch = writeBatch(db);
  batch.set(doc(db, 'interviews', intId), {
    ...payload,
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  });
  batch.set(doc(db, 'activities', generateRecordId('act')), {
    ownerId,
    entityType: 'Interview',
    entityId: intId,
    entityName: `${payload.format} Interview`,
    actionType: 'Note Logged',
    summary: clamp(`Scheduled ${payload.format} interview for ${payload.scheduled_at}`, 500),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
    return intId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `interviews/${intId}`);
  }
}

export async function updateInterviewRecord(
  ownerId: string,
  interviewId: string,
  input: InterviewInput
): Promise<void> {
  const payload = buildSanitizedInterviewPayload(ownerId, input);
  const { ownerId: _ignore, ...updatable } = payload;
  try {
    await updateDoc(doc(db, 'interviews', interviewId), {
      ...updatable,
      updated_at: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `interviews/${interviewId}`);
  }
}

export async function deleteInterviewRecord(ownerId: string, interviewId: string): Promise<void> {
  try {
    const notesSnap = await getDocs(
      query(collection(db, 'notes'), where('ownerId', '==', ownerId), where('interview_id', '==', interviewId))
    );
    const batch = writeBatch(db);
    for (const d of notesSnap.docs) batch.delete(d.ref);
    batch.delete(doc(db, 'interviews', interviewId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `interviews/${interviewId}`);
  }
}

// ==========================================
// 9. NOTES Normalizer, Builder & CRUD
// ==========================================
export type NoteInput = Omit<Note, 'id' | 'ownerId' | 'created_at' | 'updated_at'>;

export function normalizeNoteRecord(id: string, data: Record<string, unknown>): Note {
  return {
    id,
    ownerId: clamp(data.ownerId, 128),
    owner_name: clamp(data.owner_name, 140),
    note_type: clamp(data.note_type, 120) || 'General',
    content: clamp(data.content, 8000),
    module: clamp(data.module, 120),
    parent_id: clamp(data.parent_id, 128),
    candidate_id: clampNullableId(data.candidate_id),
    client_id: clampNullableId(data.client_id),
    contact_id: clampNullableId(data.contact_id),
    job_id: clampNullableId(data.job_id),
    interview_id: clampNullableId(data.interview_id),
    created_by: clamp(data.created_by, 140),
    created_at: data.created_at ?? null,
    updated_at: data.updated_at ?? null,
  };
}

export function buildSanitizedNotePayload(ownerId: string, input: Partial<NoteInput>) {
  return {
    ownerId,
    owner_name: clamp(input.owner_name, 140),
    note_type: clamp(input.note_type, 120) || 'General',
    content: clamp(input.content, 8000),
    module: clamp(input.module, 120),
    parent_id: clamp(input.parent_id, 128),
    candidate_id: clampNullableId(input.candidate_id),
    client_id: clampNullableId(input.client_id),
    contact_id: clampNullableId(input.contact_id),
    job_id: clampNullableId(input.job_id),
    interview_id: clampNullableId(input.interview_id),
    created_by: clamp(input.created_by, 140),
  };
}

export async function fetchNotesByEntity(
  ownerId: string,
  fkField: 'candidate_id' | 'client_id' | 'contact_id' | 'job_id' | 'interview_id',
  entityId: string
): Promise<Note[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'notes'),
        where('ownerId', '==', ownerId),
        where(fkField, '==', entityId),
        limit(150)
      )
    );
    return snap.docs
      .map((d) => normalizeNoteRecord(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => timestampToMillis(b.created_at) - timestampToMillis(a.created_at));
  } catch (error) {
    if (isMissingIndexError(error)) {
      const snap = await getDocs(
        query(collection(db, 'notes'), where('ownerId', '==', ownerId), limit(500))
      );
      return snap.docs
        .map((d) => normalizeNoteRecord(d.id, d.data() as Record<string, unknown>))
        .filter((n) => n[fkField] === entityId)
        .sort((a, b) => timestampToMillis(b.created_at) - timestampToMillis(a.created_at));
    }
    handleFirestoreError(error, OperationType.LIST, 'notes');
  }
}

export async function createNoteRecord(ownerId: string, input: NoteInput): Promise<string> {
  const noteId = generateRecordId('note');
  const payload = buildSanitizedNotePayload(ownerId, input);
  try {
    await setDoc(doc(db, 'notes', noteId), {
      ...payload,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });
    return noteId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `notes/${noteId}`);
  }
}

export async function updateNoteRecord(
  ownerId: string,
  noteId: string,
  input: NoteInput
): Promise<void> {
  const payload = buildSanitizedNotePayload(ownerId, input);
  const { ownerId: _ignore, ...updatable } = payload;
  try {
    await updateDoc(doc(db, 'notes', noteId), {
      ...updatable,
      updated_at: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `notes/${noteId}`);
  }
}

export async function deleteNoteRecord(noteId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'notes', noteId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `notes/${noteId}`);
  }
}

// ==========================================
// Activity, Email & Document Template CRUD
// ==========================================
export async function logActivity(params: {
  ownerId: string;
  entityType: Activity['entityType'];
  entityId: string;
  entityName: string;
  actionType: Activity['actionType'];
  summary: string;
}): Promise<void> {
  const id = generateRecordId('act');
  try {
    await setDoc(doc(db, 'activities', id), {
      ownerId: params.ownerId,
      entityType: params.entityType,
      entityId: params.entityId,
      entityName: clamp(params.entityName, 140) || 'Workspace Event',
      actionType: params.actionType,
      summary: clamp(params.summary, 500) || 'Activity logged',
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `activities/${id}`);
  }
}

export type EmailTemplateInput = Omit<EmailTemplate, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>;

export async function createEmailTemplate(
  ownerId: string,
  input: EmailTemplateInput
): Promise<string> {
  const id = generateRecordId('tpl');
  try {
    await setDoc(doc(db, 'emailTemplates', id), {
      ownerId,
      name: clamp(input.name, 120) || 'Untitled Template',
      targetJobType: input.targetJobType,
      isDefault: Boolean(input.isDefault),
      subject: clamp(input.subject, 240) || 'Candidate Submission',
      body: clamp(input.body, FIELD_LIMITS.emailBodyMax) || 'Please find candidate attached.',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `emailTemplates/${id}`);
  }
}

export async function updateEmailTemplate(
  templateId: string,
  input: EmailTemplateInput
): Promise<void> {
  try {
    await updateDoc(doc(db, 'emailTemplates', templateId), {
      name: clamp(input.name, 120) || 'Untitled Template',
      targetJobType: input.targetJobType,
      isDefault: Boolean(input.isDefault),
      subject: clamp(input.subject, 240) || 'Candidate Submission',
      body: clamp(input.body, FIELD_LIMITS.emailBodyMax) || 'Please find candidate attached.',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `emailTemplates/${templateId}`);
  }
}

export async function deleteEmailTemplate(templateId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'emailTemplates', templateId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `emailTemplates/${templateId}`);
  }
}

export async function ensureDefaultEmailTemplates(ownerId: string): Promise<void> {
  const batch = writeBatch(db);
  for (const tpl of DEFAULT_EMAIL_TEMPLATES) {
    const id = generateRecordId('tpl');
    batch.set(doc(db, 'emailTemplates', id), {
      ownerId,
      name: tpl.name,
      targetJobType: tpl.targetJobType,
      isDefault: tpl.isDefault,
      subject: tpl.subject,
      body: tpl.body,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'emailTemplates');
  }
}

export type DocumentTemplateInput = Omit<
  DocumentTemplate,
  'id' | 'ownerId' | 'createdAt' | 'updatedAt'
>;

export function normalizeDocumentTemplateRecord(
  id: string,
  data: Record<string, unknown>
): DocumentTemplate {
  const fallback =
    data.documentType === 'candidate_summary'
      ? DEFAULT_DOCUMENT_TEMPLATES[1]
      : DEFAULT_DOCUMENT_TEMPLATES[0];

  const rawOrder = Array.isArray(data.sectionOrder) ? (data.sectionOrder as DocumentSectionId[]) : [];
  const validSet = new Set<DocumentSectionId>(DOCUMENT_SECTION_IDS);
  const filteredOrder = rawOrder.filter((s) => validSet.has(s));
  for (const s of DOCUMENT_SECTION_IDS) {
    if (!filteredOrder.includes(s)) filteredOrder.push(s);
  }
  const rawTitles =
    data.sectionTitles && typeof data.sectionTitles === 'object'
      ? (data.sectionTitles as Record<string, unknown>)
      : {};

  return {
    id,
    ownerId: String(data.ownerId || ''),
    name: String(data.name || fallback.name),
    description: String(data.description || ''),
    documentType:
      data.documentType === 'candidate_summary' ? 'candidate_summary' : 'formatted_resume',
    isDefault: Boolean(data.isDefault),
    layoutStyle:
      data.layoutStyle === 'classic' ||
      data.layoutStyle === 'modern_split' ||
      data.layoutStyle === 'compact_brief'
        ? data.layoutStyle
        : 'executive',
    accentColor:
      typeof data.accentColor === 'string' && /^#[0-9A-Fa-f]{6}$/.test(data.accentColor)
        ? data.accentColor
        : fallback.accentColor,
    fontFamily:
      data.fontFamily === 'serif' || data.fontFamily === 'editorial' ? data.fontFamily : 'sans',
    headerAlignment: data.headerAlignment === 'center' ? 'center' : 'left',
    sectionHeadingStyle:
      data.sectionHeadingStyle === 'shaded_bar' || data.sectionHeadingStyle === 'minimal_caps'
        ? data.sectionHeadingStyle
        : 'underline',
    density:
      data.density === 'compact' || data.density === 'spacious' ? data.density : 'standard',
    skillsLayout: data.skillsLayout === 'inline_dots' ? 'inline_dots' : 'columns',
    agencyBrandName: String(data.agencyBrandName ?? fallback.agencyBrandName),
    agencySubtitle: String(data.agencySubtitle ?? fallback.agencySubtitle),
    footerText: String(data.footerText ?? fallback.footerText),
    confidentialityClause: String(data.confidentialityClause ?? fallback.confidentialityClause),
    includeAgencyHeader:
      typeof data.includeAgencyHeader === 'boolean'
        ? data.includeAgencyHeader
        : fallback.includeAgencyHeader,
    includeFooter:
      typeof data.includeFooter === 'boolean' ? data.includeFooter : fallback.includeFooter,
    includeContactDetails:
      typeof data.includeContactDetails === 'boolean'
        ? data.includeContactDetails
        : fallback.includeContactDetails,
    includeLocation:
      typeof data.includeLocation === 'boolean' ? data.includeLocation : fallback.includeLocation,
    includeIdAndCitizenship:
      typeof data.includeIdAndCitizenship === 'boolean'
        ? data.includeIdAndCitizenship
        : fallback.includeIdAndCitizenship,
    includeSalaryAndNotice:
      typeof data.includeSalaryAndNotice === 'boolean'
        ? data.includeSalaryAndNotice
        : fallback.includeSalaryAndNotice,
    useAnonymizedWorkHistory:
      typeof data.useAnonymizedWorkHistory === 'boolean'
        ? data.useAnonymizedWorkHistory
        : fallback.useAnonymizedWorkHistory,
    includeSummarySection:
      typeof data.includeSummarySection === 'boolean' ? data.includeSummarySection : true,
    includeSkillsSection:
      typeof data.includeSkillsSection === 'boolean' ? data.includeSkillsSection : true,
    includeExperienceSection:
      typeof data.includeExperienceSection === 'boolean' ? data.includeExperienceSection : true,
    includeEducation: typeof data.includeEducation === 'boolean' ? data.includeEducation : true,
    includeCertificationsSection:
      typeof data.includeCertificationsSection === 'boolean'
        ? data.includeCertificationsSection
        : true,
    includeRecruiterNotes:
      typeof data.includeRecruiterNotes === 'boolean'
        ? data.includeRecruiterNotes
        : fallback.includeRecruiterNotes,
    sectionOrder: filteredOrder.slice(0, 6),
    sectionTitles: {
      recruiter_notes: String(rawTitles.recruiter_notes || DEFAULT_DOCUMENT_SECTION_TITLES.recruiter_notes),
      summary: String(rawTitles.summary || fallback.sectionTitles.summary),
      skills: String(rawTitles.skills || DEFAULT_DOCUMENT_SECTION_TITLES.skills),
      experience: String(rawTitles.experience || fallback.sectionTitles.experience),
      education: String(rawTitles.education || DEFAULT_DOCUMENT_SECTION_TITLES.education),
      certifications: String(rawTitles.certifications || DEFAULT_DOCUMENT_SECTION_TITLES.certifications),
    },
    createdAt: data.createdAt,
    updatedAt: data.updatedAt,
  };
}

function buildSanitizedDocumentTemplatePayload(ownerId: string, input: DocumentTemplateInput) {
  const validSet = new Set<DocumentSectionId>(DOCUMENT_SECTION_IDS);
  const rawOrder = Array.isArray(input.sectionOrder) ? input.sectionOrder : [];
  const order = rawOrder.filter((s) => validSet.has(s));
  for (const s of DOCUMENT_SECTION_IDS) {
    if (!order.includes(s)) order.push(s);
  }
  const cleanAccent = /^#[0-9A-Fa-f]{6}$/.test((input.accentColor || '').trim())
    ? input.accentColor.trim().toUpperCase()
    : '#1D4ED8';
  const docType: CandidateDocumentSlot =
    input.documentType === 'candidate_summary' ? 'candidate_summary' : 'formatted_resume';

  return {
    ownerId,
    name: clamp(input.name, 120) || 'Custom Document Template',
    description: clamp(input.description, 240),
    documentType: docType,
    isDefault: Boolean(input.isDefault),
    layoutStyle: input.layoutStyle || 'executive',
    accentColor: cleanAccent,
    fontFamily: input.fontFamily || 'sans',
    headerAlignment: input.headerAlignment || 'left',
    sectionHeadingStyle: input.sectionHeadingStyle || 'underline',
    density: input.density || 'standard',
    skillsLayout: input.skillsLayout || 'columns',
    agencyBrandName: clamp(input.agencyBrandName, 120),
    agencySubtitle: clamp(input.agencySubtitle, 160),
    footerText: clamp(input.footerText, 240),
    confidentialityClause: clamp(input.confidentialityClause, 600),
    includeAgencyHeader: Boolean(input.includeAgencyHeader),
    includeFooter: Boolean(input.includeFooter),
    includeContactDetails: docType === 'candidate_summary' ? false : Boolean(input.includeContactDetails),
    includeLocation: Boolean(input.includeLocation),
    includeIdAndCitizenship: Boolean(input.includeIdAndCitizenship),
    includeSalaryAndNotice: Boolean(input.includeSalaryAndNotice),
    useAnonymizedWorkHistory:
      docType === 'candidate_summary' ? true : Boolean(input.useAnonymizedWorkHistory),
    includeSummarySection: Boolean(input.includeSummarySection),
    includeSkillsSection: Boolean(input.includeSkillsSection),
    includeExperienceSection: Boolean(input.includeExperienceSection),
    includeEducation: Boolean(input.includeEducation),
    includeCertificationsSection: Boolean(input.includeCertificationsSection),
    includeRecruiterNotes: Boolean(input.includeRecruiterNotes),
    sectionOrder: order.slice(0, 6),
    sectionTitles: {
      recruiter_notes: clamp(input.sectionTitles?.recruiter_notes, 80) || DEFAULT_DOCUMENT_SECTION_TITLES.recruiter_notes,
      summary: clamp(input.sectionTitles?.summary, 80) || DEFAULT_DOCUMENT_SECTION_TITLES.summary,
      skills: clamp(input.sectionTitles?.skills, 80) || DEFAULT_DOCUMENT_SECTION_TITLES.skills,
      experience: clamp(input.sectionTitles?.experience, 80) || DEFAULT_DOCUMENT_SECTION_TITLES.experience,
      education: clamp(input.sectionTitles?.education, 80) || DEFAULT_DOCUMENT_SECTION_TITLES.education,
      certifications: clamp(input.sectionTitles?.certifications, 80) || DEFAULT_DOCUMENT_SECTION_TITLES.certifications,
    },
  };
}

export async function createDocumentTemplate(
  ownerId: string,
  input: DocumentTemplateInput
): Promise<string> {
  const id = generateRecordId('dtpl');
  const payload = buildSanitizedDocumentTemplatePayload(ownerId, input);
  const batch = writeBatch(db);
  batch.set(doc(db, 'documentTemplates', id), {
    ...payload,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'activities', generateRecordId('act')), {
    ownerId,
    entityType: 'Candidate',
    entityId: id,
    entityName: clamp(payload.name, 140),
    actionType: 'Document Template Saved',
    summary: clamp(`Created document template "${payload.name}"`, 500),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `documentTemplates/${id}`);
  }
}

export async function updateDocumentTemplate(
  ownerId: string,
  templateId: string,
  input: DocumentTemplateInput
): Promise<void> {
  const payload = buildSanitizedDocumentTemplatePayload(ownerId, input);
  const { ownerId: _ignore, ...updatable } = payload;
  try {
    await updateDoc(doc(db, 'documentTemplates', templateId), {
      ...updatable,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `documentTemplates/${templateId}`);
  }
}

export async function deleteDocumentTemplate(templateId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'documentTemplates', templateId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `documentTemplates/${templateId}`);
  }
}

export async function ensureDefaultDocumentTemplates(ownerId: string): Promise<void> {
  const batch = writeBatch(db);
  for (const tpl of DEFAULT_DOCUMENT_TEMPLATES) {
    const id = generateRecordId('dtpl');
    const payload = buildSanitizedDocumentTemplatePayload(ownerId, tpl);
    batch.set(doc(db, 'documentTemplates', id), {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'documentTemplates');
  }
}

// ==========================================
// Workspace Cleanup & Sample Data Seeding
// ==========================================
const ALL_USER_COLLECTIONS = [
  'interviews',
  'applications',
  'notes',
  'candidate_experience',
  'candidate_education',
  'jobs',
  'client_contacts',
  'candidates',
  'clients',
  'emailTemplates',
  'documentTemplates',
  'activities',
  // Legacy collections cleaned if present
  'submissions',
  'contacts',
] as const;

export async function clearAllDatabaseContent(ownerId: string): Promise<number> {
  let deletedCount = 0;

  for (const collName of ALL_USER_COLLECTIONS) {
    try {
      while (true) {
        const snap = await getDocs(
          query(collection(db, collName), where('ownerId', '==', ownerId), limit(450))
        );
        if (snap.empty) break;
        const batch = writeBatch(db);
        for (const d of snap.docs) {
          batch.delete(d.ref);
        }
        await batch.commit();
        deletedCount += snap.size;
        if (snap.size < 450) break;
      }
    } catch {
      // Ignore collections missing rules/docs during cleanup
    }
  }

  try {
    const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
    if (idToken) {
      await fetch('/api/workspace/uploads', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${idToken}` },
      });
    }
  } catch {
    // Non-fatal
  }

  return deletedCount;
}

export async function ensureInitialDatabaseClearOnce(ownerId: string): Promise<boolean> {
  const localKey = `expertism_cleared_20261209_${ownerId}`;
  try {
    if (typeof window !== 'undefined' && window.localStorage.getItem(localKey) === '1') {
      return false;
    }
  } catch {
    // Ignore storage errors
  }

  try {
    const metaRef = doc(db, 'workspaceMeta', ownerId);
    const metaSnap = await getDoc(metaRef);
    if (metaSnap.exists() && metaSnap.data()?.cleared20261209 === true) {
      try {
        window.localStorage.setItem(localKey, '1');
      } catch {
        // Ignore
      }
      return false;
    }

    await clearAllDatabaseContent(ownerId);
    await setDoc(metaRef, {
      ownerId,
      cleared20261209: true,
      updatedAt: serverTimestamp(),
    });
    try {
      window.localStorage.setItem(localKey, '1');
    } catch {
      // Ignore
    }
    return true;
  } catch (err) {
    console.warn('Workspace clear-once check skipped:', err);
    return false;
  }
}

export async function seedSampleAgencyData(ownerId: string): Promise<void> {
  const cli1 = generateRecordId('cli');
  const cli2 = generateRecordId('cli');
  const cnt1 = generateRecordId('cnt');
  const cnt2 = generateRecordId('cnt');
  const job1 = generateRecordId('job');
  const job2 = generateRecordId('job');
  const cand1 = generateRecordId('cand');
  const cand2 = generateRecordId('cand');
  const exp1 = generateRecordId('exp');
  const exp2 = generateRecordId('exp');
  const edu1 = generateRecordId('edu');
  const edu2 = generateRecordId('edu');
  const app1 = generateRecordId('app');
  const int1 = generateRecordId('int');
  const note1 = generateRecordId('note');
  const note2 = generateRecordId('note');

  const batch = writeBatch(db);

  batch.set(doc(db, 'clients', cli1), {
    ...buildSanitizedClientPayload(ownerId, {
      company_name: 'Aegis Payments SA',
      company_type: 'Enterprise FinTech',
      reg_number: '2018/441290/07',
      industry: 'FinTech & Payments',
      about_us: 'Real-time payment settlement infrastructure serving African commercial banks.',
      website: 'https://aegispayments.example.co.za',
      status: 'Active',
      location: 'Sandton, Gauteng',
      estimated_deal_value: 185000,
      fee_terms: '20% Retained',
      next_follow_up: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10),
    }),
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  });

  batch.set(doc(db, 'clients', cli2), {
    ...buildSanitizedClientPayload(ownerId, {
      company_name: 'Kestrel BioCompute',
      company_type: 'Venture Scale-up',
      reg_number: '2021/119044/07',
      industry: 'HealthTech & AI',
      about_us: 'Bioinformatics and GPU compute pipelines for clinical genomics.',
      website: 'https://kestrelbio.example.co.za',
      status: 'Lead',
      location: 'Rosebank, Johannesburg',
      estimated_deal_value: 165000,
      fee_terms: '20% Proposed Retainer',
      next_follow_up: new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10),
    }),
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  });

  batch.set(doc(db, 'client_contacts', cnt1), {
    ...buildSanitizedClientContactPayload(ownerId, {
      client_id: cli1,
      first_name: 'Thabo',
      last_name: 'Mokoena',
      full_name: 'Thabo Mokoena',
      email: 'thabo@aegispayments.example.co.za',
      job_title: 'VP of Engineering',
      department: 'Engineering',
      work_phone: '+27 11 555 0182',
      mobile: '+27 82 555 0182',
      is_primary_contact: true,
      contact_stage: 'Active',
      mailing_city: 'Sandton',
      mailing_country: 'South Africa',
    }),
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  });

  batch.set(doc(db, 'client_contacts', cnt2), {
    ...buildSanitizedClientContactPayload(ownerId, {
      client_id: cli2,
      first_name: 'Priya',
      last_name: 'Nair',
      full_name: 'Dr. Priya Nair',
      email: 'talent@kestrelbio.example.co.za',
      job_title: 'Co-Founder & CTO',
      department: 'Executive',
      work_phone: '+27 10 555 0193',
      is_primary_contact: true,
      contact_stage: 'Lead',
      mailing_city: 'Johannesburg',
      mailing_country: 'South Africa',
    }),
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  });

  batch.set(doc(db, 'jobs', job1), {
    ...buildSanitizedJobPayload(ownerId, {
      client_id: cli1,
      hiring_manager_id: cnt1,
      title: 'Senior Distributed Systems Engineer',
      employment_type: 'Full-Time',
      location: 'Sandton / Hybrid',
      rate_or_salary_range: 'R 95,000 – R 115,000 / month',
      status: 'Open',
      description: 'Build high-throughput real-time payment rails in Go, PostgreSQL, and Kubernetes.',
      job_type: 'Live Job',
      department: 'Core Settlement',
      fee_percentage: 20,
      priority: 'Urgent',
      required_skills: ['Go', 'Distributed Systems', 'PostgreSQL', 'Kubernetes', 'Kafka'],
    }),
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  });

  batch.set(doc(db, 'jobs', job2), {
    ...buildSanitizedJobPayload(ownerId, {
      client_id: cli2,
      hiring_manager_id: cnt2,
      title: 'Principal ML Infrastructure Engineer',
      employment_type: 'Retained Search',
      location: 'Rosebank, Johannesburg',
      rate_or_salary_range: 'R 110,000 – R 135,000 / month',
      status: 'Open',
      description: 'Speculative lead role for GPU orchestration and bioinformatics ML pipelines.',
      job_type: 'Lead',
      department: 'AI Platform',
      fee_percentage: 20,
      priority: 'High',
      required_skills: ['Python', 'PyTorch', 'Kubernetes', 'Terraform', 'AWS'],
    }),
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  });

  batch.set(doc(db, 'candidates', cand1), {
    ...buildSanitizedCandidatePayload(
      ownerId,
      {
        legacy_code: 'EXP-10421',
        first_name: 'Sipho',
        last_name: 'Ndlovu',
        full_name: 'Sipho Ndlovu',
        email: 'sipho.ndlovu@example.co.za',
        mobile: '+27 82 555 0184',
        phone: '+27 11 555 0199',
        id_number: '9004125123084',
        date_of_birth: '1990-04-12',
        citizenship: 'South African',
        street: 'Morningside',
        city: 'Sandton',
        state_province: 'Gauteng',
        country: 'South Africa',
        current_location: 'Morningside, Sandton, Gauteng',
        current_employer: 'Horizon Clearing Bank',
        current_job_title: 'Senior Backend & Systems Engineer',
        experience_years: 8,
        highest_qualification: 'B.Sc. (Hons) Computer Science',
        notice_period: '30 Days',
        skill_set: ['Go', 'Distributed Systems', 'PostgreSQL', 'Kafka', 'Kubernetes', 'Terraform'],
        top_technical_skills: 'Go, Kafka, PostgreSQL, Kubernetes',
        certifications: ['CKA (Certified Kubernetes Administrator)'],
        candidate_summary:
          'Distributed systems architect with 8 years building low-latency financial ledgers, Go microservices, and fault-tolerant Kafka pipelines.',
        speculative_pitch:
          'Seasoned distributed systems engineer with 8+ years architecting high-volume payment processing engines across regulated banks.',
        currency: 'ZAR',
        current_salary: 92000,
        expected_salary: 105000,
        salary_frequency: 'Per Month',
        candidate_stage: 'Interview',
        is_active: true,
        tl_approved: true,
        rl_approved: true,
        ikm_tested: true,
        ikm_1_subject: 'Distributed Systems & Go',
        ikm_1_score: '88',
        ikm_1_percentile: '94',
        cv_parsed: true,
      },
      1
    ),
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  });

  batch.set(doc(db, 'candidates', cand2), {
    ...buildSanitizedCandidatePayload(
      ownerId,
      {
        legacy_code: 'EXP-10422',
        first_name: 'Chloé',
        last_name: 'Vermeulen',
        full_name: 'Chloé Vermeulen',
        email: 'chloe.vermeulen@example.co.za',
        mobile: '+27 83 555 0412',
        citizenship: 'South African',
        street: 'Newlands',
        city: 'Cape Town',
        state_province: 'Western Cape',
        country: 'South Africa',
        current_location: 'Newlands, Cape Town, Western Cape',
        current_employer: 'Helix Analytics Group',
        current_job_title: 'Principal ML Infrastructure Engineer',
        experience_years: 9,
        highest_qualification: 'M.Sc. Computer Science',
        notice_period: '1 Calendar Month',
        skill_set: ['Python', 'PyTorch', 'Kubernetes', 'Terraform', 'AWS'],
        top_technical_skills: 'Python, PyTorch, Kubernetes',
        certifications: ['AWS Solutions Architect Professional'],
        candidate_summary:
          'ML platform architect experienced in multi-node PyTorch training clusters and Kubernetes GPU scheduling.',
        speculative_pitch:
          'Principal machine learning infrastructure lead with 9 years scaling GPU compute clusters and MLOps platforms.',
        currency: 'ZAR',
        current_salary: 108000,
        expected_salary: 125000,
        salary_frequency: 'Per Month',
        candidate_stage: 'Screened',
        is_active: true,
        cv_parsed: true,
      },
      1
    ),
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  });

  batch.set(doc(db, 'candidate_experience', exp1), {
    ...buildSanitizedCandidateExperiencePayload(ownerId, {
      candidate_id: cand1,
      job_title: 'Senior Distributed Systems Engineer',
      company: 'Horizon Clearing Bank',
      start_date: '2022-02',
      end_date: '',
      is_current: true,
      summary: 'Led migration of core settlement pipeline to Go and Kafka, cutting p99 latency from 140ms to 19ms.',
      industry: 'Banking & Payments',
      anonymized_summary: 'Led migration of core financial settlement platform to Go and event streaming architecture.',
    }),
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  });

  batch.set(doc(db, 'candidate_experience', exp2), {
    ...buildSanitizedCandidateExperiencePayload(ownerId, {
      candidate_id: cand2,
      job_title: 'Staff ML Infrastructure Engineer',
      company: 'Helix Analytics Group',
      start_date: '2020-05',
      end_date: '',
      is_current: true,
      summary: 'Reduced cloud GPU cluster idle costs by 34% via Kubernetes gang-scheduling.',
      industry: 'Applied AI',
      anonymized_summary: 'Reduced cloud GPU infrastructure spend by 34% through Kubernetes scheduling optimization.',
    }),
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  });

  batch.set(doc(db, 'candidate_education', edu1), {
    ...buildSanitizedCandidateEducationPayload(ownerId, {
      candidate_id: cand1,
      degree: 'B.Sc. (Hons)',
      major: 'Computer Science',
      start_date: '2014',
      end_date: '2017',
      institution: 'University of the Witwatersrand',
      currently_pursuing: false,
    }),
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  });

  batch.set(doc(db, 'candidate_education', edu2), {
    ...buildSanitizedCandidateEducationPayload(ownerId, {
      candidate_id: cand2,
      degree: 'M.Sc.',
      major: 'Computer Science',
      start_date: '2014',
      end_date: '2016',
      institution: 'University of Cape Town',
      currently_pursuing: false,
    }),
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  });

  batch.set(doc(db, 'applications', app1), {
    ...buildSanitizedApplicationPayload(ownerId, {
      job_id: job1,
      candidate_id: cand1,
      stage: 'Interview',
      status: 'Technical Round Scheduled',
      notes: 'Matched Go + Kafka payment rails expertise.',
      client_id: cli1,
    }),
    applied_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  });

  batch.set(doc(db, 'interviews', int1), {
    ...buildSanitizedInterviewPayload(ownerId, {
      application_id: app1,
      scheduled_at: new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 16),
      format: 'Video',
      interviewer_names: 'Thabo Mokoena, Core Architecture Panel',
      feedback: 'Initial screening cleared with strong systems design marks.',
      outcome: 'Scheduled',
    }),
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  });

  batch.set(doc(db, 'notes', note1), {
    ...buildSanitizedNotePayload(ownerId, {
      owner_name: 'Expertism Recruiter',
      note_type: 'Screening Note',
      content: '30-day notice confirmed. Looking for R105k/mo CTC in Sandton/Hybrid.',
      module: 'Candidates',
      parent_id: cand1,
      candidate_id: cand1,
      client_id: null,
      contact_id: null,
      job_id: null,
      interview_id: null,
      created_by: 'Expertism Recruiter',
    }),
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  });

  batch.set(doc(db, 'notes', note2), {
    ...buildSanitizedNotePayload(ownerId, {
      owner_name: 'Expertism Recruiter',
      note_type: 'Account Brief',
      content: 'Aegis signed 20% retained SLA for 2026 core engineering expansion.',
      module: 'Clients',
      parent_id: cli1,
      candidate_id: null,
      client_id: cli1,
      contact_id: cnt1,
      job_id: job1,
      interview_id: null,
      created_by: 'Expertism Recruiter',
    }),
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  });

  for (const tpl of DEFAULT_EMAIL_TEMPLATES) {
    batch.set(doc(db, 'emailTemplates', generateRecordId('tpl')), {
      ownerId,
      name: tpl.name,
      targetJobType: tpl.targetJobType,
      isDefault: tpl.isDefault,
      subject: tpl.subject,
      body: tpl.body,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  batch.set(doc(db, 'activities', generateRecordId('act')), {
    ownerId,
    entityType: 'Client',
    entityId: cli1,
    entityName: 'Aegis Payments SA',
    actionType: 'Client Call',
    summary: 'Loaded relational Expertism agency dataset across all 9 normalized tables.',
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'batch-seed');
  }
}

// ==========================================
// Paginated Queries, Relation Lookups & Metrics
// ==========================================
export interface PaginatedResult<T> {
  items: T[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

export interface WorkspaceMetrics {
  totalCandidates: number;
  activeCandidates: number;
  stageCounts: Record<CandidateStage, number>;
  totalJobs: number;
  openJobs: number;
  liveJobs: number;
  leadJobs: number;
  totalClients: number;
  activeClientsCount: number;
  leadsCount: number;
  totalBookValue: number;
  leadPipelineValue: number;
  totalContacts: number;
  totalApplications: number;
}

async function withListPath<T>(path: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (isMissingIndexError(error)) throw error;
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchWorkspaceMetrics(ownerId: string): Promise<WorkspaceMetrics> {
  const [
    candTotalSnap,
    jobTotalSnap,
    clientTotalSnap,
    contactsTotalSnap,
    appsTotalSnap,
  ] = await Promise.all([
    withListPath('candidates', () =>
      getCountFromServer(query(collection(db, 'candidates'), where('ownerId', '==', ownerId)))
    ),
    withListPath('jobs', () =>
      getCountFromServer(query(collection(db, 'jobs'), where('ownerId', '==', ownerId)))
    ),
    withListPath('clients', () =>
      getCountFromServer(query(collection(db, 'clients'), where('ownerId', '==', ownerId)))
    ),
    withListPath('client_contacts', () =>
      getCountFromServer(query(collection(db, 'client_contacts'), where('ownerId', '==', ownerId)))
    ),
    withListPath('applications', () =>
      getCountFromServer(query(collection(db, 'applications'), where('ownerId', '==', ownerId)))
    ),
  ]);

  const totalCandidates = candTotalSnap.data().count;
  const totalJobs = jobTotalSnap.data().count;
  const totalClients = clientTotalSnap.data().count;
  const totalContacts = contactsTotalSnap.data().count;
  const totalApplications = appsTotalSnap.data().count;

  try {
    const [
      candDocsSnap,
      jobDocsSnap,
      clientAllAggSnap,
      clientInactiveAggSnap,
      clientLeadAggSnap,
      clientActiveAggSnap,
    ] = await Promise.all([
      withListPath('candidates', () =>
        getDocs(query(collection(db, 'candidates'), where('ownerId', '==', ownerId), limit(500)))
      ),
      withListPath('jobs', () =>
        getDocs(query(collection(db, 'jobs'), where('ownerId', '==', ownerId), limit(500)))
      ),
      withListPath('clients', () =>
        getAggregateFromServer(query(collection(db, 'clients'), where('ownerId', '==', ownerId)), {
          totalValue: sum('estimated_deal_value'),
        })
      ),
      withListPath('clients', () =>
        getAggregateFromServer(
          query(collection(db, 'clients'), where('ownerId', '==', ownerId), where('status', '==', 'Inactive')),
          { inactiveValue: sum('estimated_deal_value') }
        )
      ),
      withListPath('clients', () =>
        getAggregateFromServer(
          query(collection(db, 'clients'), where('ownerId', '==', ownerId), where('status', '==', 'Lead')),
          { leadCount: count(), leadValue: sum('estimated_deal_value') }
        )
      ),
      withListPath('clients', () =>
        getCountFromServer(
          query(collection(db, 'clients'), where('ownerId', '==', ownerId), where('status', '==', 'Active'))
        )
      ),
    ]);

    const stageCounts: Record<CandidateStage, number> = {
      Sourced: 0,
      Screened: 0,
      Submitted: 0,
      Interview: 0,
      Offer: 0,
      Placed: 0,
      Rejected: 0,
      Archived: 0,
    };
    for (const d of candDocsSnap.docs) {
      const st = normalizeCandidateStage(d.data()?.candidate_stage ?? d.data()?.stage);
      stageCounts[st] += 1;
    }

    let liveJobs = 0;
    let leadJobs = 0;
    let openJobs = 0;
    for (const d of jobDocsSnap.docs) {
      const data = d.data();
      if (data?.job_type === 'Lead' || data?.jobType === 'Lead') leadJobs += 1;
      else liveJobs += 1;
      if (normalizeJobStatus(data?.status) === 'Open') openJobs += 1;
    }

    const activeClientsCount = clientActiveAggSnap.data().count;
    const leadsCount = clientLeadAggSnap.data().leadCount;
    const totalBookValue = Math.max(
      0,
      Number(clientAllAggSnap.data().totalValue || 0) -
        Number(clientInactiveAggSnap.data().inactiveValue || 0)
    );

    return {
      totalCandidates,
      activeCandidates: Math.max(0, totalCandidates - stageCounts.Archived),
      stageCounts,
      totalJobs,
      openJobs,
      liveJobs,
      leadJobs,
      totalClients,
      activeClientsCount,
      leadsCount,
      totalBookValue,
      leadPipelineValue: Number(clientLeadAggSnap.data().leadValue || 0),
      totalContacts,
      totalApplications,
    };
  } catch (aggError) {
    if (!isMissingIndexError(aggError)) throw aggError;

    const [candDocsSnap, jobDocsSnap, clientDocsSnap] = await Promise.all([
      withListPath('candidates', () =>
        getDocs(query(collection(db, 'candidates'), where('ownerId', '==', ownerId), limit(500)))
      ),
      withListPath('jobs', () =>
        getDocs(query(collection(db, 'jobs'), where('ownerId', '==', ownerId), limit(500)))
      ),
      withListPath('clients', () =>
        getDocs(query(collection(db, 'clients'), where('ownerId', '==', ownerId), limit(500)))
      ),
    ]);

    const stageCounts: Record<CandidateStage, number> = {
      Sourced: 0,
      Screened: 0,
      Submitted: 0,
      Interview: 0,
      Offer: 0,
      Placed: 0,
      Rejected: 0,
      Archived: 0,
    };
    for (const d of candDocsSnap.docs) {
      const st = normalizeCandidateStage(d.data()?.candidate_stage ?? d.data()?.stage);
      stageCounts[st] += 1;
    }

    let liveJobs = 0;
    let leadJobs = 0;
    let openJobs = 0;
    for (const d of jobDocsSnap.docs) {
      const data = d.data();
      if (data?.job_type === 'Lead' || data?.jobType === 'Lead') leadJobs += 1;
      else liveJobs += 1;
      if (normalizeJobStatus(data?.status) === 'Open') openJobs += 1;
    }

    let activeClientsCount = 0;
    let leadsCount = 0;
    let totalBookValue = 0;
    let leadPipelineValue = 0;
    for (const d of clientDocsSnap.docs) {
      const data = d.data();
      const st = normalizeClientStatus(data?.status ?? data?.relationshipType);
      const val = safeNumber(data?.estimated_deal_value ?? data?.estimatedDealValue);
      if (st === 'Active') activeClientsCount += 1;
      if (st === 'Lead') {
        leadsCount += 1;
        leadPipelineValue += val;
      }
      if (st !== 'Inactive') totalBookValue += val;
    }

    return {
      totalCandidates,
      activeCandidates: Math.max(0, totalCandidates - stageCounts.Archived),
      stageCounts,
      totalJobs,
      openJobs,
      liveJobs,
      leadJobs,
      totalClients,
      activeClientsCount,
      leadsCount,
      totalBookValue,
      leadPipelineValue,
      totalContacts,
      totalApplications,
    };
  }
}

function sliceFallbackPage<T extends { id: string }>(
  sortedItems: T[],
  docsById: Map<string, QueryDocumentSnapshot<DocumentData>>,
  pageSize: number,
  cursor?: QueryDocumentSnapshot<DocumentData> | null
): PaginatedResult<T> {
  const startIndex = cursor
    ? Math.max(0, sortedItems.findIndex((item) => item.id === cursor.id) + 1)
    : 0;
  const sliced = sortedItems.slice(startIndex, startIndex + pageSize);
  const hasMore = startIndex + pageSize < sortedItems.length;
  const lastItem = sliced.length > 0 ? sliced[sliced.length - 1] : null;
  return {
    items: sliced,
    lastDoc: lastItem ? docsById.get(lastItem.id) ?? cursor ?? null : cursor ?? null,
    hasMore,
  };
}

export async function fetchCandidatesPage(
  ownerId: string,
  options?: {
    pageSize?: number;
    cursor?: QueryDocumentSnapshot<DocumentData> | null;
    stageFilter?: CandidateStage | 'All';
  }
): Promise<PaginatedResult<Candidate>> {
  const pageSize = options?.pageSize ?? DEFAULT_PAGE_SIZE;
  const constraints: QueryConstraint[] = [where('ownerId', '==', ownerId)];
  if (options?.stageFilter && options.stageFilter !== 'All') {
    constraints.push(where('candidate_stage', '==', options.stageFilter));
  }
  constraints.push(orderBy('updated_at', 'desc'), orderBy(documentId()));
  if (options?.cursor) constraints.push(startAfter(options.cursor));
  constraints.push(limit(pageSize + 1));

  try {
    const snap = await getDocs(query(collection(db, 'candidates'), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const pageDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    return {
      items: pageDocs.map((d) => normalizeCandidateRecord(d.id, d.data() as Record<string, unknown>)),
      lastDoc: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : options?.cursor ?? null,
      hasMore,
    };
  } catch (error) {
    if (isMissingIndexError(error)) {
      try {
        const snap = await getDocs(
          query(collection(db, 'candidates'), where('ownerId', '==', ownerId), limit(500))
        );
        const docsById = new Map<string, QueryDocumentSnapshot<DocumentData>>();
        const items = snap.docs
          .map((d) => {
            docsById.set(d.id, d);
            return normalizeCandidateRecord(d.id, d.data() as Record<string, unknown>);
          })
          .filter((c) => !options?.stageFilter || options.stageFilter === 'All' || c.candidate_stage === options.stageFilter)
          .sort((a, b) => timestampToMillis(b.updated_at) - timestampToMillis(a.updated_at) || a.id.localeCompare(b.id));
        return sliceFallbackPage(items, docsById, pageSize, options?.cursor);
      } catch (fallbackErr) {
        handleFirestoreError(fallbackErr, OperationType.LIST, 'candidates');
      }
    }
    handleFirestoreError(error, OperationType.LIST, 'candidates');
  }
}

export async function fetchJobsPage(
  ownerId: string,
  options?: {
    pageSize?: number;
    cursor?: QueryDocumentSnapshot<DocumentData> | null;
    statusFilter?: string;
    jobTypeFilter?: JobType | 'All';
  }
): Promise<PaginatedResult<Job>> {
  const pageSize = options?.pageSize ?? DEFAULT_PAGE_SIZE;
  const constraints: QueryConstraint[] = [where('ownerId', '==', ownerId)];
  if (options?.statusFilter && options.statusFilter !== 'All') {
    constraints.push(where('status', '==', options.statusFilter));
  } else if (options?.jobTypeFilter && options.jobTypeFilter !== 'All') {
    constraints.push(where('job_type', '==', options.jobTypeFilter));
  }
  constraints.push(orderBy('updated_at', 'desc'), orderBy(documentId()));
  if (options?.cursor) constraints.push(startAfter(options.cursor));
  constraints.push(limit(pageSize + 1));

  try {
    const snap = await getDocs(query(collection(db, 'jobs'), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const pageDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    return {
      items: pageDocs.map((d) => normalizeJobRecord(d.id, d.data() as Record<string, unknown>)),
      lastDoc: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : options?.cursor ?? null,
      hasMore,
    };
  } catch (error) {
    if (isMissingIndexError(error)) {
      try {
        const snap = await getDocs(
          query(collection(db, 'jobs'), where('ownerId', '==', ownerId), limit(500))
        );
        const docsById = new Map<string, QueryDocumentSnapshot<DocumentData>>();
        const items = snap.docs
          .map((d) => {
            docsById.set(d.id, d);
            return normalizeJobRecord(d.id, d.data() as Record<string, unknown>);
          })
          .filter((j) => {
            if (options?.statusFilter && options.statusFilter !== 'All' && j.status !== options.statusFilter) return false;
            if (options?.jobTypeFilter && options.jobTypeFilter !== 'All' && j.job_type !== options.jobTypeFilter) return false;
            return true;
          })
          .sort((a, b) => timestampToMillis(b.updated_at) - timestampToMillis(a.updated_at) || a.id.localeCompare(b.id));
        return sliceFallbackPage(items, docsById, pageSize, options?.cursor);
      } catch (fallbackErr) {
        handleFirestoreError(fallbackErr, OperationType.LIST, 'jobs');
      }
    }
    handleFirestoreError(error, OperationType.LIST, 'jobs');
  }
}

export async function fetchClientsPage(
  ownerId: string,
  options?: {
    pageSize?: number;
    cursor?: QueryDocumentSnapshot<DocumentData> | null;
    statusFilter?: ClientStatus | 'All';
  }
): Promise<PaginatedResult<Client>> {
  const pageSize = options?.pageSize ?? DEFAULT_PAGE_SIZE;
  const constraints: QueryConstraint[] = [where('ownerId', '==', ownerId)];
  if (options?.statusFilter && options.statusFilter !== 'All') {
    constraints.push(where('status', '==', options.statusFilter));
  }
  constraints.push(orderBy('updated_at', 'desc'), orderBy(documentId()));
  if (options?.cursor) constraints.push(startAfter(options.cursor));
  constraints.push(limit(pageSize + 1));

  try {
    const snap = await getDocs(query(collection(db, 'clients'), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const pageDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    return {
      items: pageDocs.map((d) => normalizeClientRecord(d.id, d.data() as Record<string, unknown>)),
      lastDoc: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : options?.cursor ?? null,
      hasMore,
    };
  } catch (error) {
    if (isMissingIndexError(error)) {
      try {
        const snap = await getDocs(
          query(collection(db, 'clients'), where('ownerId', '==', ownerId), limit(500))
        );
        const docsById = new Map<string, QueryDocumentSnapshot<DocumentData>>();
        const items = snap.docs
          .map((d) => {
            docsById.set(d.id, d);
            return normalizeClientRecord(d.id, d.data() as Record<string, unknown>);
          })
          .filter((c) => !options?.statusFilter || options.statusFilter === 'All' || c.status === options.statusFilter)
          .sort((a, b) => timestampToMillis(b.updated_at) - timestampToMillis(a.updated_at) || a.id.localeCompare(b.id));
        return sliceFallbackPage(items, docsById, pageSize, options?.cursor);
      } catch (fallbackErr) {
        handleFirestoreError(fallbackErr, OperationType.LIST, 'clients');
      }
    }
    handleFirestoreError(error, OperationType.LIST, 'clients');
  }
}

export async function fetchClientContactsPage(
  ownerId: string,
  options?: {
    pageSize?: number;
    cursor?: QueryDocumentSnapshot<DocumentData> | null;
    clientIdFilter?: string;
  }
): Promise<PaginatedResult<ClientContact>> {
  const pageSize = options?.pageSize ?? DEFAULT_PAGE_SIZE;
  const constraints: QueryConstraint[] = [where('ownerId', '==', ownerId)];
  if (options?.clientIdFilter && options.clientIdFilter !== 'All') {
    constraints.push(
      where('client_id', '==', options.clientIdFilter === '__unassigned__' ? null : options.clientIdFilter)
    );
  }
  constraints.push(orderBy('full_name', 'asc'), orderBy(documentId()));
  if (options?.cursor) constraints.push(startAfter(options.cursor));
  constraints.push(limit(pageSize + 1));

  try {
    const snap = await getDocs(query(collection(db, 'client_contacts'), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const pageDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    return {
      items: pageDocs.map((d) => normalizeClientContactRecord(d.id, d.data() as Record<string, unknown>)),
      lastDoc: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : options?.cursor ?? null,
      hasMore,
    };
  } catch (error) {
    if (isMissingIndexError(error)) {
      try {
        const snap = await getDocs(
          query(collection(db, 'client_contacts'), where('ownerId', '==', ownerId), limit(500))
        );
        const docsById = new Map<string, QueryDocumentSnapshot<DocumentData>>();
        const items = snap.docs
          .map((d) => {
            docsById.set(d.id, d);
            return normalizeClientContactRecord(d.id, d.data() as Record<string, unknown>);
          })
          .filter((cnt) => {
            if (!options?.clientIdFilter || options.clientIdFilter === 'All') return true;
            if (options.clientIdFilter === '__unassigned__') return cnt.client_id === null;
            return cnt.client_id === options.clientIdFilter;
          })
          .sort((a, b) => a.full_name.localeCompare(b.full_name) || a.id.localeCompare(b.id));
        return sliceFallbackPage(items, docsById, pageSize, options?.cursor);
      } catch (fallbackErr) {
        handleFirestoreError(fallbackErr, OperationType.LIST, 'client_contacts');
      }
    }
    handleFirestoreError(error, OperationType.LIST, 'client_contacts');
  }
}

export async function fetchClientContactsByClient(
  ownerId: string,
  clientId: string
): Promise<ClientContact[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'client_contacts'),
        where('ownerId', '==', ownerId),
        where('client_id', '==', clientId),
        limit(150)
      )
    );
    return snap.docs
      .map((d) => normalizeClientContactRecord(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => Number(b.is_primary_contact) - Number(a.is_primary_contact) || a.full_name.localeCompare(b.full_name));
  } catch (error) {
    if (isMissingIndexError(error)) {
      const snap = await getDocs(
        query(collection(db, 'client_contacts'), where('ownerId', '==', ownerId), limit(500))
      );
      return snap.docs
        .map((d) => normalizeClientContactRecord(d.id, d.data() as Record<string, unknown>))
        .filter((c) => c.client_id === clientId)
        .sort((a, b) => Number(b.is_primary_contact) - Number(a.is_primary_contact) || a.full_name.localeCompare(b.full_name));
    }
    handleFirestoreError(error, OperationType.LIST, 'client_contacts');
  }
}

export async function fetchJobsByClient(ownerId: string, clientId: string): Promise<Job[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'jobs'),
        where('ownerId', '==', ownerId),
        where('client_id', '==', clientId),
        limit(150)
      )
    );
    return snap.docs
      .map((d) => normalizeJobRecord(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => timestampToMillis(b.updated_at) - timestampToMillis(a.updated_at));
  } catch (error) {
    if (isMissingIndexError(error)) {
      const snap = await getDocs(
        query(collection(db, 'jobs'), where('ownerId', '==', ownerId), limit(500))
      );
      return snap.docs
        .map((d) => normalizeJobRecord(d.id, d.data() as Record<string, unknown>))
        .filter((j) => j.client_id === clientId)
        .sort((a, b) => timestampToMillis(b.updated_at) - timestampToMillis(a.updated_at));
    }
    handleFirestoreError(error, OperationType.LIST, 'jobs');
  }
}

export async function fetchApplicationsPage(
  ownerId: string,
  options?: {
    pageSize?: number;
    cursor?: QueryDocumentSnapshot<DocumentData> | null;
  }
): Promise<PaginatedResult<Application>> {
  const pageSize = options?.pageSize ?? DEFAULT_PAGE_SIZE;
  const constraints: QueryConstraint[] = [
    where('ownerId', '==', ownerId),
    orderBy('applied_at', 'desc'),
    orderBy(documentId()),
  ];
  if (options?.cursor) constraints.push(startAfter(options.cursor));
  constraints.push(limit(pageSize + 1));

  try {
    const snap = await getDocs(query(collection(db, 'applications'), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const pageDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    return {
      items: pageDocs.map((d) => normalizeApplicationRecord(d.id, d.data() as Record<string, unknown>)),
      lastDoc: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : options?.cursor ?? null,
      hasMore,
    };
  } catch (error) {
    if (isMissingIndexError(error)) {
      try {
        const snap = await getDocs(
          query(collection(db, 'applications'), where('ownerId', '==', ownerId), limit(500))
        );
        const docsById = new Map<string, QueryDocumentSnapshot<DocumentData>>();
        const items = snap.docs
          .map((d) => {
            docsById.set(d.id, d);
            return normalizeApplicationRecord(d.id, d.data() as Record<string, unknown>);
          })
          .sort((a, b) => timestampToMillis(b.applied_at) - timestampToMillis(a.applied_at) || a.id.localeCompare(b.id));
        return sliceFallbackPage(items, docsById, pageSize, options?.cursor);
      } catch (fallbackErr) {
        handleFirestoreError(fallbackErr, OperationType.LIST, 'applications');
      }
    }
    handleFirestoreError(error, OperationType.LIST, 'applications');
  }
}

export async function fetchApplicationsByCandidate(
  ownerId: string,
  candidateId: string
): Promise<Application[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'applications'),
        where('ownerId', '==', ownerId),
        where('candidate_id', '==', candidateId),
        limit(150)
      )
    );
    return snap.docs
      .map((d) => normalizeApplicationRecord(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => timestampToMillis(b.applied_at) - timestampToMillis(a.applied_at));
  } catch (error) {
    if (isMissingIndexError(error)) {
      const snap = await getDocs(
        query(collection(db, 'applications'), where('ownerId', '==', ownerId), limit(500))
      );
      return snap.docs
        .map((d) => normalizeApplicationRecord(d.id, d.data() as Record<string, unknown>))
        .filter((a) => a.candidate_id === candidateId)
        .sort((a, b) => timestampToMillis(b.applied_at) - timestampToMillis(a.applied_at));
    }
    handleFirestoreError(error, OperationType.LIST, 'applications');
  }
}

export async function fetchUpcomingFollowUps(ownerId: string, maxItems = 5): Promise<Client[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'clients'),
        where('ownerId', '==', ownerId),
        where('next_follow_up', '>', ''),
        orderBy('next_follow_up', 'asc'),
        orderBy(documentId()),
        limit(12)
      )
    );
    return snap.docs
      .map((d) => normalizeClientRecord(d.id, d.data() as Record<string, unknown>))
      .filter((c) => c.status !== 'Inactive')
      .slice(0, maxItems);
  } catch (error) {
    if (isMissingIndexError(error)) {
      try {
        const snap = await getDocs(
          query(collection(db, 'clients'), where('ownerId', '==', ownerId), limit(250))
        );
        return snap.docs
          .map((d) => normalizeClientRecord(d.id, d.data() as Record<string, unknown>))
          .filter((c) => Boolean(c.next_follow_up) && c.status !== 'Inactive')
          .sort((a, b) => (a.next_follow_up || '').localeCompare(b.next_follow_up || '') || a.id.localeCompare(b.id))
          .slice(0, maxItems);
      } catch (fallbackErr) {
        handleFirestoreError(fallbackErr, OperationType.LIST, 'clients');
      }
    }
    handleFirestoreError(error, OperationType.LIST, 'clients');
  }
}

export async function fetchEmailTemplatesOnce(ownerId: string): Promise<EmailTemplate[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'emailTemplates'),
        where('ownerId', '==', ownerId),
        orderBy('name', 'asc'),
        orderBy(documentId()),
        limit(50)
      )
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<EmailTemplate, 'id'>) }));
  } catch (error) {
    if (isMissingIndexError(error)) {
      try {
        const snap = await getDocs(
          query(collection(db, 'emailTemplates'), where('ownerId', '==', ownerId), limit(100))
        );
        return snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<EmailTemplate, 'id'>) }))
          .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
          .slice(0, 50);
      } catch (fallbackErr) {
        handleFirestoreError(fallbackErr, OperationType.LIST, 'emailTemplates');
      }
    }
    handleFirestoreError(error, OperationType.LIST, 'emailTemplates');
  }
}

export async function fetchDocumentTemplatesOnce(ownerId: string): Promise<DocumentTemplate[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'documentTemplates'),
        where('ownerId', '==', ownerId),
        orderBy('name', 'asc'),
        orderBy(documentId()),
        limit(50)
      )
    );
    return snap.docs
      .map((d) => normalizeDocumentTemplateRecord(d.id, d.data() as Record<string, unknown>))
      .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name));
  } catch (error) {
    if (isMissingIndexError(error)) {
      try {
        const snap = await getDocs(
          query(collection(db, 'documentTemplates'), where('ownerId', '==', ownerId), limit(100))
        );
        return snap.docs
          .map((d) => normalizeDocumentTemplateRecord(d.id, d.data() as Record<string, unknown>))
          .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name))
          .slice(0, 50);
      } catch (fallbackErr) {
        handleFirestoreError(fallbackErr, OperationType.LIST, 'documentTemplates');
      }
    }
    handleFirestoreError(error, OperationType.LIST, 'documentTemplates');
  }
}
