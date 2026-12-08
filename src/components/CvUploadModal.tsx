import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  FileText,
  Loader2,
  Upload,
  X,
  AlertCircle,
  ArrowRight,
  FileUp,
} from 'lucide-react';
import { auth } from '../firebase';
import { createCandidateRecord, type CandidateInput } from '../services/firestoreService';
import { parseApiJsonResponse } from '../utils/http';
import {
  CANDIDATE_STAGES,
  EMPTY_DOC_REF,
  NOTICE_PERIOD_OPTIONS,
  type CandidateStage,
  type Job,
  type NoticePeriodOption,
  type SalaryFrequencyOption,
} from '../types';

interface CvUploadModalProps {
  ownerId: string;
  jobs: Job[];
  onClose: () => void;
  onCandidateSaved: (candidateId: string, openResumeStudio?: boolean) => void;
}

interface ParseResponse {
  candidate: {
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
    workHistory: {
      company: string;
      role: string;
      period: string;
      industry: string;
      highlights: string;
      anonymizedSummary: string;
    }[];
    education: { institution: string; degree: string; year: string }[];
    certifications: string[];
    languages: string[];
  };
  candidateId?: string;
  savedToDatabase?: boolean;
  saveError?: string;
  extractedMeta?: {
    fileName: string;
    mimeType: string;
    fileSize: number;
    parsedAt: string;
  };
  error?: string;
}

