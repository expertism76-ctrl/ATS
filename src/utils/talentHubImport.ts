import {
  CANDIDATE_STAGES,
  CLIENT_STAGES,
  EMPTY_DOC_REF,
  FIELD_LIMITS,
  JOB_STATUSES,
  NOTICE_PERIOD_OPTIONS,
  SUBMISSION_STATUSES,
  type Candidate,
  type CandidateDocRef,
  type CandidateDocumentSlot,
  type CandidateStage,
  type Client,
  type ClientPipelineStage,
  type ClientRelationshipType,
  type Contact,
  type EducationEntry,
  type EmailTemplate,
  type Job,
  type JobEmploymentType,
  type JobPriority,
  type JobStatus,
  type JobType,
  type NoticePeriodOption,
  type SalaryFrequencyOption,
  type Submission,
  type SubmissionStatus,
  type WorkHistoryEntry,
} from '../types';

export const EXPERTISM_TRANSFER_SCHEMA = 'expertism.transfer.v1' as const;
export const POST_MESSAGE_TYPE = 'EXPERTISM_EXPORT_PAYLOAD' as const;
export const BUNDLED_TALENT_HUB_EXPORT_URL =
  '/assets/aistudio/expertism-talent-hub-export-2026-12-08_aef65813.json' as const;

export type TransferEntityCategory =
  | 'clients'
  | 'contacts'
  | 'jobs'
  | 'candidates'
  | 'submissions'
  | 'resumes'
  | 'emailTemplates';

export type ImportConflictStrategy = 'merge_upsert' | 'create_new';

export function normalizeCompanyNameKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function normalizePersonNameKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

function normalizeOrigin(raw: string): string {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    return u.origin;
  } catch {
    return '';
  }
}

const DEFAULT_EXPORTER_ORIGINS = [
  'https://talent-hub.expertism.co.za',
  'https://expertism-talent-hub.web.app',
  'https://expertism-talent-hub.firebaseapp.com',
  'https://ais-dev-6p5vgd2t5ks4yffv72g3wy-265986437027.europe-west2.run.app',
  'https://ais-pre-6p5vgd2t5ks4yffv72g3wy-265986437027.europe-west2.run.app',
  'http://localhost:3000',
  'http://localhost:5173',
];

const ENV_EXPORTER_ORIGINS =
  typeof import.meta !== 'undefined' &&
  import.meta.env &&
  typeof import.meta.env.VITE_TALENT_HUB_ORIGINS === 'string'
    ? import.meta.env.VITE_TALENT_HUB_ORIGINS.split(',')
        .map((s) => normalizeOrigin(s))
        .filter(Boolean)
    : [];

export const ALLOWED_EXPORTER_ORIGINS: readonly string[] = Array.from(
  new Set([
    ...DEFAULT_EXPORTER_ORIGINS,
    ...ENV_EXPORTER_ORIGINS,
    ...(typeof window !== 'undefined' && window.location?.origin
      ? [normalizeOrigin(window.location.origin)].filter(Boolean)
      : []),
  ])
);

export function isAllowedExporterOrigin(origin: string): boolean {
  if (!origin || typeof origin !== 'string') return false;
  const normalized = normalizeOrigin(origin);
  if (!normalized) return false;
  return ALLOWED_EXPORTER_ORIGINS.includes(normalized);
}

export function sanitizeFirestoreId(raw: unknown, prefix: string): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const cleaned = trimmed.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, FIELD_LIMITS.idMax);
  if (!cleaned) return '';
  if (/^[a-zA-Z0-9_-]{1,128}$/.test(cleaned)) {
    return cleaned;
  }
  return `${prefix}_${Date.now()}`;
}

export function sanitizeExternalUrl(raw: unknown, maxLen = 300): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/api/')) {
    return trimmed.slice(0, maxLen);
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString().slice(0, maxLen);
    }
    return '';
  } catch {
    // Allow bare domain without scheme only if safe
    if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(\/.*)?$/.test(trimmed)) {
      return `https://${trimmed}`.slice(0, maxLen);
    }
    return '';
  }
}

function asString(val: unknown, maxLen = 500): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function asNumber(val: unknown, min = 0, max = 100000000): number {
  const num = typeof val === 'number' ? val : Number(String(val ?? '').replace(/[^0-9.-]/g, ''));
  if (!Number.isFinite(num)) return 0;
  return Math.max(min, Math.min(max, num));
}

