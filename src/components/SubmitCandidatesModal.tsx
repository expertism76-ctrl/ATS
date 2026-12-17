import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  FileText,
  Loader2,
  Mail,
  Send,
  ShieldAlert,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { auth } from '../firebase';
import { parseApiJsonResponse } from '../utils/http';
import {
  evaluateCandidateQualification,
  SUBMISSION_LOCK_TOOLTIP,
} from '../utils/candidateQualification';
import {
  DEFAULT_EMAIL_TEMPLATES,
  fetchCandidateEducation,
  fetchCandidateExperience,
  submitCandidatesToJob,
  updateCandidateDocumentSlot,
} from '../services/firestoreService';
import type {
  Candidate,
  CandidateDocRef,
  CandidateDocumentSlot,
  Client,
  ClientContact,
  EmailTemplate,
  Job,
} from '../types';

interface SubmitCandidatesModalProps {
  ownerId: string;
  job: Job;
  client: Client | null;
  contacts: ClientContact[];
  candidates: Candidate[];
  emailTemplates: EmailTemplate[];
  onClose: () => void;
  onSubmitted: () => void;
}

function formatRandSalary(amount: number, freq: string): string {
  if (!amount || amount <= 0) return 'On request';
  const r = `R ${new Intl.NumberFormat('en-ZA').format(Math.round(amount))}`;
  return freq ? `${r} ${freq}` : r;
}

function interpolateTemplate(
  raw: string,
  params: {
    candidate: Candidate;
    job: Job;
    clientName: string;
    contactName?: string;
    attachedDocName: string;
    isLead: boolean;
  }
): string {
  const { candidate, job, clientName, contactName, attachedDocName, isLead } = params;
  const candidateDisplayName = isLead
    ? `Candidate ${candidate.legacy_code}`
    : candidate.full_name;

  const replacements: Record<string, string> = {
    '{{candidateName}}': candidateDisplayName,
    '{{candidateNumber}}': candidate.legacy_code || 'EXP-REF',
    '{{currentTitle}}': candidate.current_job_title || 'Specialist',
    '{{jobTitle}}': job.title,
    '{{companyName}}': clientName,
    '{{contactName}}': contactName || 'Hiring Team',
    '{{noticePeriod}}': candidate.notice_period || 'To be confirmed',
    '{{salaryDisplay}}': formatRandSalary(
      candidate.current_salary,
      candidate.salary_frequency || ''
    ),
    '{{skillsSummary}}':
      (candidate.skill_set || []).slice(0, 8).join(', ') || 'See attached profile',
    '{{speculativePitch}}':
      candidate.speculative_pitch || candidate.candidate_summary || 'Experienced specialist',
    '{{attachedDocName}}': attachedDocName || 'Attached PDF',
  };

  let out = raw;
  for (const [token, val] of Object.entries(replacements)) {
    out = out.replaceAll(token, val);
  }
  return out;
}

