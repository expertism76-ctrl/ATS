import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  Loader2,
  Printer,
  RotateCcw,
  Sparkles,
  Upload,
} from 'lucide-react';
import { auth } from '../firebase';
import { parseApiJsonResponse } from '../utils/http';
import {
  logActivity,
  updateCandidateDocumentSlot,
  updateCandidateRecord,
} from '../services/firestoreService';
import type {
  Candidate,
  CandidateDocRef,
  CandidateDocumentSlot,
  Job,
} from '../types';

interface ResumeStudioProps {
  ownerId: string;
  candidates: Candidate[];
  jobs: Job[];
  selectedCandidateId: string;
  initialDocType?: CandidateDocumentSlot;
  onSelectCandidate: (id: string) => void;
}

type ResumeTemplate = 'executive' | 'classic';

function escapeHtml(str: string): string {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatRandSalary(amount: number, freq: string): string {
  if (!amount || amount <= 0) return '';
  const r = `R ${new Intl.NumberFormat('en-ZA').format(Math.round(amount))}`;
  return freq ? `${r} ${freq}` : r;
}

export const ResumeStudio: React.FC<ResumeStudioProps> = ({
  ownerId,
  candidates,
  jobs,
  selectedCandidateId,
  initialDocType = 'formatted_resume',
  onSelectCandidate,
}) => {
  const candidate =
    candidates.find((c) => c.id === selectedCandidateId) || candidates[0] || null;

  const [docType, setDocType] = useState<CandidateDocumentSlot>(initialDocType);
  const [template, setTemplate] = useState<ResumeTemplate>('executive');

  // Customizable document toggles
  const [includeAgencyHeader, setIncludeAgencyHeader] = useState(true);
  const [includeContactDetails, setIncludeContactDetails] = useState(true);
  const [includeLocation, setIncludeLocation] = useState(true);
  const [includeIdAndCitizenship, setIncludeIdAndCitizenship] = useState(true);
  const [includeSalaryAndNotice, setIncludeSalaryAndNotice] = useState(true);
  const [useAnonymizedWorkHistory, setUseAnonymizedWorkHistory] = useState(false);
  const [includeEducation, setIncludeEducation] = useState(true);
  const [includeRecruiterNotes, setIncludeRecruiterNotes] = useState(false);

  const [targetRole, setTargetRole] = useState('');
  const [targetCompany, setTargetCompany] = useState('');
  const [customTagline, setCustomTagline] = useState('');
  const [workingIntro, setWorkingIntro] = useState('');
  const [workingWorkTexts, setWorkingWorkTexts] = useState<string[]>([]);

  const [isPolishing, setIsPolishing] = useState(false);
  const [isExportingDocx, setIsExportingDocx] = useState(false);
  const [isGeneratingPdfSlot, setIsGeneratingPdfSlot] = useState(false);
  const [hasEdits, setHasEdits] = useState(false);
  const [savingCopy, setSavingCopy] = useState(false);
  const [copiedMd, setCopiedMd] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const uploadPdfRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setDocType(initialDocType);
  }, [initialDocType]);

  const isSummaryMode = docType === 'candidate_summary';

  useEffect(() => {
    if (!candidate) return;
    setCustomTagline(candidate.currentTitle || '');
    if (isSummaryMode) {
      setWorkingIntro(candidate.speculativePitch || candidate.summary || '');
      setWorkingWorkTexts(
        candidate.workHistory.map((w) => w.anonymizedSummary || w.highlights || '')
      );
      setUseAnonymizedWorkHistory(true);
      setIncludeContactDetails(false);
    } else {
      setWorkingIntro(candidate.summary || '');
      setWorkingWorkTexts(candidate.workHistory.map((w) => w.highlights || ''));
      setUseAnonymizedWorkHistory(false);
      setIncludeContactDetails(true);
    }
    setHasEdits(false);
    setError(null);
    setStatusMessage(null);

    const linkedJob = jobs.find((j) => j.id === candidate.assignedJobId);
    setTargetRole(linkedJob?.title || '');
    setTargetCompany(linkedJob?.clientName || candidate.assignedClientName || '');
  }, [candidate?.id, docType]);

  if (!candidate) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
        <div className="mx-auto w-11 h-11 rounded-lg bg-slate-100 flex items-center justify-center text-slate-600 mb-3">
          <FileText className="w-5 h-5" />
        </div>
        <h3 className="text-base font-semibold text-slate-900">No candidates available to format</h3>
        <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
          Upload a CV or add a candidate in the ATS first, then return here to build Formatted Resumes and Candidate Summaries.
        </p>
      </div>
    );
  }

  const refCode = candidate.candidateNumber || `EXP-${candidate.id.slice(-6).toUpperCase()}`;
  const displayName = isSummaryMode ? `Candidate Reference ${refCode}` : candidate.fullName;
  const anonymizedWork = isSummaryMode || useAnonymizedWorkHistory;

  const locationDisplay = isSummaryMode
    ? [candidate.city, candidate.state].filter(Boolean).join(', ') || candidate.location
    : [candidate.suburb, candidate.city, candidate.state].filter(Boolean).join(', ') ||
      candidate.location;

  const contactItems =
    isSummaryMode || !includeContactDetails
      ? [
          isSummaryMode ? 'Direct identity & employers redacted by Expertism' : '',
          includeLocation ? locationDisplay : '',
        ].filter(Boolean)
      : [
          includeLocation ? locationDisplay : '',
          candidate.email,
          candidate.whatsappPhone ? `WhatsApp: ${candidate.whatsappPhone}` : '',
          candidate.secondPhone ? `Alt: ${candidate.secondPhone}` : '',
          candidate.linkedinUrl,
          candidate.githubUrl,
          candidate.portfolioUrl,
        ].filter(Boolean);

  const currentSlotRef =
    docType === 'candidate_summary'
      ? candidate.candidateSummaryDoc
      : candidate.formattedResumeDoc;

  const buildPayloadCandidate = () => ({
    ...candidate,
    currentTitle: customTagline || candidate.currentTitle,
    summary: isSummaryMode ? candidate.summary : workingIntro,
    speculativePitch: isSummaryMode ? workingIntro : candidate.speculativePitch,
    workHistory: candidate.workHistory.map((w, idx) => ({
      ...w,
      highlights: anonymizedWork ? w.highlights : workingWorkTexts[idx] ?? w.highlights,
      anonymizedSummary: anonymizedWork
        ? workingWorkTexts[idx] ?? w.anonymizedSummary
        : w.anonymizedSummary,
    })),
  });

  const buildCustomization = () => ({
    templateStyle: template,
    includeAgencyHeader,
    includeContactDetails: !isSummaryMode && includeContactDetails,
    includeLocation,
    includeIdAndCitizenship,
    includeSalaryAndNotice,
    useAnonymizedWorkHistory: anonymizedWork,
    includeEducation,
    includeRecruiterNotes,
    targetRole: targetRole.trim(),
    targetCompany: targetCompany.trim(),
    customIntro: workingIntro.trim(),
    customTagline: customTagline.trim(),
  });

  const handlePolishWithAi = async () => {
    setIsPolishing(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await fetch('/api/resume/polish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          candidate: buildPayloadCandidate(),
          targetRole: targetRole.trim() || undefined,
          targetCompany: targetCompany.trim() || undefined,
          mode: isSummaryMode ? 'speculative' : 'formal',
        }),
      });
      const data = await parseApiJsonResponse<{
        summary?: string;
        polishedHighlights?: string[];
        error?: string;
      }>(res, 'Failed to polish copy');
      if (data.error) {
        throw new Error(data.error);
      }
      if (data.summary) setWorkingIntro(data.summary);
      if (Array.isArray(data.polishedHighlights)) {
        setWorkingWorkTexts(
          candidate.workHistory.map((w, i) => data.polishedHighlights?.[i] ?? w.highlights)
        );
      }
      setHasEdits(true);
      setStatusMessage(
        isSummaryMode
          ? 'Polished discreet speculative copy with company & PII stripped.'
          : 'Polished executive summary and achievements.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to polish copy.');
    } finally {
      setIsPolishing(false);
    }
  };

  const handleRevertEdits = () => {
    setCustomTagline(candidate.currentTitle || '');
    setWorkingIntro(isSummaryMode ? candidate.speculativePitch || candidate.summary : candidate.summary);
    setWorkingWorkTexts(
      candidate.workHistory.map((w) =>
        isSummaryMode ? w.anonymizedSummary || w.highlights : w.highlights
      )
    );
    setHasEdits(false);
  };

  const handleSaveToProfile = async () => {
    setSavingCopy(true);
    setError(null);
    try {
      const updated = buildPayloadCandidate();
      await updateCandidateRecord(ownerId, candidate.id, {
        candidateNumber: updated.candidateNumber,
        fullName: updated.fullName,
        currentTitle: updated.currentTitle,
        email: updated.email,
        whatsappPhone: updated.whatsappPhone,
        secondPhone: updated.secondPhone,
        linkedinUrl: updated.linkedinUrl,
        githubUrl: updated.githubUrl,
        portfolioUrl: updated.portfolioUrl,
        suburb: updated.suburb,
        city: updated.city,
        state: updated.state,
        location: updated.location,
        citizenship: updated.citizenship,
        passportNumber: updated.passportNumber,
        idNumber: updated.idNumber,
        dateOfBirth: updated.dateOfBirth,
        noticePeriod: updated.noticePeriod,
        currentSalary: updated.currentSalary,
        salaryFrequency: updated.salaryFrequency,
        desiredCompensation: updated.desiredCompensation,
        yearsExperience: updated.yearsExperience,
        summary: updated.summary,
        speculativePitch: updated.speculativePitch,
        skills: updated.skills,
        workHistory: updated.workHistory,
        education: updated.education,
        certifications: updated.certifications,
        languages: updated.languages,
        sourceFileName: updated.sourceFileName,
        stage: updated.stage,
        assignedJobId: updated.assignedJobId,
        assignedClientName: updated.assignedClientName,
        recruiterNotes: updated.recruiterNotes,
        formattedResumeDoc: updated.formattedResumeDoc,
        candidateSummaryDoc: updated.candidateSummaryDoc,
      });
      setHasEdits(false);
      setStatusMessage('Saved edits back to candidate database record.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save changes.');
    } finally {
      setSavingCopy(false);
    }
  };

  const handleDownloadWordDoc = async () => {
    setIsExportingDocx(true);
    setError(null);
    setStatusMessage(null);
    try {
      const res = await fetch('/api/documents/generate-docx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          documentType: docType,
          candidate: buildPayloadCandidate(),
          customization: buildCustomization(),
        }),
      });
      if (!res.ok) {
        await parseApiJsonResponse<unknown>(res, 'Failed to generate Word document');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = isSummaryMode
        ? `${refCode}_Candidate_Summary.docx`
        : `${candidate.fullName.replace(/[^a-zA-Z0-9_-]+/g, '_')}_Formatted_Resume.docx`;
      link.click();
      URL.revokeObjectURL(url);

      await logActivity({
        ownerId,
        entityType: 'Candidate',
        entityId: candidate.id,
        entityName: candidate.fullName,
        actionType: 'Word Doc Exported',
        summary: `Downloaded ${isSummaryMode ? 'Candidate Summary' : 'Formatted Resume'} Word (.docx) for ${candidate.fullName}`,
      });
      setStatusMessage('Downloaded Word (.docx) document. Edit as needed and upload final PDF below.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Word export failed.');
    } finally {
      setIsExportingDocx(false);
    }
  };

  const handleUploadOrAutoSavePdf = async (file?: File | null, autoGenerate = false) => {
    setIsGeneratingPdfSlot(true);
    setError(null);
    setStatusMessage(null);
    try {
      const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
      let res: Response;

      if (autoGenerate) {
        res = await fetch(`/api/candidates/${candidate.id}/documents/${docType}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
          },
          body: JSON.stringify({
            autoGenerate: true,
            candidate: buildPayloadCandidate(),
            customization: buildCustomization(),
          }),
        });
      } else if (file) {
        const fd = new FormData();
        fd.append('file', file);
        res = await fetch(`/api/candidates/${candidate.id}/documents/${docType}`, {
          method: 'POST',
          headers: idToken ? { Authorization: `Bearer ${idToken}` } : undefined,
          body: fd,
        });
      } else {
        return;
      }

      const data = await parseApiJsonResponse<CandidateDocRef & { error?: string }>(
        res,
        'Failed to save PDF to candidate record'
      );
      if (data.error) {
        throw new Error(data.error);
      }

      await updateCandidateDocumentSlot({
        ownerId,
        candidateId: candidate.id,
        candidateName: candidate.fullName,
        slot: docType,
        docRef: {
          fileName: data.fileName,
          url: data.url,
          sizeBytes: data.sizeBytes,
          uploadedAt: data.uploadedAt,
        },
      });
      setStatusMessage(
        `Saved "${data.fileName}" to candidate's ${
          isSummaryMode ? 'Candidate Summary' : 'Formatted Resume'
        } PDF slot.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to store PDF.');
    } finally {
      setIsGeneratingPdfSlot(false);
    }
  };

  const handlePrintPdf = async () => {
    window.print();
    await logActivity({
      ownerId,
      entityType: 'Candidate',
      entityId: candidate.id,
      entityName: candidate.fullName,
      actionType: 'Resume Generated',
      summary: `Printed ${isSummaryMode ? 'Candidate Summary' : 'Formatted Resume'} for ${candidate.fullName}`,
    });
  };

  const handleCopyMarkdown = async () => {
    const mdLines = [
      includeAgencyHeader
        ? `**Expertism · ${isSummaryMode ? 'Candidate Summary' : 'Formatted Resume'} (${refCode})**`
        : '',
      `# ${displayName}`,
      customTagline ? `**${customTagline}**` : '',
      contactItems.join(' · '),
      '',
      workingIntro
        ? `## ${isSummaryMode ? 'Speculative Overview' : 'Executive Summary'}\n${workingIntro}\n`
        : '',
      candidate.skills.length ? `## Core Competencies\n${candidate.skills.join(' · ')}\n` : '',
      candidate.workHistory.length
        ? `## ${anonymizedWork ? 'Anonymized Career History' : 'Professional Experience'}\n${candidate.workHistory
            .map((w, idx) => {
              const org = anonymizedWork
                ? `${w.industry || 'Confidential Sector'} Employer`
                : w.company;
              const bullets = (workingWorkTexts[idx] ?? '')
                .split('\n')
                .map((l) => l.replace(/^[•\-*]\s*/, '').trim())
                .filter(Boolean)
                .map((l) => `- ${l}`)
                .join('\n');
              return `### ${w.role} — ${org} (${w.period})\n${bullets}`;
            })
            .join('\n\n')}\n`
        : '',
    ]
      .filter((line) => line !== undefined)
      .join('\n');

    await navigator.clipboard.writeText(mdLines.trim());
    setCopiedMd(true);
    setTimeout(() => setCopiedMd(false), 2000);
  };

  const salaryLine = formatRandSalary(candidate.currentSalary, candidate.salaryFrequency);

  return (
    <div className="flex flex-col lg:flex-row gap-6 items-start">
      {/* Left Document Customization Controls */}
      <aside className="w-full lg:w-96 shrink-0 bg-white border border-slate-200 rounded-xl p-5 space-y-4 no-print">
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1.5">
            Select Candidate
          </label>
          <select
            value={candidate.id}
            onChange={(e) => onSelectCandidate(e.target.value)}
            className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
          >
            {candidates.map((c) => (
              <option key={c.id} value={c.id}>
                {c.candidateNumber} · {c.fullName}
              </option>
            ))}
          </select>
        </div>

        {/* Document Type Switcher */}
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1.5">
            Document Type
          </label>
          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setDocType('formatted_resume')}
              className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                docType === 'formatted_resume'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              1. Formatted Resume
            </button>
            <button
              type="button"
              onClick={() => setDocType('candidate_summary')}
              className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                docType === 'candidate_summary'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              2. Candidate Summary
            </button>
          </div>
          <p className="text-[11px] text-slate-500 mt-1">
            {isSummaryMode
              ? 'Discreet speculative brief: candidate name, contacts & employers stripped.'
              : 'Formal client-ready CV for Live Job submissions.'}
          </p>
        </div>

        {/* Layout Style */}
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1.5">Layout Style</label>
          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setTemplate('executive')}
              className={`py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                template === 'executive'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Expertism Exec
            </button>
            <button
              type="button"
              onClick={() => setTemplate('classic')}
              className={`py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                template === 'classic'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Minimal Classic
            </button>
          </div>
        </div>

        {/* Field Inclusion Checkboxes */}
        <div className="space-y-2 pt-2 border-t border-slate-200">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Customizable Fields
          </p>
          <label className="flex items-center justify-between text-xs text-slate-700 cursor-pointer">
            <span>Expertism presentation header</span>
            <input
              type="checkbox"
              checked={includeAgencyHeader}
              onChange={(e) => setIncludeAgencyHeader(e.target.checked)}
              className="rounded border-slate-300 text-blue-700"
            />
          </label>
          <label className="flex items-center justify-between text-xs text-slate-700 cursor-pointer">
            <span>Contact details & links</span>
            <input
              type="checkbox"
              disabled={isSummaryMode}
              checked={!isSummaryMode && includeContactDetails}
              onChange={(e) => setIncludeContactDetails(e.target.checked)}
              className="rounded border-slate-300 text-blue-700 disabled:opacity-40"
            />
          </label>
          <label className="flex items-center justify-between text-xs text-slate-700 cursor-pointer">
            <span>Location ({isSummaryMode ? 'City / State' : 'Full'})</span>
            <input
              type="checkbox"
              checked={includeLocation}
              onChange={(e) => setIncludeLocation(e.target.checked)}
              className="rounded border-slate-300 text-blue-700"
            />
          </label>
          <label className="flex items-center justify-between text-xs text-slate-700 cursor-pointer">
            <span>Citizenship & ID compliance</span>
            <input
              type="checkbox"
              checked={includeIdAndCitizenship}
              onChange={(e) => setIncludeIdAndCitizenship(e.target.checked)}
              className="rounded border-slate-300 text-blue-700"
            />
          </label>
          <label className="flex items-center justify-between text-xs text-slate-700 cursor-pointer">
            <span>Salary (Rand) & Notice Period</span>
            <input
              type="checkbox"
              checked={includeSalaryAndNotice}
              onChange={(e) => setIncludeSalaryAndNotice(e.target.checked)}
              className="rounded border-slate-300 text-blue-700"
            />
          </label>
          <label className="flex items-center justify-between text-xs text-slate-700 cursor-pointer">
            <span>Anonymize employers (Industry only)</span>
            <input
              type="checkbox"
              disabled={isSummaryMode}
              checked={anonymizedWork}
              onChange={(e) => setUseAnonymizedWorkHistory(e.target.checked)}
              className="rounded border-slate-300 text-blue-700 disabled:opacity-40"
            />
          </label>
          <label className="flex items-center justify-between text-xs text-slate-700 cursor-pointer">
            <span>Education & qualifications</span>
            <input
              type="checkbox"
              checked={includeEducation}
              onChange={(e) => setIncludeEducation(e.target.checked)}
              className="rounded border-slate-300 text-blue-700"
            />
          </label>
          <label className="flex items-center justify-between text-xs text-slate-700 cursor-pointer">
            <span>Recruiter screening notes</span>
            <input
              type="checkbox"
              checked={includeRecruiterNotes}
              onChange={(e) => setIncludeRecruiterNotes(e.target.checked)}
              className="rounded border-slate-300 text-blue-700"
            />
          </label>
        </div>

        {/* Custom Headline / Summary */}
        <div className="space-y-2.5 pt-2 border-t border-slate-200">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">Target Role</label>
              <input
                type="text"
                value={targetRole}
                onChange={(e) => setTargetRole(e.target.value)}
                placeholder="Role title"
                className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">Target Client</label>
              <input
                type="text"
                value={targetCompany}
                onChange={(e) => setTargetCompany(e.target.value)}
                placeholder="Client name"
                className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-700 mb-1">
              {isSummaryMode ? 'Speculative Overview' : 'Executive Summary'}
            </label>
            <textarea
              rows={3}
              value={workingIntro}
              onChange={(e) => {
                setWorkingIntro(e.target.value);
                setHasEdits(true);
              }}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
            />
          </div>

          <button
            type="button"
            disabled={isPolishing}
            onClick={handlePolishWithAi}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-900 bg-slate-100 hover:bg-slate-200/80 rounded-lg transition-colors whitespace-nowrap"
          >
            {isPolishing ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Polishing with AI...
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5 text-blue-700" />
                {isSummaryMode ? 'AI Polish Anonymized Pitch' : 'AI Polish Formal Copy'}
              </>
            )}
          </button>

          {hasEdits && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={savingCopy}
                onClick={handleSaveToProfile}
                className="flex-1 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 whitespace-nowrap"
              >
                {savingCopy ? 'Saving...' : 'Save Text to DB'}
              </button>
              <button
                type="button"
                onClick={handleRevertEdits}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg"
              >
                <RotateCcw className="w-3 h-3" />
                Revert
              </button>
            </div>
          )}
        </div>

        {/* Word (.docx) Download & Final PDF Slot Upload */}
        <div className="space-y-2.5 pt-3 border-t border-slate-200">
          <button
            type="button"
            disabled={isExportingDocx}
            onClick={handleDownloadWordDoc}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap"
          >
            {isExportingDocx ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Download className="w-4 h-4" />
            )}
            Download Word Doc (.docx)
          </button>

          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-900">
                {isSummaryMode ? 'Candidate Summary PDF Slot' : 'Formatted Resume PDF Slot'}
              </span>
              {currentSlotRef?.fileName ? (
                <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Ready
                </span>
              ) : (
                <span className="text-amber-700">Empty</span>
              )}
            </div>
            {currentSlotRef?.fileName && (
              <p className="text-[11px] text-slate-600 truncate">{currentSlotRef.fileName}</p>
            )}
            <input
              ref={uploadPdfRef}
              type="file"
              accept=".pdf,application/pdf"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleUploadOrAutoSavePdf(file, false);
                e.target.value = '';
              }}
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={isGeneratingPdfSlot}
                onClick={() => uploadPdfRef.current?.click()}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-900 bg-white border border-slate-200 rounded-md hover:bg-slate-100 whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                Upload Final PDF
              </button>
              <button
                type="button"
                disabled={isGeneratingPdfSlot}
                onClick={() => handleUploadOrAutoSavePdf(null, true)}
                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 rounded-md hover:bg-blue-100 whitespace-nowrap"
              >
                {isGeneratingPdfSlot ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                Save PDF Direct
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handlePrintPdf}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Sheet
            </button>
            <button
              type="button"
              onClick={handleCopyMarkdown}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
            >
              {copiedMd ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy Text
                </>
              )}
            </button>
          </div>

          {statusMessage && <p className="text-xs text-emerald-700">{statusMessage}</p>}
          {error && <p className="text-xs text-red-600">{error}</p>}
        </div>
      </aside>

      {/* Right Live Document Preview Sheet */}
      <div className="flex-1 min-w-0 w-full">
        <article className="max-w-[820px] mx-auto bg-white border border-slate-200 rounded-xl p-8 sm:p-12 print-only-sheet">
          {includeAgencyHeader && (
            <div className="flex items-center justify-between gap-4 pb-4 mb-6 border-b border-slate-200 text-xs text-slate-500">
              <div className="flex items-center gap-2">
                <span className="font-display font-bold tracking-tight text-slate-900">
                  Expertism
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {isSummaryMode
                    ? `Speculative Candidate Summary · Ref ${refCode}`
                    : `Formatted Resume · Ref ${refCode}`}
                </span>
              </div>
              <div className="text-right truncate">
                {[targetRole, targetCompany].filter(Boolean).join(' · ') ||
                  (isSummaryMode ? 'Confidential Talent Presentation' : 'Executive Search Dossier')}
              </div>
            </div>
          )}

          <header
            className={
              template === 'classic'
                ? 'text-center pb-5 border-b border-slate-200'
                : 'pb-5 border-b border-slate-200'
            }
          >
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
              {displayName}
            </h1>
            {customTagline && (
              <p
                className={`mt-1 text-base font-medium ${
                  template === 'executive' ? 'text-blue-700' : 'text-slate-700'
                }`}
              >
                {customTagline}
              </p>
            )}
            {contactItems.length > 0 && (
              <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                {contactItems.join(' · ')}
              </p>
            )}

            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-500 font-mono-tabular">
              {candidate.yearsExperience > 0 && (
                <span>{candidate.yearsExperience} yrs experience</span>
              )}
              {includeSalaryAndNotice && candidate.noticePeriod && (
                <span>Notice: {candidate.noticePeriod}</span>
              )}
              {includeSalaryAndNotice && salaryLine && <span>Current Comp: {salaryLine}</span>}
              {includeSalaryAndNotice && candidate.desiredCompensation && (
                <span>Target: {candidate.desiredCompensation}</span>
              )}
              {includeIdAndCitizenship && candidate.citizenship && (
                <span>Citizenship: {candidate.citizenship}</span>
              )}
              {!isSummaryMode && includeIdAndCitizenship && candidate.idNumber && (
                <span>ID: {candidate.idNumber}</span>
              )}
              {!isSummaryMode && includeIdAndCitizenship && candidate.passportNumber && (
                <span>Passport: {candidate.passportNumber}</span>
              )}
              {!isSummaryMode && includeIdAndCitizenship && candidate.dateOfBirth && (
                <span>DOB: {candidate.dateOfBirth}</span>
              )}
            </div>
          </header>

          {includeRecruiterNotes && candidate.recruiterNotes && (
            <section className="mt-6 p-4 bg-slate-50 border border-slate-200 rounded-lg">
              <h2 className="text-xs font-semibold tracking-wide text-slate-900 mb-1">
                Expertism Screening Assessment
              </h2>
              <p className="text-sm text-slate-700 leading-relaxed">{candidate.recruiterNotes}</p>
            </section>
          )}

          {workingIntro && (
            <section className="mt-6">
              <h2
                className={`text-xs font-semibold tracking-wider pb-1.5 border-b border-slate-200 ${
                  template === 'executive' ? 'text-blue-700' : 'text-slate-900'
                }`}
              >
                {isSummaryMode ? 'Speculative Candidate Overview' : 'Executive Summary'}
              </h2>
              <p className="mt-2.5 text-sm text-slate-700 leading-relaxed whitespace-pre-line">
                {workingIntro}
              </p>
            </section>
          )}

          {candidate.skills.length > 0 && (
            <section className="mt-6">
              <h2
                className={`text-xs font-semibold tracking-wider pb-1.5 border-b border-slate-200 ${
                  template === 'executive' ? 'text-blue-700' : 'text-slate-900'
                }`}
              >
                Core Skills & Competencies
              </h2>
              <p className="mt-2.5 text-sm text-slate-700 leading-relaxed">
                {candidate.skills.join(' · ')}
              </p>
            </section>
          )}

          {candidate.workHistory.length > 0 && (
            <section className="mt-6">
              <h2
                className={`text-xs font-semibold tracking-wider pb-1.5 border-b border-slate-200 ${
                  template === 'executive' ? 'text-blue-700' : 'text-slate-900'
                }`}
              >
                {anonymizedWork ? 'Anonymized Sector Experience' : 'Professional Experience'}
              </h2>
              <div className="mt-3.5 space-y-5">
                {candidate.workHistory.map((item, idx) => {
                  const orgName = anonymizedWork
                    ? `${item.industry || 'Confidential Sector'} Employer`
                    : item.company;
                  const bullets = (workingWorkTexts[idx] ?? '')
                    .split('\n')
                    .map((line) => line.replace(/^[•\-*]\s*/, '').trim())
                    .filter(Boolean);
                  return (
                    <div key={idx}>
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div className="text-sm font-semibold text-slate-900">
                          {item.role}
                          {orgName ? (
                            <span className="font-normal text-slate-600"> — {orgName}</span>
                          ) : null}
                        </div>
                        {item.period && (
                          <span className="text-xs text-slate-500 font-mono-tabular shrink-0">
                            {item.period}
                          </span>
                        )}
                      </div>
                      {bullets.length > 0 && (
                        <ul className="mt-1.5 space-y-1 list-disc pl-5 text-sm text-slate-700 leading-relaxed">
                          {bullets.map((line, bIdx) => (
                            <li key={bIdx}>{line}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {includeEducation && candidate.education.length > 0 && (
            <section className="mt-6">
              <h2
                className={`text-xs font-semibold tracking-wider pb-1.5 border-b border-slate-200 ${
                  template === 'executive' ? 'text-blue-700' : 'text-slate-900'
                }`}
              >
                Education & Qualifications
              </h2>
              <div className="mt-3 space-y-2">
                {candidate.education.map((edu, idx) => (
                  <div key={idx} className="flex items-baseline justify-between gap-4 text-sm">
                    <div>
                      <span className="font-semibold text-slate-900">{edu.degree || 'Qualification'}</span>
                      <span className="text-slate-600">
                        {' '}
                        · {isSummaryMode ? 'Accredited Tertiary Institution' : edu.institution}
                      </span>
                    </div>
                    {edu.year && (
                      <span className="text-xs text-slate-500 font-mono-tabular shrink-0">
                        {edu.year}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {(candidate.certifications.length > 0 || candidate.languages.length > 0) && (
            <section className="mt-6">
              <h2
                className={`text-xs font-semibold tracking-wider pb-1.5 border-b border-slate-200 ${
                  template === 'executive' ? 'text-blue-700' : 'text-slate-900'
                }`}
              >
                Certifications & Languages
              </h2>
              <div className="mt-2.5 space-y-1 text-sm text-slate-700">
                {candidate.certifications.length > 0 && (
                  <p>
                    <span className="font-medium text-slate-900">Certifications: </span>
                    {candidate.certifications.join(' · ')}
                  </p>
                )}
                {candidate.languages.length > 0 && (
                  <p>
                    <span className="font-medium text-slate-900">Languages: </span>
                    {candidate.languages.join(' · ')}
                  </p>
                )}
              </div>
            </section>
          )}
        </article>
      </div>
    </div>
  );
};
