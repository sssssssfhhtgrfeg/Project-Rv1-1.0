import React, { useEffect, useState } from 'react';
import { RaikaImportCard } from './RaikaImportCard';
import { FnggImportCard } from './FnggImportCard';
import {
  AlertCircle,
  CheckCircle2,
  Coins,
  Gamepad2,
  Gift,
  Hammer,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  Square,
  Terminal,
  Wifi,
  WifiOff,
  Wrench,
} from 'lucide-react';

interface LauncherVault {
  accountId?: string;
  displayName?: string;
  sessionMode?: string;
  buildVersion?: string;
  buildFolder?: string;
  pakSourcePath?: string;
  progressionMode?: string;
  vbucks?: number;
  returnTickets?: number;
  solidGoldPeelyPercent?: number;
  scratched8BallPercent?: number;
  targetDevice?: string;
  lanHostIp?: string;
  playlistId?: string;
  botCount?: number;
  injectGameserver?: boolean;
  launcherPendingAction?: string | null;
  sessionActive?: boolean;
}

interface LauncherPanelProps {
  vault: LauncherVault | null;
  onRefreshVault: () => Promise<void>;
}

const TARGET_DEVICES: Array<{ id: string; label: string }> = [
  { id: 'windows_desktop', label: 'Windows Desktop' },
  { id: 'gaming_laptop', label: 'Gaming Laptop' },
  { id: 'handheld_windows', label: 'Handheld Windows' },
  { id: 'linux_desktop', label: 'Linux Desktop' },
  { id: 'handheld_linux', label: 'Handheld Linux / SteamOS' },
  { id: 'chromebook', label: 'Chromebook' },
  { id: 'mac_apple', label: 'Mac (Apple Silicon)' },
  { id: 'xbox_dev_mode', label: 'Xbox Dev Mode (LAN)' },
  { id: 'ps5_jailbroken', label: 'PS5 (LAN)' },
  { id: 'switch2_party_bridge', label: 'Switch 2 Party Bridge (LAN)' },
];

const PLAYLISTS: Array<{ id: string; label: string }> = [
  { id: 'Playlist_DefaultSolo', label: 'Battle Royale - Solo' },
  { id: 'Playlist_DefaultDuo', label: 'Battle Royale - Duo' },
  { id: 'Playlist_DefaultSquad', label: 'Battle Royale - Squad' },
  { id: 'Playlist_PlaygroundV2', label: 'Creative / Playground' },
  { id: 'Playlist_Respawn_24_Alt', label: 'Respawn - Solo' },
];

const BUILD_VERSIONS = ['7.40', '10.40', '12.41', '15.30', '19.40', '24.30', '29.10', '32.10', '44.10'];

async function postJson<T extends Record<string, unknown>>(
  url: string,
  body: Record<string, unknown>,
): Promise<T & { ok?: boolean; error?: string; message?: string }> {
  const resp = await fetch(url, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await resp.json().catch(() => ({}))) as T & { ok?: boolean; error?: string; message?: string };
  if (!resp.ok || data.ok === false) {
    throw new Error(data.error || `Request failed (HTTP ${resp.status})`);
  }
  return data;
}

function backendSuffix(data: Record<string, unknown>): string {
  const backend = data.backend as { forwarded?: boolean; error?: string } | undefined;
  if (!backend) return '';
  return backend.forwarded ? ' Backend updated.' : ` Backend offline: ${backend.error || 'not reachable'}`;
}

