import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  FileText,
  Loader2,
  Upload,
  X,
  AlertCircle,
  ArrowRight,
  FileUp,
  Files,
  Play,
  RotateCcw,
} from 'lucide-react';
import { auth } from '../firebase';
import {
  createApplicationRecord,
  createCandidateEducationRecord,
  createCandidateExperienceRecord,
  createCandidateRecord,
  updateCandidateAttachmentsAndFlags,
  type CandidateInput,
} from '../services/firestoreService';
import {
  ApiHttpError,
  checkApiHealth,
  parseApiJsonResponse,
  waitForApiReady,
} from '../utils/http';
import {
  CANDIDATE_STAGES,
  EMPTY_DOC_REF,
  NOTICE_PERIOD_OPTIONS,
  type CandidateAttachment,
  type CandidateStage,
  type Client,
  type Job,
  type NoticePeriodOption,
  type SalaryFrequencyOption,
} from '../types';

interface CvUploadModalProps {
  ownerId: string;
  jobs: Job[];
  clients?: Client[];
  initialMode?: 'file' | 'paste' | 'batch';
  onClose: () => void;
  onCandidateSaved: (candidateId: string, openResumeStudio?: boolean) => void;
}

interface ParsedWorkItem {
  company: string;
  role: string;
  period: string;
  industry: string;
  highlights: string;
  anonymizedSummary: string;
}

interface ParsedEducationItem {
  institution: string;
  degree: string;
  year: string;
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
    workHistory: ParsedWorkItem[];
    education: ParsedEducationItem[];
    certifications: string[];
    languages: string[];
  };
  candidateId?: string;
  savedToDatabase?: boolean;
  attachments?: CandidateAttachment[];
  saveError?: string;
  extractedMeta?: {
    fileName: string;
    mimeType: string;
    fileSize: number;
    parsedAt: string;
  };
  error?: string;
}

type BulkItemStatus = 'queued' | 'parsing' | 'saving' | 'done' | 'failed';

interface BulkQueueItem {
  id: string;
  file: File;
  status: BulkItemStatus;
  candidateName?: string;
  candidateId?: string;
  error?: string;
}

function splitName(fullName: string): { first_name: string; last_name: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { first_name: parts[0] || '', last_name: '' };
  return {
    first_name: parts[0],
    last_name: parts.slice(1).join(' '),
  };
}

function parseNumericSuffix(raw: string): number {
  const digits = raw.replace(/[^0-9.]/g, '');
  const num = Number(digits);
  return Number.isFinite(num) ? num : 0;
}

function splitPeriodDates(period: string): {
  start_date: string;
  end_date: string;
  is_current: boolean;
} {
  const cleaned = (period || '').trim();
  if (!cleaned) return { start_date: '', end_date: '', is_current: false };
  const parts = cleaned.split(/\s*[–—-]\s*|\s+to\s+/i);
  const start_date = (parts[0] || '').trim();
  const rawEnd = (parts[1] || '').trim();
  const is_current = /present|current|now/i.test(rawEnd);
  return {
    start_date,
    end_date: is_current ? '' : rawEnd,
    is_current,
  };
}

function mapParsedToCandidateInput(
  raw: ParseResponse['candidate'],
  extras: {
    sourceFileName: string;
    stage: CandidateStage;
    attachments: CandidateAttachment[];
  }
): CandidateInput {
  const { first_name, last_name } = splitName(raw.fullName || '');
  const expectedSalaryNum = parseNumericSuffix(raw.desiredCompensation || '');
  return {
    legacy_code: raw.candidateNumber || '',
    first_name,
    last_name,
    full_name: raw.fullName || '',
    email: raw.email || '',
    secondary_email: '',
    phone: raw.secondPhone || '',
    mobile: raw.whatsappPhone || '',
    id_number: raw.idNumber || '',
    passport_number: raw.passportNumber || '',
    date_of_birth: raw.dateOfBirth || '',
    citizenship: raw.citizenship || 'South African',
    street: raw.suburb || '',
    city: raw.city || '',
    state_province: raw.state || '',
    zip_code: '',
    country: 'South Africa',
    region: '',
    municipality: '',
    current_location: raw.location || [raw.city, raw.suburb].filter(Boolean).join(', '),
    open_to_relocation: false,
    current_employer: raw.workHistory?.[0]?.company || '',
    current_job_title: raw.currentTitle || '',
    experience_years: raw.yearsExperience || 0,
    highest_qualification: raw.education?.[0]?.degree || '',
    notice_period: raw.noticePeriod || '',
    skill_set: Array.isArray(raw.skills) ? raw.skills : [],
    top_technical_skills: (raw.skills || []).slice(0, 8).join(', '),
    technologies_tools: (raw.skills || []).join(', '),
    certifications: Array.isArray(raw.certifications) ? raw.certifications : [],
    candidate_summary: raw.summary || '',
    linkedin_url: raw.linkedinUrl || '',
    sharepoint_url: raw.portfolioUrl || raw.githubUrl || '',
    currency: 'ZAR',
    current_salary: raw.currentSalary || 0,
    expected_salary: expectedSalaryNum,
    current_rate: 0,
    expected_rate: 0,
    rate_to_client: 0,
    current_annual_package: 0,
    current_benefits: '',
    annual_leave_days: 0,
    open_to_contract: false,
    open_to_permanent: true,
    candidate_status: 'New',
    candidate_stage: extras.stage,
    source: 'CV Upload',
    origin: extras.sourceFileName,
    is_active: true,
    is_hot: false,
    is_fresh: true,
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
    speculative_pitch: raw.speculativePitch || '',
    salary_frequency: raw.salaryFrequency || 'Per Month',
    languages: Array.isArray(raw.languages) ? raw.languages : [],
    source_file_name: extras.sourceFileName,
    cv_parsed: true,
    formatted_resume_generated: false,
    candidate_summary_generated: false,
    formatted_resume_doc: { ...EMPTY_DOC_REF },
    candidate_summary_doc: { ...EMPTY_DOC_REF },
    attachments: extras.attachments,
    candidate_type: 'Unqualified',
  };
}

