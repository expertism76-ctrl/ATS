import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Loader2,
  Mail,
  Phone,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { auth } from '../firebase';
import {
  createClientContactRecord,
  deleteClientContactRecord,
  updateClientContactEnrichment,
  updateClientContactRecord,
  type ClientContactInput,
} from '../services/firestoreService';
import { CONTACT_STAGES, type Client, type ClientContact, type ContactStage } from '../types';

type EnrichmentConfidence = 'High' | 'Medium' | 'Low';

interface EnrichedEmailCandidate {
  value: string;
  source: string;
  sourceUrl?: string;
  confidence: EnrichmentConfidence;
  note?: string;
}

interface EnrichedPhoneCandidate {
  value: string;
  type: 'work' | 'mobile' | 'unknown';
  source: string;
  sourceUrl?: string;
  confidence: EnrichmentConfidence;
  note?: string;
}

interface EnrichmentResponse {
  summary: string;
  emails: EnrichedEmailCandidate[];
  phones: EnrichedPhoneCandidate[];
  sources: Array<{ url: string; title?: string }>;
}

const CONFIDENCE_STYLES: Record<EnrichmentConfidence, string> = {
  High: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  Medium: 'bg-amber-50 text-amber-700 border-amber-200',
  Low: 'bg-slate-100 text-slate-600 border-slate-200',
};

function safeExternalUrl(raw?: string): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

interface ContactModalProps {
  ownerId: string;
  contact: ClientContact | null;
  clients: Client[];
  defaultClientId?: string | null;
  onClose: () => void;
  onCreateCompanyFirst?: () => void;
}

