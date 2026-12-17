import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Briefcase,
  Calendar,
  Download,
  ExternalLink,
  FileText,
  GraduationCap,
  Loader2,
  Paperclip,
  Plus,
  Send,
  Sparkles,
  StickyNote,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { auth } from '../firebase';
import { parseApiJsonResponse } from '../utils/http';
import {
  evaluateCandidateQualification,
  SUBMISSION_LOCK_TOOLTIP,
  type QualificationStepKey,
} from '../utils/candidateQualification';
import {
  createApplicationRecord,
  createCandidateEducationRecord,
  createCandidateExperienceRecord,
  createCandidateRecord,
  createInterviewRecord,
  createNoteRecord,
  deleteApplicationRecord,
  deleteCandidateEducationRecord,
  deleteCandidateExperienceRecord,
  deleteCandidateRecord,
  deleteInterviewRecord,
  deleteNoteRecord,
  fetchApplicationsByCandidate,
  fetchCandidateEducation,
  fetchCandidateExperience,
  fetchInterviewsByApplication,
  fetchNotesByEntity,
  generateCandidateNumber,
  updateApplicationStage,
  updateCandidateAttachmentsAndFlags,
  updateCandidateDocumentSlot,
  updateCandidateEducationRecord,
  updateCandidateExperienceRecord,
  updateCandidateRecord,
  type CandidateInput,
} from '../services/firestoreService';
import {
  APPLICATION_STAGES,
  CANDIDATE_ATTACHMENT_LABELS,
  CANDIDATE_STAGES,
  EMPTY_DOC_REF,
  INTERVIEW_FORMATS,
  NOTICE_PERIOD_OPTIONS,
  type Application,
  type ApplicationStage,
  type Candidate,
  type CandidateAttachment,
  type CandidateAttachmentLabel,
  type CandidateDocRef,
  type CandidateDocumentSlot,
  type CandidateEducation,
  type CandidateExperience,
  type CandidateStage,
  type Client,
  type Interview,
  type InterviewFormat,
  type Job,
  type Note,
  type SalaryFrequencyOption,
} from '../types';
import { QualificationChecklistBanner } from './QualificationChecklistBanner';

interface CandidateDrawerProps {
  ownerId: string;
  candidate: Candidate | null;
  jobs: Job[];
  clients?: Client[];
  applications: Application[];
  onClose: () => void;
  onOpenResumeStudio?: (candidateId: string, docType?: CandidateDocumentSlot) => void;
  onSubmitToClient?: (candidate: Candidate) => void;
}

type DrawerTab =
  | 'profile'
  | 'experience'
  | 'education'
  | 'applications'
  | 'documents'
  | 'notes';

function formatRand(amount: number, freq: SalaryFrequencyOption | string): string {
  if (!amount || amount <= 0) return '—';
  const r = `R ${new Intl.NumberFormat('en-ZA').format(Math.round(amount))}`;
  return freq ? `${r} ${freq}` : r;
}

