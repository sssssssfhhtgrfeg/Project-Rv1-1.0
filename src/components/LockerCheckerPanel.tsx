import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, Image as ImageIcon, RefreshCw, Shield, Sparkles, Upload } from 'lucide-react';
import { StwMaxArmoryPanel } from './StwMaxArmoryPanel';

interface CacheStats {
  metadataCached: boolean;
  metadataCount: number;
  releasedCount?: number;
  unreleasedExcluded?: number;
  iconFilesCached: number;
  fetchedAt: string | null;
}

interface StwCacheStats {
  metadataCached: boolean;
  metadataCount: number;
  deduplicatedExcluded: number;
  iconFilesCached: number;
  fetchedAt: string | null;
}

interface AccountStatsSnapshot {
  buildVersion: string;
  progressionMode: string;
  vbucks: number;
  returnTickets: number;
  battlePassLevel: number;
  xp: number;
  wins: number;
  eliminations: number;
  matchesPlayed: number;
  stwPowerLevel: number;
  victoryCrowns?: number;
  rankedRank?: string;
  solidGoldPeelyPercent: number;
  scratched8BallPercent: number;
}

interface StwStatsSnapshot {
  stwPowerLevel: number;
  stwTwinePeaksUnlocked: boolean;
  stwMissionsCompleted: number;
  vbucks: number;
  buildVersion: string;
}

interface LockerRenderSummary {
  displayName: string;
  sourceLabel: string;
  accountLevel: number;
  battleStars: number;
  totalItems: number;
  displayedItems: number;
  unreleasedExcluded?: number;
  totalValueVbucks: number;
  counts: {
    outfits: number;
    backBlings: number;
    pickaxes: number;
    gliders: number;
    contrails?: number;
    emotes: number;
    sprays?: number;
    emoticons?: number;
    toys?: number;
    wraps: number;
    kicks?: number;
    sidekicks?: number;
    vehicles?: number;
    instruments?: number;
    auras?: number;
    jamTracks?: number;
    lego?: number;
    fallGuys?: number;
    sprites?: number;
    musicPacks?: number;
    loadingScreens?: number;
    banners?: number;
    extras?: number;
    exclusives: number;
  };
  width: number;
  height: number;
  bytes: number;
  mimeType: string;
  filename: string;
  elapsedMs: number;
  cacheHits: number;
  cacheMisses: number;
  seasonFilter?: string;
  warnings: string[];
}

interface StwRenderSummary {
  displayName: string;
  totalItems: number;
  displayedItems: number;
  deduplicatedExcluded: number;
  counts: {
    heroes: number;
    ranged: number;
    melee: number;
    traps: number;
    survivors: number;
    defenders: number;
    teamPerks: number;
    gadgets: number;
    ingredients: number;
    resources: number;
    ammo: number;
    llamas: number;
    founders: number;
  };
  width: number;
  height: number;
  bytes: number;
  mimeType: string;
  filename: string;
  elapsedMs: number;
  cacheHits: number;
  cacheMisses: number;
  warnings: string[];
}

interface LockerCheckerPanelProps {
  defaultMode?: 'br' | 'stw';
  hideStwMaxPanel?: boolean;
}