export const LauncherPanel: React.FC<LauncherPanelProps> = ({ vault, onRefreshVault }) => {
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [shieldReport, setShieldReport] = useState<string>('');

  const [buildVersion, setBuildVersion] = useState('44.10');
  const [buildFolderInput, setBuildFolderInput] = useState('');
  const [pakSourcePathInput, setPakSourcePathInput] = useState('');
  const [adminSecret, setAdminSecret] = useState('');
  const [targetDevice, setTargetDevice] = useState('windows_desktop');
  const [lanHostIp, setLanHostIp] = useState('127.0.0.1');
  const [playlistId, setPlaylistId] = useState('Playlist_DefaultSolo');
  const [botCount, setBotCount] = useState(99);
  const [injectGameserver, setInjectGameserver] = useState(true);

  const [vbucksInput, setVbucksInput] = useState('250000');
  const [peelyPercent, setPeelyPercent] = useState(100);
  const [eightBallPercent, setEightBallPercent] = useState(100);
  const [grantTemplateId, setGrantTemplateId] = useState('');

  const sessionMode = vault?.sessionMode === 'online_multiplayer' ? 'online_multiplayer' : 'offline_single_player';
  const isOnline = sessionMode === 'online_multiplayer';
  const accountId = vault?.accountId || '';
  const displayName = vault?.displayName || '';

  useEffect(() => {
    if (!vault) return;
    if (vault.buildVersion) setBuildVersion(vault.buildVersion);
    if (typeof vault.buildFolder === 'string') setBuildFolderInput(vault.buildFolder);
    if (typeof vault.pakSourcePath === 'string') setPakSourcePathInput(vault.pakSourcePath);
    if (vault.targetDevice) setTargetDevice(vault.targetDevice);
    if (vault.lanHostIp) setLanHostIp(vault.lanHostIp);
    if (vault.playlistId) setPlaylistId(vault.playlistId);
    if (typeof vault.botCount === 'number') setBotCount(vault.botCount);
    setInjectGameserver(vault.injectGameserver !== false);
    if (typeof vault.vbucks === 'number') setVbucksInput(String(vault.vbucks));
    if (typeof vault.solidGoldPeelyPercent === 'number') setPeelyPercent(vault.solidGoldPeelyPercent);
    if (typeof vault.scratched8BallPercent === 'number') setEightBallPercent(vault.scratched8BallPercent);
  }, [
    vault?.accountId,
    vault?.buildVersion,
    vault?.buildFolder,
    vault?.pakSourcePath,
    vault?.targetDevice,
    vault?.lanHostIp,
    vault?.playlistId,
    vault?.botCount,
    vault?.injectGameserver,
    vault?.vbucks,
    vault?.solidGoldPeelyPercent,
    vault?.scratched8BallPercent,
  ]);

  const run = async (label: string, fn: () => Promise<string>) => {
    setBusy(label);
    setError(null);
    try {
      const text = await fn();
      setMessage(text);
      await onRefreshVault();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const switchMode = (mode: 'offline_single_player' | 'online_multiplayer') => {
    void run(mode === 'online_multiplayer' ? 'mode-online' : 'mode-offline', async () => {
      const nextIp = mode === 'online_multiplayer'
        ? (lanHostIp && lanHostIp !== '127.0.0.1' ? lanHostIp : '192.168.1.50')
        : '127.0.0.1';
      const data = await postJson('/api/projectr/mode', { mode, lanHostIp: nextIp });
      return `${mode === 'online_multiplayer' ? 'Online' : 'Offline'} workspace active. Account ${String(data.accountId || '')} (${String(data.displayName || '')}).`;
    });
  };

  const saveSettings = () => {
    void run('save', async () => {
      const data = await postJson('/api/launcher/settings', {
        buildVersion,
        buildFolder: buildFolderInput,
        pakSourcePath: pakSourcePathInput,
        targetDevice,
        lanHostIp,
        playlistId,
        botCount,
        injectGameserver,
      });
      return `${String(data.message || 'Launcher settings saved.')}${backendSuffix(data)}`;
    });
  };

  const queueAction = (action: 'prepare' | 'launch' | 'stop' | 'backport' | 'scan_creative' | 'detect_version' | 'export_device', label: string) => {
    void run(action, async () => {
      const data = await postJson('/api/launcher/action', { action });
      return `${label}: ${String(data.message || 'Queued.')}${backendSuffix(data)}`;
    });
  };

  const runLockerAction = (label: string, body: Record<string, unknown>) => {
    void run(label, async () => {
      const data = await postJson('/api/launcher/locker', body);
      return `${String(data.message || 'Applied.')}${backendSuffix(data)}`;
    });
  };

  const rotateShop = (mode: 'live' | 'curated') => {
    void run(mode === 'live' ? 'shop-live' : 'shop-ai', async () => {
      const data = await postJson('/api/launcher/shop/rotate', { mode, refresh: mode === 'live' });
      return `${String(data.message || 'Shop rotated.')}${backendSuffix(data)}`;
    });
  };

  const checkShield = () => {
    void run('shield', async () => {
      const data = await postJson('/api/launcher/shield/status', { secret: adminSecret.trim() });
      setShieldReport(JSON.stringify(data.shield || {}, null, 2));
      return 'Shield integrity report loaded from the local backend.';
    });
  };

  const applyShieldSecret = () => {
    void run('shield-apply', async () => {
      const data = await postJson('/api/launcher/shield/apply', { secret: adminSecret.trim() });
      return `${String(data.message || 'Admin secret accepted.')}`;
    });
  };

  const checkDiscordBot = () => {
    void run('discord', async () => {
      const resp = await fetch('/api/launcher/discord/check', { credentials: 'include' });
      const data = (await resp.json().catch(() => ({}))) as {
        online?: boolean;
        reply?: string;
        error?: string;
      };
      if (!data.online) {
        throw new Error(data.error || 'Discord bot IPC is offline.');
      }
      return `Discord bot online: ${data.reply || 'IPC answered.'}`;
    });
  };

  const btn =
    'inline-flex items-center justify-center gap-2 rounded-xl border border-white/[0.08] bg-[#2C2C2E] px-3.5 py-2 text-xs font-semibold text-[#F5F5F7] transition-colors hover:bg-[#3A3A3C] disabled:opacity-50 cursor-pointer';
  const btnPrimary =
    'inline-flex items-center justify-center gap-2 rounded-xl border border-[#0A84FF]/50 bg-[#0A84FF]/20 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#0A84FF]/30 disabled:opacity-50 cursor-pointer';
  const btnDanger =
    'inline-flex items-center justify-center gap-2 rounded-xl border border-[#FF453A]/40 bg-[#FF453A]/15 px-3.5 py-2 text-xs font-semibold text-[#FF9F95] transition-colors hover:bg-[#FF453A]/25 disabled:opacity-50 cursor-pointer';
  const input =
    'w-full rounded-xl border border-white/[0.1] bg-[#141416] px-3 py-2 text-xs text-white outline-none placeholder:text-[#6e6e73] focus:border-[#0A84FF]/60';
  const label = 'block text-[11px] font-medium text-[#a1a1a6] mb-1';

  return (
    <section className="space-y-5">
      <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-2">
        <div className="flex items-center gap-2 text-white text-base font-semibold">
          <Gamepad2 className="w-4.5 h-4.5 text-[#0A84FF]" />
          Launcher Control Center
        </div>
        <p className="text-xs text-[#8E8E93] leading-relaxed">
          Run the launcher actions from the site. Offline and Online use separate workspaces, separate vault files,
          and separate fresh accounts. Local actions forward to the running backend and launcher; no game files leave this PC.
        </p>
      </div>

      {(message || error) && (
        <div className={`flex items-start gap-2 rounded-2xl border px-4 py-3 text-xs ${error ? 'border-[#FF453A]/35 bg-[#FF453A]/10 text-[#FFB3AE]' : 'border-[#30D158]/35 bg-[#30D158]/10 text-[#8BE9A8]'}`}>
          {error ? <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> : <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />}
          <span className="break-words">{error || message}</span>
        </div>
      )}

      <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h3 className="text-sm font-semibold text-white">Session Mode &amp; Account</h3>
            <p className="text-[11px] text-[#8E8E93]">Each mode has its own vault file, account ID, and display name.</p>
          </div>
          <div className="inline-flex rounded-xl border border-white/[0.08] bg-[#141416] p-1">
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => switchMode('offline_single_player')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer ${!isOnline ? 'bg-[#0A84FF]/25 text-white' : 'text-[#a1a1a6] hover:text-white'}`}
            >
              <WifiOff className="w-3.5 h-3.5" /> Offline
            </button>
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() => switchMode('online_multiplayer')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer ${isOnline ? 'bg-[#30D158]/25 text-white' : 'text-[#a1a1a6] hover:text-white'}`}
            >
              <Wifi className="w-3.5 h-3.5" /> Online (LAN)
            </button>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="rounded-xl border border-white/[0.06] bg-[#141416] p-3">
            <div className="text-[10px] uppercase tracking-wide text-[#6e6e73]">Active Workspace</div>
            <div className="mt-1 font-semibold text-white">{isOnline ? 'Online Multiplayer' : 'Offline Single Player'}</div>
          </div>
          <div className="rounded-xl border border-white/[0.06] bg-[#141416] p-3 min-w-0">
            <div className="text-[10px] uppercase tracking-wide text-[#6e6e73]">Account ID</div>
            <div className="mt-1 font-mono text-[11px] text-[#F5F5F7] truncate" title={accountId}>{accountId || 'Loading...'}</div>
          </div>
          <div className="rounded-xl border border-white/[0.06] bg-[#141416] p-3">
            <div className="text-[10px] uppercase tracking-wide text-[#6e6e73]">Display Name</div>
            <div className="mt-1 font-semibold text-white truncate" title={displayName}>{displayName || 'Loading...'}</div>
          </div>
          <div className="rounded-xl border border-white/[0.06] bg-[#141416] p-3">
            <div className="text-[10px] uppercase tracking-wide text-[#6e6e73]">Vault Storage</div>
            <div className="mt-1 font-mono text-[11px] text-[#F5F5F7]">{isOnline ? 'online_vault.redb' : 'offline_vault.redb'}</div>
          </div>
        </div>
      </div>

      <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Wrench className="w-4 h-4 text-[#ff9f0a]" /> Play &amp; Setup
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div>
            <label className={label}>Build Version</label>
            <input
              className={input}
              list="launcher-build-versions"
              value={buildVersion}
              onChange={(e) => setBuildVersion(e.target.value)}
              placeholder="44.10"
            />
            <datalist id="launcher-build-versions">
              {BUILD_VERSIONS.map((v) => <option key={v} value={v} />)}
            </datalist>
          </div>
          <div className="sm:col-span-2">
            <label className={label}>Build Folder</label>
            <input
              className={input}
              value={buildFolderInput}
              onChange={(e) => setBuildFolderInput(e.target.value)}
              placeholder="C:\\Games\\Fortnite_44.10 (launcher default if empty)"
            />
          </div>
          <div>
            <label className={label}>Target Device</label>
            <select className={input} value={targetDevice} onChange={(e) => setTargetDevice(e.target.value)}>
              {TARGET_DEVICES.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
            </select>
          </div>
          <div>
            <label className={label}>LAN Host IPv4</label>
            <input
              className={input}
              value={lanHostIp}
              onChange={(e) => setLanHostIp(e.target.value)}
              placeholder={isOnline ? '192.168.1.50' : '127.0.0.1'}
              disabled={!isOnline}
            />
          </div>
          <div>
            <label className={label}>Playlist</label>
            <select className={input} value={playlistId} onChange={(e) => setPlaylistId(e.target.value)}>
              {PLAYLISTS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </div>
          <div>
            <label className={label}>AI Bot Fill (0 - 99)</label>
            <input
              type="number"
              min={0}
              max={99}
              className={input}
              value={botCount}
              onChange={(e) => setBotCount(Math.max(0, Math.min(99, Number(e.target.value) || 0)))}
            />
          </div>
          <div className="flex items-end pb-2">
            <label className="inline-flex items-center gap-2 text-xs text-[#F5F5F7]">
              <input
                type="checkbox"
                checked={injectGameserver}
                onChange={(e) => setInjectGameserver(e.target.checked)}
                className="accent-[#0A84FF]"
              />
              Inject Local GameServer DLL
            </label>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btn} disabled={Boolean(busy)} onClick={saveSettings}>
            <RefreshCw className={`w-3.5 h-3.5 ${busy === 'save' ? 'animate-spin' : ''}`} /> Save Settings
          </button>
          <button type="button" className={btn} disabled={Boolean(busy)} onClick={() => queueAction('detect_version', 'Auto-Detect Version')}>
            <Terminal className="w-3.5 h-3.5" /> Auto-Detect Version
          </button>
          <button type="button" className={btn} disabled={Boolean(busy)} onClick={() => queueAction('prepare', 'Prepare & Clone Client')}>
            <Hammer className="w-3.5 h-3.5" /> Prepare &amp; Clone Client
          </button>
          <button type="button" className={btn} disabled={Boolean(busy)} onClick={() => queueAction('export_device', 'Export Device Config')}>
            Export Device Config
          </button>
          <button type="button" className={btn} disabled={Boolean(busy)} onClick={checkDiscordBot}>
            <RefreshCw className={`w-3.5 h-3.5 ${busy === 'discord' ? 'animate-spin' : ''}`} /> Check Discord Bot
          </button>
          <button type="button" className={btnPrimary} disabled={Boolean(busy)} onClick={() => queueAction('launch', 'Launch Session')}>
            <Play className="w-3.5 h-3.5" /> Launch Session
          </button>
          <button type="button" className={btnDanger} disabled={Boolean(busy)} onClick={() => queueAction('stop', 'Stop Session')}>
            <Square className="w-3.5 h-3.5" /> Stop Session
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <div className="rounded-xl border border-white/[0.06] bg-[#141416] p-3 space-y-1">
            <div className="text-xs font-semibold text-white">Backport Studio</div>
            <p className="text-[11px] text-[#8E8E93]">Run the backporter or scan Creative assets with the launcher&apos;s configured Paks folder.</p>
            <div className="pt-2">
              <label className={label}>Retail Paks Folder</label>
              <input
                className={input}
                value={pakSourcePathInput}
                onChange={(e) => setPakSourcePathInput(e.target.value)}
                placeholder="C:\\Program Files\\Epic Games\\Fortnite\\FortniteGame\\Content\\Paks"
              />
            </div>
            <div className="flex flex-wrap gap-2 pt-2">
              <button type="button" className={btn} disabled={Boolean(busy)} onClick={() => queueAction('backport', 'Backport Studio')}>
                <Terminal className="w-3.5 h-3.5" /> Run project-r-backporter
              </button>
              <button type="button" className={btn} disabled={Boolean(busy)} onClick={() => queueAction('scan_creative', 'Creative Scan')}>
                Scan Creative Assets
              </button>
            </div>
          </div>
          <div className="rounded-xl border border-white/[0.06] bg-[#141416] p-3 space-y-1">
            <div className="text-xs font-semibold text-white">Session Queue</div>
            <p className="text-[11px] text-[#8E8E93]">
              Pending action: <span className="font-mono text-[#F5F5F7]">{vault?.launcherPendingAction || 'none'}</span>
              {' · '}Session: <span className="text-[#F5F5F7]">{vault?.sessionActive ? 'active' : 'stopped'}</span>
            </p>
            <p className="text-[11px] text-[#6e6e73]">
              Forwarded to the local backend now; if the backend is offline, the launcher applies it on its next portal poll.
            </p>
          </div>
        </div>
      </div>

      <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <Gift className="w-4 h-4 text-[#bf5af2]" /> Admin Locker
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={btnPrimary}
            disabled={Boolean(busy)}
            onClick={() => runLockerAction('unlock-all', { action: 'unlock_all' })}
          >
            <ShieldCheck className="w-3.5 h-3.5" /> Unlock All + STW
          </button>
          <button
            type="button"
            className={btn}
            disabled={Boolean(busy)}
            onClick={() => runLockerAction('refund-tickets', { action: 'reset_refund_tickets' })}
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset Refund Tickets
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={label}>V-Bucks (max 250,000)</label>
            <div className="flex gap-2">
              <input
                className={input}
                type="number"
                min={0}
                max={250000}
                value={vbucksInput}
                onChange={(e) => setVbucksInput(e.target.value)}
              />
              <button
                type="button"
                className={btn}
                disabled={Boolean(busy)}
                onClick={() => runLockerAction('vbucks', { action: 'set_vbucks', amount: Number(vbucksInput) })}
              >
                <Coins className="w-3.5 h-3.5" /> Set
              </button>
            </div>
          </div>
          <div>
            <label className={label}>Grant Template ID</label>
            <div className="flex gap-2">
              <input
                className={input}
                value={grantTemplateId}
                onChange={(e) => setGrantTemplateId(e.target.value)}
                placeholder="AthenaCharacter:CID_028_Athena_Commando_F"
              />
              <button
                type="button"
                className={btn}
                disabled={Boolean(busy) || !grantTemplateId.trim()}
                onClick={() => runLockerAction('grant', { action: 'grant', templateId: grantTemplateId.trim() })}
              >
                Grant
              </button>
            </div>
          </div>
          <div>
            <label className={label}>Golden Peely: {peelyPercent}%</label>
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={0}
                max={100}
                value={peelyPercent}
                onChange={(e) => setPeelyPercent(Number(e.target.value))}
                className="flex-1 accent-[#bf5af2]"
              />
              <button
                type="button"
                className={btn}
                disabled={Boolean(busy)}
                onClick={() => runLockerAction('peely', { action: 'set_peely', percent: peelyPercent })}
              >
                Apply
              </button>
            </div>
          </div>
          <div>
            <label className={label}>Scratched 8-Ball: {eightBallPercent}%</label>
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={0}
                max={100}
                value={eightBallPercent}
                onChange={(e) => setEightBallPercent(Number(e.target.value))}
                className="flex-1 accent-[#bf5af2]"
              />
              <button
                type="button"
                className={btn}
                disabled={Boolean(busy)}
                onClick={() => runLockerAction('8ball', { action: 'set_8ball', percent: eightBallPercent })}
              >
                Apply
              </button>
            </div>
          </div>
        </div>
      </div>

      <RaikaImportCard onImported={onRefreshVault} />
      <FnggImportCard onImported={onRefreshVault} />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <ShoppingBag className="w-4 h-4 text-[#30d158]" /> ShopAI Studio
          </div>
          <p className="text-[11px] text-[#8E8E93]">
            Load the current catalog or force a 24-hour AI shop rotation. The portal shop updates at the same time.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btn} disabled={Boolean(busy)} onClick={() => rotateShop('live')}>
              <RefreshCw className={`w-3.5 h-3.5 ${busy === 'shop-live' ? 'animate-spin' : ''}`} /> Load Current Shop
            </button>
            <button type="button" className={btn} disabled={Boolean(busy)} onClick={() => rotateShop('curated')}>
              <ShoppingBag className="w-3.5 h-3.5" /> Force 24h AI Rotation
            </button>
          </div>
        </div>

        <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <ShieldCheck className="w-4 h-4 text-[#64d2ff]" /> Security Shield
          </div>
          <p className="text-[11px] text-[#8E8E93]">
            Query ProjectR-Shield integrity, bound endpoints, telemetry count, and loopback isolation.
          </p>
          <div>
            <label className={label}>Admin Secret (used for this session only, not stored)</label>
            <input
              type="password"
              className={input}
              value={adminSecret}
              onChange={(e) => setAdminSecret(e.target.value)}
              placeholder="PROJECTR_ADMIN_SECRET (optional if backend has none)"
              autoComplete="off"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btn} disabled={Boolean(busy) || !adminSecret.trim()} onClick={applyShieldSecret}>
              <ShieldCheck className="w-3.5 h-3.5" /> Apply Secret
            </button>
            <button type="button" className={btn} disabled={Boolean(busy)} onClick={checkShield}>
              <ShieldCheck className="w-3.5 h-3.5" /> Query Shield Integrity
            </button>
          </div>
          {shieldReport && (
            <pre className="max-h-52 overflow-auto rounded-xl border border-white/[0.06] bg-[#141416] p-3 text-[11px] text-[#a1a1a6]">
              {shieldReport}
            </pre>
          )}
        </div>
      </div>
    </section>
  );
};
