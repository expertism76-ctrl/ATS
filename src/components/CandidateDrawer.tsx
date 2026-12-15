import React, { useEffect, useRef, useState } from 'react';
import {
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Paperclip,
  Plus,
  Send,
  Sparkles,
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
  createCandidateRecord,
  deleteCandidateRecord,
  generateCandidateNumber,
  updateCandidateAttachmentsAndFlags,
  updateCandidateDocumentSlot,
  updateCandidateRecord,
  updateSubmissionStatus,
  type CandidateInput,
} from '../services/firestoreService';
import {
  CANDIDATE_ATTACHMENT_LABELS,
  CANDIDATE_STAGES,
  EMPTY_DOC_REF,
  NOTICE_PERIOD_OPTIONS,
  SUBMISSION_STATUSES,
  type Candidate,
  type CandidateAttachment,
  type CandidateAttachmentLabel,
  type CandidateDocRef,
  type CandidateDocumentSlot,
  type CandidateStage,
  type EducationEntry,
  type Job,
  type NoticePeriodOption,
  type SalaryFrequencyOption,
  type Submission,
  type SubmissionStatus,
  type WorkHistoryEntry,
} from '../types';
import { QualificationChecklistBanner } from './QualificationChecklistBanner';

interface CandidateDrawerProps {
  ownerId: string;
  candidate: Candidate | null;
  jobs: Job[];
  submissions: Submission[];
  onClose: () => void;
  onOpenResumeStudio?: (candidateId: string, docType?: CandidateDocumentSlot) => void;
  onSubmitToClient?: (candidate: Candidate) => void;
}

type DrawerTab = 'profile' | 'experience' | 'documents' | 'submissions';

function formatRand(amount: number, freq: SalaryFrequencyOption): string {
  if (!amount || amount <= 0) return '—';
  const r = `R ${new Intl.NumberFormat('en-ZA').format(Math.round(amount))}`;
  return freq ? `${r} ${freq}` : r;
}

function formatDate(ts: unknown): string {
  if (!ts) return 'Just now';
  let ms = 0;
  if (typeof ts === 'object' && ts !== null && 'toMillis' in ts && typeof (ts as { toMillis: () => number }).toMillis === 'function') {
    ms = (ts as { toMillis: () => number }).toMillis();
  } else if (typeof ts === 'object' && ts !== null && 'seconds' in ts && typeof (ts as { seconds: number }).seconds === 'number') {
    ms = (ts as { seconds: number }).seconds * 1000;
  }
  if (!ms) return 'Just now';
  return new Date(ms).toLocaleDateString('en-ZA', { year: 'numeric', month: 'short', day: 'numeric' });
}

