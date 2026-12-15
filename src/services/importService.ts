import {
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase';
import {
  buildSanitizedCandidatePayload,
  buildSanitizedClientPayload,
  buildSanitizedContactPayload,
  buildSanitizedJobPayload,
  generateCandidateNumber,
  generateRecordId,
  logActivity,
} from './firestoreService';
import {
  FIELD_LIMITS,
  type Candidate,
  type CandidateAttachment,
  type Client,
  type ClientPipelineStage,
  type ClientRelationshipType,
  type Contact,
  type EducationEntry,
  type EmailTemplate,
  type Job,
  type Submission,
  type WorkHistoryEntry,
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

const CHUNK_SIZE = 250;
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

function pickMerged(existingVal: string, incomingVal: string): string {
  return existingVal.trim() ? existingVal : incomingVal;
}

function mergeUniqueStrings(existingList: string[], incomingList: string[], maxItems: number): string[] {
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
        if (op.mode === 'create') {
          countsMap[op.category].imported += 1;
        } else {
          countsMap[op.category].updated += 1;
        }
      }
    } catch {
      // Fallback to individual writes so one rejected record never blocks valid siblings
      for (const op of chunk) {
        try {
          const ref = doc(db, op.collectionName, op.docId);
          if (op.mode === 'create' && !op.forceUpdate) {
            await setDoc(ref, op.data);
            countsMap[op.category].imported += 1;
          } else {
            await updateDoc(ref, op.data);
            countsMap[op.category].updated += 1;
          }
          succeededIds.add(`${op.collectionName}:${op.docId}`);
        } catch (err) {
          countsMap[op.category].skipped += 1;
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

    // Yield to browser between batches so UI stays responsive on 100+ companies and 600+ jobs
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
    contacts?: Contact[];
    jobs: Job[];
    candidates: Candidate[];
    submissions: Submission[];
    emailTemplates: EmailTemplate[];
  };
}): PlannedTalentHubImport {
  const { ownerId, bundle, strategy, existing } = params;
  const existingContacts = existing.contacts ?? [];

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
      label: 'Contacts',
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
      label: 'Submissions',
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

  // Existing record indexes
  const existingClientById = new Map(existing.clients.map((c) => [c.id, c]));
  const existingClientByNormName = new Map<string, Client>();
  for (const c of existing.clients) {
    const k = normalizeCompanyNameKey(c.companyName);
    if (k && !existingClientByNormName.has(k)) {
      existingClientByNormName.set(k, c);
    }
  }

  const existingContactById = new Map(existingContacts.map((c) => [c.id, c]));
  const existingContactByEmailKey = new Map<string, Contact>();
  const existingContactByNameKey = new Map<string, Contact[]>();
  for (const cnt of existingContacts) {
    if (cnt.email) {
      const ek = `${cnt.clientId}::email::${normEmail(cnt.email)}`;
      if (!existingContactByEmailKey.has(ek)) existingContactByEmailKey.set(ek, cnt);
    }
    const normPerson = normalizePersonNameKey(cnt.fullName);
    if (normPerson && normPerson !== 'unnamed contact') {
      const nk = `${cnt.clientId}::name::${normPerson}`;
      const list = existingContactByNameKey.get(nk) ?? [];
      list.push(cnt);
      existingContactByNameKey.set(nk, list);
    }
  }

  const existingJobById = new Map(existing.jobs.map((j) => [j.id, j]));
  const existingJobByTitleKey = new Map<string, Job>();
  for (const j of existing.jobs) {
    const tk = `${j.clientId}::title::${normalizeCompanyNameKey(j.title)}`;
    if (!existingJobByTitleKey.has(tk)) existingJobByTitleKey.set(tk, j);
  }

  const existingCandidateById = new Map(existing.candidates.map((c) => [c.id, c]));
  const existingSubmissionById = new Map(existing.submissions.map((s) => [s.id, s]));
  const existingTemplateById = new Map(existing.emailTemplates.map((t) => [t.id, t]));

  // Canonical company lookup maps populated strictly parent-first:
  // keyed by BOTH source company_id AND normalized company_name
  const resolvedClientBySourceId = new Map<string, { id: string; companyName: string }>();
  const resolvedClientByNormName = new Map<string, { id: string; companyName: string }>();
  const usedClientIds = new Set<string>(existingClientById.keys());

  const clientOps: PendingWriteOp[] = [];
  const templateOps: PendingWriteOp[] = [];
  const contactOps: PendingWriteOp[] = [];
  const jobOps: PendingWriteOp[] = [];
  const candidateOps: PendingWriteOp[] = [];
  const resumeOps: PendingWriteOp[] = [];
  const submissionOps: PendingWriteOp[] = [];

  // ==========================================================
  // STEP 1: CLIENTS FIRST (match by ID or normalized name, merge missing fields or create)
  // ==========================================================
  const batchClientBySourceId = new Map<string, { id: string; companyName: string }>();
  const batchClientByNormName = new Map<string, { id: string; companyName: string }>();

  for (const item of bundle.clients) {
    const normCompany = normalizeCompanyNameKey(item.companyName);

    // Intra-batch deduplication by source company_id or normalized company_name
    const dupById = item.sourceId ? batchClientBySourceId.get(item.sourceId) : undefined;
    const dupByName = normCompany ? batchClientByNormName.get(normCompany) : undefined;
    const batchDup = dupById || dupByName;
    if (batchDup) {
      breakdownMap.clients.toSkipDuplicate += 1;
      duplicateNotices.push(
        `Duplicate client "${item.companyName}" in import file skipped; child contacts & jobs link to primary "${batchDup.companyName}".`
      );
      if (item.sourceId) {
        resolvedClientBySourceId.set(item.sourceId, batchDup);
        batchClientBySourceId.set(item.sourceId, batchDup);
      }
      if (normCompany) {
        resolvedClientByNormName.set(normCompany, batchDup);
      }
      continue;
    }

    const matchedExisting =
      strategy === 'merge_upsert'
        ? (item.sourceId ? existingClientById.get(item.sourceId) : undefined) ||
          (normCompany ? existingClientByNormName.get(normCompany) : undefined)
        : undefined;

    if (matchedExisting) {
      const canonicalName = matchedExisting.companyName || item.companyName;
      const mergedRel: ClientRelationshipType =
        matchedExisting.relationshipType === 'Customer' || item.relationshipType === 'Customer'
          ? 'Customer'
          : matchedExisting.relationshipType;
      const mergedStage: ClientPipelineStage =
        mergedRel === 'Customer' && matchedExisting.relationshipType === 'Lead'
          ? 'Active Client'
          : matchedExisting.pipelineStage;

      const merged = buildSanitizedClientPayload(ownerId, {
        companyName: canonicalName,
        relationshipType: mergedRel,
        pipelineStage: mergedStage,
        industry: pickMerged(matchedExisting.industry, item.industry),
        website: pickMerged(matchedExisting.website, item.website),
        location: pickMerged(matchedExisting.location, item.location),
        primaryContactName: pickMerged(matchedExisting.primaryContactName, item.primaryContactName),
        primaryContactTitle: pickMerged(matchedExisting.primaryContactTitle, item.primaryContactTitle),
        primaryContactEmail: pickMerged(matchedExisting.primaryContactEmail, item.primaryContactEmail),
        primaryContactPhone: pickMerged(matchedExisting.primaryContactPhone, item.primaryContactPhone),
        estimatedDealValue: matchedExisting.estimatedDealValue || item.estimatedDealValue,
        feeTerms: pickMerged(matchedExisting.feeTerms, item.feeTerms),
        nextFollowUp: pickMerged(matchedExisting.nextFollowUp, item.nextFollowUp),
        notes: pickMerged(matchedExisting.notes, item.notes),
      });

      const hasChanges =
        merged.relationshipType !== matchedExisting.relationshipType ||
        merged.pipelineStage !== matchedExisting.pipelineStage ||
        merged.industry !== matchedExisting.industry ||
        merged.website !== matchedExisting.website ||
        merged.location !== matchedExisting.location ||
        merged.primaryContactName !== matchedExisting.primaryContactName ||
        merged.primaryContactTitle !== matchedExisting.primaryContactTitle ||
        merged.primaryContactEmail !== matchedExisting.primaryContactEmail ||
        merged.primaryContactPhone !== matchedExisting.primaryContactPhone ||
        merged.estimatedDealValue !== matchedExisting.estimatedDealValue ||
        merged.feeTerms !== matchedExisting.feeTerms ||
        merged.nextFollowUp !== matchedExisting.nextFollowUp ||
        merged.notes !== matchedExisting.notes;

      if (matchedExisting.pipelineStage === 'Inactive' || !hasChanges) {
        breakdownMap.clients.toSkipDuplicate += 1;
        duplicateNotices.push(
          matchedExisting.pipelineStage === 'Inactive'
            ? `Client "${canonicalName}" is Inactive and was kept unchanged.`
            : `Client "${canonicalName}" matched existing record with no missing fields to merge.`
        );
      } else {
        const { ownerId: _ignoreOwner, ...updatable } = merged;
        clientOps.push({
          mode: 'update',
          collectionName: 'clients',
          docId: matchedExisting.id,
          data: { ...updatable, updatedAt: serverTimestamp() },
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

      const sanitized = buildSanitizedClientPayload(ownerId, {
        companyName: item.companyName,
        relationshipType: item.relationshipType,
        pipelineStage: item.pipelineStage,
        industry: item.industry,
        website: item.website,
        location: item.location,
        primaryContactName: item.primaryContactName,
        primaryContactTitle: item.primaryContactTitle,
        primaryContactEmail: item.primaryContactEmail,
        primaryContactPhone: item.primaryContactPhone,
        estimatedDealValue: item.estimatedDealValue,
        feeTerms: item.feeTerms,
        nextFollowUp: item.nextFollowUp,
        notes: item.notes,
      });

      clientOps.push({
        mode: 'create',
        collectionName: 'clients',
        docId: targetId,
        data: { ...sanitized, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
        label: `Client "${sanitized.companyName}"`,
        category: 'clients',
      });
      breakdownMap.clients.toCreate += 1;

      const refEntry = { id: targetId, companyName: sanitized.companyName };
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

  // Email Templates (Phase 1 alongside clients)
  const templateIdMap = new Map<string, string>();
  for (const tpl of bundle.emailTemplates) {
    const canMerge = strategy === 'merge_upsert' && tpl.sourceId && existingTemplateById.has(tpl.sourceId);
    const targetId =
      strategy === 'create_new' || !tpl.sourceId ? generateRecordId('tpl') : tpl.sourceId;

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
        data: {
          ownerId,
          ...baseData,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        label: `Template "${baseData.name}"`,
        category: 'emailTemplates',
      });
      breakdownMap.emailTemplates.toCreate += 1;
    }

    if (tpl.sourceId) {
      templateIdMap.set(tpl.sourceId, targetId);
    }
  }

  // Helper for Steps 2 & 3: resolve parent company via source company_id first,
  // fallback to normalized company_name, and auto-create a minimal client if missing
  const resolveOrAutoCreateParentClient = (input: {
    rawClientId: string;
    rawClientName: string;
    defaultRel: ClientRelationshipType;
    reason: string;
    fallbackLocation?: string;
    primaryContact?: {
      fullName: string;
      jobTitle: string;
      email: string;
      phone: string;
    };
  }): { id: string; companyName: string } | null => {
    // 1. Lookup via export map by source company_id
    if (input.rawClientId && resolvedClientBySourceId.has(input.rawClientId)) {
      return resolvedClientBySourceId.get(input.rawClientId)!;
    }

    // 2. Lookup against existing clients in workspace by ID (if merge_upsert or fallback link)
    if (input.rawClientId && existingClientById.has(input.rawClientId)) {
      const existingCli = existingClientById.get(input.rawClientId)!;
      const entry = { id: existingCli.id, companyName: existingCli.companyName };
      resolvedClientBySourceId.set(input.rawClientId, entry);
      const nk = normalizeCompanyNameKey(existingCli.companyName);
      if (nk && !resolvedClientByNormName.has(nk)) {
        resolvedClientByNormName.set(nk, entry);
      }
      return entry;
    }

    const normCompany = normalizeCompanyNameKey(input.rawClientName);

    // 3. Lookup via export map by normalized company_name
    if (normCompany && resolvedClientByNormName.has(normCompany)) {
      const entry = resolvedClientByNormName.get(normCompany)!;
      if (input.rawClientId) {
        resolvedClientBySourceId.set(input.rawClientId, entry);
      }
      return entry;
    }

    // 4. Lookup against existing clients in workspace by normalized company_name
    if (normCompany && existingClientByNormName.has(normCompany)) {
      const existingCli = existingClientByNormName.get(normCompany)!;
      const entry = { id: existingCli.id, companyName: existingCli.companyName };
      resolvedClientByNormName.set(normCompany, entry);
      if (input.rawClientId) {
        resolvedClientBySourceId.set(input.rawClientId, entry);
      }
      return entry;
    }

    // 5. Auto-create minimal client record from company_name so child is never orphaned
    const cleanName = input.rawClientName.trim();
    if (!cleanName) {
      return null;
    }

    const targetId =
      strategy === 'merge_upsert' && input.rawClientId && !usedClientIds.has(input.rawClientId)
        ? input.rawClientId
        : generateRecordId('cli');
    usedClientIds.add(targetId);

    const sanitized = buildSanitizedClientPayload(ownerId, {
      companyName: cleanName,
      relationshipType: input.defaultRel,
      pipelineStage: input.defaultRel === 'Customer' ? 'Active Client' : 'New Lead',
      industry: '',
      website: '',
      location: input.fallbackLocation ?? '',
      primaryContactName: input.primaryContact?.fullName ?? '',
      primaryContactTitle: input.primaryContact?.jobTitle ?? '',
      primaryContactEmail: input.primaryContact?.email ?? '',
      primaryContactPhone: input.primaryContact?.phone ?? '',
      estimatedDealValue: 0,
      feeTerms: '',
      nextFollowUp: '',
      notes: `Auto-created during Talent Hub import (${input.reason}).`,
    });

    clientOps.push({
      mode: 'create',
      collectionName: 'clients',
      docId: targetId,
      data: { ...sanitized, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
      label: `Client "${sanitized.companyName}" (auto-created)`,
      category: 'clients',
    });
    breakdownMap.clients.toCreate += 1;

    const entry = { id: targetId, companyName: sanitized.companyName };
    if (input.rawClientId) {
      resolvedClientBySourceId.set(input.rawClientId, entry);
    }
    resolvedClientBySourceId.set(targetId, entry);
    if (normCompany) {
      resolvedClientByNormName.set(normCompany, entry);
    }
    autoCreatedClients.push({
      companyName: sanitized.companyName,
      sourceClientId: input.rawClientId,
      resolvedClientId: targetId,
      reason: input.reason,
    });

    return entry;
  };

  // ==========================================================
  // STEP 2: CONTACTS SECOND (resolve parent clientId + clientName, dedupe per company)
  // ==========================================================
  const usedContactIds = new Set<string>(existingContactById.keys());
  const batchContactBySourceId = new Set<string>();
  const batchContactByEmailKey = new Set<string>();
  const batchContactEmailsByNameKey = new Map<string, string[]>();

  for (const cnt of bundle.contacts) {
    const parentClient = resolveOrAutoCreateParentClient({
      rawClientId: cnt.clientId,
      rawClientName: cnt.clientName,
      defaultRel: 'Lead',
      reason: `Contact "${cnt.fullName}"`,
      primaryContact: {
        fullName: cnt.fullName,
        jobTitle: cnt.jobTitle,
        email: cnt.email,
        phone: cnt.phone || cnt.mobilePhone,
      },
    });

    if (!parentClient) {
      breakdownMap.contacts.toSkipDuplicate += 1;
      unlinkedNotices.push(
        cnt.clientId
          ? `Contact "${cnt.fullName}" skipped: company_id "${cnt.clientId}" did not match any client and no company_name was provided.`
          : `Contact "${cnt.fullName}" skipped: missing both company_id and company_name.`
      );
      continue;
    }

    const emailNormalized = normEmail(cnt.email);
    const emailKey = emailNormalized ? `${parentClient.id}::email::${emailNormalized}` : '';
    const normPerson = normalizePersonNameKey(cnt.fullName);
    const nameKey =
      normPerson && normPerson !== 'unnamed contact'
        ? `${parentClient.id}::name::${normPerson}`
        : '';

    const batchEmailsForName = nameKey ? batchContactEmailsByNameKey.get(nameKey) : undefined;
    const isBatchNameConflict =
      Boolean(batchEmailsForName) &&
      batchEmailsForName!.some(
        (seenEmail) => !emailNormalized || !seenEmail || seenEmail === emailNormalized
      );

    // Intra-batch duplicate prevention for the same company
    if (
      (cnt.sourceId && batchContactBySourceId.has(cnt.sourceId)) ||
      (emailKey && batchContactByEmailKey.has(emailKey)) ||
      isBatchNameConflict
    ) {
      breakdownMap.contacts.toSkipDuplicate += 1;
      duplicateNotices.push(
        `Duplicate contact "${cnt.fullName}" (${cnt.email || 'no email'}) at ${parentClient.companyName} in export file skipped.`
      );
      continue;
    }

    // Existing workspace duplicate check for the same company (ID, email+company, or normalized name+company)
    const nameCandidates = nameKey ? existingContactByNameKey.get(nameKey) ?? [] : [];
    const matchedByName = nameCandidates.find((candidate) => {
      const candidateEmail = normEmail(candidate.email);
      return !emailNormalized || !candidateEmail || emailNormalized === candidateEmail;
    });

    const matchedExisting =
      (cnt.sourceId && strategy === 'merge_upsert'
        ? existingContactById.get(cnt.sourceId)
        : undefined) ||
      (emailKey ? existingContactByEmailKey.get(emailKey) : undefined) ||
      matchedByName;

    if (matchedExisting) {
      if (strategy === 'merge_upsert') {
        const merged = buildSanitizedContactPayload(ownerId, {
          clientId: parentClient.id,
          clientName: parentClient.companyName,
          fullName: matchedExisting.fullName || cnt.fullName,
          jobTitle: pickMerged(matchedExisting.jobTitle, cnt.jobTitle),
          department: pickMerged(matchedExisting.department, cnt.department),
          email: pickMerged(matchedExisting.email, cnt.email),
          phone: pickMerged(matchedExisting.phone, cnt.phone),
          mobilePhone: pickMerged(matchedExisting.mobilePhone, cnt.mobilePhone),
          linkedinUrl: pickMerged(matchedExisting.linkedinUrl, cnt.linkedinUrl),
          isPrimary: matchedExisting.isPrimary || cnt.isPrimary,
          notes: pickMerged(matchedExisting.notes, cnt.notes),
        });

        const hasChanges =
          merged.clientId !== matchedExisting.clientId ||
          merged.clientName !== matchedExisting.clientName ||
          merged.jobTitle !== matchedExisting.jobTitle ||
          merged.department !== matchedExisting.department ||
          merged.email !== matchedExisting.email ||
          merged.phone !== matchedExisting.phone ||
          merged.mobilePhone !== matchedExisting.mobilePhone ||
          merged.linkedinUrl !== matchedExisting.linkedinUrl ||
          merged.isPrimary !== matchedExisting.isPrimary ||
          merged.notes !== matchedExisting.notes;

        if (hasChanges) {
          const { ownerId: _ignoreOwner, ...updatable } = merged;
          contactOps.push({
            mode: 'update',
            collectionName: 'contacts',
            docId: matchedExisting.id,
            data: { ...updatable, updatedAt: serverTimestamp() },
            label: `Contact "${merged.fullName}"`,
            category: 'contacts',
            parentClientId: parentClient.id,
          });
          breakdownMap.contacts.toUpdate += 1;
        } else {
          breakdownMap.contacts.toSkipDuplicate += 1;
          duplicateNotices.push(
            `Contact "${matchedExisting.fullName}" already exists at ${parentClient.companyName}; skipped duplicate.`
          );
        }
      } else {
        breakdownMap.contacts.toSkipDuplicate += 1;
        duplicateNotices.push(
          `Contact "${matchedExisting.fullName}" already exists at ${parentClient.companyName}; skipped duplicate.`
        );
      }

      if (cnt.sourceId) batchContactBySourceId.add(cnt.sourceId);
      if (emailKey) batchContactByEmailKey.add(emailKey);
      if (nameKey) {
        const list = batchContactEmailsByNameKey.get(nameKey) ?? [];
        list.push(emailNormalized);
        batchContactEmailsByNameKey.set(nameKey, list);
      }
      continue;
    }

    const targetContactId =
      strategy === 'merge_upsert' && cnt.sourceId && !usedContactIds.has(cnt.sourceId)
        ? cnt.sourceId
        : generateRecordId('cnt');
    usedContactIds.add(targetContactId);

    const sanitized = buildSanitizedContactPayload(ownerId, {
      clientId: parentClient.id,
      clientName: parentClient.companyName,
      fullName: cnt.fullName,
      jobTitle: cnt.jobTitle,
      department: cnt.department,
      email: cnt.email,
      phone: cnt.phone,
      mobilePhone: cnt.mobilePhone,
      linkedinUrl: cnt.linkedinUrl,
      isPrimary: cnt.isPrimary,
      notes: cnt.notes,
    });

    contactOps.push({
      mode: 'create',
      collectionName: 'contacts',
      docId: targetContactId,
      data: { ...sanitized, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
      label: `Contact "${sanitized.fullName}"`,
      category: 'contacts',
      parentClientId: parentClient.id,
    });
    breakdownMap.contacts.toCreate += 1;

    if (cnt.sourceId) batchContactBySourceId.add(cnt.sourceId);
    if (emailKey) batchContactByEmailKey.add(emailKey);
    if (nameKey) {
      const list = batchContactEmailsByNameKey.get(nameKey) ?? [];
      list.push(emailNormalized);
      batchContactEmailsByNameKey.set(nameKey, list);
    }
  }

  // ==========================================================
  // STEP 3: JOBS THIRD (resolve parent clientId + clientName, dedupe per company)
  // ==========================================================
  const jobIdMap = new Map<string, string>();
  const jobMetaMap = new Map<
    string,
    { title: string; jobType: Job['jobType']; clientId: string; clientName: string }
  >();
  for (const j of existing.jobs) {
    jobMetaMap.set(j.id, {
      title: j.title,
      jobType: j.jobType,
      clientId: j.clientId,
      clientName: j.clientName,
    });
  }

  const usedJobIds = new Set<string>(existingJobById.keys());
  const batchJobBySourceId = new Map<string, string>();
  const batchJobByTitleKey = new Map<string, string>();

  for (const job of bundle.jobs) {
    const parentClient = resolveOrAutoCreateParentClient({
      rawClientId: job.clientId,
      rawClientName: job.clientName,
      defaultRel: job.jobType === 'Lead' ? 'Lead' : 'Customer',
      reason: `Job "${job.title}"`,
      fallbackLocation: job.location,
    });

    if (!parentClient) {
      breakdownMap.jobs.toSkipDuplicate += 1;
      unlinkedNotices.push(
        job.clientId
          ? `Job "${job.title}" skipped: company_id "${job.clientId}" did not match any client and no company_name was provided.`
          : `Job "${job.title}" skipped: missing both company_id and company_name.`
      );
      continue;
    }

    const titleKey = `${parentClient.id}::title::${normalizeCompanyNameKey(job.title)}`;

    // Intra-batch duplicate prevention for the same company
    const dupJobId =
      (job.sourceId ? batchJobBySourceId.get(job.sourceId) : undefined) ||
      batchJobByTitleKey.get(titleKey);
    if (dupJobId) {
      breakdownMap.jobs.toSkipDuplicate += 1;
      duplicateNotices.push(
        `Duplicate job "${job.title}" at ${parentClient.companyName} in export file skipped.`
      );
      if (job.sourceId) jobIdMap.set(job.sourceId, dupJobId);
      continue;
    }

    // Existing workspace duplicate check for the same company (ID or normalized job_title + company)
    const matchedExisting =
      (job.sourceId && strategy === 'merge_upsert'
        ? existingJobById.get(job.sourceId)
        : undefined) || existingJobByTitleKey.get(titleKey);

    if (matchedExisting) {
      if (strategy === 'merge_upsert' && matchedExisting.status !== 'Archived') {
        const mergedSkills = mergeUniqueStrings(matchedExisting.requiredSkills, job.requiredSkills, 25);
        const merged = buildSanitizedJobPayload(ownerId, {
          title: matchedExisting.title || job.title,
          jobType: matchedExisting.jobType || job.jobType,
          clientId: parentClient.id,
          clientName: parentClient.companyName,
          department: pickMerged(matchedExisting.department, job.department),
          location: pickMerged(matchedExisting.location, job.location),
          employmentType: matchedExisting.employmentType || job.employmentType,
          compensationRange: pickMerged(matchedExisting.compensationRange, job.compensationRange),
          feePercentage: matchedExisting.feePercentage || job.feePercentage,
          status: matchedExisting.status || job.status,
          priority: matchedExisting.priority || job.priority,
          description: pickMerged(matchedExisting.description, job.description),
          requiredSkills: mergedSkills,
        });

        const hasChanges =
          merged.department !== matchedExisting.department ||
          merged.location !== matchedExisting.location ||
          merged.compensationRange !== matchedExisting.compensationRange ||
          merged.feePercentage !== matchedExisting.feePercentage ||
          merged.description !== matchedExisting.description ||
          merged.requiredSkills.length !== matchedExisting.requiredSkills.length;

        if (hasChanges) {
          const { ownerId: _ignoreOwner, ...updatable } = merged;
          jobOps.push({
            mode: 'update',
            collectionName: 'jobs',
            docId: matchedExisting.id,
            data: { ...updatable, updatedAt: serverTimestamp() },
            label: `Job "${merged.title}"`,
            category: 'jobs',
            parentClientId: parentClient.id,
          });
          breakdownMap.jobs.toUpdate += 1;
        } else {
          breakdownMap.jobs.toSkipDuplicate += 1;
          duplicateNotices.push(
            `Job "${matchedExisting.title}" already exists at ${parentClient.companyName}; skipped duplicate.`
          );
        }
      } else {
        breakdownMap.jobs.toSkipDuplicate += 1;
        duplicateNotices.push(
          matchedExisting.status === 'Archived'
            ? `Job "${matchedExisting.title}" at ${parentClient.companyName} is Archived and kept unchanged.`
            : `Job "${matchedExisting.title}" already exists at ${parentClient.companyName}; skipped duplicate.`
        );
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
      title: job.title,
      jobType: job.jobType,
      clientId: parentClient.id,
      clientName: parentClient.companyName,
      department: job.department,
      location: job.location,
      employmentType: job.employmentType,
      compensationRange: job.compensationRange,
      feePercentage: job.feePercentage,
      status: job.status,
      priority: job.priority,
      description: job.description,
      requiredSkills: job.requiredSkills,
    });

    jobOps.push({
      mode: 'create',
      collectionName: 'jobs',
      docId: targetJobId,
      data: { ...sanitized, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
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
      jobType: sanitized.jobType,
      clientId: parentClient.id,
      clientName: parentClient.companyName,
    });
  }

  // ==========================================================
  // STEP 4: CANDIDATES
  // ==========================================================
  const candidateIdMap = new Map<string, string>();
  const candidateMetaMap = new Map<
    string,
    {
      fullName: string;
      candidateNumber: string;
      email: string;
      hasResumeDoc: boolean;
      hasSummaryDoc: boolean;
      summary: string;
      speculativePitch: string;
      skills: string[];
      workHistory: Candidate['workHistory'];
    }
  >();

  for (const c of existing.candidates) {
    candidateMetaMap.set(c.id, {
      fullName: c.fullName,
      candidateNumber: c.candidateNumber,
      email: c.email,
      hasResumeDoc: Boolean(c.formattedResumeDoc?.fileName),
      hasSummaryDoc: Boolean(c.candidateSummaryDoc?.fileName),
      summary: c.summary,
      speculativePitch: c.speculativePitch,
      skills: c.skills,
      workHistory: c.workHistory,
    });
  }

  for (const cand of bundle.candidates) {
    let resolvedJobId = '';
    let resolvedClientName = cand.assignedClientName;

    if (cand.assignedJobId) {
      if (jobIdMap.has(cand.assignedJobId)) {
        resolvedJobId = jobIdMap.get(cand.assignedJobId)!;
      } else if (existingJobById.has(cand.assignedJobId)) {
        resolvedJobId = cand.assignedJobId;
      }

      if (resolvedJobId) {
        resolvedClientName = jobMetaMap.get(resolvedJobId)?.clientName || resolvedClientName;
      } else {
        unlinkedNotices.push(
          `Candidate "${cand.fullName}": assigned job "${cand.assignedJobId}" not found; imported to Talent Pool.`
        );
      }
    }

    const canMerge =
      strategy === 'merge_upsert' && cand.sourceId && existingCandidateById.has(cand.sourceId);
    const targetId =
      strategy === 'create_new' || !cand.sourceId ? generateRecordId('cand') : cand.sourceId;

    const candidateNumber =
      strategy === 'create_new' && !cand.candidateNumber
        ? generateCandidateNumber()
        : cand.candidateNumber || generateCandidateNumber();

    const sanitized = buildSanitizedCandidatePayload(ownerId, {
      candidateNumber,
      fullName: cand.fullName,
      currentTitle: cand.currentTitle,
      email: cand.email,
      whatsappPhone: cand.whatsappPhone,
      secondPhone: cand.secondPhone,
      linkedinUrl: cand.linkedinUrl,
      githubUrl: cand.githubUrl,
      portfolioUrl: cand.portfolioUrl,
      suburb: cand.suburb,
      city: cand.city,
      state: cand.state,
      location: cand.location,
      citizenship: cand.citizenship,
      passportNumber: cand.passportNumber,
      idNumber: cand.idNumber,
      dateOfBirth: cand.dateOfBirth,
      noticePeriod: cand.noticePeriod,
      currentSalary: cand.currentSalary,
      salaryFrequency: cand.salaryFrequency,
      desiredCompensation: cand.desiredCompensation,
      yearsExperience: cand.yearsExperience,
      summary: cand.summary,
      speculativePitch: cand.speculativePitch,
      skills: cand.skills,
      workHistory: cand.workHistory,
      education: cand.education,
      certifications: cand.certifications,
      languages: cand.languages,
      sourceFileName: cand.sourceFileName,
      stage: cand.stage,
      assignedJobId: resolvedJobId,
      assignedClientName: resolvedClientName,
      recruiterNotes: cand.recruiterNotes,
      formattedResumeDoc: cand.formattedResumeDoc,
      candidateSummaryDoc: cand.candidateSummaryDoc,
      candidateType: 'Unqualified',
      cvParsed: Boolean(cand.sourceFileName),
      formattedResumeGenerated: Boolean(cand.formattedResumeDoc?.fileName),
      candidateSummaryGenerated: Boolean(cand.candidateSummaryDoc?.fileName),
      attachments: [],
    });

    if (canMerge) {
      const { ownerId: _ignoreOwner, ...updatable } = sanitized;
      candidateOps.push({
        mode: 'update',
        collectionName: 'candidates',
        docId: targetId,
        data: { ...updatable, updatedAt: serverTimestamp() },
        label: `Candidate "${sanitized.fullName}"`,
        category: 'candidates',
      });
      breakdownMap.candidates.toUpdate += 1;
    } else {
      candidateOps.push({
        mode: 'create',
        collectionName: 'candidates',
        docId: targetId,
        data: { ...sanitized, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
        label: `Candidate "${sanitized.fullName}"`,
        category: 'candidates',
      });
      breakdownMap.candidates.toCreate += 1;
    }

    if (cand.sourceId) candidateIdMap.set(cand.sourceId, targetId);
    candidateMetaMap.set(targetId, {
      fullName: sanitized.fullName,
      candidateNumber: sanitized.candidateNumber,
      email: sanitized.email,
      hasResumeDoc: Boolean(sanitized.formattedResumeDoc.fileName),
      hasSummaryDoc: Boolean(sanitized.candidateSummaryDoc.fileName),
      summary: sanitized.summary,
      speculativePitch: sanitized.speculativePitch,
      skills: sanitized.skills,
      workHistory: sanitized.workHistory,
    });
  }

  // ==========================================================
  // STEP 5: RESUMES
  // ==========================================================
  for (const resItem of bundle.resumes) {
    let targetCandidateId = '';

    if (resItem.candidateId && candidateIdMap.has(resItem.candidateId)) {
      targetCandidateId = candidateIdMap.get(resItem.candidateId)!;
    } else if (resItem.candidateId && candidateMetaMap.has(resItem.candidateId)) {
      targetCandidateId = resItem.candidateId;
    } else if (resItem.candidateNumber) {
      for (const [cid, meta] of candidateMetaMap.entries()) {
        if (meta.candidateNumber.toLowerCase() === resItem.candidateNumber.toLowerCase()) {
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
    } else if (resItem.candidateName) {
      for (const [cid, meta] of candidateMetaMap.entries()) {
        if (meta.fullName.toLowerCase() === resItem.candidateName.toLowerCase()) {
          targetCandidateId = cid;
          break;
        }
      }
    }

    if (!targetCandidateId || !candidateMetaMap.has(targetCandidateId)) {
      breakdownMap.resumes.toSkipDuplicate += 1;
      unlinkedNotices.push(
        `Resume "${resItem.fileName || resItem.candidateName || resItem.sourceId || 'entry'}" skipped: matching candidate not found.`
      );
      continue;
    }

    const meta = candidateMetaMap.get(targetCandidateId)!;
    const isSummarySlot = resItem.documentType === 'candidate_summary';
    const slotKey = isSummarySlot ? 'candidateSummaryDoc' : 'formattedResumeDoc';
    const hadExistingSlot = isSummarySlot ? meta.hasSummaryDoc : meta.hasResumeDoc;

    const updateFields: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };

    if (resItem.fileName) {
      updateFields[slotKey] = {
        fileName: clamp(resItem.fileName, 200),
        url: clamp(resItem.url, 400),
        sizeBytes: Math.max(0, Math.min(25000000, resItem.sizeBytes || 0)),
        uploadedAt: clamp(resItem.uploadedAt, 60) || new Date().toISOString(),
      };
    }

    if (resItem.summary && (!meta.summary || strategy === 'merge_upsert')) {
      updateFields.summary = clamp(resItem.summary, 3000);
    }
    if (resItem.speculativePitch && (!meta.speculativePitch || strategy === 'merge_upsert')) {
      updateFields.speculativePitch = clamp(resItem.speculativePitch, 3000);
    }
    if (resItem.skills.length > 0) {
      updateFields.skills = Array.from(new Set([...meta.skills, ...resItem.skills])).slice(0, 30);
    }
    if (resItem.workHistory.length > 0 && (meta.workHistory.length === 0 || strategy === 'merge_upsert')) {
      updateFields.workHistory = resItem.workHistory.slice(0, 15);
    }

    if (Object.keys(updateFields).length <= 1) {
      breakdownMap.resumes.toSkipDuplicate += 1;
      duplicateNotices.push(
        `Resume for ${meta.fullName} skipped: no document file or profile updates present.`
      );
      continue;
    }

    resumeOps.push({
      mode: hadExistingSlot ? 'update' : 'create',
      forceUpdate: true,
      collectionName: 'candidates',
      docId: targetCandidateId,
      data: updateFields,
      label: `Resume for "${meta.fullName}"`,
      category: 'resumes',
    });
    if (hadExistingSlot) {
      breakdownMap.resumes.toUpdate += 1;
    } else {
      breakdownMap.resumes.toCreate += 1;
    }
  }

  // ==========================================================
  // STEP 6: SUBMISSIONS
  // ==========================================================
  for (const sub of bundle.submissions) {
    const resolvedJobId = jobIdMap.get(sub.jobId) || (jobMetaMap.has(sub.jobId) ? sub.jobId : '');
    const resolvedCandidateId =
      candidateIdMap.get(sub.candidateId) || (candidateMetaMap.has(sub.candidateId) ? sub.candidateId : '');

    if (!resolvedJobId || !resolvedCandidateId) {
      breakdownMap.submissions.toSkipDuplicate += 1;
      unlinkedNotices.push(
        `Submission (${sub.candidateName} → ${sub.jobTitle}) skipped: linked job or candidate not found.`
      );
      continue;
    }

    const jobMeta = jobMetaMap.get(resolvedJobId)!;
    const candMeta = candidateMetaMap.get(resolvedCandidateId)!;
    const resolvedClientId =
      resolvedClientBySourceId.get(sub.clientId)?.id ||
      (existingClientById.has(sub.clientId) ? sub.clientId : jobMeta.clientId);
    const resolvedTemplateId = templateIdMap.get(sub.emailTemplateId) || sub.emailTemplateId || 'imported';

    const canMerge =
      strategy === 'merge_upsert' && sub.sourceId && existingSubmissionById.has(sub.sourceId);
    const targetId =
      strategy === 'create_new' || !sub.sourceId ? generateRecordId('sub') : sub.sourceId;

    if (canMerge) {
      submissionOps.push({
        mode: 'update',
        collectionName: 'submissions',
        docId: targetId,
        data: {
          status: sub.status,
          updatedAt: serverTimestamp(),
        },
        label: `Submission "${candMeta.fullName} → ${jobMeta.title}"`,
        category: 'submissions',
      });
      breakdownMap.submissions.toUpdate += 1;
    } else {
      submissionOps.push({
        mode: 'create',
        collectionName: 'submissions',
        docId: targetId,
        data: {
          ownerId,
          jobId: resolvedJobId,
          jobTitle: clamp(sub.jobTitle || jobMeta.title, 140),
          jobType: sub.jobType || jobMeta.jobType,
          clientId: resolvedClientId,
          clientName: clamp(sub.clientName || jobMeta.clientName, 120),
          candidateId: resolvedCandidateId,
          candidateName: clamp(sub.candidateName || candMeta.fullName, 120),
          candidateNumber: clamp(sub.candidateNumber || candMeta.candidateNumber, 40) || 'EXP-IMPORT',
          recipientEmail: clamp(sub.recipientEmail, 160),
          emailTemplateId: clamp(resolvedTemplateId, 128),
          emailSubject: clamp(sub.emailSubject, 240) || `Candidate Submission — ${jobMeta.title}`,
          emailBody: clamp(sub.emailBody, 6000) || 'Imported submission record.',
          attachedDocType: sub.attachedDocType,
          attachedDocName: clamp(sub.attachedDocName, 200),
          attachedDocUrl: clamp(sub.attachedDocUrl, 400),
          status: sub.status,
          submittedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        label: `Submission "${candMeta.fullName} → ${jobMeta.title}"`,
        category: 'submissions',
      });
      breakdownMap.submissions.toCreate += 1;
    }
  }

  const categories = Object.values(breakdownMap);
  const totalToCommit = categories.reduce((sum, c) => sum + c.toCreate + c.toUpdate, 0);

  return {
    strategy,
    categories,
    autoCreatedClients,
    duplicateNotices,
    unlinkedNotices,
    totalToCommit,
    clientOps,
    templateOps,
    contactOps,
    jobOps,
    candidateOps,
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
    contacts?: Contact[];
    jobs: Job[];
    candidates: Candidate[];
    submissions: Submission[];
    emailTemplates: EmailTemplate[];
  };
  onProgress?: (progress: ImportProgressUpdate) => void;
}): Promise<ImportExecutionSummary> {
  const { ownerId, bundle, strategy, existing, onProgress } = params;
  const plan = planTalentHubImport({ ownerId, bundle, strategy, existing });

  const issues: string[] = [
    ...plan.unlinkedNotices,
    ...plan.duplicateNotices,
  ];

  const countsMap: Record<TransferEntityCategory, CategoryImportCounts> = {
    clients: { category: 'clients', label: 'Clients & Leads', imported: 0, updated: 0, skipped: 0 },
    contacts: { category: 'contacts', label: 'Contacts', imported: 0, updated: 0, skipped: 0 },
    jobs: { category: 'jobs', label: 'Jobs & Leads', imported: 0, updated: 0, skipped: 0 },
    candidates: { category: 'candidates', label: 'Candidates', imported: 0, updated: 0, skipped: 0 },
    submissions: { category: 'submissions', label: 'Submissions', imported: 0, updated: 0, skipped: 0 },
    resumes: { category: 'resumes', label: 'Resumes', imported: 0, updated: 0, skipped: 0 },
    emailTemplates: { category: 'emailTemplates', label: 'Email Templates', imported: 0, updated: 0, skipped: 0 },
  };

  // Pre-seed planned skips (duplicates / unlinked)
  for (const cat of plan.categories) {
    countsMap[cat.category].skipped += cat.toSkipDuplicate;
  }

  const totalOps =
    plan.clientOps.length +
    plan.templateOps.length +
    plan.contactOps.length +
    plan.jobOps.length +
    plan.candidateOps.length +
    plan.resumeOps.length +
    plan.submissionOps.length;
  const tracker = { completedOps: 0, totalOps };
  const totalPhases = 6;

  onProgress?.({
    phase: 'Preparing parent-first import batches...',
    phaseIndex: 1,
    totalPhases,
    completedOps: 0,
    totalOps,
    batchIndex: 0,
    totalBatches: Math.max(1, Math.ceil((plan.clientOps.length + plan.templateOps.length) / CHUNK_SIZE)),
    percent: 0,
  });

  const existingClientIds = new Set(existing.clients.map((c) => c.id));

  // ==========================================
  // PHASE 1: Clients (explicit + auto-created) & Email Templates
  // ==========================================
  const phase1Done = await commitOpsSafely(
    [...plan.clientOps, ...plan.templateOps],
    countsMap,
    issues,
    {
      phase: 'Importing Clients & Templates',
      phaseIndex: 1,
      totalPhases,
      tracker,
      onProgress,
    }
  );

  const availableClientIds = new Set<string>(existingClientIds);
  for (const op of plan.clientOps) {
    if (phase1Done.has(`clients:${op.docId}`)) {
      availableClientIds.add(op.docId);
    }
  }

  // ==========================================
  // PHASE 2: Contacts (strictly requires committed parent client)
  // ==========================================
  const validContactOps: PendingWriteOp[] = [];
  for (const op of plan.contactOps) {
    if (op.parentClientId && !availableClientIds.has(op.parentClientId)) {
      countsMap.contacts.skipped += 1;
      tracker.completedOps += 1;
      issues.push(`${op.label} skipped: parent client failed to save.`);
      continue;
    }
    validContactOps.push(op);
  }
  await commitOpsSafely(validContactOps, countsMap, issues, {
    phase: 'Linking & Importing Contacts',
    phaseIndex: 2,
    totalPhases,
    tracker,
    onProgress,
  });

  // ==========================================
  // PHASE 3: Jobs (strictly requires committed parent client)
  // ==========================================
  const validJobOps: PendingWriteOp[] = [];
  for (const op of plan.jobOps) {
    if (op.parentClientId && !availableClientIds.has(op.parentClientId)) {
      countsMap.jobs.skipped += 1;
      tracker.completedOps += 1;
      issues.push(`${op.label} skipped: parent client failed to save.`);
      continue;
    }
    validJobOps.push(op);
  }
  const phase3Done = await commitOpsSafely(validJobOps, countsMap, issues, {
    phase: 'Linking & Importing Jobs',
    phaseIndex: 3,
    totalPhases,
    tracker,
    onProgress,
  });

  // ==========================================
  // PHASE 4: Candidates
  // ==========================================
  const phase4Done = await commitOpsSafely(plan.candidateOps, countsMap, issues, {
    phase: 'Importing Candidates',
    phaseIndex: 4,
    totalPhases,
    tracker,
    onProgress,
  });

  // ==========================================
  // PHASE 5: Resumes (updateDoc on existing/committed candidates)
  // ==========================================
  const existingCandidateIds = new Set(existing.candidates.map((c) => c.id));
  const validResumeOps = plan.resumeOps.filter((op) => {
    const ok = existingCandidateIds.has(op.docId) || phase4Done.has(`candidates:${op.docId}`);
    if (!ok) {
      countsMap.resumes.skipped += 1;
      tracker.completedOps += 1;
      issues.push(`${op.label} skipped: parent candidate failed to save.`);
    }
    return ok;
  });

  await commitOpsSafely(validResumeOps, countsMap, issues, {
    phase: 'Attaching Resumes',
    phaseIndex: 5,
    totalPhases,
    tracker,
    onProgress,
  });

  // ==========================================
  // PHASE 6: Submissions
  // ==========================================
  const existingJobIds = new Set(existing.jobs.map((j) => j.id));
  const validSubmissionOps = plan.submissionOps.filter((op) => {
    const jobId = String(op.data.jobId || '');
    const candidateId = String(op.data.candidateId || '');
    const jobOk = existingJobIds.has(jobId) || phase3Done.has(`jobs:${jobId}`);
    const candOk = existingCandidateIds.has(candidateId) || phase4Done.has(`candidates:${candidateId}`);
    if (!jobOk || !candOk) {
      countsMap.submissions.skipped += 1;
      tracker.completedOps += 1;
      issues.push(`${op.label} skipped: linked job or candidate was not committed.`);
      return false;
    }
    return true;
  });
  await commitOpsSafely(validSubmissionOps, countsMap, issues, {
    phase: 'Importing Submissions',
    phaseIndex: 6,
    totalPhases,
    tracker,
    onProgress,
  });

  onProgress?.({
    phase: 'Finalizing import summary...',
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
        entityName: 'Talent Hub Import',
        actionType: 'Note Logged',
        summary: `Imported from ${bundle.sourceApp} (${strategy === 'merge_upsert' ? 'Merge/Upsert' : 'Create as New'}): ${totalImported} created, ${totalUpdated} updated, ${totalSkipped} skipped`,
      });
    } catch {
      // Non-fatal if activity log fails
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
// Zoho Recruit Multi-CSV Candidate Import (150-op chunked batches)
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
}

export interface ZohoImportExecutionSummary {
  strategy: ZohoImportStrategy;
  imported: number;
  updated: number;
  skipped: number;
  issues: string[];
}

function mergeWorkHistoryEntries(
  existingList: WorkHistoryEntry[],
  incomingList: WorkHistoryEntry[]
): WorkHistoryEntry[] {
  const seen = new Set(
    existingList.map(
      (w) =>
        `${w.company.trim().toLowerCase()}|${w.role.trim().toLowerCase()}|${w.period.trim().toLowerCase()}`
    )
  );
  const merged = [...existingList];
  for (const item of incomingList) {
    const key = `${item.company.trim().toLowerCase()}|${item.role.trim().toLowerCase()}|${item.period.trim().toLowerCase()}`;
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(item);
    }
    if (merged.length >= FIELD_LIMITS.workHistoryMax) break;
  }
  return merged;
}

function mergeEducationEntries(
  existingList: EducationEntry[],
  incomingList: EducationEntry[]
): EducationEntry[] {
  const seen = new Set(
    existingList.map(
      (e) => `${e.institution.trim().toLowerCase()}|${e.degree.trim().toLowerCase()}`
    )
  );
  const merged = [...existingList];
  for (const item of incomingList) {
    const key = `${item.institution.trim().toLowerCase()}|${item.degree.trim().toLowerCase()}`;
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(item);
    }
    if (merged.length >= FIELD_LIMITS.educationMax) break;
  }
  return merged;
}

function mergeAttachmentsList(
  existingList: CandidateAttachment[],
  incomingList: CandidateAttachment[]
): CandidateAttachment[] {
  const seen = new Set(
    existingList.map((a) => `${a.label}|${a.fileName.trim().toLowerCase()}`)
  );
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

function appendRecruiterNotes(existingNotes: string, incomingNotes: string): string {
  const cur = existingNotes.trim();
  const inc = incomingNotes.trim();
  if (!inc) return cur;
  if (!cur) return inc.slice(0, FIELD_LIMITS.notesMax);
  const fingerprint = inc.slice(0, 80);
  if (cur.includes(fingerprint)) return cur;
  return `${cur}\n\n${inc}`.slice(0, FIELD_LIMITS.notesMax);
}

function buildZohoFallbackMatchKeys(cand: Pick<AssembledZohoCandidate, 'fullName' | 'whatsappPhone' | 'secondPhone' | 'idNumber' | 'passportNumber'> | Pick<Candidate, 'fullName' | 'whatsappPhone' | 'secondPhone' | 'idNumber' | 'passportNumber'>): string[] {
  const normName = normalizeZohoPersonName(cand.fullName);
  if (!normName || normName === 'unnamed candidate') return [];

  const keys: string[] = [];
  const p1 = normalizeZohoPhoneDigits(cand.whatsappPhone);
  const p2 = normalizeZohoPhoneDigits(cand.secondPhone);
  if (p1) keys.push(`${normName}::phone::${p1}`);
  if (p2) keys.push(`${normName}::phone::${p2}`);

  const idNorm = (cand.idNumber || '').trim().toLowerCase();
  const passNorm = (cand.passportNumber || '').trim().toLowerCase();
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

  const existingByEmail = new Map<string, Candidate>();
  const existingByFallbackKey = new Map<string, Candidate>();

  for (const c of existingCandidates) {
    const em = normalizeZohoEmail(c.email);
    if (em && !existingByEmail.has(em)) {
      existingByEmail.set(em, c);
    }
    for (const fk of buildZohoFallbackMatchKeys(c)) {
      if (!existingByFallbackKey.has(fk)) {
        existingByFallbackKey.set(fk, c);
      }
    }
  }

  const batchSeenEmails = new Set<string>();
  const batchSeenFallbackKeys = new Set<string>();
  const ops: PendingWriteOp[] = [];
  const notices: string[] = [];

  let toCreate = 0;
  let toUpdate = 0;
  let toSkip = 0;

  for (const cand of bundle.candidates) {
    const normEmailKey = normalizeZohoEmail(cand.email);
    const fallbackKeys = buildZohoFallbackMatchKeys(cand);

    // Intra-batch deduplication (email, or fullName + phone/ID when email is blank)
    const isIntraDuplicate =
      (normEmailKey && batchSeenEmails.has(normEmailKey)) ||
      (!normEmailKey && fallbackKeys.some((fk) => batchSeenFallbackKeys.has(fk)));

    if (isIntraDuplicate) {
      toSkip += 1;
      notices.push(
        `Duplicate row in Zoho CSV for "${cand.fullName}" (${cand.email || cand.whatsappPhone || cand.zohoCandidateId}) skipped.`
      );
      continue;
    }

    if (normEmailKey) batchSeenEmails.add(normEmailKey);
    for (const fk of fallbackKeys) batchSeenFallbackKeys.add(fk);

    // Existing ATS candidate lookup:
    // Match by normalized email, OR normalized fullName + phone/ID when email is blank
    let matchedExisting: Candidate | undefined;
    if (normEmailKey) {
      matchedExisting = existingByEmail.get(normEmailKey);
    } else {
      for (const fk of fallbackKeys) {
        const hit = existingByFallbackKey.get(fk);
        if (hit) {
          matchedExisting = hit;
          break;
        }
      }
    }

    if (matchedExisting && strategy === 'skip_existing') {
      toSkip += 1;
      notices.push(
        `Skipped existing candidate "${matchedExisting.fullName}" (${matchedExisting.email || matchedExisting.whatsappPhone || 'matched'}).`
      );
      continue;
    }

    if (matchedExisting && strategy === 'merge_upsert') {
      if (matchedExisting.stage === 'Archived') {
        toSkip += 1;
        notices.push(
          `Skipped Archived candidate "${matchedExisting.fullName}"; archived records cannot be modified.`
        );
        continue;
      }

      const mergedAttachments = mergeAttachmentsList(matchedExisting.attachments, cand.attachments);
      const mergedSkills = mergeUniqueStrings(matchedExisting.skills, cand.skills, FIELD_LIMITS.skillsMax);
      const mergedCerts = mergeUniqueStrings(
        matchedExisting.certifications,
        cand.certifications,
        FIELD_LIMITS.certificationsMax
      );
      const mergedLangs = mergeUniqueStrings(
        matchedExisting.languages,
        cand.languages,
        FIELD_LIMITS.languagesMax
      );
      const mergedWork = mergeWorkHistoryEntries(matchedExisting.workHistory, cand.workHistory);
      const mergedEdu = mergeEducationEntries(matchedExisting.education, cand.education);
      const mergedNotes = appendRecruiterNotes(matchedExisting.recruiterNotes, cand.recruiterNotes);

      const mergedFormattedDoc = matchedExisting.formattedResumeDoc?.fileName
        ? matchedExisting.formattedResumeDoc
        : cand.formattedResumeDoc;
      const mergedSummaryDoc = matchedExisting.candidateSummaryDoc?.fileName
        ? matchedExisting.candidateSummaryDoc
        : cand.candidateSummaryDoc;

      const sanitized = buildSanitizedCandidatePayload(ownerId, {
        candidateNumber: matchedExisting.candidateNumber || cand.candidateNumber || generateCandidateNumber(),
        candidateType: matchedExisting.candidateType,
        fullName:
          matchedExisting.fullName && matchedExisting.fullName !== 'Unnamed Candidate'
            ? matchedExisting.fullName
            : cand.fullName,
        currentTitle: pickMerged(matchedExisting.currentTitle, cand.currentTitle),
        email: pickMerged(matchedExisting.email, cand.email),
        whatsappPhone: pickMerged(matchedExisting.whatsappPhone, cand.whatsappPhone),
        secondPhone: pickMerged(matchedExisting.secondPhone, cand.secondPhone),
        linkedinUrl: pickMerged(matchedExisting.linkedinUrl, cand.linkedinUrl),
        githubUrl: pickMerged(matchedExisting.githubUrl, cand.githubUrl),
        portfolioUrl: pickMerged(matchedExisting.portfolioUrl, cand.portfolioUrl),
        suburb: pickMerged(matchedExisting.suburb, cand.suburb),
        city: pickMerged(matchedExisting.city, cand.city),
        state: pickMerged(matchedExisting.state, cand.state),
        location: pickMerged(matchedExisting.location, cand.location),
        citizenship: pickMerged(matchedExisting.citizenship, cand.citizenship),
        passportNumber: pickMerged(matchedExisting.passportNumber, cand.passportNumber),
        idNumber: pickMerged(matchedExisting.idNumber, cand.idNumber),
        dateOfBirth: pickMerged(matchedExisting.dateOfBirth, cand.dateOfBirth),
        noticePeriod: matchedExisting.noticePeriod || cand.noticePeriod,
        currentSalary: matchedExisting.currentSalary || cand.currentSalary,
        salaryFrequency: matchedExisting.salaryFrequency || cand.salaryFrequency,
        desiredCompensation: pickMerged(
          matchedExisting.desiredCompensation,
          cand.desiredCompensation
        ),
        yearsExperience: matchedExisting.yearsExperience || cand.yearsExperience,
        summary: pickMerged(matchedExisting.summary, cand.summary),
        speculativePitch: pickMerged(matchedExisting.speculativePitch, cand.speculativePitch),
        skills: mergedSkills,
        workHistory: mergedWork,
        education: mergedEdu,
        certifications: mergedCerts,
        languages: mergedLangs,
        sourceFileName: pickMerged(matchedExisting.sourceFileName, cand.sourceFileName),
        cvParsed: matchedExisting.cvParsed || cand.cvParsed,
        formattedResumeGenerated:
          matchedExisting.formattedResumeGenerated || cand.formattedResumeGenerated,
        candidateSummaryGenerated:
          matchedExisting.candidateSummaryGenerated || cand.candidateSummaryGenerated,
        attachments: mergedAttachments,
        stage: matchedExisting.stage || cand.stage,
        assignedJobId: matchedExisting.assignedJobId,
        assignedClientName: matchedExisting.assignedClientName,
        recruiterNotes: mergedNotes,
        formattedResumeDoc: mergedFormattedDoc,
        candidateSummaryDoc: mergedSummaryDoc,
      });

      const hasChanges =
        sanitized.currentTitle !== matchedExisting.currentTitle ||
        sanitized.email !== matchedExisting.email ||
        sanitized.whatsappPhone !== matchedExisting.whatsappPhone ||
        sanitized.secondPhone !== matchedExisting.secondPhone ||
        sanitized.linkedinUrl !== matchedExisting.linkedinUrl ||
        sanitized.location !== matchedExisting.location ||
        sanitized.citizenship !== matchedExisting.citizenship ||
        sanitized.idNumber !== matchedExisting.idNumber ||
        sanitized.passportNumber !== matchedExisting.passportNumber ||
        sanitized.dateOfBirth !== matchedExisting.dateOfBirth ||
        sanitized.noticePeriod !== matchedExisting.noticePeriod ||
        sanitized.currentSalary !== matchedExisting.currentSalary ||
        sanitized.desiredCompensation !== matchedExisting.desiredCompensation ||
        sanitized.yearsExperience !== matchedExisting.yearsExperience ||
        sanitized.summary !== matchedExisting.summary ||
        sanitized.skills.length !== matchedExisting.skills.length ||
        sanitized.workHistory.length !== matchedExisting.workHistory.length ||
        sanitized.education.length !== matchedExisting.education.length ||
        sanitized.certifications.length !== matchedExisting.certifications.length ||
        sanitized.attachments.length !== matchedExisting.attachments.length ||
        sanitized.recruiterNotes !== matchedExisting.recruiterNotes;

      if (!hasChanges) {
        toSkip += 1;
        notices.push(
          `Candidate "${matchedExisting.fullName}" already up to date; no missing Zoho fields to merge.`
        );
        continue;
      }

      const { ownerId: _ignoreOwner, ...updatable } = sanitized;
      ops.push({
        mode: 'update',
        collectionName: 'candidates',
        docId: matchedExisting.id,
        data: { ...updatable, updatedAt: serverTimestamp() },
        label: `Candidate "${sanitized.fullName}"`,
        category: 'candidates',
      });
      toUpdate += 1;
      continue;
    }

    // Create new Candidate record
    const targetId = generateRecordId('cand');
    const sanitized = buildSanitizedCandidatePayload(ownerId, {
      candidateNumber: cand.candidateNumber || generateCandidateNumber(),
      candidateType: 'Unqualified',
      fullName: cand.fullName,
      currentTitle: cand.currentTitle,
      email: cand.email,
      whatsappPhone: cand.whatsappPhone,
      secondPhone: cand.secondPhone,
      linkedinUrl: cand.linkedinUrl,
      githubUrl: cand.githubUrl,
      portfolioUrl: cand.portfolioUrl,
      suburb: cand.suburb,
      city: cand.city,
      state: cand.state,
      location: cand.location,
      citizenship: cand.citizenship,
      passportNumber: cand.passportNumber,
      idNumber: cand.idNumber,
      dateOfBirth: cand.dateOfBirth,
      noticePeriod: cand.noticePeriod,
      currentSalary: cand.currentSalary,
      salaryFrequency: cand.salaryFrequency,
      desiredCompensation: cand.desiredCompensation,
      yearsExperience: cand.yearsExperience,
      summary: cand.summary,
      speculativePitch: cand.speculativePitch,
      skills: cand.skills,
      workHistory: cand.workHistory,
      education: cand.education,
      certifications: cand.certifications,
      languages: cand.languages,
      sourceFileName: cand.sourceFileName,
      cvParsed: cand.cvParsed,
      formattedResumeGenerated: cand.formattedResumeGenerated,
      candidateSummaryGenerated: cand.candidateSummaryGenerated,
      attachments: cand.attachments,
      stage: cand.stage,
      assignedJobId: '',
      assignedClientName: '',
      recruiterNotes: cand.recruiterNotes,
      formattedResumeDoc: cand.formattedResumeDoc,
      candidateSummaryDoc: cand.candidateSummaryDoc,
    });

    ops.push({
      mode: 'create',
      collectionName: 'candidates',
      docId: targetId,
      data: { ...sanitized, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
      label: `Candidate "${sanitized.fullName}"`,
      category: 'candidates',
    });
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

  const totalOps = plan.ops.length;
  const tracker = { completedOps: 0, totalOps };

  onProgress?.({
    phase: 'Importing Zoho Recruit candidates...',
    phaseIndex: 1,
    totalPhases: 1,
    completedOps: 0,
    totalOps,
    batchIndex: 0,
    totalBatches: Math.max(1, Math.ceil(totalOps / ZOHO_CHUNK_SIZE)),
    percent: 0,
  });

  await commitOpsSafely(plan.ops, countsMap, issues, {
    phase: 'Importing Zoho Recruit candidates',
    phaseIndex: 1,
    totalPhases: 1,
    tracker,
    onProgress,
    chunkSize: ZOHO_CHUNK_SIZE,
  });

  onProgress?.({
    phase: 'Zoho candidate import complete',
    phaseIndex: 1,
    totalPhases: 1,
    completedOps: totalOps,
    totalOps,
    batchIndex: Math.max(1, Math.ceil(totalOps / ZOHO_CHUNK_SIZE)),
    totalBatches: Math.max(1, Math.ceil(totalOps / ZOHO_CHUNK_SIZE)),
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
        actionType: 'Note Logged',
        summary: `Imported Zoho Recruit CSVs (${strategy}): ${imported} created, ${updated} updated, ${skipped} skipped`,
      });
    } catch {
      // Non-fatal if activity log fails
    }
  }

  return {
    strategy,
    imported,
    updated,
    skipped,
    issues,
  };
}

