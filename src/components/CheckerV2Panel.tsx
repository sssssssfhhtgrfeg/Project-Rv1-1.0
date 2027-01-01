import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileJson,
  KeyRound,
  Link2,
  Plus,
  RefreshCw,
  Search,
  Server,
  Shield,
  Sparkles,
  Trash2,
  Trophy,
  UserCheck,
} from 'lucide-react';
import { AppleSegmentedControl } from './AppleUiPrimitives';

type ViewMode = 'summary' | 'full' | 'exclusives' | 'stw';
type PerkRarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary';

interface AccountRow {
  id: string;
  label: string;
  accountId: string;
  displayName: string;
  sourceType: 'local_projectr' | 'device_auth';
  platform: 'PC' | 'PlayStation' | 'Xbox' | 'Switch' | 'Mobile';
  hasEncryptedAuth: boolean;
  bindToBackend?: boolean;
  epicOwnedCount?: number;
  epicSyncedAt?: string;
}

interface BridgeStatus {
  activeAccount: {
    accountId: string;
    displayName: string;
    isEpicLinked: boolean;
    epicOwnedCount: number;
  };
  progressionMode: string;
  vbucks: number;
  crowns: number;
  rankedRank: string;
  epicOAuthClientConfigured: boolean;
  endpoints: {
    localHttp: string;
    exportAthenaUrl: string;
    fnggLinkUrl: string;
    ak47RenderUrl: string;
    hostsConfigUrl: string;
  };
  externalBotNote: string;
}

interface PrivacyState {
  hideName: boolean;
  hideAccountId: boolean;
  hideVbucks: boolean;
}

interface CheckedItem {
  id: string;
  templateId: string;
  name: string;
  category: string;
  rarity: string;
  series: string | null;
  iconUrl: string | null;
  seasonNum: number;
  introductionText: string;
  releaseSource: string;
  priceVbucks: number;
  exclusivityTier: 1 | 2 | 3;
  exclusiveReason: string | null;
  ogBadges: string[];
  variantTags: string[];
  isBuiltInEmote?: boolean;
  builtInEmoteOwner?: string | null;
  hasBuiltInEmote?: boolean;
  builtInEmoteName?: string | null;
}

interface CheckedSchematic {
  templateId: string;
  name: string;
  itemType: string;
  rarity: string;
  powerLevel: number;
  element: string;
  evolutionPath: string;
  isFounder: boolean;
  isLegacyDoubleElement: boolean;
  isModded6x: boolean;
  perks: Array<{ id: string; label: string; rarity: PerkRarity }>;
}

interface CheckerReport {
  generatedAt: string;
  viewMode: ViewMode;
  account: {
    displayName: string;
    accountId: string;
    accountLevel: number;
    seasonLevel: number;
    battlePassTier: number;
    crownWins: number;
    vbucks: number;
    vbucksPlatform: string;
    founderEdition: string;
    creationDate: string;
    eraBadge: string;
  };
  privacy: PrivacyState;
  ranked: Array<{ mode: string; current: string; peak: string; color: string }>;
  totals: {
    allReleasedItems: number;
    tier1Exclusives: number;
    tier2Special: number;
    tier3Standard: number;
    builtInEmotesShown: number;
    separateEmotesCount: number;
    estimatedValueVbucks: number;
    purgedExcluded: number;
  };
  items: CheckedItem[];
  exclusives: CheckedItem[];
  stw: {
    homebaseName: string;
    powerLevel: number;
    calculatedFortTotal: number;
    commanderLevel: number;
    venturesLevel: number;
    collectionBookLevel: number;
    founderEdition: string;
    ssdCompleted: { stonewood: number; plankerton: number; cannyValley: number; twinePeaks: number };
    mskClears: number;
    heroLoadout: { commander: string; teamPerk: string; supports: string[] };
    founderHeroesCount: number;
    mythicHeroesCount: number;
    survivors: { mythicLeads: number; maxSquads: number; matchedPersonalities: number; totalRegular: number; trapDurabilityBonusPct: number };
    backpack: { used: number; cap: number };
    storage: { used: number; cap: number };
    rareMaterials: Array<{ name: string; quantity: number }>;
    legacyT6Collectibles: Array<{ name: string; quantity: number }>;
    topSchematics: CheckedSchematic[];
  };
}

const PERK_COLOR: Record<PerkRarity, string> = {
  legendary: 'bg-amber-400',
  epic: 'bg-purple-500',
  rare: 'bg-sky-500',
  uncommon: 'bg-emerald-500',
  common: 'bg-zinc-400',
};

const RARITY_CLASS: Record<string, string> = {
  mythic: 'pr-rarity-legendary',
  legendary: 'pr-rarity-legendary',
  epic: 'pr-rarity-epic',
  dark: 'pr-rarity-epic',
  rare: 'pr-rarity-rare',
  icon: 'pr-rarity-rare',
  gaming: 'pr-rarity-rare',
};