export const CandidateDrawer: React.FC<CandidateDrawerProps> = ({
  ownerId,
  candidate,
  jobs,
  submissions,
  onClose,
  onOpenResumeStudio,
  onSubmitToClient,
}) => {
  const [activeTab, setActiveTab] = useState<DrawerTab>('profile');

  const [form, setForm] = useState<CandidateInput>(() =>
    candidate
      ? {
          candidateNumber: candidate.candidateNumber || generateCandidateNumber(),
          fullName: candidate.fullName,
          currentTitle: candidate.currentTitle,
          email: candidate.email,
          whatsappPhone: candidate.whatsappPhone,
          secondPhone: candidate.secondPhone,
          linkedinUrl: candidate.linkedinUrl,
          githubUrl: candidate.githubUrl,
          portfolioUrl: candidate.portfolioUrl,
          suburb: candidate.suburb,
          city: candidate.city,
          state: candidate.state,
          location: candidate.location,
          citizenship: candidate.citizenship,
          passportNumber: candidate.passportNumber,
          idNumber: candidate.idNumber,
          dateOfBirth: candidate.dateOfBirth,
          noticePeriod: candidate.noticePeriod,
          currentSalary: candidate.currentSalary,
          salaryFrequency: candidate.salaryFrequency,
          desiredCompensation: candidate.desiredCompensation,
          yearsExperience: candidate.yearsExperience,
          summary: candidate.summary,
          speculativePitch: candidate.speculativePitch,
          skills: candidate.skills,
          workHistory: candidate.workHistory,
          education: candidate.education,
          certifications: candidate.certifications,
          languages: candidate.languages,
          sourceFileName: candidate.sourceFileName,
          stage: candidate.stage,
          assignedJobId: candidate.assignedJobId,
          assignedClientName: candidate.assignedClientName,
          recruiterNotes: candidate.recruiterNotes,
          formattedResumeDoc: candidate.formattedResumeDoc || { ...EMPTY_DOC_REF },
          candidateSummaryDoc: candidate.candidateSummaryDoc || { ...EMPTY_DOC_REF },
          candidateType: candidate.candidateType || 'Unqualified',
          cvParsed: Boolean(candidate.cvParsed || candidate.sourceFileName),
          formattedResumeGenerated: Boolean(candidate.formattedResumeGenerated),
          candidateSummaryGenerated: Boolean(candidate.candidateSummaryGenerated),
          attachments: Array.isArray(candidate.attachments) ? candidate.attachments : [],
        }
      : {
          candidateNumber: generateCandidateNumber(),
          fullName: '',
          currentTitle: '',
          email: '',
          whatsappPhone: '',
          secondPhone: '',
          linkedinUrl: '',
          githubUrl: '',
          portfolioUrl: '',
          suburb: '',
          city: '',
          state: '',
          location: '',
          citizenship: 'South African',
          passportNumber: '',
          idNumber: '',
          dateOfBirth: '',
          noticePeriod: '',
          currentSalary: 0,
          salaryFrequency: 'Per Month',
          desiredCompensation: '',
          yearsExperience: 0,
          summary: '',
          speculativePitch: '',
          skills: [],
          workHistory: [],
          education: [],
          certifications: [],
          languages: [],
          sourceFileName: '',
          stage: 'Sourced',
          assignedJobId: '',
          assignedClientName: '',
          recruiterNotes: '',
          formattedResumeDoc: { ...EMPTY_DOC_REF },
          candidateSummaryDoc: { ...EMPTY_DOC_REF },
          candidateType: 'Unqualified',
          cvParsed: false,
          formattedResumeGenerated: false,
          candidateSummaryGenerated: false,
          attachments: [],
        }
  );

  const [skillsInput, setSkillsInput] = useState((candidate?.skills || []).join(', '));
  const [certsInput, setCertsInput] = useState((candidate?.certifications || []).join(', '));
  const [langsInput, setLangsInput] = useState((candidate?.languages || []).join(', '));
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
      formattedResumeDoc: candidate.formattedResumeDoc || { ...EMPTY_DOC_REF },
      candidateSummaryDoc: candidate.candidateSummaryDoc || { ...EMPTY_DOC_REF },
      cvParsed: Boolean(candidate.cvParsed || candidate.sourceFileName),
      formattedResumeGenerated: Boolean(candidate.formattedResumeGenerated),
      candidateSummaryGenerated: Boolean(candidate.candidateSummaryGenerated),
      candidateType: candidate.candidateType,
    }));
  }, [
    candidate?.id,
    candidate?.attachments,
    candidate?.formattedResumeDoc,
    candidate?.candidateSummaryDoc,
    candidate?.cvParsed,
    candidate?.formattedResumeGenerated,
    candidate?.candidateSummaryGenerated,
    candidate?.candidateType,
  ]);

  const liveSkills = skillsInput.split(',').map((s) => s.trim()).filter(Boolean);
  const liveCerts = certsInput.split(',').map((s) => s.trim()).filter(Boolean);
  const liveLangs = langsInput.split(',').map((s) => s.trim()).filter(Boolean);
  const liveCandidateInput: CandidateInput = {
    ...form,
    skills: liveSkills,
    certifications: liveCerts,
    languages: liveLangs,
  };
  const liveQualification = evaluateCandidateQualification(liveCandidateInput);

  const candidateSubmissions = candidate
    ? submissions.filter((s) => s.candidateId === candidate.id)
    : [];

  const isNonSaCitizen =
    form.citizenship.trim() !== '' &&
    !form.citizenship.toLowerCase().includes('south africa');

  const handleJobChange = (jobId: string) => {
    const matchedJob = jobs.find((j) => j.id === jobId);
    setForm({
      ...form,
      assignedJobId: jobId,
      assignedClientName: matchedJob?.clientName || '',
    });
  };

  const addWorkEntry = () => {
    setForm({
      ...form,
      workHistory: [
        ...form.workHistory,
        { company: '', role: '', period: '', industry: '', highlights: '', anonymizedSummary: '' },
      ],
    });
  };

  const updateWorkEntry = (index: number, patch: Partial<WorkHistoryEntry>) => {
    const next = form.workHistory.map((item, idx) => (idx === index ? { ...item, ...patch } : item));
    setForm({ ...form, workHistory: next });
  };

  const removeWorkEntry = (index: number) => {
    setForm({ ...form, workHistory: form.workHistory.filter((_, idx) => idx !== index) });
  };

  const addEducationEntry = () => {
    setForm({
      ...form,
      education: [...form.education, { institution: '', degree: '', year: '' }],
    });
  };

  const updateEducationEntry = (index: number, patch: Partial<EducationEntry>) => {
    const next = form.education.map((item, idx) => (idx === index ? { ...item, ...patch } : item));
    setForm({ ...form, education: next });
  };

  const removeEducationEntry = (index: number) => {
    setForm({ ...form, education: form.education.filter((_, idx) => idx !== index) });
  };

  const buildMergedCandidate = (): Candidate | null => {
    if (!candidate) return null;
    return {
      ...candidate,
      ...liveCandidateInput,
      candidateType: liveQualification.candidateType,
    };
  };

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
            candidate: liveCandidateInput,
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
      if (data.error) {
        throw new Error(data.error);
      }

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
        });

      setForm((prev) => ({
        ...prev,
        [slot === 'formatted_resume' ? 'formattedResumeDoc' : 'candidateSummaryDoc']: docRef,
        [slot === 'formatted_resume'
          ? 'formattedResumeGenerated'
          : 'candidateSummaryGenerated']: autoGenerate
          ? true
          : prev[
              slot === 'formatted_resume'
                ? 'formattedResumeGenerated'
                : 'candidateSummaryGenerated'
            ],
        attachments: nextAtts,
        candidateType: nextType,
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload PDF.');
    } finally {
      setUploadingSlot(null);
    }
  };

  const handleViewOrDownloadPdf = async (slot: CandidateDocumentSlot, docRef: CandidateDocRef) => {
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
        });
      setForm((prev) => ({
        ...prev,
        [slot === 'formatted_resume' ? 'formattedResumeDoc' : 'candidateSummaryDoc']: {
          ...EMPTY_DOC_REF,
        },
        [slot === 'formatted_resume'
          ? 'formattedResumeGenerated'
          : 'candidateSummaryGenerated']: false,
        attachments: nextAtts,
        candidateType: nextType,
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
      const nextCvParsed = label === 'Original CV' ? true : form.cvParsed;
      const nextSourceFileName =
        label === 'Original CV' && !form.sourceFileName ? uploaded.fileName : form.sourceFileName;

      const nextType = await updateCandidateAttachmentsAndFlags({
        ownerId,
        candidate: mergedCand,
        attachments: nextAttachments,
        cvParsed: nextCvParsed,
        sourceFileName: nextSourceFileName,
        activitySummary: `Uploaded "${uploaded.fileName}" labeled "${label}" for ${mergedCand.fullName}`,
      });

      setForm((prev) => ({
        ...prev,
        attachments: nextAttachments,
        cvParsed: nextCvParsed,
        sourceFileName: nextSourceFileName,
        candidateType: nextType,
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
      const stillHasFormatted = nextAttachments.some((item) => item.label === 'Formatted CV');
      const stillHasSummary = nextAttachments.some((item) => item.label === 'Candidate Summary');

      const nextFormattedGenerated =
        att.label === 'Formatted CV' && !stillHasFormatted
          ? false
          : form.formattedResumeGenerated;
      const nextSummaryGenerated =
        att.label === 'Candidate Summary' && !stillHasSummary
          ? false
          : form.candidateSummaryGenerated;
      const nextFormattedDoc =
        att.label === 'Formatted CV' && !stillHasFormatted
          ? { ...EMPTY_DOC_REF }
          : form.formattedResumeDoc;
      const nextSummaryDoc =
        att.label === 'Candidate Summary' && !stillHasSummary
          ? { ...EMPTY_DOC_REF }
          : form.candidateSummaryDoc;

      const nextType = await updateCandidateAttachmentsAndFlags({
        ownerId,
        candidate: mergedCand,
        attachments: nextAttachments,
        formattedResumeGenerated: nextFormattedGenerated,
        candidateSummaryGenerated: nextSummaryGenerated,
        formattedResumeDoc: nextFormattedDoc,
        candidateSummaryDoc: nextSummaryDoc,
        activitySummary: `Removed "${att.fileName}" (${att.label}) from ${mergedCand.fullName}`,
      });

      setForm((prev) => ({
        ...prev,
        attachments: nextAttachments,
        formattedResumeGenerated: nextFormattedGenerated,
        candidateSummaryGenerated: nextSummaryGenerated,
        formattedResumeDoc: nextFormattedDoc,
        candidateSummaryDoc: nextSummaryDoc,
        candidateType: nextType,
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove attachment.');
    } finally {
      setUploadingAttachment(false);
    }
  };

  const handleSubmitToClientClick = async () => {
    const merged = buildMergedCandidate();
    if (!candidate || !merged || !liveQualification.allQualified || !onSubmitToClient) return;
    setSaving(true);
    setError(null);
    try {
      const committedType = await updateCandidateRecord(ownerId, candidate.id, liveCandidateInput);
      onSubmitToClient({ ...merged, candidateType: committedType });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to prepare submission.');
    } finally {
      setSaving(false);
    }
  };

  const handleChecklistStepClick = (step: QualificationStepKey) => {
    if (step === 'qna') {
      setActiveTab('profile');
      return;
    }
    if (step === 'original_cv') setSelectedAttachmentLabel('Original CV');
    if (step === 'id_doc') setSelectedAttachmentLabel('ID');
    if (step === 'formatted_resume') setSelectedAttachmentLabel('Formatted CV');
    if (step === 'candidate_summary') setSelectedAttachmentLabel('Candidate Summary');
    setActiveTab('documents');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.fullName.trim()) {
      setError('Candidate full name is required.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload: CandidateInput = {
        ...form,
        skills: liveSkills,
        certifications: liveCerts,
        languages: liveLangs,
      };
      if (candidate) {
        await updateCandidateRecord(ownerId, candidate.id, payload);
      } else {
        await createCandidateRecord(ownerId, payload);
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
      await deleteCandidateRecord(candidate.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete candidate.');
      setSaving(false);
    }
  };

  const tabs: { id: DrawerTab; label: string }[] = [
    { id: 'profile', label: 'Profile & Compliance' },
    { id: 'experience', label: 'Experience & AI Redaction' },
    { id: 'documents', label: `Documents & Attachments (${form.attachments?.length || 0})` },
    { id: 'submissions', label: `Submissions (${candidateSubmissions.length})` },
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
                {candidate ? candidate.fullName : 'Add Candidate Profile'}
              </h2>
              <span className="text-xs font-mono-tabular text-blue-700 font-medium">
                {form.candidateNumber}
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
                form.currentTitle || 'No title',
                formatRand(form.currentSalary, form.salaryFrequency),
                form.noticePeriod || 'Notice not set',
              ].join(' · ')}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {candidate && onSubmitToClient && (
              <button
                type="button"
                disabled={!isSubmissionUnlocked || saving}
                title={isSubmissionUnlocked ? 'Submit qualified candidate to a Client or Lead' : SUBMISSION_LOCK_TOOLTIP}
                onClick={handleSubmitToClientClick}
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

        {/* Horizontal 5-Item Qualification Checklist Banner */}
        <QualificationChecklistBanner
          candidate={liveCandidateInput}
          onStepClick={handleChecklistStepClick}
        />

        {/* Drawer Tabs */}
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
                  <label className="block text-xs font-medium text-slate-700 mb-1">Candidate Number *</label>
                  <input
                    type="text"
                    required
                    value={form.candidateNumber}
                    onChange={(e) => setForm({ ...form, candidateNumber: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">ATS Stage</label>
                  <select
                    value={form.stage}
                    onChange={(e) => setForm({ ...form, stage: e.target.value as CandidateStage })}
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
                  <label className="block text-xs font-medium text-slate-700 mb-1">Assigned Job</label>
                  <select
                    value={form.assignedJobId}
                    onChange={(e) => handleJobChange(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
                  >
                    <option value="">Unassigned</option>
                    {jobs.map((job) => (
                      <option key={job.id} value={job.id}>
                        {job.title} ({job.clientName})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Contact & Links */}
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">
                  Contact & Online Profiles
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
                    <input
                      type="text"
                      required
                      value={form.fullName}
                      onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Current Job Title</label>
                    <input
                      type="text"
                      value={form.currentTitle}
                      onChange={(e) => setForm({ ...form, currentTitle: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      WhatsApp / Mobile Number
                    </label>
                    <input
                      type="text"
                      placeholder="+27 82 000 0000"
                      value={form.whatsappPhone}
                      onChange={(e) => setForm({ ...form, whatsappPhone: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Second Contact Number
                    </label>
                    <input
                      type="text"
                      placeholder="+27 11 000 0000"
                      value={form.secondPhone}
                      onChange={(e) => setForm({ ...form, secondPhone: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Email Address</label>
                    <input
                      type="email"
                      value={form.email}
                      onChange={(e) => setForm({ ...form, email: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">GitHub Page</label>
                    <input
                      type="text"
                      placeholder="https://github.com/username"
                      value={form.githubUrl}
                      onChange={(e) => setForm({ ...form, githubUrl: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">LinkedIn Profile</label>
                    <input
                      type="text"
                      placeholder="https://linkedin.com/in/..."
                      value={form.linkedinUrl}
                      onChange={(e) => setForm({ ...form, linkedinUrl: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Portfolio URL</label>
                    <input
                      type="text"
                      value={form.portfolioUrl}
                      onChange={(e) => setForm({ ...form, portfolioUrl: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                </div>
              </div>

              {/* Location & Citizenship / IDs */}
              <div className="pt-4 border-t border-slate-200">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">
                  Location & Personal Compliance
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Suburb</label>
                    <input
                      type="text"
                      value={form.suburb}
                      onChange={(e) => setForm({ ...form, suburb: e.target.value })}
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
                    <label className="block text-xs font-medium text-slate-700 mb-1">State / Province</label>
                    <input
                      type="text"
                      value={form.state}
                      onChange={(e) => setForm({ ...form, state: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Citizenship</label>
                    <input
                      type="text"
                      placeholder="e.g. South African"
                      value={form.citizenship}
                      onChange={(e) => setForm({ ...form, citizenship: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">ID Number</label>
                    <input
                      type="text"
                      value={form.idNumber}
                      onChange={(e) => setForm({ ...form, idNumber: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Date of Birth</label>
                    <input
                      type="date"
                      value={form.dateOfBirth}
                      onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                    />
                  </div>
                  {isNonSaCitizen && (
                    <div className="sm:col-span-3">
                      <label className="block text-xs font-medium text-amber-800 mb-1">
                        Passport Number (Required for Non-South African Citizens)
                      </label>
                      <input
                        type="text"
                        value={form.passportNumber}
                        onChange={(e) => setForm({ ...form, passportNumber: e.target.value })}
                        placeholder="Passport number..."
                        className="w-full px-3 py-2 text-sm border border-amber-300 bg-amber-50/40 rounded-lg font-mono-tabular"
                      />
                    </div>
                  )}
                </div>
              </div>

              {/* Notice Period & Rand Salary */}
              <div className="pt-4 border-t border-slate-200">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">
                  Availability & Remuneration (ZAR)
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Notice Period (Quick Select)
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {NOTICE_PERIOD_OPTIONS.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => setForm({ ...form, noticePeriod: opt })}
                          className={`px-2.5 py-2 text-xs font-medium rounded-lg border transition-colors text-left ${
                            form.noticePeriod === opt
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
                        Current Salary in Rand (R) & Frequency
                      </label>
                      <div className="flex gap-2">
                        <div className="relative flex-1">
                          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-mono-tabular text-slate-500">
                            R
                          </span>
                          <input
                            type="number"
                            min={0}
                            value={form.currentSalary || ''}
                            onChange={(e) =>
                              setForm({ ...form, currentSalary: Number(e.target.value) || 0 })
                            }
                            className="w-full pl-7 pr-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                          />
                        </div>
                        <select
                          value={form.salaryFrequency}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              salaryFrequency: e.target.value as SalaryFrequencyOption,
                            })
                          }
                          className="w-32 px-2.5 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg"
                        >
                          <option value="">Select...</option>
                          <option value="Per Month">Per Month (Perm)</option>
                          <option value="Per Hour">Per Hour (Contractor)</option>
                        </select>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Desired Compensation
                        </label>
                        <input
                          type="text"
                          placeholder="e.g. R 105k / mo"
                          value={form.desiredCompensation}
                          onChange={(e) =>
                            setForm({ ...form, desiredCompensation: e.target.value })
                          }
                          className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-lg"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Years Experience
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={70}
                          step={0.5}
                          value={form.yearsExperience}
                          onChange={(e) =>
                            setForm({ ...form, yearsExperience: Number(e.target.value) || 0 })
                          }
                          className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-lg font-mono-tabular"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Skills & Notes */}
              <div className="space-y-4 pt-4 border-t border-slate-200">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Skills (comma-separated, max 30)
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
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Internal Recruiter Notes
                  </label>
                  <textarea
                    rows={3}
                    value={form.recruiterNotes}
                    onChange={(e) => setForm({ ...form, recruiterNotes: e.target.value })}
                    placeholder="Screening notes, visa status, interview feedback..."
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: EXPERIENCE & AI ANONYMIZATION */}
          {activeTab === 'experience' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Executive Summary (Used in Formatted Resume)
                  </label>
                  <textarea
                    rows={3}
                    value={form.summary}
                    onChange={(e) => setForm({ ...form, summary: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Speculative Sales Pitch — Anonymized (Used in Candidate Summary for Leads)
                  </label>
                  <textarea
                    rows={3}
                    value={form.speculativePitch}
                    onChange={(e) => setForm({ ...form, speculativePitch: e.target.value })}
                    placeholder="Third-person anonymized pitch stripping candidate name and employer names..."
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-blue-50/20"
                  />
                </div>
              </div>

              <div className="space-y-3 pt-4 border-t border-slate-200">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Work History & Per-Employer Anonymized Summaries
                  </h3>
                  <button
                    type="button"
                    onClick={addWorkEntry}
                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Role
                  </button>
                </div>

                {form.workHistory.map((item, idx) => (
                  <div key={idx} className="p-4 border border-slate-200 rounded-lg space-y-3 bg-slate-50/50">
                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                      <input
                        type="text"
                        placeholder="Role Title"
                        value={item.role}
                        onChange={(e) => updateWorkEntry(idx, { role: e.target.value })}
                        className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                      />
                      <input
                        type="text"
                        placeholder="Company (Redacted in Summary)"
                        value={item.company}
                        onChange={(e) => updateWorkEntry(idx, { company: e.target.value })}
                        className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                      />
                      <input
                        type="text"
                        placeholder="Employer Industry"
                        value={item.industry}
                        onChange={(e) => updateWorkEntry(idx, { industry: e.target.value })}
                        className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                      />
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          placeholder="2021 – Present"
                          value={item.period}
                          onChange={(e) => updateWorkEntry(idx, { period: e.target.value })}
                          className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md font-mono-tabular"
                        />
                        <button
                          type="button"
                          onClick={() => removeWorkEntry(idx)}
                          aria-label="Remove role"
                          className="p-1.5 text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-500 mb-1">
                        Full Highlights (Formatted Resume)
                      </label>
                      <textarea
                        rows={2}
                        placeholder="Key achievements and responsibilities (one per line)"
                        value={item.highlights}
                        onChange={(e) => updateWorkEntry(idx, { highlights: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-blue-700 mb-1">
                        AI Anonymized Experience Summary (No company or personal identifiers)
                      </label>
                      <textarea
                        rows={2}
                        placeholder="Discreet sector-based summary removing company & personal names..."
                        value={item.anonymizedSummary}
                        onChange={(e) => updateWorkEntry(idx, { anonymizedSummary: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-blue-200 rounded-md"
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-3 pt-4 border-t border-slate-200">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900">Education</h3>
                  <button
                    type="button"
                    onClick={addEducationEntry}
                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Education
                  </button>
                </div>
                {form.education.map((edu, idx) => (
                  <div key={idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                    <input
                      type="text"
                      placeholder="Institution"
                      value={edu.institution}
                      onChange={(e) => updateEducationEntry(idx, { institution: e.target.value })}
                      className="sm:col-span-5 px-2.5 py-1.5 text-xs border border-slate-200 rounded-md"
                    />
                    <input
                      type="text"
                      placeholder="Degree / Field"
                      value={edu.degree}
                      onChange={(e) => updateEducationEntry(idx, { degree: e.target.value })}
                      className="sm:col-span-5 px-2.5 py-1.5 text-xs border border-slate-200 rounded-md"
                    />
                    <div className="sm:col-span-2 flex items-center gap-1">
                      <input
                        type="text"
                        placeholder="Year"
                        value={edu.year}
                        onChange={(e) => updateEducationEntry(idx, { year: e.target.value })}
                        className="w-full px-2 py-1.5 text-xs border border-slate-200 rounded-md font-mono-tabular"
                      />
                      <button
                        type="button"
                        onClick={() => removeEducationEntry(idx)}
                        aria-label="Remove education"
                        className="p-1 text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 3: LABELED ATTACHMENTS & GENERATED DOCUMENTS */}
          {activeTab === 'documents' && (
            <div className="space-y-5">
              {!candidate ? (
                <div className="p-6 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600">
                  Save this candidate first, then you can upload labeled attachments (Original CV, ID, Passport, Formatted CV, Candidate Summary) and generate documents.
                </div>
              ) : (
                <>
                  {/* Labeled Qualification Attachments Manager */}
                  <div className="border border-slate-200 rounded-xl p-4 bg-white space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h4 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                          <Paperclip className="w-4 h-4 text-blue-700" />
                          Candidate Attachments
                        </h4>
                        <p className="text-xs text-slate-500">
                          Upload and label files ("Original CV", "ID", "Passport", "Formatted CV", "Candidate Summary") to fulfill qualification checklist items.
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
                          handleUploadLabeledAttachment(selectedAttachmentLabel, file);
                        }
                        e.target.value = '';
                      }}
                    />

                    <div className="flex flex-wrap items-center gap-2 p-3 bg-slate-50 border border-slate-200 rounded-lg">
                      <select
                        aria-label="Attachment label"
                        value={selectedAttachmentLabel}
                        onChange={(e) =>
                          setSelectedAttachmentLabel(e.target.value as CandidateAttachmentLabel)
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
                        Upload "{selectedAttachmentLabel}" File
                      </button>
                      <span className="text-[11px] text-slate-500 ml-auto">
                        PDF, DOCX, TXT, or Image (max 12 MB)
                      </span>
                    </div>

                    {(form.attachments || []).length === 0 ? (
                      <p className="text-xs text-slate-500 py-2">
                        No attachments uploaded yet. Upload Original CV and ID/Passport, then generate Formatted Resume &amp; Candidate Summary below or in Document Studio.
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
                                <span className="text-slate-300" aria-hidden="true">·</span>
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
                                  onClick={() => handleDownloadAttachment(att)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap"
                                >
                                  <Download className="w-3 h-3" />
                                  {downloadingAttachmentId === att.id ? 'Loading...' : 'Download'}
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={uploadingAttachment}
                                onClick={() => handleDeleteAttachment(att)}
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
                    Generate Formatted Resume and Candidate Summary documents directly from the database record or in Document Studio. Live Jobs attach the <strong>Formatted Resume</strong>; Leads attach the anonymized <strong>Candidate Summary</strong>.
                  </p>

                  {(
                    [
                      {
                        slot: 'formatted_resume' as CandidateDocumentSlot,
                        title: '1. Formatted Resume (PDF)',
                        subtitle: 'Attached automatically when submitting to Live Jobs',
                        docRef: form.formattedResumeDoc,
                        inputRef: resumeFileRef,
                      },
                      {
                        slot: 'candidate_summary' as CandidateDocumentSlot,
                        title: '2. Candidate Summary (PDF)',
                        subtitle: 'Discreet anonymized sales summary attached when submitting to Leads',
                        docRef: form.candidateSummaryDoc,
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
                          if (file) handleUploadPdfSlot(item.slot, file, false);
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
                              onClick={() => handleViewOrDownloadPdf(item.slot, item.docRef)}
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
                              onClick={() => handleDeletePdfSlot(item.slot)}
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
                            onClick={() => handleUploadPdfSlot(item.slot, null, true)}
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

          {/* TAB 4: CANDIDATE SUBMISSION HISTORY */}
          {activeTab === 'submissions' && (
            <div className="space-y-4">
              {candidateSubmissions.length === 0 ? (
                <div className="p-8 text-center border border-slate-200 rounded-xl bg-slate-50/50">
                  <p className="text-sm font-medium text-slate-900">No submissions recorded yet</p>
                  <p className="text-xs text-slate-500 mt-1">
                    Open a Job Requisition to match and submit {candidate?.fullName || 'this candidate'} to a Live Job or Lead.
                  </p>
                </div>
              ) : (
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                        <th className="py-2.5 px-3">Job & Client</th>
                        <th className="py-2.5 px-3">Type & Attached Doc</th>
                        <th className="py-2.5 px-3">Submitted</th>
                        <th className="py-2.5 px-3">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {candidateSubmissions.map((sub) => (
                        <tr key={sub.id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-3">
                            <div className="font-semibold text-slate-900">{sub.jobTitle}</div>
                            <div className="text-slate-500">{sub.clientName}</div>
                          </td>
                          <td className="py-3 px-3">
                            <div className="font-medium text-slate-800">{sub.jobType}</div>
                            <div className="text-slate-500 truncate max-w-[190px]">
                              {sub.attachedDocType === 'candidate_summary'
                                ? 'Candidate Summary'
                                : 'Formatted Resume'}
                              {sub.attachedDocName ? ` · ${sub.attachedDocName}` : ''}
                            </div>
                          </td>
                          <td className="py-3 px-3 font-mono-tabular text-slate-500">
                            {formatDate(sub.submittedAt)}
                          </td>
                          <td className="py-3 px-3">
                            <select
                              value={sub.status}
                              onChange={(e) =>
                                updateSubmissionStatus(sub.id, e.target.value as SubmissionStatus)
                              }
                              className="px-2 py-1 text-xs border border-slate-200 rounded bg-white"
                            >
                              {SUBMISSION_STATUSES.map((st) => (
                                <option key={st} value={st}>
                                  {st}
                                </option>
                              ))}
                            </select>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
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
                onClick={handleDelete}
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
