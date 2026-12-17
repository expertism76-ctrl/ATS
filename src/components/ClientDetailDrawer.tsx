import React, { useEffect, useState } from 'react';
import {
  Briefcase,
  Building2,
  ExternalLink,
  Loader2,
  Pencil,
  Plus,
  StickyNote,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  createNoteRecord,
  deleteNoteRecord,
  fetchClientContactsByClient,
  fetchJobsByClient,
  fetchNotesByEntity,
} from '../services/firestoreService';
import type { Client, ClientContact, Job, Note } from '../types';

interface ClientDetailDrawerProps {
  ownerId: string;
  client: Client;
  onClose: () => void;
  onEditClient: (client: Client) => void;
  onAddContact: (clientId: string) => void;
  onEditContact: (contact: ClientContact) => void;
  onAddJob: (clientId: string) => void;
  onOpenJob: (job: Job) => void;
}

type ClientTab = 'contacts' | 'jobs' | 'notes';

function formatNoteDate(ts: unknown): string {
  if (!ts) return 'Just now';
  let ms = 0;
  if (typeof ts === 'string') ms = Date.parse(ts) || 0;
  else if (typeof ts === 'object' && ts !== null && 'toMillis' in ts && typeof (ts as { toMillis: () => number }).toMillis === 'function') {
    ms = (ts as { toMillis: () => number }).toMillis();
  } else if (typeof ts === 'object' && ts !== null && 'seconds' in ts && typeof (ts as { seconds: number }).seconds === 'number') {
    ms = (ts as { seconds: number }).seconds * 1000;
  }
  if (!ms) return 'Just now';
  return new Date(ms).toLocaleDateString('en-ZA', { year: 'numeric', month: 'short', day: 'numeric' });
}