export const ContactModal: React.FC<ContactModalProps> = ({
  ownerId,
  contact,
  clients,
  defaultClientId = null,
  onClose,
  onCreateCompanyFirst,
}) => {
  const sortedClients = useMemo(
    () => [...clients].sort((a, b) => a.company_name.localeCompare(b.company_name)),
    [clients]
  );

  const initialClientId: string | null =
    contact !== null ? contact.client_id : defaultClientId || null;

  const [form, setForm] = useState<ClientContactInput>(() =>
    contact
      ? {
          client_id: contact.client_id,
          first_name: contact.first_name || '',
          last_name: contact.last_name || '',
          full_name: contact.full_name,
          email: contact.email,
          secondary_email: contact.secondary_email || '',
          job_title: contact.job_title,
          department: contact.department,
          division: contact.division || '',
          team: contact.team || '',
          work_phone: contact.work_phone,
          mobile: contact.mobile,
          linkedin_url: contact.linkedin_url,
          is_primary_contact: contact.is_primary_contact,
          contact_stage: contact.contact_stage,
          mailing_street: contact.mailing_street || '',
          mailing_city: contact.mailing_city || '',
          mailing_state: contact.mailing_state || '',
          mailing_zip: contact.mailing_zip || '',
          mailing_country: contact.mailing_country || '',
          owner_name: contact.owner_name || '',
          source: contact.source || '',
          opt_in_status: contact.opt_in_status || '',
          email_opt_out: Boolean(contact.email_opt_out),
        }
      : {
          client_id: initialClientId,
          first_name: '',
          last_name: '',
          full_name: '',
          email: '',
          secondary_email: '',
          job_title: '',
          department: '',
          division: '',
          team: '',
          work_phone: '',
          mobile: '',
          linkedin_url: '',
          is_primary_contact: false,
          contact_stage: 'Active',
          mailing_street: '',
          mailing_city: '',
          mailing_state: '',
          mailing_zip: '',
          mailing_country: '',
          owner_name: '',
          source: '',
          opt_in_status: '',
          email_opt_out: false,
        }
  );

  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [enriching, setEnriching] = useState(false);
  const [applyingEnrichment, setApplyingEnrichment] = useState(false);
  const [enrichmentResult, setEnrichmentResult] = useState<EnrichmentResponse | null>(null);
  const [enrichmentError, setEnrichmentError] = useState<string | null>(null);
  const [enrichmentNotice, setEnrichmentNotice] = useState<string | null>(null);
  const [selectedEmail, setSelectedEmail] = useState<string>('');
  const [selectedPhone, setSelectedPhone] = useState<string>('');
  const [phoneTarget, setPhoneTarget] = useState<'work_phone' | 'mobile'>('work_phone');

  const selectedClient = form.client_id
    ? sortedClients.find((c) => c.id === form.client_id) || null
    : null;

  const handleNamePartChange = (first: string, last: string) => {
    const autoFull = [first, last].filter(Boolean).join(' ').trim();
    setForm((prev) => ({
      ...prev,
      first_name: first,
      last_name: last,
      full_name:
        !prev.full_name || prev.full_name === [prev.first_name, prev.last_name].filter(Boolean).join(' ').trim()
          ? autoFull
          : prev.full_name,
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const derivedFull =
      form.full_name.trim() || [form.first_name, form.last_name].filter(Boolean).join(' ').trim();
    if (!derivedFull) {
      setError('Contact name is required.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const payload: ClientContactInput = {
        ...form,
        full_name: derivedFull,
        client_id: form.client_id ? form.client_id : null,
      };
      if (contact) {
        await updateClientContactRecord(ownerId, contact.id, payload);
      } else {
        await createClientContactRecord(ownerId, payload);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save contact.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!contact) return;
    setSaving(true);
    setError(null);
    try {
      await deleteClientContactRecord(ownerId, contact.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete contact.');
      setSaving(false);
    }
  };

  const handleEnrich = async () => {
    const derivedFull =
      form.full_name.trim() || [form.first_name, form.last_name].filter(Boolean).join(' ').trim();
    if (!derivedFull) {
      setEnrichmentError('Enter a contact name before running enrichment.');
      setEnrichmentNotice(null);
      return;
    }

    setEnriching(true);
    setEnrichmentError(null);
    setEnrichmentNotice(null);
    setEnrichmentResult(null);
    setSelectedEmail('');
    setSelectedPhone('');

    try {
      const idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
      if (!idToken) {
        throw new Error('Please sign in again to enrich contacts.');
      }

      const response = await fetch('/api/contacts/enrich', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          fullName: derivedFull,
          companyName: selectedClient?.company_name || '',
          jobTitle: form.job_title,
          linkedinUrl: form.linkedin_url,
          existingEmail: form.email,
          existingPhone: form.work_phone || form.mobile,
        }),
      });

      let payload: Partial<EnrichmentResponse> & { error?: string } = {};
      try {
        payload = (await response.json()) as Partial<EnrichmentResponse> & { error?: string };
      } catch {
        throw new Error('Enrichment endpoint returned an unreadable response.');
      }

      if (!response.ok) {
        throw new Error(payload.error || `Enrichment request failed (${response.status}).`);
      }

      const emails = Array.isArray(payload.emails) ? payload.emails : [];
      const phones = Array.isArray(payload.phones) ? payload.phones : [];
      const sources = Array.isArray(payload.sources) ? payload.sources : [];
      const summary =
        typeof payload.summary === 'string' && payload.summary.trim()
          ? payload.summary.trim()
          : 'No publicly listed email addresses or phone numbers were found.';

      if (emails.length === 0 && phones.length === 0) {
        setEnrichmentError(`${summary} Existing contact fields were kept unchanged.`);
        return;
      }

      setEnrichmentResult({ summary, emails, phones, sources });
      setPhoneTarget(phones[0]?.type === 'mobile' ? 'mobile' : 'work_phone');
    } catch (err) {
      setEnrichmentError(
        err instanceof Error
          ? `${err.message} Existing contact fields were kept unchanged.`
          : 'Unable to enrich contact right now. Existing contact fields were kept unchanged.'
      );
    } finally {
      setEnriching(false);
    }
  };

  const handleApplyEnrichment = async () => {
    if (!selectedEmail && !selectedPhone) return;

    const patch: { email?: string; work_phone?: string; mobile?: string } = {};
    if (selectedEmail) patch.email = selectedEmail;
    if (selectedPhone) {
      if (phoneTarget === 'mobile') {
        patch.mobile = selectedPhone;
      } else {
        patch.work_phone = selectedPhone;
      }
    }

    setApplyingEnrichment(true);
    setEnrichmentError(null);
    setEnrichmentNotice(null);

    try {
      if (contact) {
        const applied = await updateClientContactEnrichment(contact.id, patch);
        setForm((prev) => ({
          ...prev,
          ...(applied.email !== undefined ? { email: applied.email } : {}),
          ...(applied.work_phone !== undefined ? { work_phone: applied.work_phone } : {}),
          ...(applied.mobile !== undefined ? { mobile: applied.mobile } : {}),
        }));
      } else {
        setForm((prev) => ({
          ...prev,
          ...(patch.email !== undefined ? { email: patch.email } : {}),
          ...(patch.work_phone !== undefined ? { work_phone: patch.work_phone } : {}),
          ...(patch.mobile !== undefined ? { mobile: patch.mobile } : {}),
        }));
      }

      const appliedLabels: string[] = [];
      if (patch.email) appliedLabels.push(`email (${patch.email})`);
      if (patch.work_phone) appliedLabels.push(`work phone (${patch.work_phone})`);
      if (patch.mobile) appliedLabels.push(`mobile (${patch.mobile})`);

      setEnrichmentNotice(
        contact
          ? `Updated contact in Firestore with ${appliedLabels.join(' and ')}.`
          : `Applied ${appliedLabels.join(' and ')} to the form. Click Create Contact to save.`
      );
      setEnrichmentResult(null);
      setSelectedEmail('');
      setSelectedPhone('');
    } catch (err) {
      setEnrichmentError(
        err instanceof Error
          ? `Failed to save enrichment: ${err.message}`
          : 'Failed to update contact in Firestore.'
      );
    } finally {
      setApplyingEnrichment(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              {contact ? `Edit ${contact.full_name}` : 'Add Client Contact'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Stored in client_contacts with optional client_id foreign key and non-unique email support.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close contact modal"
            className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {enrichmentNotice && (
            <div className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-lg border border-emerald-200 bg-emerald-50 text-xs text-emerald-800">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <div className="flex-1">{enrichmentNotice}</div>
              <button
                type="button"
                onClick={() => setEnrichmentNotice(null)}
                aria-label="Dismiss confirmation"
                className="text-emerald-700 hover:text-emerald-900"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {enrichmentError && (
            <div className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700">
              <div className="flex-1">{enrichmentError}</div>
              <button
                type="button"
                onClick={() => setEnrichmentError(null)}
                aria-label="Dismiss enrichment error"
                className="text-red-600 hover:text-red-900"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {enrichmentResult && (
            <div className="rounded-lg border border-blue-200 bg-slate-50/90 p-4 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Enrichment Review</h3>
                  <p className="text-xs text-slate-600 mt-0.5">{enrichmentResult.summary}</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEnrichmentResult(null);
                    setSelectedEmail('');
                    setSelectedPhone('');
                  }}
                  aria-label="Dismiss enrichment results"
                  className="p-1 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-200/70"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {enrichmentResult.emails.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                    <Mail className="w-3.5 h-3.5 text-slate-500" />
                    <span>Email Candidates</span>
                  </div>
                  <label className="flex items-center gap-2.5 px-3 py-2 rounded-md border border-slate-200 bg-white text-xs cursor-pointer">
                    <input
                      type="radio"
                      name="enrich-email"
                      checked={selectedEmail === ''}
                      onChange={() => setSelectedEmail('')}
                      className="text-blue-700"
                    />
                    <span className="text-slate-600">
                      Keep current{form.email ? `: ${form.email}` : ' (empty)'}
                    </span>
                  </label>
                  {enrichmentResult.emails.map((candidate) => {
                    const href = safeExternalUrl(candidate.sourceUrl);
                    const isSelected = selectedEmail === candidate.value;
                    return (
                      <label
                        key={candidate.value}
                        className={`flex items-start gap-2.5 px-3 py-2 rounded-md border text-xs cursor-pointer transition-colors ${
                          isSelected
                            ? 'border-blue-600 bg-blue-50/60'
                            : 'border-slate-200 bg-white hover:bg-slate-50'
                        }`}
                      >
                        <input
                          type="radio"
                          name="enrich-email"
                          checked={isSelected}
                          onChange={() => setSelectedEmail(candidate.value)}
                          className="mt-0.5 text-blue-700"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium text-slate-900 break-all">
                              {candidate.value}
                            </span>
                            <span
                              className={`inline-flex items-center px-1.5 py-0.5 text-[10px] font-medium border rounded ${CONFIDENCE_STYLES[candidate.confidence]}`}
                            >
                              {candidate.confidence}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 mt-0.5 text-[11px] text-slate-500">
                            {href ? (
                              <a
                                href={href}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                className="inline-flex items-center gap-1 text-blue-700 hover:underline"
                              >
                                {candidate.source}
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            ) : (
                              <span>{candidate.source}</span>
                            )}
                            {candidate.note && <span>· {candidate.note}</span>}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}

              {enrichmentResult.phones.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                      <Phone className="w-3.5 h-3.5 text-slate-500" />
                      <span>Phone Candidates</span>
                    </div>
                    {selectedPhone && (
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-600">
                        <span>Save to:</span>
                        <select
                          value={phoneTarget}
                          onChange={(e) =>
                            setPhoneTarget(e.target.value as 'work_phone' | 'mobile')
                          }
                          className="px-2 py-0.5 text-[11px] bg-white border border-slate-200 rounded"
                        >
                          <option value="work_phone">Work Phone</option>
                          <option value="mobile">Mobile</option>
                        </select>
                      </div>
                    )}
                  </div>
                  <label className="flex items-center gap-2.5 px-3 py-2 rounded-md border border-slate-200 bg-white text-xs cursor-pointer">
                    <input
                      type="radio"
                      name="enrich-phone"
                      checked={selectedPhone === ''}
                      onChange={() => setSelectedPhone('')}
                      className="text-blue-700"
                    />
                    <span className="text-slate-600">
                      Keep current
                      {form.work_phone || form.mobile
                        ? `: ${[form.work_phone && `Work ${form.work_phone}`, form.mobile && `Mobile ${form.mobile}`]
                            .filter(Boolean)
                            .join(' / ')}`
                        : ' (empty)'}
                    </span>
                  </label>
                  {enrichmentResult.phones.map((candidate) => {
                    const href = safeExternalUrl(candidate.sourceUrl);
                    const isSelected = selectedPhone === candidate.value;
                    return (
                      <label
                        key={`${candidate.value}-${candidate.type}`}
                        className={`flex items-start gap-2.5 px-3 py-2 rounded-md border text-xs cursor-pointer transition-colors ${
                          isSelected
                            ? 'border-blue-600 bg-blue-50/60'
                            : 'border-slate-200 bg-white hover:bg-slate-50'
                        }`}
                      >
                        <input
                          type="radio"
                          name="enrich-phone"
                          checked={isSelected}
                          onChange={() => {
                            setSelectedPhone(candidate.value);
                            setPhoneTarget(candidate.type === 'mobile' ? 'mobile' : 'work_phone');
                          }}
                          className="mt-0.5 text-blue-700"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium text-slate-900 font-mono-tabular">
                              {candidate.value}
                            </span>
                            {candidate.type !== 'unknown' && (
                              <span className="text-[10px] uppercase tracking-wide text-slate-500">
                                {candidate.type}
                              </span>
                            )}
                            <span
                              className={`inline-flex items-center px-1.5 py-0.5 text-[10px] font-medium border rounded ${CONFIDENCE_STYLES[candidate.confidence]}`}
                            >
                              {candidate.confidence}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 mt-0.5 text-[11px] text-slate-500">
                            {href ? (
                              <a
                                href={href}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                className="inline-flex items-center gap-1 text-blue-700 hover:underline"
                              >
                                {candidate.source}
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            ) : (
                              <span>{candidate.source}</span>
                            )}
                            {candidate.note && <span>· {candidate.note}</span>}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}

              {enrichmentResult.sources.length > 0 && (
                <div className="pt-2 border-t border-slate-200 text-[11px] text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-medium text-slate-600">Sources:</span>
                  {enrichmentResult.sources.map((src) => {
                    const href = safeExternalUrl(src.url);
                    if (!href) return null;
                    return (
                      <a
                        key={href}
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-blue-700 hover:underline"
                      >
                        {src.title || new URL(href).hostname}
                        <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    );
                  })}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={applyingEnrichment}
                  onClick={() => {
                    setEnrichmentResult(null);
                    setSelectedEmail('');
                    setSelectedPhone('');
                  }}
                  className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 rounded-lg hover:bg-slate-200/70 transition-colors"
                >
                  Dismiss
                </button>
                <button
                  type="button"
                  disabled={applyingEnrichment || (!selectedEmail && !selectedPhone)}
                  onClick={handleApplyEnrichment}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors"
                >
                  {applyingEnrichment && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {applyingEnrichment ? 'Applying...' : 'Apply Selected'}
                </button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-medium text-slate-700">
                  Client / Company (Foreign Key)
                </label>
                {onCreateCompanyFirst && (
                  <button
                    type="button"
                    onClick={onCreateCompanyFirst}
                    className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
                  >
                    + New Client
                  </button>
                )}
              </div>
              <select
                value={form.client_id || ''}
                onChange={(e) =>
                  setForm({
                    ...form,
                    client_id: e.target.value ? e.target.value : null,
                  })
                }
                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
              >
                <option value="">None / Independent Contact (null)</option>
                {sortedClients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.company_name} ({c.status})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Contact Stage</label>
              <select
                value={form.contact_stage}
                onChange={(e) =>
                  setForm({ ...form, contact_stage: e.target.value as ContactStage })
                }
                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
              >
                {CONTACT_STAGES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">First Name</label>
              <input
                type="text"
                value={form.first_name}
                onChange={(e) => handleNamePartChange(e.target.value, form.last_name)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Last Name</label>
              <input
                type="text"
                value={form.last_name}
                onChange={(e) => handleNamePartChange(form.first_name, e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
              <input
                type="text"
                required
                value={form.full_name}
                onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                placeholder="e.g. Thabo Mokoena"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Job Title</label>
              <input
                type="text"
                value={form.job_title}
                onChange={(e) => setForm({ ...form, job_title: e.target.value })}
                placeholder="e.g. VP of Engineering"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Department</label>
              <input
                type="text"
                value={form.department}
                onChange={(e) => setForm({ ...form, department: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Division</label>
              <input
                type="text"
                value={form.division}
                onChange={(e) => setForm({ ...form, division: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Team</label>
              <input
                type="text"
                value={form.team}
                onChange={(e) => setForm({ ...form, team: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Email (Shared inboxes allowed)
              </label>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="hr@company.co.za"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Secondary Email</label>
              <input
                type="email"
                value={form.secondary_email}
                onChange={(e) => setForm({ ...form, secondary_email: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Work Phone</label>
              <input
                type="text"
                value={form.work_phone}
                onChange={(e) => setForm({ ...form, work_phone: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Mobile / WhatsApp</label>
              <input
                type="text"
                value={form.mobile}
                onChange={(e) => setForm({ ...form, mobile: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">LinkedIn URL</label>
              <input
                type="text"
                value={form.linkedin_url}
                onChange={(e) => setForm({ ...form, linkedin_url: e.target.value })}
                placeholder="https://linkedin.com/in/..."
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Owner Name</label>
              <input
                type="text"
                value={form.owner_name}
                onChange={(e) => setForm({ ...form, owner_name: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-3">
              <label className="block text-xs font-medium text-slate-700 mb-1">Mailing Street</label>
              <input
                type="text"
                value={form.mailing_street}
                onChange={(e) => setForm({ ...form, mailing_street: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
              <input
                type="text"
                value={form.mailing_city}
                onChange={(e) => setForm({ ...form, mailing_city: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">State / Province</label>
              <input
                type="text"
                value={form.mailing_state}
                onChange={(e) => setForm({ ...form, mailing_state: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Country</label>
              <input
                type="text"
                value={form.mailing_country}
                onChange={(e) => setForm({ ...form, mailing_country: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          <div className="pt-2 grid grid-cols-1 sm:grid-cols-3 gap-4 items-center">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Source</label>
              <input
                type="text"
                value={form.source}
                onChange={(e) => setForm({ ...form, source: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Opt-In Status</label>
              <input
                type="text"
                value={form.opt_in_status}
                onChange={(e) => setForm({ ...form, opt_in_status: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
            <div className="space-y-2 pt-4">
              <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-800">
                <input
                  type="checkbox"
                  checked={form.is_primary_contact}
                  onChange={(e) => setForm({ ...form, is_primary_contact: e.target.checked })}
                  className="rounded border-slate-300 text-blue-700"
                />
                <span>
                  Primary Contact {selectedClient ? `for ${selectedClient.company_name}` : ''}
                </span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={form.email_opt_out}
                  onChange={(e) => setForm({ ...form, email_opt_out: e.target.checked })}
                  className="rounded border-slate-300 text-blue-700"
                />
                <span>Email Opt-Out</span>
              </label>
            </div>
          </div>

          {error && <p className="text-xs text-red-600">{error}</p>}
        </div>

        <div className="flex items-center justify-between gap-3 px-6 py-4 border-t border-slate-200 bg-slate-50">
          <div>
            {contact && !confirmDelete && (
              <button
                type="button"
                disabled={saving}
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-600 hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete Contact
              </button>
            )}
            {contact && confirmDelete && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleDelete}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg whitespace-nowrap"
                >
                  Confirm Delete
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setConfirmDelete(false)}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 rounded-lg hover:bg-slate-200/60 whitespace-nowrap"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleEnrich}
              disabled={enriching || saving || applyingEnrichment}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-blue-700 bg-white border border-blue-200 rounded-lg hover:bg-blue-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              {enriching ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Search className="w-4 h-4" />
              )}
              {enriching ? 'Enriching...' : 'Enrich'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 hover:text-slate-900 rounded-lg hover:bg-slate-200/60 transition-colors whitespace-nowrap shrink-0"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || enriching || applyingEnrichment}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              {saving ? 'Saving...' : contact ? 'Save Contact' : 'Create Contact'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
