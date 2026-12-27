import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Award,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Flame,
  Gamepad2,
  Layers,
  Play,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Smile,
  Sparkles,
  Square,
  Terminal,
  Trophy,
  Tv,
  UserCheck,
  Wifi,
  Zap,
} from 'lucide-react';
import { getPresetCharacterIcon } from '../lib/cosmeticIcons';

interface EquippedLoadout {
  character: string;
  backpack: string;
  pickaxe: string;
  glider: string;
  emote: string;
  wrap: string;
  shoes: string;
  vehicle: string;
  companion?: string;
  instrument?: string;
  jamTrack?: string;
  sprite?: string;
}

interface PortalVaultState {
  displayName: string;
  buildVersion: string;
  progressionMode: 'unlock_all' | 'progression';
  vbucks: number;
  battlePassLevel?: number;
  targetDevice: string;
  lanHostIp: string;
  playlistId: string;
  botCount: number;
  launcherPendingAction: string | null;
  sessionActive: boolean;
  secondaryLauncherPendingAction?: string | null;
  secondaryLauncherActive?: boolean;
  disableMarks?: boolean;
  classicEmoteWheel?: boolean;
  victoryCrowns?: number;
  rankedRank?: string;
  equipped: EquippedLoadout;
}

interface CuratedPresetPreview {
  id: string;
  name: string;
  description: string;
  tag: string;
  rankedTier: string;
  characterId: string;
  backpackId: string;
  pickaxeId: string;
  gliderId: string;
  emoteId: string;
}

const PRESET_LIST: CuratedPresetPreview[] = [
  {
    id: 'preset_1',
    name: 'Preset 1: #1 Rarest Black, Gold & Cosmic (Unreal)',
    description: "Aerial Assault Trooper (OG Black & Gold), Galactic Disc, Raider's Revenge, Floss, Air Jordan 1 Black Toe, Unreal Ranked #1.",
    tag: 'UNREAL #1 • 2014–2026 RARITY',
    rankedTier: 'Unreal #1 (Top Leaderboard)',
    characterId: 'AthenaCharacter:CID_017_Athena_Commando_M',
    backpackId: 'AthenaBackpack:BID_093_Celestial',
    pickaxeId: 'AthenaPickaxe:Pickaxe_Lockjaw',
    gliderId: 'AthenaGlider:Glider_ID_001',
    emoteId: 'AthenaDance:EID_Floss',
  },
  {
    id: 'preset_2',
    name: 'Preset 2: OG Galaxy & Midas Prestige (Unreal)',
    description: 'Galaxy (2018), Stealth Response Unit, Stellar Axe, Discovery glider, Scenario dance, Air Jordan 1 Chicago, Galaxy Zee Sprite.',
    tag: 'UNREAL #1 • COSMIC GALAXY',
    rankedTier: 'Unreal #1 (Top Leaderboard)',
    characterId: 'AthenaCharacter:CID_175_Athena_Commando_M_Celestial',
    backpackId: 'AthenaBackpack:BID_141_StreetOpsStealth',
    pickaxeId: 'AthenaPickaxe:Pickaxe_ID_116_Celestial',
    gliderId: 'AthenaGlider:Glider_ID_090_Celestial',
    emoteId: 'AthenaDance:EID_KPopDance03',
  },
  {
    id: 'preset_3',
    name: 'Preset 3: Renegade Raider & Black Shield (OG S1/S2)',
    description: "Renegade Raider (OG Black & Gold), Black Shield, Raider's Revenge, Mako glider, The Worm, Midas Memory wrap.",
    tag: 'OG SEASON 1 & 2 LEGEND',
    rankedTier: 'Unreal #1 (Top Leaderboard)',
    characterId: 'AthenaCharacter:CID_028_Athena_Commando_F',
    backpackId: 'AthenaBackpack:BID_004_BlackKnight',
    pickaxeId: 'AthenaPickaxe:Pickaxe_Lockjaw',
    gliderId: 'AthenaGlider:Glider_Warthog',
    emoteId: 'AthenaDance:EID_Worm',
  },
  {
    id: 'preset_4',
    name: 'Preset 4: STW Ultimate Founder Prestige',
    description: "Rose Team Leader, Warpaint, Skirmish back bling, Founder's Glider, Ride the Pony, Twine Peaks PL 145 Schematics.",
    tag: 'STW FOUNDER ULTIMATE',
    rankedTier: 'Twine Peaks PL 145 Maxed',
    characterId: 'AthenaCharacter:CID_138_Athena_Commando_F_PSMobile',
    backpackId: 'AthenaBackpack:BID_076_FounderMale',
    pickaxeId: 'AthenaPickaxe:DefaultPickaxe',
    gliderId: 'AthenaGlider:Glider_Founder',
    emoteId: 'AthenaDance:EID_RideThePony',
  },
];