export const CvUploadModal: React.FC<CvUploadModalProps> = ({
  ownerId,
  jobs,
  clients = [],
  initialMode = 'file',
  onClose,
  onCandidateSaved,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const batchInputRef = useRef<HTMLInputElement | null>(null);
  const [mode, setMode] = useState<'file' | 'paste' | 'batch'>(initialMode);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [pastedText, setPastedText] = useState('');
  const [pastedFileName, setPastedFileName] = useState('Candidate_CV.txt');
  const [bulkQueue, setBulkQueue] = useState<BulkQueueItem[]>([]);
  const [isBulkRunning, setIsBulkRunning] = useState(false);
  const [assignedJobId, setAssignedJobId] = useState('');
  const [initialStage, setInitialStage] = useState<CandidateStage>('Sourced');
  const [autoSave, setAutoSave] = useState(true);
  const [dragActive, setDragActive] = useState(false);

  const [isParsing, setIsParsing] = useState(false);
  const [parsePhase, setParsePhase] = useState<'waiting-server' | 'parsing' | 'saving' | null>(
    null
  );
  const [isSaving, setIsSaving] = useState(false);
  const [apiStatus, setApiStatus] = useState<'checking' | 'ready' | 'starting' | 'error'>(
    'checking'
  );
  const [apiStatusNote, setApiStatusNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorStatusCode, setErrorStatusCode] = useState<number | null>(null);
  const [errorDetails, setErrorDetails] = useState<string | null>(null);

  const [parsedDraft, setParsedDraft] = useState<CandidateInput | null>(null);
  const [parsedWorkHistory, setParsedWorkHistory] = useState<ParsedWorkItem[]>([]);
  const [parsedEducation, setParsedEducation] = useState<ParsedEducationItem[]>([]);
  const [savedCandidateId, setSavedCandidateId] = useState<string | null>(null);
  const [skillsText, setSkillsText] = useState('');

  const MAX_CV_FILE_BYTES = 12 * 1024 * 1024;

  const clientNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of clients) map.set(c.id, c.company_name);
    return map;
  }, [clients]);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setApiStatus('checking');
      const immediate = await checkApiHealth(3500);
      if (cancelled) return;
      if (immediate?.ok) {
        if (immediate.geminiConfigured === false) {
          setApiStatus('error');
          setApiStatusNote(
            'Server is running, but GEMINI_API_KEY is not configured in Settings > Secrets.'
          );
        } else {
          setApiStatus('ready');
          setApiStatusNote(null);
        }
        return;
      }

      setApiStatus('starting');
      setApiStatusNote('Waiting for backend CV parser to finish starting...');
      try {
        const readyHealth = await waitForApiReady({
          maxWaitMs: 25000,
          pollIntervalMs: 1200,
          onWaiting: (attempt) => {
            if (!cancelled) {
              setApiStatus('starting');
              setApiStatusNote(
                `Server is starting up — checking readiness (attempt ${attempt})...`
              );
            }
          },
        });
        if (cancelled) return;
        if (readyHealth.geminiConfigured === false) {
          setApiStatus('error');
          setApiStatusNote(
            'Server is running, but GEMINI_API_KEY is not configured in Settings > Secrets.'
          );
        } else {
          setApiStatus('ready');
          setApiStatusNote(null);
        }
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Unable to reach backend API.';
        setApiStatus('error');
        setApiStatusNote(msg);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const persistRelationalChildren = async (
    candidateId: string,
    workItems: ParsedWorkItem[],
    eduItems: ParsedEducationItem[]
  ) => {
    await Promise.all([
      ...workItems.map((w) => {
        const { start_date, end_date, is_current } = splitPeriodDates(w.period);
        return createCandidateExperienceRecord(ownerId, {
          candidate_id: candidateId,
          job_title: w.role || '',
          company: w.company || '',
          start_date,
          end_date,
          is_current,
          summary: w.highlights || '',
          industry: w.industry || '',
          anonymized_summary: w.anonymizedSummary || '',
        });
      }),
      ...eduItems.map((ed) => {
        const { start_date, end_date, is_current } = splitPeriodDates(ed.year);
        return createCandidateEducationRecord(ownerId, {
          candidate_id: candidateId,
          degree: ed.degree || '',
          major: '',
          start_date,
          end_date: end_date || start_date,
          institution: ed.institution || '',
          currently_pursuing: is_current,
        });
      }),
    ]);

    if (assignedJobId) {
      const targetJob = jobs.find((j) => j.id === assignedJobId);
      await createApplicationRecord(ownerId, {
        job_id: assignedJobId,
        candidate_id: candidateId,
        stage: 'Sourced',
        status: 'Active',
        notes: 'Linked automatically during CV parsing',
        client_id: targetJob?.client_id || null,
      });
    }
  };

  const handleFileSelected = (file: File | null) => {
    if (!file) return;
    if (file.size > MAX_CV_FILE_BYTES) {
      setSelectedFile(null);
      setError('File exceeds the 12 MB limit. Please upload a smaller PDF, DOCX, TXT, or image.');
      setErrorStatusCode(413);
      return;
    }
    setSelectedFile(file);
    setError(null);
    setErrorStatusCode(null);
    setParsedDraft(null);
    setParsedWorkHistory([]);
    setParsedEducation([]);
    setSavedCandidateId(null);
  };

  const addFilesToBulkQueue = (filesList: FileList | File[] | null) => {
    if (!filesList) return;
    const files = Array.from(filesList);
    if (files.length === 0) return;

    setError(null);
    setErrorStatusCode(null);

    setBulkQueue((prev) => {
      const next = [...prev];
      for (const file of files) {
        const alreadyExists = next.some(
          (item) =>
            item.file.name === file.name &&
            item.file.size === file.size &&
            item.file.lastModified === file.lastModified
        );
        if (alreadyExists) continue;

        if (file.size > MAX_CV_FILE_BYTES) {
          next.push({
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            file,
            status: 'failed',
            error: 'Exceeds 12 MB limit.',
          });
        } else {
          next.push({
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            file,
            status: 'queued',
          });
        }
      }
      return next;
    });
  };

  const removeBulkItem = (id: string) => {
    if (isBulkRunning) return;
    setBulkQueue((prev) => prev.filter((item) => item.id !== id));
  };

  const retryFailedBulkItems = () => {
    if (isBulkRunning) return;
    setBulkQueue((prev) =>
      prev.map((item) =>
        item.status === 'failed' && item.file.size <= MAX_CV_FILE_BYTES
          ? { ...item, status: 'queued', error: undefined }
          : item
      )
    );
  };

  const sendParseRequest = async (
    idToken: string,
    assignedClientName: string
  ): Promise<ParseResponse> => {
    let res: Response;
    if (mode === 'file' && selectedFile) {
      const formData = new FormData();
      formData.append('file', selectedFile);
      formData.append('autoSave', 'false');
      formData.append('ownerId', ownerId);
      formData.append('stage', initialStage);
      formData.append('assignedJobId', assignedJobId);
      formData.append('assignedClientName', assignedClientName);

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
          autoSave: false,
          ownerId,
          stage: initialStage,
          assignedJobId,
          assignedClientName,
        }),
      });
    }

    return parseApiJsonResponse<ParseResponse>(res, 'CV parsing failed');
  };

  const uploadOriginalCvAttachment = async (
    idToken: string,
    candId: string,
    file: File,
    draftPayload: CandidateInput,
    expCount: number
  ) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('label', 'Original CV');
    const attRes = await fetch(`/api/candidates/${candId}/attachments`, {
      method: 'POST',
      headers: idToken ? { Authorization: `Bearer ${idToken}` } : undefined,
      body: fd,
    });
    const attMeta = await parseApiJsonResponse<CandidateAttachment & { error?: string }>(
      attRes,
      'Failed to store Original CV attachment'
    );
    if (attMeta.error) throw new Error(attMeta.error);
    await updateCandidateAttachmentsAndFlags({
      ownerId,
      candidate: {
        id: candId,
        ownerId,
        ...draftPayload,
        created_at: null,
        updated_at: null,
      },
      attachments: [attMeta],
      cvParsed: true,
      sourceFileName: draftPayload.source_file_name || file.name,
      activitySummary: `Saved "Original CV" attachment "${attMeta.fileName}"`,
      experienceCount: expCount,
    });
    return [attMeta];
  };

  const handleStartBulkUpload = async () => {
    const queuedItems = bulkQueue.filter((item) => item.status === 'queued');
    if (queuedItems.length === 0) {
      setError('Select one or more CV files to parse in bulk.');
      return;
    }

    setError(null);
    setErrorStatusCode(null);
    setErrorDetails(null);
    setIsBulkRunning(true);

    try {
      const health = await waitForApiReady({
        maxWaitMs: 22000,
        pollIntervalMs: 1200,
        onWaiting: (attempt) => {
          setApiStatus('starting');
          setApiStatusNote(
            `Server is starting up — waiting to start bulk CV parse (check ${attempt})...`
          );
        },
      });
      setApiStatus('ready');
      setApiStatusNote(null);

      if (health.geminiConfigured === false) {
        throw new ApiHttpError({
          message:
            'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets.',
          statusCode: 500,
          stage: 'config',
        });
      }

      const assignedJob = jobs.find((j) => j.id === assignedJobId);
      const assignedClientName =
        (assignedJob && clientNameById.get(assignedJob.client_id)) || '';
      const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';

      for (const item of queuedItems) {
        setBulkQueue((prev) =>
          prev.map((row) =>
            row.id === item.id ? { ...row, status: 'parsing', error: undefined } : row
          )
        );

        try {
          const formData = new FormData();
          formData.append('file', item.file);
          formData.append('autoSave', 'false');
          formData.append('ownerId', ownerId);
          formData.append('stage', initialStage);
          formData.append('assignedJobId', assignedJobId);
          formData.append('assignedClientName', assignedClientName);

          const res = await fetch('/api/cv/parse', {
            method: 'POST',
            headers: idToken ? { Authorization: `Bearer ${idToken}` } : undefined,
            body: formData,
          });

          const data = await parseApiJsonResponse<ParseResponse>(res, 'CV parsing failed');
          if (data.error || !data.candidate) {
            throw new Error(data.error || 'Could not extract candidate fields from CV.');
          }

          setBulkQueue((prev) =>
            prev.map((row) =>
              row.id === item.id
                ? {
                    ...row,
                    status: 'saving',
                    candidateName: data.candidate.fullName || item.file.name,
                  }
                : row
            )
          );

          const draft = mapParsedToCandidateInput(data.candidate, {
            sourceFileName: data.extractedMeta?.fileName || item.file.name,
            stage: initialStage,
            attachments: Array.isArray(data.attachments) ? data.attachments : [],
          });
          const workItems = Array.isArray(data.candidate.workHistory)
            ? data.candidate.workHistory
            : [];
          const eduItems = Array.isArray(data.candidate.education)
            ? data.candidate.education
            : [];

          const newId = await createCandidateRecord(ownerId, draft, workItems.length);
          await persistRelationalChildren(newId, workItems, eduItems);

          try {
            await uploadOriginalCvAttachment(
              idToken,
              newId,
              item.file,
              draft,
              workItems.length
            );
          } catch {
            // Non-fatal
          }

          setBulkQueue((prev) =>
            prev.map((row) =>
              row.id === item.id
                ? {
                    ...row,
                    status: 'done',
                    candidateName: draft.full_name || item.file.name,
                    candidateId: newId,
                  }
                : row
            )
          );
        } catch (itemErr) {
          const msg =
            itemErr instanceof Error ? itemErr.message : 'Failed to parse or save CV.';
          setBulkQueue((prev) =>
            prev.map((row) =>
              row.id === item.id ? { ...row, status: 'failed', error: msg } : row
            )
          );
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bulk CV upload stopped early.';
      setError(msg);
      setErrorStatusCode(err instanceof ApiHttpError ? err.statusCode : 500);
      setErrorDetails(err instanceof ApiHttpError ? err.details || null : null);
    } finally {
      setIsBulkRunning(false);
    }
  };

  const handleParseCv = async () => {
    setError(null);
    setErrorStatusCode(null);
    setErrorDetails(null);

    if (mode === 'file' && !selectedFile) {
      setError('Select a CV file (.pdf, .docx, .txt, or image) to parse.');
      return;
    }
    if (mode === 'file' && selectedFile && selectedFile.size > MAX_CV_FILE_BYTES) {
      setError(
        'File exceeds the 12 MB limit. Please upload a smaller PDF, DOCX, TXT, or image.'
      );
      setErrorStatusCode(413);
      return;
    }
    if (mode === 'paste' && !pastedText.trim()) {
      setError('Paste CV content before running extraction.');
      return;
    }

    const targetFileName =
      mode === 'file'
        ? selectedFile?.name || 'uploaded-cv'
        : pastedFileName || 'Pasted_CV.txt';

    setIsParsing(true);
    setParsePhase('waiting-server');
    try {
      const health = await waitForApiReady({
        maxWaitMs: 22000,
        pollIntervalMs: 1200,
        onWaiting: (attempt) => {
          setApiStatus('starting');
          setApiStatusNote(
            `Server is starting up — waiting to submit CV (check ${attempt})...`
          );
        },
      });
      setApiStatus('ready');
      setApiStatusNote(null);

      if (health.geminiConfigured === false) {
        throw new ApiHttpError({
          message:
            'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets.',
          statusCode: 500,
          stage: 'config',
        });
      }

      setParsePhase('parsing');
      const assignedJob = jobs.find((j) => j.id === assignedJobId);
      const assignedClientName =
        (assignedJob && clientNameById.get(assignedJob.client_id)) || '';
      const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';

      let data: ParseResponse;
      try {
        data = await sendParseRequest(idToken, assignedClientName);
      } catch (firstErr) {
        if (firstErr instanceof ApiHttpError && firstErr.isServerStarting) {
          setParsePhase('waiting-server');
          setApiStatus('starting');
          setApiStatusNote(
            'Server restarted or warming up — waiting cleanly before retrying CV extraction...'
          );
          await waitForApiReady({ maxWaitMs: 22000, pollIntervalMs: 1200 });
          setApiStatus('ready');
          setApiStatusNote(null);
          setParsePhase('parsing');
          data = await sendParseRequest(idToken, assignedClientName);
        } else {
          throw firstErr;
        }
      }

      if (data.error) {
        throw new ApiHttpError({
          message: data.error,
          statusCode: 500,
          stage: 'cv-parse',
        });
      }

      const workItems = Array.isArray(data.candidate.workHistory)
        ? data.candidate.workHistory
        : [];
      const eduItems = Array.isArray(data.candidate.education)
        ? data.candidate.education
        : [];
      const draft = mapParsedToCandidateInput(data.candidate, {
        sourceFileName: data.extractedMeta?.fileName || targetFileName,
        stage: initialStage,
        attachments: Array.isArray(data.attachments) ? data.attachments : [],
      });

      setParsedDraft(draft);
      setParsedWorkHistory(workItems);
      setParsedEducation(eduItems);
      setSkillsText(draft.skill_set.join(', '));

      if (autoSave) {
        setParsePhase('saving');
        try {
          const newId = await createCandidateRecord(ownerId, draft, workItems.length);
          await persistRelationalChildren(newId, workItems, eduItems);
          if (mode === 'file' && selectedFile) {
            const savedAtts = await uploadOriginalCvAttachment(
              idToken,
              newId,
              selectedFile,
              draft,
              workItems.length
            );
            setParsedDraft((prev) => (prev ? { ...prev, attachments: savedAtts } : prev));
          }
          setSavedCandidateId(newId);
        } catch (dbErr) {
          const dbMessage =
            dbErr instanceof Error
              ? dbErr.message
              : 'Failed to save parsed candidate to database.';
          setError(`CV parsed, but database auto-population failed: ${dbMessage}`);
        }
      }
    } catch (err) {
      const statusCode = err instanceof ApiHttpError ? err.statusCode : 500;
      const details = err instanceof ApiHttpError ? err.details : undefined;
      const message = err instanceof Error ? err.message : 'Unable to parse CV.';

      setErrorStatusCode(statusCode);
      setErrorDetails(details || null);
      setError(message);
    } finally {
      setIsParsing(false);
      setParsePhase(null);
    }
  };

  const handleManualSave = async (openResumeAfter = false) => {
    if (!parsedDraft) return;
    if (savedCandidateId) {
      onCandidateSaved(savedCandidateId, openResumeAfter);
      return;
    }
    setIsSaving(true);
    setError(null);
    setErrorStatusCode(null);
    try {
      const normalizedSkills = skillsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const draftWithSkills: CandidateInput = {
        ...parsedDraft,
        skill_set: normalizedSkills,
        cv_parsed: true,
      };
      const id = await createCandidateRecord(
        ownerId,
        draftWithSkills,
        parsedWorkHistory.length
      );
      await persistRelationalChildren(id, parsedWorkHistory, parsedEducation);
      if (mode === 'file' && selectedFile) {
        try {
          const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
          await uploadOriginalCvAttachment(
            idToken,
            id,
            selectedFile,
            draftWithSkills,
            parsedWorkHistory.length
          );
        } catch {
          // Non-fatal
        }
      }
      setSavedCandidateId(id);
      onCandidateSaved(id, openResumeAfter);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save candidate.';
      setError(msg);
    } finally {
      setIsSaving(false);
    }
  };

  const isNonSaCitizen =
    parsedDraft &&
    parsedDraft.citizenship.trim() !== '' &&
    !parsedDraft.citizenship.toLowerCase().includes('south africa');

  const bulkDoneCount = bulkQueue.filter((i) => i.status === 'done').length;
  const bulkFailedCount = bulkQueue.filter((i) => i.status === 'failed').length;
  const bulkQueuedCount = bulkQueue.filter((i) => i.status === 'queued').length;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              {mode === 'batch'
                ? 'Bulk Upload & Parse CVs'
                : 'Upload & Parse Candidate CV'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Extracts profile, SA compliance, Rand salary, experience/education tables, and AI
              marketing summaries.
            </p>
          </div>
          <button
            type="button"
            disabled={isBulkRunning || isParsing}
            onClick={onClose}
            aria-label="Close modal"
            className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 disabled:opacity-40 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {(apiStatus === 'checking' || apiStatus === 'starting') && apiStatusNote && (
            <div className="flex items-center gap-2.5 p-3 rounded-lg bg-blue-50 border border-blue-200 text-blue-900 text-xs">
              <Loader2 className="w-4 h-4 text-blue-700 animate-spin shrink-0" />
              <span>{apiStatusNote}</span>
            </div>
          )}

          {apiStatus === 'error' && apiStatusNote && !error && (
            <div className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs">
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <span>{apiStatusNote}</span>
            </div>
          )}

          {!parsedDraft ? (
            <>
              <div className="flex items-center justify-between gap-4 flex-wrap">
                <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    disabled={isBulkRunning || isParsing}
                    onClick={() => {
                      setError(null);
                      setMode('file');
                    }}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      mode === 'file'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Single CV
                  </button>
                  <button
                    type="button"
                    disabled={isBulkRunning || isParsing}
                    onClick={() => {
                      setError(null);
                      setMode('batch');
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      mode === 'batch'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Files className="w-3.5 h-3.5" />
                    Bulk CVs (Queue)
                  </button>
                  <button
                    type="button"
                    disabled={isBulkRunning || isParsing}
                    onClick={() => {
                      setError(null);
                      setMode('paste');
                    }}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      mode === 'paste'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Paste CV Text
                  </button>
                </div>

                {mode !== 'batch' && (
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={autoSave}
                      onChange={(e) => setAutoSave(e.target.checked)}
                      className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                    />
                    <span>Auto-populate database immediately</span>
                  </label>
                )}
              </div>

              {mode === 'file' && (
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
              )}

              {mode === 'batch' && (
                <div className="space-y-4">
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (!isBulkRunning) setDragActive(true);
                    }}
                    onDragLeave={() => setDragActive(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragActive(false);
                      if (!isBulkRunning) addFilesToBulkQueue(e.dataTransfer.files);
                    }}
                    onClick={() => {
                      if (!isBulkRunning) batchInputRef.current?.click();
                    }}
                    className={`border border-dashed rounded-xl p-6 text-center cursor-pointer transition-colors ${
                      dragActive
                        ? 'border-blue-600 bg-blue-50/50'
                        : 'border-slate-300 hover:border-slate-400 bg-slate-50/60'
                    }`}
                  >
                    <input
                      ref={batchInputRef}
                      type="file"
                      multiple
                      accept=".pdf,.docx,.txt,.md,.rtf,.png,.jpg,.jpeg,.webp"
                      className="hidden"
                      onChange={(e) => {
                        addFilesToBulkQueue(e.target.files);
                        e.target.value = '';
                      }}
                    />
                    <div className="mx-auto w-10 h-10 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-blue-700 mb-2.5">
                      <Files className="w-5 h-5" />
                    </div>
                    <p className="text-sm font-medium text-slate-900">
                      Drop multiple CVs here or click to select files
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Processes one CV at a time and creates normalized candidate, experience,
                      and education records.
                    </p>
                  </div>

                  {bulkQueue.length > 0 && (
                    <div className="border border-slate-200 rounded-xl overflow-hidden">
                      <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-800 font-mono-tabular">
                          Queue ({bulkQueue.length}) · {bulkDoneCount} done · {bulkFailedCount}{' '}
                          failed · {bulkQueuedCount} queued
                        </span>
                        <div className="flex items-center gap-2">
                          {bulkFailedCount > 0 && !isBulkRunning && (
                            <button
                              type="button"
                              onClick={retryFailedBulkItems}
                              className="inline-flex items-center gap-1 text-blue-700 hover:text-blue-800 font-medium underline"
                            >
                              <RotateCcw className="w-3 h-3" />
                              Retry Failed
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setBulkQueue([])}
                            disabled={isBulkRunning}
                            className="text-slate-500 hover:text-slate-800 disabled:opacity-40"
                          >
                            Clear Queue
                          </button>
                        </div>
                      </div>
                      <div className="max-h-60 overflow-y-auto divide-y divide-slate-100">
                        {bulkQueue.map((item) => (
                          <div
                            key={item.id}
                            className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                              <div className="min-w-0">
                                <p className="font-medium text-slate-900 truncate">
                                  {item.file.name}
                                </p>
                                {item.candidateName && item.candidateName !== item.file.name && (
                                  <p className="text-slate-500 truncate">
                                    Candidate: {item.candidateName}
                                  </p>
                                )}
                                {item.error && (
                                  <p className="text-rose-600 truncate">{item.error}</p>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-3 shrink-0">
                              {item.status === 'queued' && (
                                <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-medium">
                                  Queued
                                </span>
                              )}
                              {item.status === 'parsing' && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-medium">
                                  <Loader2 className="w-3 h-3 animate-spin" /> Parsing...
                                </span>
                              )}
                              {item.status === 'saving' && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 font-medium">
                                  <Loader2 className="w-3 h-3 animate-spin" /> Saving...
                                </span>
                              )}
                              {item.status === 'done' && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-medium">
                                  <CheckCircle2 className="w-3 h-3" /> Done
                                </span>
                              )}
                              {item.status === 'failed' && (
                                <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700 font-medium">
                                  Failed
                                </span>
                              )}
                              {!isBulkRunning &&
                                item.status !== 'parsing' &&
                                item.status !== 'saving' && (
                                  <button
                                    type="button"
                                    onClick={() => removeBulkItem(item.id)}
                                    aria-label={`Remove ${item.file.name}`}
                                    className="text-slate-400 hover:text-slate-700 p-1"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {mode === 'paste' && (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Candidate Name / File Label
                    </label>
                    <input
                      type="text"
                      value={pastedFileName}
                      onChange={(e) => setPastedFileName(e.target.value)}
                      placeholder="e.g. John_Doe_CV.txt"
                      className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Paste CV Text Content
                    </label>
                    <textarea
                      rows={10}
                      value={pastedText}
                      onChange={(e) => setPastedText(e.target.value)}
                      placeholder="Paste full resume text here..."
                      className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Create Application for Job (Optional)
                  </label>
                  <select
                    value={assignedJobId}
                    onChange={(e) => setAssignedJobId(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  >
                    <option value="">-- General Pool (No Application) --</option>
                    {jobs.map((j) => {
                      const cName = clientNameById.get(j.client_id);
                      return (
                        <option key={j.id} value={j.id}>
                          {j.title} {cName ? `(${cName})` : ''}
                        </option>
                      );
                    })}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Initial Candidate Stage
                  </label>
                  <select
                    value={initialStage}
                    onChange={(e) => setInitialStage(e.target.value as CandidateStage)}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  >
                    {CANDIDATE_STAGES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </>
          ) : (
            <div className="space-y-6">
              <div className="flex items-center justify-between p-4 rounded-xl bg-emerald-50 border border-emerald-200">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-5 h-5" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-emerald-900">
                      CV successfully parsed &amp; extracted!
                    </p>
                    <p className="text-xs text-emerald-700 mt-0.5">
                      Extracted {parsedWorkHistory.length} experience role(s) and{' '}
                      {parsedEducation.length} education record(s).
                    </p>
                  </div>
                </div>
                {savedCandidateId && (
                  <span className="px-2.5 py-1 rounded-full bg-emerald-200/60 text-emerald-900 font-mono text-xs font-medium">
                    Saved to DB
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Full Name
                  </label>
                  <input
                    type="text"
                    value={parsedDraft.full_name}
                    onChange={(e) =>
                      setParsedDraft({ ...parsedDraft, full_name: e.target.value })
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Current Title / Role
                  </label>
                  <input
                    type="text"
                    value={parsedDraft.current_job_title}
                    onChange={(e) =>
                      setParsedDraft({ ...parsedDraft, current_job_title: e.target.value })
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Email Address
                  </label>
                  <input
                    type="email"
                    value={parsedDraft.email}
                    onChange={(e) =>
                      setParsedDraft({ ...parsedDraft, email: e.target.value })
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Mobile / WhatsApp
                  </label>
                  <input
                    type="text"
                    value={parsedDraft.mobile}
                    onChange={(e) =>
                      setParsedDraft({ ...parsedDraft, mobile: e.target.value })
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Location (City, Suburb)
                  </label>
                  <input
                    type="text"
                    value={parsedDraft.current_location}
                    onChange={(e) =>
                      setParsedDraft({ ...parsedDraft, current_location: e.target.value })
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Citizenship
                  </label>
                  <input
                    type="text"
                    value={parsedDraft.citizenship}
                    onChange={(e) =>
                      setParsedDraft({ ...parsedDraft, citizenship: e.target.value })
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                  {isNonSaCitizen && (
                    <p className="text-[11px] text-amber-600 mt-1 font-medium">
                      Non-SA citizen: work permit or permanent residency check advised.
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    ID Number / Passport
                  </label>
                  <input
                    type="text"
                    value={parsedDraft.id_number || parsedDraft.passport_number}
                    onChange={(e) =>
                      setParsedDraft({ ...parsedDraft, id_number: e.target.value })
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Notice Period
                  </label>
                  <select
                    value={parsedDraft.notice_period}
                    onChange={(e) =>
                      setParsedDraft({
                        ...parsedDraft,
                        notice_period: e.target.value as NoticePeriodOption,
                      })
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  >
                    {NOTICE_PERIOD_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt || 'Select notice period...'}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Current Monthly Salary (ZAR)
                  </label>
                  <input
                    type="number"
                    value={parsedDraft.current_salary}
                    onChange={(e) =>
                      setParsedDraft({
                        ...parsedDraft,
                        current_salary: Number(e.target.value) || 0,
                      })
                    }
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Skills (comma-separated)
                </label>
                <input
                  type="text"
                  value={skillsText}
                  onChange={(e) => setSkillsText(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Professional Summary
                </label>
                <textarea
                  rows={3}
                  value={parsedDraft.candidate_summary}
                  onChange={(e) =>
                    setParsedDraft({ ...parsedDraft, candidate_summary: e.target.value })
                  }
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
            </div>
          )}

          {error && (
            <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 space-y-1.5">
              <div className="flex items-center gap-2 font-semibold text-xs">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{error}</span>
                {errorStatusCode && (
                  <span className="ml-auto px-1.5 py-0.5 bg-rose-100 text-rose-700 rounded text-[10px] font-mono">
                    HTTP {errorStatusCode}
                  </span>
                )}
              </div>
              {errorDetails && (
                <p className="text-xs text-rose-700 font-mono bg-rose-100/60 p-2 rounded whitespace-pre-wrap">
                  {errorDetails}
                </p>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between px-6 py-4 border-t border-slate-200 bg-slate-50">
          {parsedDraft ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setParsedDraft(null);
                  setParsedWorkHistory([]);
                  setParsedEducation([]);
                  setSavedCandidateId(null);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 hover:text-slate-900 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Upload Another CV
              </button>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => void handleManualSave(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 disabled:opacity-50 transition-colors"
                >
                  {isSaving ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin mx-auto" />
                  ) : savedCandidateId ? (
                    'Close'
                  ) : (
                    'Save & Close'
                  )}
                </button>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => void handleManualSave(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-sm disabled:opacity-50 transition-colors"
                >
                  {isSaving ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin mx-auto" />
                  ) : (
                    <>
                      <span>Open in Resume Studio</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </>
                  )}
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="text-xs text-slate-500">
                {mode === 'batch'
                  ? `${bulkQueue.length} file(s) in queue (${bulkDoneCount} completed)`
                  : selectedFile
                    ? `Selected: ${selectedFile.name}`
                    : mode === 'paste'
                      ? 'Pasted text mode active'
                      : 'No file selected'}
              </div>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  disabled={isParsing || isBulkRunning}
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 transition-colors"
                >
                  Cancel
                </button>
                {mode === 'batch' ? (
                  <button
                    type="button"
                    disabled={
                      isBulkRunning ||
                      bulkQueue.filter((i) => i.status === 'queued').length === 0
                    }
                    onClick={() => void handleStartBulkUpload()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-sm disabled:opacity-50 transition-colors"
                  >
                    {isBulkRunning ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Processing Bulk Queue...</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5" />
                        <span>
                          Run Bulk Parse ({bulkQueue.filter((i) => i.status === 'queued').length})
                        </span>
                      </>
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={
                      isParsing ||
                      (mode === 'file' && !selectedFile) ||
                      (mode === 'paste' && !pastedText.trim())
                    }
                    onClick={() => void handleParseCv()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-sm disabled:opacity-50 transition-colors"
                  >
                    {isParsing ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>
                          {parsePhase === 'waiting-server'
                            ? 'Warming Backend...'
                            : parsePhase === 'saving'
                              ? 'Saving Candidate...'
                              : 'Extracting CV...'}
                        </span>
                      </>
                    ) : (
                      <>
                        <Upload className="w-3.5 h-3.5" />
                        <span>Parse &amp; Extract CV</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </>
                    )}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};