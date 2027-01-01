import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, RefreshCw, Sparkles, Upload } from 'lucide-react';
import { CheckerV2Panel } from './CheckerV2Panel';
import { RaikaImportCard } from './RaikaImportCard';
import { FnggImportCard } from './FnggImportCard';
import { LockerCardGenerator } from './LockerCardGenerator';
import { AppleCheckerView } from './AppleCheckerView';
import { AppleSegmentedControl } from './AppleUiPrimitives';

interface CacheStats {
  metadataCached: boolean;
  metadataCount: number;
  releasedCount?: number;
  unreleasedExcluded?: number;
  iconFilesCached: number;
  fetchedAt: string | null;
}

interface LockerRenderSummary {
  displayName: string;
  totalItems: number;
  displayedItems: number;
  totalValueVbucks: number;
  width: number;
  height: number;
  bytes: number;
  filename: string;
  elapsedMs: number;
  counts: {
    outfits: number;
    backBlings: number;
    pickaxes: number;
    gliders: number;
    emotes: number;
    wraps: number;
    kicks?: number;
    vehicles?: number;
    jamTracks?: number;
    exclusives: number;
  };
}

interface StwRenderSummary {
  displayName: string;
  totalItems: number;
  displayedItems: number;
  width: number;
  height: number;
  bytes: number;
  filename: string;
  elapsedMs: number;
}

interface LockerCheckerPanelProps {
  defaultMode?: 'br' | 'stw';
  hideStwMaxPanel?: boolean;
  refreshKey?: string | number;
}

type CheckerSectionTab = 'overview' | 'generator' | 'collage' | 'accounts';

