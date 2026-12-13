import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  HardDrive,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  apiFetch,
  downloadWithAuth,
  formatBytes,
  useDashboardData,
} from '../api';
import { type DashboardConfig, dashboardConfig } from '../config';
import { ActionMenu } from '../components/ActionMenu';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DataTable } from '../components/DataTable';
import { PageCard } from '../components/PageCard';
import { SlideOver } from '../components/SlideOver';

interface BackupRecord {
  id: string;
  userId: string;
  fileName: string;
  status: string;
  sizeBytes: number;
  recordCount: number;
  createdAt: number;
}

interface BackupImportPreview {
  importedRows: number;
  importedByTable?: Record<string, number>;
  skippedRows: Record<string, number>;
  skippedReasons: Record<string, Record<string, number>>;
  skippedDetails: Record<string, Array<{ row: number; reason: string }>>;
  skippedTables: string[];
  skippedFields: Record<string, string[]>;
}

const MAX_IMPORT_BYTES = 6_000_000;

export function Backups({
  token,
  onError,
  onToast,
  config = dashboardConfig,
}: {
  token: string;
  onError: (msg: string) => void;
  onToast?: (msg: string) => void;
  config?: DashboardConfig;
}) {
  const [creating, setCreating] = useState(false);
  const [confirmFile, setConfirmFile] = useState<string | null>(null);

  const [importOpen, setImportOpen] = useState(false);
  const [sourceServerFile, setSourceServerFile] = useState<string | null>(null);
  const [selectedFileName, setSelectedFileName] = useState('');
  const [rawContent, setRawContent] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [confirmImportOpen, setConfirmImportOpen] = useState(false);
  const [preview, setPreview] = useState<BackupImportPreview | null>(null);
  const [importError, setImportError] = useState('');

  const [{ backups }, load] = useDashboardData<{ backups: BackupRecord[] }>(
    '/api/backups',
    token,
    { backups: [] },
    'Failed to load backups',
    onError,
  );

  const resetImportState = () => {
    setSourceServerFile(null);
    setSelectedFileName('');
    setRawContent(null);
    setPreview(null);
    setImportError('');
    setPreviewing(false);
    setImporting(false);
    setConfirmImportOpen(false);
  };

  const openUploadImport = () => {
    resetImportState();
    setImportOpen(true);
  };

  const runPreviewRequest = async (opts: {
    serverFile?: string;
    jsonText?: string;
  }) => {
    setPreviewing(true);
    setImportError('');
    setPreview(null);
    try {
      const path = opts.serverFile
        ? `/api/backups/import?file=${encodeURIComponent(opts.serverFile)}&preview=1`
        : '/api/backups/import?preview=1';
      const data = await apiFetch<BackupImportPreview>(path, token, {
        method: 'POST',
        ...(opts.jsonText !== undefined
          ? {
              headers: { 'Content-Type': 'application/json' },
              body: opts.jsonText,
            }
          : {}),
      });
      setPreview(data);
    } catch (e: any) {
      setImportError(e?.message || 'Failed to preview backup');
    } finally {
      setPreviewing(false);
    }
  };

  const openRestoreServerBackup = (fileName: string) => {
    resetImportState();
    setSourceServerFile(fileName);
    setSelectedFileName(fileName);
    setImportOpen(true);
    void runPreviewRequest({ serverFile: fileName });
  };

  const handleFileChange = async (file: File | null) => {
    setSourceServerFile(null);
    setPreview(null);
    setRawContent(null);
    setImportError('');
    if (!file) {
      setSelectedFileName('');
      return;
    }
    setSelectedFileName(file.name);
    if (file.size > MAX_IMPORT_BYTES) {
      setImportError("Backup exceeds the server's 6 MB request limit.");
      return;
    }
    try {
      const text = await file.text();
      setRawContent(text);
      await runPreviewRequest({ jsonText: text });
    } catch (e: any) {
      setRawContent(null);
      setImportError(e?.message || 'Could not read backup file.');
    }
  };

  const executeImport = async () => {
    if (!sourceServerFile && !rawContent) return;
    setImporting(true);
    setImportError('');
    try {
      const path = sourceServerFile
        ? `/api/backups/import?file=${encodeURIComponent(sourceServerFile)}`
        : '/api/backups/import';
      const res = await apiFetch<BackupImportPreview>(path, token, {
        method: 'POST',
        ...(!sourceServerFile && rawContent !== null
          ? {
              headers: { 'Content-Type': 'application/json' },
              body: rawContent,
            }
          : {}),
      });
      setConfirmImportOpen(false);
      setImportOpen(false);
      resetImportState();
      onToast?.(
        `Imported ${res.importedRows.toLocaleString()} row${res.importedRows === 1 ? '' : 's'}`,
      );
      await load();
    } catch (e: any) {
      setConfirmImportOpen(false);
      setImportError(e?.message || 'Backup import failed');
    } finally {
      setImporting(false);
    }
  };

  const createBackup = async () => {
    setCreating(true);
    try {
      await apiFetch('/api/backups', token, { method: 'POST' });
      onToast?.('Backup created');
      await load();
    } catch (e: any) {
      onError(e?.message || 'Backup failed');
    } finally {
      setCreating(false);
    }
  };

  const downloadBackup = async (fileName: string) => {
    try {
      await downloadWithAuth(
        `/api/backups?file=${encodeURIComponent(fileName)}`,
        token,
        fileName,
      );
    } catch (e: any) {
      onError(e?.message || 'Download failed');
    }
  };

  const deleteBackup = async (fileName: string) => {
    try {
      await apiFetch(
        `/api/backups?file=${encodeURIComponent(fileName)}`,
        token,
        {
          method: 'DELETE',
        },
      );
      onToast?.('Backup deleted');
      await load();
    } catch (e: any) {
      onError(e?.message || 'Delete failed');
    }
  };

  const totalSkippedRows = preview
    ? Object.values(preview.skippedRows).reduce((sum, n) => sum + n, 0)
    : 0;
  const importedTableEntries = Object.entries(preview?.importedByTable ?? {});
  const hasWarnings = Boolean(
    preview &&
      (totalSkippedRows > 0 ||
        preview.skippedTables.length > 0 ||
        Object.keys(preview.skippedFields).length > 0),
  );

  return (
    <PageCard
      title={`Database Backups (${backups.length})`}
      subtitle="Exported JSON snapshots of all schema tables"
      icon={<HardDrive size={16} />}
      actions={
        <div className="flex items-center gap-2">
          {config.enableBackupImport && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={openUploadImport}
            >
              <Upload size={14} /> Import Backup
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={creating}
            onClick={createBackup}
          >
            <Plus size={14} /> {creating ? 'Creating...' : 'Create Backup'}
          </button>
        </div>
      }
    >
      <DataTable
        rows={backups}
        rowKey={(b) => b.id}
        defaultPageSize={10}
        emptyTitle="No backups created yet"
        emptyDescription={
          config.enableBackupImport
            ? 'Click Create Backup to export a full JSON snapshot, or Import Backup to merge an existing JSON backup.'
            : 'Click Create Backup to export a full JSON snapshot of all schema tables.'
        }
        columns={[
          {
            key: 'fileName',
            header: 'File',
            render: (b) => (
              <span className="font-mono text-xs text-[#e6edf7]">
                {b.fileName}
              </span>
            ),
          },
          {
            key: 'records',
            header: 'Records',
            align: 'right',
            render: (b) => (
              <span className="tabular-nums">
                {b.recordCount.toLocaleString()}
              </span>
            ),
          },
          {
            key: 'size',
            header: 'Size',
            align: 'right',
            render: (b) => (
              <span className="font-mono text-xs text-[#8a9bb5]">
                {formatBytes(b.sizeBytes)}
              </span>
            ),
          },
          {
            key: 'status',
            header: 'Status',
            render: (b) => (
              <span className="inline-flex rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-300">
                {b.status}
              </span>
            ),
          },
          {
            key: 'created',
            header: 'Created',
            render: (b) => (
              <span className="font-mono text-xs text-[#8a9bb5]">
                {new Date(b.createdAt).toLocaleString()}
              </span>
            ),
          },
          {
            key: 'actions',
            header: '',
            align: 'right',
            render: (b) => (
              <ActionMenu
                items={[
                  {
                    label: 'Download',
                    icon: <Download size={13} />,
                    onClick: () => void downloadBackup(b.fileName),
                  },
                  ...(config.enableBackupImport
                    ? [
                        {
                          label: 'Restore',
                          icon: <RotateCcw size={13} />,
                          onClick: () => openRestoreServerBackup(b.fileName),
                        },
                      ]
                    : []),
                  ...(config.enableBackupDelete
                    ? [
                        {
                          label: 'Delete',
                          icon: <Trash2 size={13} />,
                          danger: true,
                          onClick: () => setConfirmFile(b.fileName),
                        },
                      ]
                    : []),
                ]}
              />
            ),
          },
        ]}
      />

      {config.enableBackupImport && (
        <>
          <SlideOver
            open={importOpen}
        title={sourceServerFile ? 'Restore Server Backup' : 'Import Backup'}
        subtitle={
          sourceServerFile ||
          'Validate and merge a JSON backup into the active database'
        }
        width={540}
        onClose={() => {
          if (!importing) {
            setImportOpen(false);
            resetImportState();
          }
        }}
        footer={
          <>
            <button
              type="button"
              className="btn"
              disabled={importing}
              onClick={() => {
                setImportOpen(false);
                resetImportState();
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={
                previewing ||
                importing ||
                !preview ||
                preview.importedRows === 0
              }
              onClick={() => setConfirmImportOpen(true)}
            >
              <Upload size={14} />{' '}
              {importing
                ? 'Importing...'
                : preview && preview.importedRows > 0
                  ? `Import ${preview.importedRows.toLocaleString()} Row${preview.importedRows === 1 ? '' : 's'}`
                  : 'Import Backup'}
            </button>
          </>
        }
      >
        <div className="rounded-xl border border-[#1f2b40] bg-[#111927] p-3.5 text-xs leading-relaxed text-[#8a9bb5]">
          Existing rows with matching IDs are updated atomically and appended to
          the sync changelog so connected devices receive the changes. Other
          rows remain unchanged. Unsupported fields and invalid rows are skipped
          and reported. Uploads are limited to 6 MB.
        </div>

        {sourceServerFile ? (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[#1f2b40] bg-[#111927] px-3.5 py-2.5 text-xs">
            <div className="min-w-0">
              <div className="text-[#8a9bb5]">Selected server archive</div>
              <div className="truncate font-mono text-[#e6edf7]">
                {sourceServerFile}
              </div>
            </div>
            <button
              type="button"
              className="btn btn-sm shrink-0"
              disabled={previewing || importing}
              onClick={resetImportState}
            >
              Upload file instead
            </button>
          </div>
        ) : (
          <label className="grid gap-1.5 text-xs">
            <span className="text-[#8a9bb5]">Backup JSON File (.json)</span>
            <input
              type="file"
              accept=".json,application/json"
              className="input"
              disabled={previewing || importing}
              onChange={(e) => void handleFileChange(e.target.files?.[0] ?? null)}
            />
          </label>
        )}

        {previewing && (
          <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-3.5 text-xs text-sky-200">
            Validating backup against server schema...
          </div>
        )}

        {importError && (
          <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs text-rose-200">
            <AlertTriangle size={16} className="mt-0.5 shrink-0 text-rose-400" />
            <span className="leading-relaxed">{importError}</span>
          </div>
        )}

        {preview && (
          <div className="grid gap-3">
            <div className="grid grid-cols-3 gap-2.5">
              <div className="rounded-xl border border-[#1f2b40] bg-[#111927] p-3">
                <div className="text-[11px] text-[#8a9bb5]">Ready Rows</div>
                <div className="mt-1 text-lg font-semibold tabular-nums text-emerald-300">
                  {preview.importedRows.toLocaleString()}
                </div>
              </div>
              <div className="rounded-xl border border-[#1f2b40] bg-[#111927] p-3">
                <div className="text-[11px] text-[#8a9bb5]">Tables</div>
                <div className="mt-1 text-lg font-semibold tabular-nums text-[#e6edf7]">
                  {importedTableEntries.length}
                </div>
              </div>
              <div className="rounded-xl border border-[#1f2b40] bg-[#111927] p-3">
                <div className="text-[11px] text-[#8a9bb5]">Skipped Rows</div>
                <div
                  className={`mt-1 text-lg font-semibold tabular-nums ${
                    totalSkippedRows > 0 ? 'text-amber-300' : 'text-[#8a9bb5]'
                  }`}
                >
                  {totalSkippedRows.toLocaleString()}
                </div>
              </div>
            </div>

            {importedTableEntries.length > 0 ? (
              <div className="rounded-xl border border-[#1f2b40] bg-[#111927] p-3.5">
                <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-emerald-300">
                  <CheckCircle2 size={14} /> Rows to merge by table
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {importedTableEntries.map(([table, count]) => (
                    <span
                      key={table}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#1f2b40] bg-[#0c121e] px-2 py-1 font-mono text-[11px] text-[#e6edf7]"
                    >
                      <span>{table}</span>
                      <span className="text-sky-400">
                        {count.toLocaleString()}
                      </span>
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-xs text-amber-200">
                No importable rows matched the active schema.
              </div>
            )}

            {hasWarnings && (
              <div className="grid gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-100">
                <div className="flex items-center gap-1.5 font-medium text-amber-300">
                  <AlertTriangle size={14} /> Skipped items during validation
                </div>
                {preview.skippedTables.length > 0 && (
                  <div>
                    <span className="text-amber-300/90">Unknown tables: </span>
                    <span className="font-mono">
                      {preview.skippedTables.join(', ')}
                    </span>
                  </div>
                )}
                {Object.keys(preview.skippedFields).length > 0 && (
                  <div className="grid gap-1">
                    <span className="text-amber-300/90">
                      Ignored unknown columns:
                    </span>
                    {Object.entries(preview.skippedFields).map(
                      ([table, cols]) => (
                        <div key={table} className="font-mono text-[11px]">
                          {table}: {cols.join(', ')}
                        </div>
                      ),
                    )}
                  </div>
                )}
                {Object.keys(preview.skippedReasons).length > 0 && (
                  <div className="grid gap-1">
                    <span className="text-amber-300/90">
                      Skipped rows by reason:
                    </span>
                    {Object.entries(preview.skippedReasons).map(
                      ([table, reasons]) =>
                        Object.entries(reasons).map(([reason, count]) => (
                          <div
                            key={`${table}:${reason}`}
                            className="font-mono text-[11px]"
                          >
                            {table} ({count}): {reason}
                          </div>
                        )),
                    )}
                  </div>
                )}
              </div>
            )}

            <details className="rounded-xl border border-[#1f2b40] bg-[#111927] px-3.5 py-2.5 text-xs">
              <summary className="cursor-pointer select-none text-[#8a9bb5] hover:text-[#e6edf7]">
                View raw validation report
              </summary>
              <pre className="code">{JSON.stringify(preview, null, 2)}</pre>
            </details>
          </div>
        )}
      </SlideOver>

          <ConfirmDialog
            open={confirmImportOpen}
            title="Merge Backup into Database"
            confirmLabel="Import & Merge"
            loading={importing}
            description={`Merge ${preview?.importedRows.toLocaleString() ?? 0} row(s) from "${selectedFileName || 'backup'}" into the server database? Matching record IDs will be overwritten.`}
            onCancel={() => setConfirmImportOpen(false)}
            onConfirm={executeImport}
          />
        </>
      )}

      {config.enableBackupDelete && (
        <ConfirmDialog
          open={confirmFile !== null}
          title="Delete Backup"
          description={`Permanently delete backup "${confirmFile}" from disk and database?`}
          onCancel={() => setConfirmFile(null)}
          onConfirm={async () => {
            if (confirmFile) await deleteBackup(confirmFile);
            setConfirmFile(null);
          }}
        />
      )}
    </PageCard>
  );
}
