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
import {
  type Activity,
  type ActivityActionType,
  type ActivityEntityType,
  type Candidate,
  CANDIDATE_ATTACHMENT_LABELS,
  type CandidateAttachment,
  type CandidateAttachmentLabel,
  type CandidateDocRef,
  type CandidateDocumentSlot,
  type CandidateStage,
  type CandidateType,
  type Client,
  type ClientPipelineStage,
  type ClientRelationshipType,
  type Contact,
  DOCUMENT_SECTION_IDS,
  type DocumentDensity,
  type DocumentFontFamily,
  type DocumentHeaderAlignment,
  type DocumentHeadingStyle,
  type DocumentLayoutStyle,
  type DocumentSectionId,
  type DocumentSectionTitles,
  type DocumentSkillsLayout,
  type DocumentTemplate,
  type EmailTemplate,
  EMPTY_DOC_REF,
  FIELD_LIMITS,
  type Job,
  type JobPriority,
  type JobStatus,
  type JobType,
  NOTICE_PERIOD_OPTIONS,
  type NoticePeriodOption,
  type SalaryFrequencyOption,
  type Submission,
  type SubmissionStatus,
} from '../types';
import {
  evaluateCandidateQualification,
  SUBMISSION_LOCK_TOOLTIP,
} from '../utils/candidateQualification';

export function isMissingIndexError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return typeof error === 'string' && /requires an index|failed[-_ ]precondition/i.test(error);
  }
  const code = 'code' in error ? String((error as { code?: unknown }).code || '') : '';
  const message = 'message' in error ? String((error as { message?: unknown }).message || '') : '';
  return (
    code === 'failed-precondition' ||
    /requires an index|failed[-_ ]precondition/i.test(message)
  );
}

function timestampToMillis(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  if (
    typeof ts === 'object' &&
    ts !== null &&
    'toMillis' in ts &&
    typeof (ts as { toMillis: () => number }).toMillis === 'function'
  ) {
    return (ts as { toMillis: () => number }).toMillis();
  }
  if (
    typeof ts === 'object' &&
    ts !== null &&
    'seconds' in ts &&
    typeof (ts as { seconds: number }).seconds === 'number'
  ) {
    return (ts as { seconds: number }).seconds * 1000;
  }
  return 0;
}

function clamp(str: string | undefined, max: number): string {
  return (str ?? '').trim().slice(0, max);
}

