import React, { useState, useEffect, useCallback } from 'react';
import {
  Key,
  Database,
  Sparkles,
  Calendar,
  Cpu,
  RefreshCw,
  Search,
  Copy,
  Check,
  Shield,
  ShieldAlert,
  Download,
  FileText,
  Play,
  Pause,
  Eye,
  Camera,
  Flame,
  Plus,
  Trash2,
  Sliders,
  ExternalLink,
} from 'lucide-react';
import { isCosmeticOwned } from '../lib/templateId';

interface DataminedAssetEntry {
  id: string;
  name: string;
  category: string;
  rarity: string;
  class_path: string;
  container_name: string;
  is_encrypted: boolean;
  pak_guid?: string;
  in_game_command?: string;
}

interface NewSeasonDiffSummary {
  version: string;
  generated_at: string;
  hardware_profile: string;
  scan_duration_ms: number;
  total_indexed: number;
  locked_containers_count: number;
  added_cosmetics: DataminedAssetEntry[];
  added_weapons: DataminedAssetEntry[];
  added_events: string[];
}

interface CalendarEventState {
  event_name: string;
  active: boolean;
  active_since?: string | null;
  active_until?: string | null;
}

interface AesKeyring {
  main_key: string;
  dynamic_keys: Record<string, string>;
  updated_at: string;
}

interface HardwareTelemetry {
  tier: 'Low-Spec' | 'Mid-Range' | 'Workstation';
  platform: string;
  arch: string;
  cpu_cores: number;
  memory_total_mb: number;
  memory_free_mb: number;
  scan_strategy: string;
  buffer_limit_mb: number;
  graphics_apis_supported: string[];
}

interface Props {
  ownedTemplateIds?: string[];
  unlockAllActive?: boolean;
  onGrantToLocker?: (templateId: string, name: string) => Promise<boolean> | boolean | void;
}

