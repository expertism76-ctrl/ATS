import React, { useMemo, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import {
  createClientContactRecord,
  deleteClientContactRecord,
  updateClientContactRecord,
  type ClientContactInput,
} from '../services/firestoreService';
import { CONTACT_STAGES, type Client, type ClientContact, type ContactStage } from '../types';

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

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 hover:text-slate-900 rounded-lg hover:bg-slate-200/60 transition-colors whitespace-nowrap shrink-0"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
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