function clampList(arr: string[] | undefined, maxItems: number, maxLen = 100): string[] {
  if (!Array.isArray(arr)) return [];
  return arr
    .map((s) => clamp(s, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

export function generateRecordId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`;
}

export function generateCandidateNumber(): string {
  const digits = String(Date.now()).slice(-4);
  const rand = Math.floor(10 + Math.random() * 89);
  return `EXP-${digits}${rand}`;
}

function normalizeDocRef(raw: unknown): CandidateDocRef {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_DOC_REF };
  const obj = raw as Record<string, unknown>;
  return {
    fileName: clamp(typeof obj.fileName === 'string' ? obj.fileName : '', 200),
    url: clamp(typeof obj.url === 'string' ? obj.url : '', 400),
    sizeBytes: Math.max(0, Math.min(25000000, Number(obj.sizeBytes) || 0)),
    uploadedAt: clamp(typeof obj.uploadedAt === 'string' ? obj.uploadedAt : '', 60),
  };
}

export function normalizeAttachments(raw: unknown): CandidateAttachment[] {
  if (!Array.isArray(raw)) return [];
  const validLabels = new Set<string>(CANDIDATE_ATTACHMENT_LABELS);
  const out: CandidateAttachment[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const rawLabel = typeof obj.label === 'string' ? obj.label.trim() : '';
    const fileName = clamp(typeof obj.fileName === 'string' ? obj.fileName : '', 200);
    if (!validLabels.has(rawLabel) || !fileName) continue;
    out.push({
      id: clamp(typeof obj.id === 'string' ? obj.id : '', 80) || generateRecordId('att'),
      label: rawLabel as CandidateAttachmentLabel,
      fileName,
      url: clamp(typeof obj.url === 'string' ? obj.url : '', 400),
      mimeType: clamp(typeof obj.mimeType === 'string' ? obj.mimeType : '', 120) || 'application/octet-stream',
      sizeBytes: Math.max(0, Math.min(25000000, Number(obj.sizeBytes) || 0)),
      uploadedAt: clamp(typeof obj.uploadedAt === 'string' ? obj.uploadedAt : '', 60) || new Date().toISOString(),
    });
    if (out.length >= 20) break;
  }
  return out;
}

export function normalizeCandidateRecord(id: string, raw: Record<string, unknown>): Candidate {
  const rawNotice = typeof raw.noticePeriod === 'string' ? raw.noticePeriod : '';
  const noticePeriod: NoticePeriodOption = (NOTICE_PERIOD_OPTIONS as readonly string[]).includes(rawNotice)
    ? (rawNotice as NoticePeriodOption)
    : '';
  const rawFreq = typeof raw.salaryFrequency === 'string' ? raw.salaryFrequency : '';
  const salaryFrequency: SalaryFrequencyOption =
    rawFreq === 'Per Month' || rawFreq === 'Per Hour' ? rawFreq : '';
  const rawStage = typeof raw.stage === 'string' ? raw.stage : 'Sourced';
  const stage: CandidateStage = rawStage === 'Client Submitted' ? 'Submitted' : (rawStage as CandidateStage);

  const suburb = typeof raw.suburb === 'string' ? raw.suburb : '';
  const city = typeof raw.city === 'string' ? raw.city : '';
  const state = typeof raw.state === 'string' ? raw.state : '';
  const location =
    (typeof raw.location === 'string' && raw.location) ||
    [suburb, city, state].filter(Boolean).join(', ');

  const workHistory = Array.isArray(raw.workHistory)
    ? raw.workHistory.map((item) => {
        const w = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
        return {
          company: typeof w.company === 'string' ? w.company : '',
          role: typeof w.role === 'string' ? w.role : '',
          period: typeof w.period === 'string' ? w.period : '',
          industry: typeof w.industry === 'string' ? w.industry : '',
          highlights: typeof w.highlights === 'string' ? w.highlights : '',
          anonymizedSummary:
            typeof w.anonymizedSummary === 'string'
              ? w.anonymizedSummary
              : typeof w.highlights === 'string'
                ? w.highlights
                : '',
        };
      })
    : [];

  const education = Array.isArray(raw.education)
    ? raw.education.map((item) => {
        const e = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
        return {
          institution: typeof e.institution === 'string' ? e.institution : '',
          degree: typeof e.degree === 'string' ? e.degree : '',
          year: typeof e.year === 'string' ? e.year : '',
        };
      })
    : [];

  const sourceFileName = typeof raw.sourceFileName === 'string' ? raw.sourceFileName : '';
  const attachments = normalizeAttachments(raw.attachments);
  const cvParsed = raw.cvParsed === true || Boolean(sourceFileName.trim());
  const formattedResumeGenerated = raw.formattedResumeGenerated === true;
  const candidateSummaryGenerated = raw.candidateSummaryGenerated === true;
  const formattedResumeDoc = normalizeDocRef(raw.formattedResumeDoc);
  const candidateSummaryDoc = normalizeDocRef(raw.candidateSummaryDoc);

  const baseCandidate: Candidate = {
    id,
    ownerId: typeof raw.ownerId === 'string' ? raw.ownerId : '',
    candidateNumber:
      (typeof raw.candidateNumber === 'string' && raw.candidateNumber) ||
      `EXP-${id.slice(-6).toUpperCase()}`,
    fullName: typeof raw.fullName === 'string' ? raw.fullName : 'Unnamed Candidate',
    currentTitle: typeof raw.currentTitle === 'string' ? raw.currentTitle : '',
    email: typeof raw.email === 'string' ? raw.email : '',
    whatsappPhone:
      (typeof raw.whatsappPhone === 'string' && raw.whatsappPhone) ||
      (typeof raw.phone === 'string' ? raw.phone : ''),
    secondPhone: typeof raw.secondPhone === 'string' ? raw.secondPhone : '',
    linkedinUrl: typeof raw.linkedinUrl === 'string' ? raw.linkedinUrl : '',
    githubUrl: typeof raw.githubUrl === 'string' ? raw.githubUrl : '',
    portfolioUrl: typeof raw.portfolioUrl === 'string' ? raw.portfolioUrl : '',
    suburb,
    city,
    state,
    location,
    citizenship: typeof raw.citizenship === 'string' ? raw.citizenship : '',
    passportNumber: typeof raw.passportNumber === 'string' ? raw.passportNumber : '',
    idNumber: typeof raw.idNumber === 'string' ? raw.idNumber : '',
    dateOfBirth: typeof raw.dateOfBirth === 'string' ? raw.dateOfBirth : '',
    noticePeriod,
    currentSalary: Math.max(0, Number(raw.currentSalary) || 0),
    salaryFrequency,
    desiredCompensation: typeof raw.desiredCompensation === 'string' ? raw.desiredCompensation : '',
    yearsExperience: Math.max(0, Number(raw.yearsExperience) || 0),
    summary: typeof raw.summary === 'string' ? raw.summary : '',
    speculativePitch:
      (typeof raw.speculativePitch === 'string' && raw.speculativePitch) ||
      (typeof raw.summary === 'string' ? raw.summary : ''),
    skills: Array.isArray(raw.skills) ? raw.skills.filter((s): s is string => typeof s === 'string') : [],
    workHistory,
    education,
    certifications: Array.isArray(raw.certifications)
      ? raw.certifications.filter((s): s is string => typeof s === 'string')
      : [],
    languages: Array.isArray(raw.languages)
      ? raw.languages.filter((s): s is string => typeof s === 'string')
      : [],
    sourceFileName,
    stage,
    assignedJobId: typeof raw.assignedJobId === 'string' ? raw.assignedJobId : '',
    assignedClientName: typeof raw.assignedClientName === 'string' ? raw.assignedClientName : '',
    recruiterNotes: typeof raw.recruiterNotes === 'string' ? raw.recruiterNotes : '',
    formattedResumeDoc,
    candidateSummaryDoc,
    candidateType: 'Unqualified',
    cvParsed,
    formattedResumeGenerated,
    candidateSummaryGenerated,
    attachments,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };

  baseCandidate.candidateType = evaluateCandidateQualification(baseCandidate).candidateType;
  return baseCandidate;
}

export function normalizeJobRecord(id: string, raw: Record<string, unknown>): Job {
  return {
    id,
    ownerId: typeof raw.ownerId === 'string' ? raw.ownerId : '',
    title: typeof raw.title === 'string' ? raw.title : 'Untitled Role',
    jobType: raw.jobType === 'Lead' ? 'Lead' : 'Live Job',
    clientId: typeof raw.clientId === 'string' ? raw.clientId : '',
    clientName: typeof raw.clientName === 'string' ? raw.clientName : 'Client',
    department: typeof raw.department === 'string' ? raw.department : '',
    location: typeof raw.location === 'string' ? raw.location : '',
    employmentType: (raw.employmentType as Job['employmentType']) || 'Full-Time',
    compensationRange: typeof raw.compensationRange === 'string' ? raw.compensationRange : '',
    feePercentage: Math.max(0, Math.min(100, Number(raw.feePercentage) || 0)),
    status: (raw.status as JobStatus) || 'Open',
    priority: (raw.priority as JobPriority) || 'Normal',
    description: typeof raw.description === 'string' ? raw.description : '',
    requiredSkills: Array.isArray(raw.requiredSkills)
      ? raw.requiredSkills.filter((s): s is string => typeof s === 'string')
      : [],
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

export function normalizeContactRecord(id: string, raw: Record<string, unknown>): Contact {
  return {
    id,
    ownerId: typeof raw.ownerId === 'string' ? raw.ownerId : '',
    clientId: typeof raw.clientId === 'string' ? raw.clientId : '',
    clientName: typeof raw.clientName === 'string' ? raw.clientName : 'Client Account',
    fullName: typeof raw.fullName === 'string' ? raw.fullName : 'Unnamed Contact',
    jobTitle: typeof raw.jobTitle === 'string' ? raw.jobTitle : '',
    department: typeof raw.department === 'string' ? raw.department : '',
    email: typeof raw.email === 'string' ? raw.email : '',
    phone: typeof raw.phone === 'string' ? raw.phone : '',
    mobilePhone: typeof raw.mobilePhone === 'string' ? raw.mobilePhone : '',
    linkedinUrl: typeof raw.linkedinUrl === 'string' ? raw.linkedinUrl : '',
    isPrimary: Boolean(raw.isPrimary),
    notes: typeof raw.notes === 'string' ? raw.notes : '',
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

export async function logActivity(params: {
  ownerId: string;
  entityType: ActivityEntityType;
  entityId: string;
  entityName: string;
  actionType: ActivityActionType;
  summary: string;
}): Promise<void> {
  const activityId = generateRecordId('act');
  const path = `activities/${activityId}`;
  try {
    await setDoc(doc(db, 'activities', activityId), {
      ownerId: params.ownerId,
      entityType: params.entityType,
      entityId: params.entityId,
      entityName: clamp(params.entityName, 140) || 'Record',
      actionType: params.actionType,
      summary: clamp(params.summary, 500) || 'Activity logged',
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export type CandidateInput = Omit<Candidate, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>;

export function buildSanitizedCandidatePayload(ownerId: string, data: CandidateInput) {
  const suburb = clamp(data.suburb, 120);
  const city = clamp(data.city, 120);
  const state = clamp(data.state, 120);
  const location = clamp(data.location, FIELD_LIMITS.locationMax) || [suburb, city, state].filter(Boolean).join(', ');
  const isSouthAfrican = (data.citizenship || '').toLowerCase().includes('south africa');
  const sourceFileName = clamp(data.sourceFileName, 200);
  const attachments = normalizeAttachments(data.attachments);
  const cvParsed = Boolean(data.cvParsed || sourceFileName);
  const formattedResumeGenerated = Boolean(data.formattedResumeGenerated);
  const candidateSummaryGenerated = Boolean(data.candidateSummaryGenerated);
  const formattedResumeDoc = normalizeDocRef(data.formattedResumeDoc);
  const candidateSummaryDoc = normalizeDocRef(data.candidateSummaryDoc);

  const base = {
    ownerId,
    candidateNumber: clamp(data.candidateNumber, FIELD_LIMITS.candidateNumberMax) || generateCandidateNumber(),
    fullName: clamp(data.fullName, FIELD_LIMITS.nameMax) || 'Unnamed Candidate',
    currentTitle: clamp(data.currentTitle, FIELD_LIMITS.nameMax),
    email: clamp(data.email, FIELD_LIMITS.emailMax),
    whatsappPhone: clamp(data.whatsappPhone, FIELD_LIMITS.phoneMax),
    secondPhone: clamp(data.secondPhone, FIELD_LIMITS.phoneMax),
    linkedinUrl: clamp(data.linkedinUrl, FIELD_LIMITS.urlMax),
    githubUrl: clamp(data.githubUrl, FIELD_LIMITS.urlMax),
    portfolioUrl: clamp(data.portfolioUrl, FIELD_LIMITS.urlMax),
    suburb,
    city,
    state,
    location,
    citizenship: clamp(data.citizenship, 80),
    passportNumber: isSouthAfrican ? '' : clamp(data.passportNumber, 60),
    idNumber: clamp(data.idNumber, 60),
    dateOfBirth: clamp(data.dateOfBirth, 40),
    noticePeriod: ((NOTICE_PERIOD_OPTIONS as readonly string[]).includes(data.noticePeriod)
      ? data.noticePeriod
      : '') as NoticePeriodOption,
    currentSalary: Math.max(0, Math.min(100000000, Math.round(Number(data.currentSalary) || 0))),
    salaryFrequency: (data.salaryFrequency === 'Per Month' || data.salaryFrequency === 'Per Hour'
      ? data.salaryFrequency
      : '') as SalaryFrequencyOption,
    desiredCompensation: clamp(data.desiredCompensation, 80),
    yearsExperience: Math.max(0, Math.min(70, Number(data.yearsExperience) || 0)),
    summary: clamp(data.summary, FIELD_LIMITS.summaryMax),
    speculativePitch: clamp(data.speculativePitch, FIELD_LIMITS.summaryMax) || clamp(data.summary, FIELD_LIMITS.summaryMax),
    skills: clampList(data.skills, FIELD_LIMITS.skillsMax, 80),
    workHistory: (Array.isArray(data.workHistory) ? data.workHistory : [])
      .slice(0, FIELD_LIMITS.workHistoryMax)
      .map((w) => ({
        company: clamp(w.company, 120) || 'Company',
        role: clamp(w.role, 120) || 'Role',
        period: clamp(w.period, 80),
        industry: clamp(w.industry, 100),
        highlights: clamp(w.highlights, 1200),
        anonymizedSummary: clamp(w.anonymizedSummary, 1200),
      })),
    education: (Array.isArray(data.education) ? data.education : [])
      .slice(0, FIELD_LIMITS.educationMax)
      .map((e) => ({
        institution: clamp(e.institution, 140) || 'Institution',
        degree: clamp(e.degree, 140),
        year: clamp(e.year, 40),
      })),
    certifications: clampList(data.certifications, FIELD_LIMITS.certificationsMax, 100),
    languages: clampList(data.languages, FIELD_LIMITS.languagesMax, 60),
    sourceFileName,
    stage: data.stage || 'Sourced',
    assignedJobId: clamp(data.assignedJobId, FIELD_LIMITS.idMax),
    assignedClientName: clamp(data.assignedClientName, FIELD_LIMITS.nameMax),
    recruiterNotes: clamp(data.recruiterNotes, FIELD_LIMITS.notesMax),
    formattedResumeDoc,
    candidateSummaryDoc,
    cvParsed,
    formattedResumeGenerated,
    candidateSummaryGenerated,
    attachments,
  };

  const evaluation = evaluateCandidateQualification(base);

  return {
    ...base,
    candidateType: evaluation.candidateType,
  };
}

export async function createCandidateRecord(ownerId: string, data: CandidateInput): Promise<string> {
  const candidateId = generateRecordId('cand');
  const activityId = generateRecordId('act');
  const payload = buildSanitizedCandidatePayload(ownerId, data);
  const batch = writeBatch(db);
  batch.set(doc(db, 'candidates', candidateId), {
    ...payload,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'activities', activityId), {
    ownerId,
    entityType: 'Candidate',
    entityId: candidateId,
    entityName: clamp(payload.fullName, 140) || 'Candidate',
    actionType: payload.sourceFileName ? 'CV Parsed' : 'Note Logged',
    summary: clamp(
      payload.sourceFileName
        ? `Added ${payload.fullName} (${payload.candidateNumber}) via CV "${payload.sourceFileName}"`
        : `Added candidate profile ${payload.candidateNumber} for ${payload.fullName}`,
      500
    ),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
    return candidateId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `candidates/${candidateId}`);
  }
}

export async function updateCandidateRecord(
  ownerId: string,
  candidateId: string,
  data: CandidateInput
): Promise<CandidateType> {
  const payload = buildSanitizedCandidatePayload(ownerId, data);
  const { ownerId: _ignoreOwner, ...updatable } = payload;
  try {
    await updateDoc(doc(db, 'candidates', candidateId), {
      ...updatable,
      updatedAt: serverTimestamp(),
    });
    return payload.candidateType;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `candidates/${candidateId}`);
  }
}

export async function backfillCandidateQualificationFields(candidate: Candidate): Promise<void> {
  const evaluatedType = evaluateCandidateQualification(candidate).candidateType;
  try {
    await updateDoc(doc(db, 'candidates', candidate.id), {
      candidateType: evaluatedType,
      cvParsed: candidate.cvParsed,
      formattedResumeGenerated: candidate.formattedResumeGenerated,
      candidateSummaryGenerated: candidate.candidateSummaryGenerated,
      attachments: normalizeAttachments(candidate.attachments),
    });
  } catch {
    // Silent non-blocking migration for pre-existing records
  }
}

export async function updateCandidateAttachmentsAndFlags(params: {
  ownerId: string;
  candidate: Candidate;
  attachments: CandidateAttachment[];
  cvParsed?: boolean;
  sourceFileName?: string;
  formattedResumeGenerated?: boolean;
  candidateSummaryGenerated?: boolean;
  formattedResumeDoc?: CandidateDocRef;
  candidateSummaryDoc?: CandidateDocRef;
  activitySummary?: string;
}): Promise<CandidateType> {
  const attachments = normalizeAttachments(params.attachments);
  const sourceFileName = clamp(
    params.sourceFileName !== undefined ? params.sourceFileName : params.candidate.sourceFileName,
    200
  );
  const cvParsed =
    params.cvParsed !== undefined
      ? params.cvParsed
      : Boolean(params.candidate.cvParsed || sourceFileName);
  const formattedResumeGenerated =
    params.formattedResumeGenerated !== undefined
      ? params.formattedResumeGenerated
      : Boolean(params.candidate.formattedResumeGenerated);
  const candidateSummaryGenerated =
    params.candidateSummaryGenerated !== undefined
      ? params.candidateSummaryGenerated
      : Boolean(params.candidate.candidateSummaryGenerated);
  const formattedResumeDoc = normalizeDocRef(
    params.formattedResumeDoc !== undefined
      ? params.formattedResumeDoc
      : params.candidate.formattedResumeDoc
  );
  const candidateSummaryDoc = normalizeDocRef(
    params.candidateSummaryDoc !== undefined
      ? params.candidateSummaryDoc
      : params.candidate.candidateSummaryDoc
  );

  const nextCandidate: Candidate = {
    ...params.candidate,
    sourceFileName,
    cvParsed,
    formattedResumeGenerated,
    candidateSummaryGenerated,
    formattedResumeDoc,
    candidateSummaryDoc,
    attachments,
  };
  const nextType = evaluateCandidateQualification(nextCandidate).candidateType;

  const batch = writeBatch(db);
  batch.update(doc(db, 'candidates', params.candidate.id), {
    sourceFileName,
    cvParsed,
    formattedResumeGenerated,
    candidateSummaryGenerated,
    formattedResumeDoc,
    candidateSummaryDoc,
    attachments,
    candidateType: nextType,
    updatedAt: serverTimestamp(),
  });

  if (params.activitySummary) {
    batch.set(doc(db, 'activities', generateRecordId('act')), {
      ownerId: params.ownerId,
      entityType: 'Candidate',
      entityId: params.candidate.id,
      entityName: clamp(params.candidate.fullName, 140) || 'Candidate',
      actionType: 'Document Uploaded',
      summary: clamp(params.activitySummary, 500) || 'Document uploaded',
      createdAt: serverTimestamp(),
    });
  }
  if (nextType !== params.candidate.candidateType) {
    batch.set(doc(db, 'activities', generateRecordId('act')), {
      ownerId: params.ownerId,
      entityType: 'Candidate',
      entityId: params.candidate.id,
      entityName: clamp(params.candidate.fullName, 140) || 'Candidate',
      actionType: 'Qualification Updated',
      summary: clamp(
        nextType === 'Qualified'
          ? `${params.candidate.fullName} met all 5 requirements and is now Qualified`
          : `${params.candidate.fullName} reverted to Unqualified`,
        500
      ),
      createdAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
    return nextType;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `candidates/${params.candidate.id}`);
  }
}

export async function updateCandidateStage(params: {
  ownerId: string;
  candidateId: string;
  candidateName: string;
  stage: CandidateStage;
  assignedJobId: string;
  assignedClientName: string;
}): Promise<void> {
  const batch = writeBatch(db);
  batch.update(doc(db, 'candidates', params.candidateId), {
    stage: params.stage,
    assignedJobId: clamp(params.assignedJobId, FIELD_LIMITS.idMax),
    assignedClientName: clamp(params.assignedClientName, FIELD_LIMITS.nameMax),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'activities', generateRecordId('act')), {
    ownerId: params.ownerId,
    entityType: 'Candidate',
    entityId: params.candidateId,
    entityName: clamp(params.candidateName, 140) || 'Candidate',
    actionType: 'Stage Updated',
    summary: clamp(
      `Moved ${params.candidateName} to ${params.stage}${params.assignedClientName ? ` (${params.assignedClientName})` : ''}`,
      500
    ),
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
  mimeType?: string;
}): Promise<{ candidateType: CandidateType; attachments: CandidateAttachment[] }> {
  const isSummary = params.slot === 'candidate_summary';
  const attachmentLabel: CandidateAttachmentLabel = isSummary ? 'Candidate Summary' : 'Formatted CV';
  const slotTitle = isSummary ? 'Candidate Summary' : 'Formatted Resume';
  const cleanRef = normalizeDocRef(params.docRef);
  const existingAttachments = normalizeAttachments(params.candidate.attachments).filter(
    (att) => att.label !== attachmentLabel
  );

  let nextAttachments = existingAttachments;
  if (cleanRef.fileName) {
    nextAttachments = [
      ...existingAttachments,
      {
        id: generateRecordId('att'),
        label: attachmentLabel,
        fileName: cleanRef.fileName,
        url: cleanRef.url,
        mimeType: params.mimeType || 'application/pdf',
        sizeBytes: cleanRef.sizeBytes,
        uploadedAt: cleanRef.uploadedAt || new Date().toISOString(),
      },
    ].slice(0, 20);
  }

  const nextFormattedGenerated = isSummary
    ? params.candidate.formattedResumeGenerated
    : cleanRef.fileName
      ? Boolean(params.systemGenerated || params.candidate.formattedResumeGenerated)
      : false;

  const nextSummaryGenerated = isSummary
    ? cleanRef.fileName
      ? Boolean(params.systemGenerated || params.candidate.candidateSummaryGenerated)
      : false
    : params.candidate.candidateSummaryGenerated;

  const nextType = await updateCandidateAttachmentsAndFlags({
    ownerId: params.ownerId,
    candidate: params.candidate,
    attachments: nextAttachments,
    formattedResumeGenerated: nextFormattedGenerated,
    candidateSummaryGenerated: nextSummaryGenerated,
    formattedResumeDoc: isSummary ? params.candidate.formattedResumeDoc : cleanRef,
    candidateSummaryDoc: isSummary ? cleanRef : params.candidate.candidateSummaryDoc,
    activitySummary: cleanRef.fileName
      ? `${params.systemGenerated ? 'Generated' : 'Uploaded'} ${slotTitle} "${cleanRef.fileName}" (${attachmentLabel}) for ${params.candidate.fullName}`
      : `Cleared ${slotTitle} & "${attachmentLabel}" attachment for ${params.candidate.fullName}`,
  });

  return { candidateType: nextType, attachments: nextAttachments };
}

export async function deleteCandidateRecord(candidateId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'candidates', candidateId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `candidates/${candidateId}`);
  }
}

export type JobInput = Omit<Job, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>;

export function buildSanitizedJobPayload(ownerId: string, data: JobInput) {
  return {
    ownerId,
    title: clamp(data.title, FIELD_LIMITS.titleMax) || 'Untitled Role',
    jobType: (data.jobType === 'Lead' ? 'Lead' : 'Live Job') as JobType,
    clientId: clamp(data.clientId, FIELD_LIMITS.idMax),
    clientName: clamp(data.clientName, FIELD_LIMITS.nameMax) || 'Client Account',
    department: clamp(data.department, 80),
    location: clamp(data.location, 120),
    employmentType: data.employmentType || 'Full-Time',
    compensationRange: clamp(data.compensationRange, 80),
    feePercentage: Math.max(0, Math.min(100, Number(data.feePercentage) || 0)),
    status: data.status || 'Open',
    priority: data.priority || 'Normal',
    description: clamp(data.description, FIELD_LIMITS.descriptionMax),
    requiredSkills: clampList(data.requiredSkills, FIELD_LIMITS.requiredSkillsMax, 80),
  };
}

export async function createJobRecord(ownerId: string, data: JobInput): Promise<string> {
  const jobId = generateRecordId('job');
  const payload = buildSanitizedJobPayload(ownerId, data);
  const batch = writeBatch(db);
  batch.set(doc(db, 'jobs', jobId), {
    ...payload,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'activities', generateRecordId('act')), {
    ownerId,
    entityType: 'Job',
    entityId: jobId,
    entityName: clamp(payload.title, 140) || 'Job',
    actionType: 'Job Created',
    summary: clamp(`Created ${payload.jobType} "${payload.title}" linked to ${payload.clientName}`, 500),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
    return jobId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `jobs/${jobId}`);
  }
}

export async function updateJobRecord(ownerId: string, jobId: string, data: JobInput): Promise<void> {
  const payload = buildSanitizedJobPayload(ownerId, data);
  const { ownerId: _ignoreOwner, ...updatable } = payload;
  try {
    await updateDoc(doc(db, 'jobs', jobId), {
      ...updatable,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `jobs/${jobId}`);
  }
}

export async function updateJobStatus(jobId: string, status: JobStatus, priority: JobPriority): Promise<void> {
  try {
    await updateDoc(doc(db, 'jobs', jobId), {
      status,
      priority,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `jobs/${jobId}`);
  }
}

export async function deleteJobRecord(jobId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'jobs', jobId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `jobs/${jobId}`);
  }
}

export type ClientInput = Omit<Client, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>;

export function buildSanitizedClientPayload(ownerId: string, data: ClientInput) {
  return {
    ownerId,
    companyName: clamp(data.companyName, FIELD_LIMITS.companyMax) || 'Unnamed Account',
    relationshipType: data.relationshipType || 'Lead',
    pipelineStage: data.pipelineStage || 'New Lead',
    industry: clamp(data.industry, 100),
    website: clamp(data.website, 250),
    location: clamp(data.location, 120),
    primaryContactName: clamp(data.primaryContactName, FIELD_LIMITS.nameMax),
    primaryContactTitle: clamp(data.primaryContactTitle, FIELD_LIMITS.nameMax),
    primaryContactEmail: clamp(data.primaryContactEmail, FIELD_LIMITS.emailMax),
    primaryContactPhone: clamp(data.primaryContactPhone, FIELD_LIMITS.phoneMax),
    estimatedDealValue: Math.max(0, Math.min(100000000, Number(data.estimatedDealValue) || 0)),
    feeTerms: clamp(data.feeTerms, 120),
    nextFollowUp: clamp(data.nextFollowUp, 40),
    notes: clamp(data.notes, FIELD_LIMITS.notesMax),
  };
}

export async function createClientRecord(ownerId: string, data: ClientInput): Promise<string> {
  const clientId = generateRecordId('cli');
  const payload = buildSanitizedClientPayload(ownerId, data);
  const batch = writeBatch(db);
  batch.set(doc(db, 'clients', clientId), {
    ...payload,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  if (payload.primaryContactName) {
    const contactId = generateRecordId('cnt');
    batch.set(doc(db, 'contacts', contactId), {
      ownerId,
      clientId,
      clientName: clamp(payload.companyName, 140),
      fullName: clamp(payload.primaryContactName, 120),
      jobTitle: clamp(payload.primaryContactTitle, 120),
      department: '',
      email: clamp(payload.primaryContactEmail, 160),
      phone: clamp(payload.primaryContactPhone, 40),
      mobilePhone: '',
      linkedinUrl: '',
      isPrimary: true,
      notes: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  batch.set(doc(db, 'activities', generateRecordId('act')), {
    ownerId,
    entityType: 'Client',
    entityId: clientId,
    entityName: clamp(payload.companyName, 140) || 'Client',
    actionType: 'Client Call',
    summary: clamp(
      `Added ${payload.relationshipType.toLowerCase()} "${payload.companyName}" (${payload.pipelineStage})`,
      500
    ),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
    return clientId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `clients/${clientId}`);
  }
}

export async function updateClientRecord(ownerId: string, clientId: string, data: ClientInput): Promise<void> {
  const payload = buildSanitizedClientPayload(ownerId, data);
  const { ownerId: _ignoreOwner, ...updatable } = payload;
  try {
    await updateDoc(doc(db, 'clients', clientId), {
      ...updatable,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `clients/${clientId}`);
  }
}

export async function updateClientStage(params: {
  ownerId: string;
  clientId: string;
  companyName: string;
  relationshipType: ClientRelationshipType;
  pipelineStage: ClientPipelineStage;
  nextFollowUp: string;
  isConversion?: boolean;
}): Promise<void> {
  const batch = writeBatch(db);
  batch.update(doc(db, 'clients', params.clientId), {
    relationshipType: params.relationshipType,
    pipelineStage: params.pipelineStage,
    nextFollowUp: clamp(params.nextFollowUp, 40),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'activities', generateRecordId('act')), {
    ownerId: params.ownerId,
    entityType: 'Client',
    entityId: params.clientId,
    entityName: clamp(params.companyName, 140) || 'Client',
    actionType: params.isConversion ? 'Lead Converted' : 'Stage Updated',
    summary: clamp(
      params.isConversion
        ? `Converted prospective lead "${params.companyName}" to Active Customer`
        : `Updated "${params.companyName}" to ${params.pipelineStage}`,
      500
    ),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `clients/${params.clientId}`);
  }
}

export async function deleteClientRecord(clientId: string, ownerId?: string): Promise<void> {
  const resolvedOwnerId = ownerId || auth.currentUser?.uid;
  if (!resolvedOwnerId) {
    throw new Error('Authentication required to delete a client record.');
  }
  try {
    while (true) {
      const contactQuery = query(
        collection(db, 'contacts'),
        where('ownerId', '==', resolvedOwnerId),
        where('clientId', '==', clientId),
        limit(400)
      );
      const linkedContacts = await getDocs(contactQuery);
      if (linkedContacts.empty) break;
      const batch = writeBatch(db);
      for (const cDoc of linkedContacts.docs) {
        batch.delete(cDoc.ref);
      }
      if (linkedContacts.docs.length < 400) {
        batch.delete(doc(db, 'clients', clientId));
        await batch.commit();
        return;
      }
      await batch.commit();
    }
    await deleteDoc(doc(db, 'clients', clientId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `clients/${clientId}`);
  }
}

// ==========================================
// Contacts (Strictly linked to Client/Company)
// ==========================================
export type ContactInput = Omit<Contact, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>;

export function buildSanitizedContactPayload(ownerId: string, data: ContactInput) {
  const clientId = clamp(data.clientId, FIELD_LIMITS.idMax);
  if (!clientId) {
    throw new Error('A contact must always be associated with a client/company.');
  }
  return {
    ownerId,
    clientId,
    clientName: clamp(data.clientName, FIELD_LIMITS.companyMax) || 'Client Account',
    fullName: clamp(data.fullName, FIELD_LIMITS.nameMax) || 'Unnamed Contact',
    jobTitle: clamp(data.jobTitle, 120),
    department: clamp(data.department, 80),
    email: clamp(data.email, FIELD_LIMITS.emailMax),
    phone: clamp(data.phone, FIELD_LIMITS.phoneMax),
    mobilePhone: clamp(data.mobilePhone, FIELD_LIMITS.phoneMax),
    linkedinUrl: clamp(data.linkedinUrl, FIELD_LIMITS.urlMax),
    isPrimary: Boolean(data.isPrimary),
    notes: clamp(data.notes, 2000),
  };
}

export async function createContactRecord(ownerId: string, data: ContactInput): Promise<string> {
  const contactId = generateRecordId('cnt');
  const payload = buildSanitizedContactPayload(ownerId, data);
  const batch = writeBatch(db);
  batch.set(doc(db, 'contacts', contactId), {
    ...payload,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  if (payload.isPrimary) {
    batch.update(doc(db, 'clients', payload.clientId), {
      primaryContactName: payload.fullName,
      primaryContactTitle: payload.jobTitle,
      primaryContactEmail: payload.email,
      primaryContactPhone: payload.phone || payload.mobilePhone,
      updatedAt: serverTimestamp(),
    });
  }
  batch.set(doc(db, 'activities', generateRecordId('act')), {
    ownerId,
    entityType: 'Contact',
    entityId: contactId,
    entityName: clamp(payload.fullName, 140) || 'Contact',
    actionType: 'Contact Added',
    summary: clamp(`Added contact ${payload.fullName} linked to ${payload.clientName}`, 500),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
    return contactId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `contacts/${contactId}`);
  }
}

export async function updateContactRecord(
  ownerId: string,
  contactId: string,
  data: ContactInput
): Promise<void> {
  const payload = buildSanitizedContactPayload(ownerId, data);
  const { ownerId: _ignoreOwner, ...updatable } = payload;
  const batch = writeBatch(db);
  batch.update(doc(db, 'contacts', contactId), {
    ...updatable,
    updatedAt: serverTimestamp(),
  });
  if (payload.isPrimary) {
    batch.update(doc(db, 'clients', payload.clientId), {
      primaryContactName: payload.fullName,
      primaryContactTitle: payload.jobTitle,
      primaryContactEmail: payload.email,
      primaryContactPhone: payload.phone || payload.mobilePhone,
      updatedAt: serverTimestamp(),
    });
  }
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `contacts/${contactId}`);
  }
}

export async function deleteContactRecord(contactId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'contacts', contactId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `contacts/${contactId}`);
  }
}

// ==========================================
// Clear All Database Content
// ==========================================
const ALL_DATABASE_COLLECTIONS = [
  'activities',
  'submissions',
  'contacts',
  'jobs',
  'candidates',
  'clients',
  'emailTemplates',
  'documentTemplates',
] as const;

export async function clearAllDatabaseContent(
  ownerId: string
): Promise<{ deletedCount: number }> {
  let deletedCount = 0;

  for (const colName of ALL_DATABASE_COLLECTIONS) {
    while (true) {
      const q = query(collection(db, colName), where('ownerId', '==', ownerId), limit(400));
      let snap;
      try {
        snap = await getDocs(q);
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, colName);
      }
      if (snap.empty) break;

      const batch = writeBatch(db);
      for (const docSnap of snap.docs) {
        batch.delete(docSnap.ref);
        deletedCount += 1;
      }
      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, colName);
      }
    }
  }

  // Clear server-stored candidate PDFs if any exist
  try {
    const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
    if (idToken) {
      await fetch('/api/workspace/uploads', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${idToken}` },
      });
    }
  } catch {
    // Non-fatal if uploads dir did not exist
  }

  return { deletedCount };
}

