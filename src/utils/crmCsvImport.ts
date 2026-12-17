import { parseCsvText } from './zohoRecruitCsv';
import {
  EXPERTISM_TRANSFER_SCHEMA,
  validateAndNormalizeTransferPayload,
  type ValidatedTransferBundle,
} from './talentHubImport';

export type CrmCsvEntityRole = 'clients' | 'contacts' | 'jobs' | 'ignored';

export interface ParsedCrmCsvFile {
  id: string;
  fileName: string;
  sizeBytes: number;
  headers: string[];
  rows: Record<string, string>[];
  detectedRole: CrmCsvEntityRole;
  assignedRole: CrmCsvEntityRole;
  detectionReason: string;
}

export interface CrmCsvAssemblyResult {
  bundle: ValidatedTransferBundle | null;
  error: string | null;
  stats: {
    clientRows: number;
    contactRows: number;
    jobRows: number;
    ignoredFiles: number;
    contactsMissingCompany: number;
    jobsMissingCompany: number;
  };
  incomingClientOptions: Array<{ sourceId: string; companyName: string }>;
}

function normalizeHeader(header: string): string {
  return header.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function getField(row: Record<string, string>, aliases: string[]): string {
  for (const alias of aliases) {
    if (alias in row && row[alias]) {
      return row[alias].trim();
    }
    const norm = normalizeHeader(alias);
    if (norm in row && row[norm]) {
      return row[norm].trim();
    }
  }
  return '';
}

function parseCsvBoolean(raw: string): boolean {
  const norm = raw.trim().toLowerCase();
  return norm === 'true' || norm === 'yes' || norm === 'y' || norm === '1' || norm === 'primary';
}

function parseSkillsList(raw: string): string[] {
  if (!raw.trim()) return [];
  return raw
    .split(/[;,|]/g)
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 25);
}

function countMatchingHeaders(normHeaders: Set<string>, candidates: string[]): number {
  let count = 0;
  for (const candidate of candidates) {
    if (normHeaders.has(normalizeHeader(candidate))) {
      count += 1;
    }
  }
  return count;
}

