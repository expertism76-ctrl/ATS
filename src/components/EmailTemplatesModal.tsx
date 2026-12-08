import React, { useState } from 'react';
import { Mail, Plus, Sparkles, Trash2, X } from 'lucide-react';
import {
  createEmailTemplate,
  deleteEmailTemplate,
  ensureDefaultEmailTemplates,
  updateEmailTemplate,
  type EmailTemplateInput,
} from '../services/firestoreService';
import type { EmailTemplate, JobType } from '../types';

interface EmailTemplatesModalProps {
  ownerId: string;
  templates: EmailTemplate[];
  onClose: () => void;
}

const TEMPLATE_TOKENS = [
  '{{candidateName}}',
  '{{candidateNumber}}',
  '{{currentTitle}}',
  '{{jobTitle}}',
  '{{companyName}}',
  '{{contactName}}',
  '{{noticePeriod}}',
  '{{salaryDisplay}}',
  '{{skillsSummary}}',
  '{{speculativePitch}}',
  '{{attachedDocName}}',
];

export const EmailTemplatesModal: React.FC<EmailTemplatesModalProps> = ({
  ownerId,
  templates,
  onClose,
}) => {
  const [selectedId, setSelectedId] = useState<string>(templates[0]?.id || 'new');
  const existing = templates.find((t) => t.id === selectedId) || null;

  const [form, setForm] = useState<EmailTemplateInput>(() =>
    existing
      ? {
          name: existing.name,
          targetJobType: existing.targetJobType,
          isDefault: existing.isDefault,
          subject: existing.subject,
          body: existing.body,
        }
      : {
          name: '',
          targetJobType: 'Live Job',
          isDefault: false,
          subject: '',
          body: '',
        }
  );
  const [saving, setSaving] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const selectTemplate = (tpl: EmailTemplate | null) => {
    setError(null);
    setSavedNotice(null);
    if (!tpl) {
      setSelectedId('new');
      setForm({
        name: '',
        targetJobType: 'Live Job',
        isDefault: false,
        subject: 'Candidate Submission: {{candidateName}} ({{candidateNumber}}) — {{jobTitle}}',
        body: 'Hi {{contactName}},\n\nPlease find attached the candidate document for {{jobTitle}} at {{companyName}}.\n\nRegards,\nExpertism Recruitment',
      });
      return;
    }
    setSelectedId(tpl.id);
    setForm({
      name: tpl.name,
      targetJobType: tpl.targetJobType,
      isDefault: tpl.isDefault,
      subject: tpl.subject,
      body: tpl.body,
    });
  };

  const handleLoadDefaults = async () => {
    setSeeding(true);
    setError(null);
    try {
      await ensureDefaultEmailTemplates(ownerId);
      setSavedNotice('Added default Live Job and Lead templates.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load default templates.');
    } finally {
      setSeeding(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || !form.subject.trim() || !form.body.trim()) {
      setError('Template name, subject, and body are required.');
      return;
    }
    setSaving(true);
    setError(null);
    setSavedNotice(null);
    try {
      if (existing) {
        await updateEmailTemplate(existing.id, form);
        setSavedNotice('Updated email template.');
      } else {
        const id = await createEmailTemplate(ownerId, form);
        setSelectedId(id);
        setSavedNotice('Created email template.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save template.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!existing) return;
    setSaving(true);
    try {
      await deleteEmailTemplate(existing.id);
      selectTemplate(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete template.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div className="flex items-center gap-2.5">
            <Mail className="w-5 h-5 text-blue-700" />
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Submission Email Templates</h2>
              <p className="text-xs text-slate-500">
                Configure predetermined templates selected automatically for Live Jobs vs Leads.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-hidden flex flex-col md:flex-row">
          {/* Left Template List */}
          <div className="w-full md:w-72 shrink-0 border-b md:border-b-0 md:border-r border-slate-200 bg-slate-50/70 p-4 flex flex-col gap-3 overflow-y-auto">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => selectTemplate(null)}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                New Template
              </button>
              {templates.length === 0 && (
                <button
                  type="button"
                  disabled={seeding}
                  onClick={handleLoadDefaults}
                  className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Defaults
                </button>
              )}
            </div>

            <div className="space-y-1.5">
              {templates.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">
                  No custom templates saved yet. Click Defaults to load Live Job & Lead templates or create one.
                </p>
              ) : (
                templates.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => selectTemplate(tpl)}
                    className={`w-full text-left p-3 rounded-lg border transition-colors ${
                      selectedId === tpl.id
                        ? 'bg-white border-blue-600'
                        : 'bg-white/70 border-slate-200 hover:bg-white'
                    }`}
                  >
                    <div className="text-xs font-semibold text-slate-900 truncate">{tpl.name}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {tpl.targetJobType}
                      {tpl.isDefault ? ' · Default' : ''}
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>

          {/* Right Template Editor */}
          <form onSubmit={handleSave} className="flex-1 overflow-y-auto p-6 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Template Name *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Live Job Client Submission"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Applies to Job Type *
                </label>
                <select
                  value={form.targetJobType}
                  onChange={(e) => setForm({ ...form, targetJobType: e.target.value as JobType })}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
                >
                  <option value="Live Job">Live Job (Attaches Formatted Resume)</option>
                  <option value="Lead">Lead (Attaches Candidate Summary)</option>
                </select>
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={form.isDefault}
                onChange={(e) => setForm({ ...form, isDefault: e.target.checked })}
                className="rounded border-slate-300 text-blue-700"
              />
              <span>Set as default template for {form.targetJobType} submissions</span>
            </label>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Email Subject *
              </label>
              <input
                type="text"
                required
                value={form.subject}
                onChange={(e) => setForm({ ...form, subject: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-medium text-slate-700">Email Body *</label>
                <span className="text-[11px] text-slate-400">Click variable below to insert</span>
              </div>
              <textarea
                rows={9}
                required
                value={form.body}
                onChange={(e) => setForm({ ...form, body: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg font-mono text-xs leading-relaxed"
              />
              <div className="mt-2 flex flex-wrap gap-1.5">
                {TEMPLATE_TOKENS.map((tok) => (
                  <button
                    key={tok}
                    type="button"
                    onClick={() => setForm((prev) => ({ ...prev, body: `${prev.body}${tok}` }))}
                    className="px-2 py-1 text-[11px] font-mono-tabular text-slate-700 bg-slate-100 hover:bg-slate-200 rounded"
                  >
                    {tok}
                  </button>
                ))}
              </div>
            </div>

            {error && <p className="text-xs text-red-600">{error}</p>}
            {savedNotice && <p className="text-xs text-emerald-700">{savedNotice}</p>}

            <div className="flex items-center justify-between pt-3 border-t border-slate-200">
              <div>
                {existing && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleDelete}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-600 hover:bg-red-50 rounded-lg whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete Template
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg whitespace-nowrap"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-60 whitespace-nowrap"
                >
                  {saving ? 'Saving...' : existing ? 'Save Template' : 'Create Template'}
                </button>
              </div>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