interface HybridDevHubPanelProps {
  vault: PortalVaultState | null;
  onRefreshVault: () => Promise<void>;
  onMutateVault: (endpoint: string, body: Record<string, unknown>, successMsg: string) => Promise<boolean>;
}

export const HybridDevHubPanel: React.FC<HybridDevHubPanelProps> = ({
  vault,
  onRefreshVault,
  onMutateVault,
}) => {
  const [loadingAction, setLoadingAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [customVbucks, setCustomVbucks] = useState<string>('1000000');
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  // In-Game Customization State (Xenite-inspired features)
  const [customNameInput, setCustomNameInput] = useState<string>(vault?.displayName || 'ProjectRPlayer');
  const [crownsInput, setCrownsInput] = useState<number>(vault?.victoryCrowns ?? 99);
  const [disableMarks, setDisableMarks] = useState<boolean>(vault?.disableMarks ?? false);
  const [classicEmoteWheel, setClassicEmoteWheel] = useState<boolean>(vault?.classicEmoteWheel ?? false);
  const [rankedRankInput, setRankedRankInput] = useState<string>(vault?.rankedRank || 'Unreal #1');
  const [savingConfig, setSavingConfig] = useState<boolean>(false);

  useEffect(() => {
    if (vault) {
      setCustomNameInput(vault.displayName || 'ProjectRPlayer');
      setCrownsInput(vault.victoryCrowns ?? 99);
      setDisableMarks(vault.disableMarks ?? false);
      setClassicEmoteWheel(vault.classicEmoteWheel ?? false);
      setRankedRankInput(vault.rankedRank || 'Unreal #1');
    }
  }, [vault]);

  const handleLauncherAction = async (action: 'launch' | 'stop' | 'bypass', mode = 'hybrid') => {
    setLoadingAction(action);
    setFeedback(null);
    try {
      const resp = await fetch('/api/vault/launcher-hybrid', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, mode }),
      });
      const data = await resp.json();
      if (resp.ok && data.ok) {
        setFeedback({
          ok: true,
          text: `Launcher action "${action.toUpperCase()}" queued for ProjectR-Launcher.`,
        });
        await onRefreshVault();
      } else {
        setFeedback({
          ok: false,
          text: data.error || 'Failed to update launcher state.',
        });
      }
    } catch {
      setFeedback({
        ok: false,
        text: 'Network error communicating with Project R backend.',
      });
    } finally {
      setLoadingAction(null);
    }
  };

  const handleApplyPreset = async (presetId: string, presetName: string) => {
    setLoadingAction(`preset_${presetId}`);
    setFeedback(null);
    try {
      const resp = await fetch('/api/vault/preset/load', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ presetId }),
      });
      const data = await resp.json();
      if (resp.ok && data.ok) {
        setFeedback({
          ok: true,
          text: `Applied "${presetName}"! Unreal loadout, wraps, shoes, and cosmetics equipped.`,
        });
        await onRefreshVault();
      } else {
        setFeedback({
          ok: false,
          text: data.error || 'Failed to apply preset.',
        });
      }
    } catch {
      setFeedback({
        ok: false,
        text: 'Network error applying preset.',
      });
    } finally {
      setLoadingAction(null);
    }
  };

  const handleSaveInGameConfig = async () => {
    setSavingConfig(true);
    setFeedback(null);
    try {
      const resp = await fetch('/api/vault/hybrid-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: customNameInput.trim() || 'ProjectRPlayer',
          disableMarks,
          classicEmoteWheel,
          victoryCrowns: crownsInput,
          rankedRank: rankedRankInput.trim() || 'Unreal #1',
        }),
      });
      const data = await resp.json();
      if (resp.ok && data.ok) {
        setFeedback({
          ok: true,
          text: 'Saved to portal_vault.json and forwarded to the local backend. Launch or sync from ProjectR-Launcher to apply.',
        });
        await onRefreshVault();
      } else {
        setFeedback({
          ok: false,
          text: data.error || 'Failed to save in-game customization.',
        });
      }
    } catch {
      setFeedback({
        ok: false,
        text: 'Could not communicate with the backend.',
      });
    } finally {
      setSavingConfig(false);
    }
  };

  const handleSetVbucks = async (amount: number) => {
    const success = await onMutateVault(
      '/api/vault/vbucks',
      { amount },
      `V-Bucks balance updated to ${amount.toLocaleString()}.`,
    );
    if (success) {
      setFeedback({ ok: true, text: `V-Bucks set to ${amount.toLocaleString()}!` });
    }
  };

  const handleToggleMode = async () => {
    const nextMode = vault?.progressionMode === 'unlock_all' ? 'progression' : 'unlock_all';
    const success = await onMutateVault(
      '/api/vault/mode',
      { progressionMode: nextMode },
      `Switched to ${nextMode === 'unlock_all' ? 'Unlock All (All 2,000+ Items)' : 'Progression Mode'}.`,
    );
    if (success) {
      setFeedback({
        ok: true,
        text: `Mode updated to ${nextMode === 'unlock_all' ? 'Unlock All' : 'Progression'}!`,
      });
    }
  };

  const handleCopy = (text: string, id: string) => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text);
      setCopiedCmd(id);
      setTimeout(() => setCopiedCmd(null), 2000);
    }
  };

  const isHybridActive = Boolean(vault?.secondaryLauncherActive);
  const pendingAction = vault?.secondaryLauncherPendingAction || 'none';

  return (
    <div className="space-y-6">
      {/* Hero / Header Card */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#1C1C1E] p-5 sm:p-6 shadow-[0_2px_12px_rgba(0,0,0,0.24)]">
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#8E8E93]">
              <Zap className="w-3.5 h-3.5 text-[#0A84FF]" />
              Configuration Hub
            </div>
            <h1 className="text-[22px] sm:text-[26px] font-bold text-[#F5F5F7] tracking-[-0.025em]">
              Portal Sync
            </h1>
            <p className="text-[13px] sm:text-[14px] text-[#8E8E93] max-w-2xl leading-relaxed">
              Manage unlock presets, creator toggles, and session settings synced to your local launcher.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void onRefreshVault()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-2xl border border-white/[0.12] bg-[#2C2C2E] hover:bg-[#3A3A3C] text-xs text-[#F5F5F7] transition-colors shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh Status
          </button>
        </div>

        {/* Live Architecture Status Bar */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-5 pt-5 border-t border-white/[0.08]/80">
          <div className="rounded-2xl border border-white/[0.08] bg-[#2C2C2E]/55 p-3">
            <div className="text-[11px] font-mono text-[#8E8E93]">PORTAL SYNC (LAUNCHER)</div>
            <div className="flex items-center gap-1.5 mt-1 font-semibold text-sm">
              <span
                className={`w-2 h-2 rounded-full ${
                  isHybridActive ? 'bg-[#30D158]' : 'bg-[#636366]'
                }`}
              />
              <span className={isHybridActive ? 'text-[#30D158]' : 'text-[#8E8E93]'}>
                {isHybridActive ? 'Active (Running)' : 'Standby (Ready)'}
              </span>
            </div>
            <div className="text-[10px] text-[#636366] mt-0.5 truncate">
              Pending: <code className="text-[#8E8E93]">{pendingAction}</code>
            </div>
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-[#2C2C2E]/55 p-3">
            <div className="text-[11px] font-medium text-[#8E8E93]">Target Client</div>
            <div className="font-semibold text-sm text-[#F5F5F7] mt-1 truncate">
              {vault?.buildVersion ? `v${vault.buildVersion} (Local)` : 'v44.10 (Local)'}
            </div>
            <div className="text-[10px] text-[#636366] mt-0.5">Offline build</div>
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-[#2C2C2E]/55 p-3">
            <div className="text-[11px] font-medium text-[#8E8E93]">Profile Redirect</div>
            <div className="font-semibold text-sm tabular-nums text-[#F5F5F7] mt-1">127.0.0.1:3551</div>
            <div className="text-[10px] text-[#636366] mt-0.5">Local Loopback</div>
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-[#2C2C2E]/55 p-3">
            <div className="text-[11px] font-medium text-[#8E8E93]">Local XMPP</div>
            <div className="font-semibold text-sm tabular-nums text-[#30D158] mt-1">127.0.0.1:3552</div>
            <div className="text-[10px] text-[#636366] mt-0.5">Loopback / LAN only</div>
          </div>
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className={`rounded-2xl border px-4 py-3 text-xs font-medium flex items-center justify-between gap-3 ${
            feedback.ok
              ? 'border-[#30D158]/25 bg-[#30D158]/10 text-[#30D158]'
              : 'border-[#FF453A]/30 bg-[#FF453A]/10 text-[#FF453A]'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.ok ? (
              <CheckCircle2 className="w-4 h-4 text-[#30D158] shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-[#FF453A] shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-[#8E8E93] hover:text-white text-xs underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Action Launcher Controls */}
      <div className="rounded-xl border border-white/[0.08] bg-[#1C1C1E] p-5 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <Play className="w-4 h-4 text-[#0A84FF]" />
            <h2 className="text-sm font-semibold text-white">Launcher &amp; Sync Actions</h2>
          </div>
          <span className="text-xs text-[#8E8E93]">
            The desktop ProjectR-Launcher picks up queued actions (offline / loopback sessions)
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <button
            type="button"
            disabled={loadingAction !== null}
            onClick={() => handleLauncherAction('launch', 'hybrid')}
            className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#0A84FF] hover:bg-[#2E96FF] disabled:opacity-50 text-white font-semibold text-xs transition-colors"
          >
            <Play className="w-4 h-4 fill-white" />
            {loadingAction === 'launch' ? 'Queuing Launch...' : 'Launch Local Session'}
          </button>

          <button
            type="button"
            disabled={loadingAction !== null}
            onClick={() => handleLauncherAction('bypass', 'hybrid')}
            className="flex items-center justify-center gap-2 px-4 py-3 rounded-2xl border border-white/[0.12] bg-[#2C2C2E]/80 hover:bg-[#2C2C2E] disabled:opacity-50 text-[#F5F5F7] font-semibold text-xs transition-colors"
          >
            <ShieldCheck className="w-4 h-4" />
            {loadingAction === 'bypass' ? 'Syncing...' : 'Sync Portal \u2192 Local Backend'}
          </button>

          <button
            type="button"
            disabled={loadingAction !== null}
            onClick={() => handleLauncherAction('stop', 'hybrid')}
            className="flex items-center justify-center gap-2 px-4 py-3 rounded-2xl border border-white/[0.08] bg-[#2C2C2E] hover:bg-[#3A3A3C] disabled:opacity-50 text-[#E5E5EA] font-semibold text-xs transition-colors"
          >
            <Square className="w-4 h-4" />
            {loadingAction === 'stop' ? 'Stopping...' : 'Stop Launcher Session'}
          </button>
        </div>
      </div>

      {/* Content Creator & Xenite In-Game Customization Suite */}
      <div className="rounded-xl border border-white/[0.08] bg-[#1C1C1E] p-5 space-y-5">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <Tv className="w-4 h-4 text-[#0A84FF]" />
            <h2 className="text-sm font-semibold text-white">Content Creator &amp; In-Game Functionality Suite</h2>
          </div>
          <span className="text-xs text-[#8E8E93]">
            Saved to portal_vault.json • Applied by the local backend &amp; gameserver
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {/* Custom Name Spoofer */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#2C2C2E]/55 p-4 space-y-3">
            <div className="flex items-center gap-2 text-white text-xs font-semibold">
              <UserCheck className="w-4 h-4 text-[#0A84FF]" />
              <span>Custom In-Game Name</span>
            </div>
            <p className="text-[11px] text-[#8E8E93]">
              Only you see this on your screen—great for content creation, YouTube/TikTok videos, and trolling.
            </p>
            <div className="space-y-1.5">
              <input
                type="text"
                maxLength={32}
                value={customNameInput}
                onChange={(e) => setCustomNameInput(e.target.value)}
                placeholder="e.g. Ninja, Mongraal, or Dev"
                className="w-full rounded-xl border border-white/[0.08] bg-[#1C1C1E] px-3 py-1.5 text-xs font-mono text-[#64D2FF] focus:border-[#0A84FF] focus:outline-none"
              />
            </div>
          </div>

          {/* Clean Marks / Video Mode */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#2C2C2E]/55 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-white text-xs font-semibold">
                {disableMarks ? <EyeOff className="w-4 h-4 text-[#0A84FF]" /> : <Eye className="w-4 h-4 text-emerald-400" />}
                <span>Disable Marks (Clean Mode)</span>
              </div>
              <button
                type="button"
                onClick={() => setDisableMarks(!disableMarks)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                  disableMarks
                    ? 'bg-[#0A84FF] text-white'
                    : 'bg-[#2C2C2E] text-[#E5E5EA] hover:bg-[#3A3A3C]'
                }`}
              >
                {disableMarks ? 'Marks Disabled' : 'Marks On'}
              </button>
            </div>
            <p className="text-[11px] text-[#8E8E93]">
              Sets disableMarks. The gameserver asks the local HUD to hide marks (bShowPlayerMarks / bShowMarks / bShowDevMarks); exact HUD properties vary by game build.
            </p>
          </div>

          {/* Emote Wheel Selector */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#2C2C2E]/55 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-white text-xs font-semibold">
                <Smile className="w-4 h-4 text-[#8E8E93]" />
                <span>Emote Wheel Style</span>
              </div>
              <button
                type="button"
                onClick={() => setClassicEmoteWheel(!classicEmoteWheel)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                  classicEmoteWheel
                    ? 'bg-[#0A84FF] text-white'
                    : 'bg-[#2C2C2E] text-[#E5E5EA] hover:bg-[#3A3A3C]'
                }`}
              >
                {classicEmoteWheel ? 'Classic Menu' : 'New Radial Wheel'}
              </button>
            </div>
            <p className="text-[11px] text-[#8E8E93]">
              Sets classicEmoteWheel. The gameserver requests the classic emote menu on the local controller (best effort per build).
            </p>
          </div>

          {/* Victory Crowns Counter */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#2C2C2E]/55 p-4 space-y-3">
            <div className="flex items-center gap-2 text-white text-xs font-semibold">
              <Award className="w-4 h-4 text-[#0A84FF]" />
              <span>Victory Crowns Count</span>
            </div>
            <p className="text-[11px] text-[#8E8E93]">
              Sets victoryCrowns (0-99999). Synced to athena.crown_wins and common_core.victory_crowns in your local profile and to the gameserver crown counter.
            </p>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={0}
                max={99999}
                value={crownsInput}
                onChange={(e) => setCrownsInput(Number(e.target.value))}
                className="w-full rounded-xl border border-white/[0.08] bg-[#1C1C1E] px-3 py-1.5 text-xs font-mono text-[#F5F5F7] focus:border-[#0A84FF] focus:outline-none"
              />
              <span className="text-[11px] font-mono text-[#636366] shrink-0">Crowns</span>
            </div>
          </div>

          {/* In-Game Rank Badge */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#2C2C2E]/55 p-4 space-y-3">
            <div className="flex items-center gap-2 text-white text-xs font-semibold">
              <Trophy className="w-4 h-4 text-purple-400" />
              <span>In-Game Ranked Tier</span>
            </div>
            <p className="text-[11px] text-[#8E8E93]">
              Sets rankedRank. Synced to ranked_rank / ranked_tier in your local athena and common_core profiles and to the gameserver ranked display.
            </p>
            <select
              value={rankedRankInput}
              onChange={(e) => setRankedRankInput(e.target.value)}
              className="w-full rounded-xl border border-white/[0.08] bg-[#1C1C1E] px-2.5 py-1.5 text-xs font-mono text-purple-300 focus:border-purple-500 focus:outline-none"
            >
              <option value="Unreal #1">Unreal #1 (Top Global)</option>
              <option value="Unreal #42">Unreal #42</option>
              <option value="Champion">Champion Tier</option>
              <option value="Elite">Elite Tier</option>
              <option value="Diamond III">Diamond III</option>
            </select>
          </div>

          {/* Save Action Card */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#2C2C2E]/60 p-4 flex flex-col justify-between gap-3">
            <div className="space-y-1">
              <div className="text-xs font-semibold text-[#E5E5EA]">Sync In-Game Settings</div>
              <p className="text-[11px] text-[#8E8E93]">
                Saves the four toggles to portal_vault.json and forwards them to the local backend (POST /api/projectr/portal/sync).
              </p>
            </div>
            <button
              type="button"
              disabled={savingConfig}
              onClick={handleSaveInGameConfig}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#0A84FF] hover:bg-[#2E96FF] disabled:opacity-50 text-white font-semibold text-xs transition-colors"
            >
              <Check className="w-3.5 h-3.5" />
              {savingConfig ? 'Saving...' : 'Apply In-Game Features'}
            </button>
          </div>
        </div>
      </div>

      {/* Universal Mode Support Grid (UEFN mainly, plus STW, BR, LEGO, Fall Guys, Ranked) */}
      <div className="rounded-xl border border-white/[0.08] bg-[#1C1C1E] p-5 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <Gamepad2 className="w-4 h-4 text-emerald-400" />
            <h2 className="text-sm font-semibold text-white">Full Game Mode Compatibility Matrix</h2>
          </div>
          <span className="text-xs font-mono text-emerald-400">Synced to local profile &amp; gameserver</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {/* UEFN & Creative */}
          <div className="rounded-2xl border border-white/[0.08]/50 bg-[#2C2C2E]/55 p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#64D2FF]">UEFN / Creative</span>
              <span className="px-1.5 py-0.5 rounded text-[9px] font-mono bg-[#2C2C2E] text-[#64D2FF] border border-white/[0.08]">
                PRIMARY
              </span>
            </div>
            <p className="text-[11px] text-[#8E8E93] leading-relaxed">
              Local offline / Creative focus: skins, wraps and pickaxes apply through UE reflection. Emotes use InitializeAbilitySystem + ServerPlayEmoteItem with a proper params struct.
            </p>
          </div>

          {/* Ranked (BR / Zero Build) */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#2C2C2E]/55 p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#F5F5F7]">Ranked Modes</span>
              <span className="px-2 py-0.5 rounded-lg text-[10px] font-semibold bg-[#2C2C2E] text-[#F5F5F7]">
                UNREAL
              </span>
            </div>
            <p className="text-[11px] text-[#8E8E93] leading-relaxed">
              Crown count and ranked tier come from your local profile attributes; the gameserver also tries the crown / ranked reflection setters (best effort).
            </p>
          </div>

          {/* Save the World */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#2C2C2E]/55 p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#F5F5F7]">Save the World</span>
              <span className="px-2 py-0.5 rounded-lg text-[10px] font-semibold tabular-nums bg-[#2C2C2E] text-[#F5F5F7]">
                PL 145
              </span>
            </div>
            <p className="text-[11px] text-[#8E8E93] leading-relaxed">
              All 8 survivor squads, Founder hero skins (Rose Team Leader/Warpaint), Twine Peaks &amp; 144 schematics fully unlocked.
            </p>
          </div>

          {/* LEGO Fortnite */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#2C2C2E]/55 p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#F5F5F7]">LEGO Fortnite</span>
              <span className="px-2 py-0.5 rounded-lg text-[10px] font-semibold bg-[#30D158]/15 text-[#30D158]">
                Active
              </span>
            </div>
            <p className="text-[11px] text-[#8E8E93] leading-relaxed">
              LEGO minifigure variants for all compatible skins and custom building animations render without mesh errors.
            </p>
          </div>

          {/* Fall Guys */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#2C2C2E]/55 p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#F5F5F7]">Fall Guys</span>
              <span className="px-2 py-0.5 rounded-lg text-[10px] font-semibold bg-[#30D158]/15 text-[#30D158]">
                Active
              </span>
            </div>
            <p className="text-[11px] text-[#8E8E93] leading-relaxed">
              Fall Guys bean character transformations, emotes, and obstacle courses load seamlessly across custom lobbies.
            </p>
          </div>
        </div>

        {/* Zero Unreleased Cosmetics Guarantee */}
        <div className="rounded-2xl border border-[#30D158]/20 bg-[#30D158]/10 p-3.5 flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-[#30D158] shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="text-xs font-semibold text-[#F5F5F7]">
              Released-Only Protection
            </div>
            <p className="text-[11px] text-[#E5E5EA] leading-relaxed">
              Inventory is filtered automatically to block unreleased placeholder skins and test assets, preventing corrupt or locked item errors in your client.
            </p>
          </div>
        </div>
      </div>

      {/* Curated Presets: 1-Click Load for Community */}
      <div className="rounded-xl border border-white/[0.08] bg-[#1C1C1E] p-5 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#0A84FF]" />
            <h2 className="text-sm font-semibold text-white">Curated Ranked &amp; OG Presets (1-Click Load)</h2>
          </div>
          <span className="text-xs text-[#8E8E93]">
            Equips full loadout, wraps, shoes, emotes, and Unreal #1 rank instantly
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {PRESET_LIST.map((preset) => {
            const charPng = getPresetCharacterIcon(preset.characterId);
            const isApplying = loadingAction === `preset_${preset.id}`;
            return (
              <div
                key={preset.id}
                className="rounded-2xl border border-white/[0.08] bg-[#2C2C2E]/55 p-4 flex flex-col justify-between gap-3 hover:border-white/[0.12] transition-colors"
              >
                <div className="flex items-start gap-3">
                  <div className="w-14 h-14 rounded-2xl border border-white/[0.08] bg-[#2C2C2E] shrink-0 overflow-hidden flex items-center justify-center">
                    <img
                      src={charPng}
                      alt={preset.name}
                      className="w-full h-full object-cover"
                      loading="lazy"
                    />
                  </div>
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="inline-block px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold uppercase tracking-wider bg-[#2C2C2E] border border-white/[0.08] text-[#64D2FF]">
                      {preset.tag}
                    </div>
                    <div className="text-xs font-semibold text-white truncate">{preset.name}</div>
                    <p className="text-[11px] text-[#8E8E93] line-clamp-2 leading-relaxed">
                      {preset.description}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-zinc-900 gap-2">
                  <span className="text-[10px] font-mono text-[#636366]">{preset.rankedTier}</span>
                  <button
                    type="button"
                    disabled={loadingAction !== null}
                    onClick={() => handleApplyPreset(preset.id, preset.name)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 text-black font-semibold text-xs transition-colors shrink-0"
                  >
                    <Check className="w-3.5 h-3.5" />
                    {isApplying ? 'Applying...' : 'Apply Preset'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Community Dev Configuration: Mode & V-Bucks */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Mode & Build Version */}
        <div className="rounded-xl border border-white/[0.08] bg-[#1C1C1E] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-emerald-400" />
            <h2 className="text-sm font-semibold text-white">Locker Mode &amp; Build Version</h2>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between p-3 rounded-2xl border border-white/[0.08] bg-[#2C2C2E]/55">
              <div>
                <div className="text-xs font-semibold text-white">Cosmetic Progression Mode</div>
                <div className="text-[11px] text-[#8E8E93]">
                  {vault?.progressionMode === 'unlock_all'
                    ? 'Unlock All Active (All 2,000+ items unlocked)'
                    : 'Standard Progression Mode'}
                </div>
              </div>
              <button
                type="button"
                onClick={handleToggleMode}
                className="px-3 py-1.5 rounded-xl border border-white/[0.12] bg-[#2C2C2E] hover:bg-[#3A3A3C] text-xs text-white transition-colors"
              >
                Switch to {vault?.progressionMode === 'unlock_all' ? 'Progression' : 'Unlock All'}
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#E5E5EA]">Target Game Version</label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value="44.10 (Current Season - Auto AOB Hook)"
                  className="flex-1 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 px-3 py-1.5 text-xs font-mono text-[#64D2FF] focus:outline-none"
                />
                <span className="text-[11px] font-mono text-[#636366] px-2">Simba/Xenite Architecture</span>
              </div>
              <p className="text-[11px] text-[#636366]">
                Project R targets the latest live Fortnite PC client, using dynamic byte pattern scanning so hotfixes never break SSL stripping.
              </p>
            </div>

            <div className="space-y-1.5 pt-2 border-t border-white/[0.08]/80">
              <label className="text-xs font-medium text-[#E5E5EA]">Target Hardware Platform</label>
              <select
                value={vault?.targetDevice || 'windows_desktop'}
                onChange={(e) => {
                  void onMutateVault(
                    '/api/vault/platform',
                    { targetDevice: e.target.value, lanHostIp: vault?.lanHostIp || '127.0.0.1' },
                    `Target device updated to ${e.target.value}.`,
                  );
                }}
                className="w-full rounded-xl border border-white/[0.08] bg-[#2C2C2E]/70 px-3 py-2 text-xs text-[#F5F5F7] focus:border-[#0A84FF] focus:outline-none"
              >
                <option value="windows_desktop">Windows PC (Desktop) — Native x64</option>
                <option value="gaming_laptop">Gaming Laptop (High-Performance GPU)</option>
                <option value="handheld_windows">Handheld Windows (ROG Ally / Legion Go)</option>
                <option value="handheld_linux">Steam Deck / SteamOS (Proton 9.x)</option>
                <option value="linux_desktop">Linux Desktop (Ubuntu / Arch / Fedora)</option>
                <option value="chromebook">Chromebook (Crostini Linux Container)</option>
                <option value="mac_apple">Mac Apple Silicon (M1–M6+ CrossOver/Wine)</option>
                <option value="switch2_party_bridge">Nintendo Switch 2 (Private LAN Bridge)</option>
                <option value="ps5_jailbroken">PlayStation 5 (Itemzflow loose-folder)</option>
                <option value="xbox_dev_mode">Xbox Series X/S (Dev Mode)</option>
              </select>
              <p className="text-[11px] text-[#636366]">
                Writes loopback hook, Wine DLL override and private LAN bridge settings for your hardware. No live Epic party routing.
              </p>
            </div>
          </div>
        </div>

        {/* V-Bucks Balance Adjuster */}
        <div className="rounded-xl border border-white/[0.08] bg-[#1C1C1E] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#0A84FF]" />
              <h2 className="text-sm font-semibold text-white">V-Bucks Balance Adjuster</h2>
            </div>
            <span className="text-xs font-mono text-[#F5F5F7] font-bold">
              {vault?.vbucks.toLocaleString() || '1,000,000'} V-Bucks
            </span>
          </div>

          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => handleSetVbucks(50000)}
                className="px-2.5 py-1.5 rounded border border-white/[0.08] bg-[#2C2C2E]/60 hover:bg-[#2C2C2E] text-xs text-[#E5E5EA]"
              >
                +50,000 V-Bucks
              </button>
              <button
                type="button"
                onClick={() => handleSetVbucks(100000)}
                className="px-2.5 py-1.5 rounded border border-white/[0.08] bg-[#2C2C2E]/60 hover:bg-[#2C2C2E] text-xs text-[#E5E5EA]"
              >
                +100,000 V-Bucks
              </button>
              <button
                type="button"
                onClick={() => handleSetVbucks(1000000)}
                className="px-2.5 py-1.5 rounded border border-white/[0.08] bg-[#2C2C2E]/60 hover:bg-[#2C2C2E] text-xs text-[#F5F5F7] font-medium"
              >
                Max 1,000,000 V-Bucks
              </button>
            </div>

            <div className="flex gap-2">
              <input
                type="number"
                min={0}
                max={10000000}
                value={customVbucks}
                onChange={(e) => setCustomVbucks(e.target.value)}
                placeholder="Custom Amount"
                className="flex-1 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 px-3 py-1.5 text-xs font-mono text-white focus:border-[#0A84FF] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => handleSetVbucks(Number(customVbucks))}
                className="px-3.5 py-1.5 rounded-xl bg-[#0A84FF] hover:bg-[#2E96FF] text-white text-xs font-semibold"
              >
                Set Amount
              </button>
            </div>
            <p className="text-[11px] text-[#636366]">
              Syncs cleanly with your local vault profile without opening Fortnite.
            </p>
          </div>
        </div>
      </div>

      {/* Crossplay, UEFN & Xenite Comparison Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Switch 2 & Crossplay */}
        <div className="rounded-xl border border-white/[0.08] bg-[#1C1C1E] p-5 space-y-2.5">
          <div className="flex items-center gap-2 text-purple-400">
            <Wifi className="w-4 h-4" />
            <h3 className="text-xs font-semibold text-white uppercase tracking-wider">
              Private LAN Bridge (No Live Crossplay)
            </h3>
          </div>
          <p className="text-xs text-[#E5E5EA] leading-relaxed">
            <strong>No live Epic XMPP or console crossplay.</strong> Project R sessions are offline / loopback. The hook redirects Epic, XMPP and EAC hosts to 127.0.0.1 or your own private LAN host.
          </p>
          <ul className="text-[11px] text-[#8E8E93] space-y-1 list-disc pl-4">
            <li>LAN bridge target: point a supported device at your private host (:3551 HTTP, :3552 XMPP).</li>
            <li>No Epic account login, friend list, or live party traffic leaves your network.</li>
            <li>Not affiliated with Epic Games. Use only with your own local builds.</li>
          </ul>
        </div>

        {/* UEFN & Creative Emotes */}
        <div className="rounded-xl border border-white/[0.08] bg-[#1C1C1E] p-5 space-y-2.5">
          <div className="flex items-center gap-2 text-[#0A84FF]">
            <Layers className="w-4 h-4" />
            <h3 className="text-xs font-semibold text-white uppercase tracking-wider">
              UEFN &amp; Creative 2.0 Emotes
            </h3>
          </div>
          <p className="text-xs text-[#E5E5EA] leading-relaxed">
            <strong>Local emote path fixed:</strong> the gameserver now calls InitializeAbilitySystem, then ServerPlayEmoteItem with the proper {'{ EmoteAsset, RandomNumber }'} params struct (PlayEmoteItem fallback).
          </p>
          <ul className="text-[11px] text-[#8E8E93] space-y-1 list-disc pl-4">
            <li>No synthetic bytecode injection and no live-server patching.</li>
            <li>Works only in local offline / Creative showcase sessions.</li>
            <li>Check ProjectR_GS_GetPortalSyncReportJson and the gameserver log for results.</li>
          </ul>
        </div>

        {/* Xenite Elimination */}
        <div className="rounded-xl border border-white/[0.08] bg-[#1C1C1E] p-5 space-y-2.5">
          <div className="flex items-center gap-2 text-emerald-400">
            <ShieldCheck className="w-4 h-4" />
            <h3 className="text-xs font-semibold text-white uppercase tracking-wider">
              Xenite Errors Avoided
            </h3>
          </div>
          <p className="text-xs text-[#E5E5EA] leading-relaxed">
            <strong>No VPN required:</strong> Project R runs on a local loopback backend (<code className="text-emerald-300">127.0.0.1:3551</code>).
          </p>
          <ul className="text-[11px] text-[#8E8E93] space-y-1 list-disc pl-4">
            <li>No Cloudflare/Proton VPN needed (localhost is never blocked by an ISP).</li>
            <li>Placeholder recruit skins stay blacklisted in the vault.</li>
            <li>Offline sessions use only your local backend and gameserver.</li>
          </ul>
        </div>
      </div>

      {/* Community Discord Commands Reference */}
      <div className="rounded-xl border border-white/[0.08] bg-[#1C1C1E] p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-[#8E8E93]" />
            <h3 className="text-xs font-semibold text-white uppercase tracking-wider">
              Discord Slash Commands
            </h3>
          </div>
          <span className="text-[11px] text-[#636366]">Run directly in your community server</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-mono">
          <div className="flex items-center justify-between p-2 rounded bg-[#2C2C2E]/60 border border-white/[0.08]">
            <span className="text-[#64D2FF]">/launcher-hybrid action:launch mode:local</span>
            <button
              type="button"
              onClick={() => handleCopy('/launcher-hybrid action:launch mode:local', 'c1')}
              className="text-[#8E8E93] hover:text-white p-1"
            >
              {copiedCmd === 'c1' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>
          <div className="flex items-center justify-between p-2 rounded bg-[#2C2C2E]/60 border border-white/[0.08]">
            <span className="text-[#64D2FF]">/launcher-hybrid action:stop</span>
            <button
              type="button"
              onClick={() => handleCopy('/launcher-hybrid action:stop', 'c2')}
              className="text-[#8E8E93] hover:text-white p-1"
            >
              {copiedCmd === 'c2' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>
          <div className="flex items-center justify-between p-2 rounded bg-[#2C2C2E]/60 border border-white/[0.08]">
            <span className="text-[#64D2FF]">/preset id:preset_1</span>
            <button
              type="button"
              onClick={() => handleCopy('/preset id:preset_1', 'c3')}
              className="text-[#8E8E93] hover:text-white p-1"
            >
              {copiedCmd === 'c3' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>
          <div className="flex items-center justify-between p-2 rounded bg-[#2C2C2E]/60 border border-white/[0.08]">
            <span className="text-[#64D2FF]">/locker mode:unlock_all</span>
            <button
              type="button"
              onClick={() => handleCopy('/locker mode:unlock_all', 'c4')}
              className="text-[#8E8E93] hover:text-white p-1"
            >
              {copiedCmd === 'c4' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