export function detectCrmCsvRole(
  fileName: string,
  headers: string[],
  rowCount: number,
  preferredHint?: 'clients' | 'contacts' | 'jobs' | null
): { role: CrmCsvEntityRole; reason: string } {
  if (headers.length === 0 || rowCount === 0) {
    return {
      role: 'ignored',
      reason: headers.length === 0 ? 'Empty file' : 'Header-only CSV (0 data rows)',
    };
  }

  const lowerName = fileName.toLowerCase();
  const normSet = new Set(headers.map(normalizeHeader));

  let clientScore = 0;
  let contactScore = 0;
  let jobScore = 0;

  // Filename signals
  if (/(client|compan|account|prospect|lead)/.test(lowerName) && !/job|vacanc|opening|role/.test(lowerName)) {
    clientScore += 4;
  }
  if (/(contact|people|stakeholder|hiring.?manager|person)/.test(lowerName)) {
    contactScore += 4;
  }
  if (/(job|vacanc|requisition|opening|role|position)/.test(lowerName)) {
    jobScore += 4;
  }

  // Client column signals
  clientScore +=
    countMatchingHeaders(normSet, [
      'relationship type',
      'pipeline stage',
      'estimated deal value',
      'deal value',
      'fee terms',
      'next follow up',
      'primary contact',
      'primary contact name',
      'primary contact email',
      'primary contact phone',
      'industry',
      'website',
      'company tier',
      'account owner',
      'annual revenue',
    ]) * 2;
  if (normSet.has('company name') || normSet.has('account name') || normSet.has('client name')) {
    clientScore += 2;
  }

  // Contact column signals
  contactScore +=
    countMatchingHeaders(normSet, [
      'first name',
      'last name',
      'full name',
      'contact name',
      'is primary',
      'primary contact',
      'mobile',
      'mobile phone',
      'whatsapp',
      'linkedin',
      'linkedin url',
      'linkedin profile',
      'email',
      'work email',
      'email address',
      'salutation',
    ]) * 2;
  if (normSet.has('job title') || normSet.has('designation')) {
    contactScore += 1;
  }

  // Job column signals
  jobScore +=
    countMatchingHeaders(normSet, [
      'posting title',
      'role title',
      'job type',
      'employment type',
      'work type',
      'compensation',
      'compensation range',
      'salary range',
      'salary min',
      'salary max',
      'fee percentage',
      'placement fee',
      'required skills',
      'tech stack',
      'priority',
      'job status',
      'requisition status',
      'requisition id',
      'job opening id',
      'job description',
      'number of positions',
    ]) * 2;
  if (normSet.has('job title') && (normSet.has('description') || normSet.has('required skills') || normSet.has('skills'))) {
    jobScore += 3;
  }

  // Disambiguate Person vs Job vs Company
  const hasPersonNameCols =
    normSet.has('first name') ||
    normSet.has('last name') ||
    normSet.has('full name') ||
    normSet.has('contact name');
  const hasStrongJobCols =
    normSet.has('fee percentage') ||
    normSet.has('employment type') ||
    normSet.has('compensation range') ||
    normSet.has('required skills') ||
    normSet.has('job type') ||
    normSet.has('posting title');
  const hasStrongClientCols =
    normSet.has('relationship type') ||
    normSet.has('pipeline stage') ||
    normSet.has('estimated deal value') ||
    normSet.has('fee terms');

  if (hasPersonNameCols && !hasStrongJobCols) {
    contactScore += 3;
  }
  if (hasStrongJobCols) {
    jobScore += 4;
  }
  if (hasStrongClientCols && !hasPersonNameCols) {
    clientScore += 4;
  }

  // Tie-break with user's active tab hint if scores are close or zero
  if (preferredHint === 'clients') clientScore += 1;
  if (preferredHint === 'contacts') contactScore += 1;
  if (preferredHint === 'jobs') jobScore += 1;

  const best = [
    { role: 'clients' as const, score: clientScore, label: 'Clients & Leads columns matched' },
    { role: 'contacts' as const, score: contactScore, label: 'Contacts columns matched' },
    { role: 'jobs' as const, score: jobScore, label: 'Jobs & Requisitions columns matched' },
  ].sort((a, b) => b.score - a.score);

  if (best[0].score <= 0) {
    return {
      role: preferredHint ?? 'ignored',
      reason: preferredHint ? 'Defaulted to current tab' : 'Unrecognized column schema',
    };
  }

  return { role: best[0].role, reason: best[0].label };
}

export async function parseCrmCsvFiles(
  files: File[],
  preferredHint?: 'clients' | 'contacts' | 'jobs' | null
): Promise<ParsedCrmCsvFile[]> {
  const parsed: ParsedCrmCsvFile[] = [];

  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    const text = await file.text();
    const { headers, rows } = parseCsvText(text);
    const detected = detectCrmCsvRole(file.name, headers, rows.length, preferredHint);

    parsed.push({
      id: `${file.name}::${i}`,
      fileName: file.name,
      sizeBytes: file.size,
      headers,
      rows,
      detectedRole: detected.role,
      assignedRole: detected.role,
      detectionReason: detected.reason,
    });
  }

  return parsed;
}

