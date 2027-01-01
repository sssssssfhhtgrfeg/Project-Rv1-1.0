import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Download,
  FileJson,
  Link2,
  Loader2,
  RefreshCw,
  Upload,
} from 'lucide-react';

interface FnggImportResult {
  ok?: boolean;
  account_id: string;
  source_used: string;
  imported_count: number;
  duplicate_count: number;
  skipped_incompatible_count: number;
  profile_revision: number;
  category_breakdown: Record<string, number>;
}

interface FnggExportResult {
  account_id: string;
  fngg_ids: string[];
  cosmetic_count: number;
  shareable_json: Record<string, unknown>;
}

interface FnggImportCardProps {
  onImported?: () => void | Promise<void>;
  className?: string;
}

const FB_MAX_JSON_BYTES = 5 * 1024 * 1024;
const BUILD_OPTIONS = ['14.60', '17.50', '20.40', '24.40', '27.00', '31.40', '33.00', '40.00', '44.10'];

export const FnggImportCard: React.FC<FnggImportCardProps> = ({ onImported, className }) => {
  const [tab, setTab] = useState<'import' | 'export'>('import');
  const [sourceMode, setSourceMode] = useState<'url' | 'json'>('url');
  const [url, setUrl] = useState('');
  const [jsonPayload, setJsonPayload] = useState<unknown | null>(null);
  const [jsonName, setJsonName] = useState('');
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [overwrite, setOverwrite] = useState(false);
  const [build, setBuild] = useState('14.60');
  const [busy, setBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<FnggImportResult | null>(null);
  const [exportResult, setExportResult] = useState<FnggExportResult | null>(null);

  const clearFeedback = () => {
    setError(null);
    setResult(null);
    setExportResult(null);
  };

  const acceptJsonFile = (file: File) => {
    clearFeedback();
    setJsonError(null);
    if (!file.name.toLowerCase().endsWith('.json')) {
      setJsonError('Only Fortnite.GG .json files are accepted.');
      setJsonPayload(null);
      setJsonName('');
      return;
    }
    if (file.size > FB_MAX_JSON_BYTES) {
      setJsonError('Fortnite.GG JSON files must be 5 MB or smaller.');
      setJsonPayload(null);
      setJsonName('');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        setJsonPayload(JSON.parse(String(reader.result ?? '')));
        setJsonName(file.name);
        setJsonError(null);
      } catch {
        setJsonError('This file is not valid JSON.');
        setJsonPayload(null);
        setJsonName('');
      }
    };
    reader.onerror = () => {
      setJsonError('Could not read the selected file.');
      setJsonPayload(null);
      setJsonName('');
    };
    reader.readAsText(file);
  };

  const handleImport = async () => {
    clearFeedback();
    let source: Record<string, unknown>;
    if (sourceMode === 'url') {
      const clean = url.trim();
      if (!clean) {
        setError('Paste a Fortnite.GG locker URL first.');
        return;
      }
      source = { type: 'locker_url', url: clean };
    } else {
      if (jsonPayload === null) {
        setError(jsonError || 'Choose or drop a Fortnite.GG .json file first.');
        return;
      }
      source = { type: 'fngg_json', payload: jsonPayload };
    }
    setBusy(true);
    try {
      const resp = await fetch('/api/vault/fngg/import', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source,
          overwrite,
          target_build: build,
          grant_variants: true,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
      if (!resp.ok) {
        throw new Error(
          typeof data.error === 'string' && data.error.trim()
            ? data.error
            : `Fortnite.GG import failed (HTTP ${resp.status}).`,
        );
      }
      setResult(data as unknown as FnggImportResult);
      if (onImported) await onImported();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fortnite.GG import failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleExport = async () => {
    clearFeedback();
    setExportBusy(true);
    try {
      const resp = await fetch('/api/vault/fngg/export', { credentials: 'include' });
      const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
      if (!resp.ok) {
        throw new Error(
          typeof data.error === 'string' && data.error.trim()
            ? data.error
            : `Fortnite.GG export failed (HTTP ${resp.status}).`,
        );
      }
      setExportResult(data as unknown as FnggExportResult);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fortnite.GG export failed.');
    } finally {
      setExportBusy(false);
    }
  };

  const downloadJson = () => {
    if (!exportResult) return;
    const blob = new Blob([JSON.stringify(exportResult.shareable_json, null, 2)], {
      type: 'application/json',
    });
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = `fngg-export-${exportResult.account_id || 'locker'}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  };

  const categoryEntries = result
    ? Object.entries(result.category_breakdown || {}).sort((a, b) => a[0].localeCompare(b[0]))
    : [];

  return (
    <div
      className={`rounded-xl border border-white/[0.08] bg-[#1C1C1E] p-5 space-y-4 ${className || ''}`}
    >
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Link2 className="w-4 h-4 text-[#FF9F0A]" />
            <h2 className="text-sm font-semibold text-white">Fortnite.GG Locker Sync</h2>
          </div>
          <p className="text-xs text-[#8E8E93]">
            Import a Fortnite.GG locker share URL or JSON export, or export your Project R locker
            out as Fortnite.GG cosmetic IDs and shareable JSON. ProjectR-Backend handles all writes.
          </p>
        </div>
        <span className="px-2.5 py-1 rounded-full bg-[#2C2C2E] text-[11px] text-[#AEAEB2]">
          Separate connector · backend only
        </span>
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        <button
          type="button"
          onClick={() => {
            setTab('import');
            clearFeedback();
          }}
          className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 ${
            tab === 'import'
              ? 'bg-[#FF9F0A] text-black'
              : 'bg-[#2C2C2E] text-[#AEAEB2] hover:text-white'
          }`}
        >
          <Upload className="w-3.5 h-3.5" />
          Import from Fortnite.GG
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('export');
            clearFeedback();
          }}
          className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 ${
            tab === 'export'
              ? 'bg-[#FF9F0A] text-black'
              : 'bg-[#2C2C2E] text-[#AEAEB2] hover:text-white'
          }`}
        >
          <Download className="w-3.5 h-3.5" />
          Export to Fortnite.GG
        </button>
      </div>

      {tab === 'import' ? (
        <div className="space-y-3">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setSourceMode('url')}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-medium flex items-center gap-1.5 ${
                sourceMode === 'url'
                  ? 'bg-[#2C2C2E] text-white'
                  : 'bg-transparent text-[#8E8E93] hover:text-white'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" />
              Locker URL
            </button>
            <button
              type="button"
              onClick={() => setSourceMode('json')}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-medium flex items-center gap-1.5 ${
                sourceMode === 'json'
                  ? 'bg-[#2C2C2E] text-white'
                  : 'bg-transparent text-[#8E8E93] hover:text-white'
              }`}
            >
              <FileJson className="w-3.5 h-3.5" />
              JSON Dump
            </button>
          </div>

          {sourceMode === 'url' ? (
            <label className="space-y-1.5 block">
              <span className="text-[11px] font-medium text-[#AEAEB2]">Fortnite.GG locker URL</span>
              <input
                type="text"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                disabled={busy}
                placeholder="https://fortnite.gg/my-locker?items=..."
                className="w-full rounded-lg border border-white/[0.08] bg-[#2C2C2E] px-3 py-2 text-xs text-white placeholder-[#636366] focus:outline-none focus:border-[#FF9F0A] disabled:opacity-50"
              />
            </label>
          ) : (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                const file = e.dataTransfer.files?.[0];
                if (file) acceptJsonFile(file);
              }}
              className={`rounded-lg border border-dashed px-3 py-4 text-center space-y-2 ${
                dragActive
                  ? 'border-[#FF9F0A] bg-[#FF9F0A]/10'
                  : 'border-white/[0.14] bg-[#2C2C2E]/40'
              }`}
            >
              <FileJson className="w-5 h-5 mx-auto text-[#FF9F0A]" />
              <p className="text-xs text-[#AEAEB2]">
                Drop a Fortnite.GG JSON export here, or choose a file.
              </p>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) acceptJsonFile(file);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-3 py-1.5 rounded-lg bg-[#2C2C2E] hover:bg-[#3A3A3C] text-xs text-white"
              >
                Choose .json file
              </button>
              {jsonName ? (
                <p className="text-[11px] text-[#30D158]">Selected: {jsonName}</p>
              ) : null}
              {jsonError ? (
                <p className="text-[11px] text-[#FF453A] flex items-center justify-center gap-1">
                  <AlertCircle className="w-3.5 h-3.5" /> {jsonError}
                </p>
              ) : null}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1.5 block">
              <span className="text-[11px] font-medium text-[#AEAEB2]">Target build</span>
              <select
                value={build}
                onChange={(e) => setBuild(e.target.value)}
                disabled={busy}
                className="w-full rounded-lg border border-white/[0.08] bg-[#2C2C2E] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#FF9F0A] disabled:opacity-50"
              >
                {BUILD_OPTIONS.map((version) => (
                  <option key={version} value={version}>
                    {version}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 rounded-lg border border-white/[0.06] bg-[#2C2C2E]/50 px-3 py-2 self-end">
              <input
                type="checkbox"
                checked={overwrite}
                onChange={(e) => setOverwrite(e.target.checked)}
                disabled={busy}
                className="accent-[#FF9F0A]"
              />
              <span className="text-[11px] text-[#E5E5EA]">
                Replace existing cosmetics (keeps loadouts &amp; currency)
              </span>
            </label>
          </div>

          <button
            type="button"
            onClick={() => void handleImport()}
            disabled={busy}
            className="w-full sm:w-auto px-4 py-2 rounded-lg bg-[#FF9F0A] hover:bg-[#FFB340] disabled:opacity-50 text-black text-xs font-semibold inline-flex items-center justify-center gap-1.5"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
            {busy ? 'Importing...' : 'Import from Fortnite.GG'}
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-xs text-[#8E8E93]">
            Export your native Project R locker as Fortnite.GG cosmetic IDs, a shareable locker URL,
            and a downloadable JSON file.
          </p>
          <button
            type="button"
            onClick={() => void handleExport()}
            disabled={exportBusy}
            className="w-full sm:w-auto px-4 py-2 rounded-lg bg-[#FF9F0A] hover:bg-[#FFB340] disabled:opacity-50 text-black text-xs font-semibold inline-flex items-center justify-center gap-1.5"
          >
            {exportBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            {exportBusy ? 'Exporting...' : 'Export to Fortnite.GG'}
          </button>
        </div>
      )}

      {error ? (
        <div className="rounded-lg border border-[#FF453A]/30 bg-[#FF453A]/10 px-3 py-2.5 text-xs text-[#FF6961] flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      ) : null}

      {result ? (
        <div className="rounded-lg border border-[#30D158]/30 bg-[#30D158]/10 px-3 py-3 text-xs text-[#F5F5F7] space-y-2">
          <div className="flex items-center gap-2 font-semibold text-[#30D158]">
            <Check className="w-4 h-4" />
            Fortnite.GG import complete
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="rounded-md bg-black/20 px-2.5 py-1.5">
              <div className="text-[10px] text-[#AEAEB2]">Imported</div>
              <div className="text-sm font-semibold">{result.imported_count}</div>
            </div>
            <div className="rounded-md bg-black/20 px-2.5 py-1.5">
              <div className="text-[10px] text-[#AEAEB2]">Duplicates skipped</div>
              <div className="text-sm font-semibold">{result.duplicate_count}</div>
            </div>
            <div className="rounded-md bg-black/20 px-2.5 py-1.5">
              <div className="text-[10px] text-[#AEAEB2]">Incompatible skipped</div>
              <div className="text-sm font-semibold">{result.skipped_incompatible_count}</div>
            </div>
            <div className="rounded-md bg-black/20 px-2.5 py-1.5">
              <div className="text-[10px] text-[#AEAEB2]">New RVN</div>
              <div className="text-sm font-semibold">{result.profile_revision}</div>
            </div>
          </div>
          <div className="text-[11px] text-[#AEAEB2]">
            Account <code className="text-[#F5F5F7]">{result.account_id}</code> · source{' '}
            <code className="text-[#F5F5F7]">{result.source_used}</code>
          </div>
          {categoryEntries.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {categoryEntries.map(([category, count]) => (
                <span key={category} className="px-2 py-1 rounded-full bg-black/20 text-[10px] text-[#E5E5EA]">
                  {category}: {count}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {exportResult ? (
        <div className="rounded-lg border border-[#30D158]/30 bg-[#30D158]/10 px-3 py-3 text-xs text-[#F5F5F7] space-y-2">
          <div className="flex items-center gap-2 font-semibold text-[#30D158]">
            <Check className="w-4 h-4" />
            Fortnite.GG export complete
          </div>
          <div className="text-[11px] text-[#AEAEB2]">
            Account <code className="text-[#F5F5F7]">{exportResult.account_id}</code> ·{' '}
            <span className="text-[#F5F5F7] font-semibold">{exportResult.cosmetic_count}</span>{' '}
            cosmetics exported
          </div>
          <div className="rounded-md bg-black/20 px-2.5 py-2 text-[11px] text-[#E5E5EA] break-all max-h-28 overflow-y-auto font-mono">
            {exportResult.fngg_ids.length > 0 ? exportResult.fngg_ids.join(', ') : 'No mapped IDs'}
          </div>
          {typeof exportResult.shareable_json?.url === 'string' ? (
            <a
              href={String(exportResult.shareable_json.url)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[11px] text-[#FF9F0A] underline break-all"
            >
              Open Fortnite.GG locker link
            </a>
          ) : null}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={downloadJson}
              className="px-3 py-1.5 rounded-lg bg-[#2C2C2E] hover:bg-[#3A3A3C] text-xs text-white inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              Download .json
            </button>
            <button
              type="button"
              onClick={() => void handleExport()}
              className="px-3 py-1.5 rounded-lg bg-transparent text-[#AEAEB2] hover:text-white text-xs inline-flex items-center gap-1"
            >
              <RefreshCw className="w-3 h-3" />
              Refresh export
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
};