function asStringArray(val: unknown, maxItems: number, maxLen = 80): string[] {
  if (Array.isArray(val)) {
    return val
      .map((item) => asString(item, maxLen))
      .filter(Boolean)
      .slice(0, maxItems);
  }
  if (typeof val === 'string' && val.trim()) {
    return val
      .split(',')
      .map((s) => asString(s, maxLen))
      .filter(Boolean)
      .slice(0, maxItems);
  }
  return [];
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function extractEntityCollection(
  root: Record<string, unknown>,
  key: TransferEntityCategory
): { items: Record<string, unknown>[]; error?: string } {
  if (!(key in root) || root[key] === undefined || root[key] === null) {
    return { items: [] };
  }

  const raw = root[key];
  if (Array.isArray(raw)) {
    const valid: Record<string, unknown>[] = [];
    for (let i = 0; i < raw.length; i++) {
      if (!isPlainObject(raw[i])) {
        return {
          items: [],
          error: `Entity "${key}" contains a non-object entry at index ${i}.`,
        };
      }
      valid.push(raw[i] as Record<string, unknown>);
    }
    return { items: valid };
  }

  if (isPlainObject(raw)) {
    // Support keyed map { [id]: { ... } } or wrapped { items: [...] }
    if (Array.isArray(raw.items)) {
      const items: Record<string, unknown>[] = [];
      for (let i = 0; i < raw.items.length; i++) {
        if (!isPlainObject(raw.items[i])) {
          return {
            items: [],
            error: `Entity "${key}.items" contains a non-object entry at index ${i}.`,
          };
        }
        items.push(raw.items[i] as Record<string, unknown>);
      }
      return { items };
    }

    const mapped: Record<string, unknown>[] = [];
    for (const [entryKey, entryVal] of Object.entries(raw)) {
      if (!isPlainObject(entryVal)) {
        return {
          items: [],
          error: `Entity "${key}.${entryKey}" must be an object record.`,
        };
      }
      mapped.push({ id: (entryVal.id as string | undefined) || entryKey, ...entryVal });
    }
    return { items: mapped };
  }

  return {
    items: [],
    error: `Entity "${key}" must be an array or object map.`,
  };
}

export interface ImportedClientRecord {
  sourceId: string;
  companyName: string;
  relationshipType: ClientRelationshipType;
  pipelineStage: ClientPipelineStage;
  industry: string;
  website: string;
  location: string;
  primaryContactName: string;
  primaryContactTitle: string;
  primaryContactEmail: string;
  primaryContactPhone: string;
  estimatedDealValue: number;
  feeTerms: string;
  nextFollowUp: string;
  notes: string;
}

export interface ImportedContactRecord {
  sourceId: string;
  clientId: string;
  clientName: string;
  fullName: string;
  jobTitle: string;
  department: string;
  email: string;
  phone: string;
  mobilePhone: string;
  linkedinUrl: string;
  isPrimary: boolean;
  notes: string;
}

export interface ImportedJobRecord {
  sourceId: string;
  title: string;
  jobType: JobType;
  clientId: string;
  clientName: string;
  department: string;
  location: string;
  employmentType: JobEmploymentType;
  compensationRange: string;
  feePercentage: number;
  status: JobStatus;
  priority: JobPriority;
  description: string;
  requiredSkills: string[];
}

export interface ImportedCandidateRecord {
  sourceId: string;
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
  stage: CandidateStage;
  assignedJobId: string;
  assignedClientName: string;
  recruiterNotes: string;
  formattedResumeDoc: CandidateDocRef;
  candidateSummaryDoc: CandidateDocRef;
}

export interface ImportedSubmissionRecord {
  sourceId: string;
  jobId: string;
  jobTitle: string;
  jobType: JobType;
  clientId: string;
  clientName: string;
  candidateId: string;
  candidateName: string;
  candidateNumber: string;
  recipientEmail: string;
  emailTemplateId: string;
  emailSubject: string;
  emailBody: string;
  attachedDocType: CandidateDocumentSlot;
  attachedDocName: string;
  attachedDocUrl: string;
  status: SubmissionStatus;
}

export interface ImportedResumeRecord {
  sourceId: string;
  candidateId: string;
  candidateNumber: string;
  candidateEmail: string;
  candidateName: string;
  documentType: CandidateDocumentSlot;
  fileName: string;
  url: string;
  sizeBytes: number;
  uploadedAt: string;
  summary: string;
  speculativePitch: string;
  skills: string[];
  workHistory: WorkHistoryEntry[];
}

export interface ImportedEmailTemplateRecord {
  sourceId: string;
  name: string;
  targetJobType: JobType;
  isDefault: boolean;
  subject: string;
  body: string;
}

export interface ImportValidationWarning {
  category: TransferEntityCategory | 'payload';
  recordLabel: string;
  message: string;
  severity: 'warning' | 'blocking';
}

export interface ValidatedTransferBundle {
  schema: string;
  exportedAt: string;
  sourceApp: string;
  mapContextName?: string;
  strippedDebugFieldCount?: number;
  clients: ImportedClientRecord[];
  contacts: ImportedContactRecord[];
  jobs: ImportedJobRecord[];
  candidates: ImportedCandidateRecord[];
  submissions: ImportedSubmissionRecord[];
  resumes: ImportedResumeRecord[];
  emailTemplates: ImportedEmailTemplateRecord[];
  warnings: ImportValidationWarning[];
}

const RAW_SCRAPE_DEBUG_KEYS = new Set<string>([
  'rawhtml',
  'html',
  'pagehtml',
  'bodyhtml',
  'scrapehtml',
  'rawscrape',
  'scrapepayload',
  'rawpayload',
  'rawtext',
  'debug',
  'debuginfo',
  'debuglogs',
  'debugdata',
  'trace',
  'stacktrace',
  'networklogs',
  'consolelogs',
  'screenshot',
  'screenshots',
  'snapshot',
  'dom',
  'domsnapshot',
  'extractedtext',
  'fullpagetext',
  'markdownraw',
  'rawmarkdown',
  'fetchresponse',
  'rawresponse',
  'scrapemeta',
  'rawjson',
  'rawsource',
  'sourcedom',
  'htmlcontent',
  'htmlsnippet',
  'pagecontent',
  'outerhtml',
  'innerhtml',
]);

const PRESERVED_CONTENT_KEYS = new Set<string>([
  'description',
  'notes',
  'summary',
  'speculativepitch',
  'body',
  'emailbody',
  'recruiternotes',
  'workhistory',
  'education',
  'contacts',
  'jobs',
  'clients',
  'companies',
  'candidates',
  'submissions',
  'resumes',
  'emailtemplates',
  'entities',
  'data',
  'headhuntingangle',
  'sourcelinks',
  'skills',
  'requiredskills',
  'techstack',
  'coretechstack',
]);

function stripRawScrapeFields(record: Record<string, unknown>, isRoot = false): number {
  let stripped = 0;
  for (const key of Object.keys(record)) {
    const normKey = key.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (RAW_SCRAPE_DEBUG_KEYS.has(normKey)) {
      delete record[key];
      stripped += 1;
      continue;
    }

    const val = record[key];
    if (!isRoot && !PRESERVED_CONTENT_KEYS.has(normKey)) {
      if (typeof val === 'string' && val.length > 25000) {
        delete record[key];
        stripped += 1;
        continue;
      }
      if (isPlainObject(val)) {
        const approxKeyCount = Object.keys(val).length;
        if (approxKeyCount > 0 && normKey !== 'company' && normKey !== 'client' && normKey !== 'formattedresumedoc' && normKey !== 'candidatesummarydoc') {
          stripped += stripRawScrapeFields(val, false);
        }
      }
    }

    if (normKey === 'contacts' && Array.isArray(val)) {
      for (const item of val) {
        if (isPlainObject(item)) {
          stripped += stripRawScrapeFields(item, false);
        }
      }
    }
  }
  return stripped;
}

export function extractPostMessagePayload(data: unknown): {
  validEnvelope: boolean;
  payload: unknown;
} {
  if (!isPlainObject(data)) {
    return { validEnvelope: false, payload: null };
  }
  if (data.type !== POST_MESSAGE_TYPE) {
    return { validEnvelope: false, payload: null };
  }
  if ('payload' in data && data.payload !== undefined) {
    return { validEnvelope: true, payload: data.payload };
  }
  if ('data' in data && isPlainObject(data.data)) {
    return { validEnvelope: true, payload: data.data };
  }
  return { validEnvelope: true, payload: data };
}

function normalizeDocRefInput(raw: unknown): CandidateDocRef {
  if (!isPlainObject(raw)) return { ...EMPTY_DOC_REF };
  return {
    fileName: asString(raw.fileName, 200),
    url: sanitizeExternalUrl(raw.url, 400),
    sizeBytes: Math.round(asNumber(raw.sizeBytes, 0, 25000000)),
    uploadedAt: asString(raw.uploadedAt, 60),
  };
}

function normalizeWorkHistoryInput(raw: unknown): WorkHistoryEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(isPlainObject)
    .slice(0, FIELD_LIMITS.workHistoryMax)
    .map((w) => {
      const highlights = asString(w.highlights ?? w.summary ?? w.description, 1200);
      return {
        company: asString(w.company ?? w.employer, 120) || 'Company',
        role: asString(w.role ?? w.title, 120) || 'Role',
        period: asString(w.period ?? w.dates, 80),
        industry: asString(w.industry, 100),
        highlights,
        anonymizedSummary: asString(w.anonymizedSummary, 1200) || highlights,
      };
    });
}