export function buildCrmTransferBundleFromCsvs(params: {
  files: ParsedCrmCsvFile[];
  fallbackClient?: { id: string; companyName: string } | null;
}): CrmCsvAssemblyResult {
  const rawClients: Record<string, unknown>[] = [];
  const rawContacts: Record<string, unknown>[] = [];
  const rawJobs: Record<string, unknown>[] = [];

  let ignoredFiles = 0;
  let contactsMissingCompany = 0;
  let jobsMissingCompany = 0;

  const incomingClientOptions: Array<{ sourceId: string; companyName: string }> = [];
  const seenClientNames = new Set<string>();

  for (const file of params.files) {
    if (file.assignedRole === 'ignored' || file.rows.length === 0) {
      ignoredFiles += 1;
      continue;
    }

    if (file.assignedRole === 'clients') {
      for (const row of file.rows) {
        const sourceId = getField(row, [
          'id',
          'client_id',
          'client id',
          'company_id',
          'company id',
          'account_id',
          'account id',
          'record id',
          'source_id',
          'zoho_id',
        ]);
        const companyName = getField(row, [
          'company_name',
          'company name',
          'company',
          'account_name',
          'account name',
          'account',
          'client_name',
          'client name',
          'client',
          'organization',
          'organisation',
          'organization name',
          'business name',
          'name',
        ]);
        if (!companyName && !sourceId) continue;

        const normalizedName = companyName.trim().toLowerCase();
        if (companyName && !seenClientNames.has(normalizedName)) {
          seenClientNames.add(normalizedName);
          incomingClientOptions.push({ sourceId, companyName });
        }

        rawClients.push({
          id: sourceId || undefined,
          company_name: companyName || 'Unnamed Account',
          relationship_type: getField(row, [
            'relationship_type',
            'relationship type',
            'client_type',
            'client type',
            'account_type',
            'account type',
            'type',
            'category',
            'lead_status',
            'lead status',
          ]),
          pipeline_stage: getField(row, [
            'pipeline_stage',
            'pipeline stage',
            'stage',
            'sales_stage',
            'sales stage',
            'deal_stage',
            'deal stage',
            'status',
          ]),
          industry: getField(row, ['industry', 'sector', 'vertical', 'sic_sector', 'sic sector']),
          website: getField(row, [
            'website',
            'web_site',
            'url',
            'domain',
            'company_website',
            'company website',
            'website_url',
          ]),
          location: getField(row, [
            'location',
            'city',
            'region',
            'hq',
            'headquarters',
            'country',
            'address',
            'billing city',
          ]),
          primary_contact_name: getField(row, [
            'primary_contact_name',
            'primary contact name',
            'primary contact',
            'contact_name',
            'contact name',
            'key_contact',
          ]),
          primary_contact_title: getField(row, [
            'primary_contact_title',
            'primary contact title',
            'contact_title',
            'contact title',
            'primary_title',
          ]),
          primary_contact_email: getField(row, [
            'primary_contact_email',
            'primary contact email',
            'contact_email',
            'contact email',
            'email',
            'work_email',
            'work email',
          ]),
          primary_contact_phone: getField(row, [
            'primary_contact_phone',
            'primary contact phone',
            'contact_phone',
            'contact phone',
            'phone',
            'telephone',
            'company_phone',
            'company phone',
            'mobile',
          ]),
          estimated_deal_value: getField(row, [
            'estimated_deal_value',
            'estimated deal value',
            'deal_value',
            'deal value',
            'est_value',
            'est value',
            'value',
            'potential_value',
            'amount',
          ]),
          fee_terms: getField(row, [
            'fee_terms',
            'fee terms',
            'terms',
            'commercial_terms',
            'commission_terms',
            'fee',
            'retainer_terms',
          ]),
          next_follow_up: getField(row, [
            'next_follow_up',
            'next follow up',
            'follow_up_date',
            'follow up date',
            'followup',
            'next_action_date',
          ]),
          notes: getField(row, [
            'notes',
            'description',
            'comments',
            'summary',
            'account_notes',
            'lead_notes',
            'about',
          ]),
        });
      }
    } else if (file.assignedRole === 'contacts') {
      for (const row of file.rows) {
        const sourceId = getField(row, [
          'id',
          'contact_id',
          'contact id',
          'record id',
          'source_id',
        ]);
        let companyId = getField(row, [
          'company_id',
          'company id',
          'client_id',
          'client id',
          'account_id',
          'account id',
          'parent_company_id',
        ]);
        let companyName = getField(row, [
          'company_name',
          'company name',
          'company',
          'client_name',
          'client name',
          'client',
          'account_name',
          'account name',
          'account',
          'organization',
          'organisation',
          'employer',
        ]);

        const firstName = getField(row, ['first_name', 'first name', 'given_name', 'given name']);
        const lastName = getField(row, ['last_name', 'last name', 'surname', 'family_name', 'family name']);
        const fullName =
          getField(row, ['full_name', 'full name', 'contact_name', 'contact name', 'name']) ||
          [firstName, lastName].filter(Boolean).join(' ');
        const email = getField(row, [
          'email',
          'work_email',
          'work email',
          'email_address',
          'email address',
          'primary_email',
        ]);

        if (!fullName && !email) continue;

        if (!companyId && !companyName) {
          contactsMissingCompany += 1;
          if (params.fallbackClient) {
            companyId = params.fallbackClient.id;
            companyName = params.fallbackClient.companyName;
          }
        }

        const rawIsPrimary = getField(row, [
          'is_primary',
          'is primary',
          'primary',
          'primary_contact',
          'primary contact',
          'main_contact',
        ]);

        rawContacts.push({
          id: sourceId || undefined,
          company_id: companyId || undefined,
          company_name: companyName || undefined,
          full_name: fullName || email,
          first_name: firstName || undefined,
          last_name: lastName || undefined,
          job_title: getField(row, [
            'job_title',
            'job title',
            'title',
            'role',
            'position',
            'designation',
            'role_title',
          ]),
          department: getField(row, ['department', 'dept', 'function', 'team', 'division', 'role_type']),
          email,
          phone: getField(row, [
            'phone',
            'work_phone',
            'work phone',
            'direct_phone',
            'direct phone',
            'telephone',
            'office_phone',
          ]),
          mobile_phone: getField(row, [
            'mobile_phone',
            'mobile phone',
            'mobile',
            'cell',
            'cellphone',
            'whatsapp',
            'whatsapp_phone',
          ]),
          linkedin_url: getField(row, [
            'linkedin_url',
            'linkedin url',
            'linkedin',
            'linkedin_profile',
            'linkedin profile',
          ]),
          is_primary: parseCsvBoolean(rawIsPrimary),
          notes: getField(row, ['notes', 'description', 'comments', 'summary', 'bio']),
        });
      }
    } else if (file.assignedRole === 'jobs') {
      for (const row of file.rows) {
        const sourceId = getField(row, [
          'id',
          'job_id',
          'job id',
          'requisition_id',
          'requisition id',
          'job_opening_id',
          'record id',
          'source_id',
        ]);
        let companyId = getField(row, [
          'company_id',
          'company id',
          'client_id',
          'client id',
          'account_id',
          'account id',
          'parent_company_id',
        ]);
        let companyName = getField(row, [
          'company_name',
          'company name',
          'company',
          'client_name',
          'client name',
          'client',
          'account_name',
          'account name',
          'account',
          'hiring_company',
          'hiring company',
        ]);
        const title = getField(row, [
          'title',
          'job_title',
          'job title',
          'posting_title',
          'posting title',
          'role_title',
          'role title',
          'role',
          'position',
          'job_name',
          'vacancy',
          'name',
        ]);
        if (!title && !sourceId) continue;

        if (!companyId && !companyName) {
          jobsMissingCompany += 1;
          if (params.fallbackClient) {
            companyId = params.fallbackClient.id;
            companyName = params.fallbackClient.companyName;
          }
        }

        const skillsRaw = getField(row, [
          'required_skills',
          'required skills',
          'skills',
          'skill_set',
          'skill set',
          'tech_stack',
          'tech stack',
          'technologies',
        ]);

        rawJobs.push({
          id: sourceId || undefined,
          company_id: companyId || undefined,
          company_name: companyName || undefined,
          title: title || 'Untitled Role',
          job_type: getField(row, ['job_type', 'job type', 'type', 'requisition_type', 'requisition type']),
          department: getField(row, ['department', 'dept', 'function', 'job_function', 'team', 'division']),
          location: getField(row, ['location', 'city', 'region', 'work_location', 'work location', 'country']),
          employment_type: getField(row, [
            'employment_type',
            'employment type',
            'work_type',
            'work type',
            'contract_type',
            'contract type',
          ]),
          compensation_range: getField(row, [
            'compensation_range',
            'compensation range',
            'salary_range',
            'salary range',
            'compensation',
            'salary',
            'package',
            'ctc',
            'pay_range',
            'rate',
          ]),
          salary_min: getField(row, ['salary_min', 'salary min', 'min_salary', 'min salary']) || undefined,
          salary_max: getField(row, ['salary_max', 'salary max', 'max_salary', 'max salary']) || undefined,
          currency: getField(row, ['currency', 'salary_currency']) || undefined,
          fee_percentage: getField(row, [
            'fee_percentage',
            'fee percentage',
            'fee_pct',
            'fee %',
            'fee',
            'commission_percentage',
            'placement_fee',
          ]),
          status: getField(row, ['status', 'job_status', 'job status', 'stage', 'requisition_status']),
          priority: getField(row, ['priority', 'urgency', 'job_priority']),
          description: getField(row, [
            'description',
            'job_description',
            'job description',
            'summary',
            'notes',
            'details',
            'requirements',
          ]),
          required_skills: parseSkillsList(skillsRaw),
        });
      }
    }
  }

  const totalPrepared = rawClients.length + rawContacts.length + rawJobs.length;
  if (totalPrepared === 0) {
    return {
      bundle: null,
      error:
        'No valid Client, Contact, or Job rows found. Verify column headers or assign a file role above.',
      stats: {
        clientRows: 0,
        contactRows: 0,
        jobRows: 0,
        ignoredFiles,
        contactsMissingCompany,
        jobsMissingCompany,
      },
      incomingClientOptions,
    };
  }

  const validated = validateAndNormalizeTransferPayload({
    schema: EXPERTISM_TRANSFER_SCHEMA,
    sourceApp: 'CSV Import',
    clients: rawClients,
    contacts: rawContacts,
    jobs: rawJobs,
  });

  if (!validated.ok) {
    return {
      bundle: null,
      error: validated.error,
      stats: {
        clientRows: rawClients.length,
        contactRows: rawContacts.length,
        jobRows: rawJobs.length,
        ignoredFiles,
        contactsMissingCompany,
        jobsMissingCompany,
      },
      incomingClientOptions,
    };
  }

  return {
    bundle: validated.bundle,
    error: null,
    stats: {
      clientRows: rawClients.length,
      contactRows: rawContacts.length,
      jobRows: rawJobs.length,
      ignoredFiles,
      contactsMissingCompany,
      jobsMissingCompany,
    },
    incomingClientOptions,
  };
}

