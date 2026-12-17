import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  type User,
} from 'firebase/auth';
import {
  collection,
  documentId,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
  type DocumentData,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import {
  ArrowRight,
  BookUser,
  Briefcase,
  Building2,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  FileText,
  LayoutDashboard,
  Loader2,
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
  clearAllDatabaseContent,
  DEFAULT_PAGE_SIZE,
  ensureInitialDatabaseClearOnce,
  fetchCandidatesPage,
  fetchClientsPage,
  fetchContactsPage,
  fetchEmailTemplatesOnce,
  fetchJobsPage,
  fetchSubmissionsPage,
  fetchUpcomingFollowUps,
  fetchWorkspaceMetrics,
  isMissingIndexError,
  normalizeCandidateRecord,
  normalizeContactRecord,
  normalizeDocumentTemplateRecord,
  normalizeJobRecord,
  seedSampleAgencyData,
  updateCandidateStage,
  updateClientStage,
  updateJobStatus,
  type WorkspaceMetrics,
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

  // Paginated & Active-Tab Firestore Collections
  const [candidatesPage1, setCandidatesPage1] = useState<Candidate[]>([]);
  const [candidatesExtra, setCandidatesExtra] = useState<Candidate[]>([]);
  const [candidatesCursor, setCandidatesCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [candidatesHasMore, setCandidatesHasMore] = useState(false);
  const [loadingMoreCandidates, setLoadingMoreCandidates] = useState(false);
  const candidatesHasExtraRef = useRef(false);

  const [jobsPage1, setJobsPage1] = useState<Job[]>([]);
  const [jobsExtra, setJobsExtra] = useState<Job[]>([]);
  const [jobsCursor, setJobsCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [jobsHasMore, setJobsHasMore] = useState(false);
  const [loadingMoreJobs, setLoadingMoreJobs] = useState(false);
  const jobsHasExtraRef = useRef(false);

  const [clientsPage1, setClientsPage1] = useState<Client[]>([]);
  const [clientsExtra, setClientsExtra] = useState<Client[]>([]);
  const [clientsCursor, setClientsCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [clientsHasMore, setClientsHasMore] = useState(false);
  const [loadingMoreClients, setLoadingMoreClients] = useState(false);
  const clientsHasExtraRef = useRef(false);

  const [contactsPage1, setContactsPage1] = useState<Contact[]>([]);
  const [contactsExtra, setContactsExtra] = useState<Contact[]>([]);
  const [contactsCursor, setContactsCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [contactsHasMore, setContactsHasMore] = useState(false);
  const [loadingMoreContacts, setLoadingMoreContacts] = useState(false);
  const contactsHasExtraRef = useRef(false);

  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [emailTemplates, setEmailTemplates] = useState<EmailTemplate[]>([]);
  const [documentTemplates, setDocumentTemplates] = useState<DocumentTemplate[]>([]);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [upcomingFollowUps, setUpcomingFollowUps] = useState<Client[]>([]);
  const [metrics, setMetrics] = useState<WorkspaceMetrics | null>(null);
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
  const [importModalMode, setImportModalMode] = useState<'talent_hub' | 'crm_csv' | 'zoho_csv'>('talent_hub');
  const [crmCsvEntityHint, setCrmCsvEntityHint] = useState<'clients' | 'contacts' | 'jobs' | null>(null);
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

  const candidates = useMemo(() => {
    const seen = new Set(candidatesPage1.map((item) => item.id));
    return [...candidatesPage1, ...candidatesExtra.filter((item) => !seen.has(item.id))];
  }, [candidatesPage1, candidatesExtra]);

  const jobs = useMemo(() => {
    const seen = new Set(jobsPage1.map((item) => item.id));
    return [...jobsPage1, ...jobsExtra.filter((item) => !seen.has(item.id))];
  }, [jobsPage1, jobsExtra]);

  const clients = useMemo(() => {
    const seen = new Set(clientsPage1.map((item) => item.id));
    return [...clientsPage1, ...clientsExtra.filter((item) => !seen.has(item.id))];
  }, [clientsPage1, clientsExtra]);

  const contacts = useMemo(() => {
    const seen = new Set(contactsPage1.map((item) => item.id));
    return [...contactsPage1, ...contactsExtra.filter((item) => !seen.has(item.id))];
  }, [contactsPage1, contactsExtra]);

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
        setCandidatesPage1([]);
        setCandidatesExtra([]);
        setCandidatesCursor(null);
        setCandidatesHasMore(false);
        setJobsPage1([]);
        setJobsExtra([]);
        setJobsCursor(null);
        setJobsHasMore(false);
        setClientsPage1([]);
        setClientsExtra([]);
        setClientsCursor(null);
        setClientsHasMore(false);
        setContactsPage1([]);
        setContactsExtra([]);
        setContactsCursor(null);
        setContactsHasMore(false);
        setSubmissions([]);
        setEmailTemplates([]);
        setDocumentTemplates([]);
        setActivities([]);
        setUpcomingFollowUps([]);
        setMetrics(null);
        setDataLoading(false);
      }
    });
    return unsubscribe;
  }, []);

  const uid = user?.uid;

  const refreshMetricsAndOverview = useCallback(async () => {
    if (!uid) return;
    try {
      const [metricsRes, followUpsRes] = await Promise.allSettled([
        fetchWorkspaceMetrics(uid),
        fetchUpcomingFollowUps(uid, 5),
      ]);
      if (metricsRes.status === 'fulfilled') {
        setMetrics(metricsRes.value);
      }
      if (followUpsRes.status === 'fulfilled') {
        setUpcomingFollowUps(followUpsRes.value);
      }
    } finally {
      setDataLoading(false);
    }
  }, [uid]);

  useEffect(() => {
    if (!authReady || !uid) return;
    let cancelled = false;
    setDataLoading(true);
    (async () => {
      try {
        const didClear = await ensureInitialDatabaseClearOnce(uid);
        if (didClear && !cancelled) {
          setClearStatusMessage('Cleared previous database records. Your workspace is clean.');
          setTimeout(() => setClearStatusMessage(null), 5000);
        }
      } catch {
        // Never allow workspace sentinel errors to block loading workspace data
      }
      if (!cancelled) {
        await refreshMetricsAndOverview();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authReady, uid, refreshMetricsAndOverview]);

  useEffect(() => {
    if (!authReady || !uid || activeTab !== 'overview') return;
    void refreshMetricsAndOverview();
  }, [authReady, uid, activeTab, refreshMetricsAndOverview]);

  // Active-tab-scoped real-time listener for Overview recent activities (max 15 docs)
  useEffect(() => {
    if (!authReady || !uid || activeTab !== 'overview') return;
    let active = true;
    let unsubFallback: (() => void) | null = null;
    const unsubPrimary = onSnapshot(
      query(
        collection(db, 'activities'),
        where('ownerId', '==', uid),
        orderBy('createdAt', 'desc'),
        orderBy(documentId()),
        limit(15)
      ),
      (snap) => {
        if (!active) return;
        setActivities(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Activity, 'id'>) })));
      },
      (err) => {
        if (!active) return;
        if (isMissingIndexError(err)) {
          unsubFallback = onSnapshot(
            query(collection(db, 'activities'), where('ownerId', '==', uid), limit(150)),
            (snap) => {
              if (!active) return;
              const rows = snap.docs
                .map((d) => ({ id: d.id, ...(d.data() as Omit<Activity, 'id'>) }))
                .sort((a, b) => toMillis(b.createdAt) - toMillis(a.createdAt) || a.id.localeCompare(b.id))
                .slice(0, 15);
              setActivities(rows);
            },
            (fallbackErr) => handleFirestoreError(fallbackErr, OperationType.LIST, 'activities')
          );
          return;
        }
        handleFirestoreError(err, OperationType.LIST, 'activities');
      }
    );
    return () => {
      active = false;
      unsubPrimary();
      unsubFallback?.();
    };
  }, [authReady, uid, activeTab]);

  // Active-tab-scoped real-time listener for Candidates page 1 (server-sorted, 25 docs)
  useEffect(() => {
    if (!authReady || !uid || activeTab !== 'candidates') return;
    candidatesHasExtraRef.current = false;
    setCandidatesExtra([]);
    setCandidatesCursor(null);

    const constraints: QueryConstraint[] = [where('ownerId', '==', uid)];
    if (candidateStageFilter !== 'All') {
      constraints.push(where('stage', '==', candidateStageFilter));
    }
    constraints.push(
      orderBy('updatedAt', 'desc'),
      orderBy(documentId()),
      limit(DEFAULT_PAGE_SIZE + 1)
    );

    let active = true;
    let unsubFallback: (() => void) | null = null;
    const unsubPrimary = onSnapshot(
      query(collection(db, 'candidates'), ...constraints),
      (snap) => {
        if (!active) return;
        const hasMore = snap.docs.length > DEFAULT_PAGE_SIZE;
        const pageDocs = hasMore ? snap.docs.slice(0, DEFAULT_PAGE_SIZE) : snap.docs;
        setCandidatesPage1(
          pageDocs.map((d) => normalizeCandidateRecord(d.id, d.data() as Record<string, unknown>))
        );
        if (!candidatesHasExtraRef.current) {
          setCandidatesCursor(pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null);
          setCandidatesHasMore(hasMore);
        }
        setDataLoading(false);
      },
      (err) => {
        if (!active) return;
        if (isMissingIndexError(err)) {
          unsubFallback = onSnapshot(
            query(collection(db, 'candidates'), where('ownerId', '==', uid), limit(500)),
            (snap) => {
              if (!active) return;
              const docsById = new Map<string, QueryDocumentSnapshot<DocumentData>>();
              const filtered = snap.docs
                .map((d) => {
                  docsById.set(d.id, d);
                  return normalizeCandidateRecord(d.id, d.data() as Record<string, unknown>);
                })
                .filter((c) => candidateStageFilter === 'All' || c.stage === candidateStageFilter)
                .sort((a, b) => toMillis(b.updatedAt) - toMillis(a.updatedAt) || a.id.localeCompare(b.id));
              const hasMore = filtered.length > DEFAULT_PAGE_SIZE;
              const pageItems = filtered.slice(0, DEFAULT_PAGE_SIZE);
              setCandidatesPage1(pageItems);
              if (!candidatesHasExtraRef.current) {
                const last = pageItems.length > 0 ? pageItems[pageItems.length - 1] : null;
                setCandidatesCursor(last ? docsById.get(last.id) ?? null : null);
                setCandidatesHasMore(hasMore);
              }
              setDataLoading(false);
            },
            (fallbackErr) => {
              setDataLoading(false);
              handleFirestoreError(fallbackErr, OperationType.LIST, 'candidates');
            }
          );
          return;
        }
        setDataLoading(false);
        handleFirestoreError(err, OperationType.LIST, 'candidates');
      }
    );
    return () => {
      active = false;
      unsubPrimary();
      unsubFallback?.();
    };
  }, [authReady, uid, activeTab, candidateStageFilter]);

  // Active-tab-scoped real-time listener for Jobs page 1 (server-sorted, 25 docs)
  useEffect(() => {
    if (!authReady || !uid || activeTab !== 'jobs') return;
    jobsHasExtraRef.current = false;
    setJobsExtra([]);
    setJobsCursor(null);

    const constraints: QueryConstraint[] = [where('ownerId', '==', uid)];
    if (jobStatusFilter !== 'All') {
      constraints.push(where('status', '==', jobStatusFilter));
    } else if (jobTypeFilter !== 'All') {
      constraints.push(where('jobType', '==', jobTypeFilter));
    }
    constraints.push(
      orderBy('updatedAt', 'desc'),
      orderBy(documentId()),
      limit(DEFAULT_PAGE_SIZE + 1)
    );

    let active = true;
    let unsubFallback: (() => void) | null = null;
    const unsubPrimary = onSnapshot(
      query(collection(db, 'jobs'), ...constraints),
      (snap) => {
        if (!active) return;
        const hasMore = snap.docs.length > DEFAULT_PAGE_SIZE;
        const pageDocs = hasMore ? snap.docs.slice(0, DEFAULT_PAGE_SIZE) : snap.docs;
        setJobsPage1(pageDocs.map((d) => normalizeJobRecord(d.id, d.data() as Record<string, unknown>)));
        if (!jobsHasExtraRef.current) {
          setJobsCursor(pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null);
          setJobsHasMore(hasMore);
        }
        setDataLoading(false);
      },
      (err) => {
        if (!active) return;
        if (isMissingIndexError(err)) {
          unsubFallback = onSnapshot(
            query(collection(db, 'jobs'), where('ownerId', '==', uid), limit(500)),
            (snap) => {
              if (!active) return;
              const docsById = new Map<string, QueryDocumentSnapshot<DocumentData>>();
              const filtered = snap.docs
                .map((d) => {
                  docsById.set(d.id, d);
                  return normalizeJobRecord(d.id, d.data() as Record<string, unknown>);
                })
                .filter(
                  (j) =>
                    (jobStatusFilter === 'All' || j.status === jobStatusFilter) &&
                    (jobTypeFilter === 'All' || j.jobType === jobTypeFilter)
                )
                .sort((a, b) => toMillis(b.updatedAt) - toMillis(a.updatedAt) || a.id.localeCompare(b.id));
              const hasMore = filtered.length > DEFAULT_PAGE_SIZE;
              const pageItems = filtered.slice(0, DEFAULT_PAGE_SIZE);
              setJobsPage1(pageItems);
              if (!jobsHasExtraRef.current) {
                const last = pageItems.length > 0 ? pageItems[pageItems.length - 1] : null;
                setJobsCursor(last ? docsById.get(last.id) ?? null : null);
                setJobsHasMore(hasMore);
              }
              setDataLoading(false);
            },
            (fallbackErr) => {
              setDataLoading(false);
              handleFirestoreError(fallbackErr, OperationType.LIST, 'jobs');
            }
          );
          return;
        }
        setDataLoading(false);
        handleFirestoreError(err, OperationType.LIST, 'jobs');
      }
    );
    return () => {
      active = false;
      unsubPrimary();
      unsubFallback?.();
    };
  }, [authReady, uid, activeTab, jobStatusFilter, jobTypeFilter]);

  // Active-tab-scoped real-time listener for Clients page 1 (server-sorted, 25 docs)
  useEffect(() => {
    if (!authReady || !uid || activeTab !== 'clients') return;
    clientsHasExtraRef.current = false;
    setClientsExtra([]);
    setClientsCursor(null);

    const constraints: QueryConstraint[] = [where('ownerId', '==', uid)];
    if (clientTypeFilter !== 'All') {
      constraints.push(where('relationshipType', '==', clientTypeFilter));
    }
    constraints.push(
      orderBy('updatedAt', 'desc'),
      orderBy(documentId()),
      limit(DEFAULT_PAGE_SIZE + 1)
    );

    let active = true;
    let unsubFallback: (() => void) | null = null;
    const unsubPrimary = onSnapshot(
      query(collection(db, 'clients'), ...constraints),
      (snap) => {
        if (!active) return;
        const hasMore = snap.docs.length > DEFAULT_PAGE_SIZE;
        const pageDocs = hasMore ? snap.docs.slice(0, DEFAULT_PAGE_SIZE) : snap.docs;
        setClientsPage1(pageDocs.map((d) => ({ id: d.id, ...(d.data() as Omit<Client, 'id'>) })));
        if (!clientsHasExtraRef.current) {
          setClientsCursor(pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null);
          setClientsHasMore(hasMore);
        }
        setDataLoading(false);
      },
      (err) => {
        if (!active) return;
        if (isMissingIndexError(err)) {
          unsubFallback = onSnapshot(
            query(collection(db, 'clients'), where('ownerId', '==', uid), limit(500)),
            (snap) => {
              if (!active) return;
              const docsById = new Map<string, QueryDocumentSnapshot<DocumentData>>();
              const filtered = snap.docs
                .map((d) => {
                  docsById.set(d.id, d);
                  return { id: d.id, ...(d.data() as Omit<Client, 'id'>) };
                })
                .filter((c) => clientTypeFilter === 'All' || c.relationshipType === clientTypeFilter)
                .sort((a, b) => toMillis(b.updatedAt) - toMillis(a.updatedAt) || a.id.localeCompare(b.id));
              const hasMore = filtered.length > DEFAULT_PAGE_SIZE;
              const pageItems = filtered.slice(0, DEFAULT_PAGE_SIZE);
              setClientsPage1(pageItems);
              if (!clientsHasExtraRef.current) {
                const last = pageItems.length > 0 ? pageItems[pageItems.length - 1] : null;
                setClientsCursor(last ? docsById.get(last.id) ?? null : null);
                setClientsHasMore(hasMore);
              }
              setDataLoading(false);
            },
            (fallbackErr) => {
              setDataLoading(false);
              handleFirestoreError(fallbackErr, OperationType.LIST, 'clients');
            }
          );
          return;
        }
        setDataLoading(false);
        handleFirestoreError(err, OperationType.LIST, 'clients');
      }
    );
    return () => {
      active = false;
      unsubPrimary();
      unsubFallback?.();
    };
  }, [authReady, uid, activeTab, clientTypeFilter]);

  // Active-tab-scoped real-time listener for Contacts page 1 (server-sorted by fullName, 25 docs)
  useEffect(() => {
    if (!authReady || !uid || activeTab !== 'contacts') return;
    contactsHasExtraRef.current = false;
    setContactsExtra([]);
    setContactsCursor(null);

    const constraints: QueryConstraint[] = [where('ownerId', '==', uid)];
    if (contactClientFilter !== 'All') {
      constraints.push(where('clientId', '==', contactClientFilter));
    }
    constraints.push(
      orderBy('fullName', 'asc'),
      orderBy(documentId()),
      limit(DEFAULT_PAGE_SIZE + 1)
    );

    let active = true;
    let unsubFallback: (() => void) | null = null;
    const unsubPrimary = onSnapshot(
      query(collection(db, 'contacts'), ...constraints),
      (snap) => {
        if (!active) return;
        const hasMore = snap.docs.length > DEFAULT_PAGE_SIZE;
        const pageDocs = hasMore ? snap.docs.slice(0, DEFAULT_PAGE_SIZE) : snap.docs;
        setContactsPage1(
          pageDocs.map((d) => normalizeContactRecord(d.id, d.data() as Record<string, unknown>))
        );
        if (!contactsHasExtraRef.current) {
          setContactsCursor(pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null);
          setContactsHasMore(hasMore);
        }
        setDataLoading(false);
      },
      (err) => {
        if (!active) return;
        if (isMissingIndexError(err)) {
          unsubFallback = onSnapshot(
            query(collection(db, 'contacts'), where('ownerId', '==', uid), limit(500)),
            (snap) => {
              if (!active) return;
              const docsById = new Map<string, QueryDocumentSnapshot<DocumentData>>();
              const filtered = snap.docs
                .map((d) => {
                  docsById.set(d.id, d);
                  return normalizeContactRecord(d.id, d.data() as Record<string, unknown>);
                })
                .filter((cnt) => contactClientFilter === 'All' || cnt.clientId === contactClientFilter)
                .sort((a, b) => a.fullName.localeCompare(b.fullName) || a.id.localeCompare(b.id));
              const hasMore = filtered.length > DEFAULT_PAGE_SIZE;
              const pageItems = filtered.slice(0, DEFAULT_PAGE_SIZE);
              setContactsPage1(pageItems);
              if (!contactsHasExtraRef.current) {
                const last = pageItems.length > 0 ? pageItems[pageItems.length - 1] : null;
                setContactsCursor(last ? docsById.get(last.id) ?? null : null);
                setContactsHasMore(hasMore);
              }
              setDataLoading(false);
            },
            (fallbackErr) => {
              setDataLoading(false);
              handleFirestoreError(fallbackErr, OperationType.LIST, 'contacts');
            }
          );
          return;
        }
        setDataLoading(false);
        handleFirestoreError(err, OperationType.LIST, 'contacts');
      }
    );
    return () => {
      active = false;
      unsubPrimary();
      unsubFallback?.();
    };
  }, [authReady, uid, activeTab, contactClientFilter]);

  // Submissions listener only while on Jobs tab or viewing Candidate/Job drawers
  const needsSubmissionsLive =
    activeTab === 'jobs' || Boolean(workspaceJobId) || editingCandidate !== undefined;
  useEffect(() => {
    if (!authReady || !uid || !needsSubmissionsLive) return;
    let active = true;
    let unsubFallback: (() => void) | null = null;
    const unsubPrimary = onSnapshot(
      query(
        collection(db, 'submissions'),
        where('ownerId', '==', uid),
        orderBy('submittedAt', 'desc'),
        orderBy(documentId()),
        limit(DEFAULT_PAGE_SIZE)
      ),
      (snap) => {
        if (!active) return;
        setSubmissions(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Submission, 'id'>) })));
      },
      (err) => {
        if (!active) return;
        if (isMissingIndexError(err)) {
          unsubFallback = onSnapshot(
            query(collection(db, 'submissions'), where('ownerId', '==', uid), limit(250)),
            (snap) => {
              if (!active) return;
              const rows = snap.docs
                .map((d) => ({ id: d.id, ...(d.data() as Omit<Submission, 'id'>) }))
                .sort((a, b) => toMillis(b.submittedAt) - toMillis(a.submittedAt) || a.id.localeCompare(b.id))
                .slice(0, DEFAULT_PAGE_SIZE);
              setSubmissions(rows);
            },
            (fallbackErr) => handleFirestoreError(fallbackErr, OperationType.LIST, 'submissions')
          );
          return;
        }
        handleFirestoreError(err, OperationType.LIST, 'submissions');
      }
    );
    return () => {
      active = false;
      unsubPrimary();
      unsubFallback?.();
    };
  }, [authReady, uid, needsSubmissionsLive]);

  // Email Templates listener only when Templates modal, Submission modal, or Job drawer is open
  const needsEmailTemplatesLive =
    showEmailTemplatesModal || Boolean(directSubmission) || Boolean(workspaceJobId);
  useEffect(() => {
    if (!authReady || !uid || !needsEmailTemplatesLive) return;
    let active = true;
    let unsubFallback: (() => void) | null = null;
    const unsubPrimary = onSnapshot(
      query(
        collection(db, 'emailTemplates'),
        where('ownerId', '==', uid),
        orderBy('name', 'asc'),
        orderBy(documentId()),
        limit(50)
      ),
      (snap) => {
        if (!active) return;
        setEmailTemplates(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<EmailTemplate, 'id'>) })));
      },
      (err) => {
        if (!active) return;
        if (isMissingIndexError(err)) {
          unsubFallback = onSnapshot(
            query(collection(db, 'emailTemplates'), where('ownerId', '==', uid), limit(100)),
            (snap) => {
              if (!active) return;
              const rows = snap.docs
                .map((d) => ({ id: d.id, ...(d.data() as Omit<EmailTemplate, 'id'>) }))
                .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
                .slice(0, 50);
              setEmailTemplates(rows);
            },
            (fallbackErr) => handleFirestoreError(fallbackErr, OperationType.LIST, 'emailTemplates')
          );
          return;
        }
        handleFirestoreError(err, OperationType.LIST, 'emailTemplates');
      }
    );
    return () => {
      active = false;
      unsubPrimary();
      unsubFallback?.();
    };
  }, [authReady, uid, needsEmailTemplatesLive]);

  // Document Templates listener only while on Document Studio tab
  useEffect(() => {
    if (!authReady || !uid || activeTab !== 'resume') return;
    let active = true;
    let unsubFallback: (() => void) | null = null;
    const unsubPrimary = onSnapshot(
      query(
        collection(db, 'documentTemplates'),
        where('ownerId', '==', uid),
        orderBy('name', 'asc'),
        orderBy(documentId()),
        limit(30)
      ),
      (snap) => {
        if (!active) return;
        const rows = snap.docs
          .map((d) => normalizeDocumentTemplateRecord(d.id, d.data() as Record<string, unknown>))
          .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name));
        setDocumentTemplates(rows);
      },
      (err) => {
        if (!active) return;
        if (isMissingIndexError(err)) {
          unsubFallback = onSnapshot(
            query(collection(db, 'documentTemplates'), where('ownerId', '==', uid), limit(100)),
            (snap) => {
              if (!active) return;
              const rows = snap.docs
                .map((d) => normalizeDocumentTemplateRecord(d.id, d.data() as Record<string, unknown>))
                .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name))
                .slice(0, 30);
              setDocumentTemplates(rows);
            },
            (fallbackErr) => handleFirestoreError(fallbackErr, OperationType.LIST, 'documentTemplates')
          );
          return;
        }
        handleFirestoreError(err, OperationType.LIST, 'documentTemplates');
      }
    );
    return () => {
      active = false;
      unsubPrimary();
      unsubFallback?.();
    };
  }, [authReady, uid, activeTab]);

  // On-demand hydration of secondary dropdown/modal datasets without keeping idle listeners open
  useEffect(() => {
    if (!authReady || !uid) return;
    let cancelled = false;

    const hydrateSecondary = async () => {
      const needCandidates =
        (activeTab === 'resume' || Boolean(workspaceJobId)) && candidatesPage1.length === 0;
      const needJobs =
        (activeTab === 'candidates' ||
          activeTab === 'clients' ||
          activeTab === 'resume' ||
          showCvUploadModal ||
          Boolean(candidatePendingJobSelect) ||
          editingCandidate !== undefined) &&
        jobsPage1.length === 0;
      const needClients =
        (activeTab === 'jobs' ||
          activeTab === 'contacts' ||
          Boolean(editingJob) ||
          Boolean(editingContact) ||
          Boolean(workspaceJobId) ||
          Boolean(directSubmission)) &&
        clientsPage1.length === 0;
      const needContacts =
        (activeTab === 'clients' ||
          Boolean(editingClient) ||
          Boolean(workspaceJobId) ||
          Boolean(directSubmission)) &&
        contactsPage1.length === 0;

      const tasks: Promise<void>[] = [];
      if (needCandidates) {
        tasks.push(
          fetchCandidatesPage(uid).then((res) => {
            if (cancelled) return;
            setCandidatesPage1(res.items);
            setCandidatesCursor(res.lastDoc);
            setCandidatesHasMore(res.hasMore);
          })
        );
      }
      if (needJobs) {
        tasks.push(
          fetchJobsPage(uid).then((res) => {
            if (cancelled) return;
            setJobsPage1(res.items);
            setJobsCursor(res.lastDoc);
            setJobsHasMore(res.hasMore);
          })
        );
      }
      if (needClients) {
        tasks.push(
          fetchClientsPage(uid).then((res) => {
            if (cancelled) return;
            setClientsPage1(res.items);
            setClientsCursor(res.lastDoc);
            setClientsHasMore(res.hasMore);
          })
        );
      }
      if (needContacts) {
        tasks.push(
          fetchContactsPage(uid).then((res) => {
            if (cancelled) return;
            setContactsPage1(res.items);
            setContactsCursor(res.lastDoc);
            setContactsHasMore(res.hasMore);
          })
        );
      }
      if (tasks.length > 0) {
        await Promise.allSettled(tasks);
      }
    };

    void hydrateSecondary();
    return () => {
      cancelled = true;
    };
  }, [
    authReady,
    uid,
    activeTab,
    showCvUploadModal,
    editingJob,
    editingContact,
    editingClient,
    editingCandidate,
    workspaceJobId,
    candidatePendingJobSelect,
    directSubmission,
    candidatesPage1.length,
    jobsPage1.length,
    clientsPage1.length,
    contactsPage1.length,
  ]);

  const handleLoadMoreCandidates = async () => {
    if (!uid || !candidatesHasMore || !candidatesCursor || loadingMoreCandidates) return;
    setLoadingMoreCandidates(true);
    try {
      const res = await fetchCandidatesPage(uid, {
        pageSize: DEFAULT_PAGE_SIZE,
        cursor: candidatesCursor,
        stageFilter: candidateStageFilter as CandidateStage | 'All',
      });
      candidatesHasExtraRef.current = true;
      setCandidatesExtra((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...res.items.filter((item) => !seen.has(item.id))];
      });
      setCandidatesCursor(res.lastDoc);
      setCandidatesHasMore(res.hasMore);
    } finally {
      setLoadingMoreCandidates(false);
    }
  };

  const handleLoadMoreJobs = async () => {
    if (!uid || !jobsHasMore || !jobsCursor || loadingMoreJobs) return;
    setLoadingMoreJobs(true);
    try {
      const res = await fetchJobsPage(uid, {
        pageSize: DEFAULT_PAGE_SIZE,
        cursor: jobsCursor,
        statusFilter: jobStatusFilter,
        jobTypeFilter,
      });
      jobsHasExtraRef.current = true;
      setJobsExtra((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...res.items.filter((item) => !seen.has(item.id))];
      });
      setJobsCursor(res.lastDoc);
      setJobsHasMore(res.hasMore);
    } finally {
      setLoadingMoreJobs(false);
    }
  };

  const handleLoadMoreClients = async () => {
    if (!uid || !clientsHasMore || !clientsCursor || loadingMoreClients) return;
    setLoadingMoreClients(true);
    try {
      const res = await fetchClientsPage(uid, {
        pageSize: DEFAULT_PAGE_SIZE,
        cursor: clientsCursor,
        relationshipTypeFilter: clientTypeFilter,
      });
      clientsHasExtraRef.current = true;
      setClientsExtra((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...res.items.filter((item) => !seen.has(item.id))];
      });
      setClientsCursor(res.lastDoc);
      setClientsHasMore(res.hasMore);
    } finally {
      setLoadingMoreClients(false);
    }
  };

  const handleLoadMoreContacts = async () => {
    if (!uid || !contactsHasMore || !contactsCursor || loadingMoreContacts) return;
    setLoadingMoreContacts(true);
    try {
      const res = await fetchContactsPage(uid, {
        pageSize: DEFAULT_PAGE_SIZE,
        cursor: contactsCursor,
        clientIdFilter: contactClientFilter,
      });
      contactsHasExtraRef.current = true;
      setContactsExtra((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...res.items.filter((item) => !seen.has(item.id))];
      });
      setContactsCursor(res.lastDoc);
      setContactsHasMore(res.hasMore);
    } finally {
      setLoadingMoreContacts(false);
    }
  };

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
      await refreshMetricsAndOverview();
    } finally {
      setSeeding(false);
    }
  };

  const handleClearAllDatabase = async () => {
    if (!uid) return;
    setClearingDb(true);
    try {
      const { deletedCount } = await clearAllDatabaseContent(uid);
      setConfirmClearAll(false);
      setWorkspaceJobId(null);
      setEditingCandidate(undefined);
      setEditingClient(null);
      setEditingContact(null);
      setEditingJob(null);
      setResumeCandidateId('');
      setCandidatesPage1([]);
      setCandidatesExtra([]);
      setJobsPage1([]);
      setJobsExtra([]);
      setClientsPage1([]);
      setClientsExtra([]);
      setContactsPage1([]);
      setContactsExtra([]);
      setSubmissions([]);
      setEmailTemplates([]);
      setDocumentTemplates([]);
      await refreshMetricsAndOverview();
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

  // Metrics (server-side count/sum aggregations with local fallback)
  const activeCandidatesCount =
    metrics?.activeCandidates ?? candidates.filter((c) => c.stage !== 'Archived').length;
  const openJobsCount =
    metrics?.openJobs ??
    jobs.filter((j) => ['Open', 'Interviewing', 'Offer Pending'].includes(j.status)).length;
  const liveJobsCount =
    metrics?.liveJobs ?? jobs.filter((j) => j.jobType === 'Live Job' && j.status !== 'Archived').length;
  const leadJobsCount =
    metrics?.leadJobs ?? jobs.filter((j) => j.jobType === 'Lead' && j.status !== 'Archived').length;
  const totalClientsCount = metrics?.totalClients ?? clients.length;
  const activeCustomersCount =
    metrics?.customersCount ?? clients.filter((c) => c.relationshipType === 'Customer').length;
  const activeLeadsCount =
    metrics?.leadsCount ?? clients.filter((c) => c.relationshipType === 'Lead').length;
  const totalContactsCount = metrics?.totalContacts ?? contacts.length;
  const totalSubmissionsCount = metrics?.totalSubmissions ?? submissions.length;
  const leadPipelineValue =
    metrics?.leadPipelineValue ??
    clients
      .filter((c) => c.relationshipType === 'Lead')
      .reduce((acc, c) => acc + (c.estimatedDealValue || 0), 0);
  const totalBookValue =
    metrics?.totalBookValue ??
    clients
      .filter((c) => c.pipelineStage !== 'Inactive')
      .reduce((acc, c) => acc + (c.estimatedDealValue || 0), 0);

  const isEmptyWorkspace =
    !dataLoading &&
    (metrics
      ? metrics.totalCandidates === 0 &&
        metrics.totalJobs === 0 &&
        metrics.totalClients === 0 &&
        metrics.totalContacts === 0
      : candidates.length === 0 &&
        jobs.length === 0 &&
        clients.length === 0 &&
        contacts.length === 0);

  const hasBundledCapeTownExport = useMemo(
    () => clients.some((c) => c.id === 'placements24' || c.companyName === 'Placements24'),
    [clients]
  );

  const openImportModal = (
    mode: 'talent_hub' | 'crm_csv' | 'zoho_csv' = 'talent_hub',
    entityHint: 'clients' | 'contacts' | 'jobs' | null = null
  ) => {
    setTalentHubInitialAssetUrl(null);
    setImportModalMode(mode);
    setCrmCsvEntityHint(entityHint);
    if (uid) {
      void Promise.allSettled([
        clientsPage1.length === 0
          ? fetchClientsPage(uid, { pageSize: 100 }).then((r) => setClientsPage1(r.items))
          : Promise.resolve(),
        contactsPage1.length === 0
          ? fetchContactsPage(uid, { pageSize: 100 }).then((r) => setContactsPage1(r.items))
          : Promise.resolve(),
        jobsPage1.length === 0
          ? fetchJobsPage(uid, { pageSize: 100 }).then((r) => setJobsPage1(r.items))
          : Promise.resolve(),
        candidatesPage1.length === 0
          ? fetchCandidatesPage(uid, { pageSize: 100 }).then((r) => setCandidatesPage1(r.items))
          : Promise.resolve(),
        submissions.length === 0
          ? fetchSubmissionsPage(uid, { pageSize: 100 }).then((r) => setSubmissions(r.items))
          : Promise.resolve(),
        emailTemplates.length === 0
          ? fetchEmailTemplatesOnce(uid).then((rows) => setEmailTemplates(rows))
          : Promise.resolve(),
      ]);
    }
    setShowTalentHubImportModal(true);
  };

  const openBundledTalentHubExport = () => {
    setImportModalMode('talent_hub');
    setCrmCsvEntityHint(null);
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
    { id: 'clients', label: 'Clients & Leads', icon: Building2, count: totalClientsCount },
    { id: 'contacts', label: 'Contacts', icon: BookUser, count: totalContactsCount },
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
              openImportModal('talent_hub', null);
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
              onClick={() => openImportModal('talent_hub', null)}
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
                  onClick={() => openImportModal('talent_hub', null)}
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
                    {metrics?.stageCounts.Submitted ?? candidates.filter((c) => c.stage === 'Submitted').length} submitted ·{' '}
                    {(metrics?.stageCounts.Interviewing ?? 0) + (metrics?.stageCounts.Offer ?? 0) ||
                      candidates.filter((c) => c.stage === 'Interviewing' || c.stage === 'Offer').length}{' '}
                    interviewing/offer
                  </p>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs font-medium text-slate-500">Jobs (Live / Lead)</p>
                  <p className="mt-2 text-2xl font-bold text-slate-900 font-mono-tabular">
                    {dataLoading ? '—' : `${liveJobsCount} / ${leadJobsCount}`}
                  </p>
                  <p className="mt-1 text-xs text-slate-500 tabular-nums">
                    {totalSubmissionsCount} total client submissions logged
                  </p>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs font-medium text-slate-500">Customers, Leads &amp; Contacts</p>
                  <p className="mt-2 text-2xl font-bold text-slate-900 font-mono-tabular">
                    {dataLoading ? '—' : `${activeCustomersCount} / ${activeLeadsCount}`}
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    Active customers · prospective leads · {totalContactsCount} contacts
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
                        const count =
                          metrics?.stageCounts[stage] ??
                          candidates.filter((c) => c.stage === stage).length;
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
                                    onChange={(e) => {
                                      void updateCandidateStage({
                                        ownerId: uid!,
                                        candidateId: cand.id,
                                        candidateName: cand.fullName,
                                        stage: e.target.value as CandidateStage,
                                        assignedJobId: cand.assignedJobId,
                                        assignedClientName: cand.assignedClientName,
                                      }).then(() => refreshMetricsAndOverview());
                                    }}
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
                  <PaginationFooter
                    loadedCount={candidates.length}
                    filteredCount={filteredCandidates.length}
                    totalCount={
                      candidateStageFilter === 'All'
                        ? metrics?.totalCandidates
                        : metrics?.stageCounts[candidateStageFilter as CandidateStage]
                    }
                    hasMore={candidatesHasMore}
                    loading={loadingMoreCandidates}
                    onLoadMore={handleLoadMoreCandidates}
                    label="candidates"
                  />
                </div>
              ) : (
                <div className="space-y-4">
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
                                    onChange={(e) => {
                                      void updateCandidateStage({
                                        ownerId: uid!,
                                        candidateId: cand.id,
                                        candidateName: cand.fullName,
                                        stage: e.target.value as CandidateStage,
                                        assignedJobId: cand.assignedJobId,
                                        assignedClientName: cand.assignedClientName,
                                      }).then(() => refreshMetricsAndOverview());
                                    }}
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
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <PaginationFooter
                    loadedCount={candidates.length}
                    filteredCount={filteredCandidates.length}
                    totalCount={
                      candidateStageFilter === 'All'
                        ? metrics?.totalCandidates
                        : metrics?.stageCounts[candidateStageFilter as CandidateStage]
                    }
                    hasMore={candidatesHasMore}
                    loading={loadingMoreCandidates}
                    onLoadMore={handleLoadMoreCandidates}
                    label="candidates"
                  />
                </div>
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

                <div className="flex items-center gap-1.5 overflow-x-auto">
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
                  <button
                    type="button"
                    onClick={() => openImportModal('crm_csv', 'jobs')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-900 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 ml-1"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-blue-700" />
                    Import CSV
                  </button>
                </div>
              </div>

              {filteredJobs.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
                  <p className="text-sm font-semibold text-slate-900">No job requisitions found</p>
                  <p className="text-xs text-slate-500 mt-1">
                    Create a Live Job or Lead linked to a CRM company, or import a Jobs CSV.
                  </p>
                  <div className="mt-4 inline-flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setEditingJob({ job: null })}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Create Job Requisition
                    </button>
                    <button
                      type="button"
                      onClick={() => openImportModal('crm_csv', 'jobs')}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-900 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-blue-700" />
                      Import Jobs CSV
                    </button>
                  </div>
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
                                  onChange={(e) => {
                                    void updateJobStatus(
                                      job.id,
                                      e.target.value as JobStatus,
                                      job.priority
                                    ).then(() => refreshMetricsAndOverview());
                                  }}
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
                  <PaginationFooter
                    loadedCount={jobs.length}
                    filteredCount={filteredJobs.length}
                    totalCount={
                      jobStatusFilter === 'All' && jobTypeFilter === 'All'
                        ? metrics?.totalJobs
                        : jobStatusFilter === 'All' && jobTypeFilter === 'Live Job'
                          ? metrics?.liveJobs
                          : jobStatusFilter === 'All' && jobTypeFilter === 'Lead'
                            ? metrics?.leadJobs
                            : undefined
                    }
                    hasMore={jobsHasMore}
                    loading={loadingMoreJobs}
                    onLoadMore={handleLoadMoreJobs}
                    label="jobs"
                  />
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

                <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto">
                  <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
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
                          ? `All (${totalClientsCount})`
                          : type === 'Customer'
                            ? `Customers (${activeCustomersCount})`
                            : `Leads (${activeLeadsCount})`}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => openImportModal('crm_csv', 'clients')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-900 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-blue-700" />
                    Import CSV
                  </button>
                </div>
              </div>

              {filteredClients.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
                  <p className="text-sm font-semibold text-slate-900">No customers or leads found</p>
                  <p className="text-xs text-slate-500 mt-1">
                    Add prospective client leads to track outreach, or import a Clients CSV.
                  </p>
                  <div className="mt-4 inline-flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setEditingClient({ client: null, defaultType: 'Lead' })}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Customer or Lead
                    </button>
                    <button
                      type="button"
                      onClick={() => openImportModal('crm_csv', 'clients')}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-900 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-blue-700" />
                      Import Clients CSV
                    </button>
                  </div>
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
                                        onClick={() => {
                                          void updateClientStage({
                                            ownerId: uid!,
                                            clientId: acc.id,
                                            companyName: acc.companyName,
                                            relationshipType: 'Customer',
                                            pipelineStage: 'Active Client',
                                            nextFollowUp: acc.nextFollowUp,
                                            isConversion: true,
                                          }).then(() => refreshMetricsAndOverview());
                                        }}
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
                    <PaginationFooter
                      loadedCount={clients.length}
                      filteredCount={filteredClients.length}
                      totalCount={
                        clientTypeFilter === 'All'
                          ? metrics?.totalClients
                          : clientTypeFilter === 'Customer'
                            ? metrics?.customersCount
                            : metrics?.leadsCount
                      }
                      hasMore={clientsHasMore}
                      loading={loadingMoreClients}
                      onLoadMore={handleLoadMoreClients}
                      label="accounts"
                    />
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

                <div className="flex flex-wrap items-center gap-2.5">
                  <select
                    aria-label="Filter contacts by company"
                    value={contactClientFilter}
                    onChange={(e) => setContactClientFilter(e.target.value)}
                    className="px-3 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-700"
                  >
                    <option value="All">All Companies ({totalContactsCount})</option>
                    {[...clients]
                      .sort((a, b) => a.companyName.localeCompare(b.companyName))
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.companyName}
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => openImportModal('crm_csv', 'contacts')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-900 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-blue-700" />
                    Import CSV
                  </button>
                </div>
              </div>

              {totalClientsCount === 0 && clients.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
                  <p className="text-sm font-semibold text-slate-900">
                    Add a Client or Company before creating contacts
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    Every contact in Expertism links to a client account — import a Contacts CSV (with company names) to auto-create parent companies automatically.
                  </p>
                  <div className="mt-4 inline-flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setEditingClient({ client: null, defaultType: 'Lead' })}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Client / Lead
                    </button>
                    <button
                      type="button"
                      onClick={() => openImportModal('crm_csv', 'contacts')}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-900 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-blue-700" />
                      Import Contacts CSV
                    </button>
                  </div>
                </div>
              ) : filteredContacts.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
                  <p className="text-sm font-semibold text-slate-900">No contacts found</p>
                  <p className="text-xs text-slate-500 mt-1">
                    Add stakeholder contacts linked directly to your CRM customers and leads, or import a Contacts CSV.
                  </p>
                  <div className="mt-4 inline-flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={() =>
                        setEditingContact({
                          contact: null,
                          defaultClientId:
                            contactClientFilter !== 'All' ? contactClientFilter : undefined,
                        })
                      }
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Contact
                    </button>
                    <button
                      type="button"
                      onClick={() => openImportModal('crm_csv', 'contacts')}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-900 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-blue-700" />
                      Import Contacts CSV
                    </button>
                  </div>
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
                  <PaginationFooter
                    loadedCount={contacts.length}
                    filteredCount={filteredContacts.length}
                    totalCount={contactClientFilter === 'All' ? metrics?.totalContacts : undefined}
                    hasMore={contactsHasMore}
                    loading={loadingMoreContacts}
                    onLoadMore={handleLoadMoreContacts}
                    label="contacts"
                  />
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
            void refreshMetricsAndOverview();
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
          onClose={() => {
            setEditingCandidate(undefined);
            void refreshMetricsAndOverview();
          }}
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
          onClose={() => {
            setEditingClient(null);
            void refreshMetricsAndOverview();
          }}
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
          onClose={() => {
            setEditingContact(null);
            void refreshMetricsAndOverview();
          }}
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
          onClose={() => {
            setEditingJob(null);
            void refreshMetricsAndOverview();
          }}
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
          onClose={() => {
            setWorkspaceJobId(null);
            void refreshMetricsAndOverview();
          }}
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
            void refreshMetricsAndOverview();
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
          initialMode={importModalMode}
          initialCsvEntityHint={crmCsvEntityHint}
          existing={{
            clients,
            contacts,
            jobs,
            candidates,
            submissions,
            emailTemplates,
          }}
          incomingPostMessage={incomingPostMessage}
          initialAssetUrl={talentHubInitialAssetUrl}
          blockedPostMessageNotice={blockedPostMessageNotice}
          onClearPostMessageNotice={() => setBlockedPostMessageNotice(null)}
          onImported={() => {
            void refreshMetricsAndOverview();
          }}
          onClose={() => {
            setShowTalentHubImportModal(false);
            setImportModalMode('talent_hub');
            setCrmCsvEntityHint(null);
            setTalentHubInitialAssetUrl(null);
            setIncomingPostMessage(null);
            setBlockedPostMessageNotice(null);
            void refreshMetricsAndOverview();
          }}
        />
      )}
    </div>
  );
}

