import React, { useMemo, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import {
  createClientRecord,
  createJobRecord,
  deleteJobRecord,
  updateJobRecord,
  type JobInput,
} from '../services/firestoreService';
import {
  JOB_STATUSES,
  type Client,
  type ClientContact,
  type ClientStatus,
  type Job,
  type JobStatus,
  type JobType,
} from '../types';

interface JobModalProps {
  ownerId: string;
  job: Job | null;
  clients: Client[];
  contacts: ClientContact[];
  defaultClientId?: string;
  onClose: () => void;
}

export const JobModal: React.FC<JobModalProps> = ({
  ownerId,
  job,
  clients,
  contacts,
  defaultClientId = '',
  onClose,
}) => {
  const initialClient =
    clients.find((c) => c.id === (job?.client_id || defaultClientId)) || clients[0];

  const [form, setForm] = useState<JobInput>(() =>
    job
      ? {
          client_id: job.client_id,
          hiring_manager_id: job.hiring_manager_id,
          title: job.title,
          employment_type: job.employment_type || 'Full-Time',
          location: job.location,
          rate_or_salary_range: job.rate_or_salary_range,
          status: job.status,
          description: job.description,
          job_type: job.job_type || 'Live Job',
          department: job.department || '',
          fee_percentage: job.fee_percentage ?? 20,
          priority: job.priority || 'High',
          required_skills: job.required_skills || [],
        }
      : {
          client_id: initialClient?.id || '',
          hiring_manager_id: null,
          title: '',
          employment_type: 'Full-Time',
          location: initialClient?.location || '',
          rate_or_salary_range: '',
          status: 'Open',
          description: '',
          job_type: initialClient?.status === 'Lead' ? 'Lead' : 'Live Job',
          department: '',
          fee_percentage: 20,
          priority: 'High',
          required_skills: [],
        }
  );
  const [skillsInput, setSkillsInput] = useState((job?.required_skills || []).join(', '));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [creatingCompany, setCreatingCompany] = useState(clients.length === 0 && !job);
  const [newCompanyName, setNewCompanyName] = useState('');
  const [newCompanyStatus, setNewCompanyStatus] = useState<ClientStatus>('Lead');
  const [newCompanyIndustry, setNewCompanyIndustry] = useState('');

  const eligibleContacts = useMemo(
    () =>
      contacts
        .filter((cnt) => cnt.client_id === form.client_id)
        .sort((a, b) => Number(b.is_primary_contact) - Number(a.is_primary_contact) || a.full_name.localeCompare(b.full_name)),
    [contacts, form.client_id]
  );

  const handleClientSelect = (clientId: string) => {
    const matched = clients.find((c) => c.id === clientId);
    const keepManager = contacts.some(
      (c) => c.id === form.hiring_manager_id && c.client_id === clientId
    );
    setForm({
      ...form,
      client_id: clientId,
      hiring_manager_id: keepManager ? form.hiring_manager_id : null,
      location: form.location || matched?.location || '',
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim()) {
      setError('Role title is required.');
      return;
    }

    let resolvedClientId = form.client_id;

    if (creatingCompany) {
      if (!newCompanyName.trim()) {
        setError('Enter the new company name or select an existing company.');
        return;
      }
    } else if (!resolvedClientId) {
      setError('Every job must reference a valid client_id.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      if (creatingCompany) {
        resolvedClientId = await createClientRecord(ownerId, {
          company_name: newCompanyName.trim(),
          company_type: '',
          reg_number: '',
          industry: newCompanyIndustry.trim(),
          about_us: '',
          website: '',
          status: newCompanyStatus,
          location: form.location || '',
          estimated_deal_value: 0,
          fee_terms: `${form.fee_percentage ?? 20}%`,
          next_follow_up: '',
        });
      }

      const payload: JobInput = {
        ...form,
        client_id: resolvedClientId,
        hiring_manager_id: creatingCompany ? null : form.hiring_manager_id || null,
        required_skills: skillsInput.split(',').map((s) => s.trim()).filter(Boolean),
      };
      if (job) {
        await updateJobRecord(ownerId, job.id, payload);
      } else {
        await createJobRecord(ownerId, payload);
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save requisition.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!job) return;
    setSaving(true);
    try {
      await deleteJobRecord(ownerId, job.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete requisition.');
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
              {job ? `Edit ${job.title}` : 'New Job Requisition'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Enforces referential integrity via client_id and optional hiring_manager_id.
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

        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Job Classification *
            </label>
            <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-lg">
              {(['Live Job', 'Lead'] as JobType[]).map((jt) => (
                <button
                  key={jt}
                  type="button"
                  onClick={() => setForm({ ...form, job_type: jt })}
                  className={`py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    form.job_type === jt
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {jt === 'Live Job'
                    ? 'Live Job (Attach Formatted Resume)'
                    : 'Lead (Attach Candidate Summary)'}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Role Title *</label>
              <input
                type="text"
                required
                placeholder="e.g. Senior Distributed Systems Engineer"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>

            <div className="sm:col-span-2 space-y-3 p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-xs font-medium text-slate-700">
                  Client Company (client_id FK) *
                </label>
                {clients.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setCreatingCompany(!creatingCompany)}
                    className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
                  >
                    {creatingCompany ? 'Select existing client' : '+ Quick-add new client'}
                  </button>
                )}
              </div>

              {creatingCompany ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <input
                    type="text"
                    placeholder="Company Name *"
                    value={newCompanyName}
                    onChange={(e) => setNewCompanyName(e.target.value)}
                    className="px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
                  />
                  <select
                    value={newCompanyStatus}
                    onChange={(e) => setNewCompanyStatus(e.target.value as ClientStatus)}
                    className="px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
                  >
                    <option value="Lead">Lead</option>
                    <option value="Active">Active</option>
                    <option value="Inactive">Inactive</option>
                  </select>
                  <input
                    type="text"
                    placeholder="Industry (optional)"
                    value={newCompanyIndustry}
                    onChange={(e) => setNewCompanyIndustry(e.target.value)}
                    className="px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
                  />
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <select
                      required
                      value={form.client_id}
                      onChange={(e) => handleClientSelect(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
                    >
                      <option value="">Select client...</option>
                      {clients.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.company_name} ({c.status})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <select
                      value={form.hiring_manager_id || ''}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          hiring_manager_id: e.target.value ? e.target.value : null,
                        })
                      }
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
                    >
                      <option value="">Hiring Manager: None (null)</option>
                      {eligibleContacts.map((cnt) => (
                        <option key={cnt.id} value={cnt.id}>
                          {cnt.full_name} {cnt.job_title ? `(${cnt.job_title})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Department</label>
              <input
                type="text"
                value={form.department || ''}
                onChange={(e) => setForm({ ...form, department: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Location</label>
              <input
                type="text"
                value={form.location}
                onChange={(e) => setForm({ ...form, location: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Employment Type</label>
              <select
                value={form.employment_type}
                onChange={(e) => setForm({ ...form, employment_type: e.target.value })}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
              >
                <option value="Full-Time">Full-Time</option>
                <option value="Contract">Contract</option>
                <option value="Retained Search">Retained Search</option>
                <option value="Fractional">Fractional</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Rate / Salary Range</label>
              <input
                type="text"
                placeholder="e.g. R 85,000 – R 110,000 / month"
                value={form.rate_or_salary_range}
                onChange={(e) => setForm({ ...form, rate_or_salary_range: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Agency Fee (%)</label>
              <input
                type="number"
                min={0}
                max={100}
                value={form.fee_percentage ?? 20}
                onChange={(e) => setForm({ ...form, fee_percentage: Number(e.target.value) || 0 })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono-tabular"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as JobStatus })}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
              >
                {JOB_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Priority</label>
              <select
                value={form.priority || 'High'}
                onChange={(e) =>
                  setForm({ ...form, priority: e.target.value as 'Normal' | 'High' | 'Urgent' })
                }
                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
              >
                <option value="Urgent">Urgent</option>
                <option value="High">High</option>
                <option value="Normal">Normal</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Required Skills (comma-separated)
              </label>
              <input
                type="text"
                placeholder="e.g. Go, PostgreSQL, Kubernetes, AWS"
                value={skillsInput}
                onChange={(e) => setSkillsInput(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Role Description</label>
              <textarea
                rows={3}
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          {error && <p className="text-xs text-red-600">{error}</p>}
        </div>

        <div className="flex items-center justify-between gap-3 px-6 py-4 border-t border-slate-200 bg-slate-50">
          <div>
            {job && (
              <button
                type="button"
                disabled={saving}
                onClick={handleDelete}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-600 hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete Job
              </button>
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
              {saving ? 'Saving...' : job ? 'Save Job' : 'Create Job'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