export function downloadSampleCrmCsv(entity: 'clients' | 'contacts' | 'jobs'): void {
  let fileName = 'clients-template.csv';
  let content = '';

  if (entity === 'clients') {
    fileName = 'clients-template.csv';
    content = [
      'company_name,relationship_type,pipeline_stage,industry,website,location,primary_contact_name,primary_contact_title,primary_contact_email,primary_contact_phone,estimated_deal_value,fee_terms,next_follow_up,notes',
      '"Acme FinTech","Lead","Qualified","FinTech","https://acmefintech.co.za","Cape Town, South Africa","Thabo Mokoena","VP Engineering","thabo@acmefintech.co.za","+27 82 555 0101","180000","18% standard contingency","2026-12-20","Scaling backend platform team in Q1."',
    ].join('\n');
  } else if (entity === 'contacts') {
    fileName = 'contacts-template.csv';
    content = [
      'company_name,full_name,job_title,department,email,phone,mobile_phone,linkedin_url,is_primary,notes',
      '"Acme FinTech","Thabo Mokoena","VP Engineering","Engineering","thabo@acmefintech.co.za","+27 21 555 0140","+27 82 555 0101","https://linkedin.com/in/thabo-mokoena","true","Hiring decision maker for cloud roles."',
    ].join('\n');
  } else {
    fileName = 'jobs-template.csv';
    content = [
      'company_name,title,job_type,department,location,employment_type,compensation_range,fee_percentage,status,priority,required_skills,description',
      '"Acme FinTech","Senior Cloud Security Engineer","Live Job","Security","Cape Town (Hybrid)","Full-Time","ZAR 1.1M - 1.4M CTC","18","Open","High","AWS; Kubernetes; Terraform; Go","Lead cloud security posture and Kubernetes hardening across payments infrastructure."',
    ].join('\n');
  }

  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
