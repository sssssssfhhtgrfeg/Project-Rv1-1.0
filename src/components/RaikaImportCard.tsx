import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Download,
  FileJson,
  Image as ImageIcon,
  Link2,
  Loader2,
  RefreshCw,
  Upload,
} from 'lucide-react';

interface RaikaServerStatus {
  ok?: boolean;
  apiKeyConfigured?: boolean;
  backendReachable?: boolean;
  baseUrl?: string;
  checkEndpoint?: string;
  authHeader?: string;
  message?: string;
  error?: string;
}

interface RaikaImportResult {
  account_id: string;
  source_used: string;
  imported_count: number;
  duplicate_count: number;
  skipped_incompatible_count: number;
  profile_revision: number;
  category_breakdown: Record<string, number>;
  images?: Record<string, string>;
}

interface RaikaPendingAuth {
  status?: string;
  raika_status?: string;
  check_id?: string;
  auth_url?: string | null;
  auth_expires_at?: string | null;
  message?: string;
  error?: string;
}

interface RaikaImportCardProps {
  onImported?: () => void | Promise<void>;
  className?: string;
}

const RAIKA_MAX_JSON_BYTES = 10 * 1024 * 1024;
const BUILD_OPTIONS = ['14.60', '17.50', '20.40', '24.40', '27.00', '31.40', '33.00', '40.00', '44.10'];
const RAIKA_IMAGE_CATEGORIES = [
  'outfit', 'mythic', 'all_items', 'pickaxe', 'backpack', 'glider', 'emote',
  'wrap', 'old_skins', 'shoes', 'emoji', 'spray', 'bannertoken', 'vehicle_body',
];
const RAIKA_IMAGE_STYLES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 15];
const RAIKA_IMAGE_FORMATS = ['png', 'jpeg'];
const RAIKA_IMAGE_RATIOS = ['1:1', '4:3', '3:4', '16:9', '9:16'];