function normalizeEducationInput(raw: unknown): EducationEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(isPlainObject)
    .slice(0, FIELD_LIMITS.educationMax)
    .map((e) => ({
      institution: asString(e.institution ?? e.school, 140) || 'Institution',
      degree: asString(e.degree ?? e.qualification, 140),
      year: asString(e.year ?? e.graduationYear, 40),
    }));
}

export function validateAndNormalizeTransferPayload(rawInput: unknown): {
  ok: true;
  bundle: ValidatedTransferBundle;
} | {
  ok: false;
  error: string;
} {
  let rootObj: unknown = rawInput;
  if (typeof rawInput === 'string') {
    const trimmed = rawInput.trim();
    if (!trimmed) {
      return { ok: false, error: 'Please provide a non-empty JSON payload or .json file.' };
    }
    try {
      rootObj = JSON.parse(trimmed);
    } catch (err) {
      return {
        ok: false,
        error: `Invalid JSON format: ${err instanceof Error ? err.message : 'unable to parse JSON'}.`,
      };
    }
  }

  if (!isPlainObject(rootObj)) {
    return { ok: false, error: 'Transfer payload must be a JSON object.' };
  }

  const entityContainer: Record<string, unknown> = isPlainObject(rootObj.entities)
    ? rootObj.entities
    : isPlainObject(rootObj.data)
      ? rootObj.data
      : rootObj;

  const categories: TransferEntityCategory[] = [
    'clients',
    'contacts',
    'jobs',
    'candidates',
    'submissions',
    'resumes',
    'emailTemplates',
  ];

  const hasAnyKnownEntity =
    categories.some((cat) => cat in entityContainer) || 'companies' in entityContainer;

  // Support optional { schema, data: { ... } } or flat { schema, clients, ... }
  // Also accept unversioned { clients/companies, contacts, jobs } exports seamlessly.
  const rawSchema =
    typeof rootObj.schema === 'string'
      ? rootObj.schema.trim()
      : typeof rootObj.version === 'string'
        ? rootObj.version.trim()
        : '';

  if (rawSchema && rawSchema !== EXPERTISM_TRANSFER_SCHEMA) {
    return {
      ok: false,
      error: `Unsupported transfer schema "${rawSchema}". Expected "${EXPERTISM_TRANSFER_SCHEMA}".`,
    };
  }

  if (!rawSchema && !hasAnyKnownEntity) {
    return {
      ok: false,
      error: `Missing required "schema" field. Expected "${EXPERTISM_TRANSFER_SCHEMA}".`,
    };
  }

  const payloadSchema = rawSchema || EXPERTISM_TRANSFER_SCHEMA;
  if (!hasAnyKnownEntity) {
    return {
      ok: false,
      error:
        'Payload matches schema version but contains none of the expected entities (clients, contacts, jobs, candidates, submissions, resumes, emailTemplates).',
    };
  }

  const extracted: Record<TransferEntityCategory, Record<string, unknown>[]> = {
    clients: [],
    contacts: [],
    jobs: [],
    candidates: [],
    submissions: [],
    resumes: [],
    emailTemplates: [],
  };

  for (const cat of categories) {
    const res = extractEntityCollection(entityContainer, cat);
    if (res.error) {
      return { ok: false, error: res.error };
    }
    extracted[cat] = res.items;
  }

  // Also support top-level "companies" alias (merge with clients if present)
  if ('companies' in entityContainer && entityContainer.companies != null) {
    const companiesRes = extractEntityCollection(
      { clients: entityContainer.companies },
      'clients'
    );
    if (companiesRes.error) {
      return {
        ok: false,
        error: companiesRes.error.replace('"clients"', '"companies"'),
      };
    }
    extracted.clients = [...extracted.clients, ...companiesRes.items];
  }

  // Strip oversized raw scrape/HTML debug fields at root and per record before normalizing
  let strippedDebugFieldCount = stripRawScrapeFields(rootObj, true);
  if (entityContainer !== rootObj) {
    strippedDebugFieldCount += stripRawScrapeFields(entityContainer, true);
  }
  for (const cat of categories) {
    for (const item of extracted[cat]) {
      strippedDebugFieldCount += stripRawScrapeFields(item, false);
    }
  }

  const mapContext = isPlainObject(rootObj.mapContext) ? rootObj.mapContext : null;
  const mapContextName = mapContext ? asString(mapContext.name, 160) : '';
  const mapContextSeniority = mapContext ? asString(mapContext.seniority, 60) : '';

  const warnings: ImportValidationWarning[] = [];
  const nestedClientContacts: Record<string, unknown>[] = [];

  // 1. Clients
  const clients: ImportedClientRecord[] = extracted.clients.map((raw, idx) => {
    const sourceId = sanitizeFirestoreId(
      raw.id ??
        raw.clientId ??
        raw.client_id ??
        raw.companyId ??
        raw.company_id ??
        raw.sourceId ??
        raw.source_id ??
        raw.externalId ??
        raw.external_id,
      'cli'
    );
    const companyName = asString(
      raw.companyName ?? raw.company_name ?? raw.name ?? raw.company,
      FIELD_LIMITS.companyMax
    );
    if (!companyName) {
      warnings.push({
        category: 'clients',
        recordLabel: `Client #${idx + 1}`,
        message: 'Missing company_name / companyName; defaulted to "Unnamed Account".',
        severity: 'warning',
      });
    }

    const rawRel = asString(
      raw.relationshipType ?? raw.relationship_type ?? raw.type ?? raw.leadStatus ?? raw.lead_status,
      30
    ).toLowerCase();
    const relationshipType: ClientRelationshipType =
      rawRel === 'customer' || rawRel === 'active' || rawRel === 'client'
        ? 'Customer'
        : 'Lead';

    const rawStage = asString(raw.pipelineStage ?? raw.pipeline_stage ?? raw.stage, 40);
    const pipelineStage: ClientPipelineStage = (CLIENT_STAGES as readonly string[]).includes(rawStage)
      ? (rawStage as ClientPipelineStage)
      : relationshipType === 'Customer'
        ? 'Active Client'
        : 'New Lead';

    const rawContacts = Array.isArray(raw.contacts) ? raw.contacts.filter(isPlainObject) : [];
    for (const nc of rawContacts) {
      const ncName = asString(nc.fullName ?? nc.full_name ?? nc.name, FIELD_LIMITS.nameMax);
      const ncEmail = asString(nc.email ?? nc.work_email, FIELD_LIMITS.emailMax);
      const ncPhone = asString(nc.phone ?? nc.mobilePhone ?? nc.mobile_phone, FIELD_LIMITS.phoneMax);
      const ncLinkedin = asString(nc.linkedinUrl ?? nc.linkedin_url ?? nc.linkedin, FIELD_LIMITS.urlMax);
      const isPlaceholderSeat =
        ncName.toLowerCase().startsWith('target ') && !ncEmail && !ncPhone && !ncLinkedin;
      if (!isPlaceholderSeat && (ncName || ncEmail)) {
        nestedClientContacts.push({
          ...nc,
          company_id: nc.company_id ?? nc.companyId ?? nc.client_id ?? nc.clientId ?? sourceId,
          company_name:
            nc.company_name ??
            nc.companyName ??
            nc.client_name ??
            nc.clientName ??
            (companyName || 'Unnamed Account'),
        });
      }
    }

    const preferredContact =
      rawContacts.find((c) => asString(c.email, 160) || asString(c.phone, 40)) ||
      rawContacts.find((c) => asString(c.roleType ?? c.role_type, 60).toLowerCase().includes('hiring')) ||
      rawContacts[0] ||
      null;

    const primaryContactName =
      asString(
        raw.primaryContactName ?? raw.primary_contact_name ?? raw.contactName ?? raw.contact_name,
        FIELD_LIMITS.nameMax
      ) ||
      (preferredContact
        ? asString(preferredContact.fullName ?? preferredContact.full_name ?? preferredContact.name, FIELD_LIMITS.nameMax)
        : '');
    const primaryContactTitle =
      asString(
        raw.primaryContactTitle ?? raw.primary_contact_title ?? raw.contactTitle ?? raw.contact_title,
        FIELD_LIMITS.nameMax
      ) ||
      (preferredContact
        ? asString(preferredContact.jobTitle ?? preferredContact.job_title ?? preferredContact.title, FIELD_LIMITS.nameMax)
        : '');
    const primaryContactEmail =
      asString(
        raw.primaryContactEmail ?? raw.primary_contact_email ?? raw.contactEmail ?? raw.contact_email ?? raw.email,
        FIELD_LIMITS.emailMax
      ) ||
      (preferredContact ? asString(preferredContact.email, FIELD_LIMITS.emailMax) : '');
    const primaryContactPhone =
      asString(
        raw.primaryContactPhone ??
          raw.primary_contact_phone ??
          raw.contactPhone ??
          raw.contact_phone ??
          raw.phone ??
          raw.companyPhone ??
          raw.company_phone,
        FIELD_LIMITS.phoneMax
      ) || (preferredContact ? asString(preferredContact.phone, FIELD_LIMITS.phoneMax) : '');

    const directNotes = asString(raw.notes, FIELD_LIMITS.notesMax);
    let enrichedNotes = directNotes;
    if (!enrichedNotes) {
      const noteParts: string[] = [];
      const angle = asString(raw.headhuntingAngle, 600);
      if (angle) noteParts.push(`BD Angle: ${angle}`);

      const tier = asString(raw.companyTier, 40);
      const teamSize = asString(raw.estimatedEngTeamSize, 60);
      const openRoles = raw.openRoleCount !== undefined ? asNumber(raw.openRoleCount, 0, 10000) : 0;
      const urgency = raw.bdUrgencyScore !== undefined ? asNumber(raw.bdUrgencyScore, 0, 100) : 0;
      const metaBits = [
        tier ? `Tier: ${tier}` : '',
        teamSize ? `Team: ${teamSize}` : '',
        openRoles > 0 ? `Open Roles: ${openRoles}` : '',
        urgency > 0 ? `BD Urgency: ${urgency}/100` : '',
      ].filter(Boolean);
      if (metaBits.length > 0) noteParts.push(metaBits.join(' · '));

      const stack = asStringArray(raw.coreTechStack, 15, 80);
      if (stack.length > 0) noteParts.push(`Core Stack: ${stack.join(', ')}`);

      if (rawContacts.length > 0) {
        const seatLines = rawContacts
          .slice(0, 6)
          .map((c) => {
            const cTitle = asString(c.title ?? c.name, 80);
            const cRole = asString(c.roleType, 40);
            const cDept = asString(c.department, 50);
            return [cTitle, cRole, cDept].filter(Boolean).join(' · ');
          })
          .filter(Boolean);
        if (seatLines.length > 0) {
          noteParts.push(`Target Decision-Maker Seats:\n- ${seatLines.join('\n- ')}`);
        }
      }

      const sourceLinks = asStringArray(raw.sourceLinks, 5, 260)
        .map((l) => sanitizeExternalUrl(l, 260))
        .filter(Boolean);
      if (sourceLinks.length > 0) {
        noteParts.push(`Source Signals:\n${sourceLinks.join('\n')}`);
      }

      if (mapContextName) {
        noteParts.push(`Talent Hub Map: ${mapContextName}`);
      }

      enrichedNotes = noteParts.join('\n\n').slice(0, FIELD_LIMITS.notesMax);
    }

    const companyTier = asString(raw.companyTier, 40);
    const currency = asString(raw.currency, 12);
    const feeTerms =
      asString(raw.feeTerms ?? raw.fee_terms, 120) ||
      (companyTier ? `${companyTier}${currency ? ` · ${currency}` : ''}` : '');

    return {
      sourceId,
      companyName: companyName || 'Unnamed Account',
      relationshipType,
      pipelineStage,
      industry: asString(raw.industry ?? raw.sicSector, 100),
      website: sanitizeExternalUrl(raw.website ?? raw.url ?? raw.domain, 250),
      location: asString(raw.location ?? raw.region ?? raw.city, 120),
      primaryContactName,
      primaryContactTitle,
      primaryContactEmail,
      primaryContactPhone,
      estimatedDealValue: Math.round(
        asNumber(raw.estimatedDealValue ?? raw.estimated_deal_value ?? raw.dealValue ?? raw.deal_value, 0, 100000000)
      ),
      feeTerms,
      nextFollowUp: asString(raw.nextFollowUp ?? raw.next_follow_up, 40),
      notes: enrichedNotes,
    };
  });

  // 2. Contacts (top-level contacts array + non-placeholder nested client.contacts)
  const rawContactPool = [...extracted.contacts, ...nestedClientContacts];
  const contacts: ImportedContactRecord[] = rawContactPool.map((raw, idx) => {
    const nestedCompanyObj = isPlainObject(raw.company)
      ? raw.company
      : isPlainObject(raw.client)
        ? raw.client
        : null;
    const sourceId = sanitizeFirestoreId(
      raw.id ?? raw.contactId ?? raw.contact_id ?? raw.sourceId ?? raw.source_id,
      'cnt'
    );
    const clientId = sanitizeFirestoreId(
      raw.company_id ??
        raw.companyId ??
        raw.client_id ??
        raw.clientId ??
        raw.parentCompanyId ??
        raw.parent_company_id ??
        nestedCompanyObj?.id ??
        nestedCompanyObj?.company_id ??
        nestedCompanyObj?.companyId,
      'cli'
    );
    const clientName = asString(
      raw.company_name ??
        raw.companyName ??
        raw.client_name ??
        raw.clientName ??
        raw.company ??
        nestedCompanyObj?.company_name ??
        nestedCompanyObj?.companyName ??
        nestedCompanyObj?.name,
      FIELD_LIMITS.companyMax
    );
    const fullNameFromParts = [
      asString(raw.first_name ?? raw.firstName, 60),
      asString(raw.last_name ?? raw.lastName, 60),
    ]
      .filter(Boolean)
      .join(' ');
    const fullName = asString(
      raw.fullName ?? raw.full_name ?? raw.name ?? fullNameFromParts,
      FIELD_LIMITS.nameMax
    );
    const email = asString(raw.email ?? raw.work_email ?? raw.email_address, FIELD_LIMITS.emailMax);

    if (!fullName) {
      warnings.push({
        category: 'contacts',
        recordLabel: `Contact #${idx + 1}`,
        message: 'Missing full name; defaulted to "Unnamed Contact".',
        severity: 'warning',
      });
    }
    if (!clientId && !clientName) {
      warnings.push({
        category: 'contacts',
        recordLabel: fullName || email || `Contact #${idx + 1}`,
        message: 'Missing company_id and company_name; contact cannot be linked unless a parent company is specified.',
        severity: 'blocking',
      });
    }

    return {
      sourceId,
      clientId,
      clientName,
      fullName: fullName || 'Unnamed Contact',
      jobTitle: asString(
        raw.jobTitle ?? raw.job_title ?? raw.role ?? raw.title ?? raw.position ?? raw.role_title,
        120
      ),
      department: asString(raw.department ?? raw.function ?? raw.roleType ?? raw.role_type, 80),
      email,
      phone: asString(raw.phone ?? raw.work_phone ?? raw.direct_phone, FIELD_LIMITS.phoneMax),
      mobilePhone: asString(
        raw.mobilePhone ?? raw.mobile_phone ?? raw.whatsappPhone ?? raw.whatsapp_phone ?? raw.mobile,
        FIELD_LIMITS.phoneMax
      ),
      linkedinUrl: sanitizeExternalUrl(
        raw.linkedinUrl ?? raw.linkedin_url ?? raw.linkedin,
        FIELD_LIMITS.urlMax
      ),
      isPrimary: Boolean(raw.isPrimary ?? raw.is_primary ?? raw.primary),
      notes: asString(raw.notes ?? raw.targetRoles, 2000),
    };
  });

  // 3. Jobs
  const jobs: ImportedJobRecord[] = extracted.jobs.map((raw, idx) => {
    const nestedCompanyObj = isPlainObject(raw.company)
      ? raw.company
      : isPlainObject(raw.client)
        ? raw.client
        : null;
    const sourceId = sanitizeFirestoreId(
      raw.id ?? raw.jobId ?? raw.job_id ?? raw.sourceId ?? raw.source_id,
      'job'
    );
    const title = asString(
      raw.title ?? raw.job_title ?? raw.jobTitle ?? raw.roleTitle ?? raw.role_title ?? raw.name,
      FIELD_LIMITS.titleMax
    );
    const clientId = sanitizeFirestoreId(
      raw.company_id ??
        raw.companyId ??
        raw.client_id ??
        raw.clientId ??
        raw.parentCompanyId ??
        raw.parent_company_id ??
        nestedCompanyObj?.id ??
        nestedCompanyObj?.company_id ??
        nestedCompanyObj?.companyId,
      'cli'
    );
    const clientName = asString(
      raw.company_name ??
        raw.companyName ??
        raw.client_name ??
        raw.clientName ??
        raw.company ??
        nestedCompanyObj?.company_name ??
        nestedCompanyObj?.companyName ??
        nestedCompanyObj?.name,
      FIELD_LIMITS.companyMax
    );

    if (!title) {
      warnings.push({
        category: 'jobs',
        recordLabel: `Job #${idx + 1}`,
        message: 'Missing job title; defaulted to "Untitled Role".',
        severity: 'warning',
      });
    }
    if (!clientId && !clientName) {
      warnings.push({
        category: 'jobs',
        recordLabel: title || `Job #${idx + 1}`,
        message: 'Missing linked company_id and company_name; job cannot be linked to a client.',
        severity: 'blocking',
      });
    }

    const rawJobType = asString(raw.jobType ?? raw.job_type ?? raw.type, 30).toLowerCase();
    const rawStatusStr = asString(raw.status, 40);
    const rawStatusUpper = rawStatusStr.toUpperCase();
    const jobType: JobType =
      rawJobType === 'lead' || (!rawJobType && rawStatusUpper === 'LEAD')
        ? 'Lead'
        : 'Live Job';

    const rawEmp = asString(
      raw.employmentType ?? raw.employment_type ?? raw.workType ?? raw.work_type,
      40
    );
    const rawEmpLower = rawEmp.toLowerCase();
    const employmentType: JobEmploymentType = (
      ['Full-Time', 'Contract', 'Retained Search', 'Fractional'] as const
    ).includes(rawEmp as JobEmploymentType)
      ? (rawEmp as JobEmploymentType)
      : rawEmpLower.includes('contract') || rawEmpLower.includes('temp')
        ? 'Contract'
        : rawEmpLower.includes('retained')
          ? 'Retained Search'
          : rawEmpLower.includes('fractional') || rawEmpLower.includes('part')
            ? 'Fractional'
            : 'Full-Time';

    const rawStatusLower = rawStatusStr.toLowerCase();
    const status: JobStatus = (JOB_STATUSES as readonly string[]).includes(rawStatusStr)
      ? (rawStatusStr as JobStatus)
      : rawStatusLower === 'interviewing'
        ? 'Interviewing'
        : rawStatusLower === 'offer pending' || rawStatusLower === 'offer'
          ? 'Offer Pending'
          : rawStatusLower === 'filled' || rawStatusLower === 'closed'
            ? 'Filled'
            : rawStatusLower === 'on hold' || rawStatusLower === 'paused'
              ? 'On Hold'
              : rawStatusLower === 'archived'
                ? 'Archived'
                : 'Open';

    const daysOpen = raw.daysOpen !== undefined ? asNumber(raw.daysOpen, 0, 3650) : 0;
    const rawPriority = asString(raw.priority, 30);
    const priority: JobPriority = (['Urgent', 'High', 'Normal'] as const).includes(rawPriority as JobPriority)
      ? (rawPriority as JobPriority)
      : daysOpen >= 40
        ? 'Urgent'
        : daysOpen >= 15
          ? 'High'
          : 'Normal';

    const requiredSkills = asStringArray(
      raw.requiredSkills ?? raw.required_skills ?? raw.skills ?? raw.techStack ?? raw.tech_stack,
      FIELD_LIMITS.requiredSkillsMax,
      80
    );

    const seniority = asString(raw.seniority, 60) || mapContextSeniority;
    const currency = asString(raw.currency, 12) || 'ZAR';
    const compType = asString(raw.compType ?? raw.comp_type, 20);
    const salaryMinRaw = raw.salaryMin ?? raw.salary_min;
    const salaryMaxRaw = raw.salaryMax ?? raw.salary_max;
    const salaryMinNum =
      salaryMinRaw !== null && salaryMinRaw !== undefined ? asNumber(salaryMinRaw, 0, 100000000) : 0;
    const salaryMaxNum =
      salaryMaxRaw !== null && salaryMaxRaw !== undefined ? asNumber(salaryMaxRaw, 0, 100000000) : 0;
    const formattedSalaryBounds =
      salaryMinNum > 0 || salaryMaxNum > 0
        ? `${currency} ${salaryMinNum || '—'} – ${salaryMaxNum || '—'}${compType ? ` (${compType})` : ''}`
        : '';
    const compensationRange = asString(
      formattedSalaryBounds ||
        raw.compensationRange ||
        raw.compensation_range ||
        raw.salaryRange ||
        raw.salary_range ||
        raw.compensation ||
        raw.salary,
      80
    );

    let description = asString(raw.description, FIELD_LIMITS.descriptionMax);
    if (!description) {
      const descParts: string[] = [];
      const metaBits = [
        seniority ? `Seniority: ${seniority}` : '',
        daysOpen > 0 ? `Days Open: ${daysOpen}d` : '',
        asString(raw.hiringStatus ?? raw.hiring_status, 30)
          ? `Signal Status: ${asString(raw.hiringStatus ?? raw.hiring_status, 30)}`
          : '',
        compensationRange ? `Comp: ${compensationRange}` : '',
      ].filter(Boolean);
      if (metaBits.length > 0) descParts.push(metaBits.join(' · '));
      if (requiredSkills.length > 0) descParts.push(`Tech Stack: ${requiredSkills.join(', ')}`);
      const sourceUrl = sanitizeExternalUrl(raw.sourceUrl ?? raw.source_url, 300);
      if (sourceUrl) descParts.push(`Source Vacancy Ad: ${sourceUrl}`);
      if (mapContextName) descParts.push(`Talent Hub Map Context: ${mapContextName}`);
      description = descParts.join('\n\n').slice(0, FIELD_LIMITS.descriptionMax);
    }

    return {
      sourceId,
      title: title || 'Untitled Role',
      jobType,
      clientId,
      clientName,
      department: asString(raw.department ?? raw.function ?? raw.job_function ?? seniority, 80),
      location:
        asString(raw.location ?? raw.region, 120) ||
        (['remote', 'hybrid', 'on-site', 'onsite'].includes(rawEmpLower) ? rawEmp : ''),
      employmentType,
      compensationRange,
      feePercentage: Math.round(asNumber(raw.feePercentage ?? raw.fee_percentage, 0, 100) * 100) / 100,
      status,
      priority,
      description,
      requiredSkills,
    };
  });

  // 3. Candidates
  const candidates: ImportedCandidateRecord[] = extracted.candidates.map((raw, idx) => {
    const sourceId = sanitizeFirestoreId(raw.id ?? raw.candidateId, 'cand');
    const fullName = asString(raw.fullName ?? raw.name, FIELD_LIMITS.nameMax);
    const email = asString(raw.email, FIELD_LIMITS.emailMax);
    const whatsappPhone = asString(raw.whatsappPhone ?? raw.phone ?? raw.mobile, FIELD_LIMITS.phoneMax);

    if (!fullName) {
      warnings.push({
        category: 'candidates',
        recordLabel: `Candidate #${idx + 1}`,
        message: 'Missing fullName; defaulted to "Unnamed Candidate".',
        severity: 'warning',
      });
    }
    if (!email && !whatsappPhone) {
      warnings.push({
        category: 'candidates',
        recordLabel: fullName || `Candidate #${idx + 1}`,
        message: 'Missing both email and WhatsApp/mobile phone.',
        severity: 'warning',
      });
    }

    const rawNotice = asString(raw.noticePeriod, 40);
    const noticePeriod: NoticePeriodOption = (NOTICE_PERIOD_OPTIONS as readonly string[]).includes(rawNotice)
      ? (rawNotice as NoticePeriodOption)
      : '';

    const rawFreq = asString(raw.salaryFrequency, 30);
    const salaryFrequency: SalaryFrequencyOption =
      rawFreq === 'Per Month' || rawFreq === 'Per Hour' ? rawFreq : '';

    const rawStage = asString(raw.stage, 40);
    const stage: CandidateStage = (CANDIDATE_STAGES as readonly string[]).includes(rawStage)
      ? (rawStage as CandidateStage)
      : rawStage === 'Client Submitted'
        ? 'Submitted'
        : 'Sourced';

    const suburb = asString(raw.suburb, 120);
    const city = asString(raw.city, 120);
    const state = asString(raw.state, 120);
    const location = asString(raw.location, FIELD_LIMITS.locationMax) || [suburb, city, state].filter(Boolean).join(', ');
    const citizenship = asString(raw.citizenship, 80);
    const isSa = citizenship.toLowerCase().includes('south africa');
    const summary = asString(raw.summary, FIELD_LIMITS.summaryMax);

    return {
      sourceId,
      candidateNumber: asString(raw.candidateNumber ?? raw.refNumber, FIELD_LIMITS.candidateNumberMax),
      fullName: fullName || 'Unnamed Candidate',
      currentTitle: asString(raw.currentTitle ?? raw.title, FIELD_LIMITS.nameMax),
      email,
      whatsappPhone,
      secondPhone: asString(raw.secondPhone, FIELD_LIMITS.phoneMax),
      linkedinUrl: sanitizeExternalUrl(raw.linkedinUrl ?? raw.linkedin, FIELD_LIMITS.urlMax),
      githubUrl: sanitizeExternalUrl(raw.githubUrl ?? raw.github, FIELD_LIMITS.urlMax),
      portfolioUrl: sanitizeExternalUrl(raw.portfolioUrl ?? raw.portfolio, FIELD_LIMITS.urlMax),
      suburb,
      city,
      state,
      location,
      citizenship,
      passportNumber: isSa ? '' : asString(raw.passportNumber, 60),
      idNumber: asString(raw.idNumber, 60),
      dateOfBirth: asString(raw.dateOfBirth, 40),
      noticePeriod,
      currentSalary: Math.round(asNumber(raw.currentSalary ?? raw.salary, 0, 100000000)),
      salaryFrequency,
      desiredCompensation: asString(raw.desiredCompensation, 80),
      yearsExperience: Math.round(asNumber(raw.yearsExperience, 0, 70) * 10) / 10,
      summary,
      speculativePitch: asString(raw.speculativePitch, FIELD_LIMITS.summaryMax) || summary,
      skills: asStringArray(raw.skills, FIELD_LIMITS.skillsMax, 80),
      workHistory: normalizeWorkHistoryInput(raw.workHistory),
      education: normalizeEducationInput(raw.education),
      certifications: asStringArray(raw.certifications, FIELD_LIMITS.certificationsMax, 100),
      languages: asStringArray(raw.languages, FIELD_LIMITS.languagesMax, 60),
      sourceFileName: asString(raw.sourceFileName, 200),
      stage,
      assignedJobId: sanitizeFirestoreId(raw.assignedJobId ?? raw.jobId, 'job'),
      assignedClientName: asString(raw.assignedClientName, FIELD_LIMITS.nameMax),
      recruiterNotes: asString(raw.recruiterNotes ?? raw.notes, FIELD_LIMITS.notesMax),
      formattedResumeDoc: normalizeDocRefInput(raw.formattedResumeDoc),
      candidateSummaryDoc: normalizeDocRefInput(raw.candidateSummaryDoc),
    };
  });

  // 4. Resumes (maps onto candidate profile / doc slots)
  const resumes: ImportedResumeRecord[] = extracted.resumes.map((raw, idx) => {
    const sourceId = sanitizeFirestoreId(raw.id ?? raw.resumeId, 'res');
    const candidateId = sanitizeFirestoreId(raw.candidateId, 'cand');
    const candidateNumber = asString(raw.candidateNumber, FIELD_LIMITS.candidateNumberMax);
    const candidateEmail = asString(raw.candidateEmail ?? raw.email, FIELD_LIMITS.emailMax);
    const candidateName = asString(raw.candidateName ?? raw.fullName, FIELD_LIMITS.nameMax);
    const rawSlot = asString(raw.documentType ?? raw.docType ?? raw.slot ?? raw.type, 40).toLowerCase();
    const documentType: CandidateDocumentSlot =
      rawSlot.includes('summary') || rawSlot.includes('speculative')
        ? 'candidate_summary'
        : 'formatted_resume';

    if (!candidateId && !candidateNumber && !candidateEmail && !candidateName) {
      warnings.push({
        category: 'resumes',
        recordLabel: `Resume #${idx + 1}`,
        message: 'No candidateId, candidateNumber, email, or candidateName to link resume to a candidate.',
        severity: 'blocking',
      });
    }

    return {
      sourceId,
      candidateId,
      candidateNumber,
      candidateEmail,
      candidateName,
      documentType,
      fileName: asString(raw.fileName ?? raw.title, 200),
      url: sanitizeExternalUrl(raw.url ?? raw.fileUrl ?? raw.downloadUrl, 400),
      sizeBytes: Math.round(asNumber(raw.sizeBytes, 0, 25000000)),
      uploadedAt: asString(raw.uploadedAt ?? raw.updatedAt ?? raw.createdAt, 60),
      summary: asString(raw.summary ?? raw.intro ?? raw.customIntro, FIELD_LIMITS.summaryMax),
      speculativePitch: asString(raw.speculativePitch, FIELD_LIMITS.summaryMax),
      skills: asStringArray(raw.skills, FIELD_LIMITS.skillsMax, 80),
      workHistory: normalizeWorkHistoryInput(raw.workHistory),
    };
  });

  // 5. Email Templates
  const emailTemplates: ImportedEmailTemplateRecord[] = extracted.emailTemplates.map((raw, idx) => {
    const sourceId = sanitizeFirestoreId(raw.id ?? raw.templateId, 'tpl');
    const name = asString(raw.name, 120);
    const subject = asString(raw.subject, 240);
    const body = asString(raw.body, 6000);

    if (!name || !subject || !body) {
      warnings.push({
        category: 'emailTemplates',
        recordLabel: name || `Template #${idx + 1}`,
        message: 'Missing name, subject, or body; fallback placeholder text will be applied.',
        severity: 'warning',
      });
    }

    const rawTarget = asString(raw.targetJobType ?? raw.jobType, 30).toLowerCase();
    const targetJobType: JobType = rawTarget === 'lead' ? 'Lead' : 'Live Job';

    return {
      sourceId,
      name: name || `Imported Template ${idx + 1}`,
      targetJobType,
      isDefault: Boolean(raw.isDefault),
      subject: subject || 'Candidate Submission — {{jobTitle}}',
      body: body || 'Please find attached the candidate profile for {{jobTitle}}.',
    };
  });

  // 6. Submissions
  const submissions: ImportedSubmissionRecord[] = extracted.submissions.map((raw, idx) => {
    const sourceId = sanitizeFirestoreId(raw.id ?? raw.submissionId, 'sub');
    const jobId = sanitizeFirestoreId(raw.jobId, 'job');
    const clientId = sanitizeFirestoreId(raw.clientId, 'cli');
    const candidateId = sanitizeFirestoreId(raw.candidateId, 'cand');
    const candidateName = asString(raw.candidateName, 120);
    const jobTitle = asString(raw.jobTitle, 140);

    if (!jobId || !candidateId) {
      warnings.push({
        category: 'submissions',
        recordLabel: `${candidateName || 'Candidate'} → ${jobTitle || `Submission #${idx + 1}`}`,
        message: 'Missing jobId or candidateId reference; may be skipped if link cannot be resolved.',
        severity: 'blocking',
      });
    }

    const rawJobType = asString(raw.jobType, 30).toLowerCase();
    const jobType: JobType = rawJobType === 'lead' ? 'Lead' : 'Live Job';

    const rawDocType = asString(raw.attachedDocType, 40).toLowerCase();
    const attachedDocType: CandidateDocumentSlot =
      rawDocType === 'candidate_summary'
        ? 'candidate_summary'
        : rawDocType === 'formatted_resume'
          ? 'formatted_resume'
          : jobType === 'Lead'
            ? 'candidate_summary'
            : 'formatted_resume';

    const rawStatus = asString(raw.status, 40);
    const status: SubmissionStatus = (SUBMISSION_STATUSES as readonly string[]).includes(rawStatus)
      ? (rawStatus as SubmissionStatus)
      : 'Submitted';

    return {
      sourceId,
      jobId,
      jobTitle: jobTitle || 'Role Submission',
      jobType,
      clientId,
      clientName: asString(raw.clientName, 120) || 'Client Account',
      candidateId,
      candidateName: candidateName || 'Candidate',
      candidateNumber: asString(raw.candidateNumber, 40) || 'EXP-IMPORTED',
      recipientEmail: asString(raw.recipientEmail, 160),
      emailTemplateId: sanitizeFirestoreId(raw.emailTemplateId, 'tpl'),
      emailSubject: asString(raw.emailSubject, 240) || `Candidate Submission — ${jobTitle || 'Role'}`,
      emailBody: asString(raw.emailBody, 6000) || 'Imported submission record from Expertism Talent Hub.',
      attachedDocType,
      attachedDocName: asString(raw.attachedDocName, 200),
      attachedDocUrl: sanitizeExternalUrl(raw.attachedDocUrl, 400),
      status,
    };
  });

  return {
    ok: true,
    bundle: {
      schema: payloadSchema,
      exportedAt: asString(rootObj.exportedAt, 80),
      sourceApp: asString(rootObj.sourceApp ?? rootObj.source, 120) || 'Expertism Talent Hub',
      mapContextName: mapContextName || undefined,
      strippedDebugFieldCount,
      clients,
      contacts,
      jobs,
      candidates,
      submissions,
      resumes,
      emailTemplates,
      warnings,
    },
  };
}