export function CheckerV2Panel({ initialView = 'summary' }: { initialView?: ViewMode }) {
  const [view, setView] = useState<ViewMode>(initialView);
  const [report, setReport] = useState<CheckerReport | null>(null);
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [activeAccountId, setActiveAccountId] = useState('');
  const [privacy, setPrivacy] = useState<PrivacyState>({ hideName: false, hideAccountId: true, hideVbucks: false });
  const [search, setSearch] = useState('');
  const [tierFilter, setTierFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [loading, setLoading] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showPngPreview, setShowPngPreview] = useState(false);
  const [pngBust, setPngBust] = useState(0);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [newLabel, setNewLabel] = useState('');
  const [newAccountId, setNewAccountId] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newDeviceId, setNewDeviceId] = useState('');
  const [newSecret, setNewSecret] = useState('');
  const [newPlatform, setNewPlatform] = useState<AccountRow['platform']>('PC');

  const [showBridgeModal, setShowBridgeModal] = useState(false);
  const [bridgeStatus, setBridgeStatus] = useState<BridgeStatus | null>(null);
  const [connectTab, setConnectTab] = useState<'quick_bind' | 'device_auth' | 'auth_code' | 'json'>('quick_bind');
  const [bridgeCode, setBridgeCode] = useState('');
  const [bridgeCodeType, setBridgeCodeType] = useState<'auth_code' | 'exchange_code'>('auth_code');
  const [bridgeJsonText, setBridgeJsonText] = useState('');
  const [bridgeBindPrimary, setBridgeBindPrimary] = useState(true);
  const [bridgeClientId, setBridgeClientId] = useState('');
  const [bridgeClientSecret, setBridgeClientSecret] = useState('');
  const [bridgeBusy, setBridgeBusy] = useState(false);
  const [bridgeError, setBridgeError] = useState<string | null>(null);
  const [hostsSnippet, setHostsSnippet] = useState<string | null>(null);

  const loadBridgeStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/epic/bridge-status');
      const data = (await res.json()) as { ok?: boolean; status?: BridgeStatus };
      if (data?.ok && data.status) setBridgeStatus(data.status);
    } catch {
      // Ignore transient bridge status fetch errors
    }
  }, []);

  const loadAccounts = useCallback(async () => {
    const res = await fetch('/api/checker/accounts');
    const data = await res.json();
    if (data?.ok) {
      setAccounts(data.accounts || []);
      setActiveAccountId(data.activeAccountId || '');
      if (data.privacy) setPrivacy(data.privacy);
    }
  }, []);

  const loadReport = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ view, limit: view === 'full' ? '96' : '60' });
      if (search.trim()) qs.set('search', search.trim());
      if (tierFilter !== 'all') qs.set('tier', tierFilter);
      if (categoryFilter !== 'all') qs.set('category', categoryFilter);
      const res = await fetch(`/api/checker/profile?${qs.toString()}`);
      const data = await res.json();
      if (data?.ok) setReport(data.report);
    } finally {
      setLoading(false);
    }
  }, [view, search, tierFilter, categoryFilter]);

  useEffect(() => {
    void loadAccounts();
    void loadBridgeStatus();
  }, [loadAccounts, loadBridgeStatus]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadReport();
    }, 150);
    return () => clearTimeout(t);
  }, [loadReport]);

  const togglePrivacy = async (key: keyof PrivacyState) => {
    const next = { ...privacy, [key]: !privacy[key] };
    setPrivacy(next);
    const res = await fetch('/api/checker/privacy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    });
    if (res.ok) {
      await loadReport();
      setPngBust(Date.now());
    }
  };

  const switchAccount = async (accountId: string) => {
    const res = await fetch('/api/checker/accounts/active', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountId }),
    });
    if (res.ok) {
      setActiveAccountId(accountId);
      await loadReport();
      setPngBust(Date.now());
      setStatusMsg('Switched active account.');
      setTimeout(() => setStatusMsg(null), 2200);
    }
  };

  const removeAccount = async (id: string) => {
    const res = await fetch(`/api/checker/accounts/${encodeURIComponent(id)}`, { method: 'DELETE' });
    const data = await res.json();
    if (data?.ok) {
      setAccounts(data.accounts || []);
      setActiveAccountId(data.activeAccountId || '');
      await loadReport();
    }
  };

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/checker/accounts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        label: newLabel || newDisplayName,
        accountId: newAccountId,
        displayName: newDisplayName,
        deviceId: newDeviceId || undefined,
        secret: newSecret || undefined,
        platform: newPlatform,
      }),
    });
    const data = await res.json();
    if (data?.ok) {
      setAccounts(data.accounts || []);
      setActiveAccountId(data.activeAccountId || '');
      setShowAddModal(false);
      setNewLabel('');
      setNewAccountId('');
      setNewDisplayName('');
      setNewDeviceId('');
      setNewSecret('');
      await loadReport();
      setPngBust(Date.now());
      setStatusMsg('Account saved with AES-256-GCM encryption.');
      setTimeout(() => setStatusMsg(null), 2600);
    }
  };

  const [exportingFngg, setExportingFngg] = useState(false);
  const handleExportFngg = async (copyOnly = false) => {
    setExportingFngg(true);
    try {
      const targetId = activeAccountId || report?.account.accountId || 'ProjectR_OfflineUser';
      const resp = await fetch(`/api/project/accounts/${encodeURIComponent(targetId)}/fngg-link`);
      const data = (await resp.json()) as {
        ok?: boolean;
        url?: string;
        exportedCount?: number;
        bundleCount?: number;
        unmappedCount?: number;
        error?: string;
      };
      if (resp.ok && data.url && data.url.startsWith('https://fortnite.gg/')) {
        if (copyOnly) {
          await navigator.clipboard.writeText(data.url);
          setStatusMsg(`Copied Fortnite.gg link (${data.exportedCount ?? 0} items + ${data.bundleCount ?? 0} bundles).`);
        } else {
          const anchor = document.createElement('a');
          anchor.href = data.url;
          anchor.target = '_blank';
          anchor.rel = 'noopener noreferrer';
          document.body.appendChild(anchor);
          anchor.click();
          document.body.removeChild(anchor);
          setStatusMsg(
            `Opened Fortnite.gg (${data.exportedCount ?? 0} items, ${data.bundleCount ?? 0} bundles).`,
          );
        }
        setTimeout(() => setStatusMsg(null), 3500);
      } else if (resp.ok && data.url) {
        setStatusMsg('The backend returned an unexpected Fortnite.gg link.');
        setTimeout(() => setStatusMsg(null), 3500);
      } else {
        setStatusMsg(data.error || 'Failed to export Fortnite.gg link.');
        setTimeout(() => setStatusMsg(null), 3000);
      }
    } catch {
      setStatusMsg('Could not reach backend for Fortnite.gg link export.');
      setTimeout(() => setStatusMsg(null), 3000);
    } finally {
      setExportingFngg(false);
    }
  };

  const handleEpicBridgeConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setBridgeBusy(true);
    setBridgeError(null);
    try {
      const mode =
        connectTab === 'json'
          ? 'athena_json'
          : connectTab === 'auth_code'
            ? bridgeCodeType
            : connectTab;
      const res = await fetch('/api/epic/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode,
          accountId: newAccountId || undefined,
          displayName: newDisplayName || undefined,
          label: newLabel || undefined,
          deviceId: newDeviceId || undefined,
          secret: newSecret || undefined,
          code: bridgeCode || undefined,
          jsonText: bridgeJsonText || undefined,
          platform: newPlatform,
          bindToBackend: true,
          bindAsPrimary: bridgeBindPrimary,
          epicClientId: bridgeClientId || undefined,
          epicClientSecret: bridgeClientSecret || undefined,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; message?: string; error?: string };
      if (!res.ok || !data.ok) {
        setBridgeError(data.error || 'Failed to connect Epic account.');
        return;
      }
      setStatusMsg(data.message || 'Connected Epic account to Project R backend & bot.');
      setShowBridgeModal(false);
      setBridgeCode('');
      setNewDeviceId('');
      setNewSecret('');
      setBridgeClientSecret('');
      await Promise.all([loadAccounts(), loadReport(), loadBridgeStatus()]);
      setPngBust(Date.now());
      setTimeout(() => setStatusMsg(null), 4500);
    } catch (err) {
      setBridgeError(err instanceof Error ? err.message : 'Network error connecting Epic account.');
    } finally {
      setBridgeBusy(false);
    }
  };

  const handleResyncBridge = async () => {
    setBridgeBusy(true);
    setBridgeError(null);
    try {
      const res = await fetch('/api/epic/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId: activeAccountId || undefined }),
      });
      const data = (await res.json()) as { ok?: boolean; message?: string; error?: string };
      if (data.ok) {
        setStatusMsg(data.message || 'Re-synced connected Epic account.');
        await Promise.all([loadAccounts(), loadReport(), loadBridgeStatus()]);
        setPngBust(Date.now());
      } else {
        setBridgeError(data.error || 'Sync failed.');
      }
    } finally {
      setBridgeBusy(false);
    }
  };

  const toggleHostsSnippet = async () => {
    if (hostsSnippet) {
      setHostsSnippet(null);
      return;
    }
    const res = await fetch('/api/epic/hosts-config');
    if (res.ok) setHostsSnippet(await res.text());
  };

  const downloadAthenaJson = () => {
    const a = document.createElement('a');
    a.href = `/api/epic/export-athena?accountId=${encodeURIComponent(activeAccountId || '')}`;
    a.download = `athena_${activeAccountId || 'projectr'}.json`;
    a.click();
  };

  const renderUrl = `/api/checker/render.png?view=${view}&t=${pngBust}`;

  const downloadCompositePng = () => {
    const a = document.createElement('a');
    a.href = renderUrl;
    a.download = `projectr_checker_${view}.png`;
    a.click();
  };

  const itemsToDisplay = view === 'exclusives' ? report?.exclusives || [] : report?.items || [];

  return (
    <div className="space-y-6">
      {/* Top Toolbar */}
      <div className="pr-card p-6 md:p-7">
        <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="text-[12px] font-medium text-[#8E8E93]">
              Saved Accounts &amp; Privacy
            </p>
            <h2 className="mt-0.5 text-[22px] font-bold tracking-[-0.02em] text-[#F5F5F7] sm:text-[26px]">
              {report?.account.displayName || 'ProjectRPlayer'}
            </h2>
            {report && (
              <p className="mt-1 text-[13px] text-[#8E8E93] tabular-nums">
                {report.account.accountId} · Created {report.account.creationDate} · {report.account.founderEdition} · Lv {report.account.accountLevel} ·{' '}
                {report.privacy.hideVbucks ? '•••• V-Bucks' : `${report.account.vbucks.toLocaleString()} V-Bucks`}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => {
                setBridgeError(null);
                setShowBridgeModal(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-3.5 py-2 text-[13px] font-semibold text-white transition cursor-pointer"
            >
              <Link2 className="h-3.5 w-3.5" /> Connect Epic &amp; Bot Bridge
            </button>
            <button
              onClick={downloadAthenaJson}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#2C2C2E] hover:bg-[#3A3A3C] px-3.5 py-2 text-[13px] font-medium text-[#F5F5F7] transition cursor-pointer"
              title="Download MCP athena.json bound to this Epic account for AK47 / Fortnite.gg / external checkers"
            >
              <FileJson className="h-3.5 w-3.5 text-[#30D158]" /> athena.json
            </button>
            <button
              onClick={() => setShowAddModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#2C2C2E] hover:bg-[#3A3A3C] px-3.5 py-2 text-[13px] font-medium text-[#F5F5F7] transition cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" /> Accounts ({accounts.length})
            </button>
            <button
              onClick={() => void handleExportFngg(false)}
              disabled={exportingFngg}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#2C2C2E] hover:bg-[#3A3A3C] px-3.5 py-2 text-[13px] font-medium text-[#F5F5F7] transition cursor-pointer disabled:opacity-50"
            >
              <ExternalLink className="h-3.5 w-3.5 text-[#0A84FF]" /> {exportingFngg ? 'Exporting...' : 'Fortnite.gg'}
            </button>
            <button
              onClick={() => {
                setPngBust(Date.now());
                setShowPngPreview(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#2C2C2E] hover:bg-[#3A3A3C] px-3.5 py-2 text-[13px] font-medium text-[#F5F5F7] transition cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5 text-[#8E8E93]" /> Preview Image
            </button>
            <button
              onClick={downloadCompositePng}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0A84FF] hover:bg-[#2E96FF] px-4 py-2 text-[13px] font-semibold text-white transition cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" /> Export PNG
            </button>
          </div>
        </div>

        {/* Account Switcher & Privacy Toggles */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] pt-4">
          <div className="flex flex-wrap items-center gap-2">
            {accounts.map((acct) => (
              <button
                key={acct.id}
                onClick={() => void switchAccount(acct.accountId)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                  acct.accountId === activeAccountId
                    ? 'bg-white text-black'
                    : 'border border-white/[0.08] bg-[#2C2C2E] text-[#a1a1a6] hover:text-[#f5f5f7]'
                }`}
              >
                <UserCheck className="h-3 w-3" />
                {acct.displayName}
                {acct.hasEncryptedAuth && <KeyRound className="h-2.5 w-2.5 opacity-70" />}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(['hideName', 'hideAccountId', 'hideVbucks'] as const).map((k) => {
              const label = k === 'hideName' ? 'Name' : k === 'hideAccountId' ? 'ID' : 'V-Bucks';
              const active = privacy[k];
              return (
                <button
                  key={k}
                  onClick={() => void togglePrivacy(k)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                    active
                      ? 'border-[#2997ff]/50 bg-[#2997ff]/15 text-[#64d2ff]'
                      : 'border-white/[0.08] bg-[#2C2C2E] text-[#a1a1a6] hover:text-[#f5f5f7]'
                  }`}
                >
                  {active ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                  {active ? `Hiding ${label}` : label}
                </button>
              );
            })}
          </div>
        </div>

        {statusMsg && (
          <p className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-[#30d158]">
            <Check className="h-3.5 w-3.5" /> {statusMsg}
          </p>
        )}

        {/* Ranked Strip */}
        {report && (
          <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
            {report.ranked.map((r) => (
              <div key={r.mode} className="rounded-2xl border border-white/[0.08] bg-[#2C2C2E] px-3.5 py-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[#a1a1a6]">{r.mode}</span>
                  <Trophy className="h-3 w-3 text-[#f5c451]" />
                </div>
                <p className="mt-0.5 text-sm font-bold text-[#f5f5f7]">{r.current}</p>
                <p className="text-[10px] text-[#6e6e73]">Peak: {r.peak}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* View Switcher + Summary Counters */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="w-full sm:w-auto sm:min-w-[420px]">
          <AppleSegmentedControl
            options={[
              { id: 'summary', label: 'Summary' },
              { id: 'full', label: 'Full Locker' },
              { id: 'exclusives', label: 'Exclusives' },
              { id: 'stw', label: 'STW' },
            ]}
            value={view}
            onChange={(v) => setView(v as ViewMode)}
          />
        </div>

        {report && (
          <div className="flex flex-wrap items-center gap-4 text-xs text-[#a1a1a6]">
            <span>
              <strong className="text-[#f5f5f7]">{report.totals.allReleasedItems.toLocaleString()}</strong> released
            </span>
            <span>
              <strong className="text-[#f5c451]">{report.totals.tier1Exclusives}</strong> Tier 1
            </span>
            <span>
              <strong className="text-[#64d2ff]">{report.totals.separateEmotesCount.toLocaleString()}</strong> emotes{' '}
              <span className="text-[#6e6e73]">(+{report.totals.builtInEmotesShown} built-in)</span>
            </span>
            <span>
              <strong className="text-[#30d158]">{report.totals.purgedExcluded}</strong> purged
            </span>
          </div>
        )}
      </div>

      {/* STW Deep Dive View */}
      {view === 'stw' && report ? (
        <div className="space-y-5">
          <div className="grid gap-4 md:grid-cols-4">
            <div className="pr-card p-5">
              <p className="text-[11px] font-bold tracking-[0.14em] text-[#a1a1a6] uppercase">Power Level</p>
              <p className="mt-1 text-3xl font-bold text-[#f5c451]">PL {report.stw.powerLevel}</p>
              <p className="mt-1 text-xs text-[#6e6e73]">F.O.R.T. {report.stw.calculatedFortTotal} · Cmdr {report.stw.commanderLevel}</p>
            </div>
            <div className="pr-card p-5">
              <p className="text-[11px] font-bold tracking-[0.14em] text-[#a1a1a6] uppercase">Survivor Squads</p>
              <p className="mt-1 text-3xl font-bold text-[#f5f5f7]">
                {report.stw.survivors.mythicLeads}/{report.stw.survivors.maxSquads}
              </p>
              <p className="mt-1 text-xs text-[#30d158]">{report.stw.survivors.trapDurabilityBonusPct}% Trap Durability</p>
            </div>
            <div className="pr-card p-5">
              <p className="text-[11px] font-bold tracking-[0.14em] text-[#a1a1a6] uppercase">Progress &amp; MSK</p>
              <p className="mt-1 text-2xl font-bold text-[#f5f5f7]">Ventures {report.stw.venturesLevel}</p>
              <p className="mt-1 text-xs text-[#a1a1a6]">
                SSD {report.stw.ssdCompleted.stonewood}/{report.stw.ssdCompleted.plankerton}/{report.stw.ssdCompleted.cannyValley}/{report.stw.ssdCompleted.twinePeaks} · MSK {report.stw.mskClears}
              </p>
            </div>
            <div className="pr-card p-5">
              <p className="text-[11px] font-bold tracking-[0.14em] text-[#a1a1a6] uppercase">Armory &amp; Collection</p>
              <p className="mt-1 text-2xl font-bold text-[#f5f5f7]">CB Lv {report.stw.collectionBookLevel}</p>
              <p className="mt-1 text-xs text-[#a1a1a6]">
                BP {report.stw.backpack.used}/{report.stw.backpack.cap} · Storage {report.stw.storage.used}/{report.stw.storage.cap}
              </p>
            </div>
          </div>

          <div className="pr-card p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-lg font-bold text-[#f5f5f7]">Hero Loadout &amp; Rare Materials</h3>
                <p className="mt-0.5 text-sm text-[#a1a1a6]">
                  Commander <span className="text-[#f5f5f7] font-semibold">{report.stw.heroLoadout.commander}</span> · Team Perk{' '}
                  <span className="text-[#64d2ff]">{report.stw.heroLoadout.teamPerk}</span> · {report.stw.founderHeroesCount} Founder · {report.stw.mythicHeroesCount} Mythic
                </p>
              </div>
              {report.stw.legacyT6Collectibles.length > 0 && (
                <span className="rounded-full border border-white/[0.1] bg-[#2C2C2E] px-3 py-1 text-xs font-bold text-[#F5F5F7]">
                  Legacy T6 Collectibles Detected
                </span>
              )}
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              {report.stw.rareMaterials.map((m) => (
                <div key={m.name} className="rounded-xl border border-white/[0.08] bg-[#2C2C2E] px-3 py-2 text-xs">
                  <span className="text-[#a1a1a6]">{m.name}</span>{' '}
                  <span className="ml-1 font-bold text-[#f5f5f7]">×{m.quantity}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {report.stw.topSchematics.map((s) => (
              <div key={s.templateId} className="pr-card p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-[#f5f5f7]">{s.name}</p>
                    <p className="text-xs text-[#a1a1a6]">
                      PL {s.powerLevel} · {s.element} · {s.evolutionPath.toUpperCase()}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {s.isFounder && (
                      <span className="rounded-full bg-[#f5c451] px-2 py-0.5 text-[10px] font-bold text-black">FOUNDER</span>
                    )}
                    {s.isLegacyDoubleElement && (
                      <span className="rounded-full bg-rose-500 px-2 py-0.5 text-[10px] font-bold text-white">LEGACY 2X</span>
                    )}
                    {s.isModded6x && (
                      <span className="rounded-full bg-[#2997ff] px-2 py-0.5 text-[10px] font-bold text-white">MOD 6X</span>
                    )}
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  {s.perks.map((p) => (
                    <span
                      key={p.id}
                      title={`${p.label} (${p.rarity})`}
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-[#2C2C2E] px-2.5 py-1 text-[10px] text-[#f5f5f7]"
                    >
                      <span className={`h-2 w-2 rounded-full ${PERK_COLOR[p.rarity]}`} />
                      {p.label}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        /* Interactive BR & Ecosystem Locker Explorer */
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#6e6e73]" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search released skins, OG styles, hardware exclusives, IDs…"
                className="w-full rounded-full border border-white/[0.08] bg-[#1C1C1E] py-2.5 pr-4 pl-10 text-sm text-[#f5f5f7] placeholder-[#6e6e73] focus:border-[#2997ff] focus:outline-none"
              />
            </div>
            <select
              value={tierFilter}
              onChange={(e) => setTierFilter(e.target.value)}
              className="rounded-full border border-white/[0.08] bg-[#1C1C1E] px-4 py-2.5 text-xs font-medium text-[#f5f5f7] focus:border-[#2997ff] focus:outline-none"
            >
              <option value="all">All Tiers</option>
              <option value="1">Tier 1: Ultra-Rare / Exclusive</option>
              <option value="2">Tier 2: Crew / Starter / Event</option>
              <option value="3">Tier 3: Standard &amp; Series</option>
            </select>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="rounded-full border border-white/[0.08] bg-[#1C1C1E] px-4 py-2.5 text-xs font-medium text-[#f5f5f7] focus:border-[#2997ff] focus:outline-none"
            >
              <option value="all">All Categories</option>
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
              <option value="music_packs">Music Packs</option>
              <option value="loading_screens">Loading Screens</option>
              <option value="kicks">Kicks</option>
              <option value="sidekicks">Sidekicks</option>
              <option value="auras">Auras</option>
              <option value="jam_tracks">Jam Tracks</option>
              <option value="instruments">Instruments</option>
              <option value="vehicles">Vehicles</option>
              <option value="lego">LEGO</option>
              <option value="fall_guys">Fall Guys</option>
              <option value="banners">Banners</option>
            </select>
            <button
              onClick={() => void loadReport()}
              className="inline-flex items-center justify-center rounded-full border border-white/[0.08] bg-[#1C1C1E] p-2.5 text-[#a1a1a6] transition hover:text-[#f5f5f7]"
              title="Refresh"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
            {itemsToDisplay.map((item) => (
              <div
                key={item.templateId}
                title={`${item.name}\nSource: ${item.releaseSource}\n${item.introductionText}${item.variantTags.length ? `\nVariants: ${item.variantTags.join(', ')}` : ''}${item.builtInEmoteName ? `\nBuilt-in Emote: ${item.builtInEmoteName}` : ''}${item.isBuiltInEmote ? `\nBuilt-in emote for: ${item.builtInEmoteOwner || 'its cosmetic'}` : ''}`}
                className={`pr-show-card relative flex flex-col overflow-hidden p-3 ${RARITY_CLASS[item.rarity.toLowerCase()] || 'pr-rarity-dark'}`}
              >
                <div className="flex items-start justify-between gap-1">
                  {item.ogBadges[0] ? (
                    <span className="rounded-full bg-[#f5c451] px-2 py-0.5 text-[9px] font-extrabold text-black">
                      {item.ogBadges[0]}
                    </span>
                  ) : item.exclusivityTier === 1 ? (
                    <span className="rounded-full bg-white/15 px-2 py-0.5 text-[9px] font-bold text-[#f5f5f7]">T1</span>
                  ) : (
                    <span />
                  )}
                  {item.hasBuiltInEmote && (
                    <span
                      title={`Built-in emote: ${item.builtInEmoteName}`}
                      className="rounded-full bg-[#2997ff] px-1.5 py-0.5 text-[9px] font-bold text-white"
                    >
                      BI
                    </span>
                  )}
                  {item.isBuiltInEmote && (
                    <span
                      title={`Built-in emote for ${item.builtInEmoteOwner || 'its cosmetic'}`}
                      className="rounded-full bg-[#5e5ce6] px-1.5 py-0.5 text-[9px] font-bold text-white"
                    >
                      BI
                    </span>
                  )}
                </div>
                <div className="my-2 flex h-24 items-center justify-center">
                  {item.iconUrl ? (
                    <img
                      src={item.iconUrl}
                      alt={item.name}
                      loading="lazy"
                      className="max-h-full max-w-full object-contain drop-shadow-lg"
                    />
                  ) : (
                    <Shield className="h-8 w-8 text-white/25" />
                  )}
                </div>
                <p className="truncate text-xs font-bold text-[#f5f5f7]">{item.name}</p>
                <p className="truncate text-[10px] text-[#a1a1a6]">{item.releaseSource}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Multi-Account Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md">
          <div className="pr-card w-full max-w-lg p-6">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-[#f5f5f7]">Saved Accounts &amp; Encrypted Device Auth</h3>
              <button onClick={() => setShowAddModal(false)} className="text-sm text-[#a1a1a6] hover:text-white">
                Close
              </button>
            </div>
            <p className="mt-1 text-xs text-[#a1a1a6]">
              Device Auth secrets are encrypted at rest with <span className="font-mono text-[#64d2ff]">AES-256-GCM</span>.
            </p>
            <div className="mt-4 space-y-2">
              {accounts.map((a) => (
                <div key={a.id} className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-[#2C2C2E] px-3.5 py-2.5 text-xs">
                  <div>
                    <p className="font-semibold text-[#f5f5f7]">{a.displayName} <span className="text-[#6e6e73]">({a.platform})</span></p>
                    <p className="font-mono text-[10px] text-[#a1a1a6]">{a.accountId} · {a.hasEncryptedAuth ? 'Encrypted' : 'Local'}</p>
                  </div>
                  {accounts.length > 1 && (
                    <button onClick={() => void removeAccount(a.id)} className="text-rose-400 hover:text-rose-300">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
            <form onSubmit={handleSaveAccount} className="mt-5 space-y-3 border-t border-white/[0.08] pt-4">
              <div className="grid grid-cols-2 gap-2.5">
                <input required value={newDisplayName} onChange={(e) => setNewDisplayName(e.target.value)} placeholder="Display Name" className="rounded-xl border border-white/[0.08] bg-[#2C2C2E] px-3 py-2 text-xs text-[#f5f5f7]" />
                <input required value={newAccountId} onChange={(e) => setNewAccountId(e.target.value)} placeholder="Account ID" className="rounded-xl border border-white/[0.08] bg-[#2C2C2E] px-3 py-2 text-xs text-[#f5f5f7]" />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <input value={newLabel} onChange={(e) => setNewLabel(e.target.value)} placeholder="Label (optional)" className="rounded-xl border border-white/[0.08] bg-[#2C2C2E] px-3 py-2 text-xs text-[#f5f5f7]" />
                <select value={newPlatform} onChange={(e) => setNewPlatform(e.target.value as AccountRow['platform'])} className="rounded-xl border border-white/[0.08] bg-[#2C2C2E] px-3 py-2 text-xs text-[#f5f5f7]">
                  <option value="PC">PC</option>
                  <option value="PlayStation">PlayStation</option>
                  <option value="Xbox">Xbox</option>
                  <option value="Switch">Switch</option>
                  <option value="Mobile">Mobile</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <input value={newDeviceId} onChange={(e) => setNewDeviceId(e.target.value)} placeholder="Device ID (optional)" className="rounded-xl border border-white/[0.08] bg-[#2C2C2E] px-3 py-2 text-xs text-[#f5f5f7]" />
                <input type="password" value={newSecret} onChange={(e) => setNewSecret(e.target.value)} placeholder="Secret (AES-256-GCM)" className="rounded-xl border border-white/[0.08] bg-[#2C2C2E] px-3 py-2 text-xs text-[#f5f5f7]" />
              </div>
              <button type="submit" className="w-full rounded-full bg-[#2997ff] py-2.5 text-xs font-semibold text-white hover:bg-[#3aa3ff]">
                Save Account
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Epic Connect & Bot Bridge Modal */}
      {showBridgeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md">
          <div className="pr-card max-h-[92vh] w-full max-w-2xl overflow-y-auto p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-bold text-[#f5f5f7]">Connect Epic to Project R Backend &amp; AK47 Bot</h3>
                <p className="mt-1 text-xs text-[#a1a1a6]">
                  Bind your Epic Account ID or Device Auth to <span className="font-mono text-[#64d2ff]">:3551</span> so your merged Project R locker (24,900+ cosmetics, OG styles, Unreal #1, 250k V-Bucks) serves on both your backend and Discord bot.
                </p>
              </div>
              <button onClick={() => setShowBridgeModal(false)} className="text-sm text-[#a1a1a6] hover:text-white">
                Close
              </button>
            </div>

            {bridgeStatus && (
              <div className="mt-4 rounded-2xl border border-white/[0.08] bg-[#2C2C2E] p-3.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Server className="h-4 w-4 text-[#30d158]" />
                    <span className="font-semibold text-[#f5f5f7]">
                      Bound: {bridgeStatus.activeAccount.displayName} ({bridgeStatus.activeAccount.accountId})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleResyncBridge()}
                    disabled={bridgeBusy}
                    className="inline-flex items-center gap-1 rounded-full bg-white/10 px-3 py-1 text-[11px] font-medium text-[#f5f5f7] hover:bg-white/20 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3 w-3 ${bridgeBusy ? 'animate-spin' : ''}`} /> Re-Sync Now
                  </button>
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-[#a1a1a6]">
                  {bridgeStatus.externalBotNote}
                </p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={downloadAthenaJson}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#1C1C1E] px-2.5 py-1.5 text-[11px] font-medium text-[#30d158] hover:bg-black"
                  >
                    <FileJson className="h-3 w-3" /> Download MCP athena.json
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportFngg(true)}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#1C1C1E] px-2.5 py-1.5 text-[11px] font-medium text-[#64d2ff] hover:bg-black"
                  >
                    <Copy className="h-3 w-3" /> Copy Fortnite.gg Link
                  </button>
                  <button
                    type="button"
                    onClick={() => void toggleHostsSnippet()}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#1C1C1E] px-2.5 py-1.5 text-[11px] font-medium text-[#f5c451] hover:bg-black"
                  >
                    <Server className="h-3 w-3" /> {hostsSnippet ? 'Hide Proxy/Hosts Config' : 'Proxy / Redirect Config'}
                  </button>
                </div>
                {hostsSnippet && (
                  <pre className="mt-3 max-h-40 overflow-auto rounded-xl bg-black/70 p-3 font-mono text-[10px] text-[#d1d1d6]">
                    {hostsSnippet}
                  </pre>
                )}
              </div>
            )}

            <div className="mt-4 flex flex-wrap gap-2">
              {(
                [
                  { id: 'quick_bind', label: 'Epic Account ID Bind' },
                  { id: 'device_auth', label: 'Device Auth' },
                  { id: 'auth_code', label: 'Auth / Exchange Code' },
                  { id: 'json', label: 'Import JSON (AK47 / athena.json)' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setConnectTab(tab.id);
                    setBridgeError(null);
                  }}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                    connectTab === tab.id
                      ? 'bg-[#0A84FF] text-white'
                      : 'bg-[#2C2C2E] text-[#a1a1a6] hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <form onSubmit={handleEpicBridgeConnect} className="mt-4 space-y-3">
              {(connectTab === 'quick_bind' || connectTab === 'device_auth') && (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <input
                    required
                    value={newAccountId}
                    onChange={(e) => setNewAccountId(e.target.value)}
                    placeholder="Epic Account ID (32-hex ID)"
                    className="rounded-xl border border-white/[0.08] bg-[#2C2C2E] px-3 py-2 text-xs text-[#f5f5f7]"
                  />
                  <input
                    value={newDisplayName}
                    onChange={(e) => setNewDisplayName(e.target.value)}
                    placeholder="Display Name (e.g. [EPIC] mcarmiela)"
                    className="rounded-xl border border-white/[0.08] bg-[#2C2C2E] px-3 py-2 text-xs text-[#f5f5f7]"
                  />
                </div>
              )}

              {connectTab === 'device_auth' && (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <input
                    required
                    value={newDeviceId}
                    onChange={(e) => setNewDeviceId(e.target.value)}
                    placeholder="Device ID"
                    className="rounded-xl border border-white/[0.08] bg-[#2C2C2E] px-3 py-2 text-xs text-[#f5f5f7]"
                  />
                  <input
                    required
                    type="password"
                    value={newSecret}
                    onChange={(e) => setNewSecret(e.target.value)}
                    placeholder="Device Auth Secret (AES-256-GCM)"
                    className="rounded-xl border border-white/[0.08] bg-[#2C2C2E] px-3 py-2 text-xs text-[#f5f5f7]"
                  />
                </div>
              )}

              {connectTab === 'auth_code' && (
                <div className="space-y-2.5">
                  <div className="flex gap-2">
                    <select
                      value={bridgeCodeType}
                      onChange={(e) => setBridgeCodeType(e.target.value as 'auth_code' | 'exchange_code')}
                      className="rounded-xl border border-white/[0.08] bg-[#2C2C2E] px-3 py-2 text-xs text-[#f5f5f7]"
                    >
                      <option value="auth_code">Authorization Code</option>
                      <option value="exchange_code">Exchange Code</option>
                    </select>
                    <input
                      required
                      value={bridgeCode}
                      onChange={(e) => setBridgeCode(e.target.value)}
                      placeholder="Paste Epic authorizationCode or exchangeCode"
                      className="flex-1 rounded-xl border border-white/[0.08] bg-[#2C2C2E] px-3 py-2 text-xs text-[#f5f5f7]"
                    />
                  </div>
                </div>
              )}

              {connectTab === 'json' && (
                <textarea
                  required
                  rows={5}
                  value={bridgeJsonText}
                  onChange={(e) => setBridgeJsonText(e.target.value)}
                  placeholder='Paste Device Auth JSON {"accountId":"...","deviceId":"...","secret":"..."} OR an Epic athena.json QueryProfile'
                  className="w-full rounded-xl border border-white/[0.08] bg-[#2C2C2E] p-3 font-mono text-[11px] text-[#f5f5f7]"
                />
              )}

              {(connectTab === 'device_auth' || connectTab === 'auth_code') &&
                !bridgeStatus?.epicOAuthClientConfigured && (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] text-amber-200">
                    <p className="font-semibold">Optional Live Epic Cloud Sync Client</p>
                    <p className="mt-0.5 text-amber-100/80">
                      Server env keys (`LOBBY_BOT_EPIC_CLIENT_ID` / `SECRET`) aren&apos;t set. Device Auth will still encrypt &amp; bind your Project R locker cleanly, or pass OAuth client credentials below for one-shot Epic cloud sync (never saved to disk):
                    </p>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <input
                        value={bridgeClientId}
                        onChange={(e) => setBridgeClientId(e.target.value)}
                        placeholder="Optional OAuth Client ID"
                        className="rounded-lg border border-white/[0.08] bg-black/40 px-2.5 py-1.5 text-[11px] text-[#f5f5f7]"
                      />
                      <input
                        type="password"
                        value={bridgeClientSecret}
                        onChange={(e) => setBridgeClientSecret(e.target.value)}
                        placeholder="Optional OAuth Client Secret"
                        className="rounded-lg border border-white/[0.08] bg-black/40 px-2.5 py-1.5 text-[11px] text-[#f5f5f7]"
                      />
                    </div>
                  </div>
                )}

              <label className="flex items-center gap-2 text-xs text-[#a1a1a6]">
                <input
                  type="checkbox"
                  checked={bridgeBindPrimary}
                  onChange={(e) => setBridgeBindPrimary(e.target.checked)}
                  className="rounded border-white/20 bg-[#2C2C2E]"
                />
                Set as Primary Account on Portal Vault &amp; Sync `athena.json`
              </label>

              {bridgeError && <p className="text-xs font-medium text-rose-400">{bridgeError}</p>}

              <button
                type="submit"
                disabled={bridgeBusy}
                className="w-full rounded-full bg-emerald-600 py-2.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {bridgeBusy ? 'Connecting & Syncing Locker…' : 'Connect Epic Account & Sync Locker'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* 2K Composite PNG Preview Modal */}
      {showPngPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-md">
          <div className="pr-card flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden p-5">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-bold text-[#f5f5f7]">2K Composite PNG — {view.toUpperCase()}</h3>
              <div className="flex items-center gap-2">
                <button onClick={downloadCompositePng} className="rounded-full bg-[#2997ff] px-4 py-1.5 text-xs font-semibold text-white">
                  Download PNG
                </button>
                <button onClick={() => setShowPngPreview(false)} className="rounded-full border border-white/[0.12] px-3 py-1.5 text-xs text-[#a1a1a6] hover:text-white">
                  Close
                </button>
              </div>
            </div>
            <div className="overflow-auto rounded-2xl border border-white/[0.08] bg-[#2C2C2E]/60">
              <img src={renderUrl} alt="Composite Locker Checker Graphic" className="w-full h-auto" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
