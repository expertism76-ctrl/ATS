import {
  APPLICATION_STAGES,
  CANDIDATE_STAGES,
  CLIENT_STATUSES,
  EMPTY_DOC_REF,
  FIELD_LIMITS,
  JOB_STATUSES,
  NOTICE_PERIOD_OPTIONS,
  type Application,
  type ApplicationStage,
  type Candidate,
  type CandidateDocRef,
  type CandidateDocumentSlot,
  type CandidateStage,
  type Client,
  type ClientContact,
  type ClientStatus,
  type ContactStage,
  type EducationEntry,
  type EmailTemplate,
  type Job,
  type JobStatus,
  type JobType,
  type NoticePeriodOption,
  type SalaryFrequencyOption,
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
  const cleaned = trimmed.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  if (!cleaned) return '';
  if (/^[a-zA-Z0-9_-]{1,128}$/.test(cleaned)) {
    return cleaned;
  }
  return `${prefix}_${Date.now()}`;
}

export function sanitizeExternalUrl(raw: unknown, maxLen = 400): string {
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

function asStringArray(val: unknown, maxItems: number, maxLen = 120): string[] {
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
  company_type: string;
  company_name: string;
  reg_number: string;
  industry: string;
  about_us: string;
  website: string;
  status: ClientStatus;
  location: string;
  estimated_deal_value: number;
  fee_terms: string;
  next_follow_up: string;
  // Optional inline primary contact info to spawn a relational client_contacts row
  primaryContactName: string;
  primaryContactTitle: string;
  primaryContactEmail: string;
  primaryContactPhone: string;
}

export interface ImportedContactRecord {
  sourceId: string;
  client_id: string | null;
  clientName: string;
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

export interface ImportedJobRecord {
  sourceId: string;
  title: string;
  job_type: JobType;
  client_id: string;
  clientName: string;
  hiring_manager_id: string | null;
  department: string;
  location: string;
  employment_type: string;
  rate_or_salary_range: string;
  fee_percentage: number;
  status: JobStatus;
  priority: 'Normal' | 'High' | 'Urgent';
  description: string;
  required_skills: string[];
}

export interface ImportedCandidateRecord {
  sourceId: string;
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
  current_location: string;
  citizenship: string;
  passport_number: string;
  id_number: string;
  date_of_birth: string;
  notice_period: string;
  current_salary: number;
  expected_salary: number;
  salary_frequency: SalaryFrequencyOption;
  experience_years: number;
  candidate_summary: string;
  speculative_pitch: string;
  skill_set: string[];
  workHistory: WorkHistoryEntry[];
  education: EducationEntry[];
  certifications: string[];
  languages: string[];
  source_file_name: string;
  candidate_stage: CandidateStage;
  assignedJobId: string;
  recruiterNotes: string;
  formatted_resume_doc: CandidateDocRef;
  candidate_summary_doc: CandidateDocRef;
}

export interface ImportedSubmissionRecord {
  sourceId: string;
  job_id: string;
  jobTitle: string;
  jobType: JobType;
  client_id: string | null;
  clientName: string;
  candidate_id: string;
  candidateName: string;
  legacy_code: string;
  recipient_email: string;
  email_template_id: string;
  email_subject: string;
  email_body: string;
  attached_doc_type: CandidateDocumentSlot;
  attached_doc_name: string;
  attached_doc_url: string;
  stage: ApplicationStage;
  status: string;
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
  'about_us',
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
        if (
          approxKeyCount > 0 &&
          normKey !== 'company' &&
          normKey !== 'client' &&
          normKey !== 'formattedresumedoc' &&
          normKey !== 'candidatesummarydoc'
        ) {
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
    .slice(0, 15)
    .map((w) => {
      const highlights = asString(w.highlights ?? w.summary ?? w.description, 1200);
      return {
        company: asString(w.company ?? w.employer, 120) || 'Company',
        role: asString(w.role ?? w.job_title ?? w.title, 120) || 'Role',
        period: asString(w.period ?? w.dates, 80),
        industry: asString(w.industry, 100),
        highlights,
        anonymizedSummary: asString(w.anonymizedSummary ?? w.anonymized_summary, 1200) || highlights,
      };
    });
}

function normalizeEducationInput(raw: unknown): EducationEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(isPlainObject)
    .slice(0, 10)
    .map((e) => ({
      institution: asString(e.institution ?? e.school, 140) || 'Institution',
      degree: asString(e.degree ?? e.qualification, 140),
      year: asString(e.year ?? e.graduationYear ?? e.end_date, 40),
    }));
}

export function validateAndNormalizeTransferPayload(rawInput: unknown):
  | { ok: true; bundle: ValidatedTransferBundle }
  | { ok: false; error: string } {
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
    if (res.error) return { ok: false, error: res.error };
    extracted[cat] = res.items;
  }

  if ('companies' in entityContainer && entityContainer.companies != null) {
    const companiesRes = extractEntityCollection({ clients: entityContainer.companies }, 'clients');
    if (companiesRes.error) {
      return { ok: false, error: companiesRes.error.replace('"clients"', '"companies"') };
    }
    extracted.clients = [...extracted.clients, ...companiesRes.items];
  }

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
        raw.source_id,
      'cli'
    );
    const company_name = asString(
      raw.company_name ?? raw.companyName ?? raw.name ?? raw.company,
      160
    );
    if (!company_name) {
      warnings.push({
        category: 'clients',
        recordLabel: `Client #${idx + 1}`,
        message: 'Missing company_name; defaulted to "Unnamed Account".',
        severity: 'warning',
      });
    }

    const rawRel = asString(
      raw.status ?? raw.relationshipType ?? raw.relationship_type ?? raw.type,
      30
    ).toLowerCase();
    const status: ClientStatus =
      (CLIENT_STATUSES as readonly string[]).includes(asString(raw.status, 30))
        ? (asString(raw.status, 30) as ClientStatus)
        : rawRel === 'inactive'
          ? 'Inactive'
          : rawRel === 'customer' || rawRel === 'active' || rawRel === 'client'
            ? 'Active'
            : 'Lead';

    const rawContacts = Array.isArray(raw.contacts) ? raw.contacts.filter(isPlainObject) : [];
    for (const nc of rawContacts) {
      const ncName = asString(nc.fullName ?? nc.full_name ?? nc.name, 160);
      const ncEmail = asString(nc.email ?? nc.work_email, FIELD_LIMITS.email);
      const ncPhone = asString(nc.phone ?? nc.mobilePhone ?? nc.mobile_phone, FIELD_LIMITS.phone);
      const ncLinkedin = asString(nc.linkedinUrl ?? nc.linkedin_url ?? nc.linkedin, FIELD_LIMITS.url);
      const isPlaceholderSeat =
        ncName.toLowerCase().startsWith('target ') && !ncEmail && !ncPhone && !ncLinkedin;
      if (!isPlaceholderSeat && (ncName || ncEmail)) {
        nestedClientContacts.push({
          ...nc,
          company_id: nc.company_id ?? nc.companyId ?? nc.client_id ?? nc.clientId ?? sourceId,
          company_name:
            nc.company_name ?? nc.companyName ?? nc.client_name ?? nc.clientName ?? (company_name || 'Unnamed Account'),
        });
      }
    }

    const preferredContact =
      rawContacts.find((c) => asString(c.email, 160) || asString(c.phone, 40)) ||
      rawContacts[0] ||
      null;

    const primaryContactName =
      asString(raw.primaryContactName ?? raw.primary_contact_name ?? raw.contactName, 160) ||
      (preferredContact
        ? asString(preferredContact.fullName ?? preferredContact.full_name ?? preferredContact.name, 160)
        : '');
    const primaryContactTitle =
      asString(raw.primaryContactTitle ?? raw.primary_contact_title ?? raw.contactTitle, 140) ||
      (preferredContact
        ? asString(preferredContact.jobTitle ?? preferredContact.job_title ?? preferredContact.title, 140)
        : '');
    const primaryContactEmail =
      asString(
        raw.primaryContactEmail ?? raw.primary_contact_email ?? raw.contactEmail ?? raw.email,
        FIELD_LIMITS.email
      ) || (preferredContact ? asString(preferredContact.email, FIELD_LIMITS.email) : '');
    const primaryContactPhone =
      asString(
        raw.primaryContactPhone ?? raw.primary_contact_phone ?? raw.contactPhone ?? raw.phone,
        FIELD_LIMITS.phone
      ) || (preferredContact ? asString(preferredContact.phone, FIELD_LIMITS.phone) : '');

    const directAbout = asString(raw.about_us ?? raw.notes ?? raw.description, FIELD_LIMITS.longText);
    const enrichedAbout =
      directAbout ||
      [
        asString(raw.headhuntingAngle, 600) ? `BD Angle: ${asString(raw.headhuntingAngle, 600)}` : '',
        asStringArray(raw.coreTechStack, 15, 80).length > 0
          ? `Core Stack: ${asStringArray(raw.coreTechStack, 15, 80).join(', ')}`
          : '',
        mapContextName ? `Talent Hub Map: ${mapContextName}` : '',
      ]
        .filter(Boolean)
        .join('\n\n')
        .slice(0, FIELD_LIMITS.longText);

    return {
      sourceId,
      company_type: asString(raw.company_type ?? raw.companyTier ?? raw.relationshipType, 120),
      company_name: company_name || 'Unnamed Account',
      reg_number: asString(raw.reg_number ?? raw.regNumber, 80),
      industry: asString(raw.industry ?? raw.sicSector, 120),
      about_us: enrichedAbout,
      website: sanitizeExternalUrl(raw.website ?? raw.url ?? raw.domain, 300),
      status,
      location: asString(raw.location ?? raw.region ?? raw.city, 160),
      estimated_deal_value: Math.round(
        asNumber(raw.estimated_deal_value ?? raw.estimatedDealValue ?? raw.dealValue, 0, 100000000)
      ),
      fee_terms: asString(raw.fee_terms ?? raw.feeTerms, 120),
      next_follow_up: asString(raw.next_follow_up ?? raw.nextFollowUp, 40),
      primaryContactName,
      primaryContactTitle,
      primaryContactEmail,
      primaryContactPhone,
    };
  });

  // 2. Client Contacts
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
    const rawCliId = sanitizeFirestoreId(
      raw.company_id ??
        raw.companyId ??
        raw.client_id ??
        raw.clientId ??
        nestedCompanyObj?.id ??
        nestedCompanyObj?.company_id,
      'cli'
    );
    const clientName = asString(
      raw.company_name ??
        raw.companyName ??
        raw.client_name ??
        raw.clientName ??
        raw.company ??
        nestedCompanyObj?.company_name ??
        nestedCompanyObj?.name,
      160
    );
    const first_name = asString(raw.first_name ?? raw.firstName, 120);
    const last_name = asString(raw.last_name ?? raw.lastName, 120);
    const fullNameFromParts = [first_name, last_name].filter(Boolean).join(' ');
    const full_name = asString(
      raw.full_name ?? raw.fullName ?? raw.name ?? fullNameFromParts,
      160
    );
    const email = asString(raw.email ?? raw.work_email ?? raw.email_address, FIELD_LIMITS.email);

    if (!full_name) {
      warnings.push({
        category: 'contacts',
        recordLabel: `Contact #${idx + 1}`,
        message: 'Missing full_name; defaulted to "Unnamed Contact".',
        severity: 'warning',
      });
    }
    if (!rawCliId && !clientName) {
      warnings.push({
        category: 'contacts',
        recordLabel: full_name || email || `Contact #${idx + 1}`,
        message: 'No company specified; will be imported with client_id = null.',
        severity: 'warning',
      });
    }

    const stageRaw = asString(raw.contact_stage ?? raw.type, 30).toLowerCase();
    const contact_stage: ContactStage = stageRaw === 'lead' ? 'Lead' : 'Active';

    return {
      sourceId,
      client_id: rawCliId || null,
      clientName,
      first_name,
      last_name,
      full_name: full_name || 'Unnamed Contact',
      email,
      secondary_email: asString(raw.secondary_email ?? raw.secondaryEmail, FIELD_LIMITS.email),
      job_title: asString(raw.job_title ?? raw.jobTitle ?? raw.role ?? raw.title, 140),
      department: asString(raw.department ?? raw.function, 120),
      division: asString(raw.division, 120),
      team: asString(raw.team, 120),
      work_phone: asString(raw.work_phone ?? raw.phone ?? raw.direct_phone, FIELD_LIMITS.phone),
      mobile: asString(raw.mobile ?? raw.mobilePhone ?? raw.mobile_phone, FIELD_LIMITS.phone),
      linkedin_url: sanitizeExternalUrl(raw.linkedin_url ?? raw.linkedinUrl ?? raw.linkedin, FIELD_LIMITS.url),
      is_primary_contact: Boolean(raw.is_primary_contact ?? raw.isPrimary ?? raw.is_primary),
      contact_stage,
      mailing_street: asString(raw.mailing_street ?? raw.street, 240),
      mailing_city: asString(raw.mailing_city ?? raw.city, 120),
      mailing_state: asString(raw.mailing_state ?? raw.state, 120),
      mailing_zip: asString(raw.mailing_zip ?? raw.zip, 40),
      mailing_country: asString(raw.mailing_country ?? raw.country, 120),
      owner_name: asString(raw.owner_name, 120),
      source: asString(raw.source, 120),
      opt_in_status: asString(raw.opt_in_status, 120),
      email_opt_out: Boolean(raw.email_opt_out),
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
      raw.title ?? raw.job_title ?? raw.jobTitle ?? raw.roleTitle ?? raw.name,
      160
    );
    const client_id = sanitizeFirestoreId(
      raw.company_id ??
        raw.companyId ??
        raw.client_id ??
        raw.clientId ??
        nestedCompanyObj?.id ??
        nestedCompanyObj?.company_id,
      'cli'
    );
    const clientName = asString(
      raw.company_name ??
        raw.companyName ??
        raw.client_name ??
        raw.clientName ??
        raw.company ??
        nestedCompanyObj?.company_name ??
        nestedCompanyObj?.name,
      160
    );

    if (!title) {
      warnings.push({
        category: 'jobs',
        recordLabel: `Job #${idx + 1}`,
        message: 'Missing job title; defaulted to "Untitled Role".',
        severity: 'warning',
      });
    }
    if (!client_id && !clientName) {
      warnings.push({
        category: 'jobs',
        recordLabel: title || `Job #${idx + 1}`,
        message: 'Missing linked client_id and company_name; job cannot be linked to a client.',
        severity: 'blocking',
      });
    }

    const rawJobType = asString(raw.job_type ?? raw.jobType ?? raw.type, 30).toLowerCase();
    const rawStatusStr = asString(raw.status, 40);
    const job_type: JobType =
      rawJobType === 'lead' || (!rawJobType && rawStatusStr.toUpperCase() === 'LEAD')
        ? 'Lead'
        : 'Live Job';

    const rawStatusLower = rawStatusStr.toLowerCase();
    const status: JobStatus = (JOB_STATUSES as readonly string[]).includes(rawStatusStr)
      ? (rawStatusStr as JobStatus)
      : rawStatusLower.includes('hold') || rawStatusLower.includes('pause')
        ? 'On Hold'
        : rawStatusLower === 'filled'
          ? 'Filled'
          : rawStatusLower === 'closed' || rawStatusLower === 'archived'
            ? 'Closed'
            : 'Open';

    const daysOpen = raw.daysOpen !== undefined ? asNumber(raw.daysOpen, 0, 3650) : 0;
    const rawPriority = asString(raw.priority, 30);
    const priority: 'Normal' | 'High' | 'Urgent' =
      rawPriority === 'Urgent' || rawPriority === 'High'
        ? rawPriority
        : daysOpen >= 40
          ? 'Urgent'
          : daysOpen >= 15
            ? 'High'
            : 'Normal';

    const required_skills = asStringArray(
      raw.required_skills ?? raw.requiredSkills ?? raw.skills ?? raw.techStack,
      30,
      120
    );

    const seniority = asString(raw.seniority, 60) || mapContextSeniority;
    const rate_or_salary_range = asString(
      raw.rate_or_salary_range ??
        raw.compensationRange ??
        raw.compensation_range ??
        raw.salaryRange ??
        raw.compensation,
      120
    );

    let description = asString(raw.description, 6000);
    if (!description && required_skills.length > 0) {
      description = `Tech Stack: ${required_skills.join(', ')}`;
    }

    return {
      sourceId,
      title: title || 'Untitled Role',
      job_type,
      client_id,
      clientName,
      hiring_manager_id: sanitizeFirestoreId(raw.hiring_manager_id, 'cnt') || null,
      department: asString(raw.department ?? raw.function ?? seniority, 100),
      location: asString(raw.location ?? raw.region, 140),
      employment_type: asString(raw.employment_type ?? raw.employmentType ?? 'Full-Time', 80) || 'Full-Time',
      rate_or_salary_range,
      fee_percentage: Math.round(asNumber(raw.fee_percentage ?? raw.feePercentage, 0, 100) * 100) / 100,
      status,
      priority,
      description,
      required_skills,
    };
  });

  // 4. Candidates
  const candidates: ImportedCandidateRecord[] = extracted.candidates.map((raw, idx) => {
    const sourceId = sanitizeFirestoreId(raw.id ?? raw.candidateId, 'cand');
    const first_name = asString(raw.first_name ?? raw.firstName, 120);
    const last_name = asString(raw.last_name ?? raw.lastName, 120);
    const full_name = asString(
      raw.full_name ?? raw.fullName ?? raw.name ?? [first_name, last_name].filter(Boolean).join(' '),
      160
    );
    const email = asString(raw.email, FIELD_LIMITS.email);
    const mobile = asString(raw.mobile ?? raw.whatsappPhone ?? raw.phone, FIELD_LIMITS.phone);

    if (!full_name) {
      warnings.push({
        category: 'candidates',
        recordLabel: `Candidate #${idx + 1}`,
        message: 'Missing full_name; defaulted to "Unnamed Candidate".',
        severity: 'warning',
      });
    }

    const rawNotice = asString(raw.notice_period ?? raw.noticePeriod, 80);
    const notice_period: NoticePeriodOption | string = (NOTICE_PERIOD_OPTIONS as readonly string[]).includes(rawNotice)
      ? rawNotice
      : rawNotice;

    const rawFreq = asString(raw.salary_frequency ?? raw.salaryFrequency, 30);
    const salary_frequency: SalaryFrequencyOption =
      rawFreq === 'Per Month' || rawFreq === 'Per Hour' || rawFreq === 'Per Annum' ? rawFreq : '';

    const rawStage = asString(raw.candidate_stage ?? raw.stage, 40);
    const candidate_stage: CandidateStage = (CANDIDATE_STAGES as readonly string[]).includes(rawStage)
      ? (rawStage as CandidateStage)
      : rawStage === 'Screening'
        ? 'Screened'
        : rawStage === 'Interviewing'
          ? 'Interview'
          : 'Sourced';

    const street = asString(raw.street ?? raw.suburb, 240);
    const city = asString(raw.city, 120);
    const state_province = asString(raw.state_province ?? raw.state, 120);
    const current_location =
      asString(raw.current_location ?? raw.location, 240) || [street, city, state_province].filter(Boolean).join(', ');
    const citizenship = asString(raw.citizenship, 120);
    const isSa = citizenship.toLowerCase().includes('south africa');
    const candidate_summary = asString(raw.candidate_summary ?? raw.summary, 6000);

    return {
      sourceId,
      legacy_code: asString(raw.legacy_code ?? raw.candidateNumber ?? raw.refNumber, 80),
      first_name,
      last_name,
      full_name: full_name || 'Unnamed Candidate',
      current_job_title: asString(raw.current_job_title ?? raw.currentTitle ?? raw.title, 160),
      current_employer: asString(raw.current_employer, 160),
      email,
      secondary_email: asString(raw.secondary_email, FIELD_LIMITS.email),
      mobile,
      phone: asString(raw.phone ?? raw.secondPhone, FIELD_LIMITS.phone),
      linkedin_url: sanitizeExternalUrl(raw.linkedin_url ?? raw.linkedinUrl ?? raw.linkedin, FIELD_LIMITS.url),
      sharepoint_url: sanitizeExternalUrl(raw.sharepoint_url, FIELD_LIMITS.url),
      street,
      city,
      state_province,
      current_location,
      citizenship,
      passport_number: isSa ? '' : asString(raw.passport_number ?? raw.passportNumber, 80),
      id_number: asString(raw.id_number ?? raw.idNumber, 80),
      date_of_birth: asString(raw.date_of_birth ?? raw.dateOfBirth, 40),
      notice_period,
      current_salary: Math.round(asNumber(raw.current_salary ?? raw.currentSalary ?? raw.salary, 0, 100000000)),
      expected_salary: Math.round(asNumber(raw.expected_salary ?? raw.expectedSalary, 0, 100000000)),
      salary_frequency,
      experience_years: Math.round(asNumber(raw.experience_years ?? raw.yearsExperience, 0, 80) * 10) / 10,
      candidate_summary,
      speculative_pitch: asString(raw.speculative_pitch ?? raw.speculativePitch, 4000) || candidate_summary.slice(0, 4000),
      skill_set: asStringArray(raw.skill_set ?? raw.skills, 50, 160),
      workHistory: normalizeWorkHistoryInput(raw.workHistory),
      education: normalizeEducationInput(raw.education),
      certifications: asStringArray(raw.certifications, FIELD_LIMITS.certificationsMax, 160),
      languages: asStringArray(raw.languages, FIELD_LIMITS.languagesMax, 80),
      source_file_name: asString(raw.source_file_name ?? raw.sourceFileName, 200),
      candidate_stage,
      assignedJobId: sanitizeFirestoreId(raw.assignedJobId ?? raw.jobId, 'job'),
      recruiterNotes: asString(raw.recruiterNotes ?? raw.notes, FIELD_LIMITS.longText),
      formatted_resume_doc: normalizeDocRefInput(raw.formatted_resume_doc ?? raw.formattedResumeDoc),
      candidate_summary_doc: normalizeDocRefInput(raw.candidate_summary_doc ?? raw.candidateSummaryDoc),
    };
  });

  // 5. Resumes
  const resumes: ImportedResumeRecord[] = extracted.resumes.map((raw, idx) => {
    const sourceId = sanitizeFirestoreId(raw.id ?? raw.resumeId, 'res');
    const candidateId = sanitizeFirestoreId(raw.candidateId ?? raw.candidate_id, 'cand');
    const candidateNumber = asString(raw.candidateNumber ?? raw.legacy_code, 80);
    const candidateEmail = asString(raw.candidateEmail ?? raw.email, FIELD_LIMITS.email);
    const candidateName = asString(raw.candidateName ?? raw.full_name ?? raw.fullName, 160);
    const rawSlot = asString(raw.documentType ?? raw.docType ?? raw.slot ?? raw.type, 40).toLowerCase();
    const documentType: CandidateDocumentSlot =
      rawSlot.includes('summary') || rawSlot.includes('speculative')
        ? 'candidate_summary'
        : 'formatted_resume';

    if (!candidateId && !candidateNumber && !candidateEmail && !candidateName) {
      warnings.push({
        category: 'resumes',
        recordLabel: `Resume #${idx + 1}`,
        message: 'No candidate reference to link resume to a candidate.',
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
      summary: asString(raw.summary ?? raw.intro ?? raw.customIntro, 6000),
      speculativePitch: asString(raw.speculativePitch, 4000),
      skills: asStringArray(raw.skills, 50, 160),
      workHistory: normalizeWorkHistoryInput(raw.workHistory),
    };
  });

  // 6. Email Templates
  const emailTemplates: ImportedEmailTemplateRecord[] = extracted.emailTemplates.map((raw, idx) => {
    const sourceId = sanitizeFirestoreId(raw.id ?? raw.templateId, 'tpl');
    const name = asString(raw.name, 120);
    const subject = asString(raw.subject, 240);
    const body = asString(raw.body, 6000);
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

  // 7. Applications / Submissions
  const submissions: ImportedSubmissionRecord[] = extracted.submissions.map((raw, idx) => {
    const sourceId = sanitizeFirestoreId(raw.id ?? raw.submissionId, 'app');
    const job_id = sanitizeFirestoreId(raw.job_id ?? raw.jobId, 'job');
    const client_id = sanitizeFirestoreId(raw.client_id ?? raw.clientId, 'cli') || null;
    const candidate_id = sanitizeFirestoreId(raw.candidate_id ?? raw.candidateId, 'cand');
    const candidateName = asString(raw.candidateName, 160);
    const jobTitle = asString(raw.jobTitle, 160);

    if (!job_id || !candidate_id) {
      warnings.push({
        category: 'submissions',
        recordLabel: `${candidateName || 'Candidate'} → ${jobTitle || `Application #${idx + 1}`}`,
        message: 'Missing job_id or candidate_id reference; may be skipped if link cannot be resolved.',
        severity: 'blocking',
      });
    }

    const rawJobType = asString(raw.jobType, 30).toLowerCase();
    const jobType: JobType = rawJobType === 'lead' ? 'Lead' : 'Live Job';
    const rawDocType = asString(raw.attached_doc_type ?? raw.attachedDocType, 40).toLowerCase();
    const attached_doc_type: CandidateDocumentSlot =
      rawDocType === 'candidate_summary'
        ? 'candidate_summary'
        : rawDocType === 'formatted_resume'
          ? 'formatted_resume'
          : jobType === 'Lead'
            ? 'candidate_summary'
            : 'formatted_resume';

    const rawStage = asString(raw.stage ?? raw.status, 40);
    const stage: ApplicationStage = (APPLICATION_STAGES as readonly string[]).includes(rawStage)
      ? (rawStage as ApplicationStage)
      : 'Submitted';

    return {
      sourceId,
      job_id,
      jobTitle: jobTitle || 'Role Application',
      jobType,
      client_id,
      clientName: asString(raw.clientName, 160) || 'Client Account',
      candidate_id,
      candidateName: candidateName || 'Candidate',
      legacy_code: asString(raw.candidateNumber ?? raw.legacy_code, 80) || 'EXP-IMPORTED',
      recipient_email: asString(raw.recipient_email ?? raw.recipientEmail, 180),
      email_template_id: sanitizeFirestoreId(raw.email_template_id ?? raw.emailTemplateId, 'tpl'),
      email_subject:
        asString(raw.email_subject ?? raw.emailSubject, 240) || `Candidate Submission — ${jobTitle || 'Role'}`,
      email_body:
        asString(raw.email_body ?? raw.emailBody, 6000) || 'Imported application record.',
      attached_doc_type,
      attached_doc_name: asString(raw.attached_doc_name ?? raw.attachedDocName, 200),
      attached_doc_url: sanitizeExternalUrl(raw.attached_doc_url ?? raw.attachedDocUrl, 400),
      stage,
      status: asString(raw.status, 80) || stage,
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
    contacts?: ClientContact[];
    jobs: Job[];
    candidates: Candidate[];
    applications?: Application[];
    submissions?: Application[];
    emailTemplates: EmailTemplate[];
  }
): CategoryPreviewCount[] {
  const clientIds = new Set(existing.clients.map((c) => c.id));
  const existingContactList = existing.contacts ?? [];
  const contactIds = new Set(existingContactList.map((c) => c.id));
  const jobIds = new Set(existing.jobs.map((j) => j.id));
  const candidateIds = new Set(existing.candidates.map((c) => c.id));
  const existingApps = existing.applications ?? existing.submissions ?? [];
  const submissionIds = new Set(existingApps.map((s) => s.id));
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
        (existing.candidates.some((c) => c.legacy_code === r.candidateNumber) ||
          bundle.candidates.some((c) => c.legacy_code === r.candidateNumber))) ||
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
      label: 'Client Contacts',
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
      label: 'Applications',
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