export async function ensureInitialDatabaseClearOnce(ownerId: string): Promise<boolean> {
  const metaRef = doc(db, 'workspaceMeta', ownerId);
  try {
    const snap = await getDoc(metaRef);
    if (snap.exists() && snap.data()?.cleared20261209 === true) {
      return false;
    }

    // Preserve any existing or imported records on newly connected Firebase projects.
    const existingChecks = await Promise.all([
      getDocs(query(collection(db, 'candidates'), where('ownerId', '==', ownerId), limit(1))),
      getDocs(query(collection(db, 'clients'), where('ownerId', '==', ownerId), limit(1))),
      getDocs(query(collection(db, 'jobs'), where('ownerId', '==', ownerId), limit(1))),
      getDocs(query(collection(db, 'contacts'), where('ownerId', '==', ownerId), limit(1))),
    ]);
    const hasExistingData = existingChecks.some((colSnap) => !colSnap.empty);

    if (!hasExistingData) {
      await clearAllDatabaseContent(ownerId);
    }

    await setDoc(metaRef, {
      ownerId,
      cleared20261209: true,
      updatedAt: serverTimestamp(),
    });
    return !hasExistingData;
  } catch {
    // Non-fatal: missing workspaceMeta rules or transient read errors must never block dashboard loading.
    return false;
  }
}

