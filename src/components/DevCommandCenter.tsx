import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  Link2,
  Lock,
  LogOut,
  RefreshCw,
  Shield,
  ShieldAlert,
  Terminal,
  Trash2,
} from 'lucide-react';
import { OFFLINE_SITE_URL, ONLINE_SITE_URL, GITHUB_REPO_URL } from '../lib/releaseInfo';

interface DevAuthUser {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
}

interface DevAuthStatus {
  connected: boolean;
  oauthConfigured: boolean;
  user: DevAuthUser | null;
  isOwner?: boolean;
  ownerConfigured?: boolean;
  devRole?: 'owner' | 'dev' | 'member' | 'guest';
}

interface DevCommandSpec {
  id: string;
  usage: string;
  category: string;
  description: string;
}

interface DevAuditEntry {
  id: string;
  timestamp: string;
  actor: string;
  command: string;
  summary: string;
  ok: boolean;
}

interface DevOverview {
  owner: { id: string; username: string; role: string };
  vaultSummary: {
    displayName: string;
    buildVersion: string;
    progressionMode: 'unlock_all' | 'progression';
    vbucks: number;
    battlePassLevel: number;
    grantedCount: number;
    shopOffersCount: number;
    shopRotationId: string;
    shopLockoutUntil: number | null;
    targetDevice: string;
    lanHostIp: string;
    stats: {
      wins: number;
      eliminations: number;
      matchesPlayed: number;
      stwMissionsCompleted: number;
      creativeMinutes: number;
    };
  };
  keyringStatus: {
    mainKeyConfigured: boolean;
    dynamicKeyCount: number;
    updatedAt: string;
  };
  timeline: {
    events: Record<string, { event_name: string; active: boolean }>;
    active_playlist_override?: string | null;
  };
  hardware: {
    tier: string;
    platform: string;
    cpu_cores: number;
    memory_total_mb: number;
    memory_free_mb: number;
    scan_strategy: string;
    buffer_limit_mb: number;
  };
  gatewayStatus: {
    connected?: boolean;
    botTag?: string | null;
  };
  envReadiness: Array<{ key: string; label: string; configured: boolean }>;
  commands: DevCommandSpec[];
  auditLog: DevAuditEntry[];
}

interface DevCommandCenterProps {
  status: DevAuthStatus | null;
  connecting: boolean;
  onConnectDiscord: () => void;
  onDisconnect: () => void;
  onRefreshAuth: () => void;
}