export const DataminerStudioPanel: React.FC<Props> = ({
  ownedTemplateIds = [],
  unlockAllActive = false,
  onGrantToLocker,
}) => {
  const [activeTab, setActiveTab] = useState<'diff' | 'keys' | 'events' | 'hardware'>(() => {
    try {
      const tab = new URLSearchParams(window.location.search).get('tab');
      if (tab === 'keys' || tab === 'events' || tab === 'hardware') return tab;
    } catch {
      // Ignore URL restrictions
    }
    return 'diff';
  });

  // Keyring state
  const [keyring, setKeyring] = useState<AesKeyring | null>(null);
  const [mainKeyInput, setMainKeyInput] = useState('');
  const [newGuidInput, setNewGuidInput] = useState('');
  const [newDynamicKeyInput, setNewDynamicKeyInput] = useState('');
  const [keyringMessage, setKeyringMessage] = useState<string | null>(null);

  // Diff state
  const [diff, setDiff] = useState<NewSeasonDiffSummary | null>(null);
  const [diffFilter, setDiffFilter] = useState<'all' | 'cosmetics' | 'weapons' | 'encrypted'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [grantedId, setGrantedId] = useState<string | null>(null);
  const [commitMessage, setCommitMessage] = useState<string | null>(null);

  // Events state
  const [events, setEvents] = useState<Record<string, CalendarEventState>>({});
  const [playlistOverride, setPlaylistOverride] = useState<string | null>(null);
  const [eventTriggerMessage, setEventTriggerMessage] = useState<string | null>(null);

  // Telemetry state
  const [telemetry, setTelemetry] = useState<HardwareTelemetry | null>(null);

  const [loading, setLoading] = useState(false);

  // Load Keyring
  const fetchKeyring = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/aes');
      if (res.ok) {
        const data = await res.json();
        setKeyring(data.keyring);
        setMainKeyInput(data.keyring.main_key);
      }
    } catch {
      // Offline fallback
    }
  }, []);

  // Load Diff
  const fetchDiff = useCallback(async () => {
    try {
      const res = await fetch('/api/dataminer/diff');
      if (res.ok) {
        const data = await res.json();
        setDiff(data.diff);
      }
    } catch {
      // Offline fallback
    }
  }, []);

  // Load Events
  const fetchEvents = useCallback(async () => {
    try {
      const res = await fetch('/api/dataminer/events/discovered');
      if (res.ok) {
        const data = await res.json();
        setEvents(data.events || {});
        setPlaylistOverride(data.active_playlist_override || null);
      }
    } catch {
      // Offline fallback
    }
  }, []);

  // Load Telemetry
  const fetchTelemetry = useCallback(async () => {
    try {
      const res = await fetch('/api/dataminer/hardware/telemetry');
      if (res.ok) {
        const data = await res.json();
        setTelemetry(data.telemetry);
      }
    } catch {
      // Offline fallback
    }
  }, []);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    await Promise.all([fetchKeyring(), fetchDiff(), fetchEvents(), fetchTelemetry()]);
    setLoading(false);
  }, [fetchKeyring, fetchDiff, fetchEvents, fetchTelemetry]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  // Handle AES Key update
  const handleUpdateMainKey = async () => {
    try {
      const res = await fetch('/api/admin/aes/reload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ main_key: mainKeyInput.trim() }),
      });
      const data = await res.json();
      if (data.ok) {
        setKeyring(data.keyring);
        setKeyringMessage('Main AES key successfully broadcasted to server and game client.');
        setTimeout(() => setKeyringMessage(null), 4000);
      } else {
        setKeyringMessage(`Error: ${data.error || 'Failed updating key'}`);
      }
    } catch (e) {
      setKeyringMessage('Failed communicating with backend.');
    }
  };

  // Handle Add Dynamic Key
  const handleAddDynamicKey = async () => {
    if (!newGuidInput.trim() || !newDynamicKeyInput.trim()) return;
    try {
      const res = await fetch('/api/admin/aes/reload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dynamic_keys: {
            [newGuidInput.trim().toUpperCase()]: newDynamicKeyInput.trim().toUpperCase(),
          },
        }),
      });
      const data = await res.json();
      if (data.ok) {
        setKeyring(data.keyring);
        setNewGuidInput('');
        setNewDynamicKeyInput('');
        setKeyringMessage('Dynamic Pak Key registered and live-injected.');
        setTimeout(() => setKeyringMessage(null), 4000);
      }
    } catch {
      setKeyringMessage('Failed adding dynamic key.');
    }
  };

  // Handle Baseline Commit
  const handleCommitBaseline = async () => {
    try {
      const res = await fetch('/api/dataminer/baseline/commit', { method: 'POST' });
      const data = await res.json();
      if (data.ok) {
        setCommitMessage(data.message || 'Baseline committed! Scanned assets are now the baseline.');
        setTimeout(() => setCommitMessage(null), 5000);
      } else {
        setCommitMessage(data.error || 'No scanned assets available to commit yet.');
        setTimeout(() => setCommitMessage(null), 5000);
      }
    } catch {
      setCommitMessage('Failed committing baseline.');
    }
  };

  // Handle Event Toggle
  const handleToggleEvent = async (eventName: string, currentActive: boolean) => {
    try {
      const res = await fetch('/api/dataminer/events/trigger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event_name: eventName, active: !currentActive }),
      });
      const data = await res.json();
      if (data.ok) {
        setEvents(data.overrides.events);
        setEventTriggerMessage(`Event "${eventName}" toggled to ${!currentActive ? 'ACTIVE' : 'INACTIVE'}.`);
        setTimeout(() => setEventTriggerMessage(null), 4000);
      }
    } catch {
      setEventTriggerMessage('Failed updating event.');
    }
  };

  const copyToClipboard = (text: string, id: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2500);
  };

  const grantAsset = async (item: DataminedAssetEntry) => {
    if (item.category === 'Weapon') return;
    if (isCosmeticOwned(ownedTemplateIds, item.id, unlockAllActive)) return;
    if (onGrantToLocker) {
      const ok = await onGrantToLocker(item.id, item.name);
      if (ok !== false) {
        setGrantedId(item.id);
        setTimeout(() => setGrantedId(null), 2500);
      }
    }
  };

  // Filtered Assets
  const allAssets = diff ? [...diff.added_cosmetics, ...diff.added_weapons] : [];
  const filteredAssets = allAssets.filter((item) => {
    if (diffFilter === 'cosmetics' && !diff?.added_cosmetics.some((c) => c.id === item.id)) return false;
    if (diffFilter === 'weapons' && !diff?.added_weapons.some((w) => w.id === item.id)) return false;
    if (diffFilter === 'encrypted' && !item.is_encrypted) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        item.name.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.container_name.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="space-y-6">
      {/* Top Banner & Release Badge */}
      <div className="relative overflow-hidden rounded-2xl border border-cyan-500/30 bg-gradient-to-br from-slate-900 via-indigo-950/40 to-slate-900 p-6 shadow-xl backdrop-blur-md">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-cyan-400/30 bg-cyan-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-cyan-300">
              <Sparkles className="h-3.5 w-3.5 animate-pulse text-cyan-400" />
              Project R V3.0.0 Dataminer & Showcase Suite
            </div>
            <h2 className="mt-2 text-2xl font-bold tracking-tight text-white md:text-3xl">
              New-Season Dataminer & Runtime Showcase Studio
            </h2>
            <p className="mt-1 max-w-3xl text-sm text-slate-300">
              Real-time Unreal Engine container indexing (OT1 to v44.10+), dynamic AES key hot-reloading,
              automated diff generator, calendar event simulator, and C++20 reflection showcase spawner.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => void refreshAll()}
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-800/80 px-4 py-2 text-xs font-medium text-slate-200 transition hover:bg-slate-700 hover:text-white"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin text-cyan-400' : ''}`} />
              Refresh Dataminer State
            </button>
            <a
              href="/api/dataminer/diff?format=markdown"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/40 bg-indigo-600/30 px-3.5 py-2 text-xs font-medium text-indigo-200 transition hover:bg-indigo-600/50"
            >
              <FileText className="h-4 w-4 text-indigo-300" />
              Export Markdown
            </a>
            <a
              href="/api/dataminer/diff?format=csv"
              download="projectr_season_diff.csv"
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-600/30 px-3.5 py-2 text-xs font-medium text-emerald-200 transition hover:bg-emerald-600/50"
            >
              <Download className="h-4 w-4 text-emerald-300" />
              Export CSV
            </a>
          </div>
        </div>

        {/* Sub-navigation tabs */}
        <div className="mt-6 flex flex-wrap gap-2 border-t border-slate-800 pt-4">
          <button
            onClick={() => setActiveTab('diff')}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition ${
              activeTab === 'diff'
                ? 'bg-cyan-500 text-slate-950 shadow-lg shadow-cyan-500/20'
                : 'bg-slate-800/60 text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <Database className="h-4 w-4" />
            New-Season Asset Diff ({diff ? allAssets.length : '...'})
          </button>
          <button
            onClick={() => setActiveTab('keys')}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition ${
              activeTab === 'keys'
                ? 'bg-cyan-500 text-slate-950 shadow-lg shadow-cyan-500/20'
                : 'bg-slate-800/60 text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <Key className="h-4 w-4" />
            Dynamic AES Keyring & Watcher
          </button>
          <button
            onClick={() => setActiveTab('events')}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition ${
              activeTab === 'events'
                ? 'bg-cyan-500 text-slate-950 shadow-lg shadow-cyan-500/20'
                : 'bg-slate-800/60 text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <Calendar className="h-4 w-4" />
            Calendar Events & Timeline
          </button>
          <button
            onClick={() => setActiveTab('hardware')}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition ${
              activeTab === 'hardware'
                ? 'bg-cyan-500 text-slate-950 shadow-lg shadow-cyan-500/20'
                : 'bg-slate-800/60 text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <Cpu className="h-4 w-4" />
            Hardware & RHI Telemetry
          </button>
        </div>
      </div>

      {/* TAB 1: ASSET DIFF EXPLORER */}
      {activeTab === 'diff' && (
        <div className="space-y-4">
          {commitMessage && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-950/60 p-4 text-xs font-medium text-emerald-200">
              <Check className="h-4 w-4 text-emerald-400" />
              {commitMessage}
            </div>
          )}

          {/* Diff Metric Cards */}
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 backdrop-blur-sm">
              <span className="text-xs font-medium text-slate-400">Total New Discovered</span>
              <p className="mt-1 text-2xl font-bold text-white">{allAssets.length}</p>
              <span className="text-[11px] text-cyan-400">Compared against baseline</span>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 backdrop-blur-sm">
              <span className="text-xs font-medium text-slate-400">Discovered Cosmetics</span>
              <p className="mt-1 text-2xl font-bold text-indigo-400">{diff?.added_cosmetics.length || 0}</p>
              <span className="text-[11px] text-slate-400">Outfits, pickaxes, emotes</span>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 backdrop-blur-sm">
              <span className="text-xs font-medium text-slate-400">Discovered Weapons</span>
              <p className="mt-1 text-2xl font-bold text-amber-400">{diff?.added_weapons.length || 0}</p>
              <span className="text-[11px] text-slate-400">Guns, items & abilities</span>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 backdrop-blur-sm">
              <span className="text-xs font-medium text-slate-400">Encrypted Containers</span>
              <p className="mt-1 text-2xl font-bold text-rose-400">{diff?.locked_containers_count || 0}</p>
              <span className="text-[11px] text-rose-300">Requires Dynamic AES Key</span>
            </div>
          </div>

          {/* Controls: Search, Filters & Commit Baseline */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="Search new assets by name, ID, or container..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full rounded-xl border border-slate-700/80 bg-slate-900/80 py-2.5 pl-10 pr-4 text-xs text-white placeholder-slate-500 focus:border-cyan-500 focus:outline-none focus:ring-1 focus:ring-cyan-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl border border-slate-700/80 bg-slate-900/80 p-1">
                {(['all', 'cosmetics', 'weapons', 'encrypted'] as const).map((filter) => (
                  <button
                    key={filter}
                    onClick={() => setDiffFilter(filter)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize transition ${
                      diffFilter === filter
                        ? 'bg-cyan-500 text-slate-950 font-semibold'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {filter}
                  </button>
                ))}
              </div>

              <button
                onClick={() => void handleCommitBaseline()}
                title="Saves discovered assets into asset_baseline.json so future scans show zero until next patch"
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-600/20 px-3.5 py-2 text-xs font-medium text-emerald-300 transition hover:bg-emerald-600/30"
              >
                <Check className="h-4 w-4" />
                Commit Baseline
              </button>
            </div>
          </div>

          {/* Asset Table / Cards */}
          <div className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/40 backdrop-blur-md">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 bg-slate-950/60 text-slate-400">
                    <th className="py-3.5 pl-4 pr-2 font-medium">Asset Name & ID</th>
                    <th className="px-3 py-3.5 font-medium">Category</th>
                    <th className="px-3 py-3.5 font-medium">Rarity</th>
                    <th className="px-3 py-3.5 font-medium">Container & Encryption</th>
                    <th className="px-3 py-3.5 font-medium">In-Game Command</th>
                    <th className="py-3.5 pl-2 pr-4 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {filteredAssets.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-slate-400">
                        {allAssets.length === 0
                          ? 'No scanned assets yet. Run the local .pak/.utoc scanner on your Fortnite files to populate real discoveries.'
                          : 'No assets found matching the selected filter.'}
                      </td>
                    </tr>
                  ) : (
                    filteredAssets.map((asset) => (
                      <tr key={asset.id} className="transition hover:bg-slate-800/30">
                        <td className="py-3.5 pl-4 pr-2">
                          <div className="font-semibold text-white">{asset.name}</div>
                          <code className="text-[11px] text-cyan-400">{asset.id}</code>
                        </td>
                        <td className="px-3 py-3.5">
                          <span className="inline-block rounded-md bg-slate-800 px-2 py-1 text-[11px] font-medium text-slate-300">
                            {asset.category}
                          </span>
                        </td>
                        <td className="px-3 py-3.5">
                          <span
                            className={`inline-block rounded-md px-2 py-0.5 text-[11px] font-bold ${
                              asset.rarity === 'Mythic'
                                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                                : asset.rarity === 'Legendary'
                                  ? 'bg-orange-500/20 text-orange-300 border border-orange-500/30'
                                  : asset.rarity === 'Epic'
                                    ? 'bg-purple-500/20 text-purple-300 border border-purple-500/30'
                                    : 'bg-blue-500/20 text-blue-300 border border-blue-500/30'
                            }`}
                          >
                            {asset.rarity}
                          </span>
                        </td>
                        <td className="px-3 py-3.5">
                          <div className="text-[11px] text-slate-300">{asset.container_name}</div>
                          <div className="mt-0.5">
                            {asset.is_encrypted ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-400">
                                <ShieldAlert className="h-3 w-3" />
                                Locked (Pak GUID: {asset.pak_guid?.slice(0, 8)}...)
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400">
                                <Shield className="h-3 w-3" />
                                Decrypted / Accessible
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-3.5">
                          {asset.in_game_command ? (
                            <button
                              onClick={() => copyToClipboard(asset.in_game_command!, asset.id)}
                              className="group inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-[11px] font-mono text-cyan-300 transition hover:border-cyan-500"
                            >
                              <span>{asset.in_game_command}</span>
                              {copiedId === asset.id ? (
                                <Check className="h-3.5 w-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="h-3.5 w-3.5 opacity-60 group-hover:opacity-100" />
                              )}
                            </button>
                          ) : (
                            <span className="text-slate-500">—</span>
                          )}
                        </td>
                        <td className="py-3.5 pl-2 pr-4 text-right">
                          {asset.category === 'Weapon' ? (
                            <span className="inline-flex items-center rounded-lg border border-slate-700 bg-slate-800/60 px-2.5 py-1 text-[11px] font-medium text-slate-400">
                              In-Game Only
                            </span>
                          ) : isCosmeticOwned(ownedTemplateIds, asset.id, unlockAllActive) ||
                            grantedId === asset.id ? (
                            <button
                              type="button"
                              disabled
                              className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/20 px-2.5 py-1 text-xs font-medium text-emerald-300"
                            >
                              <Check className="h-3.5 w-3.5" />
                              Owned
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void grantAsset(asset)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1 text-xs font-medium text-cyan-300 transition hover:bg-cyan-500/20"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              Grant to Vault
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: AES KEYRING & PATCH WATCHER */}
      {activeTab === 'keys' && (
        <div className="space-y-6">
          {keyringMessage && (
            <div className="flex items-center gap-2 rounded-xl border border-cyan-500/40 bg-cyan-950/60 p-4 text-xs font-medium text-cyan-200">
              <Check className="h-4 w-4 text-cyan-400" />
              {keyringMessage}
            </div>
          )}

          {/* Main Season AES Key Card */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 backdrop-blur-md">
            <h3 className="flex items-center gap-2 text-base font-bold text-white">
              <Key className="h-5 w-5 text-cyan-400" />
              Season Master AES Key (32-Byte Hex)
            </h3>
            <p className="mt-1 text-xs text-slate-300">
              Decodes core game `.pak` files and primary IoStore `.utoc` containers. When updated, hot-reloads
              `FPakPlatformFile` dynamic hooks without restarting the server or client.
            </p>

            <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
              <input
                type="text"
                value={mainKeyInput}
                onChange={(e) => setMainKeyInput(e.target.value)}
                placeholder="0x0000000000000000000000000000000000000000000000000000000000000000"
                className="flex-1 rounded-xl border border-slate-700 bg-slate-950/80 px-4 py-2.5 font-mono text-xs text-cyan-300 placeholder-slate-600 focus:border-cyan-500 focus:outline-none"
              />
              <button
                onClick={() => void handleUpdateMainKey()}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-cyan-500 px-5 py-2.5 text-xs font-bold text-slate-950 transition hover:bg-cyan-400"
              >
                <RefreshCw className="h-4 w-4" />
                Hot-Reload Key
              </button>
            </div>
            <div className="mt-2 text-[11px] text-slate-500">
              Last Keyring Update: {keyring?.updated_at || 'Never'}
            </div>
          </div>

          {/* Dynamic Per-Pak GUID Keys */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 backdrop-blur-md">
            <h3 className="flex items-center gap-2 text-base font-bold text-white">
              <Database className="h-5 w-5 text-indigo-400" />
              Dynamic Per-Pak AES Keys (IoStore Containers)
            </h3>
            <p className="mt-1 text-xs text-slate-300">
              Special encrypted `.pak` chunks (e.g. `pakchunk10`, event containers) require dedicated 32-byte GUID keys.
            </p>

            {/* Add Dynamic Key Form */}
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-5">
              <input
                type="text"
                placeholder="Pak GUID (e.g. A1B2C3D4...)"
                value={newGuidInput}
                onChange={(e) => setNewGuidInput(e.target.value)}
                className="col-span-2 rounded-xl border border-slate-700 bg-slate-950/80 px-3.5 py-2 font-mono text-xs text-white placeholder-slate-600 focus:border-cyan-500 focus:outline-none"
              />
              <input
                type="text"
                placeholder="32-Byte Hex Key (64 chars)"
                value={newDynamicKeyInput}
                onChange={(e) => setNewDynamicKeyInput(e.target.value)}
                className="col-span-2 rounded-xl border border-slate-700 bg-slate-950/80 px-3.5 py-2 font-mono text-xs text-cyan-300 placeholder-slate-600 focus:border-cyan-500 focus:outline-none"
              />
              <button
                onClick={() => void handleAddDynamicKey()}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-indigo-500/40 bg-indigo-600/30 px-4 py-2 text-xs font-semibold text-indigo-200 transition hover:bg-indigo-600/50"
              >
                <Plus className="h-4 w-4" />
                Register Key
              </button>
            </div>

            {/* Dynamic Keys List */}
            <div className="mt-4 overflow-hidden rounded-xl border border-slate-800">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 bg-slate-950/80 text-slate-400">
                    <th className="py-2.5 pl-4 pr-2 font-medium">Pak GUID</th>
                    <th className="px-3 py-2.5 font-medium">AES Key (32 Bytes Hex)</th>
                    <th className="py-2.5 pl-2 pr-4 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/40">
                  {keyring && Object.keys(keyring.dynamic_keys).length > 0 ? (
                    Object.entries(keyring.dynamic_keys).map(([guid, key]) => (
                      <tr key={guid} className="hover:bg-slate-800/20">
                        <td className="py-2.5 pl-4 pr-2 font-mono text-indigo-300">{guid}</td>
                        <td className="px-3 py-2.5 font-mono text-slate-400">{key}</td>
                        <td className="py-2.5 pl-2 pr-4 text-right">
                          <button
                            onClick={() => copyToClipboard(key, guid)}
                            className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:text-white"
                          >
                            {copiedId === guid ? (
                              <Check className="h-3 w-3 text-emerald-400" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            Copy
                          </button>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={3} className="py-4 text-center text-slate-500">
                        No dynamic Pak keys registered yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Cross-Platform Python Watcher Guide */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 backdrop-blur-md">
            <h3 className="flex items-center gap-2 text-base font-bold text-white">
              <Play className="h-5 w-5 text-emerald-400" />
              Automated Patch Watcher Daemon (`scripts/watch_new_season.py`)
            </h3>
            <p className="mt-1 text-xs text-slate-300">
              Run this lightweight cross-platform daemon in the background to monitor Epic Games downloads,
              detect file stabilization, and auto-push keys from `config/aes_drop.json` into the live server:
            </p>
            <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-emerald-400">
              python3 scripts/watch_new_season.py --paks-dir "/path/to/Fortnite/Content/Paks" --backend-url "http://127.0.0.1:3000"
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: CALENDAR EVENTS & TIMELINE */}
      {activeTab === 'events' && (
        <div className="space-y-6">
          {eventTriggerMessage && (
            <div className="flex items-center gap-2 rounded-xl border border-indigo-500/40 bg-indigo-950/60 p-4 text-xs font-medium text-indigo-200">
              <Check className="h-4 w-4 text-indigo-400" />
              {eventTriggerMessage}
            </div>
          )}

          {/* Event Cards Grid */}
          {Object.keys(events).length === 0 ? (
            <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-10 text-center text-xs text-slate-400">
              No discovered calendar or event flags yet. Events will appear here after scanning real game files or adding a timeline override.
            </div>
          ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Object.entries(events).map(([eventName, ev]) => (
              <div
                key={eventName}
                className={`relative rounded-2xl border p-5 transition ${
                  ev.active
                    ? 'border-indigo-500/60 bg-gradient-to-br from-indigo-950/40 to-slate-900 shadow-lg shadow-indigo-500/10'
                    : 'border-slate-800 bg-slate-900/50'
                }`}
              >
                <div className="flex items-start justify-between">
                  <div>
                    <span
                      className={`inline-block rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                        ev.active ? 'bg-indigo-500 text-white' : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {ev.active ? 'Active on Timeline' : 'Inactive'}
                    </span>
                    <h4 className="mt-2 text-base font-bold text-white">
                      {eventName.replace(/^Event_/, '').replace(/_/g, ' ')}
                    </h4>
                    <code className="text-[11px] text-cyan-400">{eventName}</code>
                  </div>

                  <button
                    onClick={() => void handleToggleEvent(eventName, ev.active)}
                    className={`rounded-xl p-2.5 transition ${
                      ev.active
                        ? 'bg-rose-500/20 text-rose-300 hover:bg-rose-500/30'
                        : 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
                    }`}
                    title={ev.active ? 'Disable Event' : 'Activate Event'}
                  >
                    {ev.active ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                  </button>
                </div>

                <div className="mt-4 border-t border-slate-800/80 pt-3 text-[11px] text-slate-400">
                  <div className="flex items-center justify-between">
                    <span>In-Game Command:</span>
                    <button
                      onClick={() => copyToClipboard(`!event ${eventName} 1`, eventName)}
                      className="font-mono text-cyan-300 hover:underline"
                    >
                      !event {eventName} 1
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
          )}

          {/* In-Game Reflection Commands Reference */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 backdrop-blur-md">
            <h3 className="flex items-center gap-2 text-base font-bold text-white">
              <Flame className="h-5 w-5 text-amber-400" />
              In-Game C++20 Showcase Reflection Commands
            </h3>
            <p className="mt-1 text-xs text-slate-300">
              Type these commands into the Unreal Console (`~`) or in-game chat to trigger dynamic showcase actions
              without season hardcoding:
            </p>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                <code className="font-bold text-cyan-300">!give &lt;Weapon_ID&gt; [count]</code>
                <p className="mt-1 text-xs text-slate-400">
                  Dynamically adds weapon or ability definition into player inventory or spawns at feet.
                </p>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                <code className="font-bold text-cyan-300">!skin &lt;CID_CharacterID&gt;</code>
                <p className="mt-1 text-xs text-slate-400">
                  Instantly morphs active player pawn character mesh and cosmetic materials.
                </p>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                <code className="font-bold text-cyan-300">!emote &lt;EID_DanceID&gt;</code>
                <p className="mt-1 text-xs text-slate-400">
                  Plays dance animation montage on player pawn with audio sync.
                </p>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                <code className="font-bold text-cyan-300">!freeze</code>
                <p className="mt-1 text-xs text-slate-400">
                  Toggles world simulation dilation (0.0001 freeze vs 1.0 normal).
                </p>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                <code className="font-bold text-cyan-300">!freecam</code>
                <p className="mt-1 text-xs text-slate-400">
                  Detaches player camera for free-flight spectator showcase recording.
                </p>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                <code className="font-bold text-cyan-300">!god</code>
                <p className="mt-1 text-xs text-slate-400">
                  Enables infinite health, infinite shields, and infinite ammunition.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: HARDWARE & RHI TELEMETRY */}
      {activeTab === 'hardware' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 backdrop-blur-md">
              <span className="text-xs font-medium text-slate-400">Detected System Architecture</span>
              <p className="mt-1 text-xl font-bold text-white">{telemetry?.platform || 'Unknown'}</p>
              <span className="text-[11px] text-cyan-400">{telemetry?.cpu_cores || 4} Available CPU Cores</span>
            </div>
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 backdrop-blur-md">
              <span className="text-xs font-medium text-slate-400">Hardware Capability Tier</span>
              <p className="mt-1 text-xl font-bold text-emerald-400">{telemetry?.tier || 'Mid-Range'}</p>
              <span className="text-[11px] text-slate-400">RAM Ceiling: {telemetry?.buffer_limit_mb || 256} MB</span>
            </div>
            <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-5 backdrop-blur-md">
              <span className="text-xs font-medium text-slate-400">Container Scanning Strategy</span>
              <p className="mt-1 text-base font-bold text-indigo-300">{telemetry?.scan_strategy || 'Streaming'}</p>
              <span className="text-[11px] text-slate-400">Safe on low-spec laptops & cloud VPS</span>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6 backdrop-blur-md">
            <h3 className="flex items-center gap-2 text-base font-bold text-white">
              <Sliders className="h-5 w-5 text-cyan-400" />
              Graphics RHI & Client Hook Compatibility
            </h3>
            <p className="mt-1 text-xs text-slate-300">
              `ProjectR_Hook.dll` automatically detects the active graphics swapchain and injects the `F8` showcase
              trainer without crashing Intel iGPUs, NVIDIA RTX, AMD Radeon, or Apple Metal (DXVK / D3DMetal):
            </p>

            <div className="mt-4 space-y-2">
              {telemetry?.graphics_apis_supported.map((api) => (
                <div
                  key={api}
                  className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs"
                >
                  <span className="font-semibold text-white">{api}</span>
                  <span className="inline-flex items-center gap-1 font-medium text-emerald-400">
                    <Check className="h-3.5 w-3.5" />
                    Verified Compatible
                  </span>
                </div>
              ))}
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-4 text-xs text-slate-400">
              <div>
                Hotkey Shortcut: <kbd className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-white">F8</kbd> or <kbd className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-white">Insert</kbd>
              </div>
              <div>
                Universal Console Unlock: <kbd className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-white">~</kbd> (Tilde)
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