export const CvUploadModal: React.FC<CvUploadModalProps> = ({
  ownerId,
  jobs,
  onClose,
  onCandidateSaved,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [mode, setMode] = useState<'file' | 'paste'>('file');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [pastedText, setPastedText] = useState('');
  const [pastedFileName, setPastedFileName] = useState('Candidate_CV.txt');
  const [assignedJobId, setAssignedJobId] = useState('');
  const [initialStage, setInitialStage] = useState<CandidateStage>('Sourced');
  const [autoSave, setAutoSave] = useState(true);
  const [dragActive, setDragActive] = useState(false);

  const [isParsing, setIsParsing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [parsedDraft, setParsedDraft] = useState<CandidateInput | null>(null);
  const [savedCandidateId, setSavedCandidateId] = useState<string | null>(null);
  const [skillsText, setSkillsText] = useState('');

  const MAX_CV_FILE_BYTES = 12 * 1024 * 1024;

  const handleFileSelected = (file: File | null) => {
    if (!file) return;
    if (file.size > MAX_CV_FILE_BYTES) {
      setSelectedFile(null);
      setError('File exceeds the 12 MB limit. Please upload a smaller PDF, DOCX, TXT, or image.');
      return;
    }
    setSelectedFile(file);
    setError(null);
    setParsedDraft(null);
    setSavedCandidateId(null);
  };

  const handleParseCv = async () => {
    setError(null);
    if (mode === 'file' && !selectedFile) {
      setError('Select a CV file (.pdf, .docx, .txt, or image) to parse.');
      return;
    }
    if (mode === 'file' && selectedFile && selectedFile.size > MAX_CV_FILE_BYTES) {
      setError('File exceeds the 12 MB limit. Please upload a smaller PDF, DOCX, TXT, or image.');
      return;
    }
    if (mode === 'paste' && !pastedText.trim()) {
      setError('Paste CV content before running extraction.');
      return;
    }

    setIsParsing(true);
    try {
      const assignedJob = jobs.find((j) => j.id === assignedJobId);
      const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';

      let res: Response;
      if (mode === 'file' && selectedFile) {
        const formData = new FormData();
        formData.append('file', selectedFile);
        formData.append('autoSave', String(autoSave));
        formData.append('ownerId', ownerId);
        formData.append('stage', initialStage);
        formData.append('assignedJobId', assignedJobId);
        formData.append('assignedClientName', assignedJob?.clientName || '');

        res = await fetch('/api/cv/parse', {
          method: 'POST',
          headers: idToken ? { Authorization: `Bearer ${idToken}` } : undefined,
          body: formData,
        });
      } else {
        res = await fetch('/api/cv/parse', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
          },
          body: JSON.stringify({
            textContent: pastedText,
            fileName: pastedFileName || 'Pasted_CV.txt',
            autoSave,
            ownerId,
            stage: initialStage,
            assignedJobId,
            assignedClientName: assignedJob?.clientName || '',
          }),
        });
      }

      const data = await parseApiJsonResponse<ParseResponse>(res, 'CV parsing failed');
      if (data.error) {
        throw new Error(data.error);
      }

      const draft: CandidateInput = {
        ...data.candidate,
        sourceFileName: data.extractedMeta?.fileName || selectedFile?.name || pastedFileName,
        stage: initialStage,
        assignedJobId,
        assignedClientName: assignedJob?.clientName || '',
        recruiterNotes: '',
        formattedResumeDoc: { ...EMPTY_DOC_REF },
        candidateSummaryDoc: { ...EMPTY_DOC_REF },
      };

      setParsedDraft(draft);
      setSkillsText(draft.skills.join(', '));

      if (data.savedToDatabase && data.candidateId) {
        setSavedCandidateId(data.candidateId);
      } else if (autoSave) {
        const newId = await createCandidateRecord(ownerId, draft);
        setSavedCandidateId(newId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to parse CV.');
    } finally {
      setIsParsing(false);
    }
  };

  const handleManualSave = async (openResumeAfter = false) => {
    if (!parsedDraft) return;
    setIsSaving(true);
    setError(null);
    try {
      const normalizedSkills = skillsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const id = await createCandidateRecord(ownerId, {
        ...parsedDraft,
        skills: normalizedSkills,
      });
      setSavedCandidateId(id);
      onCandidateSaved(id, openResumeAfter);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save candidate.');
    } finally {
      setIsSaving(false);
    }
  };

  const isNonSaCitizen =
    parsedDraft &&
    parsedDraft.citizenship.trim() !== '' &&
    !parsedDraft.citizenship.toLowerCase().includes('south africa');

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Upload & Parse Candidate CV</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Extracts profile, SA compliance, Rand salary, candidate number, and anonymized AI marketing summaries.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {!parsedDraft ? (
            <>
              <div className="flex items-center justify-between gap-4 flex-wrap">
                <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setMode('file')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      mode === 'file' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Upload Document
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('paste')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      mode === 'paste' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Paste CV Text
                  </button>
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoSave}
                    onChange={(e) => setAutoSave(e.target.checked)}
                    className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                  />
                  <span>Auto-populate database immediately</span>
                </label>
              </div>

              {mode === 'file' ? (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragActive(true);
                  }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragActive(false);
                    const file = e.dataTransfer.files?.[0] ?? null;
                    handleFileSelected(file);
                  }}
                  onClick={() => fileInputRef.current?.click()}
                  className={`border border-dashed rounded-xl p-8 text-center cursor-pointer transition-colors ${
                    dragActive
                      ? 'border-blue-600 bg-blue-50/50'
                      : 'border-slate-300 hover:border-slate-400 bg-slate-50/60'
                  }`}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".pdf,.docx,.txt,.md,.rtf,.png,.jpg,.jpeg,.webp"
                    className="hidden"
                    onChange={(e) => handleFileSelected(e.target.files?.[0] ?? null)}
                  />
                  <div className="mx-auto w-10 h-10 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-blue-700 mb-3">
                    <FileUp className="w-5 h-5" />
                  </div>
                  {selectedFile ? (
                    <div className="space-y-1">
                      <p className="text-sm font-medium text-slate-900">{selectedFile.name}</p>
                      <p className="text-xs text-slate-500 font-mono-tabular">
                        {(selectedFile.size / 1024).toFixed(1)} KB · Ready to extract
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <p className="text-sm font-medium text-slate-900">
                        Drop a CV here or click to browse
                      </p>
                      <p className="text-xs text-slate-500">
                        Supports PDF, DOCX, TXT, and scanned CV images up to 12 MB
                      </p>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Reference Filename
                    </label>
                    <input
                      type="text"
                      value={pastedFileName}
                      onChange={(e) => setPastedFileName(e.target.value)}
                      placeholder="Jane_Doe_CV.txt"
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Raw CV / Resume Text
                    </label>
                    <textarea
                      rows={8}
                      value={pastedText}
                      onChange={(e) => setPastedText(e.target.value)}
                      placeholder="Paste full CV or LinkedIn profile text here..."
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Assign to Requisition (Optional)
                  </label>
                  <select
                    value={assignedJobId}
                    onChange={(e) => setAssignedJobId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
                  >
                    <option value="">Unassigned talent pool</option>
                    {jobs
                      .filter((j) => j.status !== 'Archived')
                      .map((job) => (
                        <option key={job.id} value={job.id}>
                          {job.title} — {job.clientName} ({job.jobType})
                        </option>
                      ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Initial ATS Stage
                  </label>
                  <select
                    value={initialStage}
                    onChange={(e) => setInitialStage(e.target.value as CandidateStage)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
                  >
                    {CANDIDATE_STAGES.filter((s) => s !== 'Archived').map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </>
          ) : (
            <div className="space-y-5">
              {savedCandidateId ? (
                <div className="flex items-start gap-3 p-4 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                  <div className="text-sm">
                    <p className="font-semibold">
                      Candidate extracted & saved ({parsedDraft.candidateNumber})
                    </p>
                    <p className="text-emerald-800 text-xs mt-0.5">
                      {parsedDraft.fullName} and anonymized employer summaries were saved from {parsedDraft.sourceFileName}.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="flex items-start gap-3 p-4 rounded-lg bg-blue-50 border border-blue-200 text-blue-900">
                  <FileText className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
                  <div className="text-sm">
                    <p className="font-semibold">Review extracted fields before saving</p>
                    <p className="text-blue-800 text-xs mt-0.5">
                      Assigned Candidate Number {parsedDraft.candidateNumber}. Verify contact, compliance, and anonymized experience below.
                    </p>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Candidate Number</label>
                  <input
                    type="text"
                    value={parsedDraft.candidateNumber}
                    disabled={Boolean(savedCandidateId)}
                    onChange={(e) => setParsedDraft({ ...parsedDraft, candidateNumber: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg disabled:bg-slate-50 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
                  <input
                    type="text"
                    value={parsedDraft.fullName}
                    disabled={Boolean(savedCandidateId)}
                    onChange={(e) => setParsedDraft({ ...parsedDraft, fullName: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg disabled:bg-slate-50"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Current Job Title</label>
                  <input
                    type="text"
                    value={parsedDraft.currentTitle}
                    disabled={Boolean(savedCandidateId)}
                    onChange={(e) => setParsedDraft({ ...parsedDraft, currentTitle: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg disabled:bg-slate-50"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">WhatsApp / Mobile</label>
                  <input
                    type="text"
                    value={parsedDraft.whatsappPhone}
                    disabled={Boolean(savedCandidateId)}
                    onChange={(e) => setParsedDraft({ ...parsedDraft, whatsappPhone: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg disabled:bg-slate-50 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Second Contact Number</label>
                  <input
                    type="text"
                    value={parsedDraft.secondPhone}
                    disabled={Boolean(savedCandidateId)}
                    onChange={(e) => setParsedDraft({ ...parsedDraft, secondPhone: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg disabled:bg-slate-50 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Email Address</label>
                  <input
                    type="email"
                    value={parsedDraft.email}
                    disabled={Boolean(savedCandidateId)}
                    onChange={(e) => setParsedDraft({ ...parsedDraft, email: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg disabled:bg-slate-50"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Suburb</label>
                  <input
                    type="text"
                    value={parsedDraft.suburb}
                    disabled={Boolean(savedCandidateId)}
                    onChange={(e) => setParsedDraft({ ...parsedDraft, suburb: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg disabled:bg-slate-50"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
                  <input
                    type="text"
                    value={parsedDraft.city}
                    disabled={Boolean(savedCandidateId)}
                    onChange={(e) => setParsedDraft({ ...parsedDraft, city: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg disabled:bg-slate-50"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">State / Province</label>
                  <input
                    type="text"
                    value={parsedDraft.state}
                    disabled={Boolean(savedCandidateId)}
                    onChange={(e) => setParsedDraft({ ...parsedDraft, state: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg disabled:bg-slate-50"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">LinkedIn Profile</label>
                  <input
                    type="text"
                    value={parsedDraft.linkedinUrl}
                    disabled={Boolean(savedCandidateId)}
                    onChange={(e) => setParsedDraft({ ...parsedDraft, linkedinUrl: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg disabled:bg-slate-50"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">GitHub Page</label>
                  <input
                    type="text"
                    value={parsedDraft.githubUrl}
                    disabled={Boolean(savedCandidateId)}
                    onChange={(e) => setParsedDraft({ ...parsedDraft, githubUrl: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg disabled:bg-slate-50"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Citizenship</label>
                  <input
                    type="text"
                    value={parsedDraft.citizenship}
                    disabled={Boolean(savedCandidateId)}
                    onChange={(e) => setParsedDraft({ ...parsedDraft, citizenship: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg disabled:bg-slate-50"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">ID Number</label>
                  <input
                    type="text"
                    value={parsedDraft.idNumber}
                    disabled={Boolean(savedCandidateId)}
                    onChange={(e) => setParsedDraft({ ...parsedDraft, idNumber: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg disabled:bg-slate-50 font-mono-tabular"
                  />
                </div>
                {isNonSaCitizen && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Passport Number (Non-SA)
                    </label>
                    <input
                      type="text"
                      value={parsedDraft.passportNumber}
                      disabled={Boolean(savedCandidateId)}
                      onChange={(e) => setParsedDraft({ ...parsedDraft, passportNumber: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg disabled:bg-slate-50 font-mono-tabular"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Date of Birth</label>
                  <input
                    type="text"
                    placeholder="YYYY-MM-DD"
                    value={parsedDraft.dateOfBirth}
                    disabled={Boolean(savedCandidateId)}
                    onChange={(e) => setParsedDraft({ ...parsedDraft, dateOfBirth: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg disabled:bg-slate-50 font-mono-tabular"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Notice Period</label>
                  <select
                    value={parsedDraft.noticePeriod}
                    disabled={Boolean(savedCandidateId)}
                    onChange={(e) =>
                      setParsedDraft({
                        ...parsedDraft,
                        noticePeriod: e.target.value as NoticePeriodOption,
                      })
                    }
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg disabled:bg-slate-50"
                  >
                    <option value="">Select notice period...</option>
                    {NOTICE_PERIOD_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Current Salary (ZAR)</label>
                  <div className="flex gap-2">
                    <input
                      type="number"
                      min={0}
                      value={parsedDraft.currentSalary || ''}
                      disabled={Boolean(savedCandidateId)}
                      placeholder="R"
                      onChange={(e) =>
                        setParsedDraft({ ...parsedDraft, currentSalary: Number(e.target.value) || 0 })
                      }
                      className="flex-1 min-w-0 px-3 py-2 text-sm border border-slate-200 rounded-lg disabled:bg-slate-50 font-mono-tabular"
                    />
                    <select
                      value={parsedDraft.salaryFrequency}
                      disabled={Boolean(savedCandidateId)}
                      onChange={(e) =>
                        setParsedDraft({
                          ...parsedDraft,
                          salaryFrequency: e.target.value as SalaryFrequencyOption,
                        })
                      }
                      className="w-28 px-2 py-2 text-xs bg-white border border-slate-200 rounded-lg disabled:bg-slate-50"
                    >
                      <option value="">Freq...</option>
                      <option value="Per Month">Per Month</option>
                      <option value="Per Hour">Per Hour</option>
                    </select>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Extracted Skills (comma-separated)
                </label>
                <input
                  type="text"
                  value={skillsText}
                  disabled={Boolean(savedCandidateId)}
                  onChange={(e) => setSkillsText(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg disabled:bg-slate-50"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Executive Summary (Formatted Resume)
                  </label>
                  <textarea
                    rows={3}
                    value={parsedDraft.summary}
                    disabled={Boolean(savedCandidateId)}
                    onChange={(e) => setParsedDraft({ ...parsedDraft, summary: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg disabled:bg-slate-50"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Speculative AI Sales Pitch (Anonymized)
                  </label>
                  <textarea
                    rows={3}
                    value={parsedDraft.speculativePitch}
                    disabled={Boolean(savedCandidateId)}
                    onChange={(e) =>
                      setParsedDraft({ ...parsedDraft, speculativePitch: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg disabled:bg-slate-50"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200">
                <p className="text-xs font-semibold text-slate-700 mb-2">
                  Work History ({parsedDraft.workHistory.length} roles extracted with industry & anonymized summaries)
                </p>
                <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                  {parsedDraft.workHistory.length === 0 ? (
                    <p className="text-xs text-slate-500">No structured work history entries found.</p>
                  ) : (
                    parsedDraft.workHistory.map((item, idx) => (
                      <div key={idx} className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-slate-900">
                            {item.role} · {item.company}
                            {item.industry ? (
                              <span className="font-normal text-blue-700"> · {item.industry}</span>
                            ) : null}
                          </span>
                          <span className="text-slate-500 font-mono-tabular shrink-0">{item.period}</span>
                        </div>
                        {item.anonymizedSummary && (
                          <p className="text-xs text-slate-600 whitespace-pre-line line-clamp-2">
                            Anonymized: {item.anonymizedSummary}
                          </p>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 px-6 py-4 border-t border-slate-200 bg-slate-50">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-slate-700 hover:text-slate-900 rounded-lg hover:bg-slate-200/60 transition-colors whitespace-nowrap shrink-0"
          >
            {savedCandidateId ? 'Done' : 'Cancel'}
          </button>

          <div className="flex items-center gap-3">
            {!parsedDraft && (
              <button
                type="button"
                disabled={isParsing}
                onClick={handleParseCv}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
              >
                {isParsing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Parsing CV...
                  </>
                ) : (
                  <>
                    <Upload className="w-4 h-4" />
                    Extract Candidate Details
                  </>
                )}
              </button>
            )}

            {parsedDraft && !savedCandidateId && (
              <>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => handleManualSave(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-900 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                >
                  {isSaving ? 'Saving...' : 'Save Candidate'}
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => handleManualSave(true)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                >
                  Save & Open Document Studio
                  <ArrowRight className="w-4 h-4" />
                </button>
              </>
            )}

            {savedCandidateId && (
              <button
                type="button"
                onClick={() => onCandidateSaved(savedCandidateId, true)}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
              >
                Open in Document Studio
                <ArrowRight className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