export const ClientDetailDrawer: React.FC<ClientDetailDrawerProps> = ({
  ownerId,
  client,
  onClose,
  onEditClient,
  onAddContact,
  onEditContact,
  onAddJob,
  onOpenJob,
}) => {
  const [activeTab, setActiveTab] = useState<ClientTab>('contacts');
  const [contacts, setContacts] = useState<ClientContact[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [loading, setLoading] = useState(true);
  const [noteContent, setNoteContent] = useState('');
  const [noteType, setNoteType] = useState('Account Note');
  const [savingNote, setSavingNote] = useState(false);

  const loadRelations = async () => {
    setLoading(true);
    try {
      const [cRows, jRows, nRows] = await Promise.all([
        fetchClientContactsByClient(ownerId, client.id),
        fetchJobsByClient(ownerId, client.id),
        fetchNotesByEntity(ownerId, 'client_id', client.id),
      ]);
      setContacts(cRows);
      setJobs(jRows);
      setNotes(nRows);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadRelations();
  }, [ownerId, client.id]);

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteContent.trim()) return;
    setSavingNote(true);
    try {
      await createNoteRecord(ownerId, {
        owner_name: 'Recruiter',
        note_type: noteType,
        content: noteContent.trim(),
        module: 'Clients',
        parent_id: client.id,
        candidate_id: null,
        client_id: client.id,
        contact_id: null,
        job_id: null,
        interview_id: null,
        created_by: 'Recruiter',
      });
      setNoteContent('');
      const updated = await fetchNotesByEntity(ownerId, 'client_id', client.id);
      setNotes(updated);
    } finally {
      setSavingNote(false);
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    await deleteNoteRecord(noteId);
    setNotes((prev) => prev.filter((n) => n.id !== noteId));
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex justify-end">
      <div className="w-full max-w-3xl bg-white h-full border-l border-slate-200 flex flex-col overflow-hidden">
        <div className="flex items-start justify-between px-6 py-4 border-b border-slate-200 gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <Building2 className="w-5 h-5 text-blue-700 shrink-0" />
              <h2 className="text-lg font-semibold text-slate-900 truncate">{client.company_name}</h2>
              <span
                className={`text-xs font-semibold ${
                  client.status === 'Active'
                    ? 'text-emerald-700'
                    : client.status === 'Lead'
                      ? 'text-amber-700'
                      : 'text-slate-500'
                }`}
              >
                · {client.status}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              {[
                client.company_type || 'Company',
                client.industry || 'General Industry',
                client.reg_number ? `Reg: ${client.reg_number}` : '',
                client.location || '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onEditClient(client)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
            >
              <Pencil className="w-3.5 h-3.5" />
              Edit Company
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close drawer"
              className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Company Information Header Summary */}
        <div className="px-6 py-4 bg-slate-50 border-b border-slate-200 space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div>
              <div className="text-slate-500">Company Type</div>
              <div className="font-medium text-slate-900 mt-0.5">{client.company_type || '—'}</div>
            </div>
            <div>
              <div className="text-slate-500">Reg Number</div>
              <div className="font-medium text-slate-900 font-mono-tabular mt-0.5">
                {client.reg_number || '—'}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Fee Terms</div>
              <div className="font-medium text-slate-900 mt-0.5">{client.fee_terms || '—'}</div>
            </div>
            <div>
              <div className="text-slate-500">Website</div>
              <div className="mt-0.5 truncate">
                {client.website ? (
                  <a
                    href={client.website.startsWith('http') ? client.website : `https://${client.website}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-blue-700 hover:underline"
                  >
                    <span className="truncate">{client.website}</span>
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </a>
                ) : (
                  <span className="text-slate-400">—</span>
                )}
              </div>
            </div>
          </div>
          {client.about_us && (
            <p className="text-xs text-slate-600 leading-relaxed bg-white border border-slate-200 rounded-lg p-3">
              {client.about_us}
            </p>
          )}
        </div>

        {/* Relational Tabs */}
        <div className="px-6 pt-2 border-b border-slate-200 flex items-center gap-2 bg-white">
          <button
            type="button"
            onClick={() => setActiveTab('contacts')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'contacts'
                ? 'border-blue-700 text-blue-700'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            Contacts ({contacts.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('jobs')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'jobs'
                ? 'border-blue-700 text-blue-700'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <Briefcase className="w-3.5 h-3.5" />
            Jobs ({jobs.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('notes')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'notes'
                ? 'border-blue-700 text-blue-700'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            <StickyNote className="w-3.5 h-3.5" />
            Notes ({notes.length})
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading linked relational records...
            </div>
          ) : (
            <>
              {activeTab === 'contacts' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Client Contacts
                    </h3>
                    <button
                      type="button"
                      onClick={() => onAddContact(client.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Contact
                    </button>
                  </div>
                  {contacts.length === 0 ? (
                    <div className="border border-dashed border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
                      No contacts linked to {client.company_name} yet.
                    </div>
                  ) : (
                    <div className="border border-slate-200 rounded-xl divide-y divide-slate-100">
                      {contacts.map((cnt) => (
                        <div
                          key={cnt.id}
                          className="p-4 flex items-center justify-between gap-4 hover:bg-slate-50/70"
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-slate-900 flex items-center gap-2 flex-wrap">
                              <span>{cnt.full_name}</span>
                              {cnt.is_primary_contact && (
                                <span className="text-xs font-semibold text-blue-700">· Primary</span>
                              )}
                              <span className="text-xs text-slate-500">· {cnt.contact_stage}</span>
                            </div>
                            <div className="text-xs text-slate-500 mt-0.5 truncate">
                              {[cnt.job_title, cnt.department, cnt.email, cnt.work_phone || cnt.mobile]
                                .filter(Boolean)
                                .join(' · ') || 'No additional details'}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => onEditContact(cnt)}
                            className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap shrink-0"
                          >
                            Edit
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'jobs' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                      Requisitions for {client.company_name}
                    </h3>
                    <button
                      type="button"
                      onClick={() => onAddJob(client.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Job
                    </button>
                  </div>
                  {jobs.length === 0 ? (
                    <div className="border border-dashed border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
                      No jobs linked to {client.company_name} yet.
                    </div>
                  ) : (
                    <div className="border border-slate-200 rounded-xl divide-y divide-slate-100">
                      {jobs.map((job) => (
                        <div
                          key={job.id}
                          className="p-4 flex items-center justify-between gap-4 hover:bg-slate-50/70"
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-slate-900 truncate">
                              {job.title}
                              <span className="ml-2 text-xs font-normal text-slate-500">
                                · {job.job_type} · {job.status}
                              </span>
                            </div>
                            <div className="text-xs text-slate-500 mt-0.5 truncate">
                              {[job.employment_type, job.location, job.rate_or_salary_range]
                                .filter(Boolean)
                                .join(' · ')}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => onOpenJob(job)}
                            className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap shrink-0"
                          >
                            Open Workspace
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'notes' && (
                <div className="space-y-4">
                  <form onSubmit={handleAddNote} className="space-y-2.5 bg-slate-50 p-4 rounded-xl border border-slate-200">
                    <div className="flex items-center justify-between gap-3">
                      <label className="text-xs font-semibold text-slate-800">Add Client Note</label>
                      <input
                        type="text"
                        value={noteType}
                        onChange={(e) => setNoteType(e.target.value)}
                        placeholder="Note type"
                        className="px-2.5 py-1 text-xs bg-white border border-slate-200 rounded-md w-40"
                      />
                    </div>
                    <textarea
                      rows={2}
                      value={noteContent}
                      onChange={(e) => setNoteContent(e.target.value)}
                      placeholder="Log account call, SLA update, or hiring roadmap note..."
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
                    />
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={savingNote || !noteContent.trim()}
                        className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
                      >
                        {savingNote ? 'Saving...' : 'Save Note'}
                      </button>
                    </div>
                  </form>

                  {notes.length === 0 ? (
                    <div className="border border-dashed border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
                      No notes recorded for this client yet.
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {notes.map((n) => (
                        <div
                          key={n.id}
                          className="p-3.5 bg-white border border-slate-200 rounded-xl space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                            <span className="font-medium text-slate-700">
                              {n.note_type || 'General'} · {n.owner_name || n.created_by || 'Recruiter'}
                            </span>
                            <div className="flex items-center gap-2">
                              <span className="font-mono-tabular">{formatNoteDate(n.created_at)}</span>
                              <button
                                type="button"
                                onClick={() => handleDeleteNote(n.id)}
                                className="p-1 text-slate-400 hover:text-red-600 rounded"
                                aria-label="Delete note"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                          <p className="text-sm text-slate-800 whitespace-pre-wrap">{n.content}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
