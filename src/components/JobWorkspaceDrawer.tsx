import React, { useMemo, useState } from 'react';
import {
  CheckSquare,
  Edit3,
  FileText,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Square,
  Users,
  X,
} from 'lucide-react';
import { updateSubmissionStatus } from '../services/firestoreService';
import {
  evaluateCandidateQualification,
  SUBMISSION_LOCK_TOOLTIP,
} from '../utils/candidateQualification';
import {
  SUBMISSION_STATUSES,
  type Candidate,
  type Client,
  type Contact,
  type EmailTemplate,
  type Job,
  type Submission,
  type SubmissionStatus,
} from '../types';
import { SubmitCandidatesModal } from './SubmitCandidatesModal';

interface JobWorkspaceDrawerProps {
  ownerId: string;
  job: Job;
  client: Client | null;
  contacts: Contact[];
  candidates: Candidate[];
  submissions: Submission[];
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
  if (typeof ts === 'object' && ts !== null && 'toMillis' in ts && typeof (ts as { toMillis: () => number }).toMillis === 'function') {
    ms = (ts as { toMillis: () => number }).toMillis();
  } else if (typeof ts === 'object' && ts !== null && 'seconds' in ts && typeof (ts as { seconds: number }).seconds === 'number') {
    ms = (ts as { seconds: number }).seconds * 1000;
  }
  if (!ms) return 'Just now';
  return new Date(ms).toLocaleDateString('en-ZA', { year: 'numeric', month: 'short', day: 'numeric' });
}

