import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckSquare,
  Edit3,
  FileText,
  Loader2,
  Plus,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Square,
  StickyNote,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  createNoteRecord,
  deleteNoteRecord,
  fetchNotesByEntity,
  updateApplicationStage,
} from '../services/firestoreService';
import {
  evaluateCandidateQualification,
  SUBMISSION_LOCK_TOOLTIP,
} from '../utils/candidateQualification';
import {
  APPLICATION_STAGES,
  type Application,
  type ApplicationStage,
  type Candidate,
  type Client,
  type ClientContact,
  type EmailTemplate,
  type Job,
  type Note,
} from '../types';
import { SubmitCandidatesModal } from './SubmitCandidatesModal';

interface JobWorkspaceDrawerProps {
  ownerId: string;
  job: Job;
  client: Client | null;
  contacts: ClientContact[];
  candidates: Candidate[];
  applications: Application[];
  emailTemplates: EmailTemplate[];
  onClose: () => void;
  onEditJob: () => void;
  onOpenCandidate: (candidate: Candidate) => void;
}

function formatRand(amount: number, freq: string): string {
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

export const JobWorkspaceDrawer: React.FC<JobWorkspaceDrawerProps> = ({
  ownerId,
  job,
  client,
  contacts,
  candidates,
  applications,
  emailTemplates,
  onClose,
  onEditJob,
  onOpenCandidate,
}) => {
  const [activeTab, setActiveTab] = useState<'matches' | 'applications' | 'notes'>('matches');
  const [searchQuery, setSearchQuery] = useState('');
  const [onlySkillMatches, setOnlySkillMatches] = useState(false);
  const [onlyDocReady, setOnlyDocReady] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [submittingCandidates, setSubmittingCandidates] = useState<Candidate[] | null>(null);
  const [expandedAppId, setExpandedAppId] = useState<string | null>(null);

  // Notes state
  const [notes, setNotes] = useState<Note[]>([]);
  const [loadingNotes, setLoadingNotes] = useState(false);
  const [noteType, setNoteType] = useState('Job Update');
  const [noteContent, setNoteContent] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  const isLead = job.job_type === 'Lead';
  const requiredDocLabel = isLead ? 'Candidate Summary' : 'Formatted Resume';
  const clientName = client?.company_name || 'Unlinked Client';
  const requiredSkills = useMemo(() => job.required_skills || [], [job.required_skills]);

  const hiringManager = useMemo(
    () =>
      job.hiring_manager_id
        ? contacts.find((c) => c.id === job.hiring_manager_id) || null
        : null,
    [contacts, job.hiring_manager_id]
  );

  useEffect(() => {
    let active = true;
    setLoadingNotes(true);
    fetchNotesByEntity(ownerId, 'job_id', job.id)
      .then((rows) => {
        if (active) setNotes(rows);
      })
      .catch(() => {
        if (active) setNotes([]);
      })
      .finally(() => {
        if (active) setLoadingNotes(false);
      });
    return () => {
      active = false;
    };
  }, [ownerId, job.id]);

  const jobApplications = useMemo(
    () => applications.filter((a) => a.job_id === job.id),
    [applications, job.id]
  );

  const submittedCandidateIds = useMemo(
    () => new Set(jobApplications.map((s) => s.candidate_id)),
    [jobApplications]
  );

  const requiredSkillsLower = useMemo(
    () => requiredSkills.map((s) => s.toLowerCase()),
    [requiredSkills]
  );

  const matchedCandidates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return candidates
      .filter((c) => c.candidate_stage !== 'Archived')
      .map((cand) => {
        const candSkills = cand.skill_set || [];
        const candSkillsLower = candSkills.map((s) => s.toLowerCase());
        const matchedSkills = requiredSkills.filter((req) => {
          const reqLow = req.toLowerCase();
          return candSkillsLower.some((cs) => cs.includes(reqLow) || reqLow.includes(cs));
        });
        const hasRequiredDoc = isLead
          ? Boolean(cand.candidate_summary_doc?.fileName)
          : Boolean(cand.formatted_resume_doc?.fileName);
        // Stored candidate_type reflects persisted qualification (including candidate_experience count)
        const storedQualified = cand.candidate_type === 'Qualified' || cand.qualified;
        const qual = evaluateCandidateQualification(cand, storedQualified ? 1 : 0);
        const isQualified = storedQualified || qual.allQualified;
        return {
          candidate: cand,
          matchedSkills,
          hasRequiredDoc,
          alreadySubmitted: submittedCandidateIds.has(cand.id),
          qual,
          isQualified,
        };
      })
      .filter((entry) => {
        if (
          onlySkillMatches &&
          requiredSkillsLower.length > 0 &&
          entry.matchedSkills.length === 0
        ) {
          return false;
        }
        if (onlyDocReady && !entry.hasRequiredDoc) {
          return false;
        }
        if (!q) return true;
        const c = entry.candidate;
        const loc = c.current_location || c.city || '';
        return (
          c.full_name.toLowerCase().includes(q) ||
          c.legacy_code.toLowerCase().includes(q) ||
          c.current_job_title.toLowerCase().includes(q) ||
          loc.toLowerCase().includes(q) ||
          c.notice_period.toLowerCase().includes(q) ||
          (c.skill_set || []).some((s) => s.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => {
        if (b.matchedSkills.length !== a.matchedSkills.length) {
          return b.matchedSkills.length - a.matchedSkills.length;
        }
        return (b.candidate.experience_years || 0) - (a.candidate.experience_years || 0);
      });
  }, [
    candidates,
    requiredSkills,
    requiredSkillsLower.length,
    isLead,
    submittedCandidateIds,
    searchQuery,
    onlySkillMatches,
    onlyDocReady,
  ]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const selectAllMatched = () => {
    const ids = matchedCandidates
      .filter(
        (m) =>
          m.isQualified && (m.matchedSkills.length > 0 || requiredSkillsLower.length === 0)
      )
      .map((m) => m.candidate.id);
    setSelectedIds(ids);
  };

  const selectedCandidateObjects = candidates.filter((c) => selectedIds.includes(c.id));
  const hasUnqualifiedSelected = selectedCandidateObjects.some(
    (c) =>
      c.candidate_type !== 'Qualified' &&
      !c.qualified &&
      !evaluateCandidateQualification(c, 0).allQualified
  );

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteContent.trim()) return;
    setSavingNote(true);
    try {
      await createNoteRecord(ownerId, {
        owner_name: 'Recruiter',
        note_type: noteType,
        content: noteContent.trim(),
        module: 'JobOpenings',
        parent_id: job.id,
        candidate_id: null,
        client_id: job.client_id || null,
        contact_id: job.hiring_manager_id || null,
        job_id: job.id,
        interview_id: null,
        created_by: 'Recruiter',
      });
      setNoteContent('');
      const refreshed = await fetchNotesByEntity(ownerId, 'job_id', job.id);
      setNotes(refreshed);
    } finally {
      setSavingNote(false);
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    await deleteNoteRecord(noteId);
    setNotes((prev) => prev.filter((n) => n.id !== noteId));
  };

  return (
    <>
      <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex justify-end">
        <div className="w-full max-w-4xl bg-white h-full border-l border-slate-200 flex flex-col overflow-hidden">
          {/* Header */}
          <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h2 className="text-lg font-semibold text-slate-900 truncate">{job.title}</h2>
                <span
                  className={`text-xs font-semibold ${
                    isLead ? 'text-amber-700' : 'text-blue-700'
                  }`}
                >
                  {job.job_type}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5 truncate">
                {clientName}
                {hiringManager ? ` · HM: ${hiringManager.full_name}` : ''} ·{' '}
                {job.location || 'Remote'} · {job.status} · Attaches{' '}
                <strong className="text-slate-700">{requiredDocLabel}</strong>
              </p>
              {requiredSkills.length > 0 && (
                <p className="text-xs text-slate-600 mt-1 truncate">
                  Required: {requiredSkills.join(' · ')}
                </p>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onEditJob}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
              >
                <Edit3 className="w-3.5 h-3.5" />
                Edit Job
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close job workspace"
                className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Workspace Tabs */}
          <div className="px-6 pt-2 border-b border-slate-200 flex items-center justify-between gap-4 bg-slate-50/70">
            <div className="flex items-center gap-2 overflow-x-auto">
              <button
                type="button"
                onClick={() => setActiveTab('matches')}
                className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                  activeTab === 'matches'
                    ? 'border-blue-700 text-blue-700'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                Database Matches ({matchedCandidates.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('applications')}
                className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                  activeTab === 'applications'
                    ? 'border-blue-700 text-blue-700'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                Applications &amp; Submissions ({jobApplications.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('notes')}
                className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                  activeTab === 'notes'
                    ? 'border-blue-700 text-blue-700'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                Notes ({notes.length})
              </button>
            </div>

            {activeTab === 'matches' && selectedCandidateObjects.length > 0 && (
              <button
                type="button"
                disabled={hasUnqualifiedSelected}
                title={
                  hasUnqualifiedSelected
                    ? SUBMISSION_LOCK_TOOLTIP
                    : 'Submit shortlisted qualified candidates to client or lead'
                }
                onClick={() => {
                  if (!hasUnqualifiedSelected) {
                    setSubmittingCandidates(selectedCandidateObjects);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 mb-1 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                Submit Shortlisted ({selectedCandidateObjects.length})
              </button>
            )}
          </div>

          {/* Content */}
          <div className="flex-1 overflow-y-auto p-6">
            {activeTab === 'matches' ? (
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="relative flex-1 max-w-sm">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search skills, title, location, notice..."
                      className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-700">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={onlySkillMatches}
                        onChange={(e) => setOnlySkillMatches(e.target.checked)}
                        className="rounded border-slate-300 text-blue-700"
                      />
                      <span>Matching skills only</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={onlyDocReady}
                        onChange={(e) => setOnlyDocReady(e.target.checked)}
                        className="rounded border-slate-300 text-blue-700"
                      />
                      <span>{requiredDocLabel} PDF ready</span>
                    </label>
                    <button
                      type="button"
                      onClick={selectAllMatched}
                      className="text-blue-700 hover:text-blue-800 font-medium whitespace-nowrap"
                    >
                      Shortlist matched
                    </button>
                    {selectedIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedIds([])}
                        className="text-slate-500 hover:text-slate-900 whitespace-nowrap"
                      >
                        Clear ({selectedIds.length})
                      </button>
                    )}
                  </div>
                </div>

                {matchedCandidates.length === 0 ? (
                  <div className="p-10 text-center border border-slate-200 rounded-xl bg-slate-50/50">
                    <Users className="w-6 h-6 text-slate-400 mx-auto mb-2" />
                    <p className="text-sm font-medium text-slate-900">
                      No candidates match this search
                    </p>
                    <p className="text-xs text-slate-500 mt-1">
                      Adjust filters or upload more CVs into your candidate database.
                    </p>
                  </div>
                ) : (
                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                          <th className="py-2.5 px-3 w-9">Sel</th>
                          <th className="py-2.5 px-3">Candidate</th>
                          <th className="py-2.5 px-3">Skill Match &amp; Logistics</th>
                          <th className="py-2.5 px-3">{requiredDocLabel}</th>
                          <th className="py-2.5 px-3 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-xs">
                        {matchedCandidates.map(
                          ({
                            candidate,
                            matchedSkills,
                            hasRequiredDoc,
                            alreadySubmitted,
                            qual,
                            isQualified,
                          }) => {
                            const checked = selectedIds.includes(candidate.id);
                            return (
                              <tr
                                key={candidate.id}
                                className={`hover:bg-slate-50/80 ${checked ? 'bg-blue-50/30' : ''}`}
                              >
                                <td className="py-3 px-3">
                                  <button
                                    type="button"
                                    disabled={!isQualified}
                                    onClick={() => isQualified && toggleSelect(candidate.id)}
                                    title={
                                      isQualified
                                        ? `Select ${candidate.full_name}`
                                        : SUBMISSION_LOCK_TOOLTIP
                                    }
                                    aria-label={`Select ${candidate.full_name}`}
                                    className={
                                      isQualified
                                        ? 'text-slate-600 hover:text-blue-700'
                                        : 'text-slate-300 cursor-not-allowed'
                                    }
                                  >
                                    {checked ? (
                                      <CheckSquare className="w-4 h-4 text-blue-700" />
                                    ) : (
                                      <Square
                                        className={`w-4 h-4 ${
                                          isQualified ? 'text-slate-400' : 'text-slate-300'
                                        }`}
                                      />
                                    )}
                                  </button>
                                </td>
                                <td className="py-3 px-3">
                                  <button
                                    type="button"
                                    onClick={() => onOpenCandidate(candidate)}
                                    className="text-left group"
                                  >
                                    <div className="font-semibold text-slate-900 group-hover:text-blue-700">
                                      {candidate.full_name}{' '}
                                      <span className="font-mono-tabular font-normal text-slate-500">
                                        · {candidate.legacy_code}
                                      </span>
                                    </div>
                                    <div className="text-slate-500">
                                      {candidate.current_job_title || 'Candidate'} ·{' '}
                                      {candidate.current_location ||
                                        candidate.city ||
                                        'Location N/A'}
                                    </div>
                                    <div
                                      className={`inline-flex items-center gap-1 mt-0.5 text-[11px] font-medium ${
                                        isQualified ? 'text-emerald-700' : 'text-amber-700'
                                      }`}
                                      title={qual.missingSummaryText}
                                    >
                                      {isQualified ? (
                                        <ShieldCheck className="w-3 h-3 text-emerald-600 shrink-0" />
                                      ) : (
                                        <ShieldAlert className="w-3 h-3 text-amber-600 shrink-0" />
                                      )}
                                      <span>
                                        {isQualified ? 'Qualified' : qual.candidateType} (
                                        {qual.completedCount}/{qual.totalCount})
                                      </span>
                                    </div>
                                  </button>
                                </td>
                                <td className="py-3 px-3">
                                  <div className="font-mono-tabular text-slate-900">
                                    {requiredSkills.length > 0
                                      ? `${matchedSkills.length}/${requiredSkills.length} skills matched`
                                      : `${(candidate.skill_set || []).length} skills listed`}
                                    {matchedSkills.length > 0 ? (
                                      <span className="text-slate-500 font-sans">
                                        {' '}
                                        ({matchedSkills.slice(0, 4).join(', ')})
                                      </span>
                                    ) : null}
                                  </div>
                                  <div className="text-slate-500 font-mono-tabular mt-0.5">
                                    {[
                                      candidate.notice_period || 'Notice unset',
                                      formatRand(
                                        candidate.current_salary,
                                        candidate.salary_frequency || ''
                                      ),
                                      alreadySubmitted
                                        ? 'Previously Submitted'
                                        : candidate.candidate_stage,
                                    ].join(' · ')}
                                  </div>
                                </td>
                                <td className="py-3 px-3">
                                  {hasRequiredDoc ? (
                                    <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                      <FileText className="w-3.5 h-3.5" />
                                      Ready
                                    </span>
                                  ) : (
                                    <span className="text-amber-700">Missing PDF</span>
                                  )}
                                </td>
                                <td className="py-3 px-3 text-right">
                                  <button
                                    type="button"
                                    disabled={!isQualified}
                                    title={
                                      isQualified
                                        ? 'Submit qualified candidate to client or lead'
                                        : SUBMISSION_LOCK_TOOLTIP
                                    }
                                    onClick={() =>
                                      isQualified && setSubmittingCandidates([candidate])
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed whitespace-nowrap"
                                  >
                                    <Send className="w-3 h-3" />
                                    Submit to Client/Lead
                                  </button>
                                </td>
                              </tr>
                            );
                          }
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ) : activeTab === 'applications' ? (
              <div className="space-y-4">
                {jobApplications.length === 0 ? (
                  <div className="p-10 text-center border border-slate-200 rounded-xl bg-slate-50/50">
                    <p className="text-sm font-medium text-slate-900">
                      No applications or submissions recorded for this job
                    </p>
                    <p className="text-xs text-slate-500 mt-1">
                      Switch to Database Matches to shortlist and submit qualified candidates.
                    </p>
                  </div>
                ) : (
                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                          <th className="py-2.5 px-3">Candidate</th>
                          <th className="py-2.5 px-3">Attached Document</th>
                          <th className="py-2.5 px-3">Email / Notes</th>
                          <th className="py-2.5 px-3">Applied</th>
                          <th className="py-2.5 px-3">Stage</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-xs">
                        {jobApplications.map((app) => {
                          const linkedCandidate = candidates.find(
                            (c) => c.id === app.candidate_id
                          );
                          const isExpanded = expandedAppId === app.id;
                          return (
                            <React.Fragment key={app.id}>
                              <tr className="hover:bg-slate-50/70">
                                <td className="py-3 px-3">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      linkedCandidate && onOpenCandidate(linkedCandidate)
                                    }
                                    className="text-left hover:text-blue-700"
                                  >
                                    <div className="font-semibold text-slate-900">
                                      {linkedCandidate?.full_name || app.candidate_id}
                                    </div>
                                    <div className="font-mono-tabular text-slate-500">
                                      {linkedCandidate?.legacy_code || '—'}
                                    </div>
                                  </button>
                                </td>
                                <td className="py-3 px-3">
                                  <div className="font-medium text-slate-800">
                                    {app.attached_doc_type === 'candidate_summary'
                                      ? 'Candidate Summary'
                                      : app.attached_doc_type === 'formatted_resume'
                                        ? 'Formatted Resume'
                                        : 'Application Record'}
                                  </div>
                                  <div className="text-slate-500 truncate max-w-[180px]">
                                    {app.attached_doc_name || '—'}
                                  </div>
                                </td>
                                <td className="py-3 px-3">
                                  {app.email_subject ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExpandedAppId(isExpanded ? null : app.id)
                                      }
                                      className="text-left text-blue-700 hover:text-blue-800 max-w-[220px] truncate block"
                                    >
                                      {app.email_subject}
                                    </button>
                                  ) : (
                                    <span className="text-slate-600 truncate max-w-[220px] block">
                                      {app.notes || 'Linked to requisition'}
                                    </span>
                                  )}
                                  {app.recipient_email && (
                                    <div className="text-slate-500 truncate max-w-[220px]">
                                      To: {app.recipient_email}
                                    </div>
                                  )}
                                </td>
                                <td className="py-3 px-3 font-mono-tabular text-slate-500">
                                  {formatDate(app.applied_at)}
                                </td>
                                <td className="py-3 px-3">
                                  <select
                                    value={app.stage}
                                    onChange={(e) =>
                                      void updateApplicationStage(
                                        app.id,
                                        e.target.value as ApplicationStage
                                      )
                                    }
                                    className="px-2 py-1 text-xs border border-slate-200 rounded bg-white"
                                  >
                                    {APPLICATION_STAGES.map((st) => (
                                      <option key={st} value={st}>
                                        {st}
                                      </option>
                                    ))}
                                  </select>
                                </td>
                              </tr>
                              {isExpanded && app.email_body && (
                                <tr className="bg-slate-50/70">
                                  <td colSpan={5} className="px-4 py-3 text-xs text-slate-700">
                                    <div className="font-semibold text-slate-900 mb-1">
                                      Submission Email Content
                                    </div>
                                    <pre className="whitespace-pre-wrap font-sans text-xs text-slate-600 leading-relaxed">
                                      {app.email_body}
                                    </pre>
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
              </div>
            ) : (
              /* TAB 3: JOB NOTES */
              <div className="space-y-4">
                <form
                  onSubmit={handleAddNote}
                  className="p-4 border border-slate-200 rounded-xl bg-slate-50/70 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800">
                      Add Note to Job ({job.title})
                    </span>
                    <select
                      value={noteType}
                      onChange={(e) => setNoteType(e.target.value)}
                      className="px-2.5 py-1 text-xs bg-white border border-slate-200 rounded-md"
                    >
                      <option value="Job Update">Job Update</option>
                      <option value="Client Feedback">Client Feedback</option>
                      <option value="Sourcing Strategy">Sourcing Strategy</option>
                      <option value="General">General</option>
                    </select>
                  </div>
                  <textarea
                    rows={3}
                    value={noteContent}
                    onChange={(e) => setNoteContent(e.target.value)}
                    placeholder="Record hiring manager brief, role adjustments, or client feedback..."
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
                  />
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={savingNote || !noteContent.trim()}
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
                </form>

                {loadingNotes ? (
                  <div className="py-8 text-center text-xs text-slate-500">
                    <Loader2 className="w-4 h-4 animate-spin inline mr-1.5" />
                    Loading notes...
                  </div>
                ) : notes.length === 0 ? (
                  <div className="p-8 text-center border border-slate-200 rounded-xl bg-white">
                    <StickyNote className="w-6 h-6 text-slate-300 mx-auto mb-2" />
                    <p className="text-xs text-slate-500">
                      No notes linked to this requisition yet.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {notes.map((n) => (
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
              </div>
            )}
          </div>
        </div>
      </div>

      {submittingCandidates && (
        <SubmitCandidatesModal
          ownerId={ownerId}
          job={job}
          client={client}
          contacts={contacts}
          candidates={submittingCandidates}
          emailTemplates={emailTemplates}
          onClose={() => setSubmittingCandidates(null)}
          onSubmitted={() => {
            setSelectedIds([]);
            setActiveTab('applications');
          }}
        />
      )}
    </>
  );
};
