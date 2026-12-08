import React, { useState } from 'react';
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
  type ClientRelationshipType,
  type Job,
  type JobEmploymentType,
  type JobPriority,
  type JobStatus,
  type JobType,
} from '../types';

interface JobModalProps {
  ownerId: string;
  job: Job | null;
  clients: Client[];
  defaultClientId?: string;
  onClose: () => void;
}

export const JobModal: React.FC<JobModalProps> = ({
  ownerId,
  job,
  clients,
  defaultClientId = '',
  onClose,
}) => {
  const initialClient =
    clients.find((c) => c.id === (job?.clientId || defaultClientId)) || clients[0];

  const [form, setForm] = useState<JobInput>(() =>
    job
      ? {
          title: job.title,
          jobType: job.jobType || 'Live Job',
          clientId: job.clientId,
          clientName: job.clientName,
          department: job.department,
          location: job.location,
          employmentType: job.employmentType,
          compensationRange: job.compensationRange,
          feePercentage: job.feePercentage,
          status: job.status,
          priority: job.priority,
          description: job.description,
          requiredSkills: job.requiredSkills,
        }
      : {
          title: '',
          jobType: initialClient?.relationshipType === 'Lead' ? 'Lead' : 'Live Job',
          clientId: initialClient?.id || '',
          clientName: initialClient?.companyName || '',
          department: '',
          location: initialClient?.location || '',
          employmentType: 'Full-Time',
          compensationRange: '',
          feePercentage: 20,
          status: 'Open',
          priority: 'High',
          description: '',
          requiredSkills: [],
        }
  );
  const [skillsInput, setSkillsInput] = useState((job?.requiredSkills || []).join(', '));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Quick company creation if no clients exist yet or recruiter wants to add one inline
  const [creatingCompany, setCreatingCompany] = useState(clients.length === 0 && !job);
  const [newCompanyName, setNewCompanyName] = useState('');
  const [newCompanyRel, setNewCompanyRel] = useState<ClientRelationshipType>('Lead');
  const [newCompanyEmail, setNewCompanyEmail] = useState('');

  const handleClientSelect = (clientId: string) => {
    const matched = clients.find((c) => c.id === clientId);
    setForm({
      ...form,
      clientId,
      clientName: matched?.companyName || '',
      location: form.location || matched?.location || '',
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim()) {
      setError('Role title is required.');
      return;
    }

    let resolvedClientId = form.clientId;
    let resolvedClientName = form.clientName;

    if (creatingCompany) {
      if (!newCompanyName.trim()) {
        setError('Enter the new company name or select an existing company.');
        return;
      }
    } else if (!resolvedClientId) {
      setError('Every job must be linked to a company in your CRM.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      if (creatingCompany) {
        resolvedClientId = await createClientRecord(ownerId, {
          companyName: newCompanyName.trim(),
          relationshipType: newCompanyRel,
          pipelineStage: newCompanyRel === 'Customer' ? 'Active Client' : 'New Lead',
          industry: '',
          website: '',
          location: form.location || '',
          primaryContactName: '',
          primaryContactTitle: '',
          primaryContactEmail: newCompanyEmail.trim(),
          primaryContactPhone: '',
          estimatedDealValue: 0,
          feeTerms: `${form.feePercentage}%`,
          nextFollowUp: '',
          notes: '',
        });
        resolvedClientName = newCompanyName.trim();
      }

      const payload: JobInput = {
        ...form,
        clientId: resolvedClientId,
        clientName: resolvedClientName,
        requiredSkills: skillsInput.split(',').map((s) => s.trim()).filter(Boolean),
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
      await deleteJobRecord(job.id);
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
              Every job is linked to a CRM company and flagged as a Live Job or Lead.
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
          {/* Job Type Flag: Live Job vs Lead */}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Job Classification *
            </label>
            <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-lg">
              {(['Live Job', 'Lead'] as JobType[]).map((jt) => (
                <button
                  key={jt}
                  type="button"
                  onClick={() => setForm({ ...form, jobType: jt })}
                  className={`py-2 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    form.jobType === jt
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

            <div className="sm:col-span-2 space-y-2 p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-xs font-medium text-slate-700">
                  Linked Company (Required) *
                </label>
                {clients.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setCreatingCompany(!creatingCompany)}
                    className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap"
                  >
                    {creatingCompany ? 'Select existing company' : '+ Quick-add new company'}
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
                    value={newCompanyRel}
                    onChange={(e) => setNewCompanyRel(e.target.value as ClientRelationshipType)}
                    className="px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
                  >
                    <option value="Lead">Lead (Prospect)</option>
                    <option value="Customer">Customer (Active)</option>
                  </select>
                  <input
                    type="email"
                    placeholder="Contact Email (optional)"
                    value={newCompanyEmail}
                    onChange={(e) => setNewCompanyEmail(e.target.value)}
                    className="px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
                  />
                </div>
              ) : (
                <select
                  required
                  value={form.clientId}
                  onChange={(e) => handleClientSelect(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
                >
                  <option value="">Select linked company...</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.companyName} ({c.relationshipType} · {c.pipelineStage})
                    </option>
                  ))}
                </select>
              )}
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
              <label className="block text-xs font-medium text-slate-700 mb-1">Location</label>
              <input
                type="text"
                value={form.location}
                onChange={(e) => setForm({ ...form, location: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Engagement Type</label>
              <select
                value={form.employmentType}
                onChange={(e) => setForm({ ...form, employmentType: e.target.value as JobEmploymentType })}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
              >
                <option value="Full-Time">Full-Time</option>
                <option value="Contract">Contract</option>
                <option value="Retained Search">Retained Search</option>
                <option value="Fractional">Fractional</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Compensation Range</label>
              <input
                type="text"
                placeholder="e.g. R 85,000 – R 110,000 / month"
                value={form.compensationRange}
                onChange={(e) => setForm({ ...form, compensationRange: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Agency Fee (%)</label>
              <input
                type="number"
                min={0}
                max={100}
                value={form.feePercentage}
                onChange={(e) => setForm({ ...form, feePercentage: Number(e.target.value) || 0 })}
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
                value={form.priority}
                onChange={(e) => setForm({ ...form, priority: e.target.value as JobPriority })}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
              >
                <option value="Urgent">Urgent</option>
                <option value="High">High</option>
                <option value="Normal">Normal</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Required Skills (comma-separated — used for Database Matches)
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
              <label className="block text-xs font-medium text-slate-700 mb-1">Role Brief & Search Criteria</label>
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
              {saving ? 'Saving...' : job ? 'Save Requisition' : 'Create Requisition'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
