import { doc, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { db } from '../firebase';
import {
  buildSanitizedCandidateEducationPayload,
  buildSanitizedCandidateExperiencePayload,
  buildSanitizedCandidatePayload,
  buildSanitizedClientContactPayload,
  buildSanitizedClientPayload,
  buildSanitizedNotePayload,
  generateRecordId,
} from './firestoreService';
import type {
  Candidate,
  CandidateEducation,
  CandidateExperience,
  Client,
  ClientContact,
  Note,
} from '../types';
import type {
  AutoCreatedClientPreview,
  OrphanRowNotice,
  ZohoRelationalBundle,
} from '../utils/zohoRecruitCsv';

export type RelationalConflictStrategy = 'merge_upsert' | 'skip_existing';

export type RelationalTableKey =
  | 'clients'
  | 'client_contacts'
  | 'candidates'
  | 'candidate_experience'
  | 'candidate_education'
  | 'notes';

export interface RelationalWriteOp {
  mode: 'create' | 'update';
  table: RelationalTableKey;
  docId: string;
  data: Record<string, unknown>;
  label: string;
}

export interface RelationalTablePreviewCount {
  table: RelationalTableKey;
  label: string;
  incoming: number;
  toCreate: number;
  toUpdate: number;
  toSkip: number;
}

export interface RelationalMigrationPlan {
  strategy: RelationalConflictStrategy;
  tables: RelationalTablePreviewCount[];
  autoCreatedClients: AutoCreatedClientPreview[];
  orphanRows: OrphanRowNotice[];
  totalOps: number;
  clientOps: RelationalWriteOp[];
  contactOps: RelationalWriteOp[];
  candidateOps: RelationalWriteOp[];
  experienceOps: RelationalWriteOp[];
  educationOps: RelationalWriteOp[];
  noteOps: RelationalWriteOp[];
}

export interface RelationalProgressUpdate {
  phase: string;
  phaseIndex: number;
  totalPhases: number;
  completedOps: number;
  totalOps: number;
  percent: number;
}

export interface RelationalMigrationResult {
  strategy: RelationalConflictStrategy;
  counts: Record<
    RelationalTableKey,
    { label: string; created: number; updated: number; skipped: number }
  >;
  totalCreated: number;
  totalUpdated: number;
  totalSkipped: number;
  issues: string[];
}

const BATCH_LIMIT = 150;

function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function pickStr(existingVal: string | undefined, incomingVal: string | undefined): string {
  return (existingVal ?? '').trim() ? (existingVal ?? '').trim() : (incomingVal ?? '').trim();
}

export function buildRelationalMigrationPlan(params: {
  ownerId: string;
  bundle: ZohoRelationalBundle;
  strategy: RelationalConflictStrategy;
  existing: {
    clients: Client[];
    contacts: ClientContact[];
    candidates: Candidate[];
    experience?: CandidateExperience[];
    education?: CandidateEducation[];
    notes?: Note[];
  };
}): RelationalMigrationPlan {
  const { ownerId, bundle, strategy, existing } = params;

  const existingClientMap = new Map(existing.clients.map((c) => [c.id, c]));
  const existingContactMap = new Map(existing.contacts.map((c) => [c.id, c]));
  const existingCandidateMap = new Map(existing.candidates.map((c) => [c.id, c]));
  const existingExpMap = new Map((existing.experience ?? []).map((e) => [e.id, e]));
  const existingEduMap = new Map((existing.education ?? []).map((e) => [e.id, e]));
  const existingNoteMap = new Map((existing.notes ?? []).map((n) => [n.id, n]));

  const expCountByCandidate = new Map<string, number>();
  for (const exp of bundle.experience) {
    expCountByCandidate.set(exp.candidate_id, (expCountByCandidate.get(exp.candidate_id) ?? 0) + 1);
  }

  const counts: Record<RelationalTableKey, RelationalTablePreviewCount> = {
    clients: { table: 'clients', label: 'clients', incoming: bundle.clients.length, toCreate: 0, toUpdate: 0, toSkip: 0 },
    client_contacts: { table: 'client_contacts', label: 'client_contacts', incoming: bundle.contacts.length, toCreate: 0, toUpdate: 0, toSkip: 0 },
    candidates: { table: 'candidates', label: 'candidates', incoming: bundle.candidates.length, toCreate: 0, toUpdate: 0, toSkip: 0 },
    candidate_experience: { table: 'candidate_experience', label: 'candidate_experience', incoming: bundle.experience.length, toCreate: 0, toUpdate: 0, toSkip: 0 },
    candidate_education: { table: 'candidate_education', label: 'candidate_education', incoming: bundle.education.length, toCreate: 0, toUpdate: 0, toSkip: 0 },
    notes: { table: 'notes', label: 'notes', incoming: bundle.notes.length, toCreate: 0, toUpdate: 0, toSkip: 0 },
  };

  const clientOps: RelationalWriteOp[] = [];
  const contactOps: RelationalWriteOp[] = [];
  const candidateOps: RelationalWriteOp[] = [];
  const experienceOps: RelationalWriteOp[] = [];
  const educationOps: RelationalWriteOp[] = [];
  const noteOps: RelationalWriteOp[] = [];

  // 1. clients
  for (const cli of bundle.clients) {
    const prev = existingClientMap.get(cli.id);
    if (prev) {
      if (strategy === 'skip_existing') {
        counts.clients.toSkip += 1;
        continue;
      }
      const sanitized = buildSanitizedClientPayload(ownerId, {
        company_type: pickStr(prev.company_type, cli.company_type),
        company_name: prev.company_name || cli.company_name,
        reg_number: pickStr(prev.reg_number, cli.reg_number),
        industry: pickStr(prev.industry, cli.industry),
        about_us: pickStr(prev.about_us, cli.about_us),
        website: pickStr(prev.website, cli.website),
        status: prev.status === 'Inactive' ? 'Inactive' : cli.status === 'Active' ? 'Active' : prev.status,
        location: pickStr(prev.location, cli.location),
        estimated_deal_value: prev.estimated_deal_value || cli.estimated_deal_value,
        fee_terms: pickStr(prev.fee_terms, cli.fee_terms),
        next_follow_up: pickStr(prev.next_follow_up, cli.next_follow_up),
      });
      const { ownerId: _ignore, ...updatable } = sanitized;
      clientOps.push({
        mode: 'update',
        table: 'clients',
        docId: prev.id,
        data: { ...updatable, updated_at: serverTimestamp() },
        label: `Client ${sanitized.company_name}`,
      });
      counts.clients.toUpdate += 1;
    } else {
      const sanitized = buildSanitizedClientPayload(ownerId, cli);
      clientOps.push({
        mode: 'create',
        table: 'clients',
        docId: cli.id,
        data: { ...sanitized, created_at: serverTimestamp(), updated_at: serverTimestamp() },
        label: `Client ${sanitized.company_name}`,
      });
      counts.clients.toCreate += 1;
    }
  }

  // 2. client_contacts
  for (const cnt of bundle.contacts) {
    const prev = existingContactMap.get(cnt.id);
    if (prev) {
      if (strategy === 'skip_existing') {
        counts.client_contacts.toSkip += 1;
        continue;
      }
      const sanitized = buildSanitizedClientContactPayload(ownerId, {
        client_id: prev.client_id ?? cnt.client_id,
        first_name: pickStr(prev.first_name, cnt.first_name),
        last_name: pickStr(prev.last_name, cnt.last_name),
        full_name: prev.full_name && prev.full_name !== 'Unnamed Contact' ? prev.full_name : cnt.full_name,
        email: pickStr(prev.email, cnt.email),
        secondary_email: pickStr(prev.secondary_email, cnt.secondary_email),
        job_title: pickStr(prev.job_title, cnt.job_title),
        department: pickStr(prev.department, cnt.department),
        division: pickStr(prev.division, cnt.division),
        team: pickStr(prev.team, cnt.team),
        work_phone: pickStr(prev.work_phone, cnt.work_phone),
        mobile: pickStr(prev.mobile, cnt.mobile),
        linkedin_url: pickStr(prev.linkedin_url, cnt.linkedin_url),
        is_primary_contact: prev.is_primary_contact || cnt.is_primary_contact,
        contact_stage: prev.contact_stage || cnt.contact_stage,
        mailing_street: pickStr(prev.mailing_street, cnt.mailing_street),
        mailing_city: pickStr(prev.mailing_city, cnt.mailing_city),
        mailing_state: pickStr(prev.mailing_state, cnt.mailing_state),
        mailing_zip: pickStr(prev.mailing_zip, cnt.mailing_zip),
        mailing_country: pickStr(prev.mailing_country, cnt.mailing_country),
        owner_name: pickStr(prev.owner_name, cnt.owner_name),
        source: pickStr(prev.source, cnt.source),
        opt_in_status: pickStr(prev.opt_in_status, cnt.opt_in_status),
        email_opt_out: prev.email_opt_out || cnt.email_opt_out,
      });
      const { ownerId: _ignore, ...updatable } = sanitized;
      contactOps.push({
        mode: 'update',
        table: 'client_contacts',
        docId: prev.id,
        data: { ...updatable, updated_at: serverTimestamp() },
        label: `Contact ${sanitized.full_name}`,
      });
      counts.client_contacts.toUpdate += 1;
    } else {
      const sanitized = buildSanitizedClientContactPayload(ownerId, cnt);
      contactOps.push({
        mode: 'create',
        table: 'client_contacts',
        docId: cnt.id,
        data: { ...sanitized, created_at: serverTimestamp(), updated_at: serverTimestamp() },
        label: `Contact ${sanitized.full_name}`,
      });
      counts.client_contacts.toCreate += 1;
    }
  }

  // 3. candidates
  for (const cand of bundle.candidates) {
    const expCount = expCountByCandidate.get(cand.id) ?? 0;
    const prev = existingCandidateMap.get(cand.id);
    if (prev) {
      if (strategy === 'skip_existing') {
        counts.candidates.toSkip += 1;
        continue;
      }
      const mergedSkills = Array.from(new Set([...(prev.skill_set ?? []), ...cand.skill_set])).slice(0, 50);
      const mergedCerts = Array.from(new Set([...(prev.certifications ?? []), ...cand.certifications])).slice(0, 25);
      const mergedLangs = Array.from(new Set([...(prev.languages ?? []), ...cand.languages])).slice(0, 15);
      const sanitized = buildSanitizedCandidatePayload(
        ownerId,
        {
          legacy_code: pickStr(prev.legacy_code, cand.legacy_code),
          first_name: pickStr(prev.first_name, cand.first_name),
          last_name: pickStr(prev.last_name, cand.last_name),
          full_name: prev.full_name && prev.full_name !== 'Unnamed Candidate' ? prev.full_name : cand.full_name,
          email: pickStr(prev.email, cand.email),
          secondary_email: pickStr(prev.secondary_email, cand.secondary_email),
          phone: pickStr(prev.phone, cand.phone),
          mobile: pickStr(prev.mobile, cand.mobile),
          id_number: pickStr(prev.id_number, cand.id_number),
          passport_number: pickStr(prev.passport_number, cand.passport_number),
          date_of_birth: pickStr(prev.date_of_birth, cand.date_of_birth),
          citizenship: pickStr(prev.citizenship, cand.citizenship),
          street: pickStr(prev.street, cand.street),
          city: pickStr(prev.city, cand.city),
          state_province: pickStr(prev.state_province, cand.state_province),
          zip_code: pickStr(prev.zip_code, cand.zip_code),
          country: pickStr(prev.country, cand.country),
          region: pickStr(prev.region, cand.region),
          municipality: pickStr(prev.municipality, cand.municipality),
          current_location: pickStr(prev.current_location, cand.current_location),
          open_to_relocation: prev.open_to_relocation || cand.open_to_relocation,
          current_employer: pickStr(prev.current_employer, cand.current_employer),
          current_job_title: pickStr(prev.current_job_title, cand.current_job_title),
          experience_years: prev.experience_years || cand.experience_years,
          highest_qualification: pickStr(prev.highest_qualification, cand.highest_qualification),
          notice_period: pickStr(prev.notice_period, cand.notice_period),
          skill_set: mergedSkills,
          top_technical_skills: pickStr(prev.top_technical_skills, cand.top_technical_skills),
          technologies_tools: pickStr(prev.technologies_tools, cand.technologies_tools),
          certifications: mergedCerts,
          candidate_summary: pickStr(prev.candidate_summary, cand.candidate_summary),
          linkedin_url: pickStr(prev.linkedin_url, cand.linkedin_url),
          sharepoint_url: pickStr(prev.sharepoint_url, cand.sharepoint_url),
          currency: pickStr(prev.currency, cand.currency),
          current_salary: prev.current_salary || cand.current_salary,
          expected_salary: prev.expected_salary || cand.expected_salary,
          current_rate: prev.current_rate || cand.current_rate,
          expected_rate: prev.expected_rate || cand.expected_rate,
          rate_to_client: prev.rate_to_client || cand.rate_to_client,
          current_annual_package: prev.current_annual_package || cand.current_annual_package,
          current_benefits: pickStr(prev.current_benefits, cand.current_benefits),
          annual_leave_days: prev.annual_leave_days || cand.annual_leave_days,
          open_to_contract: prev.open_to_contract || cand.open_to_contract,
          open_to_permanent: prev.open_to_permanent ?? cand.open_to_permanent,
          candidate_status: pickStr(prev.candidate_status, cand.candidate_status),
          candidate_stage: prev.candidate_stage || cand.candidate_stage,
          source: pickStr(prev.source, cand.source),
          origin: pickStr(prev.origin, cand.origin),
          is_active: prev.is_active ?? cand.is_active,
          is_hot: prev.is_hot || cand.is_hot,
          is_fresh: prev.is_fresh || cand.is_fresh,
          is_unqualified: prev.is_unqualified || cand.is_unqualified,
          reason_for_rejection: pickStr(prev.reason_for_rejection, cand.reason_for_rejection),
          rating: prev.rating || cand.rating,
          qualified: prev.qualified || cand.qualified,
          technical_recruiter: pickStr(prev.technical_recruiter, cand.technical_recruiter),
          sent_to_recruitment_lead: prev.sent_to_recruitment_lead || cand.sent_to_recruitment_lead,
          sent_to_technical_lead: prev.sent_to_technical_lead || cand.sent_to_technical_lead,
          tl_approved: prev.tl_approved || cand.tl_approved,
          rl_approved: prev.rl_approved || cand.rl_approved,
          assignment_completed: prev.assignment_completed || cand.assignment_completed,
          assignment_location: pickStr(prev.assignment_location, cand.assignment_location),
          tech_assignment: pickStr(prev.tech_assignment, cand.tech_assignment),
          ikm_tested: prev.ikm_tested || cand.ikm_tested,
          ikm_1_subject: pickStr(prev.ikm_1_subject, cand.ikm_1_subject),
          ikm_1_score: pickStr(prev.ikm_1_score, cand.ikm_1_score),
          ikm_1_percentile: pickStr(prev.ikm_1_percentile, cand.ikm_1_percentile),
          ikm_2_subject: pickStr(prev.ikm_2_subject, cand.ikm_2_subject),
          ikm_2_score: pickStr(prev.ikm_2_score, cand.ikm_2_score),
          ikm_2_percentile: pickStr(prev.ikm_2_percentile, cand.ikm_2_percentile),
          speculative_pitch: pickStr(prev.speculative_pitch, cand.speculative_pitch),
          salary_frequency: prev.salary_frequency || cand.salary_frequency,
          languages: mergedLangs,
          source_file_name: pickStr(prev.source_file_name, cand.source_file_name),
          cv_parsed: prev.cv_parsed || cand.cv_parsed,
          formatted_resume_generated: prev.formatted_resume_generated || cand.formatted_resume_generated,
          candidate_summary_generated: prev.candidate_summary_generated || cand.candidate_summary_generated,
          formatted_resume_doc: prev.formatted_resume_doc?.fileName ? prev.formatted_resume_doc : cand.formatted_resume_doc,
          candidate_summary_doc: prev.candidate_summary_doc?.fileName ? prev.candidate_summary_doc : cand.candidate_summary_doc,
          attachments: prev.attachments?.length ? prev.attachments : cand.attachments,
        },
        expCount
      );
      const { ownerId: _ignore, ...updatable } = sanitized;
      candidateOps.push({
        mode: 'update',
        table: 'candidates',
        docId: prev.id,
        data: { ...updatable, updated_at: serverTimestamp() },
        label: `Candidate ${sanitized.full_name}`,
      });
      counts.candidates.toUpdate += 1;
    } else {
      const sanitized = buildSanitizedCandidatePayload(ownerId, cand, expCount);
      candidateOps.push({
        mode: 'create',
        table: 'candidates',
        docId: cand.id,
        data: { ...sanitized, created_at: serverTimestamp(), updated_at: serverTimestamp() },
        label: `Candidate ${sanitized.full_name}`,
      });
      counts.candidates.toCreate += 1;
    }
  }

  // 4. candidate_experience
  for (const exp of bundle.experience) {
    const prev = existingExpMap.get(exp.id);
    if (prev) {
      if (strategy === 'skip_existing') {
        counts.candidate_experience.toSkip += 1;
        continue;
      }
      const sanitized = buildSanitizedCandidateExperiencePayload(ownerId, {
        candidate_id: exp.candidate_id,
        job_title: pickStr(prev.job_title, exp.job_title),
        company: pickStr(prev.company, exp.company),
        start_date: pickStr(prev.start_date, exp.start_date),
        end_date: pickStr(prev.end_date, exp.end_date),
        is_current: prev.is_current || exp.is_current,
        summary: pickStr(prev.summary, exp.summary),
        industry: pickStr(prev.industry, exp.industry),
        anonymized_summary: pickStr(prev.anonymized_summary, exp.anonymized_summary),
      });
      const { ownerId: _ignore, ...updatable } = sanitized;
      experienceOps.push({
        mode: 'update',
        table: 'candidate_experience',
        docId: prev.id,
        data: { ...updatable, updated_at: serverTimestamp() },
        label: `Experience ${sanitized.job_title}`,
      });
      counts.candidate_experience.toUpdate += 1;
    } else {
      const sanitized = buildSanitizedCandidateExperiencePayload(ownerId, exp);
      experienceOps.push({
        mode: 'create',
        table: 'candidate_experience',
        docId: exp.id,
        data: { ...sanitized, created_at: serverTimestamp(), updated_at: serverTimestamp() },
        label: `Experience ${sanitized.job_title}`,
      });
      counts.candidate_experience.toCreate += 1;
    }
  }

  // 5. candidate_education
  for (const edu of bundle.education) {
    const prev = existingEduMap.get(edu.id);
    if (prev) {
      if (strategy === 'skip_existing') {
        counts.candidate_education.toSkip += 1;
        continue;
      }
      const sanitized = buildSanitizedCandidateEducationPayload(ownerId, {
        candidate_id: edu.candidate_id,
        degree: pickStr(prev.degree, edu.degree),
        major: pickStr(prev.major, edu.major),
        start_date: pickStr(prev.start_date, edu.start_date),
        end_date: pickStr(prev.end_date, edu.end_date),
        institution: pickStr(prev.institution, edu.institution),
        currently_pursuing: prev.currently_pursuing || edu.currently_pursuing,
      });
      const { ownerId: _ignore, ...updatable } = sanitized;
      educationOps.push({
        mode: 'update',
        table: 'candidate_education',
        docId: prev.id,
        data: { ...updatable, updated_at: serverTimestamp() },
        label: `Education ${sanitized.institution}`,
      });
      counts.candidate_education.toUpdate += 1;
    } else {
      const sanitized = buildSanitizedCandidateEducationPayload(ownerId, edu);
      educationOps.push({
        mode: 'create',
        table: 'candidate_education',
        docId: edu.id,
        data: { ...sanitized, created_at: serverTimestamp(), updated_at: serverTimestamp() },
        label: `Education ${sanitized.institution}`,
      });
      counts.candidate_education.toCreate += 1;
    }
  }

  // 6. notes
  for (const note of bundle.notes) {
    const prev = existingNoteMap.get(note.id);
    if (prev) {
      if (strategy === 'skip_existing') {
        counts.notes.toSkip += 1;
        continue;
      }
      const sanitized = buildSanitizedNotePayload(ownerId, {
        owner_name: pickStr(prev.owner_name, note.owner_name),
        note_type: pickStr(prev.note_type, note.note_type),
        content: pickStr(prev.content, note.content),
        module: pickStr(prev.module, note.module),
        parent_id: pickStr(prev.parent_id, note.parent_id),
        candidate_id: prev.candidate_id ?? note.candidate_id,
        client_id: prev.client_id ?? note.client_id,
        contact_id: prev.contact_id ?? note.contact_id,
        job_id: prev.job_id ?? note.job_id,
        interview_id: prev.interview_id ?? note.interview_id,
        created_by: pickStr(prev.created_by, note.created_by),
      });
      const { ownerId: _ignore, ...updatable } = sanitized;
      noteOps.push({
        mode: 'update',
        table: 'notes',
        docId: prev.id,
        data: { ...updatable, updated_at: serverTimestamp() },
        label: `Note ${note.id}`,
      });
      counts.notes.toUpdate += 1;
    } else {
      const sanitized = buildSanitizedNotePayload(ownerId, note);
      noteOps.push({
        mode: 'create',
        table: 'notes',
        docId: note.id,
        data: { ...sanitized, created_at: serverTimestamp(), updated_at: serverTimestamp() },
        label: `Note ${note.id}`,
      });
      counts.notes.toCreate += 1;
    }
  }

  const totalOps =
    clientOps.length +
    contactOps.length +
    candidateOps.length +
    experienceOps.length +
    educationOps.length +
    noteOps.length;

  return {
    strategy,
    tables: Object.values(counts),
    autoCreatedClients: bundle.autoCreatedClients,
    orphanRows: bundle.orphanRows,
    totalOps,
    clientOps,
    contactOps,
    candidateOps,
    experienceOps,
    educationOps,
    noteOps,
  };
}

async function commitRelationalOps(
  ops: RelationalWriteOp[],
  phaseLabel: string,
  phaseIndex: number,
  totalPhases: number,
  tracker: { completedOps: number; totalOps: number },
  counts: RelationalMigrationResult['counts'],
  issues: string[],
  onProgress?: (update: RelationalProgressUpdate) => void,
  batchSize = BATCH_LIMIT
): Promise<void> {
  if (ops.length === 0) return;

  for (let i = 0; i < ops.length; i += batchSize) {
    const chunk = ops.slice(i, i + batchSize);
    onProgress?.({
      phase: phaseLabel,
      phaseIndex,
      totalPhases,
      completedOps: tracker.completedOps,
      totalOps: tracker.totalOps,
      percent: Math.min(99, Math.round((tracker.completedOps / Math.max(1, tracker.totalOps)) * 100)),
    });

    const batch = writeBatch(db);
    for (const op of chunk) {
      const ref = doc(db, op.table, op.docId);
      if (op.mode === 'create') {
        batch.set(ref, op.data);
      } else {
        batch.update(ref, op.data);
      }
    }

    try {
      await batch.commit();
      for (const op of chunk) {
        if (op.mode === 'create') counts[op.table].created += 1;
        else counts[op.table].updated += 1;
      }
    } catch {
      // Fallback per-row commit so a single validation issue doesn't block valid rows
      for (const op of chunk) {
        try {
          const ref = doc(db, op.table, op.docId);
          if (op.mode === 'create') {
            await setDoc(ref, op.data);
            counts[op.table].created += 1;
          } else {
            await updateDoc(ref, op.data);
            counts[op.table].updated += 1;
          }
        } catch (err) {
          counts[op.table].skipped += 1;
          issues.push(`${op.label} (${op.table}/${op.docId}): ${err instanceof Error ? err.message : 'Write failed'}`);
        }
      }
    }

    tracker.completedOps += chunk.length;
    await yieldToBrowser();
  }
}

export async function executeRelationalMigrationPlan(params: {
  ownerId: string;
  plan: RelationalMigrationPlan;
  onProgress?: (update: RelationalProgressUpdate) => void;
}): Promise<RelationalMigrationResult> {
  const { ownerId, plan, onProgress } = params;

  const counts: RelationalMigrationResult['counts'] = {
    clients: { label: 'clients', created: 0, updated: 0, skipped: plan.tables.find((t) => t.table === 'clients')?.toSkip ?? 0 },
    client_contacts: { label: 'client_contacts', created: 0, updated: 0, skipped: plan.tables.find((t) => t.table === 'client_contacts')?.toSkip ?? 0 },
    candidates: { label: 'candidates', created: 0, updated: 0, skipped: plan.tables.find((t) => t.table === 'candidates')?.toSkip ?? 0 },
    candidate_experience: { label: 'candidate_experience', created: 0, updated: 0, skipped: plan.tables.find((t) => t.table === 'candidate_experience')?.toSkip ?? 0 },
    candidate_education: { label: 'candidate_education', created: 0, updated: 0, skipped: plan.tables.find((t) => t.table === 'candidate_education')?.toSkip ?? 0 },
    notes: { label: 'notes', created: 0, updated: 0, skipped: plan.tables.find((t) => t.table === 'notes')?.toSkip ?? 0 },
  };
  const issues: string[] = [];
  const tracker = { completedOps: 0, totalOps: Math.max(1, plan.totalOps) };
  const totalPhases = 6;
  const childBatchSize = 8;

  // Parent-first execution order guarantees Firestore FK ownership rules succeed cleanly:
  await commitRelationalOps(plan.clientOps, 'Writing clients (parents)', 1, totalPhases, tracker, counts, issues, onProgress, BATCH_LIMIT);
  await commitRelationalOps(plan.contactOps, 'Writing client_contacts (FK -> clients)', 2, totalPhases, tracker, counts, issues, onProgress, childBatchSize);
  await commitRelationalOps(plan.candidateOps, 'Writing candidates (parents)', 3, totalPhases, tracker, counts, issues, onProgress, BATCH_LIMIT);
  await commitRelationalOps(plan.experienceOps, 'Writing candidate_experience (FK -> candidates)', 4, totalPhases, tracker, counts, issues, onProgress, childBatchSize);
  await commitRelationalOps(plan.educationOps, 'Writing candidate_education (FK -> candidates)', 5, totalPhases, tracker, counts, issues, onProgress, childBatchSize);
  await commitRelationalOps(plan.noteOps, 'Writing notes (multi-FK)', 6, totalPhases, tracker, counts, issues, onProgress, childBatchSize);

  const totalCreated = Object.values(counts).reduce((s, c) => s + c.created, 0);
  const totalUpdated = Object.values(counts).reduce((s, c) => s + c.updated, 0);
  const totalSkipped = Object.values(counts).reduce((s, c) => s + c.skipped, 0);

  if (totalCreated > 0 || totalUpdated > 0) {
    try {
      await setDoc(doc(db, 'activities', generateRecordId('act')), {
        ownerId,
        entityType: 'Client',
        entityId: generateRecordId('mig'),
        entityName: 'Relational CSV Migration',
        actionType: 'Migration Imported',
        summary: `Relational migration committed: ${totalCreated} created, ${totalUpdated} updated, ${totalSkipped} skipped.`,
        createdAt: serverTimestamp(),
      });
    } catch {
      // Non-fatal
    }
  }

  onProgress?.({
    phase: 'Relational migration complete',
    phaseIndex: totalPhases,
    totalPhases,
    completedOps: tracker.totalOps,
    totalOps: tracker.totalOps,
    percent: 100,
  });

  return {
    strategy: plan.strategy,
    counts,
    totalCreated,
    totalUpdated,
    totalSkipped,
    issues,
  };
}
