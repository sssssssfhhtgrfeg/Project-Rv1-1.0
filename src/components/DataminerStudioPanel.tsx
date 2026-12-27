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
import { AppleSegmentedControl } from './AppleUiPrimitives';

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
      {/* Top Header */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#1C1C1E] p-5 sm:p-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#8E8E93]">
              Asset Explorer
            </p>
            <h2 className="mt-1 text-2xl font-semibold tracking-tight text-[#F5F5F7]">
              Dataminer Studio
            </h2>
            <p className="mt-1 max-w-2xl text-sm text-[#8E8E93]">
              Browse new-season asset diffs, manage AES keys, toggle calendar events, and inspect local scan settings.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => void refreshAll()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#2C2C2E] px-3.5 py-2 text-xs font-medium text-[#F5F5F7] transition hover:bg-[#3A3A3C]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-[#0A84FF]' : 'text-[#8E8E93]'}`} />
              Refresh
            </button>
            <a
              href="/api/dataminer/diff?format=markdown"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#2C2C2E] px-3.5 py-2 text-xs font-medium text-[#F5F5F7] transition hover:bg-[#3A3A3C]"
            >
              <FileText className="h-3.5 w-3.5 text-[#8E8E93]" />
              Markdown
            </a>
            <a
              href="/api/dataminer/diff?format=csv"
              download="projectr_season_diff.csv"
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0A84FF] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#2E96FF]"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </a>
          </div>
        </div>

        {/* Apple Segmented Control */}
        <div className="mt-5 max-w-xl">
          <AppleSegmentedControl
            options={[
              { id: 'diff', label: `Assets${diff ? ` (${allAssets.length})` : ''}` },
              { id: 'keys', label: 'AES Keys' },
              { id: 'events', label: 'Events' },
              { id: 'hardware', label: 'Hardware' },
            ]}
            value={activeTab}
            onChange={(v) => setActiveTab(v as 'diff' | 'keys' | 'events' | 'hardware')}
          />
        </div>
      </div>

      {/* TAB 1: ASSET DIFF EXPLORER */}
      {activeTab === 'diff' && (
        <div className="space-y-4">
          {commitMessage && (
            <div className="flex items-center gap-2 rounded-2xl border border-[#30D158]/25 bg-[#30D158]/10 p-3.5 text-xs font-medium text-[#30D158]">
              <Check className="h-4 w-4 shrink-0" />
              {commitMessage}
            </div>
          )}

          {/* Diff Metric Cards */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-2xl border border-white/[0.08] bg-[#1C1C1E] p-4">
              <span className="text-xs font-medium text-[#8E8E93]">New Discovered</span>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-[#F5F5F7]">{allAssets.length}</p>
              <span className="text-[11px] text-[#8E8E93]">Since baseline</span>
            </div>
            <div className="rounded-2xl border border-white/[0.08] bg-[#1C1C1E] p-4">
              <span className="text-xs font-medium text-[#8E8E93]">Cosmetics</span>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-[#F5F5F7]">{diff?.added_cosmetics.length || 0}</p>
              <span className="text-[11px] text-[#8E8E93]">Outfits, pickaxes, emotes</span>
            </div>
            <div className="rounded-2xl border border-white/[0.08] bg-[#1C1C1E] p-4">
              <span className="text-xs font-medium text-[#8E8E93]">Weapons</span>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-[#0A84FF]">{diff?.added_weapons.length || 0}</p>
              <span className="text-[11px] text-[#8E8E93]">Items & abilities</span>
            </div>
            <div className="rounded-2xl border border-white/[0.08] bg-[#1C1C1E] p-4">
              <span className="text-xs font-medium text-[#8E8E93]">Encrypted</span>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-[#FF453A]">{diff?.locked_containers_count || 0}</p>
              <span className="text-[11px] text-[#8E8E93]">Needs AES key</span>
            </div>
          </div>

          {/* Controls: Search, Filters & Commit Baseline */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8E8E93]" />
              <input
                type="text"
                placeholder="Search assets by name, ID, or container..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full rounded-xl border border-white/[0.08] bg-[#1C1C1E] py-2 pl-10 pr-4 text-xs text-[#F5F5F7] placeholder:text-[#636366] focus:border-[#0A84FF] focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl border border-white/[0.08] bg-[#1C1C1E] p-1">
                {(['all', 'cosmetics', 'weapons', 'encrypted'] as const).map((filter) => (
                  <button
                    key={filter}
                    onClick={() => setDiffFilter(filter)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize transition ${
                      diffFilter === filter
                        ? 'bg-[#2C2C2E] text-[#F5F5F7]'
                        : 'text-[#8E8E93] hover:text-[#F5F5F7]'
                    }`}
                  >
                    {filter}
                  </button>
                ))}
              </div>

              <button
                onClick={() => void handleCommitBaseline()}
                title="Saves discovered assets into the baseline so future scans show only new additions"
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#30D158]/15 px-3.5 py-2 text-xs font-medium text-[#30D158] transition hover:bg-[#30D158]/25"
              >
                <Check className="h-3.5 w-3.5" />
                Commit Baseline
              </button>
            </div>
          </div>

          {/* Asset Table / Cards */}
          <div className="overflow-hidden rounded-2xl border border-white/[0.08] bg-[#1C1C1E] backdrop-blur-md">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/[0.08] bg-[#2C2C2E]/60 text-[#8E8E93]">
                    <th className="py-3.5 pl-4 pr-2 font-medium">Asset Name & ID</th>
                    <th className="px-3 py-3.5 font-medium">Category</th>
                    <th className="px-3 py-3.5 font-medium">Rarity</th>
                    <th className="px-3 py-3.5 font-medium">Container & Encryption</th>
                    <th className="px-3 py-3.5 font-medium">In-Game Command</th>
                    <th className="py-3.5 pl-2 pr-4 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.07]">
                  {filteredAssets.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-12 text-center text-[#8E8E93]">
                        {allAssets.length === 0
                          ? 'No scanned assets yet. Run the local .pak/.utoc scanner on your Fortnite files to populate real discoveries.'
                          : 'No assets found matching the selected filter.'}
                      </td>
                    </tr>
                  ) : (
                    filteredAssets.map((asset) => (
                      <tr key={asset.id} className="transition hover:bg-[#2C2C2E]/40">
                        <td className="py-3.5 pl-4 pr-2">
                          <div className="font-semibold text-white">{asset.name}</div>
                          <code className="text-[11px] text-[#0A84FF]">{asset.id}</code>
                        </td>
                        <td className="px-3 py-3.5">
                          <span className="inline-block rounded-xl bg-[#2C2C2E] px-2 py-1 text-[11px] font-medium text-[#E5E5EA]">
                            {asset.category}
                          </span>
                        </td>
                        <td className="px-3 py-3.5">
                          <span
                            className={`inline-block rounded-xl px-2 py-0.5 text-[11px] font-bold ${
                              asset.rarity === 'Mythic'
                                ? 'bg-[#2C2C2E] text-[#F5F5F7] border border-white/[0.08]'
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
                          <div className="text-[11px] text-[#E5E5EA]">{asset.container_name}</div>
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
                              className="group inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#2C2C2E] px-2.5 py-1 text-[11px] font-mono text-[#F5F5F7] transition hover:bg-[#3A3A3C]"
                            >
                              <span>{asset.in_game_command}</span>
                              {copiedId === asset.id ? (
                                <Check className="h-3.5 w-3.5 text-[#30D158]" />
                              ) : (
                                <Copy className="h-3.5 w-3.5 opacity-60 group-hover:opacity-100" />
                              )}
                            </button>
                          ) : (
                            <span className="text-[#636366]">—</span>
                          )}
                        </td>
                        <td className="py-3.5 pl-2 pr-4 text-right">
                          {asset.category === 'Weapon' ? (
                            <span className="inline-flex items-center rounded-xl bg-[#2C2C2E] px-2.5 py-1 text-[11px] font-medium text-[#8E8E93]">
                              In-Game Only
                            </span>
                          ) : isCosmeticOwned(ownedTemplateIds, asset.id, unlockAllActive) ||
                            grantedId === asset.id ? (
                            <button
                              type="button"
                              disabled
                              className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-xl bg-[#30D158]/15 px-2.5 py-1 text-xs font-medium text-[#30D158]"
                            >
                              <Check className="h-3.5 w-3.5" />
                              Owned
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void grantAsset(asset)}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0A84FF] px-2.5 py-1 text-xs font-medium text-white transition hover:bg-[#2E96FF]"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              Grant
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
            <div className="flex items-center gap-2 rounded-2xl border border-[#0A84FF]/25 bg-[#0A84FF]/10 p-3.5 text-xs font-medium text-[#F5F5F7]">
              <Check className="h-4 w-4 text-[#0A84FF]" />
              {keyringMessage}
            </div>
          )}

          {/* Main Season AES Key Card */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#1C1C1E] p-5 sm:p-6">
            <h3 className="flex items-center gap-2 text-base font-semibold text-[#F5F5F7]">
              <Key className="h-4 w-4 text-[#0A84FF]" />
              Season Master AES Key
            </h3>
            <p className="mt-1 text-xs text-[#8E8E93]">
              32-byte hex key used to decrypt core game containers and hot-reload hooks without restarting.
            </p>

            <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
              <input
                type="text"
                value={mainKeyInput}
                onChange={(e) => setMainKeyInput(e.target.value)}
                placeholder="0x0000000000000000000000000000000000000000000000000000000000000000"
                className="flex-1 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/70 px-3.5 py-2.5 font-mono text-xs text-[#F5F5F7] placeholder:text-[#636366] focus:border-[#0A84FF] focus:outline-none"
              />
              <button
                onClick={() => void handleUpdateMainKey()}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0A84FF] px-5 py-2.5 text-xs font-semibold text-white transition hover:bg-[#2E96FF]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Hot-Reload Key
              </button>
            </div>
            <div className="mt-2 text-[11px] text-[#636366]">
              Last updated: {keyring?.updated_at || 'Never'}
            </div>
          </div>

          {/* Dynamic Per-Pak GUID Keys */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#1C1C1E] p-6 backdrop-blur-md">
            <h3 className="flex items-center gap-2 text-base font-semibold text-[#F5F5F7]">
              <Database className="h-4 w-4 text-[#0A84FF]" />
              Dynamic Container Keys
            </h3>
            <p className="mt-1 text-xs text-[#8E8E93]">
              Encrypted chunks and event containers require dedicated 32-byte GUID keys.
            </p>

            {/* Add Dynamic Key Form */}
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-5">
              <input
                type="text"
                placeholder="Pak GUID"
                value={newGuidInput}
                onChange={(e) => setNewGuidInput(e.target.value)}
                className="col-span-2 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/70 px-3.5 py-2 font-mono text-xs text-[#F5F5F7] placeholder:text-[#636366] focus:border-[#0A84FF] focus:outline-none"
              />
              <input
                type="text"
                placeholder="32-Byte Hex Key"
                value={newDynamicKeyInput}
                onChange={(e) => setNewDynamicKeyInput(e.target.value)}
                className="col-span-2 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/70 px-3.5 py-2 font-mono text-xs text-[#F5F5F7] placeholder:text-[#636366] focus:border-[#0A84FF] focus:outline-none"
              />
              <button
                onClick={() => void handleAddDynamicKey()}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#2C2C2E] px-4 py-2 text-xs font-semibold text-[#F5F5F7] transition hover:bg-[#3A3A3C]"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Key
              </button>
            </div>

            {/* Dynamic Keys List */}
            <div className="mt-4 overflow-hidden rounded-xl border border-white/[0.08]">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/[0.08] bg-[#2C2C2E]/50 text-[#8E8E93]">
                    <th className="py-2.5 pl-4 pr-2 font-medium">Pak GUID</th>
                    <th className="px-3 py-2.5 font-medium">AES Key</th>
                    <th className="py-2.5 pl-2 pr-4 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.07]">
                  {keyring && Object.keys(keyring.dynamic_keys).length > 0 ? (
                    Object.entries(keyring.dynamic_keys).map(([guid, key]) => (
                      <tr key={guid} className="hover:bg-[#2C2C2E]/30">
                        <td className="py-2.5 pl-4 pr-2 font-mono text-[#F5F5F7]">{guid}</td>
                        <td className="px-3 py-2.5 font-mono text-[#8E8E93]">{key}</td>
                        <td className="py-2.5 pl-2 pr-4 text-right">
                          <button
                            onClick={() => copyToClipboard(key, guid)}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#2C2C2E] px-2.5 py-1 text-[11px] text-[#E5E5EA] hover:bg-[#3A3A3C]"
                          >
                            {copiedId === guid ? (
                              <Check className="h-3 w-3 text-[#30D158]" />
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
                      <td colSpan={3} className="py-5 text-center text-[#8E8E93]">
                        No dynamic Pak keys registered yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Patch Watcher Guide */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#1C1C1E] p-5 sm:p-6">
            <h3 className="flex items-center gap-2 text-base font-semibold text-[#F5F5F7]">
              <Play className="h-4 w-4 text-[#30D158]" />
              Patch Watcher
            </h3>
            <p className="mt-1 text-xs text-[#8E8E93]">
              Monitor local downloads and automatically push new keys to the server:
            </p>
            <div className="mt-3 rounded-xl border border-white/[0.07] bg-[#0B0B0D] p-3 font-mono text-xs text-[#E5E5EA]">
              python3 scripts/watch_new_season.py --paks-dir "/path/to/Fortnite/Content/Paks" --backend-url "http://127.0.0.1:3000"
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: CALENDAR EVENTS & TIMELINE */}
      {activeTab === 'events' && (
        <div className="space-y-6">
          {eventTriggerMessage && (
            <div className="flex items-center gap-2 rounded-2xl border border-[#0A84FF]/25 bg-[#0A84FF]/10 p-3.5 text-xs font-medium text-[#F5F5F7]">
              <Check className="h-4 w-4 text-[#0A84FF]" />
              {eventTriggerMessage}
            </div>
          )}

          {/* Event Cards Grid */}
          {Object.keys(events).length === 0 ? (
            <div className="rounded-2xl border border-white/[0.08] bg-[#1C1C1E] p-10 text-center text-xs text-[#8E8E93]">
              No calendar or event flags discovered yet. Events appear after scanning game files or adding a timeline override.
            </div>
          ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {Object.entries(events).map(([eventName, ev]) => (
              <div
                key={eventName}
                className={`relative rounded-2xl border p-5 transition ${
                  ev.active
                    ? 'border-[#0A84FF]/40 bg-[#1C1C1E]'
                    : 'border-white/[0.08] bg-[#1C1C1E]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span
                      className={`inline-block rounded-lg px-2 py-0.5 text-[10px] font-semibold ${
                        ev.active ? 'bg-[#0A84FF]/20 text-[#0A84FF]' : 'bg-[#2C2C2E] text-[#8E8E93]'
                      }`}
                    >
                      {ev.active ? 'Active' : 'Inactive'}
                    </span>
                    <h4 className="mt-2 text-base font-semibold text-[#F5F5F7]">
                      {eventName.replace(/^Event_/, '').replace(/_/g, ' ')}
                    </h4>
                    <code className="text-[11px] text-[#8E8E93]">{eventName}</code>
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

                <div className="mt-4 border-t border-white/[0.08]/80 pt-3 text-[11px] text-[#8E8E93]">
                  <div className="flex items-center justify-between">
                    <span>In-Game Command:</span>
                    <button
                      onClick={() => copyToClipboard(`!event ${eventName} 1`, eventName)}
                      className="font-mono text-[#64D2FF] hover:underline"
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
          <div className="rounded-2xl border border-white/[0.08] bg-[#1C1C1E] p-6 backdrop-blur-md">
            <h3 className="flex items-center gap-2 text-base font-bold text-white">
              <Flame className="h-5 w-5 text-[#0A84FF]" />
              In-Game C++20 Showcase Reflection Commands
            </h3>
            <p className="mt-1 text-xs text-[#E5E5EA]">
              Type these commands into the Unreal Console (`~`) or in-game chat to trigger dynamic showcase actions
              without season hardcoding:
            </p>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-white/[0.08] bg-[#0B0B0D] p-3">
                <code className="font-bold text-[#64D2FF]">!give &lt;Weapon_ID&gt; [count]</code>
                <p className="mt-1 text-xs text-[#8E8E93]">
                  Dynamically adds weapon or ability definition into player inventory or spawns at feet.
                </p>
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-[#0B0B0D] p-3">
                <code className="font-bold text-[#64D2FF]">!skin &lt;CID_CharacterID&gt;</code>
                <p className="mt-1 text-xs text-[#8E8E93]">
                  Instantly morphs active player pawn character mesh and cosmetic materials.
                </p>
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-[#0B0B0D] p-3">
                <code className="font-bold text-[#64D2FF]">!emote &lt;EID_DanceID&gt;</code>
                <p className="mt-1 text-xs text-[#8E8E93]">
                  Plays dance animation montage on player pawn with audio sync.
                </p>
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-[#0B0B0D] p-3">
                <code className="font-bold text-[#64D2FF]">!freeze</code>
                <p className="mt-1 text-xs text-[#8E8E93]">
                  Toggles world simulation dilation (0.0001 freeze vs 1.0 normal).
                </p>
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-[#0B0B0D] p-3">
                <code className="font-bold text-[#64D2FF]">!freecam</code>
                <p className="mt-1 text-xs text-[#8E8E93]">
                  Detaches player camera for free-flight spectator showcase recording.
                </p>
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-[#0B0B0D] p-3">
                <code className="font-bold text-[#64D2FF]">!god</code>
                <p className="mt-1 text-xs text-[#8E8E93]">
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
            <div className="rounded-2xl border border-white/[0.08] bg-[#1C1C1E] p-5 backdrop-blur-md">
              <span className="text-xs font-medium text-[#8E8E93]">Detected System Architecture</span>
              <p className="mt-1 text-xl font-bold text-white">{telemetry?.platform || 'Unknown'}</p>
              <span className="text-[11px] text-[#0A84FF]">{telemetry?.cpu_cores || 4} Available CPU Cores</span>
            </div>
            <div className="rounded-2xl border border-white/[0.08] bg-[#1C1C1E] p-5 backdrop-blur-md">
              <span className="text-xs font-medium text-[#8E8E93]">Hardware Capability Tier</span>
              <p className="mt-1 text-xl font-bold text-emerald-400">{telemetry?.tier || 'Mid-Range'}</p>
              <span className="text-[11px] text-[#8E8E93]">RAM Ceiling: {telemetry?.buffer_limit_mb || 256} MB</span>
            </div>
            <div className="rounded-2xl border border-white/[0.08] bg-[#1C1C1E] p-5 backdrop-blur-md">
              <span className="text-xs font-medium text-[#8E8E93]">Container Scanning Strategy</span>
              <p className="mt-1 text-base font-semibold text-[#F5F5F7]">{telemetry?.scan_strategy || 'Streaming'}</p>
              <span className="text-[11px] text-[#8E8E93]">Safe on low-spec laptops &amp; cloud VPS</span>
            </div>
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-[#1C1C1E] p-6 backdrop-blur-md">
            <h3 className="flex items-center gap-2 text-base font-bold text-white">
              <Sliders className="h-5 w-5 text-[#0A84FF]" />
              Graphics RHI & Client Hook Compatibility
            </h3>
            <p className="mt-1 text-xs text-[#E5E5EA]">
              `ProjectR_Hook.dll` automatically detects the active graphics swapchain and injects the `F8` showcase
              trainer without crashing Intel iGPUs, NVIDIA RTX, AMD Radeon, or Apple Metal (DXVK / D3DMetal):
            </p>

            <div className="mt-4 space-y-2">
              {telemetry?.graphics_apis_supported.map((api) => (
                <div
                  key={api}
                  className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-[#0B0B0D] p-3 text-xs"
                >
                  <span className="font-semibold text-white">{api}</span>
                  <span className="inline-flex items-center gap-1 font-medium text-emerald-400">
                    <Check className="h-3.5 w-3.5" />
                    Verified Compatible
                  </span>
                </div>
              ))}
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-4 text-xs text-[#8E8E93]">
              <div>
                Hotkey Shortcut: <kbd className="rounded border border-white/[0.1] bg-[#2C2C2E] px-2 py-0.5 text-white">F8</kbd> or <kbd className="rounded border border-white/[0.1] bg-[#2C2C2E] px-2 py-0.5 text-white">Insert</kbd>
              </div>
              <div>
                Universal Console Unlock: <kbd className="rounded border border-white/[0.1] bg-[#2C2C2E] px-2 py-0.5 text-white">~</kbd> (Tilde)
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
