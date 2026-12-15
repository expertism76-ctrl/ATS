import React, { useMemo, useState } from 'react';
import { Building2, Trash2, X } from 'lucide-react';
import {
  createContactRecord,
  deleteContactRecord,
  updateContactRecord,
  type ContactInput,
} from '../services/firestoreService';
import type { Client, Contact } from '../types';

interface ContactModalProps {
  ownerId: string;
  contact: Contact | null;
  clients: Client[];
  defaultClientId?: string;
  onClose: () => void;
  onCreateCompanyFirst?: () => void;
}

export const ContactModal: React.FC<ContactModalProps> = ({
  ownerId,
  contact,
  clients,
  defaultClientId,
  onClose,
  onCreateCompanyFirst,
}) => {
  const sortedClients = useMemo(
    () => [...clients].sort((a, b) => a.companyName.localeCompare(b.companyName)),
    [clients]
  );

  const initialClientId =
    contact?.clientId || defaultClientId || (sortedClients.length === 1 ? sortedClients[0].id : '');

  const initialClient = sortedClients.find((c) => c.id === initialClientId);

  const [form, setForm] = useState<ContactInput>(() =>
    contact
      ? {
          clientId: contact.clientId,
          clientName: initialClient?.companyName || contact.clientName,
          fullName: contact.fullName,
          jobTitle: contact.jobTitle,
          department: contact.department,
          email: contact.email,
          phone: contact.phone,
          mobilePhone: contact.mobilePhone,
          linkedinUrl: contact.linkedinUrl,
          isPrimary: contact.isPrimary,
          notes: contact.notes,
        }
      : {
          clientId: initialClientId,
          clientName: initialClient?.companyName || '',
          fullName: '',
          jobTitle: '',
          department: '',
          email: '',
          phone: '',
          mobilePhone: '',
          linkedinUrl: '',
          isPrimary: false,
          notes: '',
        }
  );

  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedClient = sortedClients.find((c) => c.id === form.clientId) || null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.clientId || !selectedClient) {
      setError('A contact must always be associated with an existing client/company.');
      return;
    }
    if (!form.fullName.trim()) {
      setError('Contact full name is required.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const payload: ContactInput = {
        ...form,
        clientId: selectedClient.id,
        clientName: selectedClient.companyName,
      };
      if (contact) {
        await updateContactRecord(ownerId, contact.id, payload);
      } else {
        await createContactRecord(ownerId, payload);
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
      await deleteContactRecord(contact.id);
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
              {contact ? `Edit ${contact.fullName}` : 'Add Client Contact'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Contacts are strictly linked to a client or company record in Expertism CRM.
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
          {sortedClients.length === 0 ? (
            <div className="p-4 rounded-xl border border-amber-200 bg-amber-50/70 space-y-3">
              <div className="flex items-start gap-2.5">
                <Building2 className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    Create a Client or Company first
                  </p>
                  <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                    Every contact must be associated with a client/company. Add a company account first, then link contacts to it.
                  </p>
                </div>
              </div>
              {onCreateCompanyFirst && (
                <button
                  type="button"
                  onClick={onCreateCompanyFirst}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Building2 className="w-3.5 h-3.5" />
                  Create Client / Company
                </button>
              )}
            </div>
          ) : (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Associated Client / Company *
              </label>
              <select
                required
                value={form.clientId}
                onChange={(e) => {
                  const next = sortedClients.find((c) => c.id === e.target.value);
                  setForm({
                    ...form,
                    clientId: e.target.value,
                    clientName: next?.companyName || '',
                  });
                }}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
              >
                <option value="">Select client or company...</option>
                {sortedClients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.companyName} ({c.relationshipType} · {c.pipelineStage})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
              <input
                type="text"
                required
                value={form.fullName}
                onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                placeholder="e.g. Thabo Mokoena"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Job Title</label>
              <input
                type="text"
                value={form.jobTitle}
                onChange={(e) => setForm({ ...form, jobTitle: e.target.value })}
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
                placeholder="e.g. Talent Acquisition, Engineering"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Email Address</label>
              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="name@company.co.za"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Direct / Work Phone</label>
              <input
                type="text"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="+27 11 ..."
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Mobile / WhatsApp</label>
              <input
                type="text"
                value={form.mobilePhone}
                onChange={(e) => setForm({ ...form, mobilePhone: e.target.value })}
                placeholder="+27 82 ..."
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">LinkedIn Profile URL</label>
            <input
              type="text"
              value={form.linkedinUrl}
              onChange={(e) => setForm({ ...form, linkedinUrl: e.target.value })}
              placeholder="https://linkedin.com/in/..."
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
            />
          </div>

          <label className="flex items-center gap-2.5 cursor-pointer text-xs text-slate-800">
            <input
              type="checkbox"
              checked={form.isPrimary}
              onChange={(e) => setForm({ ...form, isPrimary: e.target.checked })}
              className="rounded border-slate-300 text-blue-700"
            />
            <span>
              Set as <strong>Primary Contact</strong> for{' '}
              {selectedClient ? selectedClient.companyName : 'this client/company'}
            </span>
          </label>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Contact Notes</label>
            <textarea
              rows={3}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="Preferred submission channel, hiring preferences, relationship history..."
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
            />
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
              disabled={saving || sortedClients.length === 0}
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
