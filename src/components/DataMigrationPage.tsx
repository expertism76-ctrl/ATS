import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Code2,
  Database,
  Download,
  FileSpreadsheet,
  GitBranch,
  Link2,
  Loader2,
  RefreshCw,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import type { Candidate, Client, ClientContact, Interview, Job } from '../types';
import {
  parseZohoRelationalFiles,
  type ZohoRelationalBundle,
} from '../utils/zohoRecruitCsv';
import {
  buildRelationalMigrationPlan,
  executeRelationalMigrationPlan,
  type RelationalConflictStrategy,
  type RelationalMigrationResult,
  type RelationalProgressUpdate,
} from '../services/relationalImportService';
import { POSTGRES_SCHEMA_SQL, downloadSchemaSql } from '../utils/schemaSqlExport';

interface DataMigrationPageProps {
  ownerId: string;
  existingClients: Client[];
  existingContacts: ClientContact[];
  existingCandidates: Candidate[];
  existingJobs: Job[];
  existingInterviews?: Interview[];
  onMigrationComplete: () => void;
}

const EXPECTED_FILES = [
  {
    key: 'candidates',
    fileName: 'Candidates_001.csv',
    table: 'candidates',
    hint: 'Preserves Candidate Id & legacy Candidate ID; merges typo approval columns.',
  },
  {
    key: 'experience',
    fileName: 'Candidates_Experience_Details.csv',
    table: 'candidate_experience',
    hint: 'Links TABULARROWID rows to candidates.id.',
  },
  {
    key: 'education',
    fileName: 'Candidates_Educational_Details.csv',
    table: 'candidate_education',
    hint: 'Links TABULARROWID education history to candidates.id.',
  },
  {
    key: 'contacts',
    fileName: 'Contacts_001.csv',
    table: 'client_contacts + clients',
    hint: "Extracts company names from 'Client ID', assigns deterministic client_id, maps 'Type' to contact_stage.",
  },
  {
    key: 'notes',
    fileName: 'Notes_001.csv',
    table: 'notes',
    hint: 'Preserves Note Id, Module, Parent ID & resolves multi-entity FKs.',
  },
] as const;