export const SubmitCandidatesModal: React.FC<SubmitCandidatesModalProps> = ({
  ownerId,
  job,
  client,
  contacts,
  candidates,
  emailTemplates,
  onClose,
  onSubmitted,
}) => {
  const isLeadJob = job.job_type === 'Lead';
  const requiredSlot: CandidateDocumentSlot = isLeadJob
    ? 'candidate_summary'
    : 'formatted_resume';
  const requiredSlotLabel = isLeadJob ? 'Candidate Summary' : 'Formatted Resume';
  const clientName = client?.company_name || 'Client';

  const clientContacts = useMemo(
    () =>
      contacts
        .filter((c) => c.client_id === job.client_id)
        .sort(
          (a, b) =>
            Number(b.id === job.hiring_manager_id) - Number(a.id === job.hiring_manager_id) ||
            Number(b.is_primary_contact) - Number(a.is_primary_contact) ||
            a.full_name.localeCompare(b.full_name)
        ),
    [contacts, job.client_id, job.hiring_manager_id]
  );

  const initialContact =
    clientContacts.find((c) => c.id === job.hiring_manager_id && c.email) ||
    clientContacts.find((c) => c.is_primary_contact && c.email) ||
    clientContacts.find((c) => c.email) ||
    clientContacts[0] ||
    null;

  const availableTemplates = useMemo(() => {
    const matching = emailTemplates.filter((t) => t.targetJobType === job.job_type);
    if (matching.length > 0) return matching;
    const fallbackDefault = DEFAULT_EMAIL_TEMPLATES.find(
      (t) => t.targetJobType === job.job_type
    );
    return fallbackDefault
      ? [
          {
            id: `builtin-${job.job_type === 'Lead' ? 'lead' : 'live'}`,
            ownerId,
            ...fallbackDefault,
            createdAt: null,
            updatedAt: null,
          },
        ]
      : [];
  }, [emailTemplates, job.job_type, ownerId]);

  const defaultTemplate =
    availableTemplates.find((t) => t.isDefault) || availableTemplates[0];

  const [selectedTemplateId, setSelectedTemplateId] = useState(defaultTemplate?.id || '');
  const [selectedContactId, setSelectedContactId] = useState(initialContact?.id || '');
  const [recipientEmail, setRecipientEmail] = useState(initialContact?.email || '');

  const activeContact = clientContacts.find((c) => c.id === selectedContactId) || null;
  const activeContactName = activeContact?.full_name || 'Hiring Team';

  const primaryCandidate = candidates[0];
  const getDocRef = (c: Candidate): CandidateDocRef | undefined =>
    isLeadJob ? c.candidate_summary_doc : c.formatted_resume_doc;

  const [subjectDraft, setSubjectDraft] = useState(() =>
    defaultTemplate && primaryCandidate
      ? candidates.length === 1
        ? interpolateTemplate(defaultTemplate.subject, {
            candidate: primaryCandidate,
            job,
            clientName,
            contactName: initialContact?.full_name,
            attachedDocName:
              getDocRef(primaryCandidate)?.fileName || `${requiredSlotLabel}.pdf`,
            isLead: isLeadJob,
          })
        : `${
            isLeadJob ? 'Speculative Candidate Summaries' : 'Shortlist Submission'
          }: ${candidates.length} candidates for ${job.title} — ${clientName}`
      : `Submission for ${job.title}`
  );

  const [bodyDraft, setBodyDraft] = useState(() => {
    if (!defaultTemplate || !primaryCandidate) return '';
    if (candidates.length === 1) {
      return interpolateTemplate(defaultTemplate.body, {
        candidate: primaryCandidate,
        job,
        clientName,
        contactName: initialContact?.full_name,
        attachedDocName: getDocRef(primaryCandidate)?.fileName || `${requiredSlotLabel}.pdf`,
        isLead: isLeadJob,
      });
    }
    return defaultTemplate.body;
  });

  const [generatingId, setGeneratingId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submittedDone, setSubmittedDone] = useState(false);
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const uploadRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const applyTemplate = (tplId: string, overrideContactName?: string) => {
    setSelectedTemplateId(tplId);
    const tpl = availableTemplates.find((t) => t.id === tplId);
    if (!tpl || !primaryCandidate) return;
    if (candidates.length === 1) {
      setSubjectDraft(
        interpolateTemplate(tpl.subject, {
          candidate: primaryCandidate,
          job,
          clientName,
          contactName: overrideContactName ?? activeContactName,
          attachedDocName: getDocRef(primaryCandidate)?.fileName || `${requiredSlotLabel}.pdf`,
          isLead: isLeadJob,
        })
      );
      setBodyDraft(
        interpolateTemplate(tpl.body, {
          candidate: primaryCandidate,
          job,
          clientName,
          contactName: overrideContactName ?? activeContactName,
          attachedDocName: getDocRef(primaryCandidate)?.fileName || `${requiredSlotLabel}.pdf`,
          isLead: isLeadJob,
        })
      );
    } else {
      setSubjectDraft(
        `${
          isLeadJob ? 'Speculative Candidate Summaries' : 'Shortlist Submission'
        }: ${candidates.length} candidates for ${job.title}`
      );
      setBodyDraft(tpl.body);
    }
  };

  const handleUploadOrGenerateForCandidate = async (
    candidate: Candidate,
    file?: File | null,
    autoGenerate = false
  ) => {
    setGeneratingId(candidate.id);
    setError(null);
    try {
      const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
      let res: Response;
      let experienceCount: number | undefined;

      if (autoGenerate) {
        const [expRows, eduRows] = await Promise.all([
          fetchCandidateExperience(ownerId, candidate.id),
          fetchCandidateEducation(ownerId, candidate.id),
        ]);
        experienceCount = expRows.length;

        const workHistory = expRows.map((e) => ({
          company: e.company,
          role: e.job_title,
          period: `${e.start_date}${e.is_current ? ' – Present' : e.end_date ? ` – ${e.end_date}` : ''}`,
          industry: e.industry || '',
          highlights: e.summary,
          anonymizedSummary: e.anonymized_summary || e.summary,
        }));
        const education = eduRows.map((e) => ({
          institution: e.institution,
          degree: [e.degree, e.major].filter(Boolean).join(' · '),
          year: e.currently_pursuing ? 'In Progress' : e.end_date || e.start_date,
        }));

        const payloadCandidate = {
          ...candidate,
          candidateNumber: candidate.legacy_code,
          fullName: candidate.full_name,
          currentTitle: candidate.current_job_title,
          location: candidate.current_location || candidate.city,
          skills: candidate.skill_set,
          summary: candidate.candidate_summary,
          noticePeriod: candidate.notice_period,
          currentSalary: candidate.current_salary,
          expectedSalary: candidate.expected_salary,
          salaryFrequency: candidate.salary_frequency || '',
          workHistory,
          education,
        };

        res = await fetch(`/api/candidates/${candidate.id}/documents/${requiredSlot}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
          },
          body: JSON.stringify({
            autoGenerate: true,
            candidate: payloadCandidate,
            customization: {
              targetRole: job.title,
              targetCompany: clientName,
              useAnonymizedWorkHistory: isLeadJob,
              includeContactDetails: !isLeadJob,
            },
          }),
        });
      } else if (file) {
        const fd = new FormData();
        fd.append('file', file);
        res = await fetch(`/api/candidates/${candidate.id}/documents/${requiredSlot}`, {
          method: 'POST',
          headers: idToken ? { Authorization: `Bearer ${idToken}` } : undefined,
          body: fd,
        });
      } else {
        return;
      }

      const data = await parseApiJsonResponse<CandidateDocRef & { error?: string }>(
        res,
        'Failed to prepare candidate PDF'
      );
      if (data.error) {
        throw new Error(data.error);
      }

      await updateCandidateDocumentSlot({
        ownerId,
        candidate,
        slot: requiredSlot,
        docRef: {
          fileName: data.fileName,
          url: data.url,
          sizeBytes: data.sizeBytes,
          uploadedAt: data.uploadedAt,
        },
        systemGenerated: autoGenerate,
        experienceCount,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to attach PDF.');
    } finally {
      setGeneratingId(null);
    }
  };

  const unqualifiedCandidates = candidates.filter(
    (c) =>
      c.candidate_type !== 'Qualified' &&
      !c.qualified &&
      !evaluateCandidateQualification(c, 0).allQualified
  );
  const missingCandidates = candidates.filter((c) => !getDocRef(c)?.fileName);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (unqualifiedCandidates.length > 0) {
      setError(SUBMISSION_LOCK_TOOLTIP);
      return;
    }
    if (missingCandidates.length > 0) {
      setError(
        `${missingCandidates.length} candidate(s) still need their ${requiredSlotLabel} PDF attached. Upload or click Auto-Generate PDF next to each missing candidate.`
      );
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const items = candidates.map((cand) => {
        const docRef = getDocRef(cand);
        const resolvedSubject =
          candidates.length === 1
            ? subjectDraft
            : interpolateTemplate(subjectDraft, {
                candidate: cand,
                job,
                clientName,
                contactName: activeContactName,
                attachedDocName: docRef?.fileName || `${requiredSlotLabel}.pdf`,
                isLead: isLeadJob,
              });
        const resolvedBody =
          candidates.length === 1
            ? bodyDraft
            : interpolateTemplate(bodyDraft, {
                candidate: cand,
                job,
                clientName,
                contactName: activeContactName,
                attachedDocName: docRef?.fileName || `${requiredSlotLabel}.pdf`,
                isLead: isLeadJob,
              });
        return {
          candidate: cand,
          attachedDocType: requiredSlot,
          attachedDocName: docRef?.fileName || `${requiredSlotLabel}.pdf`,
          attachedDocUrl: docRef?.url || '',
          emailSubject: resolvedSubject,
          emailBody: resolvedBody,
        };
      });

      const experienceCountByCandidateId: Record<string, number> = {};
      for (const c of candidates) {
        if (c.candidate_type === 'Qualified' || c.qualified) {
          experienceCountByCandidateId[c.id] = 1;
        }
      }

      await submitCandidatesToJob({
        ownerId,
        job,
        clientName,
        recipientEmail,
        emailTemplateId: selectedTemplateId,
        items,
        experienceCountByCandidateId,
      });
      setSubmittedDone(true);
      onSubmitted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Submission failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyEmail = async () => {
    await navigator.clipboard.writeText(`Subject: ${subjectDraft}\n\n${bodyDraft}`);
    setCopiedEmail(true);
    setTimeout(() => setCopiedEmail(false), 2000);
  };

  const handleDownloadAttachedPdf = async (candidate: Candidate) => {
    const docRef = getDocRef(candidate);
    if (!docRef?.url) return;
    const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
    const res = await fetch(docRef.url, {
      headers: idToken ? { Authorization: `Bearer ${idToken}` } : undefined,
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = docRef.fileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };

  const mailtoHref = `mailto:${encodeURIComponent(recipientEmail)}?subject=${encodeURIComponent(
    subjectDraft
  )}&body=${encodeURIComponent(bodyDraft)}`;

  return (
    <div className="fixed inset-0 z-[60] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Submit{' '}
              {candidates.length === 1
                ? primaryCandidate.full_name
                : `${candidates.length} Candidates`}{' '}
              to {job.title}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {clientName} · {job.job_type} · Required Attachment:{' '}
              <span className="font-semibold text-blue-700">{requiredSlotLabel} (PDF)</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-5">
          {submittedDone ? (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-emerald-900">
                    Recorded {candidates.length} candidate application
                    {candidates.length > 1 ? 's' : ''} as Submitted
                  </p>
                  <p className="text-xs text-emerald-800 mt-0.5">
                    Candidate stage updated to Submitted and relational Application record linked to{' '}
                    {job.title}.
                  </p>
                </div>
              </div>

              <div className="p-4 border border-slate-200 rounded-xl space-y-3 bg-slate-50/70">
                <p className="text-xs font-semibold text-slate-900">
                  Send Email &amp; Attached {requiredSlotLabel} PDF(s)
                </p>
                <div className="flex flex-wrap items-center gap-2.5">
                  <a
                    href={mailtoHref}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
                  >
                    <Mail className="w-3.5 h-3.5" />
                    Open in Email App
                  </a>
                  <button
                    type="button"
                    onClick={handleCopyEmail}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-900 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {copiedEmail ? 'Copied Email Text' : 'Copy Subject & Body'}
                  </button>
                </div>

                <div className="space-y-1.5 pt-2 border-t border-slate-200">
                  {candidates.map((cand) => {
                    const docRef = getDocRef(cand);
                    return (
                      <div key={cand.id} className="flex items-center justify-between text-xs">
                        <span className="text-slate-700">
                          {isLeadJob ? cand.legacy_code : cand.full_name} —{' '}
                          {docRef?.fileName || 'Attached PDF'}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleDownloadAttachedPdf(cand)}
                          className="text-blue-700 hover:text-blue-800 font-medium whitespace-nowrap"
                        >
                          Download PDF
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            <>
              {unqualifiedCandidates.length > 0 && (
                <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 flex items-start gap-2.5 text-xs text-red-900">
                  <ShieldAlert className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">
                      Submission locked for{' '}
                      {unqualifiedCandidates.map((c) => c.full_name).join(', ')}
                    </p>
                    <p className="text-red-800 mt-0.5">{SUBMISSION_LOCK_TOOLTIP}</p>
                  </div>
                </div>
              )}

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-slate-900">
                    Attached {requiredSlotLabel} Document ({job.job_type} Rule)
                  </label>
                  <span className="text-[11px] text-slate-500">
                    {isLeadJob
                      ? 'Lead jobs attach Candidate Summary'
                      : 'Live Jobs attach Formatted Resume'}
                  </span>
                </div>
                <div className="space-y-2">
                  {candidates.map((cand) => {
                    const docRef = getDocRef(cand);
                    const hasDoc = Boolean(docRef?.fileName);
                    return (
                      <div
                        key={cand.id}
                        className={`p-3 rounded-lg border flex flex-wrap items-center justify-between gap-3 ${
                          hasDoc
                            ? 'border-slate-200 bg-slate-50/70'
                            : 'border-amber-300 bg-amber-50/40'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900">
                            {cand.full_name}{' '}
                            <span className="font-mono-tabular font-normal text-slate-500">
                              ({cand.legacy_code})
                            </span>
                          </div>
                          {hasDoc && docRef ? (
                            <div className="text-[11px] text-emerald-700 flex items-center gap-1 mt-0.5">
                              <FileText className="w-3 h-3" />
                              <span className="truncate max-w-[300px]">
                                {requiredSlotLabel}: {docRef.fileName}
                              </span>
                            </div>
                          ) : (
                            <div className="text-[11px] text-amber-800 mt-0.5">
                              Missing {requiredSlotLabel} PDF — upload or auto-generate before
                              submitting
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <input
                            ref={(el) => {
                              uploadRefs.current[cand.id] = el;
                            }}
                            type="file"
                            accept=".pdf,application/pdf"
                            className="hidden"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) {
                                void handleUploadOrGenerateForCandidate(cand, file, false);
                              }
                              e.target.value = '';
                            }}
                          />
                          <button
                            type="button"
                            disabled={generatingId === cand.id}
                            onClick={() => uploadRefs.current[cand.id]?.click()}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-50 whitespace-nowrap"
                          >
                            <Upload className="w-3 h-3" />
                            {hasDoc ? 'Replace PDF' : 'Upload PDF'}
                          </button>
                          {!hasDoc && (
                            <button
                              type="button"
                              disabled={generatingId === cand.id}
                              onClick={() =>
                                void handleUploadOrGenerateForCandidate(cand, null, true)
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-blue-700 bg-blue-50 rounded hover:bg-blue-100 whitespace-nowrap"
                            >
                              {generatingId === cand.id ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Sparkles className="w-3 h-3" />
                              )}
                              Auto-Generate PDF
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-slate-200">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Predetermined Template ({job.job_type})
                  </label>
                  <select
                    value={selectedTemplateId}
                    onChange={(e) => applyTemplate(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
                  >
                    {availableTemplates.map((tpl) => (
                      <option key={tpl.id} value={tpl.id}>
                        {tpl.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Client Recipient Contact &amp; Email
                  </label>
                  {clientContacts.length > 0 && (
                    <select
                      value={selectedContactId}
                      onChange={(e) => {
                        const cId = e.target.value;
                        setSelectedContactId(cId);
                        const chosen = clientContacts.find((c) => c.id === cId);
                        if (chosen) {
                          if (chosen.email) setRecipientEmail(chosen.email);
                          applyTemplate(selectedTemplateId, chosen.full_name);
                        }
                      }}
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg mb-2"
                    >
                      <option value="">Custom recipient...</option>
                      {clientContacts.map((cnt) => (
                        <option key={cnt.id} value={cnt.id}>
                          {cnt.full_name}
                          {cnt.job_title ? ` · ${cnt.job_title}` : ''}
                          {cnt.email ? ` (${cnt.email})` : ''}
                        </option>
                      ))}
                    </select>
                  )}
                  <input
                    type="email"
                    placeholder="hiring.manager@company.co.za"
                    value={recipientEmail}
                    onChange={(e) => setRecipientEmail(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Email Subject *
                </label>
                <input
                  type="text"
                  required
                  value={subjectDraft}
                  onChange={(e) => setSubjectDraft(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Email Message Body *
                </label>
                <textarea
                  rows={8}
                  required
                  value={bodyDraft}
                  onChange={(e) => setBodyDraft(e.target.value)}
                  className="w-full px-3 py-2 text-xs leading-relaxed border border-slate-200 rounded-lg font-mono"
                />
                {candidates.length > 1 && (
                  <p className="text-[11px] text-slate-500 mt-1">
                    Multi-candidate batch: placeholders like {'{{candidateName}}'} and{' '}
                    {'{{attachedDocName}}'} personalize automatically per application record.
                  </p>
                )}
              </div>

              {error && (
                <div className="flex items-start gap-2 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}
            </>
          )}

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg whitespace-nowrap"
            >
              {submittedDone ? 'Done' : 'Cancel'}
            </button>
            {!submittedDone && (
              <button
                type="submit"
                disabled={
                  submitting ||
                  missingCandidates.length > 0 ||
                  unqualifiedCandidates.length > 0
                }
                title={unqualifiedCandidates.length > 0 ? SUBMISSION_LOCK_TOOLTIP : undefined}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Submitting...
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    Submit {candidates.length} Candidate{candidates.length > 1 ? 's' : ''}
                  </>
                )}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
