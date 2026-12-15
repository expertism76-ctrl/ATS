import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  type User,
} from 'firebase/auth';
import {
  collection,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  ArrowRight,
  BookUser,
  Briefcase,
  Building2,
  CheckCircle2,
  Database,
  Download,
  FileText,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  Plus,
  Search,
  Send,
  Trash2,
  Upload,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { auth, db, googleProvider, handleFirestoreError, OperationType, testConnection } from './firebase';
import {
  backfillCandidateQualificationFields,
  clearAllDatabaseContent,
  ensureInitialDatabaseClearOnce,
  normalizeCandidateRecord,
  normalizeContactRecord,
  normalizeDocumentTemplateRecord,
  normalizeJobRecord,
  seedSampleAgencyData,
  updateCandidateStage,
  updateClientStage,
  updateJobStatus,
} from './services/firestoreService';
import { SUBMISSION_LOCK_TOOLTIP } from './utils/candidateQualification';
import {
  BUNDLED_TALENT_HUB_EXPORT_URL,
  extractPostMessagePayload,
  isAllowedExporterOrigin,
} from './utils/talentHubImport';
import {
  CANDIDATE_STAGES,
  type Activity,
  type Candidate,
  type CandidateDocumentSlot,
  type CandidateStage,
  type Client,
  type ClientRelationshipType,
  type Contact,
  type DocumentTemplate,
  type EmailTemplate,
  type Job,
  type JobStatus,
  type JobType,
  type Submission,
} from './types';
import { CvUploadModal } from './components/CvUploadModal';
import { CandidateDrawer } from './components/CandidateDrawer';
import { ClientModal } from './components/ClientModal';
import { ContactModal } from './components/ContactModal';
import { JobModal } from './components/JobModal';
import { JobWorkspaceDrawer } from './components/JobWorkspaceDrawer';
import { EmailTemplatesModal } from './components/EmailTemplatesModal';
import { QualificationChecklistBanner } from './components/QualificationChecklistBanner';
import { ResumeStudio } from './components/ResumeStudio';
import { SubmitCandidatesModal } from './components/SubmitCandidatesModal';
import {
  TalentHubImportModal,
  type IncomingPostMessageTransfer,
} from './components/TalentHubImportModal';

type WorkspaceTab = 'overview' | 'candidates' | 'jobs' | 'clients' | 'contacts' | 'resume';

function toMillis(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'object' && ts !== null && 'toMillis' in ts && typeof (ts as { toMillis: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis();
  }
  if (typeof ts === 'object' && ts !== null && 'seconds' in ts && typeof (ts as { seconds: number }).seconds === 'number') {
    return (ts as { seconds: number }).seconds * 1000;
  }
  return 0;
}

function formatRandCurrency(val: number): string {
  return `R ${new Intl.NumberFormat('en-ZA', { maximumFractionDigits: 0 }).format(val || 0)}`;
}

function formatRelativeTime(ts: unknown): string {
  const ms = toMillis(ts);
  if (!ms) return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(ms).toLocaleDateString('en-ZA', { month: 'short', day: 'numeric' });
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'EX';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

const STAGE_TEXT_COLORS: Record<CandidateStage, string> = {
  Sourced: 'text-slate-600',
  Screening: 'text-blue-700',
  Submitted: 'text-indigo-700',
  Interviewing: 'text-amber-700',
  Offer: 'text-emerald-700',
  Placed: 'text-emerald-700 font-semibold',
  Archived: 'text-slate-400',
};

const JOB_STATUS_COLORS: Record<JobStatus, string> = {
  Open: 'text-blue-700',
  Interviewing: 'text-amber-700',
  'Offer Pending': 'text-emerald-700',
  Filled: 'text-emerald-700 font-semibold',
  'On Hold': 'text-slate-500',
  Archived: 'text-slate-400',
};

const ExpertismMark: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg viewBox="0 0 28 28" fill="none" className={className} aria-hidden="true">
    <rect width="28" height="28" rx="6" fill="#1D4ED8" />
    <path d="M8 8.5H20M8 14H16.5M8 19.5H20" stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" />
    <circle cx="20.5" cy="14" r="1.6" fill="#93C5FD" />
  </svg>
);

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Live Firestore collections
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [emailTemplates, setEmailTemplates] = useState<EmailTemplate[]>([]);
  const [documentTemplates, setDocumentTemplates] = useState<DocumentTemplate[]>([]);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [dataLoading, setDataLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [clearingDb, setClearingDb] = useState(false);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [clearStatusMessage, setClearStatusMessage] = useState<string | null>(null);

  // Search & Filter State
  const [candidateSearch, setCandidateSearch] = useState('');
  const [candidateStageFilter, setCandidateStageFilter] = useState<string>('All');
  const [candidateViewMode, setCandidateViewMode] = useState<'table' | 'board'>('table');

  const [jobSearch, setJobSearch] = useState('');
  const [jobStatusFilter, setJobStatusFilter] = useState<string>('All');
  const [jobTypeFilter, setJobTypeFilter] = useState<'All' | JobType>('All');

  const [clientSearch, setClientSearch] = useState('');
  const [clientTypeFilter, setClientTypeFilter] = useState<'All' | ClientRelationshipType>('All');

  const [contactSearch, setContactSearch] = useState('');
  const [contactClientFilter, setContactClientFilter] = useState<string>('All');

  const [resumeCandidateId, setResumeCandidateId] = useState<string>('');
  const [resumeDocType, setResumeDocType] = useState<CandidateDocumentSlot>('formatted_resume');

  // Modals & Drawers
  const [showCvUploadModal, setShowCvUploadModal] = useState(false);
  const [editingCandidate, setEditingCandidate] = useState<Candidate | null | undefined>(undefined);
  const [editingClient, setEditingClient] = useState<{
    client: Client | null;
    defaultType?: ClientRelationshipType;
  } | null>(null);
  const [editingContact, setEditingContact] = useState<{
    contact: Contact | null;
    defaultClientId?: string;
  } | null>(null);
  const [editingJob, setEditingJob] = useState<{ job: Job | null; defaultClientId?: string } | null>(null);
  const [workspaceJobId, setWorkspaceJobId] = useState<string | null>(null);
  const [candidatePendingJobSelect, setCandidatePendingJobSelect] = useState<Candidate | null>(null);
  const [jobPickSearch, setJobPickSearch] = useState('');
  const [directSubmission, setDirectSubmission] = useState<{
    job: Job;
    candidates: Candidate[];
  } | null>(null);
  const [showEmailTemplatesModal, setShowEmailTemplatesModal] = useState(false);
  const [showTalentHubImportModal, setShowTalentHubImportModal] = useState(false);
  const [talentHubInitialAssetUrl, setTalentHubInitialAssetUrl] = useState<string | null>(null);
  const [exportBannerDismissed, setExportBannerDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('expertism_dismiss_2026_12_08_export') === '1';
    } catch {
      return false;
    }
  });
  const [incomingPostMessage, setIncomingPostMessage] =
    useState<IncomingPostMessageTransfer | null>(null);
  const [blockedPostMessageNotice, setBlockedPostMessageNotice] = useState<string | null>(null);
  const backfilledIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const handlePostMessage = (event: MessageEvent) => {
      const envelope = extractPostMessagePayload(event.data);
      if (!envelope.validEnvelope) return;

      if (!isAllowedExporterOrigin(event.origin)) {
        setBlockedPostMessageNotice(
          `Blocked EXPERTISM_EXPORT_PAYLOAD from untrusted origin: ${event.origin || 'unknown'}`
        );
        return;
      }

      setBlockedPostMessageNotice(null);
      setIncomingPostMessage({
        id: Date.now(),
        origin: event.origin,
        receivedAt: new Date().toLocaleTimeString('en-ZA'),
        rawPayload: envelope.payload,
      });
      setShowTalentHubImportModal(true);
    };

    window.addEventListener('message', handlePostMessage);
    return () => window.removeEventListener('message', handlePostMessage);
  }, []);

  useEffect(() => {
    testConnection();
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setCandidates([]);
        setJobs([]);
        setClients([]);
        setContacts([]);
        setSubmissions([]);
        setEmailTemplates([]);
        setDocumentTemplates([]);
        setActivities([]);
        setDataLoading(false);
      }
    });
    return unsubscribe;
  }, []);

  const uid = user?.uid;

  useEffect(() => {
    if (!authReady || !uid) return;
    let cancelled = false;
    (async () => {
      try {
        const didClear = await ensureInitialDatabaseClearOnce(uid, user?.email);
        if (didClear && !cancelled) {
          setClearStatusMessage('Cleared previous database records. Your workspace is clean.');
          setTimeout(() => setClearStatusMessage(null), 5000);
        }
      } catch {
        // Handled cleanly inside firestoreService
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authReady, uid, user?.email]);

  useEffect(() => {
    if (!authReady || !uid) return;
    setDataLoading(true);
    const initialDone = { c: false, j: false, cl: false };
    const markLoaded = (key: 'c' | 'j' | 'cl') => {
      initialDone[key] = true;
      if (initialDone.c && initialDone.j && initialDone.cl) {
        setDataLoading(false);
      }
    };

    const unsubCandidates = onSnapshot(
      query(collection(db, 'candidates'), where('ownerId', '==', uid), limit(100)),
      (snap) => {
        const rows = snap.docs
          .map((d) => {
            const raw = d.data() as Record<string, unknown>;
            const normalized = normalizeCandidateRecord(d.id, raw);
            if (
              (!('candidateType' in raw) || !Array.isArray(raw.attachments)) &&
              !backfilledIdsRef.current.has(d.id)
            ) {
              backfilledIdsRef.current.add(d.id);
              void backfillCandidateQualificationFields(normalized);
            }
            return normalized;
          })
          .sort((a, b) => toMillis(b.updatedAt) - toMillis(a.updatedAt));
        setCandidates(rows);
        markLoaded('c');
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'candidates')
    );

    const unsubJobs = onSnapshot(
      query(collection(db, 'jobs'), where('ownerId', '==', uid), limit(100)),
      (snap) => {
        const rows = snap.docs
          .map((d) => normalizeJobRecord(d.id, d.data() as Record<string, unknown>))
          .sort((a, b) => toMillis(b.updatedAt) - toMillis(a.updatedAt));
        setJobs(rows);
        markLoaded('j');
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'jobs')
    );

    const unsubClients = onSnapshot(
      query(collection(db, 'clients'), where('ownerId', '==', uid), limit(100)),
      (snap) => {
        const rows = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Client, 'id'>) }))
          .sort((a, b) => toMillis(b.updatedAt) - toMillis(a.updatedAt));
        setClients(rows);
        markLoaded('cl');
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'clients')
    );

    const unsubSubmissions = onSnapshot(
      query(collection(db, 'submissions'), where('ownerId', '==', uid), limit(100)),
      (snap) => {
        const rows = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Submission, 'id'>) }))
          .sort((a, b) => toMillis(b.submittedAt) - toMillis(a.submittedAt));
        setSubmissions(rows);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'submissions')
    );

    const unsubTemplates = onSnapshot(
      query(collection(db, 'emailTemplates'), where('ownerId', '==', uid), limit(50)),
      (snap) => {
        const rows = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<EmailTemplate, 'id'>) }))
          .sort((a, b) => a.name.localeCompare(b.name));
        setEmailTemplates(rows);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'emailTemplates')
    );

    const unsubDocTemplates = onSnapshot(
      query(collection(db, 'documentTemplates'), where('ownerId', '==', uid), limit(30)),
      (snap) => {
        const rows = snap.docs
          .map((d) => normalizeDocumentTemplateRecord(d.id, d.data() as Record<string, unknown>))
          .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name));
        setDocumentTemplates(rows);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'documentTemplates')
    );

    const unsubContacts = onSnapshot(
      query(collection(db, 'contacts'), where('ownerId', '==', uid), limit(100)),
      (snap) => {
        const rows = snap.docs
          .map((d) => normalizeContactRecord(d.id, d.data() as Record<string, unknown>))
          .sort((a, b) => a.fullName.localeCompare(b.fullName));
        setContacts(rows);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'contacts')
    );

    const unsubActivities = onSnapshot(
      query(collection(db, 'activities'), where('ownerId', '==', uid), limit(30)),
      (snap) => {
        const rows = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Activity, 'id'>) }))
          .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt));
        setActivities(rows);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'activities')
    );

    return () => {
      unsubCandidates();
      unsubJobs();
      unsubClients();
      unsubContacts();
      unsubSubmissions();
      unsubTemplates();
      unsubDocTemplates();
      unsubActivities();
    };
  }, [authReady, uid]);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to sign in with Google.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  const handleLoadSampleData = async () => {
    if (!uid) return;
    setSeeding(true);
    try {
      await seedSampleAgencyData(uid);
    } finally {
      setSeeding(false);
    }
  };

  const handleClearAllDatabase = async () => {
    if (!uid) return;
    setClearingDb(true);
    try {
      const { deletedCount } = await clearAllDatabaseContent(uid, user?.email);
      setConfirmClearAll(false);
      setWorkspaceJobId(null);
      setEditingCandidate(undefined);
      setEditingClient(null);
      setEditingContact(null);
      setEditingJob(null);
      setResumeCandidateId('');
      setClearStatusMessage(`Cleared ${deletedCount} database record(s).`);
      setTimeout(() => setClearStatusMessage(null), 5000);
    } finally {
      setClearingDb(false);
    }
  };

  const openResumeForCandidate = (
    candidateId: string,
    docType: CandidateDocumentSlot = 'formatted_resume'
  ) => {
    setResumeCandidateId(candidateId);
    setResumeDocType(docType);
    setEditingCandidate(undefined);
    setActiveTab('resume');
  };

  // Keep open drawer candidate synced with live snapshots
  const liveEditingCandidate = useMemo(() => {
    if (editingCandidate === undefined) return undefined;
    if (editingCandidate === null) return null;
    return candidates.find((c) => c.id === editingCandidate.id) || editingCandidate;
  }, [editingCandidate, candidates]);

  const workspaceJob = useMemo(
    () => (workspaceJobId ? jobs.find((j) => j.id === workspaceJobId) || null : null),
    [workspaceJobId, jobs]
  );

  // Filtered Views
  const filteredCandidates = useMemo(() => {
    const q = candidateSearch.trim().toLowerCase();
    return candidates.filter((c) => {
      if (candidateStageFilter !== 'All' && c.stage !== candidateStageFilter) return false;
      if (!q) return true;
      return (
        c.fullName.toLowerCase().includes(q) ||
        c.candidateNumber.toLowerCase().includes(q) ||
        c.currentTitle.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q) ||
        c.whatsappPhone.toLowerCase().includes(q) ||
        c.location.toLowerCase().includes(q) ||
        c.suburb.toLowerCase().includes(q) ||
        c.city.toLowerCase().includes(q) ||
        c.state.toLowerCase().includes(q) ||
        c.assignedClientName.toLowerCase().includes(q) ||
        c.skills.some((s) => s.toLowerCase().includes(q))
      );
    });
  }, [candidates, candidateSearch, candidateStageFilter]);

  const filteredJobs = useMemo(() => {
    const q = jobSearch.trim().toLowerCase();
    return jobs.filter((j) => {
      if (jobStatusFilter !== 'All' && j.status !== jobStatusFilter) return false;
      if (jobTypeFilter !== 'All' && j.jobType !== jobTypeFilter) return false;
      if (!q) return true;
      return (
        j.title.toLowerCase().includes(q) ||
        j.clientName.toLowerCase().includes(q) ||
        j.location.toLowerCase().includes(q) ||
        j.requiredSkills.some((s) => s.toLowerCase().includes(q))
      );
    });
  }, [jobs, jobSearch, jobStatusFilter, jobTypeFilter]);

  const filteredClients = useMemo(() => {
    const q = clientSearch.trim().toLowerCase();
    return clients.filter((c) => {
      if (clientTypeFilter !== 'All' && c.relationshipType !== clientTypeFilter) return false;
      if (!q) return true;
      return (
        c.companyName.toLowerCase().includes(q) ||
        c.industry.toLowerCase().includes(q) ||
        c.primaryContactName.toLowerCase().includes(q) ||
        c.primaryContactEmail.toLowerCase().includes(q) ||
        c.location.toLowerCase().includes(q)
      );
    });
  }, [clients, clientSearch, clientTypeFilter]);

  const filteredContacts = useMemo(() => {
    const q = contactSearch.trim().toLowerCase();
    return contacts.filter((cnt) => {
      if (contactClientFilter !== 'All' && cnt.clientId !== contactClientFilter) return false;
      if (!q) return true;
      const linkedClient = clients.find((c) => c.id === cnt.clientId);
      const companyLabel = linkedClient?.companyName || cnt.clientName;
      return (
        cnt.fullName.toLowerCase().includes(q) ||
        companyLabel.toLowerCase().includes(q) ||
        cnt.jobTitle.toLowerCase().includes(q) ||
        cnt.department.toLowerCase().includes(q) ||
        cnt.email.toLowerCase().includes(q) ||
        cnt.phone.toLowerCase().includes(q) ||
        cnt.mobilePhone.toLowerCase().includes(q)
      );
    });
  }, [contacts, clients, contactSearch, contactClientFilter]);

  // Metrics
  const activeCandidatesCount = candidates.filter((c) => c.stage !== 'Archived').length;
  const openJobsCount = jobs.filter((j) => ['Open', 'Interviewing', 'Offer Pending'].includes(j.status)).length;
  const liveJobsCount = jobs.filter((j) => j.jobType === 'Live Job' && j.status !== 'Archived').length;
  const leadJobsCount = jobs.filter((j) => j.jobType === 'Lead' && j.status !== 'Archived').length;
  const activeCustomersCount = clients.filter((c) => c.relationshipType === 'Customer').length;
  const activeLeads = clients.filter((c) => c.relationshipType === 'Lead');
  const leadPipelineValue = activeLeads.reduce((acc, c) => acc + (c.estimatedDealValue || 0), 0);
  const totalBookValue = clients
    .filter((c) => c.pipelineStage !== 'Inactive')
    .reduce((acc, c) => acc + (c.estimatedDealValue || 0), 0);

  const upcomingFollowUps = useMemo(() => {
    return clients
      .filter((c) => c.nextFollowUp && c.pipelineStage !== 'Inactive')
      .sort((a, b) => a.nextFollowUp.localeCompare(b.nextFollowUp))
      .slice(0, 5);
  }, [clients]);

  const isEmptyWorkspace =
    !dataLoading &&
    candidates.length === 0 &&
    jobs.length === 0 &&
    clients.length === 0 &&
    contacts.length === 0;

  const hasBundledCapeTownExport = useMemo(
    () => clients.some((c) => c.id === 'placements24' || c.companyName === 'Placements24'),
    [clients]
  );

  const openBundledTalentHubExport = () => {
    setTalentHubInitialAssetUrl(BUNDLED_TALENT_HUB_EXPORT_URL);
    setShowTalentHubImportModal(true);
  };

  const dismissExportBanner = () => {
    setExportBannerDismissed(true);
    try {
      localStorage.setItem('expertism_dismiss_2026_12_08_export', '1');
    } catch {
      // Ignore storage failures
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-sm text-slate-500">Loading Expertism workspace...</div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-8">
          <div className="flex items-center gap-3 mb-6">
            <ExpertismMark className="w-8 h-8" />
            <span className="font-display text-xl font-bold tracking-tight text-slate-900">
              Expertism
            </span>
          </div>

          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Recruitment ATS & Client CRM
          </h1>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            Parse uploaded CVs, build Formal Resumes & discreet Candidate Summaries, match candidates to Live Jobs or Leads, and track every client submission.
          </p>

          <div className="mt-6 pt-6 border-t border-slate-200 space-y-3">
            <button
              type="button"
              disabled={signingIn}
              onClick={handleGoogleSignIn}
              className="w-full inline-flex items-center justify-center gap-2.5 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors"
            >
              {signingIn ? 'Connecting...' : 'Sign in with Google'}
              <ArrowRight className="w-4 h-4" />
            </button>
            {authError && <p className="text-xs text-red-600">{authError}</p>}
          </div>

          <p className="mt-5 text-xs text-slate-500">
            Workspace records are scoped to your authenticated Expertism recruiter account.
          </p>
        </div>
      </div>
    );
  }

  const navItems: {
    id: WorkspaceTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
  }[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'candidates', label: 'Candidates', icon: Users, count: activeCandidatesCount },
    { id: 'jobs', label: 'Jobs & Matching', icon: Briefcase, count: openJobsCount },
    { id: 'clients', label: 'Clients & Leads', icon: Building2, count: clients.length },
    { id: 'contacts', label: 'Contacts', icon: BookUser, count: contacts.length },
    { id: 'resume', label: 'Document Studio', icon: FileText },
  ];

  const breadcrumbLabel = navItems.find((item) => item.id === activeTab)?.label || 'Overview';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/30 lg:hidden no-print"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Left Sidebar Navigation */}
      <aside
        className={`fixed lg:static inset-y-0 left-0 z-40 w-64 shrink-0 bg-white border-r border-slate-200 flex flex-col transition-transform duration-150 no-print ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200">
          <div className="flex items-center gap-2.5">
            <ExpertismMark className="w-6 h-6 shrink-0" />
            <span className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
              Expertism
            </span>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation"
            className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`w-full flex items-center justify-between px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/80'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-700' : 'text-slate-400'}`} />
                  <span className="truncate">{item.label}</span>
                </span>
                {typeof item.count === 'number' && (
                  <span className="text-xs font-mono-tabular text-slate-400">{item.count}</span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center text-xs font-semibold text-slate-700 shrink-0">
              {getInitials(user.displayName || user.email || 'Recruiter')}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-slate-900 truncate">
                {user.displayName || 'Expertism Recruiter'}
              </p>
              <p className="text-[11px] text-slate-500 truncate">{user.email}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              setShowTalentHubImportModal(true);
            }}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Import Talent Hub
          </button>
          {!confirmClearAll ? (
            <button
              type="button"
              onClick={() => setConfirmClearAll(true)}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-600 hover:text-red-700 border border-slate-200 rounded-lg hover:bg-red-50 transition-colors whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear All Database
            </button>
          ) : (
            <div className="p-2.5 rounded-lg border border-red-200 bg-red-50/70 space-y-2">
              <p className="text-[11px] font-medium text-red-900">
                Delete all clients, contacts, jobs, candidates &amp; templates?
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={clearingDb}
                  onClick={handleClearAllDatabase}
                  className="flex-1 px-2.5 py-1 text-[11px] font-medium text-white bg-red-600 hover:bg-red-700 rounded disabled:opacity-50 whitespace-nowrap"
                >
                  {clearingDb ? 'Clearing...' : 'Confirm Clear'}
                </button>
                <button
                  type="button"
                  disabled={clearingDb}
                  onClick={() => setConfirmClearAll(false)}
                  className="px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 rounded hover:bg-white whitespace-nowrap"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-400 hidden sm:inline whitespace-nowrap">Expertism</span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <span className="font-semibold text-slate-900 truncate">{breadcrumbLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {activeTab === 'clients' && (
              <button
                type="button"
                onClick={() => setEditingClient({ client: null, defaultType: 'Lead' })}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-900 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Client / Lead
              </button>
            )}
            {activeTab === 'contacts' && (
              <button
                type="button"
                onClick={() => setEditingContact({ contact: null })}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-900 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Contact
              </button>
            )}
            {activeTab === 'jobs' && (
              <>
                <button
                  type="button"
                  onClick={() => setShowEmailTemplatesModal(true)}
                  className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-900 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                >
                  <Mail className="w-3.5 h-3.5" />
                  Email Templates
                </button>
                <button
                  type="button"
                  onClick={() => setEditingJob({ job: null })}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-900 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  New Job
                </button>
              </>
            )}
            {activeTab === 'candidates' && (
              <button
                type="button"
                onClick={() => setEditingCandidate(null)}
                className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-900 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Manual Entry
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowTalentHubImportModal(true)}
              className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-900 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Import from Talent Hub
            </button>
            <button
              type="button"
              onClick={() => setShowCvUploadModal(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              Upload CV
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto space-y-6">
          {clearStatusMessage && (
            <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl px-4 py-2.5 flex items-center justify-between gap-3 text-xs no-print">
              <span className="font-medium">{clearStatusMessage}</span>
              <button
                type="button"
                onClick={() => setClearStatusMessage(null)}
                aria-label="Dismiss status message"
                className="text-emerald-700 hover:text-emerald-950"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          {isEmptyWorkspace && activeTab !== 'resume' && (
            <section className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4 no-print">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-slate-900">
                  Initialize your Expertism recruitment workspace
                </h2>
                <p className="text-sm text-slate-600 max-w-2xl">
                  Upload a candidate CV to parse full profile & anonymized summaries, import an existing Talent Hub export, or load the South African sample agency dataset.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  disabled={seeding}
                  onClick={handleLoadSampleData}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Database className="w-3.5 h-3.5" />
                  {seeding ? 'Loading...' : 'Load Sample Agency Data'}
                </button>
                <button
                  type="button"
                  onClick={openBundledTalentHubExport}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-blue-800 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  Load Exported Leads (16 Leads · 33 Jobs)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTalentHubInitialAssetUrl(null);
                    setShowTalentHubImportModal(true);
                  }}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-900 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  Import from Talent Hub
                </button>
                <button
                  type="button"
                  onClick={() => setShowCvUploadModal(true)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Upload First CV
                </button>
              </div>
            </section>
          )}

          {!isEmptyWorkspace &&
            !dataLoading &&
            !hasBundledCapeTownExport &&
            !exportBannerDismissed &&
            (activeTab === 'overview' || activeTab === 'clients' || activeTab === 'jobs') && (
              <section className="bg-white border border-blue-200 rounded-xl px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900">
                    Talent Hub Export Ready: SA · DevSecOps Engineer +6 roles · Cape Town
                  </p>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Includes 16 client leads with target decision-maker seats and 33 active Adzuna vacancy leads.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={openBundledTalentHubExport}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Preview &amp; Import Export
                  </button>
                  <button
                    type="button"
                    onClick={dismissExportBanner}
                    className="px-2.5 py-2 text-xs font-medium text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0"
                  >
                    Dismiss
                  </button>
                </div>
              </section>
            )}

          {/* OVERVIEW TAB */}
          {activeTab === 'overview' && (
            <div className="space-y-6">
              <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs font-medium text-slate-500">Active Candidates</p>
                  <p className="mt-2 text-2xl font-bold text-slate-900 font-mono-tabular">
                    {dataLoading ? '—' : activeCandidatesCount}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 tabular-nums">
                    {candidates.filter((c) => c.stage === 'Submitted').length} submitted ·{' '}
                    {candidates.filter((c) => c.stage === 'Interviewing' || c.stage === 'Offer').length} interviewing/offer
                  </p>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs font-medium text-slate-500">Jobs (Live / Lead)</p>
                  <p className="mt-2 text-2xl font-bold text-slate-900 font-mono-tabular">
                    {dataLoading ? '—' : `${liveJobsCount} / ${leadJobsCount}`}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 tabular-nums">
                    {submissions.length} total client submissions logged
                  </p>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs font-medium text-slate-500">Customers, Leads &amp; Contacts</p>
                  <p className="mt-2 text-2xl font-bold text-slate-900 font-mono-tabular">
                    {dataLoading ? '—' : `${activeCustomersCount} / ${activeLeads.length}`}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Active customers · prospective leads · {contacts.length} contacts
                  </p>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs font-medium text-slate-500">CRM Book & Lead Pipeline</p>
                  <p className="mt-2 text-2xl font-bold text-slate-900 font-mono-tabular">
                    {dataLoading ? '—' : formatRandCurrency(totalBookValue)}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 font-mono-tabular">
                    {formatRandCurrency(leadPipelineValue)} in prospective leads
                  </p>
                </div>
              </section>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div className="lg:col-span-7 space-y-6">
                  <section className="bg-white border border-slate-200 rounded-xl p-5">
                    <div className="flex items-center justify-between mb-4">
                      <div>
                        <h2 className="text-base font-semibold text-slate-900">Candidate Pipeline</h2>
                        <p className="text-xs text-slate-500">Distribution across Expertism ATS stages</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab('candidates')}
                        className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
                      >
                        View all candidates
                      </button>
                    </div>

                    <div className="divide-y divide-slate-100">
                      {CANDIDATE_STAGES.filter((st) => st !== 'Archived').map((stage) => {
                        const count = candidates.filter((c) => c.stage === stage).length;
                        const pct = activeCandidatesCount > 0 ? Math.round((count / activeCandidatesCount) * 100) : 0;
                        return (
                          <button
                            key={stage}
                            type="button"
                            onClick={() => {
                              setCandidateStageFilter(stage);
                              setActiveTab('candidates');
                            }}
                            className="w-full py-2.5 flex items-center justify-between gap-4 text-left hover:bg-slate-50 px-2 -mx-2 rounded-md transition-colors"
                          >
                            <span className={`text-sm font-medium ${STAGE_TEXT_COLORS[stage]}`}>{stage}</span>
                            <div className="flex items-center gap-4">
                              <div className="w-32 h-1.5 bg-slate-100 rounded-sm overflow-hidden hidden sm:block">
                                <div className="h-full bg-blue-700" style={{ width: `${pct}%` }} />
                              </div>
                              <span className="text-sm font-mono-tabular text-slate-900 w-8 text-right">
                                {count}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </section>

                  <section className="bg-white border border-slate-200 rounded-xl p-5">
                    <div className="flex items-center justify-between mb-4">
                      <div>
                        <h2 className="text-base font-semibold text-slate-900">Upcoming Client & Lead Follow-Ups</h2>
                        <p className="text-xs text-slate-500">Accounts scheduled for commercial outreach</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setEditingClient({ client: null, defaultType: 'Lead' })}
                        className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
                      >
                        + Add Lead
                      </button>
                    </div>

                    {upcomingFollowUps.length === 0 ? (
                      <p className="text-sm text-slate-500 py-4">
                        No follow-ups scheduled. Add a prospective lead or customer to track outreach dates.
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {upcomingFollowUps.map((acc) => (
                          <div key={acc.id} className="py-3 flex items-center justify-between gap-4">
                            <div className="min-w-0">
                              <button
                                type="button"
                                onClick={() => setEditingClient({ client: acc })}
                                className="text-sm font-semibold text-slate-900 hover:text-blue-700 truncate block text-left"
                              >
                                {acc.companyName}
                              </button>
                              <p className="text-xs text-slate-500 truncate">
                                {acc.relationshipType} · {acc.pipelineStage} · {acc.primaryContactName || 'No primary contact'}
                              </p>
                            </div>
                            <div className="text-right shrink-0">
                              <p className="text-xs font-mono-tabular font-medium text-slate-900">
                                {acc.nextFollowUp}
                              </p>
                              <p className="text-xs font-mono-tabular text-slate-500">
                                {formatRandCurrency(acc.estimatedDealValue)}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </div>

                <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5">
                  <div className="flex items-center justify-between mb-4">
                    <div>
                      <h2 className="text-base font-semibold text-slate-900">Recent Agency Activity</h2>
                      <p className="text-xs text-slate-500">CV parses, submissions, documents, and conversions</p>
                    </div>
                  </div>

                  {activities.length === 0 ? (
                    <p className="text-sm text-slate-500 py-6">
                      Activity events appear automatically when you parse a CV, submit candidates, or convert leads.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {activities.slice(0, 12).map((act) => (
                        <div key={act.id} className="py-3 flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900">
                              {act.actionType}
                              <span className="font-normal text-slate-500"> · {act.entityName}</span>
                            </p>
                            <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">{act.summary}</p>
                          </div>
                          <span className="text-[11px] font-mono-tabular text-slate-400 shrink-0">
                            {formatRelativeTime(act.createdAt)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            </div>
          )}

          {/* CANDIDATES ATS TAB */}
          {activeTab === 'candidates' && (
            <div className="space-y-4">
              <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1">
                  <div className="relative flex-1 max-w-sm">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={candidateSearch}
                      onChange={(e) => setCandidateSearch(e.target.value)}
                      placeholder="Search name, ref #, skill, suburb, city..."
                      className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                  </div>

                  <div className="flex items-center gap-1 overflow-x-auto pb-1 sm:pb-0">
                    {['All', ...CANDIDATE_STAGES].map((stage) => (
                      <button
                        key={stage}
                        type="button"
                        onClick={() => setCandidateStageFilter(stage)}
                        className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                          candidateStageFilter === stage
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                        }`}
                      >
                        {stage}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start lg:self-auto shrink-0">
                  <button
                    type="button"
                    onClick={() => setCandidateViewMode('table')}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      candidateViewMode === 'table'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Table
                  </button>
                  <button
                    type="button"
                    onClick={() => setCandidateViewMode('board')}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      candidateViewMode === 'board'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Pipeline Board
                  </button>
                </div>
              </div>

              {dataLoading ? (
                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
                  {[1, 2, 3, 4].map((n) => (
                    <div key={n} className="h-10 bg-slate-100 rounded-md animate-pulse" />
                  ))}
                </div>
              ) : filteredCandidates.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
                  <p className="text-sm font-semibold text-slate-900">No candidates match this filter</p>
                  <p className="text-xs text-slate-500 mt-1">
                    Upload a CV to automatically extract and add a candidate, or adjust your search filters.
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowCvUploadModal(true)}
                    className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Upload CV
                  </button>
                </div>
              ) : candidateViewMode === 'table' ? (
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-medium text-slate-500">
                          <th className="py-2.5 px-4">Candidate & Ref #</th>
                          <th className="py-2.5 px-4">Role, Location & Comp</th>
                          <th className="py-2.5 px-4">Skills & PDFs</th>
                          <th className="py-2.5 px-4">Assigned / Submissions</th>
                          <th className="py-2.5 px-4">Stage</th>
                          <th className="py-2.5 px-4 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-sm">
                        {filteredCandidates.map((cand) => {
                          const linkedJob = jobs.find((j) => j.id === cand.assignedJobId);
                          const subCount = submissions.filter((s) => s.candidateId === cand.id).length;
                          const salaryTxt =
                            cand.currentSalary > 0
                              ? `${formatRandCurrency(cand.currentSalary)} ${cand.salaryFrequency}`
                              : '';
                          const isQualified = cand.candidateType === 'Qualified';
                          return (
                            <React.Fragment key={cand.id}>
                              <tr className="bg-slate-50/70">
                                <td colSpan={6} className="px-4 pt-2.5 pb-1 border-t border-slate-200">
                                  <QualificationChecklistBanner
                                    candidate={cand}
                                    compact
                                    onStepClick={() => setEditingCandidate(cand)}
                                  />
                                </td>
                              </tr>
                              <tr className="hover:bg-slate-50/80 transition-colors">
                                <td className="py-2.5 px-4">
                                  <button
                                    type="button"
                                    onClick={() => setEditingCandidate(cand)}
                                    className="text-left group"
                                  >
                                    <div className="font-semibold text-slate-900 group-hover:text-blue-700">
                                      {cand.fullName}{' '}
                                      <span className="font-mono-tabular font-normal text-xs text-slate-500">
                                        · {cand.candidateNumber}
                                      </span>
                                    </div>
                                    <div className="text-xs text-slate-500 truncate max-w-[240px]">
                                      {[cand.email, cand.whatsappPhone].filter(Boolean).join(' · ') || 'No contact info'}
                                    </div>
                                  </button>
                                </td>
                                <td className="py-2.5 px-4">
                                  <div className="text-slate-900 text-xs font-medium truncate max-w-[220px]">
                                    {cand.currentTitle || '—'}
                                  </div>
                                  <div className="text-xs text-slate-500 font-mono-tabular">
                                    {[cand.city || cand.location, cand.noticePeriod, salaryTxt]
                                      .filter(Boolean)
                                      .join(' · ') || '—'}
                                  </div>
                                </td>
                                <td className="py-2.5 px-4">
                                  <div className="text-xs text-slate-700 max-w-[230px] truncate">
                                    {cand.skills.length > 0 ? cand.skills.slice(0, 4).join(' · ') : '—'}
                                  </div>
                                  <div className="text-[11px] text-slate-500 font-mono-tabular mt-0.5">
                                    Resume PDF: {cand.formattedResumeDoc?.fileName ? 'Ready' : 'None'} · Summary PDF:{' '}
                                    {cand.candidateSummaryDoc?.fileName ? 'Ready' : 'None'}
                                  </div>
                                </td>
                                <td className="py-2.5 px-4">
                                  {linkedJob ? (
                                    <div>
                                      <div className="text-xs font-medium text-slate-900 truncate max-w-[180px]">
                                        {linkedJob.title}
                                      </div>
                                      <div className="text-[11px] text-slate-500">
                                        {linkedJob.clientName}
                                        {subCount > 0 ? ` · ${subCount} submit(s)` : ''}
                                      </div>
                                    </div>
                                  ) : (
                                    <span className="text-xs text-slate-500">
                                      {subCount > 0 ? `${subCount} submission(s)` : 'Talent Pool'}
                                    </span>
                                  )}
                                </td>
                                <td className="py-2.5 px-4">
                                  <select
                                    aria-label={`Stage for ${cand.fullName}`}
                                    value={cand.stage}
                                    onChange={(e) =>
                                      updateCandidateStage({
                                        ownerId: uid!,
                                        candidateId: cand.id,
                                        candidateName: cand.fullName,
                                        stage: e.target.value as CandidateStage,
                                        assignedJobId: cand.assignedJobId,
                                        assignedClientName: cand.assignedClientName,
                                      })
                                    }
                                    className={`text-xs font-medium bg-transparent border border-slate-200 rounded-md px-2 py-1 focus:outline-none focus:ring-2 focus:ring-blue-600/20 ${STAGE_TEXT_COLORS[cand.stage]}`}
                                  >
                                    {CANDIDATE_STAGES.map((st) => (
                                      <option key={st} value={st} className="text-slate-900">
                                        {st}
                                      </option>
                                    ))}
                                  </select>
                                </td>
                                <td className="py-2.5 px-4 text-right">
                                  <div className="inline-flex items-center gap-2">
                                    <button
                                      type="button"
                                      disabled={!isQualified}
                                      title={
                                        isQualified
                                          ? 'Submit qualified candidate to client or lead'
                                          : SUBMISSION_LOCK_TOOLTIP
                                      }
                                      onClick={() => {
                                        if (isQualified) {
                                          setJobPickSearch('');
                                          setCandidatePendingJobSelect(cand);
                                        }
                                      }}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed whitespace-nowrap"
                                    >
                                      <Send className="w-3 h-3" />
                                      Submit to Client/Lead
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openResumeForCandidate(cand.id, 'formatted_resume')}
                                      className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
                                    >
                                      Documents
                                    </button>
                                    <span className="text-slate-300" aria-hidden="true">·</span>
                                    <button
                                      type="button"
                                      onClick={() => setEditingCandidate(cand)}
                                      className="text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                                    >
                                      Profile
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            </React.Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-6 gap-4 items-start">
                  {CANDIDATE_STAGES.filter((st) => st !== 'Archived').map((stage) => {
                    const colItems = filteredCandidates.filter((c) => c.stage === stage);
                    return (
                      <div key={stage} className="bg-slate-100/70 border border-slate-200 rounded-xl p-3 space-y-2.5">
                        <div className="flex items-center justify-between px-1">
                          <span className={`text-xs font-semibold ${STAGE_TEXT_COLORS[stage]}`}>
                            {stage}
                          </span>
                          <span className="text-xs font-mono-tabular text-slate-500">{colItems.length}</span>
                        </div>
                        <div className="space-y-2">
                          {colItems.map((cand) => {
                            const isQualified = cand.candidateType === 'Qualified';
                            return (
                              <div
                                key={cand.id}
                                className="bg-white border border-slate-200 rounded-lg p-3 space-y-2"
                              >
                                <QualificationChecklistBanner
                                  candidate={cand}
                                  compact
                                  onStepClick={() => setEditingCandidate(cand)}
                                />
                                <button
                                  type="button"
                                  onClick={() => setEditingCandidate(cand)}
                                  className="text-left w-full"
                                >
                                  <p className="text-xs font-semibold text-slate-900 hover:text-blue-700 truncate">
                                    {cand.fullName}
                                  </p>
                                  <p className="text-[11px] text-slate-500 truncate">
                                    {cand.candidateNumber} · {cand.currentTitle || 'Candidate'}
                                  </p>
                                </button>
                                {cand.assignedClientName && (
                                  <p className="text-[11px] text-slate-600 truncate">
                                    Client: {cand.assignedClientName}
                                  </p>
                                )}
                                <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100">
                                  <select
                                    aria-label={`Move ${cand.fullName}`}
                                    value={cand.stage}
                                    onChange={(e) =>
                                      updateCandidateStage({
                                        ownerId: uid!,
                                        candidateId: cand.id,
                                        candidateName: cand.fullName,
                                        stage: e.target.value as CandidateStage,
                                        assignedJobId: cand.assignedJobId,
                                        assignedClientName: cand.assignedClientName,
                                      })
                                    }
                                    className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded px-1.5 py-0.5 max-w-[105px]"
                                  >
                                    {CANDIDATE_STAGES.map((st) => (
                                      <option key={st} value={st}>
                                        {st}
                                      </option>
                                    ))}
                                  </select>
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      disabled={!isQualified}
                                      title={
                                        isQualified
                                          ? 'Submit qualified candidate to client or lead'
                                          : SUBMISSION_LOCK_TOOLTIP
                                      }
                                      onClick={() => {
                                        if (isQualified) {
                                          setJobPickSearch('');
                                          setCandidatePendingJobSelect(cand);
                                        }
                                      }}
                                      className="text-[11px] font-medium text-blue-700 hover:text-blue-800 disabled:text-slate-400 disabled:cursor-not-allowed whitespace-nowrap"
                                    >
                                      Submit
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openResumeForCandidate(cand.id, 'formatted_resume')}
                                      className="text-[11px] font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                                    >
                                      Docs
                                    </button>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                          {colItems.length === 0 && (
                            <p className="text-[11px] text-slate-400 text-center py-4">Empty</p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* JOBS REQUISITIONS & MATCHING TAB */}
          {activeTab === 'jobs' && (
            <div className="space-y-4">
              <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1">
                  <div className="relative flex-1 max-w-sm">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={jobSearch}
                      onChange={(e) => setJobSearch(e.target.value)}
                      placeholder="Search role title, company, required skill..."
                      className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                  </div>

                  <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start sm:self-auto">
                    {(['All', 'Live Job', 'Lead'] as const).map((jt) => (
                      <button
                        key={jt}
                        type="button"
                        onClick={() => setJobTypeFilter(jt)}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                          jobTypeFilter === jt
                            ? 'bg-white text-slate-900 shadow-sm'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {jt}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-1 overflow-x-auto">
                  {['All', 'Open', 'Interviewing', 'Offer Pending', 'Filled', 'On Hold'].map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setJobStatusFilter(st)}
                      className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        jobStatusFilter === st
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              {filteredJobs.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
                  <p className="text-sm font-semibold text-slate-900">No job requisitions found</p>
                  <p className="text-xs text-slate-500 mt-1">
                    Create a Live Job or Lead linked to a CRM company to search database matches and submit candidates.
                  </p>
                  <button
                    type="button"
                    onClick={() => setEditingJob({ job: null })}
                    className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Create Job Requisition
                  </button>
                </div>
              ) : (
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-medium text-slate-500">
                          <th className="py-2.5 px-4">Role & Linked Company</th>
                          <th className="py-2.5 px-4">Type & Attachment</th>
                          <th className="py-2.5 px-4">Terms & Skills</th>
                          <th className="py-2.5 px-4 text-right">Submitted</th>
                          <th className="py-2.5 px-4">Status</th>
                          <th className="py-2.5 px-4 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-sm">
                        {filteredJobs.map((job) => {
                          const subCount = submissions.filter((s) => s.jobId === job.id).length;
                          const isLeadJob = job.jobType === 'Lead';
                          return (
                            <tr key={job.id} className="hover:bg-slate-50/80 transition-colors">
                              <td className="py-3 px-4">
                                <button
                                  type="button"
                                  onClick={() => setWorkspaceJobId(job.id)}
                                  className="text-left group"
                                >
                                  <div className="font-semibold text-slate-900 group-hover:text-blue-700">
                                    {job.title}
                                  </div>
                                  <div className="text-xs text-slate-500">
                                    {job.clientName} · {job.location || 'Remote'} · {job.priority} Priority
                                  </div>
                                </button>
                              </td>
                              <td className="py-3 px-4">
                                <div
                                  className={`text-xs font-semibold ${
                                    isLeadJob ? 'text-amber-700' : 'text-blue-700'
                                  }`}
                                >
                                  {job.jobType}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {isLeadJob ? 'Attaches Candidate Summary' : 'Attaches Formatted Resume'}
                                </div>
                              </td>
                              <td className="py-3 px-4">
                                <div className="text-slate-900 text-xs font-medium">
                                  {job.compensationRange || 'TBD'} · {job.feePercentage}% fee
                                </div>
                                <div className="text-xs text-slate-500 max-w-[220px] truncate">
                                  {job.requiredSkills.join(' · ') || 'No skills listed'}
                                </div>
                              </td>
                              <td className="py-3 px-4 text-right font-mono-tabular font-semibold text-slate-900">
                                {subCount}
                              </td>
                              <td className="py-3 px-4">
                                <select
                                  aria-label={`Status for ${job.title}`}
                                  value={job.status}
                                  onChange={(e) =>
                                    updateJobStatus(job.id, e.target.value as JobStatus, job.priority)
                                  }
                                  className={`text-xs font-medium bg-transparent border border-slate-200 rounded-md px-2 py-1 ${JOB_STATUS_COLORS[job.status]}`}
                                >
                                  <option value="Open">Open</option>
                                  <option value="Interviewing">Interviewing</option>
                                  <option value="Offer Pending">Offer Pending</option>
                                  <option value="Filled">Filled</option>
                                  <option value="On Hold">On Hold</option>
                                  <option value="Archived">Archived</option>
                                </select>
                              </td>
                              <td className="py-3 px-4 text-right">
                                <div className="inline-flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setWorkspaceJobId(job.id)}
                                    className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
                                  >
                                    Matches & Submit
                                  </button>
                                  <span className="text-slate-300" aria-hidden="true">·</span>
                                  <button
                                    type="button"
                                    onClick={() => setEditingJob({ job })}
                                    className="text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                                  >
                                    Edit
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* CLIENTS & LEADS CRM TAB */}
          {activeTab === 'clients' && (
            <div className="space-y-4">
              <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-sm">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={clientSearch}
                    onChange={(e) => setClientSearch(e.target.value)}
                    placeholder="Search company, contact, industry..."
                    className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>

                <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start sm:self-auto">
                  {(['All', 'Customer', 'Lead'] as const).map((type) => (
                    <button
                      key={type}
                      type="button"
                      onClick={() => setClientTypeFilter(type)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        clientTypeFilter === type
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {type === 'All'
                        ? `All (${clients.length})`
                        : type === 'Customer'
                          ? `Customers (${activeCustomersCount})`
                          : `Leads (${activeLeads.length})`}
                    </button>
                  ))}
                </div>
              </div>

              {filteredClients.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
                  <p className="text-sm font-semibold text-slate-900">No customers or leads found</p>
                  <p className="text-xs text-slate-500 mt-1">
                    Add prospective client leads to track outreach and convert them into active hiring customers.
                  </p>
                  <button
                    type="button"
                    onClick={() => setEditingClient({ client: null, defaultType: 'Lead' })}
                    className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Customer or Lead
                  </button>
                </div>
              ) : (
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-medium text-slate-500">
                          <th className="py-2.5 px-4">Company</th>
                          <th className="py-2.5 px-4">Type & Stage</th>
                          <th className="py-2.5 px-4">Primary Contact</th>
                          <th className="py-2.5 px-4 text-right">Est. Value</th>
                          <th className="py-2.5 px-4">Next Follow-Up</th>
                          <th className="py-2.5 px-4 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-sm">
                        {filteredClients.map((acc) => {
                          const clientJobCount = jobs.filter((j) => j.clientId === acc.id).length;
                          const clientContactCount = contacts.filter((cnt) => cnt.clientId === acc.id).length;
                          return (
                            <tr key={acc.id} className="hover:bg-slate-50/80 transition-colors">
                              <td className="py-3 px-4">
                                <button
                                  type="button"
                                  onClick={() => setEditingClient({ client: acc })}
                                  className="text-left group"
                                >
                                  <div className="font-semibold text-slate-900 group-hover:text-blue-700">
                                    {acc.companyName}
                                  </div>
                                  <div className="text-xs text-slate-500">
                                    {[
                                      acc.industry,
                                      acc.location,
                                      clientJobCount > 0 ? `${clientJobCount} jobs` : '',
                                      clientContactCount > 0
                                        ? `${clientContactCount} contact${clientContactCount > 1 ? 's' : ''}`
                                        : '',
                                    ]
                                      .filter(Boolean)
                                      .join(' · ') || '—'}
                                  </div>
                                </button>
                              </td>
                              <td className="py-3 px-4">
                                <div className="flex items-center gap-1.5 text-xs font-semibold">
                                  {acc.relationshipType === 'Customer' ? (
                                    <span className="inline-flex items-center gap-1 text-emerald-700">
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      Customer
                                    </span>
                                  ) : (
                                    <span className="text-amber-700">Lead (Prospect)</span>
                                  )}
                                  <span className="text-slate-300" aria-hidden="true">·</span>
                                  <span className="font-normal text-slate-700">{acc.pipelineStage}</span>
                                </div>
                                <div className="text-[11px] text-slate-500">{acc.feeTerms || 'Standard terms'}</div>
                              </td>
                              <td className="py-3 px-4">
                                <div className="text-xs font-medium text-slate-900">
                                  {acc.primaryContactName || '—'}
                                  {acc.primaryContactTitle ? (
                                    <span className="font-normal text-slate-500"> · {acc.primaryContactTitle}</span>
                                  ) : null}
                                </div>
                                <div className="text-xs text-slate-500 truncate max-w-[220px]">
                                  {[acc.primaryContactEmail, acc.primaryContactPhone].filter(Boolean).join(' · ')}
                                </div>
                              </td>
                              <td className="py-3 px-4 text-right font-mono-tabular font-semibold text-slate-900">
                                {formatRandCurrency(acc.estimatedDealValue)}
                              </td>
                              <td className="py-3 px-4 font-mono-tabular text-xs text-slate-700">
                                {acc.nextFollowUp || '—'}
                              </td>
                              <td className="py-3 px-4 text-right">
                                <div className="inline-flex items-center gap-2.5">
                                  {acc.relationshipType === 'Lead' && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateClientStage({
                                          ownerId: uid!,
                                          clientId: acc.id,
                                          companyName: acc.companyName,
                                          relationshipType: 'Customer',
                                          pipelineStage: 'Active Client',
                                          nextFollowUp: acc.nextFollowUp,
                                          isConversion: true,
                                        })
                                      }
                                      className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:text-emerald-800 whitespace-nowrap"
                                    >
                                      <UserCheck className="w-3.5 h-3.5" />
                                      Convert
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setEditingContact({ contact: null, defaultClientId: acc.id })}
                                    className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
                                  >
                                    + Contact
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingJob({ job: null, defaultClientId: acc.id })}
                                    className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
                                  >
                                    + Job
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingClient({ client: acc })}
                                    className="text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                                  >
                                    Edit
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* CONTACTS TAB */}
          {activeTab === 'contacts' && (
            <div className="space-y-4">
              <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-sm">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={contactSearch}
                    onChange={(e) => setContactSearch(e.target.value)}
                    placeholder="Search contact name, company, title, email, phone..."
                    className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>

                <div className="flex items-center gap-2.5">
                  <select
                    aria-label="Filter contacts by company"
                    value={contactClientFilter}
                    onChange={(e) => setContactClientFilter(e.target.value)}
                    className="px-3 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700"
                  >
                    <option value="All">All Companies ({contacts.length})</option>
                    {[...clients]
                      .sort((a, b) => a.companyName.localeCompare(b.companyName))
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.companyName}
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              {clients.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
                  <p className="text-sm font-semibold text-slate-900">
                    Add a Client or Company before creating contacts
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    Every contact in Expertism must always be associated with an existing client or company account.
                  </p>
                  <button
                    type="button"
                    onClick={() => setEditingClient({ client: null, defaultType: 'Lead' })}
                    className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Client / Lead
                  </button>
                </div>
              ) : filteredContacts.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
                  <p className="text-sm font-semibold text-slate-900">No contacts found</p>
                  <p className="text-xs text-slate-500 mt-1">
                    Add stakeholder contacts linked directly to your CRM customers and leads.
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      setEditingContact({
                        contact: null,
                        defaultClientId:
                          contactClientFilter !== 'All' ? contactClientFilter : undefined,
                      })
                    }
                    className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Contact
                  </button>
                </div>
              ) : (
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-medium text-slate-500">
                          <th className="py-2.5 px-4">Contact Name</th>
                          <th className="py-2.5 px-4">Associated Client / Company</th>
                          <th className="py-2.5 px-4">Title &amp; Department</th>
                          <th className="py-2.5 px-4">Email &amp; Phone</th>
                          <th className="py-2.5 px-4 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-sm">
                        {filteredContacts.map((cnt) => {
                          const linkedClient = clients.find((c) => c.id === cnt.clientId) || null;
                          const companyDisplay = linkedClient?.companyName || cnt.clientName;
                          return (
                            <tr key={cnt.id} className="hover:bg-slate-50/80 transition-colors">
                              <td className="py-3 px-4">
                                <button
                                  type="button"
                                  onClick={() => setEditingContact({ contact: cnt })}
                                  className="text-left group"
                                >
                                  <div className="font-semibold text-slate-900 group-hover:text-blue-700">
                                    {cnt.fullName}
                                    {cnt.isPrimary ? (
                                      <span className="ml-1.5 text-xs font-semibold text-blue-700">
                                        · Primary
                                      </span>
                                    ) : null}
                                  </div>
                                  {cnt.notes && (
                                    <div className="text-xs text-slate-500 truncate max-w-[240px]">
                                      {cnt.notes}
                                    </div>
                                  )}
                                </button>
                              </td>
                              <td className="py-3 px-4">
                                {linkedClient ? (
                                  <button
                                    type="button"
                                    onClick={() => setEditingClient({ client: linkedClient })}
                                    className="text-left group"
                                  >
                                    <div className="text-xs font-semibold text-slate-900 group-hover:text-blue-700">
                                      {companyDisplay}
                                    </div>
                                    <div className="text-[11px] text-slate-500">
                                      {linkedClient.relationshipType} · {linkedClient.pipelineStage}
                                    </div>
                                  </button>
                                ) : (
                                  <div className="text-xs font-medium text-slate-700">
                                    {companyDisplay}
                                  </div>
                                )}
                              </td>
                              <td className="py-3 px-4">
                                <div className="text-xs font-medium text-slate-900">
                                  {cnt.jobTitle || '—'}
                                </div>
                                <div className="text-xs text-slate-500">{cnt.department || '—'}</div>
                              </td>
                              <td className="py-3 px-4">
                                <div className="text-xs text-slate-900 truncate max-w-[220px]">
                                  {cnt.email || '—'}
                                </div>
                                <div className="text-xs text-slate-500 font-mono-tabular">
                                  {[cnt.phone, cnt.mobilePhone].filter(Boolean).join(' · ') || '—'}
                                </div>
                              </td>
                              <td className="py-3 px-4 text-right">
                                <button
                                  type="button"
                                  onClick={() => setEditingContact({ contact: cnt })}
                                  className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
                                >
                                  Edit
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* DOCUMENT STUDIO TAB */}
          {activeTab === 'resume' && (
            <ResumeStudio
              ownerId={uid!}
              candidates={candidates}
              jobs={jobs}
              documentTemplates={documentTemplates}
              selectedCandidateId={resumeCandidateId}
              initialDocType={resumeDocType}
              onSelectCandidate={(id) => setResumeCandidateId(id)}
            />
          )}
        </main>
      </div>

      {/* Modals & Drawers */}
      {showCvUploadModal && (
        <CvUploadModal
          ownerId={uid!}
          jobs={jobs}
          onClose={() => setShowCvUploadModal(false)}
          onCandidateSaved={(candidateId, openResume) => {
            setShowCvUploadModal(false);
            if (openResume) {
              openResumeForCandidate(candidateId, 'formatted_resume');
            } else {
              setActiveTab('candidates');
            }
          }}
        />
      )}

      {liveEditingCandidate !== undefined && (
        <CandidateDrawer
          ownerId={uid!}
          candidate={liveEditingCandidate}
          jobs={jobs}
          submissions={submissions}
          onClose={() => setEditingCandidate(undefined)}
          onOpenResumeStudio={(id, docType) => openResumeForCandidate(id, docType)}
          onSubmitToClient={(cand) => {
            if (cand.candidateType !== 'Qualified') return;
            setEditingCandidate(undefined);
            setJobPickSearch('');
            setCandidatePendingJobSelect(cand);
          }}
        />
      )}

      {editingClient && (
        <ClientModal
          ownerId={uid!}
          client={editingClient.client}
          contacts={contacts}
          defaultRelationship={editingClient.defaultType}
          onClose={() => setEditingClient(null)}
          onAddContactForClient={(clientId) => {
            setEditingClient(null);
            setEditingContact({ contact: null, defaultClientId: clientId });
          }}
          onEditContact={(cnt) => {
            setEditingClient(null);
            setEditingContact({ contact: cnt });
          }}
        />
      )}

      {editingContact && (
        <ContactModal
          ownerId={uid!}
          contact={editingContact.contact}
          clients={clients}
          defaultClientId={editingContact.defaultClientId}
          onClose={() => setEditingContact(null)}
          onCreateCompanyFirst={() => {
            setEditingContact(null);
            setEditingClient({ client: null, defaultType: 'Lead' });
          }}
        />
      )}

      {editingJob && (
        <JobModal
          ownerId={uid!}
          job={editingJob.job}
          clients={clients}
          defaultClientId={editingJob.defaultClientId}
          onClose={() => setEditingJob(null)}
        />
      )}

      {workspaceJob && (
        <JobWorkspaceDrawer
          ownerId={uid!}
          job={workspaceJob}
          client={clients.find((c) => c.id === workspaceJob.clientId) || null}
          contacts={contacts}
          candidates={candidates}
          submissions={submissions}
          emailTemplates={emailTemplates}
          onClose={() => setWorkspaceJobId(null)}
          onEditJob={() => setEditingJob({ job: workspaceJob })}
          onOpenCandidate={(cand) => {
            setWorkspaceJobId(null);
            setEditingCandidate(cand);
          }}
        />
      )}

      {candidatePendingJobSelect && (
        <div className="fixed inset-0 z-[55] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-xl max-h-[85vh] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Submit {candidatePendingJobSelect.fullName} to Client or Lead
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Select a Live Job or Lead requisition for this Qualified candidate record.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCandidatePendingJobSelect(null)}
                aria-label="Close job selection modal"
                className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 border-b border-slate-100">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={jobPickSearch}
                  onChange={(e) => setJobPickSearch(e.target.value)}
                  placeholder="Search job title or client company..."
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2">
              {(() => {
                const q = jobPickSearch.trim().toLowerCase();
                const openRoles = jobs.filter(
                  (j) =>
                    j.status !== 'Archived' &&
                    (!q ||
                      j.title.toLowerCase().includes(q) ||
                      j.clientName.toLowerCase().includes(q) ||
                      j.jobType.toLowerCase().includes(q))
                );
                if (openRoles.length === 0) {
                  return (
                    <div className="p-8 text-center border border-slate-200 rounded-xl bg-slate-50/70 space-y-3">
                      <p className="text-sm font-medium text-slate-900">
                        No active Live Jobs or Leads available
                      </p>
                      <p className="text-xs text-slate-500">
                        Create a job requisition or lead first so you can record this client submission.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setCandidatePendingJobSelect(null);
                          setEditingJob({ job: null });
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Create Job / Lead
                      </button>
                    </div>
                  );
                }
                return openRoles.map((role) => (
                  <button
                    key={role.id}
                    type="button"
                    onClick={() => {
                      const targetCand =
                        candidates.find((c) => c.id === candidatePendingJobSelect.id) ||
                        candidatePendingJobSelect;
                      setCandidatePendingJobSelect(null);
                      setDirectSubmission({ job: role, candidates: [targetCand] });
                    }}
                    className="w-full text-left p-3.5 rounded-lg border border-slate-200 hover:border-blue-400 hover:bg-blue-50/40 transition-colors flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 truncate">
                        {role.title}
                      </div>
                      <div className="text-xs text-slate-500 truncate">
                        {role.clientName} · {role.jobType} · {role.status}
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 shrink-0 whitespace-nowrap">
                      Select
                      <ArrowRight className="w-3.5 h-3.5" />
                    </span>
                  </button>
                ));
              })()}
            </div>
          </div>
        </div>
      )}

      {directSubmission && (
        <SubmitCandidatesModal
          ownerId={uid!}
          job={directSubmission.job}
          client={clients.find((c) => c.id === directSubmission.job.clientId) || null}
          contacts={contacts}
          candidates={directSubmission.candidates.map(
            (sc) => candidates.find((c) => c.id === sc.id) || sc
          )}
          emailTemplates={emailTemplates}
          onClose={() => setDirectSubmission(null)}
          onSubmitted={() => {
            setDirectSubmission(null);
          }}
        />
      )}

      {showEmailTemplatesModal && (
        <EmailTemplatesModal
          ownerId={uid!}
          templates={emailTemplates}
          onClose={() => setShowEmailTemplatesModal(false)}
        />
      )}

      {showTalentHubImportModal && (
        <TalentHubImportModal
          ownerId={uid!}
          existing={{
            clients,
            jobs,
            candidates,
            submissions,
            emailTemplates,
          }}
          incomingPostMessage={incomingPostMessage}
          initialAssetUrl={talentHubInitialAssetUrl}
          blockedPostMessageNotice={blockedPostMessageNotice}
          onClearPostMessageNotice={() => setBlockedPostMessageNotice(null)}
          onClose={() => {
            setShowTalentHubImportModal(false);
            setTalentHubInitialAssetUrl(null);
            setIncomingPostMessage(null);
            setBlockedPostMessageNotice(null);
          }}
        />
      )}
    </div>
  );
}