function formatDate(ts: unknown): string {
  if (!ts) return 'Just now';
  let ms = 0;
  if (
    typeof ts === 'object' &&
    ts !== null &&
    'toMillis' in ts &&
    typeof (ts as { toMillis: () => number }).toMillis === 'function'
  ) {
    ms = (ts as { toMillis: () => number }).toMillis();
  } else if (
    typeof ts === 'object' &&
    ts !== null &&
    'seconds' in ts &&
    typeof (ts as { seconds: number }).seconds === 'number'
  ) {
    ms = (ts as { seconds: number }).seconds * 1000;
  } else if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    if (!Number.isNaN(parsed)) ms = parsed;
  }
  if (!ms) return 'Just now';
  return new Date(ms).toLocaleDateString('en-ZA', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function buildInitialForm(candidate: Candidate | null): CandidateInput {
  if (candidate) {
    return {
      legacy_code: candidate.legacy_code || generateCandidateNumber(),
      first_name: candidate.first_name || '',
      last_name: candidate.last_name || '',
      full_name: candidate.full_name || '',
      email: candidate.email || '',
      secondary_email: candidate.secondary_email || '',
      phone: candidate.phone || '',
      mobile: candidate.mobile || '',
      id_number: candidate.id_number || '',
      passport_number: candidate.passport_number || '',
      date_of_birth: candidate.date_of_birth || '',
      citizenship: candidate.citizenship || 'South African',
      street: candidate.street || '',
      city: candidate.city || '',
      state_province: candidate.state_province || '',
      zip_code: candidate.zip_code || '',
      country: candidate.country || 'South Africa',
      region: candidate.region || '',
      municipality: candidate.municipality || '',
      current_location: candidate.current_location || '',
      open_to_relocation: Boolean(candidate.open_to_relocation),
      current_employer: candidate.current_employer || '',
      current_job_title: candidate.current_job_title || '',
      experience_years: candidate.experience_years || 0,
      highest_qualification: candidate.highest_qualification || '',
      notice_period: candidate.notice_period || '',
      skill_set: candidate.skill_set || [],
      top_technical_skills: candidate.top_technical_skills || '',
      technologies_tools: candidate.technologies_tools || '',
      certifications: candidate.certifications || [],
      candidate_summary: candidate.candidate_summary || '',
      linkedin_url: candidate.linkedin_url || '',
      sharepoint_url: candidate.sharepoint_url || '',
      currency: candidate.currency || 'ZAR',
      current_salary: candidate.current_salary || 0,
      expected_salary: candidate.expected_salary || 0,
      current_rate: candidate.current_rate || 0,
      expected_rate: candidate.expected_rate || 0,
      rate_to_client: candidate.rate_to_client || 0,
      current_annual_package: candidate.current_annual_package || 0,
      current_benefits: candidate.current_benefits || '',
      annual_leave_days: candidate.annual_leave_days || 0,
      open_to_contract: Boolean(candidate.open_to_contract),
      open_to_permanent: candidate.open_to_permanent ?? true,
      candidate_status: candidate.candidate_status || 'New',
      candidate_stage: candidate.candidate_stage || 'Sourced',
      source: candidate.source || '',
      origin: candidate.origin || '',
      is_active: candidate.is_active ?? true,
      is_hot: Boolean(candidate.is_hot),
      is_fresh: Boolean(candidate.is_fresh),
      is_unqualified: Boolean(candidate.is_unqualified),
      reason_for_rejection: candidate.reason_for_rejection || '',
      rating: candidate.rating || 0,
      qualified: Boolean(candidate.qualified),
      technical_recruiter: candidate.technical_recruiter || '',
      sent_to_recruitment_lead: Boolean(candidate.sent_to_recruitment_lead),
      sent_to_technical_lead: Boolean(candidate.sent_to_technical_lead),
      tl_approved: Boolean(candidate.tl_approved),
      rl_approved: Boolean(candidate.rl_approved),
      assignment_completed: Boolean(candidate.assignment_completed),
      assignment_location: candidate.assignment_location || '',
      tech_assignment: candidate.tech_assignment || '',
      ikm_tested: Boolean(candidate.ikm_tested),
      ikm_1_subject: candidate.ikm_1_subject || '',
      ikm_1_score: candidate.ikm_1_score || '',
      ikm_1_percentile: candidate.ikm_1_percentile || '',
      ikm_2_subject: candidate.ikm_2_subject || '',
      ikm_2_score: candidate.ikm_2_score || '',
      ikm_2_percentile: candidate.ikm_2_percentile || '',
      speculative_pitch: candidate.speculative_pitch || '',
      salary_frequency: candidate.salary_frequency || 'Per Month',
      languages: candidate.languages || [],
      source_file_name: candidate.source_file_name || '',
      cv_parsed: Boolean(candidate.cv_parsed || candidate.source_file_name),
      formatted_resume_generated: Boolean(candidate.formatted_resume_generated),
      candidate_summary_generated: Boolean(candidate.candidate_summary_generated),
      formatted_resume_doc: candidate.formatted_resume_doc || { ...EMPTY_DOC_REF },
      candidate_summary_doc: candidate.candidate_summary_doc || { ...EMPTY_DOC_REF },
      attachments: Array.isArray(candidate.attachments) ? candidate.attachments : [],
      candidate_type: candidate.candidate_type || 'Unqualified',
    };
  }

  return {
    legacy_code: generateCandidateNumber(),
    first_name: '',
    last_name: '',
    full_name: '',
    email: '',
    secondary_email: '',
    phone: '',
    mobile: '',
    id_number: '',
    passport_number: '',
    date_of_birth: '',
    citizenship: 'South African',
    street: '',
    city: '',
    state_province: '',
    zip_code: '',
    country: 'South Africa',
    region: '',
    municipality: '',
    current_location: '',
    open_to_relocation: false,
    current_employer: '',
    current_job_title: '',
    experience_years: 0,
    highest_qualification: '',
    notice_period: '',
    skill_set: [],
    top_technical_skills: '',
    technologies_tools: '',
    certifications: [],
    candidate_summary: '',
    linkedin_url: '',
    sharepoint_url: '',
    currency: 'ZAR',
    current_salary: 0,
    expected_salary: 0,
    current_rate: 0,
    expected_rate: 0,
    rate_to_client: 0,
    current_annual_package: 0,
    current_benefits: '',
    annual_leave_days: 0,
    open_to_contract: false,
    open_to_permanent: true,
    candidate_status: 'New',
    candidate_stage: 'Sourced',
    source: 'Manual',
    origin: '',
    is_active: true,
    is_hot: false,
    is_fresh: false,
    is_unqualified: false,
    reason_for_rejection: '',
    rating: 0,
    qualified: false,
    technical_recruiter: '',
    sent_to_recruitment_lead: false,
    sent_to_technical_lead: false,
    tl_approved: false,
    rl_approved: false,
    assignment_completed: false,
    assignment_location: '',
    tech_assignment: '',
    ikm_tested: false,
    ikm_1_subject: '',
    ikm_1_score: '',
    ikm_1_percentile: '',
    ikm_2_subject: '',
    ikm_2_score: '',
    ikm_2_percentile: '',
    speculative_pitch: '',
    salary_frequency: 'Per Month',
    languages: [],
    source_file_name: '',
    cv_parsed: false,
    formatted_resume_generated: false,
    candidate_summary_generated: false,
    formatted_resume_doc: { ...EMPTY_DOC_REF },
    candidate_summary_doc: { ...EMPTY_DOC_REF },
    attachments: [],
    candidate_type: 'Unqualified',
  };
}

export const CandidateDrawer: React.FC<CandidateDrawerProps> = ({
  ownerId,
  candidate,
  jobs,
  clients = [],
  applications,
  onClose,
  onOpenResumeStudio,
  onSubmitToClient,
}) => {
  const [activeTab, setActiveTab] = useState<DrawerTab>('profile');
  const [form, setForm] = useState<CandidateInput>(() => buildInitialForm(candidate));

  const [skillsInput, setSkillsInput] = useState((candidate?.skill_set || []).join(', '));
  const [certsInput, setCertsInput] = useState((candidate?.certifications || []).join(', '));
  const [langsInput, setLangsInput] = useState((candidate?.languages || []).join(', '));

  // Relational child states
  const [expRows, setExpRows] = useState<CandidateExperience[]>([]);
  const [eduRows, setEduRows] = useState<CandidateEducation[]>([]);
  const [localApps, setLocalApps] = useState<Application[]>([]);
  const [noteRows, setNoteRows] = useState<Note[]>([]);
  const [loadingChildren, setLoadingChildren] = useState(false);

  // Draft rows when creating a brand-new candidate (!candidate)
  const [draftExpRows, setDraftExpRows] = useState<
    Array<{
      id: string;
      job_title: string;
      company: string;
      start_date: string;
      end_date: string;
      is_current: boolean;
      summary: string;
      industry: string;
      anonymized_summary: string;
    }>
  >([]);
  const [draftEduRows, setDraftEduRows] = useState<
    Array<{
      id: string;
      degree: string;
      major: string;
      start_date: string;
      end_date: string;
      institution: string;
      currently_pursuing: boolean;
    }>
  >([]);

  // Interviews per application
  const [expandedAppId, setExpandedAppId] = useState<string | null>(null);
  const [interviewsByAppId, setInterviewsByAppId] = useState<Record<string, Interview[]>>({});
  const [loadingInterviewsId, setLoadingInterviewsId] = useState<string | null>(null);
  const [newIntScheduledAt, setNewIntScheduledAt] = useState(() =>
    new Date().toISOString().slice(0, 16)
  );
  const [newIntFormat, setNewIntFormat] = useState<InterviewFormat>('Video');
  const [newIntInterviewers, setNewIntInterviewers] = useState('');
  const [savingInterview, setSavingInterview] = useState(false);

  // Quick apply to job
  const [applyJobId, setApplyJobId] = useState('');
  const [applyStage, setApplyStage] = useState<ApplicationStage>('Sourced');
  const [applyNotes, setApplyNotes] = useState('');
  const [creatingApp, setCreatingApp] = useState(false);

  // Quick note
  const [noteType, setNoteType] = useState('Screening Call');
  const [noteContent, setNoteContent] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  // Document & attachment actions
  const [saving, setSaving] = useState(false);
  const [uploadingSlot, setUploadingSlot] = useState<CandidateDocumentSlot | null>(null);
  const [viewingSlot, setViewingSlot] = useState<CandidateDocumentSlot | null>(null);
  const [selectedAttachmentLabel, setSelectedAttachmentLabel] =
    useState<CandidateAttachmentLabel>('Original CV');
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const [downloadingAttachmentId, setDownloadingAttachmentId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const resumeFileRef = useRef<HTMLInputElement | null>(null);
  const summaryFileRef = useRef<HTMLInputElement | null>(null);
  const attachmentFileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!candidate) return;
    setForm((prev) => ({
      ...prev,
      attachments: Array.isArray(candidate.attachments) ? candidate.attachments : [],
      formatted_resume_doc: candidate.formatted_resume_doc || { ...EMPTY_DOC_REF },
      candidate_summary_doc: candidate.candidate_summary_doc || { ...EMPTY_DOC_REF },
      cv_parsed: Boolean(candidate.cv_parsed || candidate.source_file_name),
      formatted_resume_generated: Boolean(candidate.formatted_resume_generated),
      candidate_summary_generated: Boolean(candidate.candidate_summary_generated),
      candidate_type: candidate.candidate_type || 'Unqualified',
      qualified: Boolean(candidate.qualified),
    }));
  }, [
    candidate,
    candidate?.id,
    candidate?.attachments,
    candidate?.formatted_resume_doc,
    candidate?.candidate_summary_doc,
    candidate?.cv_parsed,
    candidate?.formatted_resume_generated,
    candidate?.candidate_summary_generated,
    candidate?.candidate_type,
    candidate?.qualified,
  ]);

  useEffect(() => {
    if (!candidate?.id) {
      setExpRows([]);
      setEduRows([]);
      setLocalApps([]);
      setNoteRows([]);
      return;
    }
    let active = true;
    setLoadingChildren(true);
    Promise.all([
      fetchCandidateExperience(ownerId, candidate.id),
      fetchCandidateEducation(ownerId, candidate.id),
      fetchApplicationsByCandidate(ownerId, candidate.id),
      fetchNotesByEntity(ownerId, 'candidate_id', candidate.id),
    ])
      .then(([exps, edus, apps, notes]) => {
        if (!active) return;
        setExpRows(exps);
        setEduRows(edus);
        setLocalApps(apps);
        setNoteRows(notes);
      })
      .catch(() => {
        // Non-fatal
      })
      .finally(() => {
        if (active) setLoadingChildren(false);
      });
    return () => {
      active = false;
    };
  }, [ownerId, candidate?.id]);

  const activeExpCount = candidate ? expRows.length : draftExpRows.length;

  const liveSkills = skillsInput
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const liveCerts = certsInput
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const liveLangs = langsInput
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const computedFullName =
    form.full_name.trim() ||
    [form.first_name, form.last_name].filter(Boolean).join(' ').trim();

  const liveCandidateInput: CandidateInput = {
    ...form,
    full_name: computedFullName,
    skill_set: liveSkills,
    certifications: liveCerts,
    languages: liveLangs,
  };

  const liveQualification = evaluateCandidateQualification(liveCandidateInput, activeExpCount);

  const mergedApps = useMemo(() => {
    if (!candidate) return [];
    const byId = new Map<string, Application>();
    for (const a of applications) {
      if (a.candidate_id === candidate.id) byId.set(a.id, a);
    }
    for (const a of localApps) {
      byId.set(a.id, a);
    }
    return Array.from(byId.values());
  }, [applications, localApps, candidate]);

  const isNonSaCitizen =
    form.citizenship.trim() !== '' &&
    !form.citizenship.toLowerCase().includes('south africa');

  const clientNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of clients) map.set(c.id, c.company_name);
    return map;
  }, [clients]);

  const buildBackendCandidatePayload = () => ({
    ...liveCandidateInput,
    candidateNumber: liveCandidateInput.legacy_code,
    fullName: liveCandidateInput.full_name,
    currentTitle: liveCandidateInput.current_job_title,
    location: liveCandidateInput.current_location || liveCandidateInput.city,
    skills: liveSkills,
    summary: liveCandidateInput.candidate_summary,
    noticePeriod: liveCandidateInput.notice_period,
    currentSalary: liveCandidateInput.current_salary,
    expectedSalary: liveCandidateInput.expected_salary,
    salaryFrequency: liveCandidateInput.salary_frequency || '',
    workHistory: expRows.map((e) => ({
      company: e.company,
      role: e.job_title,
      period: `${e.start_date}${e.is_current ? ' – Present' : e.end_date ? ` – ${e.end_date}` : ''}`,
      industry: e.industry || '',
      highlights: e.summary,
      anonymizedSummary: e.anonymized_summary || e.summary,
    })),
    education: eduRows.map((e) => ({
      institution: e.institution,
      degree: [e.degree, e.major].filter(Boolean).join(' · '),
      year: e.currently_pursuing ? 'In Progress' : e.end_date || e.start_date,
    })),
  });

  const buildMergedCandidate = (): Candidate | null => {
    if (!candidate) return null;
    return {
      ...candidate,
      ...liveCandidateInput,
      qualified: liveQualification.allQualified,
      candidate_type: liveQualification.candidateType,
    };
  };

  // Experience CRUD handlers
  const handleAddExpRow = async () => {
    if (!candidate) {
      setDraftExpRows((prev) => [
        ...prev,
        {
          id: `draft_exp_${Date.now()}`,
          job_title: '',
          company: '',
          start_date: '',
          end_date: '',
          is_current: false,
          summary: '',
          industry: '',
          anonymized_summary: '',
        },
      ]);
      return;
    }
    const newId = await createCandidateExperienceRecord(ownerId, {
      candidate_id: candidate.id,
      job_title: 'New Role',
      company: '',
      start_date: '',
      end_date: '',
      is_current: false,
      summary: '',
      industry: '',
      anonymized_summary: '',
    });
    const refreshed = await fetchCandidateExperience(ownerId, candidate.id);
    setExpRows(refreshed);
    void newId;
  };

  const handleSaveExpRow = async (row: CandidateExperience) => {
    if (!candidate) return;
    await updateCandidateExperienceRecord(ownerId, row.id, {
      candidate_id: candidate.id,
      job_title: row.job_title,
      company: row.company,
      start_date: row.start_date,
      end_date: row.end_date,
      is_current: row.is_current,
      summary: row.summary,
      industry: row.industry,
      anonymized_summary: row.anonymized_summary,
    });
  };

  const handleRemoveExpRow = async (expId: string) => {
    if (!candidate) {
      setDraftExpRows((prev) => prev.filter((r) => r.id !== expId));
      return;
    }
    await deleteCandidateExperienceRecord(expId);
    setExpRows((prev) => prev.filter((r) => r.id !== expId));
  };

  // Education CRUD handlers
  const handleAddEduRow = async () => {
    if (!candidate) {
      setDraftEduRows((prev) => [
        ...prev,
        {
          id: `draft_edu_${Date.now()}`,
          degree: '',
          major: '',
          start_date: '',
          end_date: '',
          institution: '',
          currently_pursuing: false,
        },
      ]);
      return;
    }
    await createCandidateEducationRecord(ownerId, {
      candidate_id: candidate.id,
      degree: '',
      major: '',
      start_date: '',
      end_date: '',
      institution: 'Institution',
      currently_pursuing: false,
    });
    const refreshed = await fetchCandidateEducation(ownerId, candidate.id);
    setEduRows(refreshed);
  };

  const handleSaveEduRow = async (row: CandidateEducation) => {
    if (!candidate) return;
    await updateCandidateEducationRecord(ownerId, row.id, {
      candidate_id: candidate.id,
      degree: row.degree,
      major: row.major,
      start_date: row.start_date,
      end_date: row.end_date,
      institution: row.institution,
      currently_pursuing: row.currently_pursuing,
    });
  };

  const handleRemoveEduRow = async (eduId: string) => {
    if (!candidate) {
      setDraftEduRows((prev) => prev.filter((r) => r.id !== eduId));
      return;
    }
    await deleteCandidateEducationRecord(eduId);
    setEduRows((prev) => prev.filter((r) => r.id !== eduId));
  };

  // Document PDF slots & Attachments
  const handleUploadPdfSlot = async (
    slot: CandidateDocumentSlot,
    file?: File | null,
    autoGenerate = false
  ) => {
    const mergedCand = buildMergedCandidate();
    if (!candidate || !mergedCand) return;
    setUploadingSlot(slot);
    setError(null);
    try {
      const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
      let res: Response;

      if (autoGenerate) {
        res = await fetch(`/api/candidates/${candidate.id}/documents/${slot}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
          },
          body: JSON.stringify({
            autoGenerate: true,
            candidate: buildBackendCandidatePayload(),
          }),
        });
      } else if (file) {
        const fd = new FormData();
        fd.append('file', file);
        res = await fetch(`/api/candidates/${candidate.id}/documents/${slot}`, {
          method: 'POST',
          headers: idToken ? { Authorization: `Bearer ${idToken}` } : undefined,
          body: fd,
        });
      } else {
        return;
      }

      const data = await parseApiJsonResponse<CandidateDocRef & { error?: string }>(
        res,
        'Failed to upload PDF document'
      );
      if (data.error) throw new Error(data.error);

      const docRef: CandidateDocRef = {
        fileName: data.fileName,
        url: data.url,
        sizeBytes: data.sizeBytes,
        uploadedAt: data.uploadedAt,
      };

      const { candidateType: nextType, attachments: nextAtts } =
        await updateCandidateDocumentSlot({
          ownerId,
          candidate: mergedCand,
          slot,
          docRef,
          systemGenerated: autoGenerate,
          experienceCount: expRows.length,
        });

      setForm((prev) => ({
        ...prev,
        [slot === 'formatted_resume' ? 'formatted_resume_doc' : 'candidate_summary_doc']:
          docRef,
        [slot === 'formatted_resume'
          ? 'formatted_resume_generated'
          : 'candidate_summary_generated']: autoGenerate
          ? true
          : prev[
              slot === 'formatted_resume'
                ? 'formatted_resume_generated'
                : 'candidate_summary_generated'
            ],
        attachments: nextAtts,
        candidate_type: nextType,
        qualified: nextType === 'Qualified',
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload PDF.');
    } finally {
      setUploadingSlot(null);
    }
  };

  const handleViewOrDownloadPdf = async (
    slot: CandidateDocumentSlot,
    docRef: CandidateDocRef
  ) => {
    if (!candidate || !docRef.url) return;
    setViewingSlot(slot);
    setError(null);
    try {
      const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
      const res = await fetch(docRef.url, {
        headers: idToken ? { Authorization: `Bearer ${idToken}` } : undefined,
      });
      if (!res.ok) {
        await parseApiJsonResponse<unknown>(res, 'Unable to load PDF');
      }
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = docRef.fileName || `${slot}.pdf`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to download PDF.');
    } finally {
      setViewingSlot(null);
    }
  };

  const handleDeletePdfSlot = async (slot: CandidateDocumentSlot) => {
    const mergedCand = buildMergedCandidate();
    if (!candidate || !mergedCand) return;
    setUploadingSlot(slot);
    setError(null);
    try {
      const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
      await fetch(`/api/candidates/${candidate.id}/documents/${slot}`, {
        method: 'DELETE',
        headers: idToken ? { Authorization: `Bearer ${idToken}` } : undefined,
      });
      const { candidateType: nextType, attachments: nextAtts } =
        await updateCandidateDocumentSlot({
          ownerId,
          candidate: mergedCand,
          slot,
          docRef: { ...EMPTY_DOC_REF },
          experienceCount: expRows.length,
        });
      setForm((prev) => ({
        ...prev,
        [slot === 'formatted_resume' ? 'formatted_resume_doc' : 'candidate_summary_doc']: {
          ...EMPTY_DOC_REF,
        },
        [slot === 'formatted_resume'
          ? 'formatted_resume_generated'
          : 'candidate_summary_generated']: false,
        attachments: nextAtts,
        candidate_type: nextType,
        qualified: nextType === 'Qualified',
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to clear PDF.');
    } finally {
      setUploadingSlot(null);
    }
  };

  const handleUploadLabeledAttachment = async (
    label: CandidateAttachmentLabel,
    file: File
  ) => {
    const mergedCand = buildMergedCandidate();
    if (!candidate || !mergedCand) return;
    setUploadingAttachment(true);
    setError(null);
    try {
      const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
      const fd = new FormData();
      fd.append('file', file);
      fd.append('label', label);

      const res = await fetch(`/api/candidates/${candidate.id}/attachments`, {
        method: 'POST',
        headers: idToken ? { Authorization: `Bearer ${idToken}` } : undefined,
        body: fd,
      });
      const uploaded = await parseApiJsonResponse<CandidateAttachment & { error?: string }>(
        res,
        'Failed to upload attachment'
      );
      if (uploaded.error) throw new Error(uploaded.error);

      const nextAttachments = [...(form.attachments || []), uploaded].slice(0, 20);
      const nextCvParsed = label === 'Original CV' ? true : form.cv_parsed;
      const nextSourceFileName =
        label === 'Original CV' && !form.source_file_name
          ? uploaded.fileName
          : form.source_file_name;

      const nextType = await updateCandidateAttachmentsAndFlags({
        ownerId,
        candidate: mergedCand,
        attachments: nextAttachments,
        cvParsed: nextCvParsed,
        sourceFileName: nextSourceFileName,
        activitySummary: `Uploaded "${uploaded.fileName}" labeled "${label}" for ${mergedCand.full_name}`,
        experienceCount: expRows.length,
      });

      setForm((prev) => ({
        ...prev,
        attachments: nextAttachments,
        cv_parsed: nextCvParsed,
        source_file_name: nextSourceFileName,
        candidate_type: nextType,
        qualified: nextType === 'Qualified',
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload attachment.');
    } finally {
      setUploadingAttachment(false);
    }
  };

  const handleDownloadAttachment = async (att: CandidateAttachment) => {
    if (!att.url) return;
    setDownloadingAttachmentId(att.id);
    setError(null);
    try {
      const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
      const res = await fetch(att.url, {
        headers: idToken ? { Authorization: `Bearer ${idToken}` } : undefined,
      });
      if (!res.ok) {
        await parseApiJsonResponse<unknown>(res, 'Unable to download attachment');
      }
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = att.fileName || 'attachment';
      link.click();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to download attachment.');
    } finally {
      setDownloadingAttachmentId(null);
    }
  };

  const handleDeleteAttachment = async (att: CandidateAttachment) => {
    const mergedCand = buildMergedCandidate();
    if (!candidate || !mergedCand) return;
    setUploadingAttachment(true);
    setError(null);
    try {
      const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
      if (att.url?.startsWith('/api/candidates/')) {
        await fetch(att.url, {
          method: 'DELETE',
          headers: idToken ? { Authorization: `Bearer ${idToken}` } : undefined,
        });
      }
      const nextAttachments = (form.attachments || []).filter((item) => item.id !== att.id);
      const stillHasFormatted = nextAttachments.some(
        (item) => item.label === 'Formatted CV'
      );
      const stillHasSummary = nextAttachments.some(
        (item) => item.label === 'Candidate Summary'
      );

      if (att.label === 'Formatted CV' && !stillHasFormatted) {
        const res = await updateCandidateDocumentSlot({
          ownerId,
          candidate: { ...mergedCand, attachments: nextAttachments },
          slot: 'formatted_resume',
          docRef: { ...EMPTY_DOC_REF },
          experienceCount: expRows.length,
        });
        setForm((prev) => ({
          ...prev,
          attachments: res.attachments,
          formatted_resume_generated: false,
          formatted_resume_doc: { ...EMPTY_DOC_REF },
          candidate_type: res.candidateType,
          qualified: res.candidateType === 'Qualified',
        }));
      } else if (att.label === 'Candidate Summary' && !stillHasSummary) {
        const res = await updateCandidateDocumentSlot({
          ownerId,
          candidate: { ...mergedCand, attachments: nextAttachments },
          slot: 'candidate_summary',
          docRef: { ...EMPTY_DOC_REF },
          experienceCount: expRows.length,
        });
        setForm((prev) => ({
          ...prev,
          attachments: res.attachments,
          candidate_summary_generated: false,
          candidate_summary_doc: { ...EMPTY_DOC_REF },
          candidate_type: res.candidateType,
          qualified: res.candidateType === 'Qualified',
        }));
      } else {
        const nextType = await updateCandidateAttachmentsAndFlags({
          ownerId,
          candidate: mergedCand,
          attachments: nextAttachments,
          activitySummary: `Removed "${att.fileName}" (${att.label}) from ${mergedCand.full_name}`,
          experienceCount: expRows.length,
        });
        setForm((prev) => ({
          ...prev,
          attachments: nextAttachments,
          candidate_type: nextType,
          qualified: nextType === 'Qualified',
        }));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove attachment.');
    } finally {
      setUploadingAttachment(false);
    }
  };

  // Applications & Interviews
  const handleCreateApplication = async () => {
    if (!candidate || !applyJobId) return;
    setCreatingApp(true);
    try {
      const targetJob = jobs.find((j) => j.id === applyJobId);
      await createApplicationRecord(ownerId, {
        job_id: applyJobId,
        candidate_id: candidate.id,
        stage: applyStage,
        status: 'Active',
        notes: applyNotes.trim() || `Added to ${targetJob?.title || 'job'}`,
        client_id: targetJob?.client_id || null,
      });
      setApplyJobId('');
      setApplyNotes('');
      const refreshed = await fetchApplicationsByCandidate(ownerId, candidate.id);
      setLocalApps(refreshed);
    } finally {
      setCreatingApp(false);
    }
  };

  const handleExpandInterviews = async (applicationId: string) => {
    if (expandedAppId === applicationId) {
      setExpandedAppId(null);
      return;
    }
    setExpandedAppId(applicationId);
    if (!interviewsByAppId[applicationId]) {
      setLoadingInterviewsId(applicationId);
      try {
        const rows = await fetchInterviewsByApplication(ownerId, applicationId);
        setInterviewsByAppId((prev) => ({ ...prev, [applicationId]: rows }));
      } finally {
        setLoadingInterviewsId(null);
      }
    }
  };

  const handleAddInterview = async (applicationId: string) => {
    if (!newIntScheduledAt) return;
    setSavingInterview(true);
    try {
      await createInterviewRecord(ownerId, {
        application_id: applicationId,
        scheduled_at: newIntScheduledAt,
        format: newIntFormat,
        interviewer_names: newIntInterviewers.trim() || 'Hiring Team',
        feedback: '',
        outcome: 'Scheduled',
      });
      setNewIntInterviewers('');
      const rows = await fetchInterviewsByApplication(ownerId, applicationId);
      setInterviewsByAppId((prev) => ({ ...prev, [applicationId]: rows }));
    } finally {
      setSavingInterview(false);
    }
  };

  const handleDeleteInterview = async (applicationId: string, interviewId: string) => {
    await deleteInterviewRecord(ownerId, interviewId);
    setInterviewsByAppId((prev) => ({
      ...prev,
      [applicationId]: (prev[applicationId] || []).filter((i) => i.id !== interviewId),
    }));
  };

  // Notes
  const handleAddNote = async () => {
    if (!candidate || !noteContent.trim()) return;
    setSavingNote(true);
    try {
      await createNoteRecord(ownerId, {
        owner_name: form.technical_recruiter || 'Recruiter',
        note_type: noteType,
        content: noteContent.trim(),
        module: 'Candidates',
        parent_id: candidate.id,
        candidate_id: candidate.id,
        client_id: null,
        contact_id: null,
        job_id: null,
        interview_id: null,
        created_by: form.technical_recruiter || 'Recruiter',
      });
      setNoteContent('');
      const refreshed = await fetchNotesByEntity(ownerId, 'candidate_id', candidate.id);
      setNoteRows(refreshed);
    } finally {
      setSavingNote(false);
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    await deleteNoteRecord(noteId);
    setNoteRows((prev) => prev.filter((n) => n.id !== noteId));
  };

  const handleSubmitToClientClick = async () => {
    const merged = buildMergedCandidate();
    if (!candidate || !merged || !liveQualification.allQualified || !onSubmitToClient) return;
    setSaving(true);
    setError(null);
    try {
      await updateCandidateRecord(ownerId, candidate.id, liveCandidateInput, expRows.length);
      onSubmitToClient({
        ...merged,
        candidate_type: liveQualification.candidateType,
        qualified: liveQualification.allQualified,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to prepare submission.');
    } finally {
      setSaving(false);
    }
  };

  const handleChecklistStepClick = (step: QualificationStepKey) => {
    if (step === 'personal_and_comp') {
      setActiveTab('profile');
      return;
    }
    if (step === 'work_history') {
      setActiveTab('experience');
      return;
    }
    if (step === 'cv_attachment') setSelectedAttachmentLabel('Original CV');
    if (step === 'id_or_passport') setSelectedAttachmentLabel('ID');
    if (step === 'documents_ready') setSelectedAttachmentLabel('Formatted CV');
    setActiveTab('documents');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!computedFullName) {
      setError('Candidate full name is required.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload: CandidateInput = {
        ...liveCandidateInput,
      };
      if (candidate) {
        await updateCandidateRecord(ownerId, candidate.id, payload, expRows.length);
        // Persist any inline edits to experience & education
        await Promise.all([
          ...expRows.map((row) =>
            updateCandidateExperienceRecord(ownerId, row.id, {
              candidate_id: candidate.id,
              job_title: row.job_title,
              company: row.company,
              start_date: row.start_date,
              end_date: row.end_date,
              is_current: row.is_current,
              summary: row.summary,
              industry: row.industry,
              anonymized_summary: row.anonymized_summary,
            })
          ),
          ...eduRows.map((row) =>
            updateCandidateEducationRecord(ownerId, row.id, {
              candidate_id: candidate.id,
              degree: row.degree,
              major: row.major,
              start_date: row.start_date,
              end_date: row.end_date,
              institution: row.institution,
              currently_pursuing: row.currently_pursuing,
            })
          ),
        ]);
      } else {
        const newId = await createCandidateRecord(ownerId, payload, draftExpRows.length);
        await Promise.all([
          ...draftExpRows
            .filter((r) => r.job_title.trim() || r.company.trim() || r.summary.trim())
            .map((r) =>
              createCandidateExperienceRecord(ownerId, {
                candidate_id: newId,
                job_title: r.job_title,
                company: r.company,
                start_date: r.start_date,
                end_date: r.end_date,
                is_current: r.is_current,
                summary: r.summary,
                industry: r.industry,
                anonymized_summary: r.anonymized_summary,
              })
            ),
          ...draftEduRows
            .filter((r) => r.institution.trim() || r.degree.trim())
            .map((r) =>
              createCandidateEducationRecord(ownerId, {
                candidate_id: newId,
                degree: r.degree,
                major: r.major,
                start_date: r.start_date,
                end_date: r.end_date,
                institution: r.institution,
                currently_pursuing: r.currently_pursuing,
              })
            ),
        ]);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save candidate.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!candidate) return;
    setSaving(true);
    try {
      await deleteCandidateRecord(ownerId, candidate.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete candidate.');
      setSaving(false);
    }
  };

  const tabs: { id: DrawerTab; label: string }[] = [
    { id: 'profile', label: 'Profile & Compliance' },
    { id: 'experience', label: `Experience (${activeExpCount})` },
    {
      id: 'education',
      label: `Education (${candidate ? eduRows.length : draftEduRows.length})`,
    },
    { id: 'applications', label: `Applications (${mergedApps.length})` },
    { id: 'documents', label: `Documents (${form.attachments?.length || 0})` },
    { id: 'notes', label: `Notes (${noteRows.length})` },
  ];

  const isSubmissionUnlocked = Boolean(candidate && liveQualification.allQualified);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex justify-end">
      <form
        onSubmit={handleSave}
        className="w-full max-w-3xl bg-white h-full border-l border-slate-200 flex flex-col overflow-hidden"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-lg font-semibold text-slate-900 truncate">
                {candidate ? candidate.full_name : 'Add Candidate Profile'}
              </h2>
              <span className="text-xs font-mono-tabular text-blue-700 font-medium">
                {form.legacy_code}
              </span>
              <span
                className={`text-xs font-semibold ${
                  liveQualification.allQualified ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                · {liveQualification.candidateType}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              {[
                form.current_job_title || 'No title',
                formatRand(form.current_salary, form.salary_frequency || ''),
                form.notice_period || 'Notice not set',
              ].join(' · ')}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {candidate && onSubmitToClient && (
              <button
                type="button"
                disabled={!isSubmissionUnlocked || saving}
                title={
                  isSubmissionUnlocked
                    ? 'Submit qualified candidate to a Client or Lead'
                    : SUBMISSION_LOCK_TOOLTIP
                }
                onClick={() => void handleSubmitToClientClick()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-500 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                Submit to Client/Lead
              </button>
            )}
            {candidate && onOpenResumeStudio && (
              <button
                type="button"
                onClick={() => onOpenResumeStudio(candidate.id, 'formatted_resume')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 rounded-lg hover:bg-blue-100 transition-colors whitespace-nowrap shrink-0"
              >
                <FileText className="w-3.5 h-3.5" />
                Document Studio
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close drawer"
              className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <QualificationChecklistBanner
          candidate={liveCandidateInput}
          experienceCount={activeExpCount}
          onStepClick={handleChecklistStepClick}
        />

        <div className="px-6 pt-2 border-b border-slate-200 flex items-center gap-1 overflow-x-auto bg-slate-50/70">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === tab.id
                  ? 'border-blue-700 text-blue-700'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* TAB 1: PROFILE & COMPLIANCE */}
          {activeTab === 'profile' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pb-5 border-b border-slate-200">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Candidate Code *
                  </label>
                  <input
                    type="text"
                    required
                    value={form.legacy_code}
                    onChange={(e) => setForm({ ...form, legacy_code: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    ATS Stage
                  </label>
                  <select
                    value={form.candidate_stage}
                    onChange={(e) =>
                      setForm({ ...form, candidate_stage: e.target.value as CandidateStage })
                    }
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
                  >
                    {CANDIDATE_STAGES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Technical Recruiter
                  </label>
                  <input
                    type="text"
                    value={form.technical_recruiter}
                    onChange={(e) =>
                      setForm({ ...form, technical_recruiter: e.target.value })
                    }
                    placeholder="Recruiter name"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">
                  Identity, Contact &amp; Online Profiles
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Full Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={form.full_name}
                      onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Current Job Title
                    </label>
                    <input
                      type="text"
                      value={form.current_job_title}
                      onChange={(e) =>
                        setForm({ ...form, current_job_title: e.target.value })
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Current Employer
                    </label>
                    <input
                      type="text"
                      value={form.current_employer}
                      onChange={(e) =>
                        setForm({ ...form, current_employer: e.target.value })
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Highest Qualification
                    </label>
                    <input
                      type="text"
                      value={form.highest_qualification}
                      onChange={(e) =>
                        setForm({ ...form, highest_qualification: e.target.value })
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Mobile / WhatsApp
                    </label>
                    <input
                      type="text"
                      placeholder="+27 82 000 0000"
                      value={form.mobile}
                      onChange={(e) => setForm({ ...form, mobile: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Phone (Secondary)
                    </label>
                    <input
                      type="text"
                      placeholder="+27 11 000 0000"
                      value={form.phone}
                      onChange={(e) => setForm({ ...form, phone: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Email Address
                    </label>
                    <input
                      type="email"
                      value={form.email}
                      onChange={(e) => setForm({ ...form, email: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Secondary Email
                    </label>
                    <input
                      type="email"
                      value={form.secondary_email}
                      onChange={(e) => setForm({ ...form, secondary_email: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      LinkedIn URL
                    </label>
                    <input
                      type="text"
                      placeholder="https://linkedin.com/in/..."
                      value={form.linkedin_url}
                      onChange={(e) => setForm({ ...form, linkedin_url: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      SharePoint / Portfolio URL
                    </label>
                    <input
                      type="text"
                      value={form.sharepoint_url}
                      onChange={(e) => setForm({ ...form, sharepoint_url: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">
                  Location &amp; Personal Compliance
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Street / Suburb
                    </label>
                    <input
                      type="text"
                      value={form.street}
                      onChange={(e) => setForm({ ...form, street: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
                    <input
                      type="text"
                      value={form.city}
                      onChange={(e) => setForm({ ...form, city: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      State / Province
                    </label>
                    <input
                      type="text"
                      value={form.state_province}
                      onChange={(e) => setForm({ ...form, state_province: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Current Location Display
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Sandton, Johannesburg"
                      value={form.current_location}
                      onChange={(e) => setForm({ ...form, current_location: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Country
                    </label>
                    <input
                      type="text"
                      value={form.country}
                      onChange={(e) => setForm({ ...form, country: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Citizenship
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. South African"
                      value={form.citizenship}
                      onChange={(e) => setForm({ ...form, citizenship: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      ID Number
                    </label>
                    <input
                      type="text"
                      value={form.id_number}
                      onChange={(e) => setForm({ ...form, id_number: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Date of Birth
                    </label>
                    <input
                      type="date"
                      value={form.date_of_birth}
                      onChange={(e) => setForm({ ...form, date_of_birth: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                    />
                  </div>
                  <div className="flex items-end pb-2">
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={form.open_to_relocation}
                        onChange={(e) =>
                          setForm({ ...form, open_to_relocation: e.target.checked })
                        }
                        className="rounded border-slate-300 text-blue-700"
                      />
                      <span>Open to Relocation</span>
                    </label>
                  </div>
                  {isNonSaCitizen && (
                    <div className="sm:col-span-3">
                      <label className="block text-xs font-medium text-amber-800 mb-1">
                        Passport Number (Required for Non-South African Citizens)
                      </label>
                      <input
                        type="text"
                        value={form.passport_number}
                        onChange={(e) =>
                          setForm({ ...form, passport_number: e.target.value })
                        }
                        placeholder="Passport number..."
                        className="w-full px-3 py-2 text-sm border border-amber-300 bg-amber-50/40 rounded-lg font-mono-tabular"
                      />
                    </div>
                  )}
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">
                  Availability &amp; Remuneration ({form.currency || 'ZAR'})
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Notice Period (Quick Select)
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {NOTICE_PERIOD_OPTIONS.filter(Boolean).map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => setForm({ ...form, notice_period: opt })}
                          className={`px-2.5 py-2 text-xs font-medium rounded-lg border transition-colors text-left ${
                            form.notice_period === opt
                              ? 'bg-blue-50 border-blue-600 text-blue-800'
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Current Salary &amp; Frequency
                      </label>
                      <div className="flex gap-2">
                        <div className="relative flex-1">
                          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-mono-tabular text-slate-500">
                            R
                          </span>
                          <input
                            type="number"
                            min={0}
                            value={form.current_salary || ''}
                            onChange={(e) =>
                              setForm({
                                ...form,
                                current_salary: Number(e.target.value) || 0,
                              })
                            }
                            className="w-full pl-7 pr-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                          />
                        </div>
                        <select
                          value={form.salary_frequency || ''}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              salary_frequency: e.target.value as SalaryFrequencyOption,
                            })
                          }
                          className="w-36 px-2.5 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg"
                        >
                          <option value="">Frequency...</option>
                          <option value="Per Month">Per Month</option>
                          <option value="Per Hour">Per Hour</option>
                          <option value="Per Annum">Per Annum</option>
                        </select>
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Expected Salary
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={form.expected_salary || ''}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              expected_salary: Number(e.target.value) || 0,
                            })
                          }
                          className="w-full px-2.5 py-1.5 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Expected Rate
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={form.expected_rate || ''}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              expected_rate: Number(e.target.value) || 0,
                            })
                          }
                          className="w-full px-2.5 py-1.5 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Years Exp
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={70}
                          step={0.5}
                          value={form.experience_years}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              experience_years: Number(e.target.value) || 0,
                            })
                          }
                          className="w-full px-2.5 py-1.5 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-4 pt-4 border-t border-slate-200">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Skill Set (comma-separated)
                  </label>
                  <input
                    type="text"
                    value={skillsInput}
                    onChange={(e) => setSkillsInput(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Top Technical Skills
                    </label>
                    <input
                      type="text"
                      value={form.top_technical_skills}
                      onChange={(e) =>
                        setForm({ ...form, top_technical_skills: e.target.value })
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Technologies &amp; Tools
                    </label>
                    <input
                      type="text"
                      value={form.technologies_tools}
                      onChange={(e) =>
                        setForm({ ...form, technologies_tools: e.target.value })
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Certifications (comma-separated)
                    </label>
                    <input
                      type="text"
                      value={certsInput}
                      onChange={(e) => setCertsInput(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Languages (comma-separated)
                    </label>
                    <input
                      type="text"
                      value={langsInput}
                      onChange={(e) => setLangsInput(e.target.value)}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                </div>
              </div>

              {/* Screening Approvals & IKM Flags */}
              <div className="pt-4 border-t border-slate-200 space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Recruiter Flags, Approvals &amp; Technical Assessment
                </h3>
                <div className="flex flex-wrap gap-4 text-xs text-slate-700">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.is_active}
                      onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
                    />
                    <span>Active</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.is_hot}
                      onChange={(e) => setForm({ ...form, is_hot: e.target.checked })}
                    />
                    <span>Hot</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.sent_to_recruitment_lead}
                      onChange={(e) =>
                        setForm({ ...form, sent_to_recruitment_lead: e.target.checked })
                      }
                    />
                    <span>Sent to RL</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.sent_to_technical_lead}
                      onChange={(e) =>
                        setForm({ ...form, sent_to_technical_lead: e.target.checked })
                      }
                    />
                    <span>Sent to TL</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.tl_approved}
                      onChange={(e) => setForm({ ...form, tl_approved: e.target.checked })}
                    />
                    <span>TL Approved</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.rl_approved}
                      onChange={(e) => setForm({ ...form, rl_approved: e.target.checked })}
                    />
                    <span>RL Approved</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.ikm_tested}
                      onChange={(e) => setForm({ ...form, ikm_tested: e.target.checked })}
                    />
                    <span>IKM Tested</span>
                  </label>
                </div>

                {form.ikm_tested && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
                    <input
                      type="text"
                      placeholder="IKM 1 Subject"
                      value={form.ikm_1_subject}
                      onChange={(e) => setForm({ ...form, ikm_1_subject: e.target.value })}
                      className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                    />
                    <input
                      type="text"
                      placeholder="IKM 1 Score"
                      value={form.ikm_1_score}
                      onChange={(e) => setForm({ ...form, ikm_1_score: e.target.value })}
                      className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md font-mono-tabular"
                    />
                    <input
                      type="text"
                      placeholder="IKM 1 Percentile"
                      value={form.ikm_1_percentile}
                      onChange={(e) => setForm({ ...form, ikm_1_percentile: e.target.value })}
                      className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md font-mono-tabular"
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: EXPERIENCE HISTORY (candidate_experience table) */}
          {activeTab === 'experience' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Candidate Summary (Used in Formatted Resume)
                  </label>
                  <textarea
                    rows={3}
                    value={form.candidate_summary}
                    onChange={(e) => setForm({ ...form, candidate_summary: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Speculative Sales Pitch — Anonymized (Used in Candidate Summary for Leads)
                  </label>
                  <textarea
                    rows={3}
                    value={form.speculative_pitch || ''}
                    onChange={(e) => setForm({ ...form, speculative_pitch: e.target.value })}
                    placeholder="Third-person anonymized pitch stripping candidate name and employer names..."
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-blue-50/20"
                  />
                </div>
              </div>

              <div className="space-y-3 pt-4 border-t border-slate-200">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Experience History (`candidate_experience`)
                    </h3>
                    <p className="text-xs text-slate-500">
                      Linked via FK `candidate_id` with full &amp; anonymized summaries.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleAddExpRow()}
                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Role
                  </button>
                </div>

                {loadingChildren ? (
                  <div className="py-6 text-center text-xs text-slate-500">
                    <Loader2 className="w-4 h-4 animate-spin inline mr-1.5" />
                    Loading experience records...
                  </div>
                ) : (candidate ? expRows : draftExpRows).length === 0 ? (
                  <div className="p-6 text-center border border-slate-200 rounded-xl bg-slate-50/50 text-xs text-slate-500">
                    No experience entries recorded yet. Click Add Role or import via CSV.
                  </div>
                ) : candidate ? (
                  expRows.map((item) => (
                    <div
                      key={item.id}
                      className="p-4 border border-slate-200 rounded-lg space-y-3 bg-slate-50/50"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                        <input
                          type="text"
                          placeholder="Occupation / Job Title"
                          value={item.job_title}
                          onChange={(e) =>
                            setExpRows((prev) =>
                              prev.map((r) =>
                                r.id === item.id ? { ...r, job_title: e.target.value } : r
                              )
                            )
                          }
                          className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                        />
                        <input
                          type="text"
                          placeholder="Company"
                          value={item.company}
                          onChange={(e) =>
                            setExpRows((prev) =>
                              prev.map((r) =>
                                r.id === item.id ? { ...r, company: e.target.value } : r
                              )
                            )
                          }
                          className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                        />
                        <input
                          type="text"
                          placeholder="Start Date (From)"
                          value={item.start_date}
                          onChange={(e) =>
                            setExpRows((prev) =>
                              prev.map((r) =>
                                r.id === item.id ? { ...r, start_date: e.target.value } : r
                              )
                            )
                          }
                          className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md font-mono-tabular"
                        />
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            placeholder={item.is_current ? 'Present' : 'End Date (To)'}
                            value={item.is_current ? 'Present' : item.end_date}
                            disabled={item.is_current}
                            onChange={(e) =>
                              setExpRows((prev) =>
                                prev.map((r) =>
                                  r.id === item.id ? { ...r, end_date: e.target.value } : r
                                )
                              )
                            }
                            className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md font-mono-tabular disabled:bg-slate-100"
                          />
                          <button
                            type="button"
                            onClick={() => void handleRemoveExpRow(item.id)}
                            aria-label="Remove role"
                            className="p-1.5 text-slate-400 hover:text-red-600"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={item.is_current}
                            onChange={(e) =>
                              setExpRows((prev) =>
                                prev.map((r) =>
                                  r.id === item.id
                                    ? { ...r, is_current: e.target.checked }
                                    : r
                                )
                              )
                            }
                          />
                          <span>Currently work here</span>
                        </label>
                        <button
                          type="button"
                          onClick={() => void handleSaveExpRow(item)}
                          className="text-blue-700 hover:text-blue-800 font-medium"
                        >
                          Save Row
                        </button>
                      </div>
                      <textarea
                        rows={2}
                        placeholder="Role responsibilities and achievements..."
                        value={item.summary}
                        onChange={(e) =>
                          setExpRows((prev) =>
                            prev.map((r) =>
                              r.id === item.id ? { ...r, summary: e.target.value } : r
                            )
                          )
                        }
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                      />
                      <textarea
                        rows={2}
                        placeholder="Anonymized experience summary (no company or personal names)..."
                        value={item.anonymized_summary || ''}
                        onChange={(e) =>
                          setExpRows((prev) =>
                            prev.map((r) =>
                              r.id === item.id
                                ? { ...r, anonymized_summary: e.target.value }
                                : r
                            )
                          )
                        }
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-blue-200 rounded-md"
                      />
                    </div>
                  ))
                ) : (
                  draftExpRows.map((item) => (
                    <div
                      key={item.id}
                      className="p-4 border border-slate-200 rounded-lg space-y-2.5 bg-slate-50/50"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                        <input
                          type="text"
                          placeholder="Job Title"
                          value={item.job_title}
                          onChange={(e) =>
                            setDraftExpRows((prev) =>
                              prev.map((r) =>
                                r.id === item.id ? { ...r, job_title: e.target.value } : r
                              )
                            )
                          }
                          className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                        />
                        <input
                          type="text"
                          placeholder="Company"
                          value={item.company}
                          onChange={(e) =>
                            setDraftExpRows((prev) =>
                              prev.map((r) =>
                                r.id === item.id ? { ...r, company: e.target.value } : r
                              )
                            )
                          }
                          className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                        />
                        <input
                          type="text"
                          placeholder="Start Date"
                          value={item.start_date}
                          onChange={(e) =>
                            setDraftExpRows((prev) =>
                              prev.map((r) =>
                                r.id === item.id ? { ...r, start_date: e.target.value } : r
                              )
                            )
                          }
                          className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md font-mono-tabular"
                        />
                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            placeholder="End Date"
                            value={item.end_date}
                            onChange={(e) =>
                              setDraftExpRows((prev) =>
                                prev.map((r) =>
                                  r.id === item.id ? { ...r, end_date: e.target.value } : r
                                )
                              )
                            }
                            className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md font-mono-tabular"
                          />
                          <button
                            type="button"
                            onClick={() => void handleRemoveExpRow(item.id)}
                            className="p-1.5 text-slate-400 hover:text-red-600"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      <textarea
                        rows={2}
                        placeholder="Summary..."
                        value={item.summary}
                        onChange={(e) =>
                          setDraftExpRows((prev) =>
                            prev.map((r) =>
                              r.id === item.id ? { ...r, summary: e.target.value } : r
                            )
                          )
                        }
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                      />
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* TAB 3: EDUCATION HISTORY (candidate_education table) */}
          {activeTab === 'education' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Education History (`candidate_education`)
                  </h3>
                  <p className="text-xs text-slate-500">
                    Academic degrees, majors, and institutions linked by `candidate_id`.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleAddEduRow()}
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Education
                </button>
              </div>

              {(candidate ? eduRows : draftEduRows).length === 0 ? (
                <div className="p-8 text-center border border-slate-200 rounded-xl bg-slate-50/50">
                  <GraduationCap className="w-6 h-6 text-slate-300 mx-auto mb-2" />
                  <p className="text-xs text-slate-500">
                    No education entries linked to this candidate yet.
                  </p>
                </div>
              ) : candidate ? (
                eduRows.map((edu) => (
                  <div
                    key={edu.id}
                    className="p-4 border border-slate-200 rounded-lg space-y-2.5 bg-slate-50/50"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <input
                        type="text"
                        placeholder="Institution / School"
                        value={edu.institution}
                        onChange={(e) =>
                          setEduRows((prev) =>
                            prev.map((r) =>
                              r.id === edu.id ? { ...r, institution: e.target.value } : r
                            )
                          )
                        }
                        className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                      />
                      <input
                        type="text"
                        placeholder="Degree (e.g. BSc Honours)"
                        value={edu.degree}
                        onChange={(e) =>
                          setEduRows((prev) =>
                            prev.map((r) =>
                              r.id === edu.id ? { ...r, degree: e.target.value } : r
                            )
                          )
                        }
                        className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                      />
                      <input
                        type="text"
                        placeholder="Major / Department"
                        value={edu.major}
                        onChange={(e) =>
                          setEduRows((prev) =>
                            prev.map((r) =>
                              r.id === edu.id ? { ...r, major: e.target.value } : r
                            )
                          )
                        }
                        className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs">
                      <input
                        type="text"
                        placeholder="Start Date"
                        value={edu.start_date}
                        onChange={(e) =>
                          setEduRows((prev) =>
                            prev.map((r) =>
                              r.id === edu.id ? { ...r, start_date: e.target.value } : r
                            )
                          )
                        }
                        className="w-28 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md font-mono-tabular"
                      />
                      <input
                        type="text"
                        placeholder={edu.currently_pursuing ? 'In Progress' : 'End Date'}
                        value={edu.currently_pursuing ? 'In Progress' : edu.end_date}
                        disabled={edu.currently_pursuing}
                        onChange={(e) =>
                          setEduRows((prev) =>
                            prev.map((r) =>
                              r.id === edu.id ? { ...r, end_date: e.target.value } : r
                            )
                          )
                        }
                        className="w-28 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md font-mono-tabular disabled:bg-slate-100"
                      />
                      <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={edu.currently_pursuing}
                          onChange={(e) =>
                            setEduRows((prev) =>
                              prev.map((r) =>
                                r.id === edu.id
                                  ? { ...r, currently_pursuing: e.target.checked }
                                  : r
                              )
                            )
                          }
                        />
                        <span>Currently pursuing</span>
                      </label>
                      <div className="ml-auto flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleSaveEduRow(edu)}
                          className="text-blue-700 hover:text-blue-800 font-medium"
                        >
                          Save Row
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRemoveEduRow(edu.id)}
                          aria-label="Remove education"
                          className="p-1 text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))
              ) : (
                draftEduRows.map((edu) => (
                  <div
                    key={edu.id}
                    className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center p-3 border border-slate-200 rounded-lg bg-slate-50/50"
                  >
                    <input
                      type="text"
                      placeholder="Institution"
                      value={edu.institution}
                      onChange={(e) =>
                        setDraftEduRows((prev) =>
                          prev.map((r) =>
                            r.id === edu.id ? { ...r, institution: e.target.value } : r
                          )
                        )
                      }
                      className="sm:col-span-4 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                    />
                    <input
                      type="text"
                      placeholder="Degree"
                      value={edu.degree}
                      onChange={(e) =>
                        setDraftEduRows((prev) =>
                          prev.map((r) =>
                            r.id === edu.id ? { ...r, degree: e.target.value } : r
                          )
                        )
                      }
                      className="sm:col-span-3 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                    />
                    <input
                      type="text"
                      placeholder="Major"
                      value={edu.major}
                      onChange={(e) =>
                        setDraftEduRows((prev) =>
                          prev.map((r) =>
                            r.id === edu.id ? { ...r, major: e.target.value } : r
                          )
                        )
                      }
                      className="sm:col-span-3 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                    />
                    <div className="sm:col-span-2 flex items-center gap-1">
                      <input
                        type="text"
                        placeholder="Year"
                        value={edu.end_date}
                        onChange={(e) =>
                          setDraftEduRows((prev) =>
                            prev.map((r) =>
                              r.id === edu.id ? { ...r, end_date: e.target.value } : r
                            )
                          )
                        }
                        className="w-full px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-md font-mono-tabular"
                      />
                      <button
                        type="button"
                        onClick={() => void handleRemoveEduRow(edu.id)}
                        className="p-1 text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* TAB 4: APPLICATIONS & INTERVIEWS */}
          {activeTab === 'applications' && (
            <div className="space-y-5">
              {!candidate ? (
                <div className="p-6 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600">
                  Save this candidate first to link them to Job Requisitions and schedule
                  interviews.
                </div>
              ) : (
                <>
                  {/* Quick Link / Create Application */}
                  <div className="p-4 border border-slate-200 rounded-xl bg-slate-50/70 space-y-3">
                    <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                      <Briefcase className="w-3.5 h-3.5 text-blue-700" />
                      Link Candidate to Job Requisition (`applications`)
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <select
                        value={applyJobId}
                        onChange={(e) => setApplyJobId(e.target.value)}
                        className="sm:col-span-2 px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                      >
                        <option value="">Select Job Requisition...</option>
                        {jobs.map((j) => (
                          <option key={j.id} value={j.id}>
                            {j.title} ({clientNameById.get(j.client_id) || 'Client'}) ·{' '}
                            {j.status}
                          </option>
                        ))}
                      </select>
                      <select
                        value={applyStage}
                        onChange={(e) => setApplyStage(e.target.value as ApplicationStage)}
                        className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                      >
                        {APPLICATION_STAGES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={applyNotes}
                        onChange={(e) => setApplyNotes(e.target.value)}
                        placeholder="Application notes (optional)..."
                        className="flex-1 px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                      />
                      <button
                        type="button"
                        disabled={!applyJobId || creatingApp}
                        onClick={() => void handleCreateApplication()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        {creatingApp ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Plus className="w-3.5 h-3.5" />
                        )}
                        Link to Job
                      </button>
                    </div>
                  </div>

                  {mergedApps.length === 0 ? (
                    <div className="p-8 text-center border border-slate-200 rounded-xl bg-slate-50/50">
                      <p className="text-sm font-medium text-slate-900">
                        No job applications recorded yet
                      </p>
                      <p className="text-xs text-slate-500 mt-1">
                        Link {candidate.full_name} to a job above or submit via a Job Workspace.
                      </p>
                    </div>
                  ) : (
                    <div className="border border-slate-200 rounded-xl overflow-hidden">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                            <th className="py-2.5 px-3">Job &amp; Client</th>
                            <th className="py-2.5 px-3">Document / Notes</th>
                            <th className="py-2.5 px-3">Applied</th>
                            <th className="py-2.5 px-3">Stage</th>
                            <th className="py-2.5 px-3 text-right">Interviews</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 text-xs">
                          {mergedApps.map((app) => {
                            const linkedJob = jobs.find((j) => j.id === app.job_id);
                            const cName =
                              (linkedJob && clientNameById.get(linkedJob.client_id)) ||
                              (app.client_id && clientNameById.get(app.client_id)) ||
                              'Client';
                            const isExpanded = expandedAppId === app.id;
                            const appInterviews = interviewsByAppId[app.id] || [];
                            return (
                              <React.Fragment key={app.id}>
                                <tr className="hover:bg-slate-50/70">
                                  <td className="py-3 px-3">
                                    <div className="font-semibold text-slate-900">
                                      {linkedJob?.title || app.job_id}
                                    </div>
                                    <div className="text-slate-500">{cName}</div>
                                  </td>
                                  <td className="py-3 px-3">
                                    <div className="font-medium text-slate-800">
                                      {app.attached_doc_type === 'candidate_summary'
                                        ? 'Candidate Summary'
                                        : app.attached_doc_type === 'formatted_resume'
                                          ? 'Formatted Resume'
                                          : 'Application'}
                                    </div>
                                    <div className="text-slate-500 truncate max-w-[180px]">
                                      {app.attached_doc_name || app.notes || '—'}
                                    </div>
                                  </td>
                                  <td className="py-3 px-3 font-mono-tabular text-slate-500">
                                    {formatDate(app.applied_at)}
                                  </td>
                                  <td className="py-3 px-3">
                                    <select
                                      value={app.stage}
                                      onChange={(e) => {
                                        const next = e.target.value as ApplicationStage;
                                        setLocalApps((prev) =>
                                          prev.map((row) =>
                                            row.id === app.id ? { ...row, stage: next } : row
                                          )
                                        );
                                        void updateApplicationStage(app.id, next);
                                      }}
                                      className="px-2 py-1 text-xs border border-slate-200 rounded bg-white"
                                    >
                                      {APPLICATION_STAGES.map((st) => (
                                        <option key={st} value={st}>
                                          {st}
                                        </option>
                                      ))}
                                    </select>
                                  </td>
                                  <td className="py-3 px-3 text-right">
                                    <div className="inline-flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => void handleExpandInterviews(app.id)}
                                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-blue-700 bg-blue-50 rounded hover:bg-blue-100 whitespace-nowrap"
                                      >
                                        <Calendar className="w-3 h-3" />
                                        {isExpanded ? 'Hide' : 'Interviews'}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={async () => {
                                          await deleteApplicationRecord(ownerId, app.id);
                                          setLocalApps((prev) =>
                                            prev.filter((row) => row.id !== app.id)
                                          );
                                        }}
                                        aria-label="Delete application"
                                        className="p-1 text-slate-400 hover:text-red-600"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                                {isExpanded && (
                                  <tr className="bg-slate-50/80">
                                    <td colSpan={5} className="p-4 space-y-3">
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <span className="text-xs font-semibold text-slate-900">
                                          Interviews (`interviews` via `application_id`)
                                        </span>
                                      </div>

                                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                                        <input
                                          type="datetime-local"
                                          value={newIntScheduledAt}
                                          onChange={(e) => setNewIntScheduledAt(e.target.value)}
                                          className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md font-mono-tabular"
                                        />
                                        <select
                                          value={newIntFormat}
                                          onChange={(e) =>
                                            setNewIntFormat(e.target.value as InterviewFormat)
                                          }
                                          className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                                        >
                                          {INTERVIEW_FORMATS.map((fmt) => (
                                            <option key={fmt} value={fmt}>
                                              {fmt}
                                            </option>
                                          ))}
                                        </select>
                                        <input
                                          type="text"
                                          placeholder="Interviewer names..."
                                          value={newIntInterviewers}
                                          onChange={(e) =>
                                            setNewIntInterviewers(e.target.value)
                                          }
                                          className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                                        />
                                        <button
                                          type="button"
                                          disabled={savingInterview}
                                          onClick={() => void handleAddInterview(app.id)}
                                          className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50 whitespace-nowrap"
                                        >
                                          <Plus className="w-3 h-3" />
                                          Schedule Interview
                                        </button>
                                      </div>

                                      {loadingInterviewsId === app.id ? (
                                        <div className="text-xs text-slate-500">
                                          <Loader2 className="w-3.5 h-3.5 animate-spin inline mr-1" />
                                          Loading interviews...
                                        </div>
                                      ) : appInterviews.length === 0 ? (
                                        <p className="text-xs text-slate-500">
                                          No interviews scheduled for this application yet.
                                        </p>
                                      ) : (
                                        <div className="space-y-1.5">
                                          {appInterviews.map((intRow) => (
                                            <div
                                              key={intRow.id}
                                              className="flex items-center justify-between gap-2 px-3 py-2 bg-white border border-slate-200 rounded-md text-xs"
                                            >
                                              <div>
                                                <span className="font-mono-tabular font-semibold text-slate-900">
                                                  {intRow.scheduled_at.replace('T', ' ')}
                                                </span>{' '}
                                                ·{' '}
                                                <span className="font-medium text-blue-700">
                                                  {intRow.format}
                                                </span>{' '}
                                                ·{' '}
                                                <span className="text-slate-600">
                                                  {intRow.interviewer_names || 'Hiring Team'}
                                                </span>
                                              </div>
                                              <div className="flex items-center gap-2">
                                                <span className="text-slate-500">
                                                  {intRow.outcome}
                                                </span>
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    void handleDeleteInterview(app.id, intRow.id)
                                                  }
                                                  className="p-1 text-slate-400 hover:text-red-600"
                                                >
                                                  <Trash2 className="w-3 h-3" />
                                                </button>
                                              </div>
                                            </div>
                                          ))}
                                        </div>
                                      )}
                                    </td>
                                  </tr>
                                )}
                              </React.Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* TAB 5: LABELED ATTACHMENTS & GENERATED DOCUMENTS */}
          {activeTab === 'documents' && (
            <div className="space-y-5">
              {!candidate ? (
                <div className="p-6 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600">
                  Save this candidate first, then you can upload labeled attachments (Original CV,
                  ID, Passport, Formatted CV, Candidate Summary) and generate documents.
                </div>
              ) : (
                <>
                  <div className="border border-slate-200 rounded-xl p-4 bg-white space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                          <Paperclip className="w-4 h-4 text-blue-700" />
                          Candidate Attachments
                        </h4>
                        <p className="text-xs text-slate-500">
                          Upload and label files (&quot;Original CV&quot;, &quot;ID&quot;,
                          &quot;Passport&quot;, &quot;Formatted CV&quot;, &quot;Candidate
                          Summary&quot;) to fulfill qualification checklist items.
                        </p>
                      </div>
                    </div>

                    <input
                      ref={attachmentFileRef}
                      type="file"
                      accept=".pdf,.docx,.doc,.txt,.md,.rtf,.png,.jpg,.jpeg,.webp"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          void handleUploadLabeledAttachment(selectedAttachmentLabel, file);
                        }
                        e.target.value = '';
                      }}
                    />

                    <div className="flex flex-wrap items-center gap-2 p-3 bg-slate-50 border border-slate-200 rounded-lg">
                      <select
                        aria-label="Attachment label"
                        value={selectedAttachmentLabel}
                        onChange={(e) =>
                          setSelectedAttachmentLabel(
                            e.target.value as CandidateAttachmentLabel
                          )
                        }
                        className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg"
                      >
                        {CANDIDATE_ATTACHMENT_LABELS.map((lbl) => (
                          <option key={lbl} value={lbl}>
                            Label: {lbl}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={uploadingAttachment}
                        onClick={() => attachmentFileRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-60 whitespace-nowrap"
                      >
                        {uploadingAttachment ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Upload className="w-3.5 h-3.5" />
                        )}
                        Upload &quot;{selectedAttachmentLabel}&quot; File
                      </button>
                      <span className="text-[11px] text-slate-500 ml-auto">
                        PDF, DOCX, TXT, or Image (max 12 MB)
                      </span>
                    </div>

                    {(form.attachments || []).length === 0 ? (
                      <p className="text-xs text-slate-500 py-2">
                        No attachments uploaded yet. Upload Original CV and ID/Passport, then
                        generate Formatted Resume &amp; Candidate Summary below or in Document
                        Studio.
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                        {(form.attachments || []).map((att) => (
                          <div
                            key={att.id}
                            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 bg-white text-xs"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-semibold text-blue-700 whitespace-nowrap">
                                  {att.label}
                                </span>
                                <span className="text-slate-300" aria-hidden="true">
                                  ·
                                </span>
                                <span className="font-medium text-slate-900 truncate max-w-[260px]">
                                  {att.fileName}
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-500 font-mono-tabular">
                                {(att.sizeBytes / 1024).toFixed(1)} KB ·{' '}
                                {att.uploadedAt ? att.uploadedAt.slice(0, 10) : ''}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              {att.url && (
                                <button
                                  type="button"
                                  disabled={downloadingAttachmentId === att.id}
                                  onClick={() => void handleDownloadAttachment(att)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap"
                                >
                                  <Download className="w-3 h-3" />
                                  {downloadingAttachmentId === att.id
                                    ? 'Loading...'
                                    : 'Download'}
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={uploadingAttachment}
                                onClick={() => void handleDeleteAttachment(att)}
                                aria-label={`Delete attachment ${att.fileName}`}
                                className="p-1.5 text-slate-400 hover:text-red-600"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <p className="text-xs text-slate-600 leading-relaxed">
                    Generate Formatted Resume and Candidate Summary documents directly from the
                    database record or in Document Studio. Live Jobs attach the{' '}
                    <strong>Formatted Resume</strong>; Leads attach the anonymized{' '}
                    <strong>Candidate Summary</strong>.
                  </p>

                  {(
                    [
                      {
                        slot: 'formatted_resume' as CandidateDocumentSlot,
                        title: '1. Formatted Resume (PDF)',
                        subtitle: 'Attached automatically when submitting to Live Jobs',
                        docRef: form.formatted_resume_doc || EMPTY_DOC_REF,
                        inputRef: resumeFileRef,
                      },
                      {
                        slot: 'candidate_summary' as CandidateDocumentSlot,
                        title: '2. Candidate Summary (PDF)',
                        subtitle:
                          'Discreet anonymized sales summary attached when submitting to Leads',
                        docRef: form.candidate_summary_doc || EMPTY_DOC_REF,
                        inputRef: summaryFileRef,
                      },
                    ] as const
                  ).map((item) => (
                    <div
                      key={item.slot}
                      className="border border-slate-200 rounded-xl p-4 bg-white space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <h4 className="text-sm font-semibold text-slate-900">{item.title}</h4>
                          <p className="text-xs text-slate-500">{item.subtitle}</p>
                        </div>
                        {onOpenResumeStudio && (
                          <button
                            type="button"
                            onClick={() => onOpenResumeStudio(candidate.id, item.slot)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            Customize / Download .docx
                          </button>
                        )}
                      </div>

                      <input
                        ref={item.inputRef}
                        type="file"
                        accept=".pdf,application/pdf"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void handleUploadPdfSlot(item.slot, file, false);
                          e.target.value = '';
                        }}
                      />

                      {item.docRef?.fileName ? (
                        <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-slate-50 border border-slate-200 rounded-lg">
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 truncate">
                              {item.docRef.fileName}
                            </p>
                            <p className="text-[11px] text-slate-500 font-mono-tabular">
                              {(item.docRef.sizeBytes / 1024).toFixed(1)} KB · Uploaded{' '}
                              {item.docRef.uploadedAt ? item.docRef.uploadedAt.slice(0, 10) : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={viewingSlot === item.slot}
                              onClick={() => void handleViewOrDownloadPdf(item.slot, item.docRef)}
                              className="px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap"
                            >
                              {viewingSlot === item.slot ? 'Downloading...' : 'Download PDF'}
                            </button>
                            <button
                              type="button"
                              onClick={() => item.inputRef.current?.click()}
                              className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap"
                            >
                              Replace PDF
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeletePdfSlot(item.slot)}
                              aria-label={`Delete ${item.title}`}
                              className="p-1.5 text-slate-400 hover:text-red-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2.5">
                          <button
                            type="button"
                            disabled={uploadingSlot === item.slot}
                            onClick={() => item.inputRef.current?.click()}
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-900 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                          >
                            {uploadingSlot === item.slot ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Upload className="w-3.5 h-3.5" />
                            )}
                            Upload Final PDF
                          </button>
                          <button
                            type="button"
                            disabled={uploadingSlot === item.slot}
                            onClick={() => void handleUploadPdfSlot(item.slot, null, true)}
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-blue-700 bg-blue-50 rounded-lg hover:bg-blue-100 whitespace-nowrap"
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                            Auto-Generate PDF from Profile
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </>
              )}
            </div>
          )}

          {/* TAB 6: NOTES (notes table) */}
          {activeTab === 'notes' && (
            <div className="space-y-4">
              {!candidate ? (
                <div className="p-6 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600">
                  Save this candidate first to attach relational notes.
                </div>
              ) : (
                <>
                  <div className="p-4 border border-slate-200 rounded-xl bg-slate-50/70 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-800">
                        Add Note (`notes` via `candidate_id`)
                      </span>
                      <select
                        value={noteType}
                        onChange={(e) => setNoteType(e.target.value)}
                        className="px-2.5 py-1 text-xs bg-white border border-slate-200 rounded-md"
                      >
                        <option value="Screening Call">Screening Call</option>
                        <option value="Technical Feedback">Technical Feedback</option>
                        <option value="Compensation Check">Compensation Check</option>
                        <option value="General">General</option>
                      </select>
                    </div>
                    <textarea
                      rows={3}
                      value={noteContent}
                      onChange={(e) => setNoteContent(e.target.value)}
                      placeholder="Screening notes, visa status, interview feedback..."
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                    />
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={savingNote || !noteContent.trim()}
                        onClick={() => void handleAddNote()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        {savingNote ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Plus className="w-3.5 h-3.5" />
                        )}
                        Save Note
                      </button>
                    </div>
                  </div>

                  {noteRows.length === 0 ? (
                    <div className="p-8 text-center border border-slate-200 rounded-xl bg-white">
                      <StickyNote className="w-6 h-6 text-slate-300 mx-auto mb-2" />
                      <p className="text-xs text-slate-500">
                        No notes linked to this candidate yet.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {noteRows.map((n) => (
                        <div
                          key={n.id}
                          className="p-3.5 border border-slate-200 rounded-xl bg-white space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-slate-900">
                                {n.note_type || 'General'}
                              </span>
                              <span className="text-slate-400">·</span>
                              <span className="text-slate-500">
                                {n.created_by || n.owner_name || 'Recruiter'}
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="font-mono-tabular text-[11px] text-slate-400">
                                {formatDate(n.created_at)}
                              </span>
                              <button
                                type="button"
                                onClick={() => void handleDeleteNote(n.id)}
                                aria-label="Delete note"
                                className="p-1 text-slate-400 hover:text-red-600 rounded"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                          <p className="text-xs text-slate-700 whitespace-pre-wrap leading-relaxed">
                            {n.content}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {error && <p className="text-xs text-red-600">{error}</p>}
        </div>

        <div className="flex items-center justify-between gap-3 px-6 py-4 border-t border-slate-200 bg-slate-50">
          <div>
            {candidate && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleDelete()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-600 hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete Candidate
              </button>
            )}
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 hover:text-slate-900 rounded-lg hover:bg-slate-200/60 transition-colors whitespace-nowrap shrink-0"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
            >
              {saving ? 'Saving...' : candidate ? 'Save Changes' : 'Create Candidate'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