export const JobWorkspaceDrawer: React.FC<JobWorkspaceDrawerProps> = ({
  ownerId,
  job,
  client,
  contacts,
  candidates,
  submissions,
  emailTemplates,
  onClose,
  onEditJob,
  onOpenCandidate,
}) => {
  const [activeTab, setActiveTab] = useState<'matches' | 'history'>('matches');
  const [searchQuery, setSearchQuery] = useState('');
  const [onlySkillMatches, setOnlySkillMatches] = useState(false);
  const [onlyDocReady, setOnlyDocReady] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [submittingCandidates, setSubmittingCandidates] = useState<Candidate[] | null>(null);
  const [expandedSubId, setExpandedSubId] = useState<string | null>(null);

  const isLead = job.jobType === 'Lead';
  const requiredDocLabel = isLead ? 'Candidate Summary' : 'Formatted Resume';

  const jobSubmissions = useMemo(
    () => submissions.filter((s) => s.jobId === job.id),
    [submissions, job.id]
  );

  const submittedCandidateIds = useMemo(
    () => new Set(jobSubmissions.map((s) => s.candidateId)),
    [jobSubmissions]
  );

  const requiredSkillsLower = useMemo(
    () => job.requiredSkills.map((s) => s.toLowerCase()),
    [job.requiredSkills]
  );

  // Rank candidates by real skill overlap count & location match
  const matchedCandidates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return candidates
      .filter((c) => c.stage !== 'Archived')
      .map((cand) => {
        const candSkillsLower = cand.skills.map((s) => s.toLowerCase());
        const matchedSkills = job.requiredSkills.filter((req) => {
          const reqLow = req.toLowerCase();
          return candSkillsLower.some((cs) => cs.includes(reqLow) || reqLow.includes(cs));
        });
        const hasRequiredDoc = isLead
          ? Boolean(cand.candidateSummaryDoc?.fileName)
          : Boolean(cand.formattedResumeDoc?.fileName);
        const qual = evaluateCandidateQualification(cand);
        const isQualified = cand.candidateType === 'Qualified' && qual.allQualified;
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
        if (onlySkillMatches && requiredSkillsLower.length > 0 && entry.matchedSkills.length === 0) {
          return false;
        }
        if (onlyDocReady && !entry.hasRequiredDoc) {
          return false;
        }
        if (!q) return true;
        const c = entry.candidate;
        return (
          c.fullName.toLowerCase().includes(q) ||
          c.candidateNumber.toLowerCase().includes(q) ||
          c.currentTitle.toLowerCase().includes(q) ||
          c.location.toLowerCase().includes(q) ||
          c.noticePeriod.toLowerCase().includes(q) ||
          c.skills.some((s) => s.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => {
        if (b.matchedSkills.length !== a.matchedSkills.length) {
          return b.matchedSkills.length - a.matchedSkills.length;
        }
        return (b.candidate.yearsExperience || 0) - (a.candidate.yearsExperience || 0);
      });
  }, [
    candidates,
    job.requiredSkills,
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
      .filter((m) => m.isQualified && (m.matchedSkills.length > 0 || requiredSkillsLower.length === 0))
      .map((m) => m.candidate.id);
    setSelectedIds(ids);
  };

  const selectedCandidateObjects = candidates.filter((c) => selectedIds.includes(c.id));
  const hasUnqualifiedSelected = selectedCandidateObjects.some(
    (c) => c.candidateType !== 'Qualified' || !evaluateCandidateQualification(c).allQualified
  );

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
                  {job.jobType}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5 truncate">
                {job.clientName} · {job.location || 'Remote'} · {job.status} · Attaches{' '}
                <strong className="text-slate-700">{requiredDocLabel}</strong>
              </p>
              {job.requiredSkills.length > 0 && (
                <p className="text-xs text-slate-600 mt-1 truncate">
                  Required: {job.requiredSkills.join(' · ')}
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
            <div className="flex items-center gap-2">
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
                onClick={() => setActiveTab('history')}
                className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                  activeTab === 'history'
                    ? 'border-blue-700 text-blue-700'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                Submit History ({jobSubmissions.length})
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
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 mb-1 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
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
                    <p className="text-sm font-medium text-slate-900">No candidates match this search</p>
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
                          <th className="py-2.5 px-3">Skill Match & Logistics</th>
                          <th className="py-2.5 px-3">{requiredDocLabel}</th>
                          <th className="py-2.5 px-3 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-xs">
                        {matchedCandidates.map(
                          ({ candidate, matchedSkills, hasRequiredDoc, alreadySubmitted, qual, isQualified }) => {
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
                                    title={isQualified ? `Select ${candidate.fullName}` : SUBMISSION_LOCK_TOOLTIP}
                                    aria-label={`Select ${candidate.fullName}`}
                                    className={
                                      isQualified
                                        ? 'text-slate-600 hover:text-blue-700'
                                        : 'text-slate-300 cursor-not-allowed'
                                    }
                                  >
                                    {checked ? (
                                      <CheckSquare className="w-4 h-4 text-blue-700" />
                                    ) : (
                                      <Square className={`w-4 h-4 ${isQualified ? 'text-slate-400' : 'text-slate-300'}`} />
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
                                      {candidate.fullName}{' '}
                                      <span className="font-mono-tabular font-normal text-slate-500">
                                        · {candidate.candidateNumber}
                                      </span>
                                    </div>
                                    <div className="text-slate-500">
                                      {candidate.currentTitle || 'Candidate'} ·{' '}
                                      {candidate.location || 'Location N/A'}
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
                                        {qual.candidateType} ({qual.completedCount}/{qual.totalCount})
                                      </span>
                                    </div>
                                  </button>
                                </td>
                                <td className="py-3 px-3">
                                  <div className="font-mono-tabular text-slate-900">
                                    {job.requiredSkills.length > 0
                                      ? `${matchedSkills.length}/${job.requiredSkills.length} skills matched`
                                      : `${candidate.skills.length} skills listed`}
                                    {matchedSkills.length > 0 ? (
                                      <span className="text-slate-500 font-sans">
                                        {' '}
                                        ({matchedSkills.slice(0, 4).join(', ')})
                                      </span>
                                    ) : null}
                                  </div>
                                  <div className="text-slate-500 font-mono-tabular mt-0.5">
                                    {[
                                      candidate.noticePeriod || 'Notice unset',
                                      formatRand(candidate.currentSalary, candidate.salaryFrequency),
                                      alreadySubmitted ? 'Previously Submitted' : candidate.stage,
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
                                    onClick={() => isQualified && setSubmittingCandidates([candidate])}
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
            ) : (
              /* TAB 2: JOB SUBMIT HISTORY */
              <div className="space-y-4">
                {jobSubmissions.length === 0 ? (
                  <div className="p-10 text-center border border-slate-200 rounded-xl bg-slate-50/50">
                    <p className="text-sm font-medium text-slate-900">No submissions recorded for this job</p>
                    <p className="text-xs text-slate-500 mt-1">
                      Switch to Database Matches to shortlist and submit candidates.
                    </p>
                  </div>
                ) : (
                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                          <th className="py-2.5 px-3">Candidate</th>
                          <th className="py-2.5 px-3">Attached Document</th>
                          <th className="py-2.5 px-3">Email Sent</th>
                          <th className="py-2.5 px-3">Submitted</th>
                          <th className="py-2.5 px-3">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-xs">
                        {jobSubmissions.map((sub) => {
                          const linkedCandidate = candidates.find((c) => c.id === sub.candidateId);
                          const isExpanded = expandedSubId === sub.id;
                          return (
                            <React.Fragment key={sub.id}>
                              <tr className="hover:bg-slate-50/70">
                                <td className="py-3 px-3">
                                  <button
                                    type="button"
                                    onClick={() => linkedCandidate && onOpenCandidate(linkedCandidate)}
                                    className="text-left hover:text-blue-700"
                                  >
                                    <div className="font-semibold text-slate-900">
                                      {sub.candidateName}
                                    </div>
                                    <div className="font-mono-tabular text-slate-500">
                                      {sub.candidateNumber}
                                    </div>
                                  </button>
                                </td>
                                <td className="py-3 px-3">
                                  <div className="font-medium text-slate-800">
                                    {sub.attachedDocType === 'candidate_summary'
                                      ? 'Candidate Summary'
                                      : 'Formatted Resume'}
                                  </div>
                                  <div className="text-slate-500 truncate max-w-[180px]">
                                    {sub.attachedDocName || '—'}
                                  </div>
                                </td>
                                <td className="py-3 px-3">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedSubId(isExpanded ? null : sub.id)
                                    }
                                    className="text-left text-blue-700 hover:text-blue-800 max-w-[220px] truncate block"
                                  >
                                    {sub.emailSubject}
                                  </button>
                                  <div className="text-slate-500 truncate max-w-[220px]">
                                    To: {sub.recipientEmail || 'Unspecified'}
                                  </div>
                                </td>
                                <td className="py-3 px-3 font-mono-tabular text-slate-500">
                                  {formatDate(sub.submittedAt)}
                                </td>
                                <td className="py-3 px-3">
                                  <select
                                    value={sub.status}
                                    onChange={(e) =>
                                      updateSubmissionStatus(
                                        sub.id,
                                        e.target.value as SubmissionStatus
                                      )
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
                              {isExpanded && (
                                <tr className="bg-slate-50/70">
                                  <td colSpan={5} className="px-4 py-3 text-xs text-slate-700">
                                    <div className="font-semibold text-slate-900 mb-1">
                                      Submission Email Content
                                    </div>
                                    <pre className="whitespace-pre-wrap font-sans text-xs text-slate-600 leading-relaxed">
                                      {sub.emailBody}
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
            setActiveTab('history');
          }}
        />
      )}
    </>
  );
};
