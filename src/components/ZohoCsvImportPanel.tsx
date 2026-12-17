import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  Loader2,
  RotateCcw,
  Upload,
} from 'lucide-react';
import type { Candidate } from '../types';
import {
  parseAndAssembleZohoCsvFiles,
  type ZohoCsvBundleSummary,
} from '../utils/zohoRecruitCsv';
import {
  executeZohoCandidatesImport,
  planZohoCandidatesImport,
  type ImportProgressUpdate,
  type ZohoImportExecutionSummary,
  type ZohoImportStrategy,
} from '../services/importService';

interface ZohoCsvImportPanelProps {
  ownerId: string;
  existingCandidates: Candidate[];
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

export const ZohoCsvImportPanel: React.FC<ZohoCsvImportPanelProps> = ({
  ownerId,
  existingCandidates,
  onImportingChange,
  onImported,
  onClose,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [isParsing, setIsParsing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bundle, setBundle] = useState<ZohoCsvBundleSummary | null>(null);
  const [strategy, setStrategy] = useState<ZohoImportStrategy>('merge_upsert');
  const [isImporting, setIsImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<ImportProgressUpdate | null>(null);
  const [summary, setSummary] = useState<ZohoImportExecutionSummary | null>(null);

  const importPlan = useMemo(() => {
    if (!bundle) return null;
    return planZohoCandidatesImport({
      ownerId,
      bundle,
      strategy,
      existingCandidates,
    });
  }, [ownerId, bundle, strategy, existingCandidates]);

  const handleFilesSelected = async (incomingList: FileList | File[] | null) => {
    if (!incomingList) return;
    const incoming = Array.from(incomingList).filter(
      (f) => f.name.toLowerCase().endsWith('.csv') || f.type.includes('csv')
    );
    if (incoming.length === 0) {
      setError('Please select one or more .csv export files from Zoho Recruit.');
      return;
    }

    // Merge with any already-selected CSVs by filename (replacing same filename)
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
      const parsed = await parseAndAssembleZohoCsvFiles(nextFiles);
      setBundle(parsed);
    } catch (err) {
      setBundle(null);
      setError(
        err instanceof Error ? err.message : 'Unable to parse the selected Zoho Recruit CSV files.'
      );
    } finally {
      setIsParsing(false);
    }
  };

  const handleReset = () => {
    setSelectedFiles([]);
    setBundle(null);
    setSummary(null);
    setImportProgress(null);
    setError(null);
  };

  const handleExecuteImport = async () => {
    if (!bundle) return;
    setIsImporting(true);
    onImportingChange?.(true);
    setImportProgress(null);
    setError(null);
    try {
      const result = await executeZohoCandidatesImport({
        ownerId,
        bundle,
        strategy,
        existingCandidates,
        onProgress: (prog) => setImportProgress(prog),
      });
      setSummary(result);
      onImported?.();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unexpected failure while importing Zoho candidates.'
      );
    } finally {
      setIsImporting(false);
      onImportingChange?.(false);
      setImportProgress(null);
    }
  };

  const totalCommitCount = importPlan ? importPlan.toCreate + importPlan.toUpdate : 0;

  return (
    <>
      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {summary ? (
          /* STEP 3: Post-Import Summary */
          <div className="space-y-5">
            <div className="flex items-start gap-3 p-4 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-950">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              <div className="text-sm">
                <p className="font-semibold">Zoho Recruit Candidate Import Complete</p>
                <p className="text-xs text-emerald-800 mt-0.5 font-mono-tabular">
                  {summary.imported} created · {summary.updated} updated · {summary.skipped} skipped
                </p>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div className="p-3.5 rounded-xl border border-slate-200 bg-white">
                <p className="text-xs text-slate-500">Imported (New)</p>
                <p className="text-xl font-semibold text-emerald-700 font-mono-tabular mt-0.5">
                  {summary.imported}
                </p>
              </div>
              <div className="p-3.5 rounded-xl border border-slate-200 bg-white">
                <p className="text-xs text-slate-500">Merged / Updated</p>
                <p className="text-xl font-semibold text-blue-700 font-mono-tabular mt-0.5">
                  {summary.updated}
                </p>
              </div>
              <div className="p-3.5 rounded-xl border border-slate-200 bg-white">
                <p className="text-xs text-slate-500">Skipped / Duplicates</p>
                <p className="text-xl font-semibold text-slate-700 font-mono-tabular mt-0.5">
                  {summary.skipped}
                </p>
              </div>
            </div>

            {summary.issues.length > 0 && (
              <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>Skipped Duplicates &amp; Row Notes ({summary.issues.length})</span>
                </div>
                <ul className="space-y-1 text-xs text-amber-900 max-h-44 overflow-y-auto list-disc pl-5">
                  {summary.issues.slice(0, MAX_DISPLAYED_NOTICES).map((msg, idx) => (
                    <li key={idx}>{msg}</li>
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
        ) : !bundle ? (
          /* STEP 1: Multi-CSV Upload */
          <div className="space-y-4">
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-700 space-y-1.5">
              <p className="font-semibold text-slate-900">
                Multi-CSV Relational Assembly by <span className="font-mono">Candidate Id</span>
              </p>
              <p className="leading-relaxed">
                Select or drop all Zoho Recruit export files together:{' '}
                <span className="font-mono">Candidates_001.csv</span>,{' '}
                <span className="font-mono">Candidates_Experience_Details.csv</span>,{' '}
                <span className="font-mono">Candidates_Educational_Details.csv</span>,{' '}
                <span className="font-mono">Notes_001.csv</span>,{' '}
                <span className="font-mono">Attachments_001.csv</span>, and optional tabular CSVs.
              </p>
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
                    Parsing &amp; joining {selectedFiles.length} CSV file(s)...
                  </p>
                  <p className="text-xs text-slate-500">
                    Auto-detecting file roles, stripping Zoho user prefixes, and linking child rows.
                  </p>
                </div>
              ) : (
                <div className="space-y-1">
                  <p className="text-sm font-medium text-slate-900">
                    Drop multiple Zoho Recruit .csv files here or click to select
                  </p>
                  <p className="text-xs text-slate-500">
                    Automatically detects master, experience, education, notes, attachments, and empty tabular CSVs.
                  </p>
                </div>
              )}
            </div>
          </div>
        ) : (
          /* STEP 2: Pre-Import Assembly Summary & Strategy */
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Zoho CSV Import Preview · {bundle.candidates.length} candidates assembled
                </p>
                <p className="text-xs text-slate-500 mt-0.5 font-mono-tabular">
                  {bundle.files.length} CSV files loaded · 150 records per Firestore batch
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

            {/* Detected Files Breakdown */}
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-medium text-slate-500">
                    <th className="py-2 px-4">CSV Filename</th>
                    <th className="py-2 px-4">Detected Role</th>
                    <th className="py-2 px-4 text-right">Rows</th>
                    <th className="py-2 px-4 text-right">Size</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {bundle.files.map((f) => (
                    <tr key={f.fileName}>
                      <td className="py-2 px-4 font-mono text-slate-900">{f.fileName}</td>
                      <td className="py-2 px-4 text-slate-700">{f.roleLabel}</td>
                      <td className="py-2 px-4 text-right font-mono-tabular font-semibold text-slate-900">
                        {f.rowCount}
                      </td>
                      <td className="py-2 px-4 text-right font-mono-tabular text-slate-500">
                        {formatFileSize(f.sizeBytes)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Linked Child Summary Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/70">
                <p className="text-[11px] text-slate-500">Experience Joined</p>
                <p className="text-base font-semibold text-slate-900 font-mono-tabular mt-0.5">
                  {bundle.stats.experienceMatched}
                  <span className="text-xs font-normal text-slate-500">
                    {' '}
                    / {bundle.stats.experienceRows}
                  </span>
                </p>
              </div>
              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/70">
                <p className="text-[11px] text-slate-500">Education Joined</p>
                <p className="text-base font-semibold text-slate-900 font-mono-tabular mt-0.5">
                  {bundle.stats.educationMatched}
                  <span className="text-xs font-normal text-slate-500">
                    {' '}
                    / {bundle.stats.educationRows}
                  </span>
                </p>
              </div>
              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/70">
                <p className="text-[11px] text-slate-500">Notes Joined</p>
                <p className="text-base font-semibold text-slate-900 font-mono-tabular mt-0.5">
                  {bundle.stats.notesMatched}
                  <span className="text-xs font-normal text-slate-500">
                    {' '}
                    / {bundle.stats.notesRows}
                  </span>
                </p>
              </div>
              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/70">
                <p className="text-[11px] text-slate-500">Attachments Mapped</p>
                <p className="text-base font-semibold text-slate-900 font-mono-tabular mt-0.5">
                  {bundle.stats.attachmentsMatched}
                  <span className="text-xs font-normal text-slate-500">
                    {' '}
                    ({bundle.stats.attachmentsMappedToSlots} slots)
                  </span>
                </p>
              </div>
            </div>

            {/* Candidate Dedup Breakdown */}
            {importPlan && (
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                      <th className="py-2.5 px-4">Target Collection</th>
                      <th className="py-2.5 px-4 text-right">Assembled</th>
                      <th className="py-2.5 px-4 text-right">To Create</th>
                      <th className="py-2.5 px-4 text-right">Match / Update</th>
                      <th className="py-2.5 px-4 text-right">Skip (Duplicate)</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td className="py-2.5 px-4 font-medium text-slate-900">Candidates</td>
                      <td className="py-2.5 px-4 text-right font-mono-tabular font-semibold text-slate-900">
                        {importPlan.incoming}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono-tabular font-semibold text-emerald-700">
                        {importPlan.toCreate}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono-tabular font-semibold text-blue-700">
                        {importPlan.toUpdate}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono-tabular text-slate-500">
                        {importPlan.toSkip}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}

            {isImporting && importProgress && (
              <div className="p-4 rounded-xl border border-blue-200 bg-blue-50/70 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 font-semibold text-blue-950">
                    <Loader2 className="w-4 h-4 text-blue-700 animate-spin shrink-0" />
                    <span>{importProgress.phase}</span>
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
                    {importProgress.completedOps} / {importProgress.totalOps} candidates written
                  </span>
                </div>
              </div>
            )}

            {/* Warnings & Dedup Notices */}
            {(bundle.warnings.length > 0 || (importPlan?.notices.length ?? 0) > 0) &&
              (() => {
                const combined = [...bundle.warnings, ...(importPlan?.notices ?? [])];
                return (
                  <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>Preview Notices ({combined.length})</span>
                    </div>
                    <ul className="space-y-1 text-xs text-amber-900 max-h-36 overflow-y-auto list-disc pl-5">
                      {combined.slice(0, MAX_DISPLAYED_NOTICES).map((msg, idx) => (
                        <li key={idx}>{msg}</li>
                      ))}
                      {combined.length > MAX_DISPLAYED_NOTICES && (
                        <li className="font-medium">
                          ... and {combined.length - MAX_DISPLAYED_NOTICES} more notices.
                        </li>
                      )}
                    </ul>
                  </div>
                );
              })()}

            {/* Conflict Strategy */}
            <div className="space-y-2.5">
              <p className="text-xs font-semibold text-slate-800">
                Candidate Deduplication &amp; Merge Strategy
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <button
                  type="button"
                  disabled={isImporting}
                  onClick={() => setStrategy('merge_upsert')}
                  className={`p-3.5 text-left rounded-xl border transition-colors disabled:opacity-60 ${
                    strategy === 'merge_upsert'
                      ? 'border-blue-600 bg-blue-50/50'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <p className="text-xs font-semibold text-slate-900">Merge / Update Existing</p>
                  <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
                    Matches by email (or name + phone/ID), fills missing fields, and appends Zoho work history, education, notes, and attachments.
                  </p>
                </button>

                <button
                  type="button"
                  disabled={isImporting}
                  onClick={() => setStrategy('skip_existing')}
                  className={`p-3.5 text-left rounded-xl border transition-colors disabled:opacity-60 ${
                    strategy === 'skip_existing'
                      ? 'border-blue-600 bg-blue-50/50'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <p className="text-xs font-semibold text-slate-900">Skip Existing Matches</p>
                  <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
                    Creates only net-new candidates and leaves matching records in your ATS untouched.
                  </p>
                </button>

                <button
                  type="button"
                  disabled={isImporting}
                  onClick={() => setStrategy('create_new')}
                  className={`p-3.5 text-left rounded-xl border transition-colors disabled:opacity-60 ${
                    strategy === 'create_new'
                      ? 'border-blue-600 bg-blue-50/50'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <p className="text-xs font-semibold text-slate-900">Create All as New</p>
                  <p className="text-[11px] text-slate-600 mt-1 leading-relaxed">
                    Imports every unique row in the CSV batch as a brand-new candidate record.
                  </p>
                </button>
              </div>
            </div>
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

        {bundle && !summary && (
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
                Import Zoho Candidates ({totalCommitCount})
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
            Import More Zoho CSVs
          </button>
        )}
      </div>
    </>
  );
};