export const RaikaImportCard: React.FC<RaikaImportCardProps> = ({ onImported, className }) => {
  const [tab, setTab] = useState<'api' | 'json'>('api');
  const [status, setStatus] = useState<RaikaServerStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);

  const [query, setQuery] = useState('');
  const [imageCategories, setImageCategories] = useState<string[]>(['outfit', 'all_items']);
  const [imageStyle, setImageStyle] = useState(11);
  const [imageFormat, setImageFormat] = useState('png');
  const [imageRatio, setImageRatio] = useState('1:1');

  const [jsonPayload, setJsonPayload] = useState<unknown | null>(null);
  const [jsonName, setJsonName] = useState('');
  const [jsonSize, setJsonSize] = useState(0);
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [overwrite, setOverwrite] = useState(false);
  const [build, setBuild] = useState('14.60');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RaikaImportResult | null>(null);
  const [pending, setPending] = useState<RaikaPendingAuth | null>(null);

  const loadStatus = useCallback(async () => {
    setStatusLoading(true);
    try {
      const resp = await fetch('/api/vault/raika/status');
      const data = (await resp.json().catch(() => ({}))) as RaikaServerStatus;
      if (!resp.ok) {
        setStatus({
          ok: false,
          apiKeyConfigured: false,
          backendReachable: false,
          error: data.error || `Could not check Raika status (HTTP ${resp.status}).`,
        });
        return;
      }
      setStatus(data);
    } catch (err) {
      setStatus({
        ok: false,
        apiKeyConfigured: false,
        backendReachable: false,
        error: err instanceof Error ? err.message : 'Could not check Raika status.',
      });
    } finally {
      setStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const apiKeyActive = status?.apiKeyConfigured === true;

  const clearFeedback = () => {
    setError(null);
    setResult(null);
    setPending(null);
  };

  const acceptJsonFile = (file: File) => {
    clearFeedback();
    setJsonError(null);
    if (!file.name.toLowerCase().endsWith('.json')) {
      setJsonError('Only Raika .json files are accepted.');
      setJsonPayload(null);
      setJsonName('');
      setJsonSize(0);
      return;
    }
    if (file.size > RAIKA_MAX_JSON_BYTES) {
      setJsonError('Raika JSON files must be 10 MB or smaller.');
      setJsonPayload(null);
      setJsonName('');
      setJsonSize(0);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result ?? ''));
        setJsonPayload(parsed);
        setJsonName(file.name);
        setJsonSize(file.size);
      } catch {
        setJsonError('This file is not valid JSON.');
        setJsonPayload(null);
        setJsonName('');
        setJsonSize(0);
      }
    };
    reader.onerror = () => {
      setJsonError('Could not read the selected file.');
      setJsonPayload(null);
      setJsonName('');
      setJsonSize(0);
    };
    reader.readAsText(file);
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    const file = event.dataTransfer.files?.[0];
    if (file) acceptJsonFile(file);
  };

  const handleImport = async (overrideQuery?: string) => {
    clearFeedback();
    let source: Record<string, unknown>;
    if (tab === 'api') {
      if (!apiKeyActive) {
        setError('RAIKA_API_KEY is not configured on this server. Add it to .env or ProjectR.toml on the backend.');
        return;
      }
      const cleanQuery = (overrideQuery ?? query).trim();
      if (overrideQuery) setQuery(overrideQuery);
      if (cleanQuery && !cleanQuery.startsWith('chk_')) {
        setError(
          'Raika creates one-time Epic OAuth checks. Leave this field blank to start a new check, or paste a check ID starting with chk_.',
        );
        return;
      }
      source = {
        type: 'api_lookup',
        query: cleanQuery,
        authorization_code: null,
      };
    } else {
      if (jsonPayload === null) {
        setError(jsonError || 'Choose or drop a Raika .json file first.');
        return;
      }
      source = { type: 'raw_json', payload: jsonPayload };
    }

    setBusy(true);
    try {
      const resp = await fetch('/api/vault/raika/import', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source,
          overwrite,
          target_build: build,
          grant_variants: true,
          images: {
            categories: imageCategories.length ? imageCategories : ['outfit', 'all_items'],
            style: imageStyle,
            format: imageFormat,
            ratio: imageRatio,
          },
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
      if (resp.status === 202) {
        const pendingData = data as RaikaPendingAuth;
        setPending(pendingData);
        if (pendingData.check_id) {
          setTab('api');
          setQuery(pendingData.check_id);
        }
        return;
      }
      if (!resp.ok) {
        const message =
          typeof data.error === 'string' && data.error.trim()
            ? data.error
            : `Raika import failed (HTTP ${resp.status}).`;
        throw new Error(message);
      }
      setResult(data as unknown as RaikaImportResult);
      if (onImported) await onImported();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Raika import failed.');
    } finally {
      setBusy(false);
    }
  };

  const checkingExistingCheck = tab === 'api' && query.trim().startsWith('chk_');
  const categoryEntries = result
    ? Object.entries(result.category_breakdown || {}).sort((a, b) => a[0].localeCompare(b[0]))
    : [];
  const imageEntries = result
    ? Object.entries(result.images || {}).filter(([, url]) => /^https?:\/\//i.test(url))
    : [];
  const imageLabel = (name: string) =>
    name
      .replace(/[_-]+/g, ' ')
      .replace(/\b\w/g, (char) => char.toUpperCase());

  return (
    <div
      className={`rounded-xl border border-white/[0.08] bg-[#1C1C1E] p-5 space-y-4 ${
        className || ''
      }`}
    >
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Link2 className="w-4 h-4 text-[#0A84FF]" />
            <h2 className="text-sm font-semibold text-white">Raika Checker Sync</h2>
          </div>
          <p className="text-xs text-[#8E8E93]">
            Sync through the official Raika Checker API (api.raika.gg) or upload a Raika JSON /
            raw athena.json export. API sync starts a one-time Epic OAuth check: open the
            authorization link, then poll the check ID to import. New checks also ask Raika to
            generate locker PNG images, which appear with the import result. Applied atomically
            by ProjectR-Backend.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <a
            href="/api/vault/raika/export"
            download="raika-account.json"
            className="px-2.5 py-1 rounded-full bg-[#0A84FF]/15 border border-[#0A84FF]/30 text-[11px] text-[#64D2FF] hover:bg-[#0A84FF]/25 inline-flex items-center gap-1.5 font-medium"
          >
            <Download className="w-3 h-3" />
            Download Raika JSON
          </a>
          <span className="px-2.5 py-1 rounded-full bg-[#2C2C2E] text-[11px] text-[#AEAEB2]">
            Backend only · key never leaves server
          </span>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            setTab('api');
            clearFeedback();
          }}
          className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 ${
            tab === 'api'
              ? 'bg-[#0A84FF] text-white'
              : 'bg-[#2C2C2E] text-[#AEAEB2] hover:text-white'
          }`}
        >
          <Link2 className="w-3.5 h-3.5" />
          Raika API Sync
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('json');
            clearFeedback();
          }}
          className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 ${
            tab === 'json'
              ? 'bg-[#0A84FF] text-white'
              : 'bg-[#2C2C2E] text-[#AEAEB2] hover:text-white'
          }`}
        >
          <Upload className="w-3.5 h-3.5" />
          Upload Raika JSON
        </button>
      </div>

      {tab === 'api' ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-[#2C2C2E]/50 px-3 py-2">
            {statusLoading ? (
              <span className="text-[11px] text-[#AEAEB2] flex items-center gap-1.5">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Checking server RAIKA_API_KEY status...
              </span>
            ) : apiKeyActive ? (
              <span className="text-[11px] text-[#30D158] flex items-center gap-1.5">
                <Check className="w-3.5 h-3.5" />
                Server API key is active
                {status?.backendReachable === false ? ' (backend offline)' : ''}
              </span>
            ) : (
              <span className="text-[11px] text-[#FFD60A] flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5" />
                RAIKA_API_KEY is not configured on this server
              </span>
            )}
            <button
              type="button"
              onClick={() => void loadStatus()}
              disabled={statusLoading}
              className="text-[11px] text-[#0A84FF] hover:text-[#64D2FF] disabled:opacity-50 flex items-center gap-1"
            >
              <RefreshCw className={`w-3 h-3 ${statusLoading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#8E8E93]">
            <span>
              API: <code className="text-[#AEAEB2]">{status?.baseUrl || 'https://api.raika.gg'}</code>{' '}
              · <code className="text-[#AEAEB2]">{status?.checkEndpoint || '/v1/checks'}</code>
            </span>
            <span className="flex items-center gap-2">
              <a
                href="https://t.me/Raika_CheckBot"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#0A84FF] hover:text-[#64D2FF]"
              >
                @Raika_CheckBot
              </a>
              <span>·</span>
              <a
                href="https://api.raika.gg/docs"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#0A84FF] hover:text-[#64D2FF]"
              >
                API docs
              </a>
            </span>
          </div>
          {!statusLoading && !apiKeyActive ? (
            <p className="text-[11px] text-[#8E8E93]">
              API sync is disabled. Get an API key from{' '}
              <a
                href="https://t.me/Raika_CheckBot"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#0A84FF] hover:text-[#64D2FF]"
              >
                @Raika_CheckBot
              </a>{' '}
              on Telegram (Settings → API Key). Set{' '}
              <code className="text-[#AEAEB2]">RAIKA_API_KEY</code> in the backend{' '}
              <code className="text-[#AEAEB2]">.env</code> or{' '}
              <code className="text-[#AEAEB2]">ProjectR.toml</code>, then restart ProjectR-Backend.
              Or use Upload Raika JSON.
              {status?.error ? ` (${status.error})` : ''}
            </p>
          ) : null}
          <label className="space-y-1.5 block">
            <span className="text-[11px] font-medium text-[#AEAEB2]">
              Check ID — optional (leave blank to start a new check)
            </span>
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              disabled={!apiKeyActive || busy}
              placeholder="Leave blank to start a check, or paste chk_..."
              className="w-full rounded-lg border border-white/[0.08] bg-[#2C2C2E] px-3 py-2 text-xs text-white placeholder-[#636366] focus:outline-none focus:border-[#0A84FF] disabled:opacity-50"
            />
          </label>
          <div className="rounded-lg border border-[#0A84FF]/30 bg-[#0A84FF]/10 p-3 space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#F5F5F7]">
              <ImageIcon className="w-4 h-4 text-[#0A84FF]" />
              Raika Image Gen
            </div>
            <p className="text-[11px] text-[#AEAEB2]">
              Choose the locker images Raika generates for a new check. Results appear below with
              the import. Existing check IDs cannot add new images; leave Check ID blank to start
              a new image check. Up to 5 categories.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {RAIKA_IMAGE_CATEGORIES.map((category) => {
                const active = imageCategories.includes(category);
                return (
                  <button
                    key={category}
                    type="button"
                    disabled={busy || (!active && imageCategories.length >= 5)}
                    onClick={() =>
                      setImageCategories((current) =>
                        current.includes(category)
                          ? current.filter((c) => c !== category)
                          : current.length < 5
                            ? [...current, category]
                            : current,
                      )
                    }
                    className={`px-2 py-1 rounded-full text-[10px] font-medium border transition-colors disabled:opacity-40 ${
                      active
                        ? 'bg-[#0A84FF] border-[#0A84FF] text-white'
                        : 'bg-[#2C2C2E] border-white/[0.08] text-[#AEAEB2] hover:text-white'
                    }`}
                  >
                    {category}
                  </button>
                );
              })}
            </div>
            <div className="grid grid-cols-3 gap-2">
              <label className="space-y-1 block">
                <span className="text-[10px] font-medium text-[#AEAEB2]">Style</span>
                <select
                  value={imageStyle}
                  onChange={(e) => setImageStyle(Number(e.target.value))}
                  disabled={busy}
                  className="w-full rounded-md border border-white/[0.08] bg-[#2C2C2E] px-2 py-1.5 text-[11px] text-white"
                >
                  {RAIKA_IMAGE_STYLES.map((style) => (
                    <option key={style} value={style}>{style}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 block">
                <span className="text-[10px] font-medium text-[#AEAEB2]">Format</span>
                <select
                  value={imageFormat}
                  onChange={(e) => setImageFormat(e.target.value)}
                  disabled={busy}
                  className="w-full rounded-md border border-white/[0.08] bg-[#2C2C2E] px-2 py-1.5 text-[11px] text-white"
                >
                  {RAIKA_IMAGE_FORMATS.map((format) => (
                    <option key={format} value={format}>{format.toUpperCase()}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 block">
                <span className="text-[10px] font-medium text-[#AEAEB2]">Ratio</span>
                <select
                  value={imageRatio}
                  onChange={(e) => setImageRatio(e.target.value)}
                  disabled={busy}
                  className="w-full rounded-md border border-white/[0.08] bg-[#2C2C2E] px-2 py-1.5 text-[11px] text-white"
                >
                  {RAIKA_IMAGE_RATIOS.map((ratio) => (
                    <option key={ratio} value={ratio}>{ratio}</option>
                  ))}
                </select>
              </label>
            </div>
          </div>
          <p className="text-[11px] text-[#8E8E93]">
            Click <strong className="text-[#E5E5EA]">Start Raika Check</strong>, open the Epic
            authorization link in the returned card, and approve the check. Then click{' '}
            <strong className="text-[#E5E5EA]">Check Status &amp; Import</strong> to fetch the
            completed locker, import it, and show the Raika-generated images. Image checks use
            the Raika image quota.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          <div
            role="button"
            tabIndex={0}
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              setDragActive(false);
            }}
            onDrop={handleDrop}
            className={`rounded-xl border-2 border-dashed px-4 py-6 text-center cursor-pointer transition-colors ${
              dragActive
                ? 'border-[#0A84FF] bg-[#0A84FF]/10'
                : 'border-white/[0.14] bg-[#2C2C2E]/40 hover:border-[#0A84FF]/60'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) acceptJsonFile(file);
                e.currentTarget.value = '';
              }}
            />
            <div className="flex flex-col items-center gap-2">
              <FileJson className="w-6 h-6 text-[#0A84FF]" />
              {jsonName ? (
                <>
                  <p className="text-xs font-semibold text-white">{jsonName}</p>
                  <p className="text-[11px] text-[#8E8E93]">
                    {Math.max(1, Math.round(jsonSize / 1024))} KB · click or drop another .json
                    file to replace
                  </p>
                </>
              ) : (
                <>
                  <p className="text-xs font-medium text-[#F5F5F7]">
                    Drag and drop a Raika .json export here
                  </p>
                  <p className="text-[11px] text-[#8E8E93]">
                    or click to choose a file (max 10 MB)
                  </p>
                </>
              )}
            </div>
          </div>
          {jsonError ? (
            <p className="text-[11px] text-[#FF453A] flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5" />
              {jsonError}
            </p>
          ) : null}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <span className="text-[11px] font-medium text-[#AEAEB2]">Import mode</span>
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#2C2C2E] p-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => setOverwrite(false)}
              className={`px-2 py-1.5 rounded-md text-[11px] font-semibold transition-colors ${
                !overwrite ? 'bg-[#0A84FF] text-white' : 'text-[#AEAEB2] hover:text-white'
              }`}
            >
              Merge
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setOverwrite(true)}
              title="Replaces existing cosmetics while preserving CosmeticLocker loadouts and currency"
              className={`px-2 py-1.5 rounded-md text-[11px] font-semibold transition-colors ${
                overwrite ? 'bg-[#FF453A] text-white' : 'text-[#AEAEB2] hover:text-white'
              }`}
            >
              Replace
            </button>
          </div>
          <p className="text-[11px] text-[#8E8E93]">
            {overwrite
              ? 'Replace clears existing cosmetics but keeps CosmeticLocker loadouts and currency.'
              : 'Merge adds new items and skips duplicates.'}
          </p>
        </div>
        <label className="space-y-1.5 block">
          <span className="text-[11px] font-medium text-[#AEAEB2]">Target build</span>
          <select
            value={build}
            onChange={(e) => setBuild(e.target.value)}
            disabled={busy}
            className="w-full rounded-lg border border-white/[0.08] bg-[#2C2C2E] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#0A84FF] disabled:opacity-50"
          >
            {BUILD_OPTIONS.map((version) => (
              <option key={version} value={version}>
                {version}
              </option>
            ))}
          </select>
          <p className="text-[11px] text-[#8E8E93]">
            Builds below 28.00 skip Kicks (AthenaShoe) items.
          </p>
        </label>
      </div>

      <div className="flex items-center justify-end">
        <button
          type="button"
          onClick={() => void handleImport()}
          disabled={
            busy ||
            (tab === 'api' ? !apiKeyActive : jsonPayload === null)
          }
          className="px-4 py-2.5 rounded-xl bg-[#0A84FF] hover:bg-[#2E96FF] disabled:opacity-50 text-white text-xs font-semibold transition-colors flex items-center gap-2"
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
          {busy
            ? tab === 'api'
              ? checkingExistingCheck
                ? 'Checking...'
                : 'Starting...'
              : 'Importing...'
            : tab === 'api'
              ? checkingExistingCheck
                ? 'Check Status & Import'
                : 'Start Raika Check'
              : 'Import Raika JSON'}
        </button>
      </div>

      {error ? (
        <div className="rounded-lg border border-[#FF453A]/30 bg-[#FF453A]/10 px-3 py-2.5 text-xs text-[#FF6961] flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      ) : null}

      {pending ? (
        <div className="rounded-lg border border-[#FFD60A]/30 bg-[#FFD60A]/10 px-3 py-2.5 text-xs text-[#FFD60A] space-y-1.5">
          <div className="flex items-center gap-2 font-semibold">
            <AlertCircle className="w-4 h-4" />
            Epic authorization required
          </div>
          {pending.raika_status ? (
            <p>
              Status: <code className="text-white">{pending.raika_status}</code>
            </p>
          ) : null}
          {pending.check_id ? (
            <p>
              Check ID: <code className="text-white">{pending.check_id}</code>
            </p>
          ) : null}
          {pending.auth_expires_at ? (
            <p className="text-[11px] text-[#FFE066]">
              Authorization link expires: {pending.auth_expires_at}
            </p>
          ) : null}
          {pending.auth_url ? (
            <p>
              <a
                href={pending.auth_url}
                target="_blank"
                rel="noopener noreferrer"
                className="underline text-white break-all"
              >
                Open Epic authorization link
              </a>
            </p>
          ) : null}
          <p className="text-[11px] text-[#FFE066]">
            {pending.message ||
              'Open the authorization link and approve the check. When finished, click Check Status & Import.'}
          </p>
          {pending.check_id && apiKeyActive ? (
            <button
              type="button"
              onClick={() => void handleImport(pending.check_id)}
              disabled={busy}
              className="mt-1 px-3 py-1.5 rounded-lg bg-[#FFD60A] hover:bg-[#FFE066] disabled:opacity-50 text-black text-[11px] font-semibold inline-flex items-center gap-1.5"
            >
              {busy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              Check Status &amp; Import
            </button>
          ) : null}
        </div>
      ) : null}

      {result ? (
        <div className="rounded-lg border border-[#30D158]/30 bg-[#30D158]/10 px-3 py-3 text-xs text-[#F5F5F7] space-y-2">
          <div className="flex items-center gap-2 font-semibold text-[#30D158]">
            <Check className="w-4 h-4" />
            Raika import complete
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
                <span
                  key={category}
                  className="px-2 py-1 rounded-full bg-black/20 text-[10px] text-[#E5E5EA]"
                >
                  {category}: {count}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {imageEntries.length > 0 ? (
        <div className="space-y-2 rounded-lg border border-[#0A84FF]/30 bg-[#0A84FF]/10 p-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#F5F5F7]">
            <ImageIcon className="w-4 h-4 text-[#0A84FF]" />
            Raika generated images
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {imageEntries.map(([name, url]) => (
              <div key={name} className="overflow-hidden rounded-lg border border-white/[0.08] bg-black/30">
                <a href={url} target="_blank" rel="noopener noreferrer" className="block">
                  <img
                    src={url}
                    alt={`Raika ${imageLabel(name)} image`}
                    loading="lazy"
                    className="w-full h-auto bg-black/40"
                  />
                </a>
                <div className="flex items-center justify-between gap-2 px-2.5 py-2 text-[11px]">
                  <span className="text-[#AEAEB2]">{imageLabel(name)}</span>
                  <a
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[#0A84FF] hover:text-[#64D2FF] font-semibold"
                  >
                    Open full image
                  </a>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
};