export function LockerCheckerPanel({ defaultMode = 'br', hideStwMaxPanel = false }: LockerCheckerPanelProps) {
  const [mode, setMode] = useState<'br' | 'stw'>(defaultMode);

  // Shared UI states
  const [theme, setTheme] = useState<'ak47' | 'fortnite_gg'>('ak47');
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [copiedNotice, setCopiedNotice] = useState(false);

  // BR Locker state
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
  const [accountStats, setAccountStats] = useState<AccountStatsSnapshot | null>(null);
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);

  // STW Armory state
  const [stwCategory, setStwCategory] = useState('all');
  const [stwSort, setStwSort] = useState<'rarity' | 'tier' | 'alphabetical' | 'subtype'>('rarity');
  const [stwFoundersOnly, setStwFoundersOnly] = useState(false);
  const [stwRendering, setStwRendering] = useState(false);
  const [stwWarming, setStwWarming] = useState(false);
  const [stwSummary, setStwSummary] = useState<StwRenderSummary | null>(null);
  const [stwStats, setStwStats] = useState<StwStatsSnapshot | null>(null);
  const [stwImageDataUrl, setStwImageDataUrl] = useState<string | null>(null);
  const [stwCacheStats, setStwCacheStats] = useState<StwCacheStats | null>(null);
  const [stwMaxing, setStwMaxing] = useState(false);
  const [stwMaxMessage, setStwMaxMessage] = useState<string | null>(null);

  const dataUrlToBlob = async (dataUrl: string): Promise<Blob> => {
    try {
      const resp = await fetch(dataUrl);
      if (resp.ok) return await resp.blob();
    } catch {
      // Fallback to manual base64 decode below
    }
    const commaIdx = dataUrl.indexOf(',');
    const header = commaIdx >= 0 ? dataUrl.slice(0, commaIdx) : '';
    const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
    const mimeMatch = header.match(/data:([^;]+)/i);
    const mime = mimeMatch ? mimeMatch[1] : 'image/png';
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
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
      setError('Failed to save PNG image.');
    }
  };

  const handleCopyImage = async () => {
    if (!activeDataUrl) return;
    try {
      const blob = await dataUrlToBlob(activeDataUrl);
      if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
        setError('Copy Image is not supported in this browser; use Save Image (PNG) instead.');
        return;
      }
      await navigator.clipboard.write([new ClipboardItem({ [blob.type || 'image/png']: blob })]);
      setCopiedNotice(true);
      setTimeout(() => setCopiedNotice(false), 2500);
    } catch {
      setError('Could not copy image to clipboard; use Save Image (PNG) instead.');
    }
  };

  const fetchCacheStatus = async () => {
    try {
      const resp = await fetch('/api/locker/cache-status');
      if (resp.ok) {
        const json = (await resp.json()) as { cache?: CacheStats };
        if (json.cache) setCacheStats(json.cache);
      }
    } catch {
      // Ignore transient errors
    }
  };

  const fetchStwCacheStatus = async () => {
    try {
      const resp = await fetch('/api/stw/locker/cache-status');
      if (resp.ok) {
        const json = (await resp.json()) as { cache?: StwCacheStats };
        if (json.cache) setStwCacheStats(json.cache);
      }
    } catch {
      // Ignore transient errors
    }
  };

  useEffect(() => {
    void fetchCacheStatus();
    void fetchStwCacheStatus();
  }, []);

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
      if (!resp.ok || !json.ok) {
        setError(json.error || 'Failed to refresh fortnite-api.com cache.');
      } else if (json.cache) {
        setCacheStats(json.cache);
      }
    } catch {
      setError('Could not reach backend cache endpoint.');
    } finally {
      setWarming(false);
    }
  };

  const handleWarmStwCache = async () => {
    setStwWarming(true);
    setError(null);
    try {
      const resp = await fetch('/api/stw/locker/cache-warm', { method: 'POST' });
      const json = (await resp.json()) as { ok?: boolean; cache?: StwCacheStats; error?: string };
      if (!resp.ok || !json.ok) {
        setError(json.error || 'Failed to refresh Save the World catalog.');
      } else if (json.cache) {
        setStwCacheStats(json.cache);
      }
    } catch {
      setError('Could not reach STW cache endpoint.');
    } finally {
      setStwWarming(false);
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
        accountStats?: AccountStatsSnapshot;
        imageDataUrl?: string;
      };
      if (!resp.ok || !json.ok || !json.imageDataUrl || !json.summary) {
        setError(json.error || `Failed to generate locker image (HTTP ${resp.status}).`);
        return;
      }
      setSummary(json.summary);
      setAccountStats(json.accountStats || null);
      setImageDataUrl(json.imageDataUrl);
      void fetchCacheStatus();
    } catch {
      setError('Could not reach /api/locker/render.');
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
        stwStats?: StwStatsSnapshot;
        imageDataUrl?: string;
      };
      if (!resp.ok || !json.ok || !json.imageDataUrl || !json.summary) {
        setError(json.error || `Failed to generate STW armory image (HTTP ${resp.status}).`);
        return;
      }
      setStwSummary(json.summary);
      setStwStats(json.stwStats || null);
      setStwImageDataUrl(json.imageDataUrl);
      void fetchStwCacheStatus();
    } catch {
      setError('Could not reach /api/stw/locker/render.');
    } finally {
      setStwRendering(false);
    }
  };

  const handleMaxStwSandbox = async () => {
    setStwMaxing(true);
    setError(null);
    setStwMaxMessage(null);
    try {
      const resp = await fetch('/api/stw/exclusives/max-sandbox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ includeModdedSandbox: true }),
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        powerLevel?: number;
        mythicsCount?: number;
        squadCount?: number;
        slottedSurvivors?: number;
        moddedSandboxCount?: number;
        totalGranted?: number;
      };
      if (!resp.ok || !json.ok) {
        setError(json.error || `Failed to max STW sandbox (HTTP ${resp.status}).`);
        return;
      }
      setStwMaxMessage(
        `STW Maxed: PL ${json.powerLevel ?? 145} • ${json.mythicsCount ?? 5}/5 Mythics • ${json.squadCount ?? 8} Squads (${json.slottedSurvivors ?? 64} Survivors) • ${json.moddedSandboxCount ?? 5} Sandbox Modded Presets (${json.totalGranted ?? 0} newly granted)`
      );
      await handleGenerateStw();
    } catch {
      setError('Could not reach /api/stw/exclusives/max-sandbox.');
    } finally {
      setStwMaxing(false);
    }
  };

  return (
    <div className="border border-zinc-800 bg-zinc-950 rounded-lg overflow-hidden">
      <div className="px-5 py-4 border-b border-zinc-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-white flex items-center gap-2">
            {mode === 'br' ? (
              <ImageIcon className="w-4 h-4 text-white" />
            ) : (
              <Shield className="w-4 h-4 text-amber-400" />
            )}
            {mode === 'br'
              ? 'AK47 × Fortnite.gg Locker Image Generator'
              : 'Save the World Armory & Collection Image Generator'}
          </h3>
          <p className="text-xs text-zinc-400 mt-0.5">
            {mode === 'br' ? (
              <>
                Generates a high-resolution official Fortnite PNG locker collage from your Account Vault, Fortnite.gg ID/URL, or Epic MCP{' '}
                <span className="font-mono text-zinc-300">athena.json</span>. Unreleased, TBD, placeholders, and dupes are excluded.
              </>
            ) : (
              <>
                Generates a full-resolution official Save the World PNG armory collage (Heroes, Weapons, Traps, Survivors, Defenders, Team Perks, Gadgets, Materials, Resources, Ammo &amp; Llamas) — deduplicated to max tier/rarity with zero unreleased or TBD items.
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs shrink-0">
          <div className="inline-flex rounded-md border border-zinc-800 bg-black p-0.5">
            <button
              type="button"
              onClick={() => {
                setMode('br');
                setError(null);
              }}
              className={`px-2.5 py-1 rounded text-xs font-semibold transition-colors ${
                mode === 'br' ? 'bg-white text-black' : 'text-zinc-400 hover:text-white'
              }`}
            >
              BR &amp; Modes
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('stw');
                setError(null);
              }}
              className={`px-2.5 py-1 rounded text-xs font-semibold transition-colors ${
                mode === 'stw' ? 'bg-amber-400 text-black' : 'text-zinc-400 hover:text-white'
              }`}
            >
              Save the World
            </button>
          </div>

          {mode === 'br' ? (
            <>
              {cacheStats ? (
                <span className="font-mono text-zinc-400 hidden xl:inline">
                  {(cacheStats.releasedCount ?? cacheStats.metadataCount).toLocaleString()} official • {cacheStats.iconFilesCached.toLocaleString()} icons
                </span>
              ) : null}
              <button
                type="button"
                disabled={warming}
                onClick={() => void handleWarmCache()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-white font-medium"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${warming ? 'animate-spin' : ''}`} />
                Sync Cache
              </button>
            </>
          ) : (
            <>
              {stwCacheStats && stwCacheStats.metadataCached ? (
                <span className="font-mono text-zinc-400 hidden xl:inline">
                  {stwCacheStats.metadataCount.toLocaleString()} unique STW • {stwCacheStats.iconFilesCached.toLocaleString()} icons
                </span>
              ) : null}
              <button
                type="button"
                disabled={stwWarming}
                onClick={() => void handleWarmStwCache()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-white font-medium"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${stwWarming ? 'animate-spin' : ''}`} />
                Sync STW Cache
              </button>
            </>
          )}
        </div>
      </div>

      {mode === 'br' ? (
        <div className="p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-6 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-zinc-400 block">Source</span>
              <select
                value={source}
                onChange={(e) => setSource(e.target.value as 'account' | 'fortnite_gg' | 'athena_json')}
                className="w-full px-2.5 py-1.5 rounded-md border border-zinc-800 bg-black text-white"
              >
                <option value="account">Account Vault</option>
                <option value="fortnite_gg">Fortnite.gg ID / URL</option>
                <option value="athena_json">Epic MCP / athena.json</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-zinc-400 block">Theme</span>
              <select
                value={theme}
                onChange={(e) => setTheme(e.target.value as 'ak47' | 'fortnite_gg')}
                className="w-full px-2.5 py-1.5 rounded-md border border-zinc-800 bg-black text-white"
              >
                <option value="ak47">AK47 (1:1)</option>
                <option value="fortnite_gg">Fortnite.gg Grid</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-zinc-400 block">Category</span>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-md border border-zinc-800 bg-black text-white"
              >
                <option value="all">All (Every Locker Category)</option>
                <option value="outfits">Outfits</option>
                <option value="back_blings">Back Blings</option>
                <option value="pickaxes">Pickaxes</option>
                <option value="gliders">Gliders</option>
                <option value="contrails">Contrails</option>
                <option value="emotes">Emotes</option>
                <option value="sprays">Sprays</option>
                <option value="emoticons">Emoticons</option>
                <option value="toys">Toys</option>
                <option value="wraps">Wraps</option>
                <option value="kicks">Kicks</option>
                <option value="sidekicks">Sidekicks &amp; Pets</option>
                <option value="vehicles">Cars &amp; Vehicles (Bodies / Decals / Wheels / Boosts / Trails)</option>
                <option value="instruments">Festival Instruments (Guitars / Basses / Drums / Mics / Keytars)</option>
                <option value="auras">Festival Auras</option>
                <option value="jam_tracks">Festival Jam Tracks</option>
                <option value="lego">LEGO Styles &amp; Kits</option>
                <option value="fall_guys">Fall Guys Beans</option>
                <option value="sprites">Sprites (Ch6–8)</option>
                <option value="music_packs">Music Packs</option>
                <option value="loading_screens">Loading Screens</option>
                <option value="banners">Banners</option>
                <option value="extras">Extras (All Misc)</option>
                <option value="exclusives">Exclusives</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-zinc-400 block">Chapter / Season</span>
              <select
                value={season}
                onChange={(e) => setSeason(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-md border border-zinc-800 bg-black text-white"
              >
                <option value="all">All Seasons</option>
                <optgroup label="Chapters">
                  <option value="ch1">Chapter 1 (S1–SX)</option>
                  <option value="ch2">Chapter 2 (S1–S8)</option>
                  <option value="ch3">Chapter 3 (S1–S4)</option>
                  <option value="ch4">Chapter 4 (S1–OG)</option>
                  <option value="ch5">Chapter 5 (S1–Remix)</option>
                  <option value="ch6">Chapter 6 (S1–S6)</option>
                  <option value="ch7">Chapter 7 (S1–S5)</option>
                  <option value="ch8">Chapter 8 (S1)</option>
                </optgroup>
                <optgroup label="Chapter 1">
                  <option value="s1">Ch1 Season 1</option>
                  <option value="s2">Ch1 Season 2</option>
                  <option value="s3">Ch1 Season 3</option>
                  <option value="s4">Ch1 Season 4</option>
                  <option value="s5">Ch1 Season 5</option>
                  <option value="s6">Ch1 Season 6</option>
                  <option value="s7">Ch1 Season 7</option>
                  <option value="s8">Ch1 Season 8</option>
                  <option value="s9">Ch1 Season 9</option>
                  <option value="s10">Ch1 Season X</option>
                </optgroup>
                <optgroup label="Chapter 2">
                  <option value="s11">Ch2 Season 1</option>
                  <option value="s12">Ch2 Season 2</option>
                  <option value="s13">Ch2 Season 3</option>
                  <option value="s14">Ch2 Season 4</option>
                  <option value="s15">Ch2 Season 5</option>
                  <option value="s16">Ch2 Season 6</option>
                  <option value="s17">Ch2 Season 7</option>
                  <option value="s18">Ch2 Season 8</option>
                </optgroup>
                <optgroup label="Chapter 3">
                  <option value="s19">Ch3 Season 1</option>
                  <option value="s20">Ch3 Season 2</option>
                  <option value="s21">Ch3 Season 3</option>
                  <option value="s22">Ch3 Season 4</option>
                </optgroup>
                <optgroup label="Chapter 4">
                  <option value="s23">Ch4 Season 1</option>
                  <option value="s24">Ch4 Season 2</option>
                  <option value="s25">Ch4 Season 3</option>
                  <option value="s26">Ch4 Season 4</option>
                  <option value="s27">Ch4 Season OG (S27)</option>
                </optgroup>
                <optgroup label="Chapter 5">
                  <option value="s28">Ch5 Season 1</option>
                  <option value="s29">Ch5 Season 2</option>
                  <option value="s30">Ch5 Season 3</option>
                  <option value="s31">Ch5 Season 4</option>
                  <option value="s32">Ch2 Remix (S32)</option>
                </optgroup>
                <optgroup label="Chapter 6">
                  <option value="s33">Ch6 Season 1</option>
                  <option value="s34">Ch6 Season 2</option>
                  <option value="s35">Ch6 Season 3</option>
                  <option value="s36">Ch6 Season 4</option>
                  <option value="s37">Ch6 Season 5</option>
                  <option value="s38">Ch6 Season 6</option>
                </optgroup>
                <optgroup label="Chapters 7 & 8">
                  <option value="s39">Ch7 Season 1</option>
                  <option value="s40">Ch7 Season 2</option>
                  <option value="s41">Ch7 Season 3</option>
                  <option value="s42">Ch7 Season 4</option>
                  <option value="s43">Ch7 Season 5</option>
                  <option value="s44">Ch8 Season 1</option>
                </optgroup>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-zinc-400 block">Sort Order</span>
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-md border border-zinc-800 bg-black text-white"
              >
                <option value="rarity">Rarity / Series</option>
                <option value="price">Price (V-Bucks)</option>
                <option value="season">Season</option>
                <option value="alphabetical">Alphabetical</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-zinc-400 block">Display Name (optional)</span>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Auto-detect"
                className="w-full px-2.5 py-1.5 rounded-md border border-zinc-800 bg-black text-white placeholder:text-zinc-500"
              />
            </label>
          </div>

          {source === 'fortnite_gg' ? (
            <label className="block space-y-1 text-xs">
              <span className="text-zinc-400 block">
                Fortnite.gg Locker URL / ID (or paste page HTML / cosmetic ID list)
              </span>
              <input
                type="text"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                placeholder="https://fortnite.gg/locker?id=4477724  or  4477724  or  CID_028_..."
                className="w-full px-3 py-2 rounded-md border border-zinc-800 bg-black font-mono text-white placeholder:text-zinc-500"
              />
            </label>
          ) : null}

          {source === 'athena_json' ? (
            <div className="space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-zinc-400">
                  Leave blank to check your live Project R <span className="font-mono text-zinc-200">athena.json</span>{' '}
                  (synced with Account), or upload/paste a custom QueryProfile JSON.
                </span>
                <div className="flex items-center gap-2">
                  <a
                    href="/api/vault/athena?download=1"
                    download="athena.json"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-white"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download athena.json
                  </a>
                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-white cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    Upload JSON
                    <input type="file" accept=".json,application/json" onChange={handleFileUpload} className="hidden" />
                  </label>
                </div>
              </div>
              <textarea
                rows={3}
                value={athenaText}
                onChange={(e) => setAthenaText(e.target.value)}
                placeholder='Optional — leave blank for live synced Project R athena.json, or paste {"profileChanges":[{"profile":{"items":{...}}}]}'
                className="w-full px-3 py-2 rounded-md border border-zinc-800 bg-black font-mono text-white placeholder:text-zinc-500"
              />
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={exclusivesOnly}
                onChange={(e) => setExclusivesOnly(e.target.checked)}
                className="accent-white"
              />
              Exclusives &amp; OG highlights only
            </label>

            <div className="flex flex-wrap items-center gap-2">
              {imageDataUrl && summary ? (
                <button
                  type="button"
                  onClick={() => void handleSaveImage()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-emerald-500/40 bg-emerald-950/50 hover:bg-emerald-900/60 text-xs font-semibold text-emerald-200"
                >
                  {savedNotice ? <Check className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
                  {savedNotice ? 'Saved PNG' : 'Save Image (PNG)'}
                </button>
              ) : null}
              <button
                type="button"
                disabled={rendering}
                onClick={() => void handleGenerate()}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-white hover:bg-zinc-200 disabled:opacity-50 text-xs font-semibold text-black"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {rendering ? 'Rendering Full Collage…' : 'Generate Locker Image'}
              </button>
            </div>
          </div>

          {category === 'all' && season === 'all' && !exclusivesOnly ? (
            <p className="text-[11px] text-zinc-500">
              Selecting <span className="text-zinc-300 font-medium">All</span> renders all 25,300+ officially released cosmetics across every category at full resolution and may take a moment.
            </p>
          ) : null}

          {error ? (
            <div className="rounded-md border border-red-500/40 bg-red-950/30 px-3 py-2 text-xs text-red-200">
              {error}
            </div>
          ) : null}

          {summary && imageDataUrl ? (
            <div className="space-y-3 pt-1">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400 font-mono">
                <span>
                  {summary.totalValueVbucks.toLocaleString()} V-Bucks value • {summary.displayedItems.toLocaleString()} shown /{' '}
                  {summary.totalItems.toLocaleString()} owned
                  {summary.unreleasedExcluded
                    ? ` (${summary.unreleasedExcluded.toLocaleString()} unreleased/dupes excluded)`
                    : ''}{' '}
                  {summary.seasonFilter && summary.seasonFilter !== 'All Seasons'
                    ? `• ${summary.seasonFilter} `
                    : ''}
                  • {summary.width}×{summary.height}px ({Math.round(summary.bytes / 1024).toLocaleString()} KB)
                </span>
                <span>
                  {summary.elapsedMs}ms • {summary.cacheHits.toLocaleString()} cached / {summary.cacheMisses.toLocaleString()} fetched
                </span>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono text-zinc-300 bg-zinc-900/50 border border-zinc-800 rounded-md px-3 py-2">
                <span>Outfits: <strong className="text-white">{summary.counts.outfits.toLocaleString()}</strong></span>
                <span>Back Blings: <strong className="text-zinc-200">{summary.counts.backBlings.toLocaleString()}</strong></span>
                <span>Pickaxes: <strong className="text-white">{summary.counts.pickaxes.toLocaleString()}</strong></span>
                <span>Gliders: <strong className="text-white">{summary.counts.gliders.toLocaleString()}</strong></span>
                <span>Contrails: <strong className="text-sky-200">{(summary.counts.contrails ?? 0).toLocaleString()}</strong></span>
                <span>Emotes: <strong className="text-zinc-200">{summary.counts.emotes.toLocaleString()}</strong></span>
                <span>Sprays: <strong className="text-fuchsia-300">{(summary.counts.sprays ?? 0).toLocaleString()}</strong></span>
                <span>Emoticons: <strong className="text-amber-200">{(summary.counts.emoticons ?? 0).toLocaleString()}</strong></span>
                <span>Toys: <strong className="text-orange-300">{(summary.counts.toys ?? 0).toLocaleString()}</strong></span>
                <span>Wraps: <strong className="text-zinc-200">{summary.counts.wraps.toLocaleString()}</strong></span>
                <span>Kicks: <strong className="text-zinc-200">{(summary.counts.kicks ?? 0).toLocaleString()}</strong></span>
                <span>Sidekicks: <strong className="text-emerald-300">{(summary.counts.sidekicks ?? 0).toLocaleString()}</strong></span>
                <span>Vehicles &amp; Cars: <strong className="text-cyan-300">{(summary.counts.vehicles ?? 0).toLocaleString()}</strong></span>
                <span>Instruments: <strong className="text-pink-300">{(summary.counts.instruments ?? 0).toLocaleString()}</strong></span>
                <span>Auras: <strong className="text-fuchsia-300">{(summary.counts.auras ?? 0).toLocaleString()}</strong></span>
                <span>Jam Tracks: <strong className="text-purple-300">{(summary.counts.jamTracks ?? 0).toLocaleString()}</strong></span>
                <span>LEGO: <strong className="text-yellow-300">{(summary.counts.lego ?? 0).toLocaleString()}</strong></span>
                <span>Fall Guys: <strong className="text-rose-300">{(summary.counts.fallGuys ?? 0).toLocaleString()}</strong></span>
                <span>Sprites: <strong className="text-sky-300">{(summary.counts.sprites ?? 0).toLocaleString()}</strong></span>
                <span>Music Packs: <strong className="text-indigo-300">{(summary.counts.musicPacks ?? 0).toLocaleString()}</strong></span>
                <span>Loading Screens: <strong className="text-slate-300">{(summary.counts.loadingScreens ?? 0).toLocaleString()}</strong></span>
                <span>Banners: <strong className="text-zinc-200">{(summary.counts.banners ?? 0).toLocaleString()}</strong></span>
                <span>Extras: <strong className="text-zinc-300">{(summary.counts.extras ?? 0).toLocaleString()}</strong></span>
                <span>Exclusives: <strong className="text-amber-300">{summary.counts.exclusives.toLocaleString()}</strong></span>
              </div>
              {accountStats ? (
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono text-zinc-400 bg-zinc-900/30 border border-zinc-800/80 rounded-md px-3 py-2">
                  <span>Season: <strong className="text-zinc-200">{accountStats.buildVersion}</strong></span>
                  <span>V-Bucks Bal: <strong className="text-zinc-200">{accountStats.vbucks.toLocaleString()}</strong></span>
                  <span>BP LVL: <strong className="text-zinc-200">{accountStats.battlePassLevel.toLocaleString()}</strong> ({accountStats.xp.toLocaleString()} XP)</span>
                  <span>Wins: <strong className="text-white">{accountStats.wins.toLocaleString()}</strong></span>
                  <span>Elims: <strong className="text-zinc-200">{accountStats.eliminations.toLocaleString()}</strong></span>
                  <span>Matches: <strong className="text-zinc-200">{accountStats.matchesPlayed.toLocaleString()}</strong></span>
                  <span>Crowns: <strong className="text-amber-300">{(accountStats.victoryCrowns ?? 0).toLocaleString()}</strong></span>
                  <span>Rank: <strong className="text-sky-300">{accountStats.rankedRank || 'Unranked'}</strong></span>
                  <span>Refunds: <strong className="text-zinc-200">{accountStats.returnTickets}/3</strong></span>
                  <span>Peely: <strong className="text-zinc-200">{accountStats.solidGoldPeelyPercent}%</strong></span>
                  <span>8-Ball: <strong className="text-zinc-200">{accountStats.scratched8BallPercent}%</strong></span>
                  <span>STW: <strong className="text-zinc-200">PL {accountStats.stwPowerLevel}</strong></span>
                </div>
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-2 bg-zinc-900/60 border border-zinc-800 rounded-md px-3 py-2">
                <span className="text-xs font-mono text-zinc-300 truncate">{summary.filename}</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyImage()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-xs font-semibold text-zinc-200"
                  >
                    {copiedNotice ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedNotice ? 'Copied' : 'Copy Image'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveImage()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-white hover:bg-zinc-200 text-xs font-semibold text-black"
                  >
                    {savedNotice ? <Check className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
                    {savedNotice ? 'Saved PNG' : 'Save Image (PNG)'}
                  </button>
                </div>
              </div>
              <div className="border border-zinc-800 rounded-md bg-black p-2 overflow-auto max-h-[640px]">
                <img
                  src={imageDataUrl}
                  alt={`${summary.displayName} Fortnite locker collage`}
                  className="w-full h-auto rounded"
                />
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-zinc-400 block">STW Category</span>
              <select
                value={stwCategory}
                onChange={(e) => setStwCategory(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-md border border-zinc-800 bg-black text-white"
              >
                <option value="all">All STW (Every Category)</option>
                <option value="heroes">Heroes (Soldiers / Constructors / Ninjas / Outlanders)</option>
                <option value="ranged">Ranged Weapons (AR / SMG / Shotgun / Sniper / Pistol / Explosive)</option>
                <option value="melee">Melee Weapons (Swords / Hardware / Axes / Spears / Clubs / Scythes)</option>
                <option value="traps">Traps</option>
                <option value="survivors">Survivors &amp; Lead Survivors</option>
                <option value="defenders">Defenders</option>
                <option value="team_perks">Team Perks</option>
                <option value="gadgets">Gadgets</option>
                <option value="ingredients">Ingredients &amp; Crafting Materials</option>
                <option value="resources">Evolution &amp; Account Resources</option>
                <option value="ammo">Ammo &amp; Hoverboard</option>
                <option value="llamas">Llamas &amp; Caches</option>
                <option value="founders">Founder&apos;s &amp; Mythic Highlights</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-zinc-400 block">Theme</span>
              <select
                value={theme}
                onChange={(e) => setTheme(e.target.value as 'ak47' | 'fortnite_gg')}
                className="w-full px-2.5 py-1.5 rounded-md border border-zinc-800 bg-black text-white"
              >
                <option value="ak47">AK47 (1:1)</option>
                <option value="fortnite_gg">Fortnite.gg Grid</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-zinc-400 block">Sort Order</span>
              <select
                value={stwSort}
                onChange={(e) => setStwSort(e.target.value as 'rarity' | 'tier' | 'alphabetical' | 'subtype')}
                className="w-full px-2.5 py-1.5 rounded-md border border-zinc-800 bg-black text-white"
              >
                <option value="rarity">Rarity / Founder&apos;s</option>
                <option value="tier">Tier (144 / T5 First)</option>
                <option value="subtype">Sub-Type</option>
                <option value="alphabetical">Alphabetical</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-zinc-400 block">Display Name (optional)</span>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Auto-detect"
                className="w-full px-2.5 py-1.5 rounded-md border border-zinc-800 bg-black text-white placeholder:text-zinc-500"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={stwFoundersOnly}
                onChange={(e) => setStwFoundersOnly(e.target.checked)}
                className="accent-amber-400"
              />
              Founder&apos;s &amp; Mythic highlights only
            </label>

            <div className="flex flex-wrap items-center gap-2">
              {stwImageDataUrl && stwSummary ? (
                <button
                  type="button"
                  onClick={() => void handleSaveImage()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-emerald-500/40 bg-emerald-950/50 hover:bg-emerald-900/60 text-xs font-semibold text-emerald-200"
                >
                  {savedNotice ? <Check className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
                  {savedNotice ? 'Saved PNG' : 'Save Image (PNG)'}
                </button>
              ) : null}
              <button
                type="button"
                disabled={stwMaxing || stwRendering}
                onClick={() => void handleMaxStwSandbox()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-amber-500/40 bg-amber-950/50 hover:bg-amber-900/60 disabled:opacity-50 text-xs font-semibold text-amber-200"
              >
                <Shield className="w-3.5 h-3.5" />
                {stwMaxing ? 'Maxing STW Vault…' : 'Max Mythics, Founders & PL 145 Squads'}
              </button>
              <button
                type="button"
                disabled={stwRendering}
                onClick={() => void handleGenerateStw()}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-xs font-semibold text-black"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {stwRendering ? 'Rendering STW Armory…' : 'Generate STW Image'}
              </button>
            </div>
          </div>

          {stwMaxMessage ? (
            <div className="rounded-md border border-emerald-500/40 bg-emerald-950/30 px-3 py-2 text-xs text-emerald-200">
              {stwMaxMessage}
            </div>
          ) : null}

          {error ? (
            <div className="rounded-md border border-red-500/40 bg-red-950/30 px-3 py-2 text-xs text-red-200">
              {error}
            </div>
          ) : null}

          {stwSummary && stwImageDataUrl ? (
            <div className="space-y-3 pt-1">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400 font-mono">
                <span>
                  {stwSummary.displayedItems.toLocaleString()} shown / {stwSummary.totalItems.toLocaleString()} unique STW (
                  {stwSummary.deduplicatedExcluded.toLocaleString()} tier dupes, TBD &amp; unreleased excluded) • {stwSummary.width}×
                  {stwSummary.height}px ({Math.round(stwSummary.bytes / 1024).toLocaleString()} KB)
                </span>
                <span>
                  {stwSummary.elapsedMs}ms • {stwSummary.cacheHits.toLocaleString()} cached / {stwSummary.cacheMisses.toLocaleString()} fetched
                </span>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono text-zinc-300 bg-zinc-900/50 border border-zinc-800 rounded-md px-3 py-2">
                <span>Heroes: <strong className="text-orange-300">{stwSummary.counts.heroes.toLocaleString()}</strong></span>
                <span>Ranged: <strong className="text-sky-300">{stwSummary.counts.ranged.toLocaleString()}</strong></span>
                <span>Melee: <strong className="text-fuchsia-300">{stwSummary.counts.melee.toLocaleString()}</strong></span>
                <span>Traps: <strong className="text-emerald-300">{stwSummary.counts.traps.toLocaleString()}</strong></span>
                <span>Survivors: <strong className="text-amber-300">{stwSummary.counts.survivors.toLocaleString()}</strong></span>
                <span>Defenders: <strong className="text-indigo-300">{stwSummary.counts.defenders.toLocaleString()}</strong></span>
                <span>Team Perks: <strong className="text-rose-300">{stwSummary.counts.teamPerks.toLocaleString()}</strong></span>
                <span>Gadgets: <strong className="text-cyan-300">{stwSummary.counts.gadgets.toLocaleString()}</strong></span>
                <span>Ingredients: <strong className="text-lime-300">{stwSummary.counts.ingredients.toLocaleString()}</strong></span>
                <span>Resources: <strong className="text-yellow-300">{stwSummary.counts.resources.toLocaleString()}</strong></span>
                <span>Ammo &amp; Board: <strong className="text-zinc-200">{stwSummary.counts.ammo.toLocaleString()}</strong></span>
                <span>Llamas: <strong className="text-pink-300">{stwSummary.counts.llamas.toLocaleString()}</strong></span>
                <span>Founder/Mythic: <strong className="text-amber-400">{stwSummary.counts.founders.toLocaleString()}</strong></span>
              </div>
              {stwStats ? (
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono text-zinc-400 bg-zinc-900/30 border border-zinc-800/80 rounded-md px-3 py-2">
                  <span>STW Power Level: <strong className="text-amber-300">PL {stwStats.stwPowerLevel}</strong></span>
                  <span>Twine Peaks: <strong className="text-emerald-300">{stwStats.stwTwinePeaksUnlocked ? 'Unlocked' : 'Locked'}</strong></span>
                  <span>Missions: <strong className="text-zinc-200">{stwStats.stwMissionsCompleted.toLocaleString()}</strong></span>
                  <span>V-Bucks Bal: <strong className="text-zinc-200">{stwStats.vbucks.toLocaleString()}</strong></span>
                  <span>Season: <strong className="text-zinc-200">{stwStats.buildVersion}</strong></span>
                </div>
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-2 bg-zinc-900/60 border border-zinc-800 rounded-md px-3 py-2">
                <span className="text-xs font-mono text-zinc-300 truncate">{stwSummary.filename}</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyImage()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-xs font-semibold text-zinc-200"
                  >
                    {copiedNotice ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedNotice ? 'Copied' : 'Copy Image'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveImage()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-amber-400 hover:bg-amber-300 text-xs font-semibold text-black"
                  >
                    {savedNotice ? <Check className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
                    {savedNotice ? 'Saved PNG' : 'Save Image (PNG)'}
                  </button>
                </div>
              </div>
              <div className="border border-zinc-800 rounded-md bg-black p-2 overflow-auto max-h-[640px]">
                <img
                  src={stwImageDataUrl}
                  alt={`${stwSummary.displayName} Save the World armory collage`}
                  className="w-full h-auto rounded"
                />
              </div>
            </div>
          ) : null}
          {!hideStwMaxPanel ? <StwMaxArmoryPanel /> : null}
        </div>
      )}
    </div>
  );
}
