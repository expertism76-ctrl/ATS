import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  Layers,
  Loader2,
  Palette,
  PenLine,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { auth } from '../firebase';
import { parseApiJsonResponse } from '../utils/http';
import {
  createDocumentTemplate,
  DEFAULT_DOCUMENT_SECTION_TITLES,
  DEFAULT_DOCUMENT_TEMPLATES,
  deleteDocumentTemplate,
  ensureDefaultDocumentTemplates,
  fetchCandidateEducation,
  fetchCandidateExperience,
  fetchNotesByEntity,
  logActivity,
  updateCandidateAttachmentsAndFlags,
  updateCandidateDocumentSlot,
  updateCandidateExperienceRecord,
  updateCandidateRecord,
  updateDocumentTemplate,
  type DocumentTemplateInput,
} from '../services/firestoreService';
import {
  DOCUMENT_SECTION_IDS,
  type Application,
  type Candidate,
  type CandidateAttachment,
  type CandidateDocRef,
  type CandidateDocumentSlot,
  type CandidateEducation,
  type CandidateExperience,
  type Client,
  type DocumentDensity,
  type DocumentFontFamily,
  type DocumentHeaderAlignment,
  type DocumentHeadingStyle,
  type DocumentLayoutStyle,
  type DocumentSectionId,
  type DocumentSkillsLayout,
  type DocumentTemplate,
  type Job,
  type Note,
} from '../types';
import { QualificationChecklistBanner } from './QualificationChecklistBanner';

interface ResumeStudioProps {
  ownerId: string;
  candidates: Candidate[];
  jobs: Job[];
  clients?: Client[];
  applications?: Application[];
  documentTemplates: DocumentTemplate[];
  selectedCandidateId: string;
  initialDocType?: CandidateDocumentSlot;
  onSelectCandidate: (id: string) => void;
}

type DesignerTab = 'design' | 'sections' | 'content';

const ACCENT_SWATCHES: { hex: string; label: string }[] = [
  { hex: '#1D4ED8', label: 'Cobalt' },
  { hex: '#0F172A', label: 'Obsidian' },
  { hex: '#047857', label: 'Emerald' },
  { hex: '#4338CA', label: 'Indigo' },
  { hex: '#991B1B', label: 'Crimson' },
  { hex: '#B45309', label: 'Amber' },
];

const SECTION_DESCRIPTIONS: Record<DocumentSectionId, string> = {
  recruiter_notes: 'Consultant Screening Notes',
  summary: 'Executive / Speculative Overview',
  skills: 'Core Skills & Competencies',
  experience: 'Work History & Achievements',
  education: 'Education & Qualifications',
  certifications: 'Certifications & Languages',
};

function formatRandSalary(amount: number, freq: string): string {
  if (!amount || amount <= 0) return '';
  const r = `R ${new Intl.NumberFormat('en-ZA').format(Math.round(amount))}`;
  return freq ? `${r} ${freq}` : r;
}

function formatWorkPeriod(w: CandidateExperience): string {
  if (w.start_date && (w.is_current || w.end_date)) {
    return `${w.start_date} – ${w.is_current ? 'Present' : w.end_date}`;
  }
  return w.start_date || w.end_date || '';
}

function formatEducationYear(e: CandidateEducation): string {
  if (e.start_date && (e.currently_pursuing || e.end_date)) {
    return `${e.start_date} – ${e.currently_pursuing ? 'Present' : e.end_date}`;
  }
  return e.end_date || e.start_date || (e.currently_pursuing ? 'In Progress' : '');
}

function hexWithAlpha(hex: string, alphaHex: string): string {
  return /^#[0-9A-Fa-f]{6}$/.test(hex) ? `${hex}${alphaHex}` : '#EFF6FF';
}

function cloneTemplateInput(src: DocumentTemplateInput): DocumentTemplateInput {
  return {
    ...src,
    sectionOrder: [...src.sectionOrder],
    sectionTitles: { ...src.sectionTitles },
  };
}

