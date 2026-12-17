import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import type {
  Application,
  Candidate,
  Client,
  ClientContact,
  EmailTemplate,
  Job,
} from '../types';
import {
  buildCrmTransferBundleFromCsvs,
  downloadSampleCrmCsv,
  parseCrmCsvFiles,
  type CrmCsvEntityRole,
  type ParsedCrmCsvFile,
} from '../utils/crmCsvImport';
import type { ImportConflictStrategy } from '../utils/talentHubImport';
import {
  executeTalentHubImport,
  planTalentHubImport,
  type ImportExecutionSummary,
  type ImportProgressUpdate,
} from '../services/importService';

interface CrmCsvImportPanelProps {
  ownerId: string;
  initialEntityHint?: 'clients' | 'contacts' | 'jobs' | null;
  existing: {
    clients: Client[];
    contacts?: ClientContact[];
    jobs: Job[];
    candidates: Candidate[];
    applications?: Application[];
    submissions?: Application[];
    emailTemplates: EmailTemplate[];
  };
  onImportingChange?: (importing: boolean) => void;
  onImported?: () => void;
  onClose: () => void;
}

const MAX_DISPLAYED_NOTICES = 100;

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const CrmCsvImportPanel: React.FC<CrmCsvImportPanelProps> = ({
  ownerId,
  initialEntityHint = null,
  existing,
  onImportingChange,
  onImported,
  onClose,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [parsedFiles, setParsedFiles] = useState<ParsedCrmCsvFile[]>([]);
  const [fallbackClientKey, setFallbackClientKey] = useState<string>('');
  const [isParsing, setIsParsing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflictStrategy, setConflictStrategy] =
    useState<ImportConflictStrategy>('merge_upsert');
  const [isImporting, setIsImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<ImportProgressUpdate | null>(null);
  const [summary, setSummary] = useState<ImportExecutionSummary | null>(null);

  const fallbackClientOptions = useMemo(() => {
    const map = new Map<
      string,
      { key: string; id: string; companyName: string; source: string }
    >();

    for (const f of parsedFiles) {
      if (f.assignedRole !== 'clients') continue;
      for (const row of f.rows) {
        const companyName = (
          row['company_name'] ||
          row['company name'] ||
          row['company'] ||
          row['account name'] ||
          row['client name'] ||
          row['name'] ||
          ''
        ).trim();
        const sourceId = (
          row['id'] ||
          row['client_id'] ||
          row['client id'] ||
          row['company_id'] ||
          row['company id'] ||
          ''
        ).trim();
        if (!companyName) continue;
        const norm = companyName.toLowerCase();
        if (!map.has(norm)) {
          map.set(norm, {
            key: `csv::${norm}`,
            id: sourceId,
            companyName,
            source: 'Uploaded CSV',
          });
        }
      }
    }

    const sortedExisting = [...existing.clients].sort((a, b) =>
      a.company_name.localeCompare(b.company_name)
    );
    for (const c of sortedExisting) {
      const norm = c.company_name.trim().toLowerCase();
      if (!map.has(norm)) {
        map.set(norm, {
          key: `existing::${c.id}`,
          id: c.id,
          companyName: c.company_name,
          source: c.status,
        });
      }
    }

    return Array.from(map.values());
  }, [parsedFiles, existing.clients]);

  const selectedFallbackClient = useMemo(() => {
    if (!fallbackClientKey) return null;
    const found = fallbackClientOptions.find((opt) => opt.key === fallbackClientKey);
    return found ? { id: found.id, companyName: found.companyName } : null;
  }, [fallbackClientKey, fallbackClientOptions]);

  const assembly = useMemo(() => {
    if (parsedFiles.length === 0) return null;
    return buildCrmTransferBundleFromCsvs({
      files: parsedFiles,
      fallbackClient: selectedFallbackClient,
    });
  }, [parsedFiles, selectedFallbackClient]);

  const importPlan = useMemo(() => {
    if (!assembly?.bundle) return null;
    return planTalentHubImport({
      ownerId,
      bundle: assembly.bundle,
      strategy: conflictStrategy,
      existing,
    });
  }, [ownerId, assembly, conflictStrategy, existing]);

  const visiblePlanCategories = useMemo(() => {
    if (!importPlan) return [];
    const crmKeys = new Set(['clients', 'contacts', 'jobs']);
    return importPlan.categories.filter((c) => crmKeys.has(c.category) || c.incoming > 0);
  }, [importPlan]);

  const visibleSummaryCategories = useMemo(() => {
    if (!summary) return [];
    const crmKeys = new Set(['clients', 'contacts', 'jobs']);
    return summary.categories.filter(
      (c) => crmKeys.has(c.category) || c.imported > 0 || c.updated > 0 || c.skipped > 0
    );
  }, [summary]);

  const handleFilesSelected = async (incomingList: FileList | File[] | null) => {
    if (!incomingList) return;
    const incoming = Array.from(incomingList).filter(
      (f) => f.name.toLowerCase().endsWith('.csv') || f.type.includes('csv')
    );
    if (incoming.length === 0) {
      setError('Please select one or more .csv files for Clients, Contacts, or Jobs.');
      return;
    }

    const mergedMap = new Map<string, File>();
    for (const prev of selectedFiles) mergedMap.set(prev.name, prev);
    for (const next of incoming) mergedMap.set(next.name, next);
    const nextFiles = Array.from(mergedMap.values());

    setError(null);
    setSummary(null);
    setSelectedFiles(nextFiles);
    setIsParsing(true);
    try {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      const parsed = await parseCrmCsvFiles(nextFiles, initialEntityHint);
      setParsedFiles(parsed);
    } catch (err) {
      setParsedFiles([]);
      setError(
        err instanceof Error ? err.message : 'Unable to parse the selected CSV file(s).'
      );
    } finally {
      setIsParsing(false);
    }
  };

  const handleRoleChange = (fileId: string, nextRole: CrmCsvEntityRole) => {
    setError(null);
    setSummary(null);
    setParsedFiles((prev) =>
      prev.map((file) => (file.id === fileId ? { ...file, assignedRole: nextRole } : file))
    );
  };

  const handleReset = () => {
    setSelectedFiles([]);
    setParsedFiles([]);
    setFallbackClientKey('');
    setSummary(null);
    setImportProgress(null);
    setError(null);
  };

  const handleExecuteImport = async () => {
    if (!assembly?.bundle) return;
    setIsImporting(true);
    onImportingChange?.(true);
    setImportProgress(null);
    setError(null);
    try {
      const result = await executeTalentHubImport({
        ownerId,
        bundle: assembly.bundle,
        strategy: conflictStrategy,
        existing,
        onProgress: (prog) => setImportProgress(prog),
      });
      setSummary(result);
      onImported?.();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unexpected failure while importing CSV records.'
      );
    } finally {
      setIsImporting(false);
      onImportingChange?.(false);
      setImportProgress(null);
    }
  };

  const totalCommitCount = importPlan?.totalToCommit ?? 0;
  const unlinkedWithoutFallback =
    (assembly?.stats.contactsMissingCompany ?? 0) +
    (assembly?.stats.jobsMissingCompany ?? 0);

  return (
    <>
      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {summary ? (
          <div className="space-y-5">
            <div className="flex items-start gap-3 p-4 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-950">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              <div className="text-sm">
                <p className="font-semibold">CRM CSV Import Complete</p>
                <p className="text-xs text-emerald-800 mt-0.5 font-mono-tabular">
                  {summary.totalImported} imported · {summary.totalUpdated} updated ·{' '}
                  {summary.totalSkipped} skipped
                </p>
              </div>
            </div>

            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-4">Entity Category</th>
                    <th className="py-2.5 px-4 text-right">Imported (New)</th>
                    <th className="py-2.5 px-4 text-right">Updated</th>
                    <th className="py-2.5 px-4 text-right">Skipped</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleSummaryCategories.map((row) => (
                    <tr key={row.category}>
                      <td className="py-2.5 px-4 font-medium text-slate-900">{row.label}</td>
                      <td className="py-2.5 px-4 text-right font-mono-tabular text-emerald-700 font-semibold">
                        {row.imported}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono-tabular text-blue-700 font-semibold">
                        {row.updated}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono-tabular text-slate-500">
                        {row.skipped}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {summary.autoCreatedClients.length > 0 && (
              <div className="p-4 rounded-lg bg-blue-50 border border-blue-200 space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-blue-950">
                  <ShieldCheck className="w-4 h-4 text-blue-700 shrink-0" />
                  <span>
                    Auto-Created Parent Clients ({summary.autoCreatedClients.length})
                  </span>
                </div>
                <ul className="space-y-1 text-xs text-blue-900 max-h-32 overflow-y-auto list-disc pl-5">
                  {summary.autoCreatedClients.map((notice) => (
                    <li key={notice.resolvedClientId}>
                      <span className="font-semibold">{notice.companyName}</span> —{' '}
                      {notice.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {summary.issues.length > 0 && (
              <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>Skipped Duplicates &amp; Row Notes ({summary.issues.length})</span>
                </div>
                <ul className="space-y-1 text-xs text-amber-900 max-h-40 overflow-y-auto list-disc pl-5">
                  {summary.issues.slice(0, MAX_DISPLAYED_NOTICES).map((issue, idx) => (
                    <li key={idx}>{issue}</li>
                  ))}
                  {summary.issues.length > MAX_DISPLAYED_NOTICES && (
                    <li className="font-medium">
                      ... and {summary.issues.length - MAX_DISPLAYED_NOTICES} more notes.
                    </li>
                  )}
                </ul>
              </div>
            )}
          </div>
        ) : parsedFiles.length === 0 ? (
          <div className="space-y-5">
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-slate-900">
                    Parent-First CSV Import for Clients, Contacts &amp; Jobs
                  </p>
                  <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                    Upload one or multiple <span className="font-mono">.csv</span> files
                    together. Clients are committed first, then Contacts and Jobs link
                    automatically by <span className="font-mono">company_id</span> or{' '}
                    <span className="font-mono">company_name</span> (with auto-created client
                    records when missing).
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-[11px] font-medium text-slate-500">
                  Sample CSV Templates:
                </span>
                <button
                  type="button"
                  onClick={() => downloadSampleCrmCsv('clients')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100 transition-colors whitespace-nowrap"
                >
                  <Download className="w-3 h-3" />
                  Clients CSV
                </button>
                <button
                  type="button"
                  onClick={() => downloadSampleCrmCsv('contacts')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100 transition-colors whitespace-nowrap"
                >
                  <Download className="w-3 h-3" />
                  Contacts CSV
                </button>
                <button
                  type="button"
                  onClick={() => downloadSampleCrmCsv('jobs')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100 transition-colors whitespace-nowrap"
                >
                  <Download className="w-3 h-3" />
                  Jobs CSV
                </button>
              </div>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                void handleFilesSelected(e.dataTransfer.files);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`border border-dashed rounded-xl p-10 text-center cursor-pointer transition-colors ${
                dragActive
                  ? 'border-blue-600 bg-blue-50/50'
                  : 'border-slate-300 hover:border-slate-400 bg-slate-50/60'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => {
                  const files = e.target.files;
                  void handleFilesSelected(files);
                  e.target.value = '';
                }}
              />
              <div className="mx-auto w-10 h-10 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-blue-700 mb-3">
                {isParsing ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <FileSpreadsheet className="w-5 h-5" />
                )}
              </div>
              {isParsing ? (
                <div className="space-y-1">
                  <p className="text-sm font-medium text-slate-900">
                    Parsing {selectedFiles.length} CSV file(s)...
                  </p>
                  <p className="text-xs text-slate-500">
                    Detecting columns and validating company relationships.
                  </p>
                </div>
              ) : (
                <div className="space-y-1">
                  <p className="text-sm font-medium text-slate-900">
                    Drop Clients, Contacts, or Jobs .csv files here or click to browse
                  </p>
                  <p className="text-xs text-slate-500">
                    {initialEntityHint
                      ? `Prioritizing ${initialEntityHint} schema detection — supports single or combined multi-CSV imports.`
                      : 'Supports standard CRM exports, Zoho/HubSpot spreadsheets, or custom CSV columns.'}
                  </p>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  CSV Import Preview · {parsedFiles.length} file
                  {parsedFiles.length === 1 ? '' : 's'} loaded
                </p>
                <p className="text-xs text-slate-500 mt-0.5 font-mono-tabular">
                  Confirm each file&apos;s target collection below before committing to Firestore.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".csv,text/csv"
                  className="hidden"
                  onChange={(e) => {
                    const files = e.target.files;
                    void handleFilesSelected(files);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  disabled={isImporting || isParsing}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                >
                  + Add More CSVs
                </button>
                <button
                  type="button"
                  disabled={isImporting}
                  onClick={handleReset}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Clear Files
                </button>
              </div>
            </div>

            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-medium text-slate-500">
                    <th className="py-2 px-4">CSV Filename</th>
                    <th className="py-2 px-4">Target Collection</th>
                    <th className="py-2 px-4 text-right">Rows</th>
                    <th className="py-2 px-4 text-right">Size</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {parsedFiles.map((file) => (
                    <tr key={file.id}>
                      <td className="py-2 px-4">
                        <div className="font-mono text-slate-900">{file.fileName}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5 truncate max-w-xs">
                          {file.detectionReason}
                        </div>
                      </td>
                      <td className="py-2 px-4">
                        <select
                          aria-label={`Target collection for ${file.fileName}`}
                          disabled={isImporting}
                          value={file.assignedRole}
                          onChange={(e) =>
                            handleRoleChange(file.id, e.target.value as CrmCsvEntityRole)
                          }
                          className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                        >
                          <option value="clients">Clients &amp; Leads</option>
                          <option value="contacts">Contacts</option>
                          <option value="jobs">Jobs &amp; Leads</option>
                          <option value="ignored">Ignore File</option>
                        </select>
                      </td>
                      <td className="py-2 px-4 text-right font-mono-tabular font-semibold text-slate-900">
                        {file.rows.length}
                      </td>
                      <td className="py-2 px-4 text-right font-mono-tabular text-slate-500">
                        {formatFileSize(file.sizeBytes)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {unlinkedWithoutFallback > 0 && (
              <div className="p-4 rounded-xl border border-amber-200 bg-amber-50/70 space-y-2.5">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="text-xs text-amber-950 space-y-1">
                    <p className="font-semibold">
                      {unlinkedWithoutFallback} row{unlinkedWithoutFallback === 1 ? '' : 's'}{' '}
                      missing a company column
                    </p>
                    <p className="text-amber-900">
                      Choose a fallback company below to assign unlinked Contacts or Jobs, or
                      upload a CSV that includes <span className="font-mono">company_name</span>.
                    </p>
                  </div>
                </div>
                <div className="flex flex-col sm:flex-row sm:items-center gap-2 pl-6">
                  <label
                    htmlFor="csv-fallback-client"
                    className="text-xs font-medium text-amber-950 whitespace-nowrap"
                  >
                    Assign unlinked rows to:
                  </label>
                  <select
                    id="csv-fallback-client"
                    disabled={isImporting}
                    value={fallbackClientKey}
                    onChange={(e) => setFallbackClientKey(e.target.value)}
                    className="flex-1 max-w-md px-3 py-1.5 text-xs bg-white border border-amber-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  >
                    <option value="">None (skip unlinked rows)</option>
                    {fallbackClientOptions.map((opt) => (
                      <option key={opt.key} value={opt.key}>
                        {opt.companyName} ({opt.source})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {assembly?.error && (
              <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span>{assembly.error}</span>
              </div>
            )}

            {importPlan && (
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                      <th className="py-2.5 px-4">Target Collection</th>
                      <th className="py-2.5 px-4 text-right">Incoming</th>
                      <th className="py-2.5 px-4 text-right">To Create</th>
                      <th className="py-2.5 px-4 text-right">Match / Update</th>
                      <th className="py-2.5 px-4 text-right">Skip (Duplicate)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visiblePlanCategories.map((stat) => (
                      <tr key={stat.category}>
                        <td className="py-2.5 px-4 font-medium text-slate-900">
                          {stat.label}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono-tabular font-semibold text-slate-900">
                          {stat.incoming}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono-tabular text-emerald-700 font-semibold">
                          {stat.toCreate}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono-tabular text-blue-700 font-semibold">
                          {stat.toUpdate}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono-tabular text-slate-500">
                          {stat.toSkipDuplicate}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {importPlan && importPlan.autoCreatedClients.length > 0 && (
              <div className="p-4 rounded-lg bg-blue-50 border border-blue-200 space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-blue-950">
                  <ShieldCheck className="w-4 h-4 text-blue-700 shrink-0" />
                  <span>
                    Parent Clients to Auto-Create ({importPlan.autoCreatedClients.length})
                  </span>
                </div>
                <p className="text-xs text-blue-900">
                  Contacts or jobs referencing companies not yet in your workspace will
                  automatically create parent Client records first so nothing is orphaned.
                </p>
                <ul className="space-y-1 text-xs text-blue-900 max-h-32 overflow-y-auto list-disc pl-5">
                  {importPlan.autoCreatedClients.map((notice) => (
                    <li key={notice.resolvedClientId}>
                      <span className="font-semibold">{notice.companyName}</span> —{' '}
                      {notice.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {isImporting && importProgress && (
              <div className="p-4 rounded-xl border border-blue-200 bg-blue-50/70 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 font-semibold text-blue-950">
                    <Loader2 className="w-4 h-4 text-blue-700 animate-spin shrink-0" />
                    <span>
                      Phase {importProgress.phaseIndex} of {importProgress.totalPhases} ·{' '}
                      {importProgress.phase}
                    </span>
                  </div>
                  <span className="font-mono-tabular font-semibold text-blue-900">
                    {importProgress.percent}%
                  </span>
                </div>
                <div className="w-full h-2 bg-blue-100 rounded-md overflow-hidden">
                  <div
                    className="h-full bg-blue-700 transition-all duration-150"
                    style={{ width: `${Math.max(4, importProgress.percent)}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-blue-800 font-mono-tabular">
                  <span>
                    Batch {Math.max(1, importProgress.batchIndex)} of{' '}
                    {Math.max(1, importProgress.totalBatches)}
                  </span>
                  <span>
                    {importProgress.completedOps} / {importProgress.totalOps} writes processed
                  </span>
                </div>
              </div>
            )}

            {assembly?.bundle &&
              (assembly.bundle.warnings.length > 0 ||
                (importPlan?.unlinkedNotices.length ?? 0) > 0 ||
                (importPlan?.duplicateNotices.length ?? 0) > 0) &&
              (() => {
                const combinedNotices = [
                  ...assembly.bundle.warnings.map(
                    (w) => `${w.recordLabel} (${w.category}): ${w.message}`
                  ),
                  ...(importPlan?.unlinkedNotices ?? []),
                  ...(importPlan?.duplicateNotices ?? []),
                ];
                return (
                  <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>Preview Notices ({combinedNotices.length})</span>
                    </div>
                    <ul className="space-y-1 text-xs text-amber-900 max-h-36 overflow-y-auto list-disc pl-5">
                      {combinedNotices.slice(0, MAX_DISPLAYED_NOTICES).map((msg, idx) => (
                        <li key={idx}>{msg}</li>
                      ))}
                      {combinedNotices.length > MAX_DISPLAYED_NOTICES && (
                        <li className="font-medium">
                          ... and {combinedNotices.length - MAX_DISPLAYED_NOTICES} more notices.
                        </li>
                      )}
                    </ul>
                  </div>
                );
              })()}

            {assembly?.bundle && (
              <div className="space-y-2.5">
                <p className="text-xs font-semibold text-slate-800">
                  Parent-First Linking &amp; Conflict Strategy
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    disabled={isImporting}
                    onClick={() => setConflictStrategy('merge_upsert')}
                    className={`p-3.5 text-left rounded-xl border transition-colors disabled:opacity-60 ${
                      conflictStrategy === 'merge_upsert'
                        ? 'border-blue-600 bg-blue-50/50'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <p className="text-xs font-semibold text-slate-900">
                      Merge / Upsert (ID &amp; Company Name)
                    </p>
                    <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
                      Commits Clients first, matching existing accounts by ID or normalized
                      company name, then links Contacts and Jobs while skipping duplicates.
                    </p>
                  </button>

                  <button
                    type="button"
                    disabled={isImporting}
                    onClick={() => setConflictStrategy('create_new')}
                    className={`p-3.5 text-left rounded-xl border transition-colors disabled:opacity-60 ${
                      conflictStrategy === 'create_new'
                        ? 'border-blue-600 bg-blue-50/50'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <p className="text-xs font-semibold text-slate-900">Create as New</p>
                    <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
                      Creates new Client, Contact, and Job records with fresh IDs while linking
                      children to their parent company and skipping intra-company duplicates.
                    </p>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="flex items-center justify-between gap-3 px-6 py-4 border-t border-slate-200 bg-slate-50">
        <button
          type="button"
          disabled={isImporting}
          onClick={onClose}
          className="px-4 py-2 text-sm font-medium text-slate-700 hover:text-slate-900 rounded-lg hover:bg-slate-200/60 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
        >
          {summary ? 'Done' : 'Cancel'}
        </button>

        {assembly?.bundle && !summary && (
          <button
            type="button"
            disabled={isImporting || totalCommitCount === 0}
            onClick={() => void handleExecuteImport()}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
          >
            {isImporting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Importing ({importProgress?.percent ?? 0}%)...
              </>
            ) : (
              <>
                <Upload className="w-4 h-4" />
                Commit CSV Import ({totalCommitCount})
              </>
            )}
          </button>
        )}

        {summary && (
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-900 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-4 h-4" />
            Import More CSVs
          </button>
        )}
      </div>
    </>
  );
};