interface PaginationFooterProps {
  loadedCount: number;
  filteredCount: number;
  totalCount?: number;
  hasMore: boolean;
  loading: boolean;
  onLoadMore: () => void;
  label: string;
}

function PaginationFooter({
  loadedCount,
  filteredCount,
  totalCount,
  hasMore,
  loading,
  onLoadMore,
  label,
}: PaginationFooterProps) {
  if (loadedCount === 0 && !hasMore) return null;
  const resolvedTotal = typeof totalCount === 'number' ? Math.max(totalCount, loadedCount) : undefined;
  return (
    <div className="border-t border-slate-200 bg-slate-50/70 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
      <span className="text-slate-500 font-mono-tabular">
        Showing {filteredCount === loadedCount ? loadedCount : `${filteredCount} matching of ${loadedCount}`}{' '}
        {resolvedTotal !== undefined ? `of ${resolvedTotal} ` : ''}
        {label}
      </span>
      {hasMore ? (
        <button
          type="button"
          disabled={loading}
          onClick={onLoadMore}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-white border border-slate-200 rounded-lg hover:bg-blue-50/50 disabled:opacity-60 transition-colors whitespace-nowrap"
        >
          {loading ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Loading...
            </>
          ) : (
            `Load ${DEFAULT_PAGE_SIZE} more`
          )}
        </button>
      ) : (
        <span className="text-slate-400 font-mono-tabular">
          All {loadedCount} loaded
        </span>
      )}
    </div>
  );
}
