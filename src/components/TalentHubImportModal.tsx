import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileJson,
  Loader2,
  Radio,
  RotateCcw,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import {
  ALLOWED_EXPORTER_ORIGINS,
  BUNDLED_TALENT_HUB_EXPORT_URL,
  EXPERTISM_TRANSFER_SCHEMA,
  validateAndNormalizeTransferPayload,
  type ImportConflictStrategy,
  type ValidatedTransferBundle,
} from '../utils/talentHubImport';
import { parseApiJsonResponse } from '../utils/http';
import {
  executeTalentHubImport,
  planTalentHubImport,
  type ImportExecutionSummary,
  type ImportProgressUpdate,
} from '../services/importService';
import { ZohoCsvImportPanel } from './ZohoCsvImportPanel';
import { CrmCsvImportPanel } from './CrmCsvImportPanel';
import type {
  Application,
  Candidate,
  Client,
  ClientContact,
  EmailTemplate,
  Job,
} from '../types';

export interface IncomingPostMessageTransfer {
  id: number;
  origin: string;
  receivedAt: string;
  rawPayload: unknown;
}

interface TalentHubImportModalProps {
  ownerId: string;
  initialMode?: 'talent_hub' | 'crm_csv' | 'zoho_csv';
  initialCsvEntityHint?: 'clients' | 'contacts' | 'jobs' | null;
  existing: {
    clients: Client[];
    contacts?: ClientContact[];
    jobs: Job[];
    candidates: Candidate[];
    applications?: Application[];
    submissions?: Application[];
    emailTemplates: EmailTemplate[];
  };
  incomingPostMessage?: IncomingPostMessageTransfer | null;
  initialAssetUrl?: string | null;
  blockedPostMessageNotice?: string | null;
  onClearPostMessageNotice?: () => void;
  onImported?: () => void;
  onClose: () => void;
}

type InputTab = 'file' | 'paste' | 'postmessage';

const MAX_JSON_BYTES = 100 * 1024 * 1024;
const MAX_DISPLAYED_NOTICES = 100;