// ==========================================
// Email Templates (Live Job vs Lead)
// ==========================================
export type EmailTemplateInput = Omit<EmailTemplate, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>;

export const DEFAULT_EMAIL_TEMPLATES: EmailTemplateInput[] = [
  {
    name: 'Live Job — Formal Candidate Submission',
    targetJobType: 'Live Job',
    isDefault: true,
    subject: 'Candidate Submission: {{candidateName}} ({{candidateNumber}}) for {{jobTitle}} — {{companyName}}',
    body: [
      'Hi {{contactName}},',
      '',
      'Please find attached the Formatted Resume for {{candidateName}} ({{candidateNumber}}) for your active {{jobTitle}} role at {{companyName}}.',
      '',
      'Candidate Snapshot:',
      '- Current Title: {{currentTitle}}',
      '- Location: {{location}}',
      '- Notice Period: {{noticePeriod}}',
      '- Current Remuneration: {{salaryDisplay}}',
      '- Core Skills: {{skillsSummary}}',
      '',
      'Attached Document: Formatted Resume ({{attachedDocName}})',
      '',
      'Let me know which interview slots work best for your hiring team this week.',
      '',
      'Kind regards,',
      'Expertism Recruitment',
    ].join('\n'),
  },
  {
    name: 'Lead — Speculative Candidate Introduction (Anonymized)',
    targetJobType: 'Lead',
    isDefault: true,
    subject: 'Speculative Talent Brief: {{currentTitle}} ({{candidateNumber}}) — {{jobTitle}}',
    body: [
      'Hi {{contactName}},',
      '',
      'Following our discussion around {{companyName}}’s upcoming {{jobTitle}} needs, I am sharing a discreet Candidate Summary for reference {{candidateNumber}}.',
      '',
      'Profile Overview:',
      '{{speculativePitch}}',
      '',
      'Key Commercial Terms:',
      '- Notice Period: {{noticePeriod}}',
      '- Current Remuneration: {{salaryDisplay}}',
      '- Core Skills: {{skillsSummary}}',
      '',
      'Attached Document: Anonymized Candidate Summary ({{attachedDocName}})',
      '',
      'If this profile aligns with your roadmap, I would be happy to arrange an introductory call and release the full Formatted Resume upon terms confirmation.',
      '',
      'Best regards,',
      'Expertism Recruitment',
    ].join('\n'),
  },
];