export const ResumeStudio: React.FC<ResumeStudioProps> = ({
  ownerId,
  candidates,
  jobs,
  clients = [],
  applications = [],
  documentTemplates,
  selectedCandidateId,
  initialDocType = 'formatted_resume',
  onSelectCandidate,
}) => {
  const candidate =
    candidates.find((c) => c.id === selectedCandidateId) || candidates[0] || null;

  const [designerTab, setDesignerTab] = useState<DesignerTab>('design');
  const [selectedTemplateKey, setSelectedTemplateKey] = useState<string>('preset:0');
  const [design, setDesign] = useState<DocumentTemplateInput>(() =>
    cloneTemplateInput(DEFAULT_DOCUMENT_TEMPLATES[0])
  );
  const [templateDirty, setTemplateDirty] = useState(false);

  // Save-as / Template management states
  const [showSaveAsForm, setShowSaveAsForm] = useState(false);
  const [saveAsName, setSaveAsName] = useState('');
  const [saveAsDescription, setSaveAsDescription] = useState('');
  const [saveAsDefault, setSaveAsDefault] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [seedingPresets, setSeedingPresets] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Normalized relational child records for selected candidate
  const [expRows, setExpRows] = useState<CandidateExperience[]>([]);
  const [eduRows, setEduRows] = useState<CandidateEducation[]>([]);
  const [candNotes, setCandNotes] = useState<Note[]>([]);
  const [loadingRelations, setLoadingRelations] = useState(false);

  // Candidate-specific working content overrides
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
  const initializedRef = useRef(false);

  const isSavedTemplateSelected = selectedTemplateKey.startsWith('saved:');
  const activeSavedTemplate = useMemo(() => {
    if (!isSavedTemplateSelected) return null;
    const id = selectedTemplateKey.slice('saved:'.length);
    return documentTemplates.find((t) => t.id === id) || null;
  }, [selectedTemplateKey, documentTemplates, isSavedTemplateSelected]);

  const applyTemplateToEditor = (key: string, tpl: DocumentTemplateInput) => {
    setSelectedTemplateKey(key);
    setDesign(cloneTemplateInput(tpl));
    setTemplateDirty(false);
    setConfirmDeleteId(null);
    setShowSaveAsForm(false);
  };

  // Pick initial template matching initialDocType once saved templates load (or fallback preset)
  useEffect(() => {
    if (initializedRef.current && isSavedTemplateSelected && activeSavedTemplate) {
      return;
    }
    const preferredSaved =
      documentTemplates.find((t) => t.documentType === initialDocType && t.isDefault) ||
      documentTemplates.find((t) => t.documentType === initialDocType);
    if (preferredSaved) {
      applyTemplateToEditor(`saved:${preferredSaved.id}`, preferredSaved);
      initializedRef.current = true;
      return;
    }
    if (!initializedRef.current) {
      const presetIdx = DEFAULT_DOCUMENT_TEMPLATES.findIndex(
        (t) => t.documentType === initialDocType
      );
      const resolvedIdx = presetIdx >= 0 ? presetIdx : 0;
      applyTemplateToEditor(
        `preset:${resolvedIdx}`,
        DEFAULT_DOCUMENT_TEMPLATES[resolvedIdx]
      );
      initializedRef.current = true;
    }
  }, [initialDocType, documentTemplates]);

  const docType = design.documentType;
  const isSummaryMode = docType === 'candidate_summary';

  // Load normalized child tables (candidate_experience, candidate_education, notes) for selected candidate
  useEffect(() => {
    if (!candidate) {
      setExpRows([]);
      setEduRows([]);
      setCandNotes([]);
      return;
    }
    let cancelled = false;
    setLoadingRelations(true);
    Promise.all([
      fetchCandidateExperience(ownerId, candidate.id),
      fetchCandidateEducation(ownerId, candidate.id),
      fetchNotesByEntity(ownerId, 'candidate_id', candidate.id),
    ])
      .then(([exps, edus, notes]) => {
        if (cancelled) return;
        setExpRows(exps);
        setEduRows(edus);
        setCandNotes(notes);
      })
      .catch(() => {
        if (cancelled) return;
        setExpRows([]);
        setEduRows([]);
        setCandNotes([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingRelations(false);
      });

    return () => {
      cancelled = true;
    };
  }, [ownerId, candidate?.id]);

  // Sync candidate working copy whenever candidate, docType, or loaded work history changes
  useEffect(() => {
    if (!candidate) return;
    setCustomTagline(candidate.current_job_title || '');
    if (isSummaryMode) {
      setWorkingIntro(candidate.speculative_pitch || candidate.candidate_summary || '');
      setWorkingWorkTexts(expRows.map((w) => w.anonymized_summary || w.summary || ''));
    } else {
      setWorkingIntro(candidate.candidate_summary || '');
      setWorkingWorkTexts(expRows.map((w) => w.summary || ''));
    }
    setHasEdits(false);
    setError(null);
    setStatusMessage(null);

    const latestApp = applications.find((a) => a.candidate_id === candidate.id);
    const linkedJob = latestApp ? jobs.find((j) => j.id === latestApp.job_id) : undefined;
    const linkedClient = linkedJob
      ? clients.find((c) => c.id === linkedJob.client_id)
      : latestApp?.client_id
        ? clients.find((c) => c.id === latestApp.client_id)
        : undefined;
    setTargetRole(linkedJob?.title || '');
    setTargetCompany(linkedClient?.company_name || '');
  }, [candidate?.id, docType, expRows]);

  const updateDesign = <K extends keyof DocumentTemplateInput>(
    key: K,
    value: DocumentTemplateInput[K]
  ) => {
    setDesign((prev) => ({ ...prev, [key]: value }));
    setTemplateDirty(true);
  };

  const handleSwitchDocumentType = (nextType: CandidateDocumentSlot) => {
    const matchingSaved =
      documentTemplates.find((t) => t.documentType === nextType && t.isDefault) ||
      documentTemplates.find((t) => t.documentType === nextType);
    if (matchingSaved && !templateDirty) {
      applyTemplateToEditor(`saved:${matchingSaved.id}`, matchingSaved);
      return;
    }
    if (!templateDirty && selectedTemplateKey.startsWith('preset:')) {
      const presetIdx = DEFAULT_DOCUMENT_TEMPLATES.findIndex(
        (t) => t.documentType === nextType
      );
      if (presetIdx >= 0) {
        applyTemplateToEditor(`preset:${presetIdx}`, DEFAULT_DOCUMENT_TEMPLATES[presetIdx]);
        return;
      }
    }
    setDesign((prev) => ({
      ...prev,
      documentType: nextType,
      useAnonymizedWorkHistory: nextType === 'candidate_summary',
      includeContactDetails: nextType === 'formatted_resume',
      agencySubtitle:
        nextType === 'candidate_summary'
          ? 'Speculative Talent Brief · Redacted'
          : 'Executive Search Dossier',
      sectionTitles: {
        ...prev.sectionTitles,
        summary:
          nextType === 'candidate_summary'
            ? 'Speculative Candidate Overview'
            : 'Executive Summary',
        experience:
          nextType === 'candidate_summary'
            ? 'Anonymized Sector Experience'
            : 'Professional Experience',
      },
    }));
    setTemplateDirty(true);
  };

  const handleSelectTemplateDropdown = (value: string) => {
    if (value.startsWith('saved:')) {
      const id = value.slice('saved:'.length);
      const found = documentTemplates.find((t) => t.id === id);
      if (found) applyTemplateToEditor(value, found);
    } else if (value.startsWith('preset:')) {
      const idx = Number(value.slice('preset:'.length));
      const found = DEFAULT_DOCUMENT_TEMPLATES[idx];
      if (found) applyTemplateToEditor(value, found);
    }
  };

  const handleMoveSection = (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= design.sectionOrder.length) return;
    const nextOrder = [...design.sectionOrder];
    const [moved] = nextOrder.splice(index, 1);
    nextOrder.splice(targetIdx, 0, moved);
    updateDesign('sectionOrder', nextOrder);
  };

  const isSectionEnabled = (id: DocumentSectionId): boolean => {
    switch (id) {
      case 'recruiter_notes':
        return design.includeRecruiterNotes;
      case 'summary':
        return design.includeSummarySection;
      case 'skills':
        return design.includeSkillsSection;
      case 'experience':
        return design.includeExperienceSection;
      case 'education':
        return design.includeEducation;
      case 'certifications':
        return design.includeCertificationsSection;
    }
  };

  const toggleSectionEnabled = (id: DocumentSectionId, enabled: boolean) => {
    switch (id) {
      case 'recruiter_notes':
        updateDesign('includeRecruiterNotes', enabled);
        break;
      case 'summary':
        updateDesign('includeSummarySection', enabled);
        break;
      case 'skills':
        updateDesign('includeSkillsSection', enabled);
        break;
      case 'experience':
        updateDesign('includeExperienceSection', enabled);
        break;
      case 'education':
        updateDesign('includeEducation', enabled);
        break;
      case 'certifications':
        updateDesign('includeCertificationsSection', enabled);
        break;
    }
  };

  const handleSaveCurrentTemplate = async () => {
    if (activeSavedTemplate) {
      setSavingTemplate(true);
      setError(null);
      setStatusMessage(null);
      try {
        await updateDocumentTemplate(ownerId, activeSavedTemplate.id, {
          ...design,
          name: design.name.trim() || activeSavedTemplate.name,
        });
        setTemplateDirty(false);
        setStatusMessage(`Saved changes to template "${design.name || activeSavedTemplate.name}".`);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to save template.');
      } finally {
        setSavingTemplate(false);
      }
    } else {
      setSaveAsName(design.name || 'Custom Agency Template');
      setSaveAsDescription(design.description || '');
      setSaveAsDefault(false);
      setShowSaveAsForm(true);
    }
  };

  const handleSaveAsNewTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = saveAsName.trim();
    if (!cleanName) {
      setError('Please enter a template name.');
      return;
    }
    setSavingTemplate(true);
    setError(null);
    setStatusMessage(null);
    try {
      const payload: DocumentTemplateInput = {
        ...design,
        name: cleanName,
        description: saveAsDescription.trim(),
        isDefault: saveAsDefault,
      };
      const newId = await createDocumentTemplate(ownerId, payload);
      setDesign(payload);
      setSelectedTemplateKey(`saved:${newId}`);
      setTemplateDirty(false);
      setShowSaveAsForm(false);
      setStatusMessage(`Created reusable template "${cleanName}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create template.');
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleDeleteTemplate = async (id: string) => {
    setSavingTemplate(true);
    setError(null);
    try {
      await deleteDocumentTemplate(id);
      setConfirmDeleteId(null);
      applyTemplateToEditor('preset:0', DEFAULT_DOCUMENT_TEMPLATES[0]);
      setStatusMessage('Deleted custom template.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete template.');
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleLoadStarterPresets = async () => {
    setSeedingPresets(true);
    setError(null);
    try {
      await ensureDefaultDocumentTemplates(ownerId);
      setStatusMessage('Saved starter agency document templates to your library.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save starter templates.');
    } finally {
      setSeedingPresets(false);
    }
  };

  if (!candidate) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
        <div className="mx-auto w-11 h-11 rounded-lg bg-slate-100 flex items-center justify-center text-slate-600 mb-3">
          <FileText className="w-5 h-5" />
        </div>
        <h3 className="text-base font-semibold text-slate-900">
          No candidates available to format
        </h3>
        <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
          Upload a CV or add a candidate in the ATS first, then return here to design and export Formatted Resumes and Candidate Summaries.
        </p>
      </div>
    );
  }

  const refCode = candidate.legacy_code || `EXP-${candidate.id.slice(-6).toUpperCase()}`;
  const displayName = isSummaryMode ? `Candidate Reference ${refCode}` : candidate.full_name;
  const anonymizedWork = isSummaryMode || design.useAnonymizedWorkHistory;

  const locationDisplay = isSummaryMode
    ? [candidate.city, candidate.state_province].filter(Boolean).join(', ') ||
      candidate.current_location
    : [candidate.street, candidate.city, candidate.state_province].filter(Boolean).join(', ') ||
      candidate.current_location;

  const contactItems =
    isSummaryMode || !design.includeContactDetails
      ? [
          isSummaryMode
            ? `Direct identity & employers redacted by ${design.agencyBrandName || 'Expertism'}`
            : '',
          design.includeLocation ? locationDisplay : '',
        ].filter(Boolean)
      : [
          design.includeLocation ? locationDisplay : '',
          candidate.email,
          candidate.mobile ? `Mobile: ${candidate.mobile}` : '',
          candidate.phone ? `Alt: ${candidate.phone}` : '',
          candidate.linkedin_url,
          candidate.sharepoint_url,
        ].filter(Boolean);

  const currentSlotRef =
    docType === 'candidate_summary'
      ? candidate.candidate_summary_doc
      : candidate.formatted_resume_doc;

  const recruiterNotesCombined = useMemo(
    () =>
      candNotes
        .map((n) => (n.note_type && n.note_type !== 'General' ? `[${n.note_type}] ${n.content}` : n.content))
        .filter(Boolean)
        .join('\n\n'),
    [candNotes]
  );

  const desiredCompDisplay =
    candidate.expected_salary > 0
      ? formatRandSalary(candidate.expected_salary, candidate.salary_frequency || '')
      : '';

  const buildPayloadCandidate = () => ({
    candidateNumber: refCode,
    fullName: candidate.full_name,
    currentTitle: customTagline || candidate.current_job_title,
    email: candidate.email,
    whatsappPhone: candidate.mobile,
    secondPhone: candidate.phone,
    linkedinUrl: candidate.linkedin_url,
    githubUrl: '',
    portfolioUrl: candidate.sharepoint_url,
    suburb: candidate.street,
    city: candidate.city,
    state: candidate.state_province,
    location: candidate.current_location,
    citizenship: candidate.citizenship,
    passportNumber: candidate.passport_number,
    idNumber: candidate.id_number,
    dateOfBirth: candidate.date_of_birth,
    noticePeriod: candidate.notice_period,
    currentSalary: candidate.current_salary,
    salaryFrequency: candidate.salary_frequency || '',
    desiredCompensation: desiredCompDisplay,
    yearsExperience: candidate.experience_years,
    summary: isSummaryMode ? candidate.candidate_summary : workingIntro,
    speculativePitch: isSummaryMode ? workingIntro : candidate.speculative_pitch || '',
    skills: candidate.skill_set,
    workHistory: expRows.map((w, idx) => ({
      company: w.company,
      role: w.job_title,
      period: formatWorkPeriod(w),
      industry: w.industry || '',
      highlights: anonymizedWork ? w.summary : workingWorkTexts[idx] ?? w.summary,
      anonymizedSummary: anonymizedWork
        ? workingWorkTexts[idx] ?? w.anonymized_summary ?? w.summary
        : w.anonymized_summary ?? w.summary,
    })),
    education: eduRows.map((e) => ({
      institution: e.institution,
      degree: e.major && !e.degree.toLowerCase().includes(e.major.toLowerCase())
        ? `${e.degree}${e.degree ? ' · ' : ''}${e.major}`
        : e.degree || e.major || 'Qualification',
      year: formatEducationYear(e),
    })),
    certifications: candidate.certifications,
    languages: candidate.languages || [],
    recruiterNotes: recruiterNotesCombined,
  });

  const buildCustomizationPayload = () => ({
    templateStyle: design.layoutStyle === 'classic' ? 'classic' : 'executive',
    layoutStyle: design.layoutStyle,
    accentColor: design.accentColor,
    fontFamily: design.fontFamily,
    headerAlignment: design.headerAlignment,
    sectionHeadingStyle: design.sectionHeadingStyle,
    density: design.density,
    skillsLayout: design.skillsLayout,
    agencyBrandName: design.agencyBrandName.trim() || 'Expertism',
    agencySubtitle: design.agencySubtitle.trim(),
    footerText: design.footerText.trim(),
    confidentialityClause: design.confidentialityClause.trim(),
    includeAgencyHeader: design.includeAgencyHeader,
    includeFooter: design.includeFooter,
    includeContactDetails: !isSummaryMode && design.includeContactDetails,
    includeLocation: design.includeLocation,
    includeIdAndCitizenship: design.includeIdAndCitizenship,
    includeSalaryAndNotice: design.includeSalaryAndNotice,
    useAnonymizedWorkHistory: anonymizedWork,
    includeSummarySection: design.includeSummarySection,
    includeSkillsSection: design.includeSkillsSection,
    includeExperienceSection: design.includeExperienceSection,
    includeEducation: design.includeEducation,
    includeCertificationsSection: design.includeCertificationsSection,
    includeRecruiterNotes: design.includeRecruiterNotes,
    sectionOrder: design.sectionOrder,
    sectionTitles: design.sectionTitles,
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
      if (data.error) throw new Error(data.error);
      if (data.summary) setWorkingIntro(data.summary);
      if (Array.isArray(data.polishedHighlights)) {
        setWorkingWorkTexts(
          expRows.map((w, i) => data.polishedHighlights?.[i] ?? w.summary)
        );
      }
      setHasEdits(true);
      setStatusMessage(
        isSummaryMode
          ? 'Polished discreet speculative copy with company & PII stripped.'
          : 'Polished executive summary and role achievements.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to polish copy.');
    } finally {
      setIsPolishing(false);
    }
  };

  const handleRevertEdits = () => {
    setCustomTagline(candidate.current_job_title || '');
    setWorkingIntro(
      isSummaryMode
        ? candidate.speculative_pitch || candidate.candidate_summary
        : candidate.candidate_summary
    );
    setWorkingWorkTexts(
      expRows.map((w) => (isSummaryMode ? w.anonymized_summary || w.summary : w.summary))
    );
    setHasEdits(false);
  };

  const handleSaveToProfile = async () => {
    setSavingCopy(true);
    setError(null);
    try {
      await updateCandidateRecord(
        ownerId,
        candidate.id,
        {
          ...candidate,
          current_job_title: customTagline.trim() || candidate.current_job_title,
          candidate_summary: isSummaryMode ? candidate.candidate_summary : workingIntro,
          speculative_pitch: isSummaryMode ? workingIntro : candidate.speculative_pitch,
        },
        expRows.length
      );

      // Persist edited work history highlights/anonymized summaries back to candidate_experience rows
      const expUpdates: Promise<void>[] = [];
      expRows.forEach((row, idx) => {
        const editedText = workingWorkTexts[idx];
        if (typeof editedText !== 'string') return;
        const currentField = anonymizedWork ? row.anonymized_summary || row.summary : row.summary;
        if (editedText !== currentField) {
          expUpdates.push(
            updateCandidateExperienceRecord(ownerId, row.id, {
              candidate_id: candidate.id,
              job_title: row.job_title,
              company: row.company,
              start_date: row.start_date,
              end_date: row.end_date,
              is_current: row.is_current,
              summary: anonymizedWork ? row.summary : editedText,
              industry: row.industry || '',
              anonymized_summary: anonymizedWork ? editedText : row.anonymized_summary || row.summary,
            })
          );
        }
      });
      if (expUpdates.length > 0) {
        await Promise.all(expUpdates);
        const refreshedExp = await fetchCandidateExperience(ownerId, candidate.id);
        setExpRows(refreshedExp);
      }

      setHasEdits(false);
      setStatusMessage('Saved content edits back to candidate profile and work history.');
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
          customization: buildCustomizationPayload(),
        }),
      });
      if (!res.ok) {
        await parseApiJsonResponse<unknown>(res, 'Failed to generate Word document');
      }
      const blob = await res.blob();
      const fileName = isSummaryMode
        ? `${refCode}_Candidate_Summary.docx`
        : `${candidate.full_name.replace(/[^a-zA-Z0-9_-]+/g, '_')}_Formatted_Resume.docx`;

      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      link.click();
      URL.revokeObjectURL(url);

      // Save generated Word doc to candidate's attachments with qualification flag
      const targetLabel = isSummaryMode ? 'Candidate Summary' : 'Formatted CV';
      const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
      let savedAtt: CandidateAttachment | null = null;
      if (idToken) {
        const fd = new FormData();
        fd.append(
          'file',
          new File([blob], fileName, {
            type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          })
        );
        fd.append('label', targetLabel);
        const attRes = await fetch(`/api/candidates/${candidate.id}/attachments`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${idToken}` },
          body: fd,
        });
        const attData = await parseApiJsonResponse<CandidateAttachment & { error?: string }>(
          attRes,
          'Failed to store generated document attachment'
        );
        if (!attData.error) {
          savedAtt = attData;
        }
      }

      if (savedAtt) {
        const remainingAtts = (candidate.attachments || []).filter(
          (att) => att.label !== targetLabel
        );
        const nextAttachments = [...remainingAtts, savedAtt];
        await updateCandidateAttachmentsAndFlags({
          ownerId,
          candidate,
          attachments: nextAttachments,
          activitySummary: `Generated & saved "${fileName}" (${targetLabel}) using "${design.name}"`,
          experienceCount: expRows.length,
        });
        await updateCandidateRecord(
          ownerId,
          candidate.id,
          {
            ...candidate,
            attachments: nextAttachments,
            formatted_resume_generated: isSummaryMode
              ? Boolean(candidate.formatted_resume_generated)
              : true,
            candidate_summary_generated: isSummaryMode
              ? true
              : Boolean(candidate.candidate_summary_generated),
          },
          expRows.length
        );
      }

      await logActivity({
        ownerId,
        entityType: 'Candidate',
        entityId: candidate.id,
        entityName: candidate.full_name,
        actionType: 'Document Generated',
        summary: `Exported ${isSummaryMode ? 'Candidate Summary' : 'Formatted Resume'} (.docx) using "${design.name}"`,
      });
      setStatusMessage(
        `Downloaded styled Word (.docx) and saved "${targetLabel}" attachment to candidate record.`
      );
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
            customization: buildCustomizationPayload(),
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
      if (data.error) throw new Error(data.error);

      await updateCandidateDocumentSlot({
        ownerId,
        candidate,
        slot: docType,
        docRef: {
          fileName: data.fileName,
          url: data.url,
          sizeBytes: data.sizeBytes,
          uploadedAt: data.uploadedAt,
        },
        systemGenerated: autoGenerate,
        experienceCount: expRows.length,
      });
      setStatusMessage(
        `Saved "${data.fileName}" as "${
          isSummaryMode ? 'Candidate Summary' : 'Formatted CV'
        }" on candidate record.`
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
      entityName: candidate.full_name,
      actionType: 'Document Generated',
      summary: `Printed ${isSummaryMode ? 'Candidate Summary' : 'Formatted Resume'} for ${candidate.full_name}`,
    });
  };

  const handleCopyMarkdown = async () => {
    const mdLines = [
      design.includeAgencyHeader
        ? `**${design.agencyBrandName || 'Expertism'} · ${
            design.agencySubtitle || (isSummaryMode ? 'Candidate Summary' : 'Formatted Resume')
          } (${refCode})**`
        : '',
      `# ${displayName}`,
      customTagline ? `**${customTagline}**` : '',
      contactItems.join(' · '),
      '',
    ];

    for (const sId of design.sectionOrder) {
      if (sId === 'recruiter_notes' && design.includeRecruiterNotes && recruiterNotesCombined) {
        mdLines.push(`## ${design.sectionTitles.recruiter_notes}\n${recruiterNotesCombined}\n`);
      }
      if (sId === 'summary' && design.includeSummarySection && workingIntro) {
        mdLines.push(`## ${design.sectionTitles.summary}\n${workingIntro}\n`);
      }
      if (sId === 'skills' && design.includeSkillsSection && candidate.skill_set.length) {
        mdLines.push(`## ${design.sectionTitles.skills}\n${candidate.skill_set.join(' · ')}\n`);
      }
      if (sId === 'experience' && design.includeExperienceSection && expRows.length) {
        const expText = expRows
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
            return `### ${w.job_title} — ${org} (${formatWorkPeriod(w)})\n${bullets}`;
          })
          .join('\n\n');
        mdLines.push(`## ${design.sectionTitles.experience}\n${expText}\n`);
      }
      if (sId === 'education' && design.includeEducation && eduRows.length) {
        const eduText = eduRows
          .map((e) => {
            const yr = formatEducationYear(e);
            const deg = [e.degree, e.major].filter(Boolean).join(' · ') || 'Qualification';
            return `- **${deg}** · ${
              isSummaryMode ? 'Accredited Tertiary Institution' : e.institution
            }${yr ? ` (${yr})` : ''}`;
          })
          .join('\n');
        mdLines.push(`## ${design.sectionTitles.education}\n${eduText}\n`);
      }
    }

    await navigator.clipboard.writeText(mdLines.filter(Boolean).join('\n').trim());
    setCopiedMd(true);
    setTimeout(() => setCopiedMd(false), 2000);
  };

  const salaryLine = formatRandSalary(candidate.current_salary, candidate.salary_frequency || '');
  const accentHex = /^#[0-9A-Fa-f]{6}$/.test(design.accentColor)
    ? design.accentColor
    : '#1D4ED8';
  const accentTint = hexWithAlpha(accentHex, '14');

  const sheetFontClass =
    design.fontFamily === 'serif'
      ? 'font-serif'
      : design.fontFamily === 'editorial'
        ? 'font-display'
        : 'font-sans';

  const sheetPaddingClass =
    design.density === 'compact'
      ? 'p-6 sm:p-8'
      : design.density === 'spacious'
        ? 'p-10 sm:p-14'
        : 'p-8 sm:p-11';

  const sectionGapClass =
    design.density === 'compact'
      ? 'mt-4'
      : design.density === 'spacious'
        ? 'mt-8'
        : 'mt-6';

  const renderSectionHeading = (title: string) => {
    if (design.sectionHeadingStyle === 'shaded_bar') {
      return (
        <h2
          className="text-xs font-bold uppercase tracking-wider px-3 py-1.5 rounded-r-md border-l-4"
          style={{
            backgroundColor: accentTint,
            borderLeftColor: accentHex,
            color: accentHex,
          }}
        >
          {title}
        </h2>
      );
    }
    if (design.sectionHeadingStyle === 'minimal_caps') {
      return (
        <h2 className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-900 pb-1">
          {title}
        </h2>
      );
    }
    return (
      <h2
        className="text-xs font-bold uppercase tracking-wider pb-1.5 border-b"
        style={{ color: accentHex, borderBottomColor: hexWithAlpha(accentHex, '55') }}
      >
        {title}
      </h2>
    );
  };

  return (
    <div className="space-y-5">
      {/* Live Qualification Checklist Banner for Selected Candidate */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden no-print">
        <QualificationChecklistBanner candidate={candidate} experienceCount={expRows.length} />
      </div>

      {/* Top Studio Workspace Bar: Candidate + Document Slot + Saved Template Library */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 no-print space-y-3">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1 min-w-0">
            <div className="sm:w-64 shrink-0">
              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                Candidate Record
              </label>
              <select
                value={candidate.id}
                onChange={(e) => onSelectCandidate(e.target.value)}
                className="w-full px-3 py-1.5 text-sm bg-white border border-slate-200 rounded-lg"
              >
                {candidates.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.legacy_code} · {c.full_name}
                  </option>
                ))}
              </select>
            </div>

            <div className="shrink-0">
              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                Document Type
              </label>
              <div className="inline-flex p-0.5 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => handleSwitchDocumentType('formatted_resume')}
                  className={`py-1.5 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    docType === 'formatted_resume'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  1. Formatted Resume
                </button>
                <button
                  type="button"
                  onClick={() => handleSwitchDocumentType('candidate_summary')}
                  className={`py-1.5 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    docType === 'candidate_summary'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  2. Candidate Summary
                </button>
              </div>
            </div>

            <div className="flex-1 min-w-0">
              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                Design Template {templateDirty ? '· Unsaved changes' : ''}
              </label>
              <select
                value={selectedTemplateKey}
                onChange={(e) => handleSelectTemplateDropdown(e.target.value)}
                className="w-full px-3 py-1.5 text-sm bg-white border border-slate-200 rounded-lg"
              >
                {documentTemplates.length > 0 && (
                  <optgroup label="Saved Agency Templates">
                    {documentTemplates.map((tpl) => (
                      <option key={tpl.id} value={`saved:${tpl.id}`}>
                        {tpl.name}
                        {tpl.isDefault ? ' (Default)' : ''} ·{' '}
                        {tpl.documentType === 'candidate_summary' ? 'Summary' : 'Resume'}
                      </option>
                    ))}
                  </optgroup>
                )}
                <optgroup label="Built-In Presets">
                  {DEFAULT_DOCUMENT_TEMPLATES.map((preset, idx) => (
                    <option key={preset.name} value={`preset:${idx}`}>
                      Preset: {preset.name}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-2 shrink-0">
            {documentTemplates.length === 0 && (
              <button
                type="button"
                disabled={seedingPresets}
                onClick={handleLoadStarterPresets}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5 text-blue-700" />
                {seedingPresets ? 'Saving...' : 'Save Starter Library'}
              </button>
            )}

            <button
              type="button"
              disabled={savingTemplate}
              onClick={handleSaveCurrentTemplate}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <Save className="w-3.5 h-3.5" />
              {savingTemplate
                ? 'Saving...'
                : activeSavedTemplate
                  ? 'Save Template'
                  : 'Save to Library'}
            </button>

            <button
              type="button"
              onClick={() => {
                setSaveAsName(`${design.name || 'Template'} Copy`);
                setSaveAsDescription(design.description || '');
                setSaveAsDefault(false);
                setShowSaveAsForm((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Save As New
            </button>

            {activeSavedTemplate && (
              confirmDeleteId === activeSavedTemplate.id ? (
                <button
                  type="button"
                  disabled={savingTemplate}
                  onClick={() => handleDeleteTemplate(activeSavedTemplate.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg whitespace-nowrap shrink-0"
                >
                  Confirm Delete
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteId(activeSavedTemplate.id)}
                  aria-label="Delete selected template"
                  className="p-2 text-slate-500 hover:text-red-600 border border-slate-200 rounded-lg hover:bg-red-50 transition-colors shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )
            )}
          </div>
        </div>

        {showSaveAsForm && (
          <form
            onSubmit={handleSaveAsNewTemplate}
            className="pt-3 border-t border-slate-200 grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
          >
            <div className="md:col-span-4">
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                New Template Name *
              </label>
              <input
                type="text"
                required
                value={saveAsName}
                onChange={(e) => setSaveAsName(e.target.value)}
                placeholder="e.g. Executive FinTech Formal CV"
                className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded-lg"
              />
            </div>
            <div className="md:col-span-5">
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                Description
              </label>
              <input
                type="text"
                value={saveAsDescription}
                onChange={(e) => setSaveAsDescription(e.target.value)}
                placeholder="When recruiters should select this design"
                className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded-lg"
              />
            </div>
            <div className="md:col-span-3 flex items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={saveAsDefault}
                  onChange={(e) => setSaveAsDefault(e.target.checked)}
                  className="rounded border-slate-300 text-blue-700"
                />
                Default
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowSaveAsForm(false)}
                  className="px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingTemplate}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
                >
                  Create
                </button>
              </div>
            </div>
          </form>
        )}
      </section>

      <div className="flex flex-col xl:flex-row gap-6 items-start">
        {/* Left Customization Designer Panel */}
        <aside className="w-full xl:w-[420px] shrink-0 bg-white border border-slate-200 rounded-xl overflow-hidden no-print">
          {/* Designer Sub-Tabs */}
          <div className="grid grid-cols-3 border-b border-slate-200 bg-slate-50/70">
            <button
              type="button"
              onClick={() => setDesignerTab('design')}
              className={`py-2.5 px-2 text-xs font-medium inline-flex items-center justify-center gap-1.5 border-b-2 transition-colors whitespace-nowrap ${
                designerTab === 'design'
                  ? 'border-blue-700 text-blue-700 bg-white'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <Palette className="w-3.5 h-3.5" />
              Design
            </button>
            <button
              type="button"
              onClick={() => setDesignerTab('sections')}
              className={`py-2.5 px-2 text-xs font-medium inline-flex items-center justify-center gap-1.5 border-b-2 transition-colors whitespace-nowrap ${
                designerTab === 'sections'
                  ? 'border-blue-700 text-blue-700 bg-white'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Sections
            </button>
            <button
              type="button"
              onClick={() => setDesignerTab('content')}
              className={`py-2.5 px-2 text-xs font-medium inline-flex items-center justify-center gap-1.5 border-b-2 transition-colors whitespace-nowrap ${
                designerTab === 'content'
                  ? 'border-blue-700 text-blue-700 bg-white'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <PenLine className="w-3.5 h-3.5" />
              Content
            </button>
          </div>

          <div className="p-5 space-y-5 max-h-[68vh] overflow-y-auto">
            {/* TAB 1: DESIGN & BRAND */}
            {designerTab === 'design' && (
              <div className="space-y-4">
                {activeSavedTemplate && (
                  <div className="grid grid-cols-1 gap-2.5 pb-3 border-b border-slate-200">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Template Name
                      </label>
                      <input
                        type="text"
                        value={design.name}
                        onChange={(e) => updateDesign('name', e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
                      />
                    </div>
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={design.isDefault}
                        onChange={(e) => updateDesign('isDefault', e.target.checked)}
                        className="rounded border-slate-300 text-blue-700"
                      />
                      <span>Default template for {isSummaryMode ? 'Candidate Summaries' : 'Formatted Resumes'}</span>
                    </label>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Layout Preset
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: 'executive', label: 'Expertism Exec' },
                        { id: 'classic', label: 'Minimal Classic' },
                        { id: 'modern_split', label: 'Modern Band' },
                        { id: 'compact_brief', label: 'Compact Brief' },
                      ] as { id: DocumentLayoutStyle; label: string }[]
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => updateDesign('layoutStyle', opt.id)}
                        className={`py-2 px-2.5 text-xs font-medium rounded-lg border text-left transition-colors whitespace-nowrap ${
                          design.layoutStyle === opt.id
                            ? 'border-blue-700 bg-blue-50/70 text-blue-800'
                            : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Accent Color
                  </label>
                  <div className="flex items-center gap-2 flex-wrap">
                    {ACCENT_SWATCHES.map((sw) => (
                      <button
                        key={sw.hex}
                        type="button"
                        title={sw.label}
                        onClick={() => updateDesign('accentColor', sw.hex)}
                        className={`w-7 h-7 rounded-md border flex items-center justify-center transition-transform ${
                          accentHex.toUpperCase() === sw.hex
                            ? 'ring-2 ring-offset-1 ring-slate-900 border-white scale-105'
                            : 'border-slate-200'
                        }`}
                        style={{ backgroundColor: sw.hex }}
                      >
                        {accentHex.toUpperCase() === sw.hex && (
                          <Check className="w-3.5 h-3.5 text-white" />
                        )}
                      </button>
                    ))}
                    <div className="flex items-center gap-1.5 ml-auto">
                      <input
                        type="color"
                        value={accentHex}
                        onChange={(e) => updateDesign('accentColor', e.target.value.toUpperCase())}
                        aria-label="Pick custom accent color"
                        className="w-7 h-7 p-0 border border-slate-200 rounded cursor-pointer bg-white"
                      />
                      <input
                        type="text"
                        value={design.accentColor}
                        onChange={(e) => updateDesign('accentColor', e.target.value.toUpperCase())}
                        maxLength={7}
                        className="w-20 px-2 py-1 text-xs font-mono-tabular border border-slate-200 rounded-md"
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Typography
                    </label>
                    <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                      {(
                        [
                          { id: 'sans', label: 'Sans' },
                          { id: 'serif', label: 'Serif' },
                          { id: 'editorial', label: 'Display' },
                        ] as { id: DocumentFontFamily; label: string }[]
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => updateDesign('fontFamily', f.id)}
                          className={`py-1 text-[11px] font-medium rounded-md transition-colors ${
                            design.fontFamily === f.id
                              ? 'bg-white text-slate-900 shadow-sm'
                              : 'text-slate-600'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Page Density
                    </label>
                    <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                      {(
                        [
                          { id: 'compact', label: 'Tight' },
                          { id: 'standard', label: 'Std' },
                          { id: 'spacious', label: 'Airy' },
                        ] as { id: DocumentDensity; label: string }[]
                      ).map((d) => (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => updateDesign('density', d.id)}
                          className={`py-1 text-[11px] font-medium rounded-md transition-colors ${
                            design.density === d.id
                              ? 'bg-white text-slate-900 shadow-sm'
                              : 'text-slate-600'
                          }`}
                        >
                          {d.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Header Alignment
                    </label>
                    <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                      {(
                        [
                          { id: 'left', label: 'Left' },
                          { id: 'center', label: 'Center' },
                        ] as { id: DocumentHeaderAlignment; label: string }[]
                      ).map((a) => (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() => updateDesign('headerAlignment', a.id)}
                          className={`py-1 text-[11px] font-medium rounded-md transition-colors ${
                            design.headerAlignment === a.id
                              ? 'bg-white text-slate-900 shadow-sm'
                              : 'text-slate-600'
                          }`}
                        >
                          {a.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Skills Display
                    </label>
                    <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                      {(
                        [
                          { id: 'inline_dots', label: 'Inline' },
                          { id: 'columns', label: '3-Col Grid' },
                        ] as { id: DocumentSkillsLayout; label: string }[]
                      ).map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => updateDesign('skillsLayout', s.id)}
                          className={`py-1 text-[11px] font-medium rounded-md transition-colors ${
                            design.skillsLayout === s.id
                              ? 'bg-white text-slate-900 shadow-sm'
                              : 'text-slate-600'
                          }`}
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Section Heading Style
                  </label>
                  <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                    {(
                      [
                        { id: 'underline', label: 'Underline' },
                        { id: 'shaded_bar', label: 'Shaded Bar' },
                        { id: 'minimal_caps', label: 'Minimal' },
                      ] as { id: DocumentHeadingStyle; label: string }[]
                    ).map((h) => (
                      <button
                        key={h.id}
                        type="button"
                        onClick={() => updateDesign('sectionHeadingStyle', h.id)}
                        className={`py-1.5 text-[11px] font-medium rounded-md transition-colors ${
                          design.sectionHeadingStyle === h.id
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600'
                        }`}
                      >
                        {h.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Branding Header / Footer / Confidentiality */}
                <div className="pt-3 border-t border-slate-200 space-y-2.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Branding Header &amp; Footer Copy
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Brand Name
                      </label>
                      <input
                        type="text"
                        value={design.agencyBrandName}
                        onChange={(e) => updateDesign('agencyBrandName', e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Header Subtitle
                      </label>
                      <input
                        type="text"
                        value={design.agencySubtitle}
                        onChange={(e) => updateDesign('agencySubtitle', e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Page Footer Text
                    </label>
                    <input
                      type="text"
                      value={design.footerText}
                      onChange={(e) => updateDesign('footerText', e.target.value)}
                      placeholder="Appears in Word/PDF page footer"
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Confidentiality Disclaimer
                    </label>
                    <textarea
                      rows={2}
                      value={design.confidentialityClause}
                      onChange={(e) => updateDesign('confidentialityClause', e.target.value)}
                      placeholder="Optional terms & confidentiality notice at bottom of document"
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: SECTIONS & FIELDS */}
            {designerTab === 'sections' && (
              <div className="space-y-4">
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Section Order &amp; Custom Headings
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        updateDesign('sectionOrder', [...DOCUMENT_SECTION_IDS]);
                        updateDesign('sectionTitles', { ...DEFAULT_DOCUMENT_SECTION_TITLES });
                      }}
                      className="text-[11px] text-blue-700 hover:text-blue-800"
                    >
                      Reset order
                    </button>
                  </div>

                  <div className="space-y-2">
                    {design.sectionOrder.map((secId, idx) => {
                      const enabled = isSectionEnabled(secId);
                      return (
                        <div
                          key={secId}
                          className={`p-2.5 rounded-lg border transition-colors ${
                            enabled
                              ? 'bg-white border-slate-200'
                              : 'bg-slate-50 border-slate-200/70 opacity-70'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-1.5">
                            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={enabled}
                                onChange={(e) => toggleSectionEnabled(secId, e.target.checked)}
                                className="rounded border-slate-300 text-blue-700"
                              />
                              <span>{SECTION_DESCRIPTIONS[secId]}</span>
                            </label>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => handleMoveSection(idx, -1)}
                                aria-label={`Move ${secId} up`}
                                className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-30 rounded hover:bg-slate-100"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === design.sectionOrder.length - 1}
                                onClick={() => handleMoveSection(idx, 1)}
                                aria-label={`Move ${secId} down`}
                                className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-30 rounded hover:bg-slate-100"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                          <input
                            type="text"
                            value={design.sectionTitles[secId]}
                            onChange={(e) =>
                              updateDesign('sectionTitles', {
                                ...design.sectionTitles,
                                [secId]: e.target.value,
                              })
                            }
                            placeholder="Custom section heading"
                            className="w-full px-2.5 py-1 text-xs border border-slate-200 rounded-md bg-slate-50/50 focus:bg-white"
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-200 space-y-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Header, Privacy &amp; Compliance Fields
                  </p>
                  <label className="flex items-center justify-between text-xs text-slate-700 cursor-pointer">
                    <span>Agency presentation header</span>
                    <input
                      type="checkbox"
                      checked={design.includeAgencyHeader}
                      onChange={(e) => updateDesign('includeAgencyHeader', e.target.checked)}
                      className="rounded border-slate-300 text-blue-700"
                    />
                  </label>
                  <label className="flex items-center justify-between text-xs text-slate-700 cursor-pointer">
                    <span>Page footer bar</span>
                    <input
                      type="checkbox"
                      checked={design.includeFooter}
                      onChange={(e) => updateDesign('includeFooter', e.target.checked)}
                      className="rounded border-slate-300 text-blue-700"
                    />
                  </label>
                  <label className="flex items-center justify-between text-xs text-slate-700 cursor-pointer">
                    <span>Contact details &amp; links</span>
                    <input
                      type="checkbox"
                      disabled={isSummaryMode}
                      checked={!isSummaryMode && design.includeContactDetails}
                      onChange={(e) => updateDesign('includeContactDetails', e.target.checked)}
                      className="rounded border-slate-300 text-blue-700 disabled:opacity-40"
                    />
                  </label>
                  <label className="flex items-center justify-between text-xs text-slate-700 cursor-pointer">
                    <span>Location ({isSummaryMode ? 'City / Province' : 'Full'})</span>
                    <input
                      type="checkbox"
                      checked={design.includeLocation}
                      onChange={(e) => updateDesign('includeLocation', e.target.checked)}
                      className="rounded border-slate-300 text-blue-700"
                    />
                  </label>
                  <label className="flex items-center justify-between text-xs text-slate-700 cursor-pointer">
                    <span>Citizenship &amp; ID compliance</span>
                    <input
                      type="checkbox"
                      checked={design.includeIdAndCitizenship}
                      onChange={(e) => updateDesign('includeIdAndCitizenship', e.target.checked)}
                      className="rounded border-slate-300 text-blue-700"
                    />
                  </label>
                  <label className="flex items-center justify-between text-xs text-slate-700 cursor-pointer">
                    <span>Salary (Rand) &amp; Notice Period</span>
                    <input
                      type="checkbox"
                      checked={design.includeSalaryAndNotice}
                      onChange={(e) => updateDesign('includeSalaryAndNotice', e.target.checked)}
                      className="rounded border-slate-300 text-blue-700"
                    />
                  </label>
                  <label className="flex items-center justify-between text-xs text-slate-700 cursor-pointer">
                    <span>Anonymize employers (Industry only)</span>
                    <input
                      type="checkbox"
                      disabled={isSummaryMode}
                      checked={anonymizedWork}
                      onChange={(e) => updateDesign('useAnonymizedWorkHistory', e.target.checked)}
                      className="rounded border-slate-300 text-blue-700 disabled:opacity-40"
                    />
                  </label>
                </div>
              </div>
            )}

            {/* TAB 3: CONTENT COPY */}
            {designerTab === 'content' && (
              <div className="space-y-3.5">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Target Role
                    </label>
                    <input
                      type="text"
                      value={targetRole}
                      onChange={(e) => setTargetRole(e.target.value)}
                      placeholder="Role title"
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Target Client
                    </label>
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
                    Candidate Title / Headline
                  </label>
                  <input
                    type="text"
                    value={customTagline}
                    onChange={(e) => {
                      setCustomTagline(e.target.value);
                      setHasEdits(true);
                    }}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {design.sectionTitles.summary}
                  </label>
                  <textarea
                    rows={4}
                    value={workingIntro}
                    onChange={(e) => {
                      setWorkingIntro(e.target.value);
                      setHasEdits(true);
                    }}
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg leading-relaxed"
                  />
                </div>

                {loadingRelations && (
                  <p className="text-xs text-slate-500">Loading work &amp; education records...</p>
                )}

                {expRows.length > 0 && (
                  <div className="pt-2 border-t border-slate-200 space-y-2.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Role Bullets ({anonymizedWork ? 'Anonymized' : 'Formal'})
                    </p>
                    {expRows.map((item, idx) => (
                      <div key={item.id || idx} className="space-y-1">
                        <label className="block text-[11px] font-medium text-slate-700 truncate">
                          {item.job_title} ·{' '}
                          {anonymizedWork
                            ? `${item.industry || 'Confidential Sector'} Employer`
                            : item.company}
                        </label>
                        <textarea
                          rows={3}
                          value={workingWorkTexts[idx] ?? ''}
                          onChange={(e) => {
                            const next = [...workingWorkTexts];
                            next[idx] = e.target.value;
                            setWorkingWorkTexts(next);
                            setHasEdits(true);
                          }}
                          className="w-full px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg leading-relaxed"
                        />
                      </div>
                    ))}
                  </div>
                )}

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
                      {savingCopy ? 'Saving...' : 'Save Text to Candidate DB'}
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
            )}
          </div>

          {/* Export Actions Footer */}
          <div className="p-5 bg-slate-50/70 border-t border-slate-200 space-y-2.5">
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

            <div className="p-3 bg-white border border-slate-200 rounded-lg space-y-2">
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

        {/* Right Live WYSIWYG Document Sheet */}
        <div className="flex-1 min-w-0 w-full">
          <article
            className={`max-w-[820px] mx-auto bg-white border border-slate-200 rounded-xl overflow-hidden print-only-sheet ${sheetFontClass}`}
          >
            {design.layoutStyle === 'modern_split' && (
              <div className="h-2 w-full" style={{ backgroundColor: accentHex }} />
            )}

            <div className={sheetPaddingClass}>
              {design.includeAgencyHeader && (
                <div className="flex items-center justify-between gap-4 pb-3.5 mb-5 border-b border-slate-200 text-xs text-slate-500">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-bold tracking-tight" style={{ color: accentHex }}>
                      {design.agencyBrandName || 'Expertism'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="truncate">
                      {design.agencySubtitle ||
                        (isSummaryMode
                          ? 'Speculative Candidate Summary'
                          : 'Formatted Resume')}{' '}
                      · Ref {refCode}
                    </span>
                  </div>
                  <div className="text-right truncate shrink-0">
                    {[targetRole, targetCompany].filter(Boolean).join(' · ') ||
                      (isSummaryMode ? 'Confidential Talent Presentation' : 'Executive Dossier')}
                  </div>
                </div>
              )}

              <header
                className={`pb-5 border-b border-slate-200 ${
                  design.headerAlignment === 'center' ? 'text-center' : 'text-left'
                }`}
              >
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
                  {displayName}
                </h1>
                {customTagline && (
                  <p className="mt-1 text-base font-medium" style={{ color: accentHex }}>
                    {customTagline}
                  </p>
                )}
                {contactItems.length > 0 && (
                  <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                    {contactItems.join(' · ')}
                  </p>
                )}

                <div
                  className={`mt-2.5 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600 font-mono-tabular ${
                    design.headerAlignment === 'center' ? 'justify-center' : ''
                  } ${design.layoutStyle === 'compact_brief' ? 'p-2.5 rounded-md' : ''}`}
                  style={
                    design.layoutStyle === 'compact_brief'
                      ? { backgroundColor: accentTint }
                      : undefined
                  }
                >
                  {candidate.experience_years > 0 && (
                    <span>{candidate.experience_years} yrs experience</span>
                  )}
                  {design.includeSalaryAndNotice && candidate.notice_period && (
                    <span>Notice: {candidate.notice_period}</span>
                  )}
                  {design.includeSalaryAndNotice && salaryLine && (
                    <span>Current Comp: {salaryLine}</span>
                  )}
                  {design.includeSalaryAndNotice && desiredCompDisplay && (
                    <span>Target: {desiredCompDisplay}</span>
                  )}
                  {design.includeIdAndCitizenship && candidate.citizenship && (
                    <span>Citizenship: {candidate.citizenship}</span>
                  )}
                  {!isSummaryMode && design.includeIdAndCitizenship && candidate.id_number && (
                    <span>ID: {candidate.id_number}</span>
                  )}
                  {!isSummaryMode &&
                    design.includeIdAndCitizenship &&
                    candidate.passport_number && (
                      <span>Passport: {candidate.passport_number}</span>
                    )}
                  {!isSummaryMode && design.includeIdAndCitizenship && candidate.date_of_birth && (
                    <span>DOB: {candidate.date_of_birth}</span>
                  )}
                </div>
              </header>

              {/* Dynamically Ordered & Styled Content Sections */}
              {design.sectionOrder.map((secId) => {
                if (secId === 'recruiter_notes') {
                  if (!design.includeRecruiterNotes || !recruiterNotesCombined) return null;
                  return (
                    <section key={secId} className={sectionGapClass}>
                      {renderSectionHeading(design.sectionTitles.recruiter_notes)}
                      <div
                        className="mt-2.5 p-3.5 rounded-md border border-slate-200 text-sm text-slate-700 leading-relaxed whitespace-pre-line"
                        style={{ backgroundColor: '#F8FAFC' }}
                      >
                        {recruiterNotesCombined}
                      </div>
                    </section>
                  );
                }

                if (secId === 'summary') {
                  if (!design.includeSummarySection || !workingIntro) return null;
                  return (
                    <section key={secId} className={sectionGapClass}>
                      {renderSectionHeading(design.sectionTitles.summary)}
                      <p className="mt-2.5 text-sm text-slate-700 leading-relaxed whitespace-pre-line">
                        {workingIntro}
                      </p>
                    </section>
                  );
                }

                if (secId === 'skills') {
                  if (!design.includeSkillsSection || candidate.skill_set.length === 0) return null;
                  return (
                    <section key={secId} className={sectionGapClass}>
                      {renderSectionHeading(design.sectionTitles.skills)}
                      {design.skillsLayout === 'columns' ? (
                        <ul className="mt-2.5 grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1.5 text-sm text-slate-700">
                          {candidate.skill_set.map((sk, idx) => (
                            <li key={idx} className="flex items-center gap-1.5 truncate">
                              <span
                                className="w-1.5 h-1.5 rounded-xs shrink-0"
                                style={{ backgroundColor: accentHex }}
                              />
                              <span className="truncate">{sk}</span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="mt-2.5 text-sm text-slate-700 leading-relaxed">
                          {candidate.skill_set.join(' · ')}
                        </p>
                      )}
                    </section>
                  );
                }

                if (secId === 'experience') {
                  if (!design.includeExperienceSection || expRows.length === 0) return null;
                  return (
                    <section key={secId} className={sectionGapClass}>
                      {renderSectionHeading(design.sectionTitles.experience)}
                      <div className="mt-3 space-y-4">
                        {expRows.map((item, idx) => {
                          const orgName = anonymizedWork
                            ? `${item.industry || 'Confidential Sector'} Employer`
                            : item.company;
                          const bullets = (workingWorkTexts[idx] ?? '')
                            .split('\n')
                            .map((line) => line.replace(/^[•\-*]\s*/, '').trim())
                            .filter(Boolean);
                          const periodLabel = formatWorkPeriod(item);
                          return (
                            <div key={item.id || idx}>
                              <div className="flex flex-wrap items-baseline justify-between gap-2">
                                <div className="text-sm font-semibold text-slate-900">
                                  {item.job_title}
                                  {orgName ? (
                                    <span className="font-normal text-slate-600"> — {orgName}</span>
                                  ) : null}
                                </div>
                                {periodLabel && (
                                  <span className="text-xs text-slate-500 font-mono-tabular shrink-0">
                                    {periodLabel}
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
                  );
                }

                if (secId === 'education') {
                  if (!design.includeEducation || eduRows.length === 0) return null;
                  return (
                    <section key={secId} className={sectionGapClass}>
                      {renderSectionHeading(design.sectionTitles.education)}
                      <div className="mt-2.5 space-y-2">
                        {eduRows.map((edu, idx) => {
                          const yrLabel = formatEducationYear(edu);
                          const degLabel =
                            [edu.degree, edu.major].filter(Boolean).join(' · ') || 'Qualification';
                          return (
                            <div key={edu.id || idx} className="flex items-baseline justify-between gap-4 text-sm">
                              <div>
                                <span className="font-semibold text-slate-900">
                                  {degLabel}
                                </span>
                                <span className="text-slate-600">
                                  {' '}
                                  ·{' '}
                                  {isSummaryMode
                                    ? 'Accredited Tertiary Institution'
                                    : edu.institution}
                                </span>
                              </div>
                              {yrLabel && (
                                <span className="text-xs text-slate-500 font-mono-tabular shrink-0">
                                  {yrLabel}
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  );
                }

                if (secId === 'certifications') {
                  const langs = candidate.languages || [];
                  if (
                    !design.includeCertificationsSection ||
                    (candidate.certifications.length === 0 && langs.length === 0)
                  ) {
                    return null;
                  }
                  return (
                    <section key={secId} className={sectionGapClass}>
                      {renderSectionHeading(design.sectionTitles.certifications)}
                      <div className="mt-2.5 space-y-1 text-sm text-slate-700">
                        {candidate.certifications.length > 0 && (
                          <p>
                            <span className="font-medium text-slate-900">Certifications: </span>
                            {candidate.certifications.join(' · ')}
                          </p>
                        )}
                        {langs.length > 0 && (
                          <p>
                            <span className="font-medium text-slate-900">Languages: </span>
                            {langs.join(' · ')}
                          </p>
                        )}
                      </div>
                    </section>
                  );
                }

                return null;
              })}

              {(design.confidentialityClause || (design.includeFooter && design.footerText)) && (
                <footer className="mt-8 pt-4 border-t border-slate-200 space-y-2">
                  {design.confidentialityClause && (
                    <p className="text-[11px] italic text-slate-500 leading-relaxed">
                      {design.confidentialityClause}
                    </p>
                  )}
                  {design.includeFooter && design.footerText && (
                    <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono-tabular">
                      <span>{design.footerText}</span>
                      <span>Ref {refCode}</span>
                    </div>
                  )}
                </footer>
              )}
            </div>
          </article>
        </div>
      </div>
    </div>
  );
};