export const TalentHubImportModal: React.FC<TalentHubImportModalProps> = ({
  ownerId,
  initialMode = 'talent_hub',
  initialCsvEntityHint = null,
  existing,
  incomingPostMessage,
  initialAssetUrl,
  blockedPostMessageNotice,
  onClearPostMessageNotice,
  onImported,
  onClose,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importMode, setImportMode] = useState<'talent_hub' | 'crm_csv' | 'zoho_csv'>(
    incomingPostMessage || initialAssetUrl ? 'talent_hub' : initialMode
  );
  const [zohoImporting, setZohoImporting] = useState(false);
  const [crmCsvImporting, setCrmCsvImporting] = useState(false);
  const [inputTab, setInputTab] = useState<InputTab>(
    incomingPostMessage ? 'postmessage' : 'file'
  );
  const [dragActive, setDragActive] = useState(false);

  const [selectedFileName, setSelectedFileName] = useState<string>('');
  const [pastedJson, setPastedJson] = useState<string>('');
  const [postMessageMeta, setPostMessageMeta] = useState<{
    origin: string;
    receivedAt: string;
  } | null>(
    incomingPostMessage
      ? { origin: incomingPostMessage.origin, receivedAt: incomingPostMessage.receivedAt }
      : null
  );

  const [validationError, setValidationError] = useState<string | null>(null);
  const [previewBundle, setPreviewBundle] = useState<ValidatedTransferBundle | null>(null);
  const [conflictStrategy, setConflictStrategy] =
    useState<ImportConflictStrategy>('merge_upsert');
  const [loadingBundled, setLoadingBundled] = useState(false);
  const [isParsingPayload, setIsParsingPayload] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<ImportProgressUpdate | null>(null);
  const [importSummary, setImportSummary] = useState<ImportExecutionSummary | null>(null);

  useEffect(() => {
    setImportMode(incomingPostMessage || initialAssetUrl ? 'talent_hub' : initialMode);
  }, [initialMode, incomingPostMessage, initialAssetUrl]);

  useEffect(() => {
    if (!incomingPostMessage) return;
    setImportMode('talent_hub');
    setImportSummary(null);
    setPostMessageMeta({
      origin: incomingPostMessage.origin,
      receivedAt: incomingPostMessage.receivedAt,
    });
    setInputTab('postmessage');

    const res = validateAndNormalizeTransferPayload(incomingPostMessage.rawPayload);
    if (res.ok) {
      setPreviewBundle(res.bundle);
      setValidationError(null);
    } else {
      setPreviewBundle(null);
      setValidationError(res.error);
    }
  }, [incomingPostMessage]);

  const loadBundledExport = async (assetUrl: string = BUNDLED_TALENT_HUB_EXPORT_URL) => {
    setLoadingBundled(true);
    setValidationError(null);
    setImportSummary(null);
    try {
      const response = await fetch(assetUrl);
      const rawJson = await parseApiJsonResponse<unknown>(
        response,
        'Unable to load Talent Hub export asset'
      );
      const result = validateAndNormalizeTransferPayload(rawJson);
      if (!result.ok) {
        setPreviewBundle(null);
        setValidationError(result.error);
        return;
      }
      setSelectedFileName(assetUrl.split('/').pop() || 'talent-hub-export.json');
      setPreviewBundle(result.bundle);
    } catch (err) {
      setPreviewBundle(null);
      setValidationError(
        err instanceof Error ? err.message : 'Unable to fetch Talent Hub export JSON.'
      );
    } finally {
      setLoadingBundled(false);
    }
  };

  useEffect(() => {
    if (initialAssetUrl && !incomingPostMessage) {
      void loadBundledExport(initialAssetUrl);
    }
  }, [initialAssetUrl, incomingPostMessage]);

  const importPlan = useMemo(() => {
    if (!previewBundle) return null;
    return planTalentHubImport({
      ownerId,
      bundle: previewBundle,
      strategy: conflictStrategy,
      existing,
    });
  }, [previewBundle, conflictStrategy, existing, ownerId]);

  const totalIncomingRecords = useMemo(
    () =>
      importPlan ? importPlan.categories.reduce((sum, item) => sum + item.incoming, 0) : 0,
    [importPlan]
  );

  const totalCommitCount = importPlan?.totalToCommit ?? 0;

  const handleFileChosen = async (file: File | null) => {
    if (!file) return;
    setValidationError(null);
    setImportSummary(null);

    if (!file.name.toLowerCase().endsWith('.json') && file.type !== 'application/json') {
      setValidationError(
        'Please upload a valid .json export file from Expertism Talent Hub.'
      );
      return;
    }

    if (file.size > MAX_JSON_BYTES) {
      setValidationError('Export file exceeds the 100 MB size limit.');
      return;
    }

    setIsParsingPayload(true);
    try {
      const text = await file.text();
      setSelectedFileName(file.name);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      const result = validateAndNormalizeTransferPayload(text);
      if (!result.ok) {
        setPreviewBundle(null);
        setValidationError(result.error);
        return;
      }
      setPreviewBundle(result.bundle);
    } catch {
      setPreviewBundle(null);
      setValidationError('Unable to read the selected JSON file.');
    } finally {
      setIsParsingPayload(false);
    }
  };

  const handleValidatePastedJson = async () => {
    setValidationError(null);
    setImportSummary(null);
    setIsParsingPayload(true);
    try {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      const result = validateAndNormalizeTransferPayload(pastedJson);
      if (!result.ok) {
        setPreviewBundle(null);
        setValidationError(result.error);
        return;
      }
      setPreviewBundle(result.bundle);
      setPastedJson('');
    } finally {
      setIsParsingPayload(false);
    }
  };

  const handleReset = () => {
    setPreviewBundle(null);
    setImportSummary(null);
    setImportProgress(null);
    setValidationError(null);
    onClearPostMessageNotice?.();
    setSelectedFileName('');
    setPastedJson('');
    setPostMessageMeta(null);
  };

  const handleExecuteImport = async () => {
    if (!previewBundle) return;
    setIsImporting(true);
    setImportProgress(null);
    setValidationError(null);
    try {
      const summary = await executeTalentHubImport({
        ownerId,
        bundle: previewBundle,
        strategy: conflictStrategy,
        existing,
        onProgress: (progress) => setImportProgress(progress),
      });
      setImportSummary(summary);
      onImported?.();
    } catch (err) {
      setValidationError(
        err instanceof Error
          ? err.message
          : 'Unexpected failure while importing Talent Hub records.'
      );
    } finally {
      setIsImporting(false);
      setImportProgress(null);
    }
  };

  const anyImporting = isImporting || zohoImporting || crmCsvImporting;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-b border-slate-200">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-slate-900">
              {importMode === 'zoho_csv'
                ? 'Import Zoho Recruit Candidate CSVs'
                : importMode === 'crm_csv'
                  ? 'Import Clients, Contacts & Jobs via CSV'
                  : 'Import from Expertism Talent Hub'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {importMode === 'zoho_csv' ? (
                'Drop multiple Zoho Recruit CSV exports (Candidates, Experience, Education, Notes, Attachments) to assemble linked records.'
              ) : importMode === 'crm_csv' ? (
                'Upload single or combined .csv files for Clients, Contacts, and Jobs with automatic parent-company linking and deduplication.'
              ) : (
                <>
                  Ingests <span className="font-mono">{EXPERTISM_TRANSFER_SCHEMA}</span> exports
                  via JSON file, pasted payload, or verified browser postMessage.
                </>
              )}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                disabled={anyImporting}
                onClick={() => setImportMode('talent_hub')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                  importMode === 'talent_hub'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Talent Hub JSON
              </button>
              <button
                type="button"
                disabled={anyImporting}
                onClick={() => setImportMode('crm_csv')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                  importMode === 'crm_csv'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Clients / Contacts / Jobs CSV
              </button>
              <button
                type="button"
                disabled={anyImporting}
                onClick={() => setImportMode('zoho_csv')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                  importMode === 'zoho_csv'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Zoho Candidates CSV
              </button>
            </div>
            <button
              type="button"
              disabled={anyImporting}
              onClick={onClose}
              aria-label="Close import modal"
              className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 disabled:opacity-50 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {importMode === 'zoho_csv' ? (
          <ZohoCsvImportPanel
            ownerId={ownerId}
            existingCandidates={existing.candidates}
            onImportingChange={setZohoImporting}
            onImported={onImported}
            onClose={onClose}
          />
        ) : importMode === 'crm_csv' ? (
          <CrmCsvImportPanel
            ownerId={ownerId}
            initialEntityHint={initialCsvEntityHint}
            existing={existing}
            onImportingChange={setCrmCsvImporting}
            onImported={onImported}
            onClose={onClose}
          />
        ) : (
          <>
            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {importSummary ? (
                <div className="space-y-5">
                  <div className="flex items-start gap-3 p-4 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-950">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                    <div className="text-sm">
                      <p className="font-semibold">Talent Hub Import Complete</p>
                      <p className="text-xs text-emerald-800 mt-0.5 font-mono-tabular">
                        Strategy:{' '}
                        {importSummary.strategy === 'merge_upsert'
                          ? 'Merge / Upsert (ID & Company Name)'
                          : 'Create as New'}{' '}
                        · {importSummary.totalImported} imported · {importSummary.totalUpdated}{' '}
                        updated · {importSummary.totalSkipped} skipped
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
                        {importSummary.categories.map((row) => (
                          <tr key={row.category}>
                            <td className="py-2.5 px-4 font-medium text-slate-900">
                              {row.label}
                            </td>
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

                  {importSummary.autoCreatedClients.length > 0 && (
                    <div className="p-4 rounded-lg bg-blue-50 border border-blue-200 space-y-2">
                      <div className="flex items-center gap-2 text-xs font-semibold text-blue-950">
                        <ShieldCheck className="w-4 h-4 text-blue-700 shrink-0" />
                        <span>
                          Auto-Created Parent Clients ({importSummary.autoCreatedClients.length})
                        </span>
                      </div>
                      <ul className="space-y-1 text-xs text-blue-900 max-h-32 overflow-y-auto list-disc pl-5">
                        {importSummary.autoCreatedClients.map((notice) => (
                          <li key={notice.resolvedClientId}>
                            <span className="font-semibold">{notice.companyName}</span> —{' '}
                            {notice.reason}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {importSummary.issues.length > 0 && (
                    <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 space-y-2">
                      <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                        <span>
                          Skipped Duplicates &amp; Row Notes ({importSummary.issues.length})
                        </span>
                      </div>
                      <ul className="space-y-1 text-xs text-amber-900 max-h-40 overflow-y-auto list-disc pl-5">
                        {importSummary.issues
                          .slice(0, MAX_DISPLAYED_NOTICES)
                          .map((issue, idx) => (
                            <li key={idx}>{issue}</li>
                          ))}
                        {importSummary.issues.length > MAX_DISPLAYED_NOTICES && (
                          <li className="font-medium">
                            ... and {importSummary.issues.length - MAX_DISPLAYED_NOTICES} more
                            notes.
                          </li>
                        )}
                      </ul>
                    </div>
                  )}
                </div>
              ) : !previewBundle ? (
                <div className="space-y-5">
                  <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                    <button
                      type="button"
                      onClick={() => {
                        setInputTab('file');
                        setValidationError(null);
                      }}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        inputTab === 'file'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Upload .json File
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setInputTab('paste');
                        setValidationError(null);
                      }}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        inputTab === 'paste'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Paste JSON
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setInputTab('postmessage');
                        setValidationError(null);
                      }}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        inputTab === 'postmessage'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Talent Hub postMessage
                    </button>
                  </div>

                  {inputTab === 'file' && (
                    <div className="space-y-4">
                      <div className="p-4 rounded-xl border border-blue-200 bg-blue-50/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900">
                            Bundled Talent Hub Export · SA DevSecOps &amp; Security (Cape Town)
                          </p>
                          <p className="text-xs text-slate-600 mt-0.5">
                            16 client leads &amp; 33 open vacancy leads from{' '}
                            <span className="font-mono">2026-12-08</span> export.
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={loadingBundled}
                          onClick={() => void loadBundledExport(BUNDLED_TALENT_HUB_EXPORT_URL)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                        >
                          {loadingBundled ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              Loading Export...
                            </>
                          ) : (
                            <>
                              Load Bundled Export
                              <ArrowRight className="w-3.5 h-3.5" />
                            </>
                          )}
                        </button>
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
                          const file = e.dataTransfer.files?.[0] ?? null;
                          void handleFileChosen(file);
                        }}
                        onClick={() => fileInputRef.current?.click()}
                        className={`border border-dashed rounded-xl p-8 text-center cursor-pointer transition-colors ${
                          dragActive
                            ? 'border-blue-600 bg-blue-50/50'
                            : 'border-slate-300 hover:border-slate-400 bg-slate-50/60'
                        }`}
                      >
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept=".json,application/json"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0] ?? null;
                            e.target.value = '';
                            void handleFileChosen(file);
                          }}
                        />
                        <div className="mx-auto w-10 h-10 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-blue-700 mb-3">
                          {isParsingPayload ? (
                            <Loader2 className="w-5 h-5 animate-spin" />
                          ) : (
                            <FileJson className="w-5 h-5" />
                          )}
                        </div>
                        {isParsingPayload ? (
                          <div className="space-y-1">
                            <p className="text-sm font-medium text-slate-900">
                              Parsing &amp; cleaning {selectedFileName || 'export payload'}...
                            </p>
                            <p className="text-xs text-slate-500">
                              Stripping unused raw scrape fields and mapping companies,
                              contacts, and jobs.
                            </p>
                          </div>
                        ) : selectedFileName ? (
                          <p className="text-sm font-medium text-slate-900">
                            {selectedFileName}
                          </p>
                        ) : (
                          <div className="space-y-1">
                            <p className="text-sm font-medium text-slate-900">
                              Drop a Talent Hub export file (.json, up to 100 MB) or click to
                              browse
                            </p>
                            <p className="text-xs text-slate-500">
                              Validates <span className="font-mono">{EXPERTISM_TRANSFER_SCHEMA}</span>
                              , strips oversized scrape blobs, and previews parent-first batches
                              before writing.
                            </p>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {inputTab === 'paste' && (
                    <div className="space-y-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Exported JSON Payload ({EXPERTISM_TRANSFER_SCHEMA})
                        </label>
                        <textarea
                          rows={10}
                          value={pastedJson}
                          onChange={(e) => setPastedJson(e.target.value)}
                          placeholder='{"schema":"expertism.transfer.v1","clients":[...],"contacts":[...],"jobs":[...],"candidates":[...],"applications":[...]}'
                          className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                        />
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={!pastedJson.trim() || isParsingPayload}
                          onClick={() => void handleValidatePastedJson()}
                          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                        >
                          {isParsingPayload ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              Parsing Payload...
                            </>
                          ) : (
                            <>
                              Validate &amp; Preview Import
                              <ArrowRight className="w-3.5 h-3.5" />
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  )}

                  {inputTab === 'postmessage' && (
                    <div className="space-y-4">
                      <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                          <Radio className="w-4 h-4 text-blue-700 shrink-0" />
                          <span>
                            Listening for window.postMessage (&quot;EXPERTISM_EXPORT_PAYLOAD&quot;)
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 leading-relaxed">
                          Trigger &quot;Send to Expertism ATS&quot; from an open Expertism
                          Talent Hub window or iframe. Incoming messages are verified against
                          the trusted origin allowlist before previewing.
                        </p>
                        {postMessageMeta && (
                          <p className="text-xs font-mono-tabular text-slate-700 pt-1">
                            Last verified message: {postMessageMeta.origin} ·{' '}
                            {postMessageMeta.receivedAt}
                          </p>
                        )}
                      </div>

                      <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-2">
                        <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                          <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span>
                            Trusted Origin Allowlist ({ALLOWED_EXPORTER_ORIGINS.length})
                          </span>
                        </div>
                        <ul className="space-y-1 text-xs font-mono text-slate-600 max-h-32 overflow-y-auto">
                          {ALLOWED_EXPORTER_ORIGINS.map((origin) => (
                            <li key={origin} className="truncate">
                              {origin}
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  )}

                  {blockedPostMessageNotice && (
                    <div className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <span>{blockedPostMessageNotice}</span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-6">
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
                    <div className="space-y-0.5">
                      <p className="text-sm font-semibold text-slate-900">
                        Import Preview · {totalIncomingRecords} total records
                      </p>
                      <p className="text-xs text-slate-500 font-mono-tabular">
                        Schema: {previewBundle.schema}
                        {previewBundle.sourceApp
                          ? ` · Source: ${previewBundle.sourceApp}`
                          : ''}
                        {previewBundle.mapContextName
                          ? ` · Context: ${previewBundle.mapContextName}`
                          : ''}
                        {previewBundle.exportedAt
                          ? ` · Exported: ${previewBundle.exportedAt}`
                          : ''}
                        {postMessageMeta
                          ? ` · Verified Origin: ${postMessageMeta.origin}`
                          : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={isImporting}
                      onClick={handleReset}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Choose Different Source
                    </button>
                  </div>

                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                          <th className="py-2.5 px-4">Entity Category</th>
                          <th className="py-2.5 px-4 text-right">Incoming</th>
                          <th className="py-2.5 px-4 text-right">To Create</th>
                          <th className="py-2.5 px-4 text-right">Match / Update</th>
                          <th className="py-2.5 px-4 text-right">Skip (Duplicate)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(importPlan?.categories ?? []).map((stat) => (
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

                  {importPlan && importPlan.autoCreatedClients.length > 0 && (
                    <div className="p-4 rounded-lg bg-blue-50 border border-blue-200 space-y-2">
                      <div className="flex items-center gap-2 text-xs font-semibold text-blue-950">
                        <ShieldCheck className="w-4 h-4 text-blue-700 shrink-0" />
                        <span>
                          Parent Clients to Auto-Create ({importPlan.autoCreatedClients.length})
                        </span>
                      </div>
                      <p className="text-xs text-blue-900">
                        Contacts or jobs referencing companies missing from the client list will
                        automatically create minimal parent Client records first so nothing is
                        orphaned.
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

                  {(previewBundle.strippedDebugFieldCount ?? 0) > 0 && (
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700">
                      Cleaned{' '}
                      <span className="font-mono-tabular font-semibold">
                        {previewBundle.strippedDebugFieldCount}
                      </span>{' '}
                      oversized raw scrape/HTML debug field(s) while preserving all clients,
                      contacts, and jobs.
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
                          {importProgress.completedOps} / {importProgress.totalOps} writes
                          processed
                        </span>
                      </div>
                    </div>
                  )}

                  {(previewBundle.warnings.length > 0 ||
                    (importPlan?.unlinkedNotices.length ?? 0) > 0 ||
                    (importPlan?.duplicateNotices.length ?? 0) > 0) &&
                    (() => {
                      const combinedNotices = [
                        ...previewBundle.warnings.map(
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
                          <ul className="space-y-1 text-xs text-amber-900 max-h-40 overflow-y-auto list-disc pl-5">
                            {combinedNotices
                              .slice(0, MAX_DISPLAYED_NOTICES)
                              .map((msg, idx) => (
                                <li key={idx}>{msg}</li>
                              ))}
                            {combinedNotices.length > MAX_DISPLAYED_NOTICES && (
                              <li className="font-medium">
                                ... and {combinedNotices.length - MAX_DISPLAYED_NOTICES} more
                                notices.
                              </li>
                            )}
                          </ul>
                        </div>
                      );
                    })()}

                  <div className="space-y-2.5">
                    <p className="text-xs font-semibold text-slate-800">
                      Parent-First Linking &amp; Conflict Strategy
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <button
                        type="button"
                        disabled={isImporting}
                        onClick={() => setConflictStrategy('merge_upsert')}
                        className={`p-4 text-left rounded-xl border transition-colors disabled:opacity-60 ${
                          conflictStrategy === 'merge_upsert'
                            ? 'border-blue-600 bg-blue-50/50'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <p className="text-sm font-semibold text-slate-900">
                          Merge / Upsert (ID &amp; Company Name)
                        </p>
                        <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                          Commits Clients first, matching by ID or normalized company name,
                          then links Contacts and Jobs while filling missing fields and skipping
                          duplicates.
                        </p>
                      </button>

                      <button
                        type="button"
                        disabled={isImporting}
                        onClick={() => setConflictStrategy('create_new')}
                        className={`p-4 text-left rounded-xl border transition-colors disabled:opacity-60 ${
                          conflictStrategy === 'create_new'
                            ? 'border-blue-600 bg-blue-50/50'
                            : 'border-slate-200 bg-white hover:border-slate-300'
                        }`}
                      >
                        <p className="text-sm font-semibold text-slate-900">Create as New</p>
                        <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                          Creates new Client, Contact, and Job records with fresh IDs while still
                          linking children to their parent company and skipping intra-company
                          duplicates.
                        </p>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {validationError && (
                <div className="flex items-start gap-2.5 p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <span>{validationError}</span>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-3 px-6 py-4 border-t border-slate-200 bg-slate-50">
              <button
                type="button"
                disabled={isImporting}
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium text-slate-700 hover:text-slate-900 rounded-lg hover:bg-slate-200/60 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                {importSummary ? 'Done' : 'Cancel'}
              </button>

              {previewBundle && !importSummary && (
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
                      Commit Import ({totalCommitCount})
                    </>
                  )}
                </button>
              )}

              {importSummary && (
                <button
                  type="button"
                  onClick={handleReset}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-900 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-4 h-4" />
                  Import Another Bundle
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