export function LockerCheckerPanel({ defaultMode = 'br', refreshKey }: LockerCheckerPanelProps) {
  const [sectionTab, setSectionTab] = useState<CheckerSectionTab>('overview');
  const [mode, setMode] = useState<'br' | 'stw'>(defaultMode);

  // Collage state
  const [theme, setTheme] = useState<'ak47' | 'fortnite_gg'>('ak47');
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [copiedNotice, setCopiedNotice] = useState(false);

  const [source, setSource] = useState<'account' | 'fortnite_gg' | 'athena_json'>('account');
  const [target, setTarget] = useState('');
  const [athenaText, setAthenaText] = useState('');
  const [category, setCategory] = useState('all');
  const [season, setSeason] = useState('all');
  const [sort, setSort] = useState('rarity');
  const [exclusivesOnly, setExclusivesOnly] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [warming, setWarming] = useState(false);
  const [summary, setSummary] = useState<LockerRenderSummary | null>(null);
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);

  const [stwCategory, setStwCategory] = useState('all');
  const [stwSort, setStwSort] = useState<'rarity' | 'tier' | 'alphabetical' | 'subtype'>('rarity');
  const [stwFoundersOnly, setStwFoundersOnly] = useState(false);
  const [stwRendering, setStwRendering] = useState(false);
  const [stwSummary, setStwSummary] = useState<StwRenderSummary | null>(null);
  const [stwImageDataUrl, setStwImageDataUrl] = useState<string | null>(null);

  const fetchCacheStatus = async () => {
    try {
      const resp = await fetch('/api/locker/cache-status');
      if (resp.ok) {
        const json = (await resp.json()) as { cache?: CacheStats };
        if (json.cache) setCacheStats(json.cache);
      }
    } catch {
      // Best-effort status check
    }
  };

  useEffect(() => {
    void fetchCacheStatus();
  }, []);

  const [exportingFngg, setExportingFngg] = useState(false);
  const handleExportFngg = async () => {
    setExportingFngg(true);
    setError(null);
    try {
      const resp = await fetch('/api/project/accounts/current/fngg-link');
      const data = (await resp.json()) as { ok?: boolean; url?: string; error?: string };
      if (resp.ok && data.url) {
        window.open(data.url, '_blank', 'noopener,noreferrer');
      } else {
        setError(data.error || 'Failed to generate Fortnite.gg link.');
      }
    } catch {
      setError('Could not reach backend for Fortnite.gg link export.');
    } finally {
      setExportingFngg(false);
    }
  };

  const dataUrlToBlob = async (dataUrl: string): Promise<Blob> => {
    try {
      const resp = await fetch(dataUrl);
      if (resp.ok) return await resp.blob();
    } catch {
      // Fallback decode
    }
    const commaIdx = dataUrl.indexOf(',');
    const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: 'image/png' });
  };

  const activeDataUrl = mode === 'br' ? imageDataUrl : stwImageDataUrl;
  const activeFilename = mode === 'br' ? summary?.filename : stwSummary?.filename;

  const handleSaveImage = async () => {
    if (!activeDataUrl || !activeFilename) return;
    try {
      const blob = await dataUrlToBlob(activeDataUrl);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = activeFilename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2500);
    } catch {
      setError('Could not save image.');
    }
  };

  const handleCopyImage = async () => {
    if (!activeDataUrl) return;
    try {
      const blob = await dataUrlToBlob(activeDataUrl);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setCopiedNotice(true);
      setTimeout(() => setCopiedNotice(false), 2500);
    } catch {
      setError('Copy is not supported in this browser. Use Save PNG instead.');
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setAthenaText(reader.result);
        setSource('athena_json');
      }
    };
    reader.readAsText(file);
  };

  const handleWarmCache = async () => {
    setWarming(true);
    setError(null);
    try {
      const resp = await fetch('/api/locker/cache-warm', { method: 'POST' });
      const json = (await resp.json()) as { ok?: boolean; cache?: CacheStats; error?: string };
      if (!resp.ok || !json.ok) setError(json.error || 'Could not sync catalog.');
      else if (json.cache) setCacheStats(json.cache);
    } catch {
      setError('Could not reach server.');
    } finally {
      setWarming(false);
    }
  };

  const handleGenerate = async () => {
    setRendering(true);
    setError(null);
    try {
      const resp = await fetch('/api/locker/render', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source,
          target: source === 'fortnite_gg' ? target : undefined,
          athenaJson: source === 'athena_json' ? athenaText : undefined,
          theme,
          category,
          season,
          sort,
          exclusivesOnly,
          displayName: displayName.trim() || undefined,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        summary?: LockerRenderSummary;
        imageDataUrl?: string;
      };
      if (!resp.ok || !json.ok || !json.imageDataUrl || !json.summary) {
        setError(json.error || 'Could not create locker image.');
        return;
      }
      setSummary(json.summary);
      setImageDataUrl(json.imageDataUrl);
      void fetchCacheStatus();
    } catch {
      setError('Could not create locker image.');
    } finally {
      setRendering(false);
    }
  };

  const handleGenerateStw = async () => {
    setStwRendering(true);
    setError(null);
    try {
      const resp = await fetch('/api/stw/locker/render', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category: stwCategory,
          sort: stwSort,
          theme,
          foundersOnly: stwFoundersOnly,
          displayName: displayName.trim() || undefined,
        }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        summary?: StwRenderSummary;
        imageDataUrl?: string;
      };
      if (!resp.ok || !json.ok || !json.imageDataUrl || !json.summary) {
        setError(json.error || 'Could not create armory image.');
        return;
      }
      setStwSummary(json.summary);
      setStwImageDataUrl(json.imageDataUrl);
    } catch {
      setError('Could not create armory image.');
    } finally {
      setStwRendering(false);
    }
  };

  return (
    <div className="space-y-4 apple-fade-enter">
      {/* Sleek iOS Segmented Control */}
      <AppleSegmentedControl<CheckerSectionTab>
        value={sectionTab}
        onChange={setSectionTab}
        options={[
          { id: 'overview', label: 'Checker' },
          { id: 'generator', label: 'Locker Card Generator' },
          { id: 'collage', label: 'Image Studio' },
          { id: 'accounts', label: 'Settings → Connections' },
        ]}
      />

      {sectionTab === 'overview' ? (
        <AppleCheckerView scope={mode === 'stw' ? 'stw' : 'all'} refreshKey={refreshKey} />
      ) : null}

      {sectionTab === 'generator' ? <LockerCardGenerator /> : null}

      {sectionTab === 'accounts' ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-white/[0.08] bg-[#1C1C1E] px-4 py-3">
            <h2 className="text-[15px] font-semibold text-[#F5F5F7]">Settings → Connections</h2>
            <p className="mt-0.5 text-xs text-[#8E8E93]">
              Independent connector cards. Each syncs through ProjectR-Backend only and never shares data with the Locker Card Generator.
            </p>
          </div>
          <RaikaImportCard />
          <FnggImportCard />
          <CheckerV2Panel initialView={mode === 'stw' ? 'stw' : 'summary'} />
        </div>
      ) : null}

      {sectionTab === 'collage' ? (
        <div className="rounded-2xl bg-[#1C1C1E] border border-white/[0.08] p-4 sm:p-5 space-y-5 shadow-[0_2px_12px_rgba(0,0,0,0.24)] apple-fade-enter">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-[#F5F5F7]">
                {mode === 'br' ? 'Locker Image Studio' : 'Armory Image Studio'}
              </h2>
              <p className="mt-0.5 text-[13px] text-[#8E8E93]">
                Create a high-resolution shareable image of your collection.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={exportingFngg}
                onClick={handleExportFngg}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0A84FF] hover:bg-[#2E96FF] text-white text-[13px] font-medium transition-colors disabled:opacity-50"
              >
                <Upload className="w-4 h-4" />
                {exportingFngg ? 'Exporting...' : 'Export to Fortnite.gg'}
              </button>
              <div className="w-full sm:w-[220px] shrink-0">
                <AppleSegmentedControl<'br' | 'stw'>
                  size="sm"
                  value={mode}
                  onChange={(next) => {
                    setMode(next);
                    setError(null);
                  }}
                  options={[
                    { id: 'br', label: 'Locker' },
                    { id: 'stw', label: 'Save the World' },
                  ]}
                />
              </div>
            </div>
          </div>

          {/* Apple Settings-Style Grouped Controls */}
          <div className="rounded-2xl bg-[#2C2C2E]/60 border border-white/[0.06] divide-y divide-white/[0.07] text-[13px]">
            {mode === 'br' ? (
              <>
                <label className="flex items-center justify-between gap-4 px-4 py-3">
                  <span className="text-[#F5F5F7]">Source</span>
                  <select
                    value={source}
                    onChange={(e) => setSource(e.target.value as 'account' | 'fortnite_gg' | 'athena_json')}
                    className="bg-transparent text-right text-[#8E8E93] focus:text-[#F5F5F7] focus:outline-none cursor-pointer"
                  >
                    <option value="account">My Locker</option>
                    <option value="fortnite_gg">Fortnite.gg Link</option>
                    <option value="athena_json">Upload JSON</option>
                  </select>
                </label>

                <label className="flex items-center justify-between gap-4 px-4 py-3">
                  <span className="text-[#F5F5F7]">Category</span>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="bg-transparent text-right text-[#8E8E93] focus:text-[#F5F5F7] focus:outline-none cursor-pointer"
                  >
                    <option value="all">All Types</option>
                    <option value="outfits">Outfits</option>
                    <option value="back_blings">Back Blings</option>
                    <option value="pickaxes">Pickaxes</option>
                    <option value="gliders">Gliders</option>
                    <option value="emotes">Emotes</option>
                    <option value="wraps">Wraps</option>
                    <option value="kicks">Kicks</option>
                    <option value="vehicles">Cars</option>
                    <option value="jam_tracks">Jam Tracks</option>
                    <option value="lego">LEGO</option>
                    <option value="banners">Banners</option>
                    <option value="exclusives">Exclusives</option>
                  </select>
                </label>

                <label className="flex items-center justify-between gap-4 px-4 py-3">
                  <span className="text-[#F5F5F7]">Season</span>
                  <select
                    value={season}
                    onChange={(e) => setSeason(e.target.value)}
                    className="bg-transparent text-right text-[#8E8E93] focus:text-[#F5F5F7] focus:outline-none cursor-pointer"
                  >
                    <option value="all">All Seasons</option>
                    <option value="ch1">Chapter 1</option>
                    <option value="ch2">Chapter 2</option>
                    <option value="ch3">Chapter 3</option>
                    <option value="ch4">Chapter 4</option>
                    <option value="ch5">Chapter 5</option>
                    <option value="ch6">Chapter 6</option>
                    <option value="ch7">Chapter 7</option>
                    <option value="ch8">Chapter 8</option>
                  </select>
                </label>

                <label className="flex items-center justify-between gap-4 px-4 py-3">
                  <span className="text-[#F5F5F7]">Sort By</span>
                  <select
                    value={sort}
                    onChange={(e) => setSort(e.target.value)}
                    className="bg-transparent text-right text-[#8E8E93] focus:text-[#F5F5F7] focus:outline-none cursor-pointer"
                  >
                    <option value="rarity">Rarity</option>
                    <option value="price">V-Bucks Value</option>
                    <option value="season">Season</option>
                    <option value="alphabetical">Name</option>
                  </select>
                </label>

                <label className="flex items-center justify-between gap-4 px-4 py-3 cursor-pointer">
                  <span className="text-[#F5F5F7]">Exclusives Only</span>
                  <input
                    type="checkbox"
                    checked={exclusivesOnly}
                    onChange={(e) => setExclusivesOnly(e.target.checked)}
                    className="w-4 h-4 accent-[#0A84FF] cursor-pointer"
                  />
                </label>
              </>
            ) : (
              <>
                <label className="flex items-center justify-between gap-4 px-4 py-3">
                  <span className="text-[#F5F5F7]">Category</span>
                  <select
                    value={stwCategory}
                    onChange={(e) => setStwCategory(e.target.value)}
                    className="bg-transparent text-right text-[#8E8E93] focus:text-[#F5F5F7] focus:outline-none cursor-pointer"
                  >
                    <option value="all">All Types</option>
                    <option value="heroes">Heroes</option>
                    <option value="ranged">Ranged</option>
                    <option value="melee">Melee</option>
                    <option value="traps">Traps</option>
                    <option value="survivors">Survivors</option>
                    <option value="defenders">Defenders</option>
                    <option value="resources">Resources</option>
                    <option value="founders">Founder&apos;s</option>
                  </select>
                </label>

                <label className="flex items-center justify-between gap-4 px-4 py-3">
                  <span className="text-[#F5F5F7]">Sort By</span>
                  <select
                    value={stwSort}
                    onChange={(e) => setStwSort(e.target.value as 'rarity' | 'tier' | 'alphabetical' | 'subtype')}
                    className="bg-transparent text-right text-[#8E8E93] focus:text-[#F5F5F7] focus:outline-none cursor-pointer"
                  >
                    <option value="rarity">Rarity</option>
                    <option value="tier">Power Level</option>
                    <option value="subtype">Type</option>
                    <option value="alphabetical">Name</option>
                  </select>
                </label>

                <label className="flex items-center justify-between gap-4 px-4 py-3 cursor-pointer">
                  <span className="text-[#F5F5F7]">Founder&apos;s &amp; Mythic Only</span>
                  <input
                    type="checkbox"
                    checked={stwFoundersOnly}
                    onChange={(e) => setStwFoundersOnly(e.target.checked)}
                    className="w-4 h-4 accent-[#30D158] cursor-pointer"
                  />
                </label>
              </>
            )}

            <label className="flex items-center justify-between gap-4 px-4 py-3">
              <span className="text-[#F5F5F7]">Layout Style</span>
              <select
                value={theme}
                onChange={(e) => setTheme(e.target.value as 'ak47' | 'fortnite_gg')}
                className="bg-transparent text-right text-[#8E8E93] focus:text-[#F5F5F7] focus:outline-none cursor-pointer"
              >
                <option value="ak47">Classic Card</option>
                <option value="fortnite_gg">Clean Grid</option>
              </select>
            </label>

            <label className="flex items-center justify-between gap-4 px-4 py-3">
              <span className="text-[#F5F5F7]">Display Name</span>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Automatic"
                className="bg-transparent text-right text-[#F5F5F7] placeholder-[#636366] focus:outline-none"
              />
            </label>
          </div>

          {mode === 'br' && source === 'fortnite_gg' ? (
            <input
              type="text"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              placeholder="Paste Fortnite.gg link or ID…"
              className="w-full h-10 rounded-xl bg-[#2C2C2E]/60 border border-white/[0.08] px-3.5 text-[13px] text-[#F5F5F7] placeholder-[#8E8E93] focus:outline-none focus:border-[#0A84FF]"
            />
          ) : null}

          {mode === 'br' && source === 'athena_json' ? (
            <div className="space-y-2">
              <label className="inline-flex items-center gap-2 h-9 px-3.5 rounded-xl bg-[#2C2C2E] hover:bg-[#3A3A3C] text-[13px] font-medium text-[#F5F5F7] cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                Choose JSON File
                <input type="file" accept=".json,application/json" onChange={handleFileUpload} className="hidden" />
              </label>
              <textarea
                rows={3}
                value={athenaText}
                onChange={(e) => setAthenaText(e.target.value)}
                placeholder="Or paste your profile JSON here…"
                className="w-full rounded-xl bg-[#2C2C2E]/60 border border-white/[0.08] p-3 text-[12px] font-mono text-[#F5F5F7] placeholder-[#8E8E93] focus:outline-none focus:border-[#0A84FF]"
              />
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={mode === 'br' ? rendering : stwRendering}
              onClick={() => void (mode === 'br' ? handleGenerate() : handleGenerateStw())}
              className="h-10 px-5 rounded-xl bg-[#0A84FF] hover:bg-[#2E96FF] disabled:opacity-50 text-[13px] font-semibold text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              {(mode === 'br' ? rendering : stwRendering) ? 'Creating Image…' : 'Generate Image'}
            </button>

            <button
              type="button"
              disabled={warming}
              onClick={() => void handleWarmCache()}
              className="h-10 px-4 rounded-xl bg-[#2C2C2E] hover:bg-[#3A3A3C] text-[13px] font-medium text-[#F5F5F7] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${warming ? 'animate-spin' : ''}`} />
              Refresh Catalog
            </button>

            {cacheStats ? (
              <span className="text-[12px] tabular-nums text-[#8E8E93] ml-auto">
                {(cacheStats.releasedCount ?? cacheStats.metadataCount).toLocaleString()} items cached
              </span>
            ) : null}
          </div>

          {error ? (
            <div className="rounded-xl bg-[#FF453A]/15 border border-[#FF453A]/30 px-3.5 py-2.5 text-[13px] text-[#FF453A]">
              {error}
            </div>
          ) : null}

          {activeDataUrl ? (
            <div className="space-y-3 pt-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[12px] tabular-nums text-[#8E8E93]">
                  {mode === 'br' && summary
                    ? `${summary.displayedItems.toLocaleString()} items · ${summary.width}×${summary.height}`
                    : mode === 'stw' && stwSummary
                      ? `${stwSummary.displayedItems.toLocaleString()} items · ${stwSummary.width}×${stwSummary.height}`
                      : ''}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyImage()}
                    className="h-9 px-3.5 rounded-xl bg-[#2C2C2E] hover:bg-[#3A3A3C] text-[13px] font-medium text-[#F5F5F7] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedNotice ? <Check className="w-3.5 h-3.5 text-[#30D158]" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedNotice ? 'Copied' : 'Copy'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveImage()}
                    className="h-9 px-3.5 rounded-xl bg-[#F5F5F7] hover:bg-white text-[13px] font-semibold text-[#0B0B0D] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {savedNotice ? <Check className="w-3.5 h-3.5 text-[#30D158]" /> : <Download className="w-3.5 h-3.5" />}
                    {savedNotice ? 'Saved' : 'Save PNG'}
                  </button>
                </div>
              </div>

              <div className="rounded-2xl overflow-hidden bg-[#0B0B0D] border border-white/[0.08] max-h-[620px] overflow-y-auto">
                <img
                  src={activeDataUrl}
                  alt="Generated Collection Image"
                  className="w-full h-auto block"
                />
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
