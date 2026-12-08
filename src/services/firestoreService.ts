import {
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  type ActivityActionType,
  type ActivityEntityType,
  type Candidate,
  type CandidateDocRef,
  type CandidateDocumentSlot,
  type CandidateStage,
  type Client,
  type ClientPipelineStage,
  type ClientRelationshipType,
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
  type SubmissionStatus,
} from '../types';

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

  return {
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
    sourceFileName: typeof raw.sourceFileName === 'string' ? raw.sourceFileName : '',
    stage,
    assignedJobId: typeof raw.assignedJobId === 'string' ? raw.assignedJobId : '',
    assignedClientName: typeof raw.assignedClientName === 'string' ? raw.assignedClientName : '',
    recruiterNotes: typeof raw.recruiterNotes === 'string' ? raw.recruiterNotes : '',
    formattedResumeDoc: normalizeDocRef(raw.formattedResumeDoc),
    candidateSummaryDoc: normalizeDocRef(raw.candidateSummaryDoc),
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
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

function buildSanitizedCandidatePayload(ownerId: string, data: CandidateInput) {
  const suburb = clamp(data.suburb, 120);
  const city = clamp(data.city, 120);
  const state = clamp(data.state, 120);
  const location = clamp(data.location, FIELD_LIMITS.locationMax) || [suburb, city, state].filter(Boolean).join(', ');
  const isSouthAfrican = (data.citizenship || '').toLowerCase().includes('south africa');

  return {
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
    noticePeriod: (NOTICE_PERIOD_OPTIONS as readonly string[]).includes(data.noticePeriod)
      ? data.noticePeriod
      : '',
    currentSalary: Math.max(0, Math.min(100000000, Math.round(Number(data.currentSalary) || 0))),
    salaryFrequency:
      data.salaryFrequency === 'Per Month' || data.salaryFrequency === 'Per Hour'
        ? data.salaryFrequency
        : '',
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
    sourceFileName: clamp(data.sourceFileName, 200),
    stage: data.stage || 'Sourced',
    assignedJobId: clamp(data.assignedJobId, FIELD_LIMITS.idMax),
    assignedClientName: clamp(data.assignedClientName, FIELD_LIMITS.nameMax),
    recruiterNotes: clamp(data.recruiterNotes, FIELD_LIMITS.notesMax),
    formattedResumeDoc: normalizeDocRef(data.formattedResumeDoc),
    candidateSummaryDoc: normalizeDocRef(data.candidateSummaryDoc),
  };
}

export async function createCandidateRecord(ownerId: string, data: CandidateInput): Promise<string> {
  const candidateId = generateRecordId('cand');
  const payload = buildSanitizedCandidatePayload(ownerId, data);
  try {
    await setDoc(doc(db, 'candidates', candidateId), {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logActivity({
      ownerId,
      entityType: 'Candidate',
      entityId: candidateId,
      entityName: payload.fullName,
      actionType: payload.sourceFileName ? 'CV Parsed' : 'Note Logged',
      summary: payload.sourceFileName
        ? `Added ${payload.fullName} (${payload.candidateNumber}) via CV "${payload.sourceFileName}"`
        : `Added candidate profile ${payload.candidateNumber} for ${payload.fullName}`,
    });
    return candidateId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `candidates/${candidateId}`);
  }
}

export async function updateCandidateRecord(
  ownerId: string,
  candidateId: string,
  data: CandidateInput
): Promise<void> {
  const payload = buildSanitizedCandidatePayload(ownerId, data);
  const { ownerId: _ignoreOwner, ...updatable } = payload;
  try {
    await updateDoc(doc(db, 'candidates', candidateId), {
      ...updatable,
      updatedAt: serverTimestamp(),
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
  assignedJobId: string;
  assignedClientName: string;
}): Promise<void> {
  try {
    await updateDoc(doc(db, 'candidates', params.candidateId), {
      stage: params.stage,
      assignedJobId: clamp(params.assignedJobId, FIELD_LIMITS.idMax),
      assignedClientName: clamp(params.assignedClientName, FIELD_LIMITS.nameMax),
      updatedAt: serverTimestamp(),
    });
    await logActivity({
      ownerId: params.ownerId,
      entityType: 'Candidate',
      entityId: params.candidateId,
      entityName: params.candidateName,
      actionType: 'Stage Updated',
      summary: `Moved ${params.candidateName} to ${params.stage}${params.assignedClientName ? ` (${params.assignedClientName})` : ''}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `candidates/${params.candidateId}`);
  }
}

export async function updateCandidateDocumentSlot(params: {
  ownerId: string;
  candidateId: string;
  candidateName: string;
  slot: CandidateDocumentSlot;
  docRef: CandidateDocRef;
}): Promise<void> {
  const fieldKey = params.slot === 'formatted_resume' ? 'formattedResumeDoc' : 'candidateSummaryDoc';
  const label = params.slot === 'formatted_resume' ? 'Formatted Resume' : 'Candidate Summary';
  const cleanRef = normalizeDocRef(params.docRef);
  try {
    await updateDoc(doc(db, 'candidates', params.candidateId), {
      [fieldKey]: cleanRef,
      updatedAt: serverTimestamp(),
    });
    await logActivity({
      ownerId: params.ownerId,
      entityType: 'Candidate',
      entityId: params.candidateId,
      entityName: params.candidateName,
      actionType: 'Document Uploaded',
      summary: cleanRef.fileName
        ? `Uploaded ${label} PDF "${cleanRef.fileName}" for ${params.candidateName}`
        : `Cleared ${label} PDF for ${params.candidateName}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `candidates/${params.candidateId}`);
  }
}

export async function deleteCandidateRecord(candidateId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'candidates', candidateId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `candidates/${candidateId}`);
  }
}

export type JobInput = Omit<Job, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>;

function buildSanitizedJobPayload(ownerId: string, data: JobInput) {
  return {
    ownerId,
    title: clamp(data.title, FIELD_LIMITS.titleMax) || 'Untitled Role',
    jobType: (data.jobType === 'Lead' ? 'Lead' : 'Live Job') as JobType,
    clientId: clamp(data.clientId, FIELD_LIMITS.idMax),
    clientName: clamp(data.clientName, FIELD_LIMITS.nameMax) || 'Client Account',
    department: clamp(data.department, 80),
    location: clamp(data.location, FIELD_LIMITS.locationMax),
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
  try {
    await setDoc(doc(db, 'jobs', jobId), {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logActivity({
      ownerId,
      entityType: 'Job',
      entityId: jobId,
      entityName: payload.title,
      actionType: 'Job Created',
      summary: `Created ${payload.jobType} "${payload.title}" linked to ${payload.clientName}`,
    });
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

function buildSanitizedClientPayload(ownerId: string, data: ClientInput) {
  return {
    ownerId,
    companyName: clamp(data.companyName, FIELD_LIMITS.companyMax) || 'Unnamed Account',
    relationshipType: data.relationshipType || 'Lead',
    pipelineStage: data.pipelineStage || 'New Lead',
    industry: clamp(data.industry, 100),
    website: clamp(data.website, 250),
    location: clamp(data.location, FIELD_LIMITS.locationMax),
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
  try {
    await setDoc(doc(db, 'clients', clientId), {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await logActivity({
      ownerId,
      entityType: 'Client',
      entityId: clientId,
      entityName: payload.companyName,
      actionType: 'Client Call',
      summary: `Added ${payload.relationshipType.toLowerCase()} "${payload.companyName}" (${payload.pipelineStage})`,
    });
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
  try {
    await updateDoc(doc(db, 'clients', params.clientId), {
      relationshipType: params.relationshipType,
      pipelineStage: params.pipelineStage,
      nextFollowUp: clamp(params.nextFollowUp, 40),
      updatedAt: serverTimestamp(),
    });
    await logActivity({
      ownerId: params.ownerId,
      entityType: 'Client',
      entityId: params.clientId,
      entityName: params.companyName,
      actionType: params.isConversion ? 'Lead Converted' : 'Stage Updated',
      summary: params.isConversion
        ? `Converted prospective lead "${params.companyName}" to Active Customer`
        : `Updated "${params.companyName}" to ${params.pipelineStage}`,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `clients/${params.clientId}`);
  }
}

export async function deleteClientRecord(clientId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'clients', clientId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `clients/${clientId}`);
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
  const batch = writeBatch(db);
  const submissionIds: string[] = [];

  for (const item of params.items) {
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
    return submissionIds;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'submissions-batch');
  }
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

  // Commit 1: Clients & Default Email Templates (parents must exist before Jobs reference clientId)
  const batch1 = writeBatch(db);
  batch1.set(doc(db, 'clients', cli1), {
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

  batch1.set(doc(db, 'clients', cli2), {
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

  batch1.set(doc(db, 'clients', cli3), {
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
    batch1.set(doc(db, 'emailTemplates', tplId), {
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

  // Commit 2: Jobs (linked to clients created in batch1)
  const batch2 = writeBatch(db);
  batch2.set(doc(db, 'jobs', job1), {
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

  batch2.set(doc(db, 'jobs', job2), {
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

  // Commit 3: Candidates (after jobs exist so assignedJobId passes exists() check)
  const batch3 = writeBatch(db);
  batch3.set(doc(db, 'candidates', cand1), {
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
    stage: 'Submitted',
    assignedJobId: job1,
    assignedClientName: 'Aegis Payments SA',
    recruiterNotes: 'Strong architecture fit for Aegis Payments; 30 days notice confirmed.',
    formattedResumeDoc: { ...EMPTY_DOC_REF },
    candidateSummaryDoc: { ...EMPTY_DOC_REF },
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch3.set(doc(db, 'candidates', cand2), {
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
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch3.set(doc(db, 'candidates', cand3), {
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
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // Commit 4: Sample submission + activity (after jobs and candidates exist)
  const batch4 = writeBatch(db);
  const sub1 = generateRecordId('sub');
  const act1 = generateRecordId('act');

  batch4.set(doc(db, 'submissions', sub1), {
    ownerId,
    jobId: job1,
    jobTitle: 'Senior Distributed Systems Engineer',
    jobType: 'Live Job',
    clientId: cli1,
    clientName: 'Aegis Payments SA',
    candidateId: cand1,
    candidateName: 'Sipho Ndlovu',
    candidateNumber: 'EXP-10421',
    recipientEmail: 'thabo@aegispayments.example.co.za',
    emailTemplateId: 'default-live',
    emailSubject: 'Candidate Submission: Sipho Ndlovu (EXP-10421) for Senior Distributed Systems Engineer',
    emailBody: 'Hi Thabo, Please find attached the Formatted Resume for Sipho Ndlovu (EXP-10421).',
    attachedDocType: 'formatted_resume',
    attachedDocName: 'Sipho_Ndlovu_Formatted_Resume.pdf',
    attachedDocUrl: '',
    status: 'Submitted',
    submittedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch4.set(doc(db, 'activities', act1), {
    ownerId,
    entityType: 'Client',
    entityId: cli3,
    entityName: 'Kestrel BioCompute',
    actionType: 'Client Call',
    summary: 'Loaded sample Expertism SA agency dataset (3 accounts, 1 Live Job, 1 Lead, 3 candidates)',
    createdAt: serverTimestamp(),
  });

  try {
    await batch1.commit();
    await batch2.commit();
    await batch3.commit();
    await batch4.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'batch-seed');
  }
}