export const DevCommandCenter: React.FC<DevCommandCenterProps> = ({
  status,
  connecting,
  onConnectDiscord,
  onDisconnect,
  onRefreshAuth,
}) => {
  const [overview, setOverview] = useState<DevOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [accessError, setAccessError] = useState<string | null>(null);
  const [yourDiscordId, setYourDiscordId] = useState<string | null>(null);
  const [ownerConfigured, setOwnerConfigured] = useState<boolean>(true);
  const [copiedId, setCopiedId] = useState(false);

  const [commandInput, setCommandInput] = useState('');
  const [running, setRunning] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const [vbucksDraft, setVbucksDraft] = useState('');
  const [buildDraft, setBuildDraft] = useState('44.10');
  const [grantDraft, setGrantDraft] = useState('');
  const [eventNameDraft, setEventNameDraft] = useState('');
  const [playlistDraft, setPlaylistDraft] = useState('');
  const [lockoutDraft, setLockoutDraft] = useState('30');
  const [aesDraft, setAesDraft] = useState('');

  // Keep this private route out of search engines.
  useEffect(() => {
    const prevTitle = document.title;
    document.title = 'Project R — Private Workspace';
    let robotsMeta = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    let created = false;
    if (!robotsMeta) {
      robotsMeta = document.createElement('meta');
      robotsMeta.name = 'robots';
      document.head.appendChild(robotsMeta);
      created = true;
    }
    const prevContent = robotsMeta.content;
    robotsMeta.content = 'noindex, nofollow, noarchive';
    return () => {
      document.title = prevTitle;
      if (created && robotsMeta?.parentNode) {
        robotsMeta.parentNode.removeChild(robotsMeta);
      } else if (robotsMeta) {
        robotsMeta.content = prevContent;
      }
    };
  }, []);

  const loadOverview = useCallback(async () => {
    if (!status?.connected) {
      setOverview(null);
      setAccessError(null);
      return;
    }
    setLoading(true);
    setAccessError(null);
    try {
      const resp = await fetch('/api/dev/overview', { credentials: 'include' });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        setOverview(null);
        setOwnerConfigured(data.ownerConfigured !== false);
        setYourDiscordId(typeof data.yourDiscordId === 'string' ? data.yourDiscordId : status.user?.id || null);
        setAccessError(data.error || 'Owner authorization required.');
      } else {
        setOverview(data as DevOverview);
        setOwnerConfigured(true);
        setVbucksDraft(String(data.vaultSummary.vbucks));
        setBuildDraft(String(data.vaultSummary.buildVersion));
        setPlaylistDraft(data.timeline?.active_playlist_override || '');
      }
    } catch {
      setAccessError('Failed to reach the private dev API.');
    } finally {
      setLoading(false);
    }
  }, [status?.connected, status?.user?.id]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const runCommand = async (payload: { command?: string; args?: Record<string, unknown>; commandLine?: string }) => {
    setRunning(true);
    setFeedback(null);
    try {
      const resp = await fetch('/api/dev/command', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await resp.json();
      if (resp.ok && data.ok) {
        setFeedback({ ok: true, text: data.message || 'Command executed.' });
        setCommandInput('');
        await loadOverview();
      } else {
        setFeedback({ ok: false, text: data.error || 'Command failed.' });
      }
    } catch {
      setFeedback({ ok: false, text: 'Could not execute command.' });
    } finally {
      setRunning(false);
    }
  };

  const handleCopyId = (value: string) => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(value);
    }
    setCopiedId(true);
    setTimeout(() => setCopiedId(false), 2000);
  };

  const combinedSites = (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
      <a
        href={ONLINE_SITE_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="rounded-2xl border border-white/[0.08] bg-[#1C1C1E] p-4 hover:border-white/[0.2] hover:bg-[#2C2C2E]/50 transition-colors flex flex-col gap-1"
      >
        <div className="flex items-center justify-between text-sm font-semibold text-white">
          <span>Online Site</span>
          <ExternalLink className="w-3.5 h-3.5 text-[#8E8E93]" />
        </div>
        <div className="text-[11px] font-mono text-[#0A84FF] truncate">
          sssssssfhhtgrfeg.github.io/Project-Rv1-1.0
        </div>
        <div className="text-xs text-[#8E8E93] mt-1">Online Multiplayer portal (squads, parties, shared hubs)</div>
      </a>
      <a
        href="/offline/"
        className="rounded-2xl border border-white/[0.08] bg-[#1C1C1E] p-4 hover:border-white/[0.2] hover:bg-[#2C2C2E]/50 transition-colors flex flex-col gap-1"
      >
        <div className="flex items-center justify-between text-sm font-semibold text-white">
          <span>Offline Standalone Site</span>
          <ExternalLink className="w-3.5 h-3.5 text-[#8E8E93]" />
        </div>
        <div className="text-[11px] font-mono text-emerald-400 truncate">
          /offline/ (Single-Player)
        </div>
        <div className="text-xs text-[#8E8E93] mt-1">Offline solo companion &amp; local command reference</div>
      </a>
      <a
        href={GITHUB_REPO_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="rounded-2xl border border-white/[0.08] bg-[#1C1C1E] p-4 hover:border-zinc-600 transition-colors flex flex-col gap-1"
      >
        <div className="flex items-center justify-between text-sm font-semibold text-white">
          <span>GitHub Repository</span>
          <ExternalLink className="w-3.5 h-3.5 text-[#8E8E93]" />
        </div>
        <div className="text-[11px] font-mono text-[#8E8E93] truncate">
          github.com/sssssssfhhtgrfeg/Project-Rv1-1.0
        </div>
        <div className="text-xs text-[#8E8E93] mt-1">Source, CI builds &amp; release installers</div>
      </a>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#0B0B0D] text-[#F5F5F7]">
      <header className="sticky top-0 z-20 border-b border-white/[0.08] bg-[#1C1C1E]/80 backdrop-blur-[20px]">
        <div className="max-w-6xl mx-auto px-5 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <Shield className="w-4 h-4 text-[#30D158] shrink-0" />
            <span className="font-semibold text-sm truncate">Project R — Dev Console</span>
            {overview && (
              <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-lg bg-[#30D158]/15 text-[10px] font-semibold text-[#30D158]">
                {overview.owner.role} Verified
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {status?.connected && status.user ? (
              <>
                <span className="hidden sm:inline text-xs text-[#8E8E93] font-mono">
                  @{status.user.username}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onRefreshAuth();
                    void loadOverview();
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-xs text-[#F5F5F7]"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
                <button
                  type="button"
                  onClick={onDisconnect}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-xs text-[#F5F5F7]"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Disconnect
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={onConnectDiscord}
                disabled={connecting}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 text-xs font-semibold text-black"
              >
                <Link2 className="w-3.5 h-3.5" />
                {connecting ? 'Connecting...' : 'Connect Discord'}
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-5 py-6 space-y-6">
        {/* Combined Hub: Both Online + Offline + Full Workspace Switch */}
        <section className="space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h1 className="text-lg font-semibold text-white">Combined Hub (Online + Offline)</h1>
              <p className="text-xs text-[#8E8E93]">
                Private workspace combining both sites. Not listed on GitHub or linked from the public Online/Offline sites.
              </p>
            </div>
            <a
              href="/"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-xs font-medium text-[#F5F5F7]"
            >
              Open Full Combined App →
            </a>
          </div>
          {combinedSites}
        </section>

        {/* Gate 1: Not Connected to Discord */}
        {!status?.connected && (
          <section className="rounded-xl border border-white/[0.08] bg-[#1C1C1E] p-8 text-center space-y-4">
            <div className="mx-auto w-11 h-11 rounded-full border border-white/[0.12] bg-[#2C2C2E] flex items-center justify-center">
              <Lock className="w-5 h-5 text-[#E5E5EA]" />
            </div>
            <div className="space-y-1.5 max-w-md mx-auto">
              <h2 className="text-base font-semibold text-white">Admin &amp; Dev Tools Locked</h2>
              <p className="text-xs text-[#8E8E93]">
                Connect your Discord account to verify ownership and unlock dev commands, shop lockouts, vault controls,
                calendar overrides, and keyring management.
              </p>
            </div>
            <button
              type="button"
              onClick={onConnectDiscord}
              disabled={connecting}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 text-xs font-semibold text-black"
            >
              <Link2 className="w-4 h-4" />
              {connecting ? 'Connecting Discord...' : 'Connect Discord to Unlock'}
            </button>
          </section>
        )}

        {/* Gate 2: Connected, Not Authorized / Owner Not Configured */}
        {status?.connected && !overview && (
          <section className="rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 p-6 space-y-4">
            <div className="flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-[#0A84FF] shrink-0 mt-0.5" />
              <div className="space-y-2">
                <h2 className="text-sm font-semibold text-[#E5E5EA]">
                  {ownerConfigured ? 'Access Denied — Owner Account Required' : 'One-Time Owner Setup Required'}
                </h2>
                <p className="text-xs text-[#E5E5EA]">
                  {loading
                    ? 'Verifying Discord ownership on the server...'
                    : accessError || 'This account is not listed in DISCORD_OWNER_ID.'}
                </p>
                {yourDiscordId && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <span className="text-xs text-[#8E8E93]">Your verified Discord ID:</span>
                    <code className="px-2 py-1 rounded bg-[#2C2C2E]/60 border border-white/[0.12] text-xs font-mono text-[#64D2FF]">
                      {yourDiscordId}
                    </code>
                    <button
                      type="button"
                      onClick={() => handleCopyId(yourDiscordId)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-white/[0.12] bg-[#2C2C2E] hover:bg-[#3A3A3C] text-[11px] text-[#F5F5F7]"
                    >
                      {copiedId ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                      {copiedId ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                )}
                {!ownerConfigured && (
                  <p className="text-[11px] text-[#8E8E93]">
                    Set <code className="text-[#F5F5F7]">DISCORD_OWNER_ID=&quot;{yourDiscordId || 'YOUR_ID'}&quot;</code>{' '}
                    in your private server environment (never commit it), then restart or refresh.
                  </p>
                )}
              </div>
            </div>
          </section>
        )}

        {/* Unlocked Owner Dev Console */}
        {overview && (
          <>
            {feedback && (
              <div
                role="status"
                className={`rounded-2xl border px-4 py-3 text-xs font-medium ${
                  feedback.ok
                    ? 'border-[#30D158]/25 bg-[#30D158]/10 text-[#30D158]'
                    : 'border-red-800/60 bg-red-950/40 text-red-200'
                }`}
              >
                {feedback.text}
              </div>
            )}

            {/* Quick Stats */}
            <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-2xl border border-white/[0.08] bg-[#1C1C1E] p-4">
                <div className="text-[11px] text-[#8E8E93]">V-Bucks Balance</div>
                <div className="text-xl font-bold font-mono text-white mt-1">
                  {overview.vaultSummary.vbucks.toLocaleString()}
                </div>
                <div className="text-[11px] text-[#636366] mt-0.5">
                  Mode: {overview.vaultSummary.progressionMode}
                </div>
              </div>
              <div className="rounded-2xl border border-white/[0.08] bg-[#1C1C1E] p-4">
                <div className="text-[11px] text-[#8E8E93]">Active Build</div>
                <div className="text-xl font-bold font-mono text-[#64D2FF] mt-1">
                  {overview.vaultSummary.buildVersion}
                </div>
                <div className="text-[11px] text-[#636366] mt-0.5">
                  Device: {overview.vaultSummary.targetDevice}
                </div>
              </div>
              <div className="rounded-2xl border border-white/[0.08] bg-[#1C1C1E] p-4">
                <div className="text-[11px] text-[#8E8E93]">Locker / Shop</div>
                <div className="text-xl font-bold font-mono text-white mt-1">
                  {overview.vaultSummary.grantedCount} / {overview.vaultSummary.shopOffersCount}
                </div>
                <div className="text-[11px] text-[#636366] mt-0.5">
                  {overview.vaultSummary.shopLockoutUntil && overview.vaultSummary.shopLockoutUntil > Date.now()
                    ? 'Shop LOCKED'
                    : 'Shop Open'}
                </div>
              </div>
              <div className="rounded-2xl border border-white/[0.08] bg-[#1C1C1E] p-4">
                <div className="text-[11px] text-[#8E8E93]">Bot / Keyring</div>
                <div className="text-xl font-bold font-mono text-emerald-300 mt-1">
                  {overview.gatewayStatus?.connected ? 'Bot Online' : 'Standby'}
                </div>
                <div className="text-[11px] text-[#636366] mt-0.5">
                  Main AES: {overview.keyringStatus.mainKeyConfigured ? 'Set' : 'Unset'} ·{' '}
                  {overview.keyringStatus.dynamicKeyCount} dynamic
                </div>
              </div>
            </section>

            {/* Command Terminal */}
            <section className="rounded-xl border border-white/[0.08] bg-[#1C1C1E] p-5 space-y-4">
              <div className="flex items-center gap-2">
                <Terminal className="w-4 h-4 text-[#0A84FF]" />
                <h2 className="text-sm font-semibold text-white">Owner Command Console</h2>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!commandInput.trim()) return;
                  void runCommand({ commandLine: commandInput });
                }}
                className="flex flex-col sm:flex-row gap-2"
              >
                <input
                  type="text"
                  value={commandInput}
                  onChange={(e) => setCommandInput(e.target.value)}
                  placeholder="/vbucks 50000  |  /grant CID_...  |  /shop rotate  |  /lockout 0  |  /sync"
                  className="flex-1 rounded-xl border border-white/[0.12] bg-[#2C2C2E]/60 px-3 py-2 text-xs font-mono text-[#64D2FF] placeholder-zinc-500 focus:border-[#0A84FF] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={running || !commandInput.trim()}
                  className="px-4 py-2 rounded-xl bg-[#0A84FF] hover:bg-[#2E96FF] disabled:opacity-50 text-xs font-semibold text-white"
                >
                  {running ? 'Running...' : 'Execute'}
                </button>
              </form>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={running}
                  onClick={() => void runCommand({ command: 'rotate_shop' })}
                  className="px-2.5 py-1 rounded border border-white/[0.12] bg-[#2C2C2E] hover:bg-[#3A3A3C] text-[11px] text-[#F5F5F7]"
                >
                  Rotate Shop
                </button>
                <button
                  type="button"
                  disabled={running}
                  onClick={() =>
                    void runCommand({
                      command: 'set_mode',
                      args: {
                        mode:
                          overview.vaultSummary.progressionMode === 'unlock_all' ? 'progression' : 'unlock_all',
                      },
                    })
                  }
                  className="px-2.5 py-1 rounded border border-white/[0.12] bg-[#2C2C2E] hover:bg-[#3A3A3C] text-[11px] text-[#F5F5F7]"
                >
                  Switch to{' '}
                  {overview.vaultSummary.progressionMode === 'unlock_all' ? 'Progression' : 'Unlock All'}
                </button>
                <button
                  type="button"
                  disabled={running}
                  onClick={() => void runCommand({ command: 'sync_athena' })}
                  className="px-2.5 py-1 rounded border border-white/[0.12] bg-[#2C2C2E] hover:bg-[#3A3A3C] text-[11px] text-[#F5F5F7]"
                >
                  Sync athena_profile.json
                </button>
                <button
                  type="button"
                  disabled={running}
                  onClick={() => void runCommand({ command: 'shop_lockout', args: { minutes: 0 } })}
                  className="px-2.5 py-1 rounded border border-white/[0.12] bg-[#2C2C2E] hover:bg-[#3A3A3C] text-[11px] text-[#F5F5F7]"
                >
                  Lift Shop Lockout
                </button>
              </div>
            </section>

            {/* Direct Admin Controls Grid */}
            <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Vault / Build / Shop */}
              <div className="rounded-xl border border-white/[0.08] bg-[#1C1C1E] p-5 space-y-4">
                <h2 className="text-sm font-semibold text-white">Vault, Build &amp; Shop Controls</h2>

                <div className="flex gap-2">
                  <input
                    type="number"
                    min={0}
                    max={10000000}
                    value={vbucksDraft}
                    onChange={(e) => setVbucksDraft(e.target.value)}
                    placeholder="V-Bucks"
                    className="flex-1 rounded-xl border border-white/[0.12] bg-[#2C2C2E]/60 px-3 py-1.5 text-xs font-mono text-white"
                  />
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => void runCommand({ command: 'set_vbucks', args: { amount: Number(vbucksDraft) } })}
                    className="px-3 py-1.5 rounded-xl border border-white/[0.12] bg-[#2C2C2E] hover:bg-[#3A3A3C] text-xs text-white"
                  >
                    Set V-Bucks
                  </button>
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={buildDraft}
                    onChange={(e) => setBuildDraft(e.target.value)}
                    placeholder="44.10 or OT1"
                    className="flex-1 rounded-xl border border-white/[0.12] bg-[#2C2C2E]/60 px-3 py-1.5 text-xs font-mono text-white"
                  />
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => void runCommand({ command: 'set_build', args: { buildVersion: buildDraft } })}
                    className="px-3 py-1.5 rounded-xl border border-white/[0.12] bg-[#2C2C2E] hover:bg-[#3A3A3C] text-xs text-white"
                  >
                    Set Build
                  </button>
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={grantDraft}
                    onChange={(e) => setGrantDraft(e.target.value)}
                    placeholder="Template ID (e.g. CID_...)"
                    className="flex-1 rounded-xl border border-white/[0.12] bg-[#2C2C2E]/60 px-3 py-1.5 text-xs font-mono text-white"
                  />
                  <button
                    type="button"
                    disabled={running || !grantDraft.trim()}
                    onClick={() => void runCommand({ command: 'grant_item', args: { templateId: grantDraft } })}
                    className="px-3 py-1.5 rounded-xl border border-white/[0.12] bg-[#2C2C2E] hover:bg-[#3A3A3C] text-xs text-white disabled:opacity-50"
                  >
                    Grant
                  </button>
                </div>

                <div className="flex gap-2">
                  <input
                    type="number"
                    min={0}
                    max={10080}
                    value={lockoutDraft}
                    onChange={(e) => setLockoutDraft(e.target.value)}
                    placeholder="Minutes"
                    className="flex-1 rounded-xl border border-white/[0.12] bg-[#2C2C2E]/60 px-3 py-1.5 text-xs font-mono text-white"
                  />
                  <button
                    type="button"
                    disabled={running}
                    onClick={() =>
                      void runCommand({ command: 'shop_lockout', args: { minutes: Number(lockoutDraft) } })
                    }
                    className="px-3 py-1.5 rounded-xl border border-white/[0.1] bg-[#2C2C2E]/80 hover:bg-[#2C2C2E] text-xs text-[#E5E5EA]"
                  >
                    Lock Shop
                  </button>
                </div>
              </div>

              {/* Timeline & Keyring */}
              <div className="rounded-xl border border-white/[0.08] bg-[#1C1C1E] p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-white">Timeline &amp; AES Key Controls</h2>
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => void runCommand({ command: 'clear_events' })}
                    className="inline-flex items-center gap-1 text-[11px] text-[#8E8E93] hover:text-red-300"
                  >
                    <Trash2 className="w-3 h-3" />
                    Clear Events
                  </button>
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={eventNameDraft}
                    onChange={(e) => setEventNameDraft(e.target.value)}
                    placeholder="Event flag name"
                    className="flex-1 rounded-xl border border-white/[0.12] bg-[#2C2C2E]/60 px-3 py-1.5 text-xs font-mono text-white"
                  />
                  <button
                    type="button"
                    disabled={running || !eventNameDraft.trim()}
                    onClick={() =>
                      void runCommand({
                        command: 'toggle_event',
                        args: { eventName: eventNameDraft, active: true },
                      })
                    }
                    className="px-3 py-1.5 rounded-xl bg-[#30D158]/15 hover:bg-[#30D158]/25 text-xs font-medium text-[#30D158] disabled:opacity-50"
                  >
                    On
                  </button>
                  <button
                    type="button"
                    disabled={running || !eventNameDraft.trim()}
                    onClick={() =>
                      void runCommand({
                        command: 'toggle_event',
                        args: { eventName: eventNameDraft, active: false },
                      })
                    }
                    className="px-3 py-1.5 rounded-xl border border-white/[0.12] bg-[#2C2C2E] hover:bg-[#3A3A3C] text-xs text-[#F5F5F7] disabled:opacity-50"
                  >
                    Off
                  </button>
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={playlistDraft}
                    onChange={(e) => setPlaylistDraft(e.target.value)}
                    placeholder="Playlist override (empty clears)"
                    className="flex-1 rounded-xl border border-white/[0.12] bg-[#2C2C2E]/60 px-3 py-1.5 text-xs font-mono text-white"
                  />
                  <button
                    type="button"
                    disabled={running}
                    onClick={() =>
                      void runCommand({
                        command: 'set_playlist',
                        args: { playlistId: playlistDraft.trim() || null },
                      })
                    }
                    className="px-3 py-1.5 rounded-xl border border-white/[0.12] bg-[#2C2C2E] hover:bg-[#3A3A3C] text-xs text-white"
                  >
                    Apply
                  </button>
                </div>

                <div className="flex gap-2">
                  <input
                    type="password"
                    value={aesDraft}
                    onChange={(e) => setAesDraft(e.target.value)}
                    placeholder="Main AES key (64 hex chars, masked)"
                    className="flex-1 rounded-xl border border-white/[0.12] bg-[#2C2C2E]/60 px-3 py-1.5 text-xs font-mono text-white"
                  />
                  <button
                    type="button"
                    disabled={running || !aesDraft.trim()}
                    onClick={() => {
                      void runCommand({ command: 'reload_aes', args: { mainKey: aesDraft } });
                      setAesDraft('');
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-white/[0.1] bg-[#2C2C2E]/80 hover:bg-[#2C2C2E]/50 text-xs text-[#E5E5EA] disabled:opacity-50"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    Update
                  </button>
                </div>
              </div>
            </section>

            {/* Command Reference + Env Readiness + Audit Log */}
            <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-xl border border-white/[0.08] bg-[#1C1C1E] p-5 space-y-3">
                <h2 className="text-sm font-semibold text-white">Environment Readiness (Booleans Only)</h2>
                <div className="divide-y divide-white/[0.07]">
                  {overview.envReadiness.map((item) => (
                    <div key={item.key} className="py-2 flex items-center justify-between text-xs gap-3">
                      <div>
                        <div className="text-[#F5F5F7]">{item.label}</div>
                        <code className="text-[11px] text-[#636366]">{item.key}</code>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded font-mono text-[10px] ${
                          item.configured
                            ? 'bg-[#30D158]/15 text-[#30D158]'
                            : 'bg-[#2C2C2E] text-[#8E8E93] border border-white/[0.08]'
                        }`}
                      >
                        {item.configured ? 'Configured' : 'Unset'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-white/[0.08] bg-[#1C1C1E] p-5 space-y-3">
                <h2 className="text-sm font-semibold text-white">Owner Action Audit Log</h2>
                {overview.auditLog.length === 0 ? (
                  <p className="text-xs text-[#636366] py-6 text-center">No commands executed yet this session.</p>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                    {overview.auditLog.map((entry) => (
                      <div
                        key={entry.id}
                        className="rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 p-2.5 text-xs space-y-0.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <code className={entry.ok ? 'text-emerald-300' : 'text-red-300'}>
                            {entry.command}
                          </code>
                          <span className="text-[10px] font-mono text-[#636366]">
                            {new Date(entry.timestamp).toLocaleTimeString()}
                          </span>
                        </div>
                        <div className="text-[#E5E5EA]">{entry.summary}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {/* Full Command List */}
            <section className="rounded-xl border border-white/[0.08] bg-[#1C1C1E] p-5 space-y-3">
              <h2 className="text-sm font-semibold text-white">Available Owner Dev Commands</h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {overview.commands.map((cmd) => (
                  <div
                    key={cmd.id}
                    className="rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 px-3 py-2 flex items-start justify-between gap-2"
                  >
                    <div>
                      <code className="text-xs text-[#64D2FF] font-semibold">{cmd.usage}</code>
                      <div className="text-[11px] text-[#8E8E93] mt-0.5">{cmd.description}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCommandInput(cmd.usage.split(' ')[0] + ' ')}
                      className="text-[10px] px-2 py-0.5 rounded border border-white/[0.12] text-[#E5E5EA] hover:bg-[#2C2C2E] shrink-0"
                    >
                      Use
                    </button>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
};