export async function createEmailTemplate(ownerId: string, data: EmailTemplateInput): Promise<string> {
  const templateId = generateRecordId('tpl');
  try {
    await setDoc(doc(db, 'emailTemplates', templateId), {
      ownerId,
      name: clamp(data.name, 120) || 'Submission Template',
      targetJobType: (data.targetJobType === 'Lead' ? 'Lead' : 'Live Job') as JobType,
      isDefault: Boolean(data.isDefault),
      subject: clamp(data.subject, 240) || 'Candidate Submission',
      body: clamp(data.body, 6000) || 'Please find the attached candidate profile.',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return templateId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `emailTemplates/${templateId}`);
  }
}

export async function updateEmailTemplate(
  templateId: string,
  data: EmailTemplateInput
): Promise<void> {
  try {
    await updateDoc(doc(db, 'emailTemplates', templateId), {
      name: clamp(data.name, 120) || 'Submission Template',
      targetJobType: (data.targetJobType === 'Lead' ? 'Lead' : 'Live Job') as JobType,
      isDefault: Boolean(data.isDefault),
      subject: clamp(data.subject, 240) || 'Candidate Submission',
      body: clamp(data.body, 6000) || 'Please find the attached candidate profile.',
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

// ==========================================
// Document Templates & Content Design
// ==========================================
export type DocumentTemplateInput = Omit<
  DocumentTemplate,
  'id' | 'ownerId' | 'createdAt' | 'updatedAt'
>;

export const DEFAULT_DOCUMENT_SECTION_TITLES: DocumentSectionTitles = {
  recruiter_notes: 'Expertism Screening Assessment',
  summary: 'Executive Summary',
  skills: 'Core Skills & Competencies',
  experience: 'Professional Experience',
  education: 'Education & Qualifications',
  certifications: 'Certifications & Languages',
};

export const DEFAULT_DOCUMENT_TEMPLATES: DocumentTemplateInput[] = [
  {
    name: 'Expertism Executive (Formal CV)',
    description: 'Clean executive layout for active client Live Job submissions.',
    documentType: 'formatted_resume',
    isDefault: true,
    layoutStyle: 'executive',
    accentColor: '#1D4ED8',
    fontFamily: 'sans',
    headerAlignment: 'left',
    sectionHeadingStyle: 'underline',
    density: 'standard',
    skillsLayout: 'inline_dots',
    agencyBrandName: 'Expertism',
    agencySubtitle: 'Executive Search Dossier',
    footerText: 'Prepared confidentially by Expertism Recruitment',
    confidentialityClause:
      'Confidential client presentation prepared exclusively for authorised hiring decision-makers. Direct candidate engagement outside Expertism terms is prohibited.',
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
    sectionOrder: [...DOCUMENT_SECTION_IDS],
    sectionTitles: { ...DEFAULT_DOCUMENT_SECTION_TITLES },
  },
  {
    name: 'Discreet Lead Brief (Speculative)',
    description: 'Anonymized candidate summary stripping names, contacts, and employers for Lead outreach.',
    documentType: 'candidate_summary',
    isDefault: true,
    layoutStyle: 'modern_split',
    accentColor: '#0F172A',
    fontFamily: 'sans',
    headerAlignment: 'left',
    sectionHeadingStyle: 'shaded_bar',
    density: 'standard',
    skillsLayout: 'columns',
    agencyBrandName: 'Expertism',
    agencySubtitle: 'Speculative Talent Brief · Redacted',
    footerText: 'Speculative Candidate Summary · Full identity released upon agreed terms',
    confidentialityClause:
      'Candidate identity, direct contact channels, and employer names are redacted to protect privacy during speculative introductions.',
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
    sectionOrder: [
      'summary',
      'skills',
      'experience',
      'recruiter_notes',
      'education',
      'certifications',
    ],
    sectionTitles: {
      recruiter_notes: 'Consultant Screening Notes',
      summary: 'Speculative Candidate Overview',
      skills: 'Technical & Domain Competencies',
      experience: 'Anonymized Sector Experience',
      education: 'Academic Credentials',
      certifications: 'Certifications & Languages',
    },
  },
  {
    name: 'Classic Partner Dossier (Serif)',
    description: 'Traditional centered header and editorial serif typography for senior mandates.',
    documentType: 'formatted_resume',
    isDefault: false,
    layoutStyle: 'classic',
    accentColor: '#334155',
    fontFamily: 'serif',
    headerAlignment: 'center',
    sectionHeadingStyle: 'underline',
    density: 'spacious',
    skillsLayout: 'inline_dots',
    agencyBrandName: 'Expertism Executive Search',
    agencySubtitle: 'Senior & Leadership Appointment',
    footerText: 'Expertism Executive Search · Strictly Private & Confidential',
    confidentialityClause:
      'This dossier contains confidential career and compensation information verified by Expertism for shortlist review.',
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
    includeRecruiterNotes: true,
    sectionOrder: [...DOCUMENT_SECTION_IDS],
    sectionTitles: { ...DEFAULT_DOCUMENT_SECTION_TITLES },
  },
  {
    name: 'Compact Contractor Snapshot',
    description: 'Single-glance contractor availability, Rand rate, and core technical stack brief.',
    documentType: 'candidate_summary',
    isDefault: false,
    layoutStyle: 'compact_brief',
    accentColor: '#047857',
    fontFamily: 'editorial',
    headerAlignment: 'left',
    sectionHeadingStyle: 'minimal_caps',
    density: 'compact',
    skillsLayout: 'columns',
    agencyBrandName: 'Expertism Contracting',
    agencySubtitle: 'Contractor Availability Brief',
    footerText: 'Expertism Contracting · Immediate & Short-Notice Technical Talent',
    confidentialityClause:
      'Presented exclusively on a speculative basis; rates quoted reflect current SA contractor remuneration benchmarks.',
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
    includeEducation: false,
    includeCertificationsSection: true,
    includeRecruiterNotes: true,
    sectionOrder: [
      'skills',
      'summary',
      'experience',
      'recruiter_notes',
      'certifications',
      'education',
    ],
    sectionTitles: {
      recruiter_notes: 'Engagement & Rate Notes',
      summary: 'Contractor Capability Brief',
      skills: 'Core Technical Stack',
      experience: 'Delivery Track Record (Anonymized)',
      education: 'Qualifications',
      certifications: 'Certifications & Languages',
    },
  },
];

function sanitizeHexColor(raw: unknown, fallback = '#1D4ED8'): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  return /^#[0-9A-Fa-f]{6}$/.test(trimmed) ? trimmed.toUpperCase() : fallback;
}

function sanitizeSectionOrder(raw: unknown): DocumentSectionId[] {
  const valid = new Set<DocumentSectionId>(DOCUMENT_SECTION_IDS);
  const seen = new Set<DocumentSectionId>();
  const out: DocumentSectionId[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string' && valid.has(item as DocumentSectionId)) {
        const id = item as DocumentSectionId;
        if (!seen.has(id)) {
          seen.add(id);
          out.push(id);
        }
      }
    }
  }
  for (const id of DOCUMENT_SECTION_IDS) {
    if (!seen.has(id)) out.push(id);
  }
  return out;
}

function sanitizeSectionTitles(raw: unknown): DocumentSectionTitles {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    recruiter_notes:
      clamp(typeof obj.recruiter_notes === 'string' ? obj.recruiter_notes : '', 80) ||
      DEFAULT_DOCUMENT_SECTION_TITLES.recruiter_notes,
    summary:
      clamp(typeof obj.summary === 'string' ? obj.summary : '', 80) ||
      DEFAULT_DOCUMENT_SECTION_TITLES.summary,
    skills:
      clamp(typeof obj.skills === 'string' ? obj.skills : '', 80) ||
      DEFAULT_DOCUMENT_SECTION_TITLES.skills,
    experience:
      clamp(typeof obj.experience === 'string' ? obj.experience : '', 80) ||
      DEFAULT_DOCUMENT_SECTION_TITLES.experience,
    education:
      clamp(typeof obj.education === 'string' ? obj.education : '', 80) ||
      DEFAULT_DOCUMENT_SECTION_TITLES.education,
    certifications:
      clamp(typeof obj.certifications === 'string' ? obj.certifications : '', 80) ||
      DEFAULT_DOCUMENT_SECTION_TITLES.certifications,
  };
}

export function normalizeDocumentTemplateRecord(
  id: string,
  raw: Record<string, unknown>
): DocumentTemplate {
  const layoutStyle: DocumentLayoutStyle =
    raw.layoutStyle === 'classic' ||
    raw.layoutStyle === 'modern_split' ||
    raw.layoutStyle === 'compact_brief'
      ? raw.layoutStyle
      : 'executive';
  const fontFamily: DocumentFontFamily =
    raw.fontFamily === 'serif' || raw.fontFamily === 'editorial' ? raw.fontFamily : 'sans';
  const headerAlignment: DocumentHeaderAlignment =
    raw.headerAlignment === 'center' ? 'center' : 'left';
  const sectionHeadingStyle: DocumentHeadingStyle =
    raw.sectionHeadingStyle === 'shaded_bar' || raw.sectionHeadingStyle === 'minimal_caps'
      ? raw.sectionHeadingStyle
      : 'underline';
  const density: DocumentDensity =
    raw.density === 'compact' || raw.density === 'spacious' ? raw.density : 'standard';
  const skillsLayout: DocumentSkillsLayout =
    raw.skillsLayout === 'columns' ? 'columns' : 'inline_dots';
  const documentType: CandidateDocumentSlot =
    raw.documentType === 'candidate_summary' ? 'candidate_summary' : 'formatted_resume';

  return {
    id,
    ownerId: typeof raw.ownerId === 'string' ? raw.ownerId : '',
    name: clamp(typeof raw.name === 'string' ? raw.name : '', 120) || 'Custom Template',
    description: clamp(typeof raw.description === 'string' ? raw.description : '', 240),
    documentType,
    isDefault: Boolean(raw.isDefault),
    layoutStyle,
    accentColor: sanitizeHexColor(raw.accentColor),
    fontFamily,
    headerAlignment,
    sectionHeadingStyle,
    density,
    skillsLayout,
    agencyBrandName: clamp(
      typeof raw.agencyBrandName === 'string' ? raw.agencyBrandName : 'Expertism',
      120
    ),
    agencySubtitle: clamp(
      typeof raw.agencySubtitle === 'string' ? raw.agencySubtitle : '',
      160
    ),
    footerText: clamp(typeof raw.footerText === 'string' ? raw.footerText : '', 240),
    confidentialityClause: clamp(
      typeof raw.confidentialityClause === 'string' ? raw.confidentialityClause : '',
      600
    ),
    includeAgencyHeader: raw.includeAgencyHeader !== false,
    includeFooter: raw.includeFooter !== false,
    includeContactDetails: Boolean(raw.includeContactDetails),
    includeLocation: raw.includeLocation !== false,
    includeIdAndCitizenship: raw.includeIdAndCitizenship !== false,
    includeSalaryAndNotice: raw.includeSalaryAndNotice !== false,
    useAnonymizedWorkHistory: Boolean(raw.useAnonymizedWorkHistory),
    includeSummarySection: raw.includeSummarySection !== false,
    includeSkillsSection: raw.includeSkillsSection !== false,
    includeExperienceSection: raw.includeExperienceSection !== false,
    includeEducation: raw.includeEducation !== false,
    includeCertificationsSection: raw.includeCertificationsSection !== false,
    includeRecruiterNotes: Boolean(raw.includeRecruiterNotes),
    sectionOrder: sanitizeSectionOrder(raw.sectionOrder),
    sectionTitles: sanitizeSectionTitles(raw.sectionTitles),
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

export function buildSanitizedDocumentTemplatePayload(
  ownerId: string,
  data: DocumentTemplateInput
) {
  const normalized = normalizeDocumentTemplateRecord('draft', {
    ...data,
    ownerId,
  });
  const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = normalized;
  return rest;
}

export async function createDocumentTemplate(
  ownerId: string,
  data: DocumentTemplateInput
): Promise<string> {
  const templateId = generateRecordId('dtpl');
  const payload = buildSanitizedDocumentTemplatePayload(ownerId, data);
  const batch = writeBatch(db);
  batch.set(doc(db, 'documentTemplates', templateId), {
    ...payload,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'activities', generateRecordId('act')), {
    ownerId,
    entityType: 'Candidate',
    entityId: templateId,
    entityName: clamp(payload.name, 140) || 'Document Template',
    actionType: 'Document Template Saved',
    summary: clamp(`Created document design template "${payload.name}"`, 500),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
    return templateId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `documentTemplates/${templateId}`);
  }
}

export async function updateDocumentTemplate(
  ownerId: string,
  templateId: string,
  data: DocumentTemplateInput
): Promise<void> {
  const payload = buildSanitizedDocumentTemplatePayload(ownerId, data);
  const { ownerId: _ignoreOwner, ...updatable } = payload;
  const batch = writeBatch(db);
  batch.update(doc(db, 'documentTemplates', templateId), {
    ...updatable,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'activities', generateRecordId('act')), {
    ownerId,
    entityType: 'Candidate',
    entityId: templateId,
    entityName: clamp(payload.name, 140) || 'Document Template',
    actionType: 'Document Template Saved',
    summary: clamp(`Updated document design template "${payload.name}"`, 500),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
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
// Candidate Submissions (Single or Multi-Select)
// ==========================================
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
  recipientEmail: string;
  emailTemplateId: string;
  items: CandidateSubmissionItem[];
}): Promise<string[]> {
  for (const item of params.items) {
    const evalResult = evaluateCandidateQualification(item.candidate);
    if (item.candidate.candidateType !== 'Qualified' || !evalResult.allQualified) {
      throw new Error(
        `Submission locked for ${item.candidate.fullName}: ${SUBMISSION_LOCK_TOOLTIP}`
      );
    }
  }

  const submissionIds: string[] = [];
  const SUB_CHUNK_SIZE = 150; // 3 ops per candidate => <= 450 ops per batch

  for (let i = 0; i < params.items.length; i += SUB_CHUNK_SIZE) {
    const chunk = params.items.slice(i, i + SUB_CHUNK_SIZE);
    const batch = writeBatch(db);

    for (const item of chunk) {
      const subId = generateRecordId('sub');
      submissionIds.push(subId);

      batch.set(doc(db, 'submissions', subId), {
        ownerId: params.ownerId,
        jobId: params.job.id,
        jobTitle: clamp(params.job.title, 140),
        jobType: params.job.jobType,
        clientId: params.job.clientId,
        clientName: clamp(params.job.clientName, 120),
        candidateId: item.candidate.id,
        candidateName: clamp(item.candidate.fullName, 120),
        candidateNumber: clamp(item.candidate.candidateNumber, 40) || 'EXP-UNASSIGNED',
        recipientEmail: clamp(params.recipientEmail, 160),
        emailTemplateId: clamp(params.emailTemplateId, 128),
        emailSubject: clamp(item.emailSubject, 240) || `Candidate Submission — ${params.job.title}`,
        emailBody: clamp(item.emailBody, 6000) || 'Please find candidate submission attached.',
        attachedDocType: item.attachedDocType,
        attachedDocName: clamp(item.attachedDocName, 200),
        attachedDocUrl: clamp(item.attachedDocUrl, 400),
        status: 'Submitted',
        submittedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.update(doc(db, 'candidates', item.candidate.id), {
        stage: 'Submitted',
        assignedJobId: params.job.id,
        assignedClientName: clamp(params.job.clientName, 120),
        updatedAt: serverTimestamp(),
      });

      const actId = generateRecordId('act');
      const docLabel =
        item.attachedDocType === 'candidate_summary' ? 'Candidate Summary' : 'Formatted Resume';
      batch.set(doc(db, 'activities', actId), {
        ownerId: params.ownerId,
        entityType: 'Submission',
        entityId: subId,
        entityName: clamp(`${item.candidate.fullName} → ${params.job.title}`, 140),
        actionType: 'Candidate Submitted',
        summary: clamp(
          `Submitted ${item.candidate.candidateNumber} to ${params.job.clientName} (${params.job.jobType}) with ${docLabel}`,
          500
        ),
        createdAt: serverTimestamp(),
      });
    }

    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'submissions-batch');
    }
  }

  return submissionIds;
}

export async function updateSubmissionStatus(
  submissionId: string,
  status: SubmissionStatus
): Promise<void> {
  try {
    await updateDoc(doc(db, 'submissions', submissionId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `submissions/${submissionId}`);
  }
}

export async function seedSampleAgencyData(ownerId: string): Promise<void> {
  const cli1 = generateRecordId('cli');
  const cli2 = generateRecordId('cli');
  const cli3 = generateRecordId('cli');
  const job1 = generateRecordId('job');
  const job2 = generateRecordId('job');
  const cand1 = generateRecordId('cand');
  const cand2 = generateRecordId('cand');
  const cand3 = generateRecordId('cand');

  const today = new Date();
  const nextWeek = new Date(today.getTime() + 5 * 86400000).toISOString().slice(0, 10);
  const twoDays = new Date(today.getTime() + 2 * 86400000).toISOString().slice(0, 10);

  // Single atomic batch for the entire sample workspace (uses existsAfter/getAfter in security rules)
  const batch = writeBatch(db);
  batch.set(doc(db, 'clients', cli1), {
    ownerId,
    companyName: 'Aegis Payments SA',
    relationshipType: 'Customer',
    pipelineStage: 'Retained',
    industry: 'FinTech & Payments',
    website: 'https://aegispayments.example.co.za',
    location: 'Sandton, Gauteng',
    primaryContactName: 'Thabo Mokoena',
    primaryContactTitle: 'VP of Engineering',
    primaryContactEmail: 'thabo@aegispayments.example.co.za',
    primaryContactPhone: '+27 11 555 0182',
    estimatedDealValue: 185000,
    feeTerms: '20% Retained',
    nextFollowUp: nextWeek,
    notes: 'Scaling core platform engineering & payment settlement microservices in Johannesburg.',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'clients', cli2), {
    ownerId,
    companyName: 'CapeGrid Energy Tech',
    relationshipType: 'Customer',
    pipelineStage: 'Active Client',
    industry: 'CleanTech & IoT',
    website: 'https://capegrid.example.co.za',
    location: 'Claremont, Cape Town',
    primaryContactName: 'Annelize van der Merwe',
    primaryContactTitle: 'Head of People',
    primaryContactEmail: 'annelize@capegrid.example.co.za',
    primaryContactPhone: '+27 21 555 0149',
    estimatedDealValue: 140000,
    feeTerms: '18% Contingent',
    nextFollowUp: twoDays,
    notes: 'Hiring Senior Data & Embedded Systems Engineers in Western Cape.',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'clients', cli3), {
    ownerId,
    companyName: 'Kestrel BioCompute',
    relationshipType: 'Lead',
    pipelineStage: 'Proposal Sent',
    industry: 'HealthTech & AI',
    website: 'https://kestrelbio.example.co.za',
    location: 'Rosebank, Johannesburg',
    primaryContactName: 'Dr. Priya Nair',
    primaryContactTitle: 'Co-Founder & CTO',
    primaryContactEmail: 'priya@kestrelbio.example.co.za',
    primaryContactPhone: '+27 10 555 0193',
    estimatedDealValue: 165000,
    feeTerms: '20% Proposed Retainer',
    nextFollowUp: twoDays,
    notes: 'Prospective lead open to speculative ML Infrastructure candidate profiles.',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  for (const tpl of DEFAULT_EMAIL_TEMPLATES) {
    const tplId = generateRecordId('tpl');
    batch.set(doc(db, 'emailTemplates', tplId), {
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

  batch.set(doc(db, 'jobs', job1), {
    ownerId,
    title: 'Senior Distributed Systems Engineer',
    jobType: 'Live Job',
    clientId: cli1,
    clientName: 'Aegis Payments SA',
    department: 'Core Settlement',
    location: 'Sandton / Hybrid',
    employmentType: 'Full-Time',
    compensationRange: 'R 95,000 – R 115,000 / month',
    feePercentage: 20,
    status: 'Interviewing',
    priority: 'Urgent',
    description: 'Build high-throughput real-time payment rails in Go, PostgreSQL, and Kubernetes.',
    requiredSkills: ['Go', 'Distributed Systems', 'PostgreSQL', 'Kubernetes', 'Kafka'],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'jobs', job2), {
    ownerId,
    title: 'Principal ML Infrastructure Engineer',
    jobType: 'Lead',
    clientId: cli3,
    clientName: 'Kestrel BioCompute',
    department: 'AI Platform',
    location: 'Rosebank, Johannesburg',
    employmentType: 'Retained Search',
    compensationRange: 'R 110,000 – R 135,000 / month',
    feePercentage: 20,
    status: 'Open',
    priority: 'High',
    description: 'Speculative lead role for GPU orchestration and bioinformatics ML pipelines.',
    requiredSkills: ['Python', 'PyTorch', 'Kubernetes', 'Terraform', 'AWS'],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'candidates', cand1), {
    ownerId,
    candidateNumber: 'EXP-10421',
    fullName: 'Sipho Ndlovu',
    currentTitle: 'Senior Backend & Systems Engineer',
    email: 'sipho.ndlovu@example.co.za',
    whatsappPhone: '+27 82 555 0184',
    secondPhone: '+27 11 555 0199',
    linkedinUrl: 'https://linkedin.com/in/sipho-ndlovu-demo',
    githubUrl: 'https://github.com/sndlovu-demo',
    portfolioUrl: '',
    suburb: 'Morningside',
    city: 'Sandton',
    state: 'Gauteng',
    location: 'Morningside, Sandton, Gauteng',
    citizenship: 'South African',
    passportNumber: '',
    idNumber: '9004125123084',
    dateOfBirth: '1990-04-12',
    noticePeriod: '30 Days',
    currentSalary: 92000,
    salaryFrequency: 'Per Month',
    desiredCompensation: 'R 105,000 / month',
    yearsExperience: 8,
    summary:
      'Distributed systems architect with 8 years building low-latency financial ledgers, Go microservices, and fault-tolerant Kafka pipelines.',
    speculativePitch:
      'Seasoned distributed systems engineer with 8+ years architecting high-volume payment processing engines and resilient cloud infrastructure across regulated financial institutions.',
    skills: ['Go', 'Distributed Systems', 'PostgreSQL', 'Kafka', 'Kubernetes', 'gRPC', 'Terraform'],
    workHistory: [
      {
        company: 'Horizon Clearing Bank',
        role: 'Senior Distributed Systems Engineer',
        period: '2022 – Present',
        industry: 'Retail & Commercial Banking',
        highlights:
          'Led migration of core settlement pipeline to Go and Kafka, cutting p99 latency from 140ms to 19ms.\nDesigned idempotent double-entry ledger schema supporting 18k TPS.',
        anonymizedSummary:
          'Led migration of core financial settlement platform to Go and event streaming architecture, reducing tail latency by 86%.\nEngineered idempotent double-entry ledger schemas sustaining 18,000 transactions per second.',
      },
      {
        company: 'Vula Cloud Systems',
        role: 'Backend Engineer',
        period: '2018 – 2022',
        industry: 'Enterprise Cloud SaaS',
        highlights: 'Built multi-tenant control plane APIs in Go and PostgreSQL across 4 regions.',
        anonymizedSummary:
          'Built multi-tenant enterprise control plane APIs in Go and PostgreSQL across four geographic cloud regions.',
      },
    ],
    education: [
      {
        institution: 'University of the Witwatersrand',
        degree: 'B.Sc. (Hons) Computer Science',
        year: '2017',
      },
    ],
    certifications: ['CKA (Certified Kubernetes Administrator)'],
    languages: ['English', 'isiZulu'],
    sourceFileName: 'Sipho_Ndlovu_CV.pdf',
    stage: 'Screening',
    assignedJobId: job1,
    assignedClientName: 'Aegis Payments SA',
    recruiterNotes: 'Strong architecture fit for Aegis Payments; 30 days notice confirmed.',
    formattedResumeDoc: { ...EMPTY_DOC_REF },
    candidateSummaryDoc: { ...EMPTY_DOC_REF },
    candidateType: 'Unqualified',
    cvParsed: true,
    formattedResumeGenerated: false,
    candidateSummaryGenerated: false,
    attachments: [],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'candidates', cand2), {
    ownerId,
    candidateNumber: 'EXP-10422',
    fullName: 'Chloé Vermeulen',
    currentTitle: 'Principal ML Infrastructure Engineer',
    email: 'chloe.vermeulen@example.co.za',
    whatsappPhone: '+27 83 555 0412',
    secondPhone: '',
    linkedinUrl: 'https://linkedin.com/in/chloe-vermeulen-demo',
    githubUrl: 'https://github.com/cvermeulen-demo',
    portfolioUrl: '',
    suburb: 'Newlands',
    city: 'Cape Town',
    state: 'Western Cape',
    location: 'Newlands, Cape Town, Western Cape',
    citizenship: 'South African',
    passportNumber: '',
    idNumber: '8909220234081',
    dateOfBirth: '1989-09-22',
    noticePeriod: '1 Calendar Month',
    currentSalary: 108000,
    salaryFrequency: 'Per Month',
    desiredCompensation: 'R 125,000 / month',
    yearsExperience: 9,
    summary:
      'ML platform architect experienced in multi-node PyTorch training clusters, Kubernetes GPU scheduling, and AWS MLOps.',
    speculativePitch:
      'Principal machine learning infrastructure lead with 9 years scaling GPU compute clusters, automated model registries, and production MLOps platforms.',
    skills: ['Python', 'PyTorch', 'Kubernetes', 'Terraform', 'AWS', 'CUDA', 'Go'],
    workHistory: [
      {
        company: 'Helix Analytics Group',
        role: 'Staff ML Infrastructure Engineer',
        period: '2020 – Present',
        industry: 'Applied AI & Data Platforms',
        highlights:
          'Cut GPU cluster idle costs by 34% via custom Kubernetes gang-scheduling and spot orchestration.\nBuilt self-serve model registry serving 45 data scientists.',
        anonymizedSummary:
          'Reduced cloud GPU infrastructure spend by 34% through automated Kubernetes scheduling and spot capacity orchestration.\nDelivered internal model lifecycle platform supporting 45 applied research scientists.',
      },
    ],
    education: [
      {
        institution: 'University of Cape Town',
        degree: 'M.Sc. Computer Science',
        year: '2016',
      },
    ],
    certifications: ['AWS Solutions Architect Professional'],
    languages: ['English', 'Afrikaans'],
    sourceFileName: 'Chloe_Vermeulen_CV.pdf',
    stage: 'Screening',
    assignedJobId: '',
    assignedClientName: '',
    recruiterNotes: 'Strong speculative candidate to pitch to Kestrel BioCompute.',
    formattedResumeDoc: { ...EMPTY_DOC_REF },
    candidateSummaryDoc: { ...EMPTY_DOC_REF },
    candidateType: 'Unqualified',
    cvParsed: true,
    formattedResumeGenerated: false,
    candidateSummaryGenerated: false,
    attachments: [],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'candidates', cand3), {
    ownerId,
    candidateNumber: 'EXP-10423',
    fullName: 'Daniel Okafor',
    currentTitle: 'Contract Cloud & DevOps Architect',
    email: 'daniel.okafor@example.com',
    whatsappPhone: '+27 79 555 0731',
    secondPhone: '',
    linkedinUrl: 'https://linkedin.com/in/daniel-okafor-demo',
    githubUrl: 'https://github.com/dokafor-demo',
    portfolioUrl: '',
    suburb: 'Bryanston',
    city: 'Johannesburg',
    state: 'Gauteng',
    location: 'Bryanston, Johannesburg, Gauteng',
    citizenship: 'Nigerian (Critical Skills Visa)',
    passportNumber: 'A09482711',
    idNumber: '',
    dateOfBirth: '1992-07-18',
    noticePeriod: 'Immediately Available',
    currentSalary: 850,
    salaryFrequency: 'Per Hour',
    desiredCompensation: 'R 950 / hour',
    yearsExperience: 7,
    summary:
      'Independent Kubernetes, Terraform, and Go platform contractor immediately available for enterprise cloud modernization.',
    speculativePitch:
      'Immediately available cloud infrastructure contractor with 7 years building secure multi-cluster Kubernetes platforms and CI/CD automation.',
    skills: ['Kubernetes', 'Terraform', 'AWS', 'Go', 'PostgreSQL', 'Docker'],
    workHistory: [
      {
        company: 'Stratos Telecoms',
        role: 'Lead DevOps Consultant',
        period: '2021 – 2026',
        industry: 'Telecommunications',
        highlights: 'Automated zero-downtime EKS upgrades and GitOps deployment pipelines.',
        anonymizedSummary:
          'Architected zero-downtime Kubernetes upgrades and GitOps delivery pipelines for a national telecommunications operator.',
      },
    ],
    education: [
      {
        institution: 'University of Lagos',
        degree: 'B.Sc. Systems Engineering',
        year: '2016',
      },
    ],
    certifications: ['HashiCorp Certified Terraform Associate'],
    languages: ['English'],
    sourceFileName: 'Daniel_Okafor_Contractor_CV.docx',
    stage: 'Sourced',
    assignedJobId: '',
    assignedClientName: '',
    recruiterNotes: 'Contractor billing R850/hr, SA Critical Skills work visa valid through 2028.',
    formattedResumeDoc: { ...EMPTY_DOC_REF },
    candidateSummaryDoc: { ...EMPTY_DOC_REF },
    candidateType: 'Unqualified',
    cvParsed: true,
    formattedResumeGenerated: false,
    candidateSummaryGenerated: false,
    attachments: [],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const act1 = generateRecordId('act');
  batch.set(doc(db, 'activities', act1), {
    ownerId,
    entityType: 'Client',
    entityId: cli3,
    entityName: 'Kestrel BioCompute',
    actionType: 'Client Call',
    summary: 'Loaded sample Expertism SA agency dataset (3 accounts, 1 Live Job, 1 Lead, 3 candidates)',
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'batch-seed');
  }
}

// ==========================================
// Paginated Queries & Server-Side Aggregates
// ==========================================
export const DEFAULT_PAGE_SIZE = 25;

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
  customersCount: number;
  leadsCount: number;
  totalBookValue: number;
  leadPipelineValue: number;
  totalContacts: number;
  totalSubmissions: number;
}

export async function fetchWorkspaceMetrics(ownerId: string): Promise<WorkspaceMetrics> {
  try {
    // Single-field ownerId counts never require composite indexes and always succeed on new projects.
    const [
      candTotalSnap,
      jobTotalSnap,
      clientTotalSnap,
      contactsTotalSnap,
      submissionsTotalSnap,
    ] = await Promise.all([
      getCountFromServer(query(collection(db, 'candidates'), where('ownerId', '==', ownerId))),
      getCountFromServer(query(collection(db, 'jobs'), where('ownerId', '==', ownerId))),
      getCountFromServer(query(collection(db, 'clients'), where('ownerId', '==', ownerId))),
      getCountFromServer(query(collection(db, 'contacts'), where('ownerId', '==', ownerId))),
      getCountFromServer(query(collection(db, 'submissions'), where('ownerId', '==', ownerId))),
    ]);

    const totalCandidates = candTotalSnap.data().count;
    const totalJobs = jobTotalSnap.data().count;
    const totalClients = clientTotalSnap.data().count;
    const totalContacts = contactsTotalSnap.data().count;
    const totalSubmissions = submissionsTotalSnap.data().count;

    try {
      const [
        candSourcedSnap,
        candScreeningSnap,
        candSubmittedSnap,
        candInterviewingSnap,
        candOfferSnap,
        candPlacedSnap,
        candArchivedSnap,
        jobLiveSnap,
        jobLeadSnap,
        jobOpenSnap,
        jobInterviewSnap,
        jobOfferSnap,
        clientAllAggSnap,
        clientInactiveAggSnap,
        clientLeadAggSnap,
      ] = await Promise.all([
        getCountFromServer(
          query(collection(db, 'candidates'), where('ownerId', '==', ownerId), where('stage', '==', 'Sourced'))
        ),
        getCountFromServer(
          query(collection(db, 'candidates'), where('ownerId', '==', ownerId), where('stage', '==', 'Screening'))
        ),
        getCountFromServer(
          query(collection(db, 'candidates'), where('ownerId', '==', ownerId), where('stage', '==', 'Submitted'))
        ),
        getCountFromServer(
          query(collection(db, 'candidates'), where('ownerId', '==', ownerId), where('stage', '==', 'Interviewing'))
        ),
        getCountFromServer(
          query(collection(db, 'candidates'), where('ownerId', '==', ownerId), where('stage', '==', 'Offer'))
        ),
        getCountFromServer(
          query(collection(db, 'candidates'), where('ownerId', '==', ownerId), where('stage', '==', 'Placed'))
        ),
        getCountFromServer(
          query(collection(db, 'candidates'), where('ownerId', '==', ownerId), where('stage', '==', 'Archived'))
        ),
        getCountFromServer(
          query(collection(db, 'jobs'), where('ownerId', '==', ownerId), where('jobType', '==', 'Live Job'))
        ),
        getCountFromServer(
          query(collection(db, 'jobs'), where('ownerId', '==', ownerId), where('jobType', '==', 'Lead'))
        ),
        getCountFromServer(
          query(collection(db, 'jobs'), where('ownerId', '==', ownerId), where('status', '==', 'Open'))
        ),
        getCountFromServer(
          query(collection(db, 'jobs'), where('ownerId', '==', ownerId), where('status', '==', 'Interviewing'))
        ),
        getCountFromServer(
          query(collection(db, 'jobs'), where('ownerId', '==', ownerId), where('status', '==', 'Offer Pending'))
        ),
        getAggregateFromServer(query(collection(db, 'clients'), where('ownerId', '==', ownerId)), {
          totalValue: sum('estimatedDealValue'),
        }),
        getAggregateFromServer(
          query(collection(db, 'clients'), where('ownerId', '==', ownerId), where('pipelineStage', '==', 'Inactive')),
          { inactiveValue: sum('estimatedDealValue') }
        ),
        getAggregateFromServer(
          query(collection(db, 'clients'), where('ownerId', '==', ownerId), where('relationshipType', '==', 'Lead')),
          { leadCount: count(), leadValue: sum('estimatedDealValue') }
        ),
      ]);

      const archivedCount = candArchivedSnap.data().count;
      const activeCandidates = Math.max(0, totalCandidates - archivedCount);
      const stageCounts: Record<CandidateStage, number> = {
        Sourced: candSourcedSnap.data().count,
        Screening: candScreeningSnap.data().count,
        Submitted: candSubmittedSnap.data().count,
        Interviewing: candInterviewingSnap.data().count,
        Offer: candOfferSnap.data().count,
        Placed: candPlacedSnap.data().count,
        Archived: archivedCount,
      };
      const leadsCount = clientLeadAggSnap.data().leadCount;
      const totalBookValue = Math.max(
        0,
        Number(clientAllAggSnap.data().totalValue || 0) -
          Number(clientInactiveAggSnap.data().inactiveValue || 0)
      );

      return {
        totalCandidates,
        activeCandidates,
        stageCounts,
        totalJobs,
        openJobs: jobOpenSnap.data().count + jobInterviewSnap.data().count + jobOfferSnap.data().count,
        liveJobs: jobLiveSnap.data().count,
        leadJobs: jobLeadSnap.data().count,
        totalClients,
        customersCount: Math.max(0, totalClients - leadsCount),
        leadsCount,
        totalBookValue,
        leadPipelineValue: Number(clientLeadAggSnap.data().leadValue || 0),
        totalContacts,
        totalSubmissions,
      };
    } catch (aggError) {
      if (!isMissingIndexError(aggError)) {
        throw aggError;
      }

      // Composite indexes not deployed yet on this Firebase project: fall back to bounded single-field queries.
      const [candDocsSnap, jobDocsSnap, clientDocsSnap] = await Promise.all([
        getDocs(query(collection(db, 'candidates'), where('ownerId', '==', ownerId), limit(500))),
        getDocs(query(collection(db, 'jobs'), where('ownerId', '==', ownerId), limit(500))),
        getDocs(query(collection(db, 'clients'), where('ownerId', '==', ownerId), limit(500))),
      ]);

      const stageCounts: Record<CandidateStage, number> = {
        Sourced: 0,
        Screening: 0,
        Submitted: 0,
        Interviewing: 0,
        Offer: 0,
        Placed: 0,
        Archived: 0,
      };
      for (const d of candDocsSnap.docs) {
        const rawStage = String(d.data()?.stage || 'Sourced');
        const stage = (rawStage === 'Client Submitted' ? 'Submitted' : rawStage) as CandidateStage;
        if (stage in stageCounts) {
          stageCounts[stage] += 1;
        }
      }

      let liveJobs = 0;
      let leadJobs = 0;
      let openJobs = 0;
      for (const d of jobDocsSnap.docs) {
        const data = d.data();
        if (data?.jobType === 'Lead') {
          leadJobs += 1;
        } else {
          liveJobs += 1;
        }
        if (data?.status === 'Open' || data?.status === 'Interviewing' || data?.status === 'Offer Pending') {
          openJobs += 1;
        }
      }

      let leadsCount = 0;
      let totalBookValue = 0;
      let leadPipelineValue = 0;
      for (const d of clientDocsSnap.docs) {
        const data = d.data();
        const dealValue = Math.max(0, Number(data?.estimatedDealValue) || 0);
        if (data?.relationshipType === 'Lead') {
          leadsCount += 1;
          leadPipelineValue += dealValue;
        }
        if (data?.pipelineStage !== 'Inactive') {
          totalBookValue += dealValue;
        }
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
        customersCount: Math.max(0, totalClients - leadsCount),
        leadsCount,
        totalBookValue,
        leadPipelineValue,
        totalContacts,
        totalSubmissions,
      };
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'workspace-metrics');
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
    constraints.push(where('stage', '==', options.stageFilter));
  }
  constraints.push(orderBy('updatedAt', 'desc'), orderBy(documentId()));
  if (options?.cursor) {
    constraints.push(startAfter(options.cursor));
  }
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
          .filter((c) => !options?.stageFilter || options.stageFilter === 'All' || c.stage === options.stageFilter)
          .sort(
            (a, b) =>
              timestampToMillis(b.updatedAt) - timestampToMillis(a.updatedAt) ||
              a.id.localeCompare(b.id)
          );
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
    constraints.push(where('jobType', '==', options.jobTypeFilter));
  }
  constraints.push(orderBy('updatedAt', 'desc'), orderBy(documentId()));
  if (options?.cursor) {
    constraints.push(startAfter(options.cursor));
  }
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
            if (options?.statusFilter && options.statusFilter !== 'All' && j.status !== options.statusFilter) {
              return false;
            }
            if (options?.jobTypeFilter && options.jobTypeFilter !== 'All' && j.jobType !== options.jobTypeFilter) {
              return false;
            }
            return true;
          })
          .sort(
            (a, b) =>
              timestampToMillis(b.updatedAt) - timestampToMillis(a.updatedAt) ||
              a.id.localeCompare(b.id)
          );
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
    relationshipTypeFilter?: ClientRelationshipType | 'All';
  }
): Promise<PaginatedResult<Client>> {
  const pageSize = options?.pageSize ?? DEFAULT_PAGE_SIZE;
  const constraints: QueryConstraint[] = [where('ownerId', '==', ownerId)];
  if (options?.relationshipTypeFilter && options.relationshipTypeFilter !== 'All') {
    constraints.push(where('relationshipType', '==', options.relationshipTypeFilter));
  }
  constraints.push(orderBy('updatedAt', 'desc'), orderBy(documentId()));
  if (options?.cursor) {
    constraints.push(startAfter(options.cursor));
  }
  constraints.push(limit(pageSize + 1));

  try {
    const snap = await getDocs(query(collection(db, 'clients'), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const pageDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    return {
      items: pageDocs.map((d) => ({ id: d.id, ...(d.data() as Omit<Client, 'id'>) })),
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
            return { id: d.id, ...(d.data() as Omit<Client, 'id'>) };
          })
          .filter(
            (c) =>
              !options?.relationshipTypeFilter ||
              options.relationshipTypeFilter === 'All' ||
              c.relationshipType === options.relationshipTypeFilter
          )
          .sort(
            (a, b) =>
              timestampToMillis(b.updatedAt) - timestampToMillis(a.updatedAt) ||
              a.id.localeCompare(b.id)
          );
        return sliceFallbackPage(items, docsById, pageSize, options?.cursor);
      } catch (fallbackErr) {
        handleFirestoreError(fallbackErr, OperationType.LIST, 'clients');
      }
    }
    handleFirestoreError(error, OperationType.LIST, 'clients');
  }
}

export async function fetchContactsPage(
  ownerId: string,
  options?: {
    pageSize?: number;
    cursor?: QueryDocumentSnapshot<DocumentData> | null;
    clientIdFilter?: string;
  }
): Promise<PaginatedResult<Contact>> {
  const pageSize = options?.pageSize ?? DEFAULT_PAGE_SIZE;
  const constraints: QueryConstraint[] = [where('ownerId', '==', ownerId)];
  if (options?.clientIdFilter && options.clientIdFilter !== 'All') {
    constraints.push(where('clientId', '==', options.clientIdFilter));
  }
  constraints.push(orderBy('fullName', 'asc'), orderBy(documentId()));
  if (options?.cursor) {
    constraints.push(startAfter(options.cursor));
  }
  constraints.push(limit(pageSize + 1));

  try {
    const snap = await getDocs(query(collection(db, 'contacts'), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const pageDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    return {
      items: pageDocs.map((d) => normalizeContactRecord(d.id, d.data() as Record<string, unknown>)),
      lastDoc: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : options?.cursor ?? null,
      hasMore,
    };
  } catch (error) {
    if (isMissingIndexError(error)) {
      try {
        const snap = await getDocs(
          query(collection(db, 'contacts'), where('ownerId', '==', ownerId), limit(500))
        );
        const docsById = new Map<string, QueryDocumentSnapshot<DocumentData>>();
        const items = snap.docs
          .map((d) => {
            docsById.set(d.id, d);
            return normalizeContactRecord(d.id, d.data() as Record<string, unknown>);
          })
          .filter(
            (cnt) =>
              !options?.clientIdFilter ||
              options.clientIdFilter === 'All' ||
              cnt.clientId === options.clientIdFilter
          )
          .sort((a, b) => a.fullName.localeCompare(b.fullName) || a.id.localeCompare(b.id));
        return sliceFallbackPage(items, docsById, pageSize, options?.cursor);
      } catch (fallbackErr) {
        handleFirestoreError(fallbackErr, OperationType.LIST, 'contacts');
      }
    }
    handleFirestoreError(error, OperationType.LIST, 'contacts');
  }
}

export async function fetchSubmissionsPage(
  ownerId: string,
  options?: {
    pageSize?: number;
    cursor?: QueryDocumentSnapshot<DocumentData> | null;
  }
): Promise<PaginatedResult<Submission>> {
  const pageSize = options?.pageSize ?? DEFAULT_PAGE_SIZE;
  const constraints: QueryConstraint[] = [
    where('ownerId', '==', ownerId),
    orderBy('submittedAt', 'desc'),
    orderBy(documentId()),
  ];
  if (options?.cursor) {
    constraints.push(startAfter(options.cursor));
  }
  constraints.push(limit(pageSize + 1));

  try {
    const snap = await getDocs(query(collection(db, 'submissions'), ...constraints));
    const hasMore = snap.docs.length > pageSize;
    const pageDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    return {
      items: pageDocs.map((d) => ({ id: d.id, ...(d.data() as Omit<Submission, 'id'>) })),
      lastDoc: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : options?.cursor ?? null,
      hasMore,
    };
  } catch (error) {
    if (isMissingIndexError(error)) {
      try {
        const snap = await getDocs(
          query(collection(db, 'submissions'), where('ownerId', '==', ownerId), limit(500))
        );
        const docsById = new Map<string, QueryDocumentSnapshot<DocumentData>>();
        const items = snap.docs
          .map((d) => {
            docsById.set(d.id, d);
            return { id: d.id, ...(d.data() as Omit<Submission, 'id'>) };
          })
          .sort(
            (a, b) =>
              timestampToMillis(b.submittedAt) - timestampToMillis(a.submittedAt) ||
              a.id.localeCompare(b.id)
          );
        return sliceFallbackPage(items, docsById, pageSize, options?.cursor);
      } catch (fallbackErr) {
        handleFirestoreError(fallbackErr, OperationType.LIST, 'submissions');
      }
    }
    handleFirestoreError(error, OperationType.LIST, 'submissions');
  }
}

export async function fetchRecentActivities(ownerId: string, maxItems = 20): Promise<Activity[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'activities'),
        where('ownerId', '==', ownerId),
        orderBy('createdAt', 'desc'),
        orderBy(documentId()),
        limit(maxItems)
      )
    );
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Activity, 'id'>) }));
  } catch (error) {
    if (isMissingIndexError(error)) {
      try {
        const snap = await getDocs(
          query(collection(db, 'activities'), where('ownerId', '==', ownerId), limit(150))
        );
        return snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Activity, 'id'>) }))
          .sort(
            (a, b) =>
              timestampToMillis(b.createdAt) - timestampToMillis(a.createdAt) ||
              a.id.localeCompare(b.id)
          )
          .slice(0, maxItems);
      } catch (fallbackErr) {
        handleFirestoreError(fallbackErr, OperationType.LIST, 'activities');
      }
    }
    handleFirestoreError(error, OperationType.LIST, 'activities');
  }
}

export async function fetchUpcomingFollowUps(ownerId: string, maxItems = 5): Promise<Client[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'clients'),
        where('ownerId', '==', ownerId),
        where('nextFollowUp', '>', ''),
        orderBy('nextFollowUp', 'asc'),
        orderBy(documentId()),
        limit(12)
      )
    );
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Client, 'id'>) }))
      .filter((c) => c.pipelineStage !== 'Inactive')
      .slice(0, maxItems);
  } catch (error) {
    if (isMissingIndexError(error)) {
      try {
        const snap = await getDocs(
          query(collection(db, 'clients'), where('ownerId', '==', ownerId), limit(250))
        );
        return snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Client, 'id'>) }))
          .filter((c) => Boolean(c.nextFollowUp) && c.pipelineStage !== 'Inactive')
          .sort((a, b) => a.nextFollowUp.localeCompare(b.nextFollowUp) || a.id.localeCompare(b.id))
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