export interface CategoryPreviewCount {
  category: TransferEntityCategory;
  label: string;
  incoming: number;
  matchingExisting: number;
  newRecords: number;
}

export function computeImportPreviewStats(
  bundle: ValidatedTransferBundle,
  existing: {
    clients: Client[];
    contacts?: Contact[];
    jobs: Job[];
    candidates: Candidate[];
    submissions: Submission[];
    emailTemplates: EmailTemplate[];
  }
): CategoryPreviewCount[] {
  const clientIds = new Set(existing.clients.map((c) => c.id));
  const existingContactList = existing.contacts ?? [];
  const contactIds = new Set(existingContactList.map((c) => c.id));
  const jobIds = new Set(existing.jobs.map((j) => j.id));
  const candidateIds = new Set(existing.candidates.map((c) => c.id));
  const submissionIds = new Set(existing.submissions.map((s) => s.id));
  const templateIds = new Set(existing.emailTemplates.map((t) => t.id));

  const clientMatches = bundle.clients.filter((c) => c.sourceId && clientIds.has(c.sourceId)).length;
  const contactMatches = bundle.contacts.filter((c) => c.sourceId && contactIds.has(c.sourceId)).length;
  const jobMatches = bundle.jobs.filter((j) => j.sourceId && jobIds.has(j.sourceId)).length;
  const candidateMatches = bundle.candidates.filter((c) => c.sourceId && candidateIds.has(c.sourceId)).length;
  const submissionMatches = bundle.submissions.filter((s) => s.sourceId && submissionIds.has(s.sourceId)).length;
  const templateMatches = bundle.emailTemplates.filter((t) => t.sourceId && templateIds.has(t.sourceId)).length;

  const incomingCandIds = new Set(bundle.candidates.map((c) => c.sourceId).filter(Boolean));
  const resumeMatches = bundle.resumes.filter(
    (r) =>
      (r.candidateId && (candidateIds.has(r.candidateId) || incomingCandIds.has(r.candidateId))) ||
      (r.candidateNumber &&
        (existing.candidates.some((c) => c.candidateNumber === r.candidateNumber) ||
          bundle.candidates.some((c) => c.candidateNumber === r.candidateNumber))) ||
      (r.candidateEmail &&
        (existing.candidates.some((c) => c.email.toLowerCase() === r.candidateEmail.toLowerCase()) ||
          bundle.candidates.some((c) => c.email.toLowerCase() === r.candidateEmail.toLowerCase())))
  ).length;

  return [
    {
      category: 'clients',
      label: 'Clients & Leads',
      incoming: bundle.clients.length,
      matchingExisting: clientMatches,
      newRecords: bundle.clients.length - clientMatches,
    },
    {
      category: 'contacts',
      label: 'Contacts',
      incoming: bundle.contacts.length,
      matchingExisting: contactMatches,
      newRecords: bundle.contacts.length - contactMatches,
    },
    {
      category: 'jobs',
      label: 'Jobs & Leads',
      incoming: bundle.jobs.length,
      matchingExisting: jobMatches,
      newRecords: bundle.jobs.length - jobMatches,
    },
    {
      category: 'candidates',
      label: 'Candidates',
      incoming: bundle.candidates.length,
      matchingExisting: candidateMatches,
      newRecords: bundle.candidates.length - candidateMatches,
    },
    {
      category: 'submissions',
      label: 'Submissions',
      incoming: bundle.submissions.length,
      matchingExisting: submissionMatches,
      newRecords: bundle.submissions.length - submissionMatches,
    },
    {
      category: 'resumes',
      label: 'Resumes',
      incoming: bundle.resumes.length,
      matchingExisting: resumeMatches,
      newRecords: Math.max(0, bundle.resumes.length - resumeMatches),
    },
    {
      category: 'emailTemplates',
      label: 'Email Templates',
      incoming: bundle.emailTemplates.length,
      matchingExisting: templateMatches,
      newRecords: bundle.emailTemplates.length - templateMatches,
    },
  ];
}