export const DataMigrationPage: React.FC<DataMigrationPageProps> = ({
  ownerId,
  existingClients,
  existingContacts,
  existingCandidates,
  existingJobs,
  existingInterviews = [],
  onMigrationComplete,
}) => {
  const multiInputRef = useRef<HTMLInputElement | null>(null);
  const slotInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [bundle, setBundle] = useState<ZohoRelationalBundle | null>(null);
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState('');
  const [strategy, setStrategy] = useState<RelationalConflictStrategy>('merge_upsert');
  const [executing, setExecuting] = useState(false);
  const [progress, setProgress] = useState<RelationalProgressUpdate | null>(null);
  const [result, setResult] = useState<RelationalMigrationResult | null>(null);
  const [showSqlPreview, setShowSqlPreview] = useState(false);
  const [showOrphanLimit, setShowOrphanLimit] = useState(25);

  const reparseFiles = async (nextFiles: File[]) => {
    setSelectedFiles(nextFiles);
    setResult(null);
    setParseError('');
    if (nextFiles.length === 0) {
      setBundle(null);
      return;
    }
    setParsing(true);
    try {
      const parsed = await parseZohoRelationalFiles(nextFiles, {
        clients: existingClients,
        contacts: existingContacts,
        candidates: existingCandidates,
        jobs: existingJobs,
        interviews: existingInterviews,
      });
      setBundle(parsed);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Failed to parse selected CSV files.');
    } finally {
      setParsing(false);
    }
  };

  const mergeIncomingFiles = (incoming: FileList | null) => {
    if (!incoming || incoming.length === 0) return;
    const byName = new Map(selectedFiles.map((f) => [f.name.toLowerCase(), f]));
    for (const file of Array.from(incoming)) {
      if (file.name.toLowerCase().endsWith('.csv') || file.type.includes('csv') || file.type === 'text/plain') {
        byName.set(file.name.toLowerCase(), file);
      }
    }
    void reparseFiles(Array.from(byName.values()));
  };

  const removeFile = (fileName: string) => {
    void reparseFiles(selectedFiles.filter((f) => f.name !== fileName));
  };

  const migrationPlan = useMemo(() => {
    if (!bundle) return null;
    return buildRelationalMigrationPlan({
      ownerId,
      bundle,
      strategy,
      existing: {
        clients: existingClients,
        contacts: existingContacts,
        candidates: existingCandidates,
      },
    });
  }, [bundle, ownerId, strategy, existingClients, existingContacts, existingCandidates]);

  const handleCommitBatch = async () => {
    if (!migrationPlan || migrationPlan.totalOps === 0) return;
    setExecuting(true);
    setResult(null);
    setProgress({
      phase: 'Starting relational batch commit...',
      phaseIndex: 1,
      totalPhases: 6,
      completedOps: 0,
      totalOps: migrationPlan.totalOps,
      percent: 0,
    });
    try {
      const summary = await executeRelationalMigrationPlan({
        ownerId,
        plan: migrationPlan,
        onProgress: setProgress,
      });
      setResult(summary);
      onMigrationComplete();
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Batch migration failed.');
    } finally {
      setExecuting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-blue-700">
            <Database className="w-3.5 h-3.5" />
            <span>Relational Data Migration</span>
          </div>
          <h2 className="text-lg font-semibold text-slate-900 mt-0.5">
            Zoho Recruit CSV Migration Wizard & PostgreSQL Schema Export
          </h2>
          <p className="text-sm text-slate-600 mt-1 max-w-3xl">
            Upload your 5 Zoho Recruit exports to preview auto-created clients, normalized foreign-key links,
            approval consolidations, and orphan row diagnostics before batch-writing to Cloud Firestore.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowSqlPreview((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Code2 className="w-3.5 h-3.5" />
            <span>{showSqlPreview ? 'Hide DDL' : 'Preview schema.sql'}</span>
          </button>
          <button
            type="button"
            onClick={() => downloadSchemaSql('schema.sql')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export PostgreSQL DDL (schema.sql)</span>
          </button>
        </div>
      </div>

      {/* Expandable PostgreSQL DDL Preview */}
      {showSqlPreview && (
        <div className="bg-slate-950 border border-slate-800 rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-900 border-b border-slate-800 flex items-center justify-between">
            <span className="text-xs font-mono-tabular text-slate-300">
              schema.sql — 9 normalized tables (clients, client_contacts, candidates, candidate_experience, candidate_education, jobs, applications, interviews, notes)
            </span>
            <button
              type="button"
              onClick={() => downloadSchemaSql('schema.sql')}
              className="text-xs font-medium text-blue-400 hover:text-blue-300 whitespace-nowrap shrink-0"
            >
              Download .sql
            </button>
          </div>
          <pre className="p-4 text-xs font-mono-tabular text-slate-200 overflow-x-auto max-h-80 leading-relaxed">
            {POSTGRES_SCHEMA_SQL}
          </pre>
        </div>
      )}

      {/* Multi-File Dropzone & Individual Zoho Slots */}
      <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            mergeIncomingFiles(e.dataTransfer.files);
          }}
          className="border-2 border-dashed border-slate-300 hover:border-blue-500 bg-slate-50/70 rounded-lg p-6 text-center transition-colors"
        >
          <UploadCloud className="w-8 h-8 text-blue-700 mx-auto mb-2" />
          <p className="text-sm font-semibold text-slate-900">
            Drop one or all 5 Zoho Recruit CSV exports here
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Supports Candidates_001.csv, Candidates_Experience_Details.csv, Candidates_Educational_Details.csv, Contacts_001.csv, Notes_001.csv
          </p>
          <div className="mt-4 flex items-center justify-center gap-3">
            <input
              ref={multiInputRef}
              type="file"
              accept=".csv,text/csv"
              multiple
              className="hidden"
              onChange={(e) => {
                mergeIncomingFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => multiInputRef.current?.click()}
              disabled={executing}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Select CSV Files</span>
            </button>
            {selectedFiles.length > 0 && (
              <button
                type="button"
                onClick={() => void reparseFiles([])}
                disabled={executing}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Selection</span>
              </button>
            )}
          </div>
        </div>

        {/* Expected 5 CSV Slot Checklist */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3">
          {EXPECTED_FILES.map((slot) => {
            const matchedFile = bundle?.files.find((f) => f.role === slot.key);
            return (
              <div
                key={slot.key}
                className={`border rounded-lg p-3.5 flex flex-col justify-between ${
                  matchedFile ? 'border-emerald-300 bg-emerald-50/40' : 'border-slate-200 bg-slate-50/40'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 truncate" title={slot.fileName}>
                      {slot.fileName}
                    </span>
                    {matchedFile ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : (
                      <span className="text-[11px] font-mono-tabular text-slate-400 shrink-0">Optional</span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono-tabular text-blue-700 mt-1">
                    → {slot.table}
                  </div>
                  <p className="text-[11px] text-slate-600 mt-1.5 leading-snug">{slot.hint}</p>
                </div>

                <div className="mt-3 pt-2.5 border-t border-slate-200/80 flex items-center justify-between gap-2">
                  {matchedFile ? (
                    <>
                      <span className="text-xs font-mono-tabular font-medium text-slate-800">
                        {matchedFile.rowCount.toLocaleString()} rows
                      </span>
                      <button
                        type="button"
                        onClick={() => removeFile(matchedFile.fileName)}
                        disabled={executing}
                        className="text-[11px] text-red-600 hover:text-red-700 font-medium whitespace-nowrap shrink-0"
                      >
                        Remove
                      </button>
                    </>
                  ) : (
                    <>
                      <input
                        ref={(el) => {
                          slotInputRefs.current[slot.key] = el;
                        }}
                        type="file"
                        accept=".csv,text/csv"
                        className="hidden"
                        onChange={(e) => {
                          mergeIncomingFiles(e.target.files);
                          e.target.value = '';
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => slotInputRefs.current[slot.key]?.click()}
                        disabled={executing}
                        className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap shrink-0"
                      >
                        + Upload {slot.fileName.split('_')[0]}
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {parsing && (
          <div className="flex items-center gap-2 text-xs text-slate-600 py-2">
            <Loader2 className="w-4 h-4 animate-spin text-blue-700" />
            <span>Parsing CSV files and resolving relational foreign keys...</span>
          </div>
        )}

        {parseError && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-800 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{parseError}</span>
          </div>
        )}
      </div>

      {/* Preview Before Writing */}
      {bundle && migrationPlan && (
        <>
          {/* Relational Linkage KPI Strip */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <div className="text-[11px] font-medium text-slate-500">Auto-Created Clients</div>
              <div className="text-xl font-semibold font-mono-tabular text-slate-900 mt-1">
                {bundle.clients.length.toLocaleString()}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {bundle.stats.autoCreatedClientsCount} new ·{' '}
                {bundle.clients.length - bundle.stats.autoCreatedClientsCount} existing
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <div className="text-[11px] font-medium text-slate-500">Contacts Linked</div>
              <div className="text-xl font-semibold font-mono-tabular text-slate-900 mt-1">
                {bundle.stats.contactsLinkedToClients.toLocaleString()}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {bundle.stats.contactsUnassignedClient} blank client_id (null)
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <div className="text-[11px] font-medium text-slate-500">Experience Linked</div>
              <div className="text-xl font-semibold font-mono-tabular text-slate-900 mt-1">
                {bundle.stats.experienceLinked.toLocaleString()}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                of {bundle.stats.experienceRows.toLocaleString()} rows
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <div className="text-[11px] font-medium text-slate-500">Education Linked</div>
              <div className="text-xl font-semibold font-mono-tabular text-slate-900 mt-1">
                {bundle.stats.educationLinked.toLocaleString()}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                of {bundle.stats.educationRows.toLocaleString()} rows
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-3.5">
              <div className="text-[11px] font-medium text-slate-500">Notes Multi-FK Linked</div>
              <div className="text-xl font-semibold font-mono-tabular text-slate-900 mt-1">
                {bundle.stats.notesLinked.toLocaleString()}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                of {bundle.stats.noteRows.toLocaleString()} rows
              </div>
            </div>

            <div
              className={`border rounded-lg p-3.5 ${
                bundle.orphanRows.length > 0
                  ? 'bg-amber-50/70 border-amber-300'
                  : 'bg-white border-slate-200'
              }`}
            >
              <div className="text-[11px] font-medium text-slate-600">Unlinked Orphan Rows</div>
              <div className="text-xl font-semibold font-mono-tabular text-slate-900 mt-1">
                {bundle.orphanRows.length.toLocaleString()}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">Excluded from DB write</div>
            </div>
          </div>

          {/* Batch Plan Table + Commit Action Bar */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Normalized Table Write Plan ({migrationPlan.totalOps.toLocaleString()} total operations)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Parent-first execution order: clients → client_contacts → candidates → candidate_experience → candidate_education → notes.
                  {bundle.stats.approvalConsolidatedCount > 0 &&
                    ` Consolidated typo approval columns on ${bundle.stats.approvalConsolidatedCount} candidate rows.`}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <select
                  value={strategy}
                  disabled={executing}
                  onChange={(e) => setStrategy(e.target.value as RelationalConflictStrategy)}
                  className="text-xs border border-slate-300 rounded-md px-2.5 py-2 bg-white text-slate-800"
                >
                  <option value="merge_upsert">Merge & Upsert Existing IDs</option>
                  <option value="skip_existing">Skip Existing IDs (Create New Only)</option>
                </select>

                <button
                  type="button"
                  onClick={() => void handleCommitBatch()}
                  disabled={executing || migrationPlan.totalOps === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {executing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <GitBranch className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {executing
                      ? 'Writing Batches...'
                      : `Write ${migrationPlan.totalOps.toLocaleString()} Records to Firestore`}
                  </span>
                </button>
              </div>
            </div>

            {progress && (
              <div className="px-5 py-3 bg-blue-50/70 border-b border-blue-200 space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-blue-900">
                    Phase {progress.phaseIndex}/{progress.totalPhases}: {progress.phase}
                  </span>
                  <span className="font-mono-tabular text-blue-800 font-semibold">
                    {progress.completedOps}/{progress.totalOps} ({progress.percent}%)
                  </span>
                </div>
                <div className="w-full h-2 bg-blue-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-700 transition-all duration-200"
                    style={{ width: `${progress.percent}%` }}
                  />
                </div>
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                    <th className="py-2.5 px-5">Target Table / Collection</th>
                    <th className="py-2.5 px-4 text-right">Parsed Rows</th>
                    <th className="py-2.5 px-4 text-right">To Create</th>
                    <th className="py-2.5 px-4 text-right">To Update</th>
                    <th className="py-2.5 px-5 text-right">Skipped</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {migrationPlan.tables.map((row) => (
                    <tr key={row.table} className="hover:bg-slate-50/60">
                      <td className="py-2.5 px-5 font-mono-tabular font-semibold text-slate-800">
                        {row.label}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono-tabular text-slate-700">
                        {row.incoming.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono-tabular text-emerald-700 font-medium">
                        +{row.toCreate.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono-tabular text-blue-700 font-medium">
                        ~{row.toUpdate.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-5 text-right font-mono-tabular text-slate-500">
                        {row.toSkip.toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Post-Import Result Summary */}
          {result && (
            <div className="bg-emerald-50 border border-emerald-300 rounded-lg p-4 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-emerald-900 font-semibold text-sm">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                  <span>
                    Migration Batch Complete: {result.totalCreated.toLocaleString()} created,{' '}
                    {result.totalUpdated.toLocaleString()} updated, {result.totalSkipped.toLocaleString()} skipped
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onMigrationComplete}
                  className="inline-flex items-center gap-1 text-xs font-medium text-emerald-800 hover:text-emerald-950 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Refresh Workspace</span>
                </button>
              </div>
              {result.issues.length > 0 && (
                <div className="mt-2 bg-white/80 border border-emerald-200 rounded p-2.5 max-h-40 overflow-y-auto text-xs text-slate-700 space-y-1">
                  {result.issues.slice(0, 50).map((issue, idx) => (
                    <div key={idx} className="font-mono-tabular">
                      • {issue}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Auto-Created Clients from Contacts_001.csv 'Client ID' */}
          {bundle.autoCreatedClients.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-blue-700" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    Auto-Extracted Clients from Contacts_001.csv &apos;Client ID&apos; ({bundle.autoCreatedClients.length})
                  </h3>
                </div>
                <span className="text-xs text-slate-500">
                  Deterministic <code className="font-mono-tabular">client_id</code> assigned for idempotent upserts
                </span>
              </div>
              <div className="overflow-x-auto max-h-72 overflow-y-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                    <tr>
                      <th className="py-2 px-5">Company Name</th>
                      <th className="py-2 px-4">Deterministic client_id</th>
                      <th className="py-2 px-4">Status</th>
                      <th className="py-2 px-4 text-right">Linked Contacts</th>
                      <th className="py-2 px-5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {bundle.autoCreatedClients.map((cli) => (
                      <tr key={cli.id} className="hover:bg-slate-50/70">
                        <td className="py-2 px-5 font-medium text-slate-900">{cli.company_name}</td>
                        <td className="py-2 px-4 font-mono-tabular text-slate-600">{cli.id}</td>
                        <td className="py-2 px-4 text-slate-700">{cli.status}</td>
                        <td className="py-2 px-4 text-right font-mono-tabular text-slate-800">
                          {cli.linkedContactCount}
                        </td>
                        <td className="py-2 px-5 text-right text-slate-600">
                          {cli.alreadyExistsInDb ? 'Reuse existing' : 'Auto-create client'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Unlinked Orphan Rows Diagnostics */}
          {bundle.orphanRows.length > 0 && (
            <div className="bg-white border border-amber-300 rounded-lg overflow-hidden">
              <div className="px-5 py-3.5 bg-amber-50/70 border-b border-amber-200 flex items-center justify-between gap-4">
                <div className="flex items-center gap-2">
                  <Link2 className="w-4 h-4 text-amber-700" />
                  <h3 className="text-sm font-semibold text-amber-950">
                    Unlinked Orphan Rows ({bundle.orphanRows.length})
                  </h3>
                </div>
                <span className="text-xs text-amber-800">
                  Skipped cleanly to maintain database referential integrity
                </span>
              </div>
              <div className="overflow-x-auto max-h-72 overflow-y-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                    <tr>
                      <th className="py-2 px-5">Source CSV</th>
                      <th className="py-2 px-3">Row #</th>
                      <th className="py-2 px-4">Record ID</th>
                      <th className="py-2 px-4">Missing Foreign Key Ref</th>
                      <th className="py-2 px-5">Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {bundle.orphanRows.slice(0, showOrphanLimit).map((orp, idx) => (
                      <tr key={`${orp.sourceFile}_${orp.rowIndex}_${idx}`} className="hover:bg-amber-50/30">
                        <td className="py-2 px-5 font-medium text-slate-800">{orp.sourceFile}</td>
                        <td className="py-2 px-3 font-mono-tabular text-slate-600">{orp.rowIndex}</td>
                        <td className="py-2 px-4 font-mono-tabular text-slate-700">{orp.recordId}</td>
                        <td className="py-2 px-4 font-mono-tabular text-amber-800">{orp.rawReference}</td>
                        <td className="py-2 px-5 text-slate-600">{orp.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {bundle.orphanRows.length > showOrphanLimit && (
                <div className="px-5 py-2.5 bg-slate-50 border-t border-slate-200 text-right">
                  <button
                    type="button"
                    onClick={() => setShowOrphanLimit((n) => n + 50)}
                    className="text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap shrink-0"
                  >
                    Show more orphan rows ({bundle.orphanRows.length - showOrphanLimit} remaining)
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
};
