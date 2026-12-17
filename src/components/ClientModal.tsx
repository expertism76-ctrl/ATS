import React, { useMemo, useState } from 'react';
import { Plus, Trash2, Users, X } from 'lucide-react';
import {
  createClientRecord,
  deleteClientRecord,
  updateClientRecord,
  type ClientInput,
} from '../services/firestoreService';
import {
  CLIENT_STATUSES,
  type Client,
  type ClientContact,
  type ClientStatus,
} from '../types';

interface ClientModalProps {
  ownerId: string;
  client: Client | null;
  contacts?: ClientContact[];
  defaultStatus?: ClientStatus;
  onClose: () => void;
  onAddContactForClient?: (clientId: string) => void;
  onEditContact?: (contact: ClientContact) => void;
}

export const ClientModal: React.FC<ClientModalProps> = ({
  ownerId,
  client,
  contacts = [],
  defaultStatus = 'Lead',
  onClose,
  onAddContactForClient,
  onEditContact,
}) => {
  const [form, setForm] = useState<ClientInput>(() =>
    client
      ? {
          company_type: client.company_type || '',
          company_name: client.company_name,
          reg_number: client.reg_number || '',
          industry: client.industry || '',
          about_us: client.about_us || '',
          website: client.website || '',
          status: client.status,
          location: client.location || '',
          estimated_deal_value: client.estimated_deal_value ?? 0,
          fee_terms: client.fee_terms || '',
          next_follow_up: client.next_follow_up || '',
        }
      : {
          company_type: '',
          company_name: '',
          reg_number: '',
          industry: '',
          about_us: '',
          website: '',
          status: defaultStatus,
          location: '',
          estimated_deal_value: 35000,
          fee_terms: '20% Contingent',
          next_follow_up: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10),
        }
  );
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const linkedContacts = useMemo(
    () => (client ? contacts.filter((c) => c.client_id === client.id) : []),
    [client, contacts]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.company_name.trim()) {
      setError('Company name is required.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (client) {
        await updateClientRecord(ownerId, client.id, form);
      } else {
        await createClientRecord(ownerId, form);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save client record.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!client) return;
    setSaving(true);
    try {
      await deleteClientRecord(ownerId, client.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete account.');
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              {client ? `Edit ${client.company_name}` : 'Add Client / Company'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Normalized client company record linked to contacts, jobs, and notes.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Company Name *</label>
              <input
                type="text"
                required
                value={form.company_name}
                onChange={(e) => setForm({ ...form, company_name: e.target.value })}
                placeholder="e.g. Aegis Payments SA"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Account Status *</label>
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                {CLIENT_STATUSES.map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setForm({ ...form, status: st })}
                    className={`py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      form.status === st
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Company Type</label>
              <input
                type="text"
                placeholder="e.g. Enterprise, SME, Venture Scale-up"
                value={form.company_type}
                onChange={(e) => setForm({ ...form, company_type: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Registration Number</label>
              <input
                type="text"
                placeholder="e.g. 2018/441290/07"
                value={form.reg_number}
                onChange={(e) => setForm({ ...form, reg_number: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Industry</label>
              <input
                type="text"
                placeholder="e.g. FinTech, HealthTech, AI SaaS"
                value={form.industry}
                onChange={(e) => setForm({ ...form, industry: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Location</label>
              <input
                type="text"
                placeholder="e.g. Sandton, Gauteng"
                value={form.location || ''}
                onChange={(e) => setForm({ ...form, location: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Website</label>
              <input
                type="text"
                placeholder="https://..."
                value={form.website}
                onChange={(e) => setForm({ ...form, website: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Est. Value (ZAR)</label>
              <input
                type="number"
                min={0}
                step={500}
                value={form.estimated_deal_value || 0}
                onChange={(e) =>
                  setForm({ ...form, estimated_deal_value: Number(e.target.value) || 0 })
                }
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Fee Terms</label>
              <input
                type="text"
                value={form.fee_terms || ''}
                onChange={(e) => setForm({ ...form, fee_terms: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Next Follow-Up</label>
              <input
                type="date"
                value={form.next_follow_up || ''}
                onChange={(e) => setForm({ ...form, next_follow_up: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">About Us / Company Brief</label>
            <textarea
              rows={3}
              value={form.about_us}
              onChange={(e) => setForm({ ...form, about_us: e.target.value })}
              placeholder="Company overview, hiring roadmap, SLA terms..."
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
            />
          </div>

          {client && (
            <div className="pt-4 border-t border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-slate-500" />
                  <h3 className="text-xs font-semibold text-slate-900">
                    Linked Contacts ({linkedContacts.length})
                  </h3>
                </div>
                {onAddContactForClient && (
                  <button
                    type="button"
                    onClick={() => onAddContactForClient(client.id)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Contact
                  </button>
                )}
              </div>

              {linkedContacts.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No contacts linked yet. Contacts added here are stored in client_contacts with client_id = {client.id}.
                </p>
              ) : (
                <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                  {linkedContacts.map((cnt) => (
                    <div
                      key={cnt.id}
                      className="px-3 py-2 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 truncate">
                          {cnt.full_name}
                          {cnt.is_primary_contact ? (
                            <span className="ml-1.5 text-[11px] font-semibold text-blue-700">
                              · Primary
                            </span>
                          ) : null}
                          {cnt.job_title ? (
                            <span className="font-normal text-slate-500"> · {cnt.job_title}</span>
                          ) : null}
                        </div>
                        <div className="text-slate-500 truncate">
                          {[cnt.email, cnt.work_phone || cnt.mobile].filter(Boolean).join(' · ') ||
                            'No contact details'}
                        </div>
                      </div>
                      {onEditContact && (
                        <button
                          type="button"
                          onClick={() => onEditContact(cnt)}
                          className="text-blue-700 hover:text-blue-800 font-medium whitespace-nowrap shrink-0"
                        >
                          Edit
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {error && <p className="text-xs text-red-600">{error}</p>}
        </div>

        <div className="flex items-center justify-between gap-3 px-6 py-4 border-t border-slate-200 bg-slate-50">
          <div>
            {client && !confirmDelete && (
              <button
                type="button"
                disabled={saving}
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-600 hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete Client
              </button>
            )}
            {client && confirmDelete && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleDelete}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg whitespace-nowrap"
                >
                  Confirm Delete (Unlinks Contacts & Deletes Jobs/Notes)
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
              className="px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
            >
              {saving ? 'Saving...' : client ? 'Save Client' : 'Create Client'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
