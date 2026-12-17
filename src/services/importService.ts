import { doc, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { db } from '../firebase';
import {
  buildSanitizedApplicationPayload,
  buildSanitizedCandidateEducationPayload,
  buildSanitizedCandidateExperiencePayload,
  buildSanitizedCandidatePayload,
  buildSanitizedClientContactPayload,
  buildSanitizedClientPayload,
  buildSanitizedJobPayload,
  buildSanitizedNotePayload,
  generateCandidateNumber,
  generateRecordId,
  logActivity,
} from './firestoreService';
import {
  FIELD_LIMITS,
  type Application,
  type Candidate,
  type CandidateAttachment,
  type Client,
  type ClientContact,
  type ClientStatus,
  type EmailTemplate,
  type Job,
} from '../types';
import {
  normalizeCompanyNameKey,
  normalizePersonNameKey,
  type ImportConflictStrategy,
  type TransferEntityCategory,
  type ValidatedTransferBundle,
} from '../utils/talentHubImport';
import {
  normalizeZohoEmail,
  normalizeZohoPersonName,
  normalizeZohoPhoneDigits,
  type AssembledZohoCandidate,
  type ZohoCsvBundleSummary,
} from '../utils/zohoRecruitCsv';

export interface CategoryImportCounts {
  category: TransferEntityCategory;
  label: string;
  imported: number;
  updated: number;
  skipped: number;
}

export interface AutoCreatedClientNotice {
  companyName: string;
  sourceClientId: string;
  resolvedClientId: string;
  reason: string;
}

export interface CategoryPlanBreakdown {
  category: TransferEntityCategory;
  label: string;
  incoming: number;
  toCreate: number;
  toUpdate: number;
  toSkipDuplicate: number;
}

export interface PendingWriteOp {
  mode: 'create' | 'update';
  forceUpdate?: boolean;
  collectionName: string;
  docId: string;
  data: Record<string, unknown>;
  label: string;
  category: TransferEntityCategory;
  parentClientId?: string;
}

export interface PlannedTalentHubImport {
  strategy: ImportConflictStrategy;
  categories: CategoryPlanBreakdown[];
  autoCreatedClients: AutoCreatedClientNotice[];
  duplicateNotices: string[];
  unlinkedNotices: string[];
  totalToCommit: number;
  clientOps: PendingWriteOp[];
  templateOps: PendingWriteOp[];
  contactOps: PendingWriteOp[];
  jobOps: PendingWriteOp[];
  candidateOps: PendingWriteOp[];
  childRecordOps: PendingWriteOp[];
  resumeOps: PendingWriteOp[];
  submissionOps: PendingWriteOp[];
}

export interface ImportExecutionSummary {
  strategy: ImportConflictStrategy;
  categories: CategoryImportCounts[];
  autoCreatedClients: AutoCreatedClientNotice[];
  totalImported: number;
  totalUpdated: number;
  totalSkipped: number;
  issues: string[];
}

export interface ImportProgressUpdate {
  phase: string;
  phaseIndex: number;
  totalPhases: number;
  completedOps: number;
  totalOps: number;
  batchIndex: number;
  totalBatches: number;
  percent: number;
}

const CHUNK_SIZE = 200;
const ZOHO_CHUNK_SIZE = 150;

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function clamp(str: string | undefined, max: number): string {
  return (str ?? '').trim().slice(0, max);
}

function normEmail(val: string | undefined): string {
  return (val ?? '').trim().toLowerCase();
}

function pickMerged(existingVal: string | undefined, incomingVal: string | undefined): string {
  const ex = (existingVal ?? '').trim();
  return ex ? ex : (incomingVal ?? '').trim();
}

function mergeUniqueStrings(existingList: string[] = [], incomingList: string[] = [], maxItems = 40): string[] {
  const seen = new Set(existingList.map((s) => s.trim().toLowerCase()).filter(Boolean));
  const merged = [...existingList];
  for (const raw of incomingList) {
    const trimmed = raw.trim();
    const key = trimmed.toLowerCase();
    if (trimmed && !seen.has(key)) {
      seen.add(key);
      merged.push(trimmed);
    }
  }
  return merged.slice(0, maxItems);
}

async function commitOpsSafely(
  ops: PendingWriteOp[],
  countsMap: Record<TransferEntityCategory, CategoryImportCounts>,
  issues: string[],
  progressCtx?: {
    phase: string;
    phaseIndex: number;
    totalPhases: number;
    tracker: { completedOps: number; totalOps: number };
    onProgress?: (update: ImportProgressUpdate) => void;
    chunkSize?: number;
    skipCountIncrement?: boolean;
  }
): Promise<Set<string>> {
  const succeededIds = new Set<string>();
  const batchSize = progressCtx?.chunkSize ?? CHUNK_SIZE;
  const totalBatches = Math.max(1, Math.ceil(ops.length / batchSize));

  for (let i = 0; i < ops.length; i += batchSize) {
    const chunk = ops.slice(i, i + batchSize);
    const batchIndex = Math.floor(i / batchSize) + 1;
    const batch = writeBatch(db);

    if (progressCtx?.onProgress) {
      const denom = Math.max(1, progressCtx.tracker.totalOps);
      progressCtx.onProgress({
        phase: progressCtx.phase,
        phaseIndex: progressCtx.phaseIndex,
        totalPhases: progressCtx.totalPhases,
        completedOps: progressCtx.tracker.completedOps,
        totalOps: progressCtx.tracker.totalOps,
        batchIndex,
        totalBatches,
        percent: Math.min(99, Math.round((progressCtx.tracker.completedOps / denom) * 100)),
      });
    }

    for (const op of chunk) {
      const ref = doc(db, op.collectionName, op.docId);
      if (op.mode === 'create' && !op.forceUpdate) {
        batch.set(ref, op.data);
      } else {
        batch.update(ref, op.data);
      }
    }

    try {
      await batch.commit();
      for (const op of chunk) {
        succeededIds.add(`${op.collectionName}:${op.docId}`);
        if (!progressCtx?.skipCountIncrement) {
          if (op.mode === 'create') countsMap[op.category].imported += 1;
          else countsMap[op.category].updated += 1;
        }
      }
    } catch {
      for (const op of chunk) {
        try {
          const ref = doc(db, op.collectionName, op.docId);
          if (op.mode === 'create' && !op.forceUpdate) {
            await setDoc(ref, op.data);
            if (!progressCtx?.skipCountIncrement) countsMap[op.category].imported += 1;
          } else {
            await updateDoc(ref, op.data);
            if (!progressCtx?.skipCountIncrement) countsMap[op.category].updated += 1;
          }
          succeededIds.add(`${op.collectionName}:${op.docId}`);
        } catch (err) {
          if (!progressCtx?.skipCountIncrement) countsMap[op.category].skipped += 1;
          const msg = err instanceof Error ? err.message : 'Write rejected';
          issues.push(`${op.label}: ${msg}`);
        }
      }
    }

    if (progressCtx) {
      progressCtx.tracker.completedOps += chunk.length;
      if (progressCtx.onProgress) {
        const denom = Math.max(1, progressCtx.tracker.totalOps);
        progressCtx.onProgress({
          phase: progressCtx.phase,
          phaseIndex: progressCtx.phaseIndex,
          totalPhases: progressCtx.totalPhases,
          completedOps: progressCtx.tracker.completedOps,
          totalOps: progressCtx.tracker.totalOps,
          batchIndex,
          totalBatches,
          percent: Math.min(99, Math.round((progressCtx.tracker.completedOps / denom) * 100)),
        });
      }
    }

    await yieldToMainThread();
  }

  return succeededIds;
}

export function planTalentHubImport(params: {
  ownerId: string;
  bundle: ValidatedTransferBundle;
  strategy: ImportConflictStrategy;
  existing: {
    clients: Client[];
    contacts?: ClientContact[];
    jobs: Job[];
    candidates: Candidate[];
    applications?: Application[];
    submissions?: Application[];
    emailTemplates: EmailTemplate[];
  };
}): PlannedTalentHubImport {
  const { ownerId, bundle, strategy, existing } = params;
  const existingContacts = existing.contacts ?? [];
  const existingApps = existing.applications ?? existing.submissions ?? [];

  const breakdownMap: Record<TransferEntityCategory, CategoryPlanBreakdown> = {
    clients: {
      category: 'clients',
      label: 'Clients & Leads',
      incoming: bundle.clients.length,
      toCreate: 0,
      toUpdate: 0,
      toSkipDuplicate: 0,
    },
    contacts: {
      category: 'contacts',
      label: 'Client Contacts',
      incoming: bundle.contacts.length,
      toCreate: 0,
      toUpdate: 0,
      toSkipDuplicate: 0,
    },
    jobs: {
      category: 'jobs',
      label: 'Jobs & Leads',
      incoming: bundle.jobs.length,
      toCreate: 0,
      toUpdate: 0,
      toSkipDuplicate: 0,
    },
    candidates: {
      category: 'candidates',
      label: 'Candidates',
      incoming: bundle.candidates.length,
      toCreate: 0,
      toUpdate: 0,
      toSkipDuplicate: 0,
    },
    submissions: {
      category: 'submissions',
      label: 'Applications',
      incoming: bundle.submissions.length,
      toCreate: 0,
      toUpdate: 0,
      toSkipDuplicate: 0,
    },
    resumes: {
      category: 'resumes',
      label: 'Resumes',
      incoming: bundle.resumes.length,
      toCreate: 0,
      toUpdate: 0,
      toSkipDuplicate: 0,
    },
    emailTemplates: {
      category: 'emailTemplates',
      label: 'Email Templates',
      incoming: bundle.emailTemplates.length,
      toCreate: 0,
      toUpdate: 0,
      toSkipDuplicate: 0,
    },
  };

  const autoCreatedClients: AutoCreatedClientNotice[] = [];
  const duplicateNotices: string[] = [];
  const unlinkedNotices: string[] = [];

  const existingClientById = new Map(existing.clients.map((c) => [c.id, c]));
  const existingClientByNormName = new Map<string, Client>();
  for (const c of existing.clients) {
    const k = normalizeCompanyNameKey(c.company_name);
    if (k && !existingClientByNormName.has(k)) {
      existingClientByNormName.set(k, c);
    }
  }

  const existingContactById = new Map(existingContacts.map((c) => [c.id, c]));
  const existingContactByEmailKey = new Map<string, ClientContact>();
  const existingContactByNameKey = new Map<string, ClientContact[]>();
  for (const cnt of existingContacts) {
    const parentKey = cnt.client_id ?? '__unassigned__';
    if (cnt.email) {
      const ek = `${parentKey}::email::${normEmail(cnt.email)}`;
      if (!existingContactByEmailKey.has(ek)) existingContactByEmailKey.set(ek, cnt);
    }
    const normPerson = normalizePersonNameKey(cnt.full_name);
    if (normPerson && normPerson !== 'unnamed contact') {
      const nk = `${parentKey}::name::${normPerson}`;
      const list = existingContactByNameKey.get(nk) ?? [];
      list.push(cnt);
      existingContactByNameKey.set(nk, list);
    }
  }

  const existingJobById = new Map(existing.jobs.map((j) => [j.id, j]));
  const existingJobByTitleKey = new Map<string, Job>();
  for (const j of existing.jobs) {
    const tk = `${j.client_id}::title::${normalizeCompanyNameKey(j.title)}`;
    if (!existingJobByTitleKey.has(tk)) existingJobByTitleKey.set(tk, j);
  }

  const existingCandidateById = new Map(existing.candidates.map((c) => [c.id, c]));
  const existingSubmissionById = new Map(existingApps.map((s) => [s.id, s]));
  const existingTemplateById = new Map(existing.emailTemplates.map((t) => [t.id, t]));

  const resolvedClientBySourceId = new Map<string, { id: string; companyName: string }>();
  const resolvedClientByNormName = new Map<string, { id: string; companyName: string }>();
  const usedClientIds = new Set<string>(existingClientById.keys());

  const clientOps: PendingWriteOp[] = [];
  const templateOps: PendingWriteOp[] = [];
  const contactOps: PendingWriteOp[] = [];
  const jobOps: PendingWriteOp[] = [];
  const candidateOps: PendingWriteOp[] = [];
  const childRecordOps: PendingWriteOp[] = [];
  const resumeOps: PendingWriteOp[] = [];
  const submissionOps: PendingWriteOp[] = [];

  // 1. Clients
  const batchClientBySourceId = new Map<string, { id: string; companyName: string }>();
  const batchClientByNormName = new Map<string, { id: string; companyName: string }>();

  for (const item of bundle.clients) {
    const normCompany = normalizeCompanyNameKey(item.company_name);
    const dupById = item.sourceId ? batchClientBySourceId.get(item.sourceId) : undefined;
    const dupByName = normCompany ? batchClientByNormName.get(normCompany) : undefined;
    const batchDup = dupById || dupByName;
    if (batchDup) {
      breakdownMap.clients.toSkipDuplicate += 1;
      duplicateNotices.push(
        `Duplicate client "${item.company_name}" skipped; child records link to "${batchDup.companyName}".`
      );
      if (item.sourceId) resolvedClientBySourceId.set(item.sourceId, batchDup);
      if (normCompany) resolvedClientByNormName.set(normCompany, batchDup);
      continue;
    }

    const matchedExisting =
      strategy === 'merge_upsert'
        ? (item.sourceId ? existingClientById.get(item.sourceId) : undefined) ||
          (normCompany ? existingClientByNormName.get(normCompany) : undefined)
        : undefined;

    if (matchedExisting) {
      const canonicalName = matchedExisting.company_name || item.company_name;
      const mergedStatus: ClientStatus =
        matchedExisting.status === 'Inactive'
          ? 'Inactive'
          : item.status === 'Active'
            ? 'Active'
            : matchedExisting.status;

      const merged = buildSanitizedClientPayload(ownerId, {
        company_name: canonicalName,
        company_type: pickMerged(matchedExisting.company_type, item.company_type),
        reg_number: pickMerged(matchedExisting.reg_number, item.reg_number),
        industry: pickMerged(matchedExisting.industry, item.industry),
        about_us: pickMerged(matchedExisting.about_us, item.about_us),
        website: pickMerged(matchedExisting.website, item.website),
        status: mergedStatus,
        location: pickMerged(matchedExisting.location, item.location),
        estimated_deal_value: matchedExisting.estimated_deal_value || item.estimated_deal_value,
        fee_terms: pickMerged(matchedExisting.fee_terms, item.fee_terms),
        next_follow_up: pickMerged(matchedExisting.next_follow_up, item.next_follow_up),
      });

      if (matchedExisting.status === 'Inactive') {
        breakdownMap.clients.toSkipDuplicate += 1;
      } else {
        const { ownerId: _ignoreOwner, ...updatable } = merged;
        clientOps.push({
          mode: 'update',
          collectionName: 'clients',
          docId: matchedExisting.id,
          data: { ...updatable, updated_at: serverTimestamp() },
          label: `Client "${canonicalName}"`,
          category: 'clients',
        });
        breakdownMap.clients.toUpdate += 1;
      }

      const refEntry = { id: matchedExisting.id, companyName: canonicalName };
      if (item.sourceId) {
        resolvedClientBySourceId.set(item.sourceId, refEntry);
        batchClientBySourceId.set(item.sourceId, refEntry);
      }
      resolvedClientBySourceId.set(matchedExisting.id, refEntry);
      if (normCompany) {
        resolvedClientByNormName.set(normCompany, refEntry);
        batchClientByNormName.set(normCompany, refEntry);
      }
    } else {
      const targetId =
        strategy === 'merge_upsert' && item.sourceId && !usedClientIds.has(item.sourceId)
          ? item.sourceId
          : generateRecordId('cli');
      usedClientIds.add(targetId);

      const sanitized = buildSanitizedClientPayload(ownerId, item);
      clientOps.push({
        mode: 'create',
        collectionName: 'clients',
        docId: targetId,
        data: { ...sanitized, created_at: serverTimestamp(), updated_at: serverTimestamp() },
        label: `Client "${sanitized.company_name}"`,
        category: 'clients',
      });
      breakdownMap.clients.toCreate += 1;

      const refEntry = { id: targetId, companyName: sanitized.company_name };
      if (item.sourceId) {
        resolvedClientBySourceId.set(item.sourceId, refEntry);
        batchClientBySourceId.set(item.sourceId, refEntry);
      }
      resolvedClientBySourceId.set(targetId, refEntry);
      if (normCompany) {
        resolvedClientByNormName.set(normCompany, refEntry);
        batchClientByNormName.set(normCompany, refEntry);
      }
    }
  }

  // Email Templates
  const templateIdMap = new Map<string, string>();
  for (const tpl of bundle.emailTemplates) {
    const canMerge = strategy === 'merge_upsert' && tpl.sourceId && existingTemplateById.has(tpl.sourceId);
    const targetId = strategy === 'create_new' || !tpl.sourceId ? generateRecordId('tpl') : tpl.sourceId;

    const baseData = {
      name: clamp(tpl.name, 120) || 'Imported Template',
      targetJobType: tpl.targetJobType,
      isDefault: Boolean(tpl.isDefault),
      subject: clamp(tpl.subject, 240) || 'Candidate Submission',
      body: clamp(tpl.body, 6000) || 'Please find attached candidate profile.',
    };

    if (canMerge) {
      templateOps.push({
        mode: 'update',
        collectionName: 'emailTemplates',
        docId: targetId,
        data: { ...baseData, updatedAt: serverTimestamp() },
        label: `Template "${baseData.name}"`,
        category: 'emailTemplates',
      });
      breakdownMap.emailTemplates.toUpdate += 1;
    } else {
      templateOps.push({
        mode: 'create',
        collectionName: 'emailTemplates',
        docId: targetId,
        data: { ownerId, ...baseData, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
        label: `Template "${baseData.name}"`,
        category: 'emailTemplates',
      });
      breakdownMap.emailTemplates.toCreate += 1;
    }
    if (tpl.sourceId) templateIdMap.set(tpl.sourceId, targetId);
  }

  const resolveOrAutoCreateParentClient = (input: {
    rawClientId: string;
    rawClientName: string;
    defaultStatus: ClientStatus;
    reason: string;
    fallbackLocation?: string;
  }): { id: string; companyName: string } | null => {
    if (input.rawClientId && resolvedClientBySourceId.has(input.rawClientId)) {
      return resolvedClientBySourceId.get(input.rawClientId)!;
    }
    if (input.rawClientId && existingClientById.has(input.rawClientId)) {
      const existingCli = existingClientById.get(input.rawClientId)!;
      const entry = { id: existingCli.id, companyName: existingCli.company_name };
      resolvedClientBySourceId.set(input.rawClientId, entry);
      const nk = normalizeCompanyNameKey(existingCli.company_name);
      if (nk && !resolvedClientByNormName.has(nk)) resolvedClientByNormName.set(nk, entry);
      return entry;
    }

    const normCompany = normalizeCompanyNameKey(input.rawClientName);
    if (normCompany && resolvedClientByNormName.has(normCompany)) {
      const entry = resolvedClientByNormName.get(normCompany)!;
      if (input.rawClientId) resolvedClientBySourceId.set(input.rawClientId, entry);
      return entry;
    }
    if (normCompany && existingClientByNormName.has(normCompany)) {
      const existingCli = existingClientByNormName.get(normCompany)!;
      const entry = { id: existingCli.id, companyName: existingCli.company_name };
      resolvedClientByNormName.set(normCompany, entry);
      if (input.rawClientId) resolvedClientBySourceId.set(input.rawClientId, entry);
      return entry;
    }

    const cleanName = input.rawClientName.trim();
    if (!cleanName) return null;

    const targetId =
      strategy === 'merge_upsert' && input.rawClientId && !usedClientIds.has(input.rawClientId)
        ? input.rawClientId
        : generateRecordId('cli');
    usedClientIds.add(targetId);

    const sanitized = buildSanitizedClientPayload(ownerId, {
      company_name: cleanName,
      status: input.defaultStatus,
      location: input.fallbackLocation ?? '',
      about_us: `Auto-created during import (${input.reason}).`,
    });

    clientOps.push({
      mode: 'create',
      collectionName: 'clients',
      docId: targetId,
      data: { ...sanitized, created_at: serverTimestamp(), updated_at: serverTimestamp() },
      label: `Client "${sanitized.company_name}" (auto-created)`,
      category: 'clients',
    });
    breakdownMap.clients.toCreate += 1;

    const entry = { id: targetId, companyName: sanitized.company_name };
    if (input.rawClientId) resolvedClientBySourceId.set(input.rawClientId, entry);
    resolvedClientBySourceId.set(targetId, entry);
    if (normCompany) resolvedClientByNormName.set(normCompany, entry);
    autoCreatedClients.push({
      companyName: sanitized.company_name,
      sourceClientId: input.rawClientId,
      resolvedClientId: targetId,
      reason: input.reason,
    });
    return entry;
  };

  // 2. Client Contacts (supports nullable client_id & non-unique emails)
  const usedContactIds = new Set<string>(existingContactById.keys());
  for (const cnt of bundle.contacts) {
    const parentClient =
      cnt.client_id || cnt.clientName
        ? resolveOrAutoCreateParentClient({
            rawClientId: cnt.client_id ?? '',
            rawClientName: cnt.clientName,
            defaultStatus: cnt.contact_stage === 'Active' ? 'Active' : 'Lead',
            reason: `Contact "${cnt.full_name}"`,
          })
        : null;

    const resolvedClientId = parentClient?.id ?? null;

    const matchedExisting =
      cnt.sourceId && strategy === 'merge_upsert' ? existingContactById.get(cnt.sourceId) : undefined;

    if (matchedExisting) {
      const merged = buildSanitizedClientContactPayload(ownerId, {
        ...cnt,
        client_id: matchedExisting.client_id ?? resolvedClientId,
        full_name: matchedExisting.full_name || cnt.full_name,
        email: pickMerged(matchedExisting.email, cnt.email),
        job_title: pickMerged(matchedExisting.job_title, cnt.job_title),
        work_phone: pickMerged(matchedExisting.work_phone, cnt.work_phone),
        mobile: pickMerged(matchedExisting.mobile, cnt.mobile),
        linkedin_url: pickMerged(matchedExisting.linkedin_url, cnt.linkedin_url),
        is_primary_contact: matchedExisting.is_primary_contact || cnt.is_primary_contact,
      });
      const { ownerId: _ignoreOwner, ...updatable } = merged;
      contactOps.push({
        mode: 'update',
        collectionName: 'client_contacts',
        docId: matchedExisting.id,
        data: { ...updatable, updated_at: serverTimestamp() },
        label: `Contact "${merged.full_name}"`,
        category: 'contacts',
        parentClientId: resolvedClientId ?? undefined,
      });
      breakdownMap.contacts.toUpdate += 1;
    } else {
      const targetContactId =
        strategy === 'merge_upsert' && cnt.sourceId && !usedContactIds.has(cnt.sourceId)
          ? cnt.sourceId
          : generateRecordId('cnt');
      usedContactIds.add(targetContactId);

      const sanitized = buildSanitizedClientContactPayload(ownerId, {
        ...cnt,
        client_id: resolvedClientId,
      });
      contactOps.push({
        mode: 'create',
        collectionName: 'client_contacts',
        docId: targetContactId,
        data: { ...sanitized, created_at: serverTimestamp(), updated_at: serverTimestamp() },
        label: `Contact "${sanitized.full_name}"`,
        category: 'contacts',
        parentClientId: resolvedClientId ?? undefined,
      });
      breakdownMap.contacts.toCreate += 1;
    }
  }

  // 3. Jobs
  const jobIdMap = new Map<string, string>();
  const jobMetaMap = new Map<string, { title: string; job_type: Job['job_type']; client_id: string }>();
  for (const j of existing.jobs) {
    jobMetaMap.set(j.id, { title: j.title, job_type: j.job_type, client_id: j.client_id });
  }

  const usedJobIds = new Set<string>(existingJobById.keys());
  const batchJobBySourceId = new Map<string, string>();
  const batchJobByTitleKey = new Map<string, string>();

  for (const job of bundle.jobs) {
    const parentClient = resolveOrAutoCreateParentClient({
      rawClientId: job.client_id,
      rawClientName: job.clientName,
      defaultStatus: job.job_type === 'Lead' ? 'Lead' : 'Active',
      reason: `Job "${job.title}"`,
      fallbackLocation: job.location,
    });

    if (!parentClient) {
      breakdownMap.jobs.toSkipDuplicate += 1;
      unlinkedNotices.push(`Job "${job.title}" skipped: missing parent client.`);
      continue;
    }

    const titleKey = `${parentClient.id}::title::${normalizeCompanyNameKey(job.title)}`;
    const dupJobId =
      (job.sourceId ? batchJobBySourceId.get(job.sourceId) : undefined) || batchJobByTitleKey.get(titleKey);
    if (dupJobId) {
      breakdownMap.jobs.toSkipDuplicate += 1;
      if (job.sourceId) jobIdMap.set(job.sourceId, dupJobId);
      continue;
    }

    const matchedExisting =
      (job.sourceId && strategy === 'merge_upsert' ? existingJobById.get(job.sourceId) : undefined) ||
      existingJobByTitleKey.get(titleKey);

    if (matchedExisting) {
      if (strategy === 'merge_upsert' && matchedExisting.status !== 'Closed') {
        const merged = buildSanitizedJobPayload(ownerId, {
          ...job,
          client_id: parentClient.id,
          title: matchedExisting.title || job.title,
          description: pickMerged(matchedExisting.description, job.description),
          required_skills: mergeUniqueStrings(matchedExisting.required_skills, job.required_skills, 30),
        });
        const { ownerId: _ignoreOwner, ...updatable } = merged;
        jobOps.push({
          mode: 'update',
          collectionName: 'jobs',
          docId: matchedExisting.id,
          data: { ...updatable, updated_at: serverTimestamp() },
          label: `Job "${merged.title}"`,
          category: 'jobs',
          parentClientId: parentClient.id,
        });
        breakdownMap.jobs.toUpdate += 1;
      } else {
        breakdownMap.jobs.toSkipDuplicate += 1;
      }
      if (job.sourceId) {
        jobIdMap.set(job.sourceId, matchedExisting.id);
        batchJobBySourceId.set(job.sourceId, matchedExisting.id);
      }
      batchJobByTitleKey.set(titleKey, matchedExisting.id);
      continue;
    }

    const targetJobId =
      strategy === 'merge_upsert' && job.sourceId && !usedJobIds.has(job.sourceId)
        ? job.sourceId
        : generateRecordId('job');
    usedJobIds.add(targetJobId);

    const sanitized = buildSanitizedJobPayload(ownerId, {
      ...job,
      client_id: parentClient.id,
    });
    jobOps.push({
      mode: 'create',
      collectionName: 'jobs',
      docId: targetJobId,
      data: { ...sanitized, created_at: serverTimestamp(), updated_at: serverTimestamp() },
      label: `Job "${sanitized.title}"`,
      category: 'jobs',
      parentClientId: parentClient.id,
    });
    breakdownMap.jobs.toCreate += 1;

    if (job.sourceId) {
      jobIdMap.set(job.sourceId, targetJobId);
      batchJobBySourceId.set(job.sourceId, targetJobId);
    }
    batchJobByTitleKey.set(titleKey, targetJobId);
    jobMetaMap.set(targetJobId, {
      title: sanitized.title,
      job_type: sanitized.job_type,
      client_id: parentClient.id,
    });
  }

  // 4. Candidates + child candidate_experience & candidate_education
  const candidateIdMap = new Map<string, string>();
  const candidateMetaMap = new Map<
    string,
    {
      full_name: string;
      legacy_code: string;
      email: string;
      hasResumeDoc: boolean;
      hasSummaryDoc: boolean;
      candidate_summary: string;
      speculative_pitch: string;
      skill_set: string[];
    }
  >();

  for (const c of existing.candidates) {
    candidateMetaMap.set(c.id, {
      full_name: c.full_name,
      legacy_code: c.legacy_code,
      email: c.email,
      hasResumeDoc: Boolean(c.formatted_resume_doc?.fileName),
      hasSummaryDoc: Boolean(c.candidate_summary_doc?.fileName),
      candidate_summary: c.candidate_summary,
      speculative_pitch: c.speculative_pitch ?? '',
      skill_set: c.skill_set ?? [],
    });
  }

  for (const cand of bundle.candidates) {
    const canMerge = strategy === 'merge_upsert' && cand.sourceId && existingCandidateById.has(cand.sourceId);
    const targetId =
      strategy === 'create_new' || !cand.sourceId ? generateRecordId('cand') : cand.sourceId;

    const sanitized = buildSanitizedCandidatePayload(
      ownerId,
      {
        ...cand,
        legacy_code: cand.legacy_code || generateCandidateNumber(),
      },
      cand.workHistory.length
    );

    if (canMerge) {
      const { ownerId: _ignoreOwner, ...updatable } = sanitized;
      candidateOps.push({
        mode: 'update',
        collectionName: 'candidates',
        docId: targetId,
        data: { ...updatable, updated_at: serverTimestamp() },
        label: `Candidate "${sanitized.full_name}"`,
        category: 'candidates',
      });
      breakdownMap.candidates.toUpdate += 1;
    } else {
      candidateOps.push({
        mode: 'create',
        collectionName: 'candidates',
        docId: targetId,
        data: { ...sanitized, created_at: serverTimestamp(), updated_at: serverTimestamp() },
        label: `Candidate "${sanitized.full_name}"`,
        category: 'candidates',
      });
      breakdownMap.candidates.toCreate += 1;

      for (const exp of cand.workHistory) {
        const expId = generateRecordId('exp');
        const expPayload = buildSanitizedCandidateExperiencePayload(ownerId, {
          candidate_id: targetId,
          job_title: exp.role,
          company: exp.company,
          start_date: exp.period,
          end_date: '',
          is_current: exp.period.toLowerCase().includes('present'),
          summary: exp.highlights,
          industry: exp.industry,
          anonymized_summary: exp.anonymizedSummary,
        });
        childRecordOps.push({
          mode: 'create',
          collectionName: 'candidate_experience',
          docId: expId,
          data: { ...expPayload, created_at: serverTimestamp(), updated_at: serverTimestamp() },
          label: `Experience "${exp.role}"`,
          category: 'candidates',
        });
      }

      for (const edu of cand.education) {
        const eduId = generateRecordId('edu');
        const eduPayload = buildSanitizedCandidateEducationPayload(ownerId, {
          candidate_id: targetId,
          degree: edu.degree,
          major: '',
          start_date: '',
          end_date: edu.year,
          institution: edu.institution,
          currently_pursuing: edu.year.toLowerCase().includes('present'),
        });
        childRecordOps.push({
          mode: 'create',
          collectionName: 'candidate_education',
          docId: eduId,
          data: { ...eduPayload, created_at: serverTimestamp(), updated_at: serverTimestamp() },
          label: `Education "${edu.institution}"`,
          category: 'candidates',
        });
      }
    }

    if (cand.sourceId) candidateIdMap.set(cand.sourceId, targetId);
    candidateMetaMap.set(targetId, {
      full_name: sanitized.full_name,
      legacy_code: sanitized.legacy_code,
      email: sanitized.email,
      hasResumeDoc: Boolean(sanitized.formatted_resume_doc.fileName),
      hasSummaryDoc: Boolean(sanitized.candidate_summary_doc.fileName),
      candidate_summary: sanitized.candidate_summary,
      speculative_pitch: sanitized.speculative_pitch,
      skill_set: sanitized.skill_set,
    });
  }

  // 5. Resumes
  for (const resItem of bundle.resumes) {
    let targetCandidateId = '';
    if (resItem.candidateId && candidateIdMap.has(resItem.candidateId)) {
      targetCandidateId = candidateIdMap.get(resItem.candidateId)!;
    } else if (resItem.candidateId && candidateMetaMap.has(resItem.candidateId)) {
      targetCandidateId = resItem.candidateId;
    } else if (resItem.candidateNumber) {
      for (const [cid, meta] of candidateMetaMap.entries()) {
        if (meta.legacy_code.toLowerCase() === resItem.candidateNumber.toLowerCase()) {
          targetCandidateId = cid;
          break;
        }
      }
    } else if (resItem.candidateEmail) {
      for (const [cid, meta] of candidateMetaMap.entries()) {
        if (meta.email && meta.email.toLowerCase() === resItem.candidateEmail.toLowerCase()) {
          targetCandidateId = cid;
          break;
        }
      }
    }

    if (!targetCandidateId || !candidateMetaMap.has(targetCandidateId)) {
      breakdownMap.resumes.toSkipDuplicate += 1;
      continue;
    }

    const meta = candidateMetaMap.get(targetCandidateId)!;
    const isSummarySlot = resItem.documentType === 'candidate_summary';
    const slotKey = isSummarySlot ? 'candidate_summary_doc' : 'formatted_resume_doc';
    const hadExistingSlot = isSummarySlot ? meta.hasSummaryDoc : meta.hasResumeDoc;

    const updateFields: Record<string, unknown> = {
      updated_at: serverTimestamp(),
    };

    if (resItem.fileName) {
      updateFields[slotKey] = {
        fileName: clamp(resItem.fileName, 200),
        url: clamp(resItem.url, 400),
        sizeBytes: Math.max(0, Math.min(25000000, resItem.sizeBytes || 0)),
        uploadedAt: clamp(resItem.uploadedAt, 60) || new Date().toISOString(),
      };
    }

    if (resItem.summary && (!meta.candidate_summary || strategy === 'merge_upsert')) {
      updateFields.candidate_summary = clamp(resItem.summary, 6000);
    }
    if (resItem.speculativePitch && (!meta.speculative_pitch || strategy === 'merge_upsert')) {
      updateFields.speculative_pitch = clamp(resItem.speculativePitch, 4000);
    }
    if (resItem.skills.length > 0) {
      updateFields.skill_set = Array.from(new Set([...meta.skill_set, ...resItem.skills])).slice(0, 50);
    }

    if (Object.keys(updateFields).length <= 1) {
      breakdownMap.resumes.toSkipDuplicate += 1;
      continue;
    }

    resumeOps.push({
      mode: hadExistingSlot ? 'update' : 'create',
      forceUpdate: true,
      collectionName: 'candidates',
      docId: targetCandidateId,
      data: updateFields,
      label: `Resume (${meta.full_name})`,
      category: 'resumes',
    });
    if (hadExistingSlot) breakdownMap.resumes.toUpdate += 1;
    else breakdownMap.resumes.toCreate += 1;
  }

  // 6. Applications
  for (const sub of bundle.submissions) {
    const targetJobId = jobIdMap.get(sub.job_id) || (existingJobById.has(sub.job_id) ? sub.job_id : '');
    const targetCandId =
      candidateIdMap.get(sub.candidate_id) ||
      (existingCandidateById.has(sub.candidate_id) ? sub.candidate_id : '');

    if (!targetJobId || !targetCandId) {
      breakdownMap.submissions.toSkipDuplicate += 1;
      unlinkedNotices.push(
        `Application "${sub.candidateName} → ${sub.jobTitle}" skipped: missing parent job_id or candidate_id.`
      );
      continue;
    }

    const canMerge = strategy === 'merge_upsert' && sub.sourceId && existingSubmissionById.has(sub.sourceId);
    const targetAppId =
      strategy === 'create_new' || !sub.sourceId ? generateRecordId('app') : sub.sourceId;

    const jobMeta = jobMetaMap.get(targetJobId);
    const sanitized = buildSanitizedApplicationPayload(ownerId, {
      job_id: targetJobId,
      candidate_id: targetCandId,
      stage: sub.stage,
      status: sub.status,
      notes: `Imported application for ${sub.jobTitle}`,
      client_id: jobMeta?.client_id ?? sub.client_id ?? null,
      recipient_email: sub.recipient_email,
      email_template_id: templateIdMap.get(sub.email_template_id) || sub.email_template_id,
      email_subject: sub.email_subject,
      email_body: sub.email_body,
      attached_doc_type: sub.attached_doc_type,
      attached_doc_name: sub.attached_doc_name,
      attached_doc_url: sub.attached_doc_url,
    });

    if (canMerge) {
      const { ownerId: _ignore, ...updatable } = sanitized;
      submissionOps.push({
        mode: 'update',
        collectionName: 'applications',
        docId: targetAppId,
        data: { ...updatable, updated_at: serverTimestamp() },
        label: `Application "${sub.candidateName}"`,
        category: 'submissions',
      });
      breakdownMap.submissions.toUpdate += 1;
    } else {
      submissionOps.push({
        mode: 'create',
        collectionName: 'applications',
        docId: targetAppId,
        data: { ...sanitized, applied_at: serverTimestamp(), updated_at: serverTimestamp() },
        label: `Application "${sub.candidateName}"`,
        category: 'submissions',
      });
      breakdownMap.submissions.toCreate += 1;
    }
  }

  const totalToCommit =
    clientOps.length +
    templateOps.length +
    contactOps.length +
    jobOps.length +
    candidateOps.length +
    childRecordOps.length +
    resumeOps.length +
    submissionOps.length;

  return {
    strategy,
    categories: Object.values(breakdownMap),
    autoCreatedClients,
    duplicateNotices,
    unlinkedNotices,
    totalToCommit,
    clientOps,
    templateOps,
    contactOps,
    jobOps,
    candidateOps,
    childRecordOps,
    resumeOps,
    submissionOps,
  };
}

export async function executeTalentHubImport(params: {
  ownerId: string;
  bundle: ValidatedTransferBundle;
  strategy: ImportConflictStrategy;
  existing: {
    clients: Client[];
    contacts?: ClientContact[];
    jobs: Job[];
    candidates: Candidate[];
    applications?: Application[];
    submissions?: Application[];
    emailTemplates: EmailTemplate[];
  };
  onProgress?: (progress: ImportProgressUpdate) => void;
}): Promise<ImportExecutionSummary> {
  const { ownerId, bundle, strategy, existing, onProgress } = params;
  const plan = planTalentHubImport({ ownerId, bundle, strategy, existing });
  const issues: string[] = [...plan.duplicateNotices, ...plan.unlinkedNotices];

  const countsMap: Record<TransferEntityCategory, CategoryImportCounts> = {
    clients: { category: 'clients', label: 'Clients & Leads', imported: 0, updated: 0, skipped: 0 },
    contacts: { category: 'contacts', label: 'Client Contacts', imported: 0, updated: 0, skipped: 0 },
    jobs: { category: 'jobs', label: 'Jobs & Leads', imported: 0, updated: 0, skipped: 0 },
    candidates: { category: 'candidates', label: 'Candidates', imported: 0, updated: 0, skipped: 0 },
    submissions: { category: 'submissions', label: 'Applications', imported: 0, updated: 0, skipped: 0 },
    resumes: { category: 'resumes', label: 'Resumes', imported: 0, updated: 0, skipped: 0 },
    emailTemplates: { category: 'emailTemplates', label: 'Email Templates', imported: 0, updated: 0, skipped: 0 },
  };

  const totalOps = Math.max(1, plan.totalToCommit);
  const tracker = { completedOps: 0, totalOps };
  const totalPhases = 7;

  await commitOpsSafely(plan.clientOps, countsMap, issues, {
    phase: 'Importing Clients',
    phaseIndex: 1,
    totalPhases,
    tracker,
    onProgress,
  });
  await commitOpsSafely(plan.templateOps, countsMap, issues, {
    phase: 'Importing Email Templates',
    phaseIndex: 2,
    totalPhases,
    tracker,
    onProgress,
  });
  await commitOpsSafely(plan.contactOps, countsMap, issues, {
    phase: 'Importing Client Contacts',
    phaseIndex: 3,
    totalPhases,
    tracker,
    onProgress,
  });
  await commitOpsSafely(plan.jobOps, countsMap, issues, {
    phase: 'Importing Jobs',
    phaseIndex: 4,
    totalPhases,
    tracker,
    onProgress,
  });
  await commitOpsSafely(plan.candidateOps, countsMap, issues, {
    phase: 'Importing Candidates',
    phaseIndex: 5,
    totalPhases,
    tracker,
    onProgress,
  });
  await commitOpsSafely(plan.childRecordOps, countsMap, issues, {
    phase: 'Importing Experience & Education',
    phaseIndex: 6,
    totalPhases,
    tracker,
    onProgress,
    skipCountIncrement: true,
  });
  await commitOpsSafely([...plan.resumeOps, ...plan.submissionOps], countsMap, issues, {
    phase: 'Importing Resumes & Applications',
    phaseIndex: 7,
    totalPhases,
    tracker,
    onProgress,
  });

  onProgress?.({
    phase: 'Import complete',
    phaseIndex: totalPhases,
    totalPhases,
    completedOps: totalOps,
    totalOps,
    batchIndex: 1,
    totalBatches: 1,
    percent: 100,
  });

  const categories = Object.values(countsMap);
  const totalImported = categories.reduce((sum, c) => sum + c.imported, 0);
  const totalUpdated = categories.reduce((sum, c) => sum + c.updated, 0);
  const totalSkipped = categories.reduce((sum, c) => sum + c.skipped, 0);

  if (totalImported > 0 || totalUpdated > 0) {
    try {
      await logActivity({
        ownerId,
        entityType: 'Client',
        entityId: generateRecordId('imp'),
        entityName: 'CRM/ATS Import',
        actionType: 'Migration Imported',
        summary: `Imported from ${bundle.sourceApp}: ${totalImported} created, ${totalUpdated} updated, ${totalSkipped} skipped`,
      });
    } catch {
      // Non-fatal
    }
  }

  return {
    strategy,
    categories,
    autoCreatedClients: plan.autoCreatedClients,
    totalImported,
    totalUpdated,
    totalSkipped,
    issues,
  };
}

// ==========================================================
// Zoho Recruit Multi-CSV Candidate Import (Normalized Relational Writes)
// ==========================================================
export type ZohoImportStrategy = 'merge_upsert' | 'skip_existing' | 'create_new';

export interface PlannedZohoCandidateImport {
  strategy: ZohoImportStrategy;
  incoming: number;
  toCreate: number;
  toUpdate: number;
  toSkip: number;
  notices: string[];
  ops: PendingWriteOp[];
  childOps: PendingWriteOp[];
}

export interface ZohoImportExecutionSummary {
  strategy: ZohoImportStrategy;
  imported: number;
  updated: number;
  skipped: number;
  issues: string[];
}

function mergeAttachmentsList(
  existingList: CandidateAttachment[] = [],
  incomingList: CandidateAttachment[] = []
): CandidateAttachment[] {
  const seen = new Set(existingList.map((a) => `${a.label}|${a.fileName.trim().toLowerCase()}`));
  const merged = [...existingList];
  for (const att of incomingList) {
    const key = `${att.label}|${att.fileName.trim().toLowerCase()}`;
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(att);
    }
    if (merged.length >= 20) break;
  }
  return merged;
}

function buildZohoFallbackMatchKeys(
  cand: Pick<AssembledZohoCandidate, 'full_name' | 'mobile' | 'phone' | 'id_number' | 'passport_number'>
): string[] {
  const normName = normalizeZohoPersonName(cand.full_name);
  if (!normName || normName === 'unnamed candidate') return [];

  const keys: string[] = [];
  const p1 = normalizeZohoPhoneDigits(cand.mobile);
  const p2 = normalizeZohoPhoneDigits(cand.phone);
  if (p1) keys.push(`${normName}::phone::${p1}`);
  if (p2) keys.push(`${normName}::phone::${p2}`);

  const idNorm = (cand.id_number || '').trim().toLowerCase();
  const passNorm = (cand.passport_number || '').trim().toLowerCase();
  if (idNorm) keys.push(`${normName}::id::${idNorm}`);
  if (passNorm) keys.push(`${normName}::id::${passNorm}`);

  return keys;
}

export function planZohoCandidatesImport(params: {
  ownerId: string;
  bundle: ZohoCsvBundleSummary;
  strategy: ZohoImportStrategy;
  existingCandidates: Candidate[];
}): PlannedZohoCandidateImport {
  const { ownerId, bundle, strategy, existingCandidates } = params;

  const existingById = new Map<string, Candidate>();
  const existingByEmail = new Map<string, Candidate>();
  const existingByFallbackKey = new Map<string, Candidate>();

  for (const c of existingCandidates) {
    existingById.set(c.id, c);
    const em = normalizeZohoEmail(c.email);
    if (em && !existingByEmail.has(em)) existingByEmail.set(em, c);
    for (const fk of buildZohoFallbackMatchKeys(c)) {
      if (!existingByFallbackKey.has(fk)) existingByFallbackKey.set(fk, c);
    }
  }

  const batchSeenEmails = new Set<string>();
  const batchSeenFallbackKeys = new Set<string>();
  const ops: PendingWriteOp[] = [];
  const childOps: PendingWriteOp[] = [];
  const notices: string[] = [];

  let toCreate = 0;
  let toUpdate = 0;
  let toSkip = 0;

  for (const cand of bundle.candidates) {
    const normEmailKey = normalizeZohoEmail(cand.email);
    const fallbackKeys = buildZohoFallbackMatchKeys(cand);

    const isIntraDuplicate =
      (normEmailKey && batchSeenEmails.has(normEmailKey)) ||
      (!normEmailKey && fallbackKeys.some((fk) => batchSeenFallbackKeys.has(fk)));

    if (isIntraDuplicate) {
      toSkip += 1;
      notices.push(
        `Duplicate row in Zoho CSV for "${cand.full_name}" (${cand.email || cand.mobile || cand.zohoCandidateId}) skipped.`
      );
      continue;
    }

    if (normEmailKey) batchSeenEmails.add(normEmailKey);
    for (const fk of fallbackKeys) batchSeenFallbackKeys.add(fk);

    let matchedExisting: Candidate | undefined = existingById.get(cand.zohoCandidateId);
    if (!matchedExisting) {
      if (normEmailKey) matchedExisting = existingByEmail.get(normEmailKey);
      else {
        for (const fk of fallbackKeys) {
          const hit = existingByFallbackKey.get(fk);
          if (hit) {
            matchedExisting = hit;
            break;
          }
        }
      }
    }

    if (matchedExisting && strategy === 'skip_existing') {
      toSkip += 1;
      notices.push(`Skipped existing candidate "${matchedExisting.full_name}".`);
      continue;
    }

    if (matchedExisting && strategy === 'merge_upsert') {
      if (matchedExisting.candidate_stage === 'Archived') {
        toSkip += 1;
        notices.push(`Skipped Archived candidate "${matchedExisting.full_name}".`);
        continue;
      }

      const sanitized = buildSanitizedCandidatePayload(
        ownerId,
        {
          legacy_code: pickMerged(matchedExisting.legacy_code, cand.legacy_code),
          first_name: pickMerged(matchedExisting.first_name, cand.first_name),
          last_name: pickMerged(matchedExisting.last_name, cand.last_name),
          full_name:
            matchedExisting.full_name && matchedExisting.full_name !== 'Unnamed Candidate'
              ? matchedExisting.full_name
              : cand.full_name,
          current_job_title: pickMerged(matchedExisting.current_job_title, cand.current_job_title),
          current_employer: pickMerged(matchedExisting.current_employer, cand.current_employer),
          email: pickMerged(matchedExisting.email, cand.email),
          secondary_email: pickMerged(matchedExisting.secondary_email, cand.secondary_email),
          mobile: pickMerged(matchedExisting.mobile, cand.mobile),
          phone: pickMerged(matchedExisting.phone, cand.phone),
          linkedin_url: pickMerged(matchedExisting.linkedin_url, cand.linkedin_url),
          sharepoint_url: pickMerged(matchedExisting.sharepoint_url, cand.sharepoint_url),
          street: pickMerged(matchedExisting.street, cand.street),
          city: pickMerged(matchedExisting.city, cand.city),
          state_province: pickMerged(matchedExisting.state_province, cand.state_province),
          zip_code: pickMerged(matchedExisting.zip_code, cand.zip_code),
          country: pickMerged(matchedExisting.country, cand.country),
          region: pickMerged(matchedExisting.region, cand.region),
          municipality: pickMerged(matchedExisting.municipality, cand.municipality),
          current_location: pickMerged(matchedExisting.current_location, cand.current_location),
          citizenship: pickMerged(matchedExisting.citizenship, cand.citizenship),
          passport_number: pickMerged(matchedExisting.passport_number, cand.passport_number),
          id_number: pickMerged(matchedExisting.id_number, cand.id_number),
          date_of_birth: pickMerged(matchedExisting.date_of_birth, cand.date_of_birth),
          notice_period: pickMerged(matchedExisting.notice_period, cand.notice_period),
          current_salary: matchedExisting.current_salary || cand.current_salary,
          expected_salary: matchedExisting.expected_salary || cand.expected_salary,
          current_rate: matchedExisting.current_rate || cand.current_rate,
          expected_rate: matchedExisting.expected_rate || cand.expected_rate,
          rate_to_client: matchedExisting.rate_to_client || cand.rate_to_client,
          current_annual_package: matchedExisting.current_annual_package || cand.current_annual_package,
          current_benefits: pickMerged(matchedExisting.current_benefits, cand.current_benefits),
          annual_leave_days: matchedExisting.annual_leave_days || cand.annual_leave_days,
          salary_frequency: matchedExisting.salary_frequency || cand.salary_frequency,
          currency: pickMerged(matchedExisting.currency, cand.currency),
          experience_years: matchedExisting.experience_years || cand.experience_years,
          highest_qualification: pickMerged(matchedExisting.highest_qualification, cand.highest_qualification),
          candidate_summary: pickMerged(matchedExisting.candidate_summary, cand.candidate_summary),
          speculative_pitch: pickMerged(matchedExisting.speculative_pitch, cand.speculative_pitch),
          skill_set: mergeUniqueStrings(matchedExisting.skill_set, cand.skill_set, 50),
          top_technical_skills: pickMerged(matchedExisting.top_technical_skills, cand.top_technical_skills),
          technologies_tools: pickMerged(matchedExisting.technologies_tools, cand.technologies_tools),
          certifications: mergeUniqueStrings(
            matchedExisting.certifications,
            cand.certifications,
            FIELD_LIMITS.certificationsMax
          ),
          languages: mergeUniqueStrings(matchedExisting.languages, cand.languages, FIELD_LIMITS.languagesMax),
          open_to_relocation: matchedExisting.open_to_relocation || cand.open_to_relocation,
          open_to_contract: matchedExisting.open_to_contract || cand.open_to_contract,
          open_to_permanent: matchedExisting.open_to_permanent ?? cand.open_to_permanent,
          candidate_status: pickMerged(matchedExisting.candidate_status, cand.candidate_status),
          candidate_stage: matchedExisting.candidate_stage || cand.candidate_stage,
          source: pickMerged(matchedExisting.source, cand.source),
          origin: pickMerged(matchedExisting.origin, cand.origin),
          is_active: matchedExisting.is_active ?? cand.is_active,
          is_hot: matchedExisting.is_hot || cand.is_hot,
          is_fresh: matchedExisting.is_fresh || cand.is_fresh,
          is_unqualified: matchedExisting.is_unqualified || cand.is_unqualified,
          reason_for_rejection: pickMerged(matchedExisting.reason_for_rejection, cand.reason_for_rejection),
          rating: matchedExisting.rating || cand.rating,
          qualified: matchedExisting.qualified || cand.qualified,
          technical_recruiter: pickMerged(matchedExisting.technical_recruiter, cand.technical_recruiter),
          sent_to_recruitment_lead: matchedExisting.sent_to_recruitment_lead || cand.sent_to_recruitment_lead,
          sent_to_technical_lead: matchedExisting.sent_to_technical_lead || cand.sent_to_technical_lead,
          tl_approved: matchedExisting.tl_approved || cand.tl_approved,
          rl_approved: matchedExisting.rl_approved || cand.rl_approved,
          assignment_completed: matchedExisting.assignment_completed || cand.assignment_completed,
          assignment_location: pickMerged(matchedExisting.assignment_location, cand.assignment_location),
          tech_assignment: pickMerged(matchedExisting.tech_assignment, cand.tech_assignment),
          ikm_tested: matchedExisting.ikm_tested || cand.ikm_tested,
          ikm_1_subject: pickMerged(matchedExisting.ikm_1_subject, cand.ikm_1_subject),
          ikm_1_score: pickMerged(matchedExisting.ikm_1_score, cand.ikm_1_score),
          ikm_1_percentile: pickMerged(matchedExisting.ikm_1_percentile, cand.ikm_1_percentile),
          ikm_2_subject: pickMerged(matchedExisting.ikm_2_subject, cand.ikm_2_subject),
          ikm_2_score: pickMerged(matchedExisting.ikm_2_score, cand.ikm_2_score),
          ikm_2_percentile: pickMerged(matchedExisting.ikm_2_percentile, cand.ikm_2_percentile),
          source_file_name: pickMerged(matchedExisting.source_file_name, cand.source_file_name),
          cv_parsed: matchedExisting.cv_parsed || cand.cv_parsed,
          formatted_resume_generated:
            matchedExisting.formatted_resume_generated || cand.formatted_resume_generated,
          candidate_summary_generated:
            matchedExisting.candidate_summary_generated || cand.candidate_summary_generated,
          formatted_resume_doc: matchedExisting.formatted_resume_doc?.fileName
            ? matchedExisting.formatted_resume_doc
            : cand.formatted_resume_doc,
          candidate_summary_doc: matchedExisting.candidate_summary_doc?.fileName
            ? matchedExisting.candidate_summary_doc
            : cand.candidate_summary_doc,
          attachments: mergeAttachmentsList(matchedExisting.attachments, cand.attachments),
        },
        cand.experienceRecords.length
      );

      const { ownerId: _ignoreOwner, ...updatable } = sanitized;
      ops.push({
        mode: 'update',
        collectionName: 'candidates',
        docId: matchedExisting.id,
        data: { ...updatable, updated_at: serverTimestamp() },
        label: `Candidate "${sanitized.full_name}"`,
        category: 'candidates',
      });
      toUpdate += 1;
      continue;
    }

    const targetId =
      strategy === 'create_new'
        ? generateRecordId('cand')
        : cand.zohoCandidateId || generateRecordId('cand');

    const sanitized = buildSanitizedCandidatePayload(
      ownerId,
      {
        ...cand,
        legacy_code: cand.legacy_code || generateCandidateNumber(),
      },
      cand.experienceRecords.length
    );

    ops.push({
      mode: 'create',
      collectionName: 'candidates',
      docId: targetId,
      data: { ...sanitized, created_at: serverTimestamp(), updated_at: serverTimestamp() },
      label: `Candidate "${sanitized.full_name}"`,
      category: 'candidates',
    });

    for (const exp of cand.experienceRecords) {
      const expId = strategy === 'create_new' ? generateRecordId('exp') : exp.id;
      const expPayload = buildSanitizedCandidateExperiencePayload(ownerId, {
        ...exp,
        candidate_id: targetId,
      });
      childOps.push({
        mode: 'create',
        collectionName: 'candidate_experience',
        docId: expId,
        data: { ...expPayload, created_at: serverTimestamp(), updated_at: serverTimestamp() },
        label: `Experience ${exp.job_title}`,
        category: 'candidates',
      });
    }

    for (const edu of cand.educationRecords) {
      const eduId = strategy === 'create_new' ? generateRecordId('edu') : edu.id;
      const eduPayload = buildSanitizedCandidateEducationPayload(ownerId, {
        ...edu,
        candidate_id: targetId,
      });
      childOps.push({
        mode: 'create',
        collectionName: 'candidate_education',
        docId: eduId,
        data: { ...eduPayload, created_at: serverTimestamp(), updated_at: serverTimestamp() },
        label: `Education ${edu.institution}`,
        category: 'candidates',
      });
    }

    for (const note of cand.noteRecords) {
      const noteId = strategy === 'create_new' ? generateRecordId('note') : note.id;
      const notePayload = buildSanitizedNotePayload(ownerId, {
        ...note,
        candidate_id: targetId,
        parent_id: targetId,
      });
      childOps.push({
        mode: 'create',
        collectionName: 'notes',
        docId: noteId,
        data: { ...notePayload, created_at: serverTimestamp(), updated_at: serverTimestamp() },
        label: `Note ${noteId}`,
        category: 'candidates',
      });
    }

    toCreate += 1;
  }

  return {
    strategy,
    incoming: bundle.candidates.length,
    toCreate,
    toUpdate,
    toSkip,
    notices,
    ops,
    childOps,
  };
}

export async function executeZohoCandidatesImport(params: {
  ownerId: string;
  bundle: ZohoCsvBundleSummary;
  strategy: ZohoImportStrategy;
  existingCandidates: Candidate[];
  onProgress?: (progress: ImportProgressUpdate) => void;
}): Promise<ZohoImportExecutionSummary> {
  const { ownerId, bundle, strategy, existingCandidates, onProgress } = params;
  const plan = planZohoCandidatesImport({ ownerId, bundle, strategy, existingCandidates });

  const issues: string[] = [...plan.notices];
  const countsMap: Record<TransferEntityCategory, CategoryImportCounts> = {
    clients: { category: 'clients', label: 'Clients', imported: 0, updated: 0, skipped: 0 },
    contacts: { category: 'contacts', label: 'Contacts', imported: 0, updated: 0, skipped: 0 },
    jobs: { category: 'jobs', label: 'Jobs', imported: 0, updated: 0, skipped: 0 },
    candidates: {
      category: 'candidates',
      label: 'Zoho Candidates',
      imported: 0,
      updated: 0,
      skipped: plan.toSkip,
    },
    submissions: { category: 'submissions', label: 'Submissions', imported: 0, updated: 0, skipped: 0 },
    resumes: { category: 'resumes', label: 'Resumes', imported: 0, updated: 0, skipped: 0 },
    emailTemplates: { category: 'emailTemplates', label: 'Templates', imported: 0, updated: 0, skipped: 0 },
  };

  const totalOps = Math.max(1, plan.ops.length + plan.childOps.length);
  const tracker = { completedOps: 0, totalOps };

  await commitOpsSafely(plan.ops, countsMap, issues, {
    phase: 'Importing Zoho Recruit candidates',
    phaseIndex: 1,
    totalPhases: 2,
    tracker,
    onProgress,
    chunkSize: ZOHO_CHUNK_SIZE,
  });

  await commitOpsSafely(plan.childOps, countsMap, issues, {
    phase: 'Importing Candidate Experience, Education & Notes',
    phaseIndex: 2,
    totalPhases: 2,
    tracker,
    onProgress,
    chunkSize: ZOHO_CHUNK_SIZE,
    skipCountIncrement: true,
  });

  onProgress?.({
    phase: 'Zoho candidate import complete',
    phaseIndex: 2,
    totalPhases: 2,
    completedOps: totalOps,
    totalOps,
    batchIndex: 1,
    totalBatches: 1,
    percent: 100,
  });

  const imported = countsMap.candidates.imported;
  const updated = countsMap.candidates.updated;
  const skipped = countsMap.candidates.skipped;

  if (imported > 0 || updated > 0) {
    try {
      await logActivity({
        ownerId,
        entityType: 'Candidate',
        entityId: generateRecordId('zoho'),
        entityName: 'Zoho Recruit CSV Import',
        actionType: 'Migration Imported',
        summary: `Imported Zoho CSVs (${strategy}): ${imported} created, ${updated} updated, ${skipped} skipped`,
      });
    } catch {
      // Non-fatal
    }
  }

  return { strategy, imported, updated, skipped, issues };
}
