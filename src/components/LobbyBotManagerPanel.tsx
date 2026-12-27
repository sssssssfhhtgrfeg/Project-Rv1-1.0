import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Check,
  Copy,
  Crown,
  KeyRound,
  LogOut,
  MessageSquare,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Rocket,
  Save,
  Search,
  Send,
  ShieldCheck,
  Shuffle,
  Square,
  Trash2,
  Unlink,
  UserPlus,
  Users,
  X,
} from 'lucide-react';

type CosmeticSlotKey = 'outfit' | 'backBling' | 'pickaxe' | 'emote' | 'kicks' | 'wrap';

interface BotCosmetics {
  outfit: string;
  backBling: string;
  pickaxe: string;
  emote: string;
  kicks: string;
  wrap: string;
  banner: string;
}

interface BotSettings {
  mode: string;
  autoAcceptFriends: boolean;
  autoAcceptInvites: boolean;
  autoLeaveOnLaunch: boolean;
  playlist: string;
  botFill: number;
  level: number;
  crowns: number;
  platform: string;
  whitelist: string[];
  partyPin: string;
}

interface PartyMember {
  accountId: string;
  displayName: string;
  isBot: boolean;
  ready: boolean;
  leader: boolean;
}

interface LobbyBot {
  id: string;
  mode: 'virtual' | 'linked';
  accountId: string;
  displayName: string;
  xmppJid: string;
  vaultId?: string | null;
  state: string;
  lastError?: string | null;
  equipped: BotCosmetics;
  equippedPngs?: Record<string, string | null>;
  settings: BotSettings;
  createdAt: string;
  partyId?: string | null;
  partyMembers: PartyMember[];
  friends: string[];
  uptimeSeconds: number;
  liveConnected: boolean;
  localOnly: boolean;
}

interface LobbySnapshot {
  type?: string;
  source?: string;
  localOnly: boolean;
  liveConnected: boolean;
  vaultLocked: boolean;
  vaultKeyError?: string | null;
  vaultKeyEnv: string;
  platforms: string[];
  playlists: string[];
  automationModes: string[];
  chatCommands: string;
  bots: LobbyBot[];
  parties: Array<Record<string, unknown>>;
  activity: string[];
}

interface VaultEntry {
  id: string;
  label: string;
  accountIdMasked: string;
  ownerUserId?: string | null;
  createdAt: string;
  hasDeviceId: boolean;
  hasSecret: boolean;
}

interface VaultResponse {
  entries: VaultEntry[];
  vaultLocked: boolean;
  vaultKeyEnv: string;
  vaultKeyHint: string;
  vaultKeyError?: string | null;
}

interface CosmeticHit {
  templateId: string;
  bareId: string;
  category: string;
  name: string;
  pngUrl?: string | null;
}

interface BotPreset {
  id: string;
  name: string;
  cosmetics: BotCosmetics;
  settings?: BotSettings | null;
  createdAt: string;
}

interface SpawnResponse {
  ok: boolean;
  bot: LobbyBot;
  snapshot: LobbySnapshot;
}

interface MutationResponse {
  ok?: boolean;
  snapshot?: LobbySnapshot;
  reply?: string | null;
  detail?: string;
  error?: string;
}

const SLOTS: Array<{ key: CosmeticSlotKey; label: string; dir: string }> = [
  { key: 'outfit', label: 'Outfit', dir: 'outfits' },
  { key: 'backBling', label: 'Back Bling', dir: 'backblings' },
  { key: 'pickaxe', label: 'Pickaxe', dir: 'pickaxes' },
  { key: 'emote', label: 'Emote', dir: 'emotes' },
  { key: 'kicks', label: 'Kicks', dir: 'shoes' },
  { key: 'wrap', label: 'Wrap', dir: 'wraps' },
];

const STATE_STYLES: Record<string, string> = {
  Offline: 'bg-zinc-800 text-zinc-400 border-zinc-700',
  Authenticating: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
  IdleInLobby: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
  InParty: 'bg-sky-500/15 text-sky-300 border-sky-500/40',
  Ready: 'bg-lime-500/15 text-lime-300 border-lime-500/40',
  InMatch: 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/40',
  Error: 'bg-red-500/15 text-red-300 border-red-500/40',
};

const MODE_LABELS: Record<string, string> = {
  bot_lobby: 'Bot Lobby (leave on launch)',
  stay_in_match: 'Stay in Match',
  afkhub: 'AFK Hub',
};

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(`/api/lobby-bots${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  const text = await resp.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text || `Request failed (${resp.status})` };
  }
  if (!resp.ok) {
    const message =
      typeof (data as { error?: unknown })?.error === 'string'
        ? String((data as { error: string }).error)
        : `Request failed (${resp.status})`;
    throw new Error(message);
  }
  return data as T;
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function formatUptime(totalSeconds: number): string {
  const seconds = Math.max(0, Math.trunc(totalSeconds || 0));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function botInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'PR';
  return parts
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');
}

export const LobbyBotManagerPanel: React.FC = () => {
  const [snapshot, setSnapshot] = useState<LobbySnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [selectedBotId, setSelectedBotId] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const [spawnOpen, setSpawnOpen] = useState(false);
  const [spawnMode, setSpawnMode] = useState<'virtual' | 'linked'>('virtual');
  const [spawnName, setSpawnName] = useState('');
  const [spawnPresetId, setSpawnPresetId] = useState('');
  const [spawnVaultId, setSpawnVaultId] = useState('');

  const [vaultOpen, setVaultOpen] = useState(false);
  const [vault, setVault] = useState<VaultResponse | null>(null);
  const [vaultLabel, setVaultLabel] = useState('');
  const [vaultAccountId, setVaultAccountId] = useState('');
  const [vaultDeviceId, setVaultDeviceId] = useState('');
  const [vaultSecret, setVaultSecret] = useState('');

  const [presets, setPresets] = useState<BotPreset[]>([]);
  const [applyPresetId, setApplyPresetId] = useState('');

  const [draft, setDraft] = useState<BotSettings | null>(null);
  const [whitelistText, setWhitelistText] = useState('');

  const [cosSlot, setCosSlot] = useState<CosmeticSlotKey>('outfit');
  const [cosQuery, setCosQuery] = useState('');
  const [cosHits, setCosHits] = useState<CosmeticHit[]>([]);
  const [cosLoading, setCosLoading] = useState(false);
  const [cosManualId, setCosManualId] = useState('');

  const [presetJson, setPresetJson] = useState('');
  const [chatInput, setChatInput] = useState('');
  const [lastReply, setLastReply] = useState<string | null>(null);
  const [eventFrom, setEventFrom] = useState('local_player');
  const [kickTarget, setKickTarget] = useState('');

  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flashNotice = useCallback((text: string) => {
    setNotice(text);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 4000);
  }, []);

  const load = useCallback(async () => {
    try {
      const data = await api<LobbySnapshot>('');
      setSnapshot(data);
      setError(null);
    } catch (err) {
      setError(errMsg(err));
    }
  }, []);

  const loadPresets = useCallback(async () => {
    try {
      const data = await api<{ presets: BotPreset[] }>('/presets');
      setPresets(data.presets || []);
    } catch {
      // Presets are optional; keep the panel usable without them.
    }
  }, []);

  const loadVault = useCallback(async () => {
    try {
      const data = await api<VaultResponse>('/vault');
      setVault(data);
    } catch (err) {
      setError(errMsg(err));
    }
  }, []);

  useEffect(() => {
    void load();
    void loadPresets();
    void loadVault();
    const timer = setInterval(() => void load(), 3000);
    return () => {
      clearInterval(timer);
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    };
  }, [load, loadPresets, loadVault]);

  // Optional live push: the built-in portal engine streams from the same origin,
  // the optional Rust backend streams from its admin port. Polling still runs.
  const engineSource = snapshot?.source;
  const hasSnapshot = snapshot !== null;
  useEffect(() => {
    if (typeof window === 'undefined' || !hasSnapshot) return undefined;
    const isPortal = engineSource === 'portal';
    if (!isPortal && window.location.protocol !== 'http:') return undefined;
    let ws: WebSocket | null = null;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = isPortal
      ? `${proto}//${window.location.host}/ws/lobby-bots`
      : `ws://${window.location.hostname}:3553/ws/lobby-bots`;
    try {
      ws = new WebSocket(url);
      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(String(event.data)) as LobbySnapshot;
          if (data && Array.isArray(data.bots)) setSnapshot(data);
        } catch {
          // Ignore malformed frames; polling still runs.
        }
      };
      ws.onerror = () => {
        // WebSocket is optional; polling continues.
      };
    } catch {
      ws = null;
    }
    return () => {
      try {
        ws?.close();
      } catch {
        // ignore
      }
    };
  }, [engineSource, hasSnapshot]);

  const bots = snapshot?.bots ?? [];
  const active = useMemo(
    () => bots.find((b) => b.id === selectedBotId) ?? bots[0] ?? null,
    [bots, selectedBotId],
  );
  const activeSettingsKey = active ? JSON.stringify(active.settings) : '';
  const activeEquippedKey = active ? JSON.stringify(active.equipped) : '';

  useEffect(() => {
    if (!active) {
      setDraft(null);
      setWhitelistText('');
      setPresetJson('');
      return;
    }
    setDraft(active.settings);
    setWhitelistText(active.settings.whitelist.join(', '));
    setPresetJson(
      JSON.stringify(
        { name: `${active.displayName} preset`, cosmetics: active.equipped, settings: active.settings },
        null,
        2,
      ),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.id, activeSettingsKey, activeEquippedKey]);

  // Search the cosmetic catalog for the selected slot.
  useEffect(() => {
    if (!active) {
      setCosHits([]);
      return undefined;
    }
    const slot = SLOTS.find((s) => s.key === cosSlot) ?? SLOTS[0];
    let cancelled = false;
    setCosLoading(true);
    const timer = setTimeout(() => {
      void api<{ items: CosmeticHit[] }>(
        `/catalog?category=${encodeURIComponent(slot.dir)}&q=${encodeURIComponent(cosQuery.trim())}&limit=24`,
      )
        .then((data) => {
          if (!cancelled) setCosHits(data.items || []);
        })
        .catch(() => {
          if (!cancelled) setCosHits([]);
        })
        .finally(() => {
          if (!cancelled) setCosLoading(false);
        });
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [active?.id, cosSlot, cosQuery]);

  const mutate = useCallback(
    async (label: string, fn: () => Promise<void>) => {
      setBusy(label);
      setError(null);
      try {
        await fn();
      } catch (err) {
        setError(errMsg(err));
      } finally {
        setBusy(null);
      }
    },
    [],
  );

  const copyText = useCallback((key: string, text: string) => {
    void navigator.clipboard?.writeText(text).catch(() => {});
    setCopied(key);
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopied(null), 1500);
  }, []);

  const applySnapshotFrom = (data: MutationResponse) => {
    if (data.snapshot) setSnapshot(data.snapshot);
  };

  // ------- Spawn / lifecycle -------

  const handleSpawn = () => {
    void mutate('spawn', async () => {
      const payload: Record<string, string> = { mode: spawnMode };
      if (spawnName.trim()) payload.display_name = spawnName.trim();
      if (spawnPresetId) payload.preset_id = spawnPresetId;
      if (spawnMode === 'linked') {
        if (!spawnVaultId) throw new Error('Pick a linked vault entry, or use Virtual mode.');
        payload.vault_id = spawnVaultId;
      }
      const data = await api<SpawnResponse>('/spawn', { method: 'POST', body: JSON.stringify(payload) });
      setSnapshot(data.snapshot);
      setSelectedBotId(data.bot.id);
      setSpawnOpen(false);
      setSpawnName('');
      setSpawnPresetId('');
      flashNotice(`${data.bot.displayName} is online.`);
    });
  };

  const handleBotAction = (label: string, path: string, body?: Record<string, unknown>) => {
    if (!active) return;
    void mutate(label, async () => {
      const data = await api<MutationResponse>(`/${active.id}${path}`, {
        method: 'POST',
        body: JSON.stringify(body ?? {}),
      });
      applySnapshotFrom(data);
      if (data.detail) flashNotice(data.detail);
    });
  };

  const handleStop = () => {
    if (!active) return;
    void mutate('stop', async () => {
      const data = await api<MutationResponse>(`/${active.id}/stop`, { method: 'POST', body: '{}' });
      applySnapshotFrom(data);
    });
  };

  const handleResume = () => {
    if (!active) return;
    void mutate('resume', async () => {
      const data = await api<MutationResponse>(`/${active.id}/resume`, { method: 'POST', body: '{}' });
      applySnapshotFrom(data);
    });
  };

  const handleDelete = () => {
    if (!active) return;
    const target = active;
    if (typeof window !== 'undefined' && !window.confirm(`Delete ${target.displayName}?`)) return;
    void mutate('delete', async () => {
      const data = await api<MutationResponse>(`/${target.id}`, { method: 'DELETE' });
      applySnapshotFrom(data);
      setSelectedBotId(null);
      flashNotice(`${target.displayName} deleted.`);
    });
  };

  // ------- Cosmetics -------

  const applyCosmetic = (slot: CosmeticSlotKey, value: string) => {
    if (!active) return;
    void mutate('cosmetic', async () => {
      const data = await api<MutationResponse>(`/${active.id}/cosmetics`, {
        method: 'PATCH',
        body: JSON.stringify({ [slot]: value }),
      });
      applySnapshotFrom(data);
      setCosManualId('');
    });
  };

  // ------- Settings -------

  const saveSettings = () => {
    if (!active || !draft) return;
    const whitelist = whitelistText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const payload: BotSettings = { ...draft, whitelist };
    void mutate('settings', async () => {
      const data = await api<MutationResponse>(`/${active.id}/settings`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      applySnapshotFrom(data);
      flashNotice('Settings saved.');
    });
  };

  // ------- Vault -------

  const handleVaultLink = () => {
    void mutate('vault', async () => {
      const data = await api<{ vault: VaultEntry[] }>('/vault/link', {
        method: 'POST',
        body: JSON.stringify({
          label: vaultLabel.trim(),
          account_id: vaultAccountId.trim(),
          device_id: vaultDeviceId.trim(),
          secret: vaultSecret.trim(),
        }),
      });
      setVaultSecret('');
      setVaultDeviceId('');
      setVaultAccountId('');
      setVaultLabel('');
      flashNotice('Device auth validated and stored encrypted.');
      await loadVault();
      if (data.vault) setVault((prev) => (prev ? { ...prev, entries: data.vault } : prev));
    });
  };

  const handleVaultDelete = (entry: VaultEntry) => {
    if (typeof window !== 'undefined' && !window.confirm(`Unlink and wipe '${entry.label}'?`)) return;
    void mutate('vault', async () => {
      await api(`/vault/${encodeURIComponent(entry.id)}`, { method: 'DELETE' });
      flashNotice(`Vault entry '${entry.label}' wiped.`);
      await loadVault();
      await load();
    });
  };

  // ------- Presets -------

  const handleSavePresetJson = () => {
    if (!active) return;
    void mutate('preset', async () => {
      let parsed: { name?: string; cosmetics?: Partial<BotCosmetics>; settings?: Partial<BotSettings> };
      try {
        parsed = JSON.parse(presetJson) as typeof parsed;
      } catch {
        throw new Error('Preset JSON is not valid JSON.');
      }
      const name = (parsed.name || `${active.displayName} preset`).trim();
      const data = await api<{ preset: BotPreset }>('/presets', {
        method: 'POST',
        body: JSON.stringify({
          name,
          cosmetics: parsed.cosmetics ?? active.equipped,
          settings: parsed.settings ?? active.settings,
        }),
      });
      await loadPresets();
      setApplyPresetId(data.preset.id);
      flashNotice(`Preset '${data.preset.name}' saved.`);
    });
  };

  const handleApplyPreset = () => {
    if (!active) return;
    const preset = presets.find((p) => p.id === applyPresetId);
    if (!preset) return;
    void mutate('preset', async () => {
      const cosData = await api<MutationResponse>(`/${active.id}/cosmetics`, {
        method: 'PATCH',
        body: JSON.stringify(preset.cosmetics),
      });
      applySnapshotFrom(cosData);
      if (preset.settings) {
        const setData = await api<MutationResponse>(`/${active.id}/settings`, {
          method: 'PATCH',
          body: JSON.stringify(preset.settings),
        });
        applySnapshotFrom(setData);
      }
      flashNotice(`Preset '${preset.name}' applied to ${active.displayName}.`);
    });
  };

  // ------- Chat -------

  const handleChatSend = () => {
    if (!active) return;
    const message = chatInput.trim();
    if (!message) return;
    void mutate('chat', async () => {
      const data = await api<MutationResponse>(`/${active.id}/chat`, {
        method: 'POST',
        body: JSON.stringify({ message, from: 'local_player' }),
      });
      setChatInput('');
      setLastReply(data.reply || null);
      applySnapshotFrom(data);
    });
  };

  // ------- Render -------

  const stateBadge = (state: string) =>
    STATE_STYLES[state] || 'bg-zinc-800 text-zinc-300 border-zinc-700';

  const partyCount = active?.partyMembers.length ?? 0;
  const cosSlotDef = SLOTS.find((s) => s.key === cosSlot) ?? SLOTS[0];

  return (
    <section className="space-y-5">
      <div className="border border-zinc-800 bg-zinc-950 rounded-lg p-5 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <Bot className="w-5 h-5 text-amber-400" />
              <h2 className="text-base font-semibold text-white">Lobby Bot Manager</h2>
              <span className="text-[10px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded border border-emerald-500/40 bg-emerald-500/10 text-emerald-300">
                {snapshot?.source === 'portal' ? 'Portal built-in' : 'Local backend'}
              </span>
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed max-w-3xl">
              Spawn bots with one click. They run inside the portal by default, so no separate
              backend is needed. If the optional Project R backend is running, the portal uses it
              instead. Virtual bots need no login. Bots exist in the local lobby-bot engine, local
              XMPP bridge, and this dashboard only. They do not connect to Epic&apos;s live servers
              or live parties.
            </p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-zinc-500">
              <span>
                Engine:{' '}
                <span className={snapshot ? 'text-emerald-300' : 'text-red-300'}>
                  {snapshot
                    ? snapshot.source === 'portal'
                      ? 'portal built-in (no backend needed)'
                      : 'Rust backend'
                    : 'offline'}
                </span>
              </span>
              <span>Bots: {bots.length}</span>
              <span>Auto-refresh: 3s</span>
              <span>
                Vault:{' '}
                <span className={snapshot?.vaultLocked ? 'text-amber-300' : 'text-emerald-300'}>
                  {snapshot?.vaultLocked ? 'locked' : 'unlocked'}
                </span>
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setSpawnMode('virtual');
                setSpawnOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md bg-amber-500 hover:bg-amber-400 text-black text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5" />
              Spawn Instant Virtual Bot
            </button>
            <button
              type="button"
              onClick={() => {
                setVaultOpen((v) => !v);
                void loadVault();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-xs text-zinc-200"
            >
              <KeyRound className="w-3.5 h-3.5" />
              Link Epic Device Auth
            </button>
            <button
              type="button"
              onClick={() => {
                void load();
                void loadVault();
                void loadPresets();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-zinc-800 bg-zinc-950 hover:bg-zinc-900 text-xs text-zinc-300"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </button>
          </div>
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-md border border-red-500/40 bg-red-950/30 px-3 py-2 text-xs text-red-200">
            <X className="w-3.5 h-3.5 mt-0.5 shrink-0" />
            <span className="break-words">{error}</span>
          </div>
        )}
        {notice && !error && (
          <div className="flex items-start gap-2 rounded-md border border-emerald-500/40 bg-emerald-950/30 px-3 py-2 text-xs text-emerald-200">
            <Check className="w-3.5 h-3.5 mt-0.5 shrink-0" />
            <span className="break-words">{notice}</span>
          </div>
        )}
      </div>

      {/* Linked device auth vault drawer */}
      {vaultOpen && (
        <div className="border border-zinc-800 bg-zinc-950 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-amber-400" />
              Linked Accounts Vault (encrypted at rest)
            </h3>
            <button
              type="button"
              onClick={() => setVaultOpen(false)}
              className="text-zinc-400 hover:text-white"
              aria-label="Close vault drawer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="space-y-3">
              <p className="text-xs text-zinc-400 leading-relaxed">
                Optional. Link a secondary Epic account with its own{' '}
                <span className="font-mono text-zinc-200">device_auth</span> values. The lobby-bot
                engine checks them once against Epic&apos;s OAuth{' '}
                <span className="font-mono">device_auth</span> grant when{' '}
                <span className="font-mono">LOBBY_BOT_EPIC_CLIENT_ID</span> and{' '}
                <span className="font-mono">LOBBY_BOT_EPIC_CLIENT_SECRET</span> are set, then stores{' '}
                <span className="font-mono">device_id</span> and{' '}
                <span className="font-mono">secret</span> encrypted with AES-256-GCM. Secrets are never
                shown again or logged. Linked bots still run locally only.
              </p>
              {vault?.vaultLocked && (
                <div className="rounded-md border border-amber-500/40 bg-amber-950/20 px-3 py-2 text-[11px] text-amber-200 space-y-1">
                  <div className="font-semibold">Vault is locked</div>
                  <div>
                    Set <span className="font-mono">{vault.vaultKeyEnv || 'LOBBY_BOT_VAULT_KEY'}</span> in
                    the environment to 32 random bytes (64 hex characters), then restart the portal or
                    backend. The portal also makes a local key file automatically.
                  </div>
                  {vault.vaultKeyError && <div className="text-red-300">{vault.vaultKeyError}</div>}
                </div>
              )}
              <ol className="text-[11px] text-zinc-400 space-y-1.5 list-decimal pl-4">
                <li>
                  Sign in to Fortnite on a <span className="text-zinc-200">secondary</span> Epic account
                  (not your main account).
                </li>
                <li>
                  Get that account&apos;s <span className="font-mono text-zinc-200">account_id</span>,{' '}
                  <span className="font-mono text-zinc-200">device_id</span>, and{' '}
                  <span className="font-mono text-zinc-200">secret</span> from a device authorization you
                  created for it (for example with a community DeviceAuth helper).
                </li>
                <li>
                  Set <span className="font-mono text-zinc-200">LOBBY_BOT_EPIC_CLIENT_ID</span> and{' '}
                  <span className="font-mono text-zinc-200">LOBBY_BOT_EPIC_CLIENT_SECRET</span> for the
                  portal or backend so it can validate the grant.
                </li>
                <li>Paste the values below and press Link. Use Unlink &amp; Wipe to erase them any time.</li>
              </ol>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  value={vaultLabel}
                  onChange={(e) => setVaultLabel(e.target.value)}
                  placeholder="Label (e.g. Alt #1)"
                  className="px-3 py-2 rounded-md border border-zinc-800 bg-black text-xs text-white placeholder:text-zinc-600"
                />
                <input
                  value={vaultAccountId}
                  onChange={(e) => setVaultAccountId(e.target.value)}
                  placeholder="Account ID"
                  autoComplete="off"
                  className="px-3 py-2 rounded-md border border-zinc-800 bg-black text-xs text-white placeholder:text-zinc-600 font-mono"
                />
                <input
                  value={vaultDeviceId}
                  onChange={(e) => setVaultDeviceId(e.target.value)}
                  placeholder="Device ID"
                  autoComplete="off"
                  className="px-3 py-2 rounded-md border border-zinc-800 bg-black text-xs text-white placeholder:text-zinc-600 font-mono"
                />
                <input
                  value={vaultSecret}
                  onChange={(e) => setVaultSecret(e.target.value)}
                  placeholder="Secret"
                  type="password"
                  autoComplete="off"
                  className="px-3 py-2 rounded-md border border-zinc-800 bg-black text-xs text-white placeholder:text-zinc-600 font-mono"
                />
              </div>
              <button
                type="button"
                disabled={busy === 'vault' || vault?.vaultLocked === true}
                onClick={handleVaultLink}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-black text-xs font-semibold"
              >
                <KeyRound className="w-3.5 h-3.5" />
                {busy === 'vault' ? 'Linking...' : 'Link & Encrypt'}
              </button>
            </div>

            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-zinc-300 uppercase tracking-wider">
                Stored entries ({(vault?.entries ?? []).length})
              </h4>
              {(vault?.entries ?? []).length === 0 && (
                <p className="text-xs text-zinc-500">No linked device auth entries yet.</p>
              )}
              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {(vault?.entries ?? []).map((entry) => (
                  <div
                    key={entry.id}
                    className="flex items-center justify-between gap-2 rounded-md border border-zinc-800 bg-black/60 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-white truncate">{entry.label}</div>
                      <div className="text-[11px] font-mono text-zinc-400 truncate">
                        {entry.accountIdMasked} · device id + secret encrypted
                      </div>
                      <div className="text-[10px] text-zinc-600 font-mono">{entry.id}</div>
                    </div>
                    <button
                      type="button"
                      disabled={busy === 'vault'}
                      onClick={() => handleVaultDelete(entry)}
                      className="inline-flex items-center gap-1 px-2 py-1.5 rounded border border-red-500/40 bg-red-950/30 hover:bg-red-900/40 text-[11px] text-red-200 shrink-0"
                    >
                      <Unlink className="w-3 h-3" />
                      Unlink &amp; Wipe
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Spawn modal */}
      {spawnOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-lg border border-zinc-700 bg-zinc-950 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                <Rocket className="w-4 h-4 text-amber-400" />
                Spawn Lobby Bot
              </h3>
              <button
                type="button"
                onClick={() => setSpawnOpen(false)}
                className="text-zinc-400 hover:text-white"
                aria-label="Close spawn dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {(['virtual', 'linked'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setSpawnMode(mode)}
                  className={`px-3 py-2 rounded-md border text-xs font-medium ${
                    spawnMode === mode
                      ? 'border-amber-500/60 bg-amber-500/15 text-amber-200'
                      : 'border-zinc-800 bg-black text-zinc-300 hover:bg-zinc-900'
                  }`}
                >
                  {mode === 'virtual' ? 'Virtual (zero setup)' : 'Linked (vault account)'}
                </button>
              ))}
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] text-zinc-400">Bot name (optional)</label>
              <input
                value={spawnName}
                onChange={(e) => setSpawnName(e.target.value)}
                maxLength={32}
                placeholder="ProjectR Bot"
                className="w-full px-3 py-2 rounded-md border border-zinc-800 bg-black text-xs text-white placeholder:text-zinc-600"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] text-zinc-400">Preset (optional)</label>
              <select
                value={spawnPresetId}
                onChange={(e) => setSpawnPresetId(e.target.value)}
                className="w-full px-3 py-2 rounded-md border border-zinc-800 bg-black text-xs text-white"
              >
                <option value="">Default loadout</option>
                {presets.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.name}
                  </option>
                ))}
              </select>
            </div>
            {spawnMode === 'linked' && (
              <div className="space-y-1.5">
                <label className="text-[11px] text-zinc-400">Vault entry</label>
                {(vault?.entries ?? []).length === 0 ? (
                  <p className="text-[11px] text-amber-300">
                    No vault entries. Open &quot;Link Epic Device Auth&quot; first.
                  </p>
                ) : (
                  <select
                    value={spawnVaultId}
                    onChange={(e) => setSpawnVaultId(e.target.value)}
                    className="w-full px-3 py-2 rounded-md border border-zinc-800 bg-black text-xs text-white"
                  >
                    <option value="">Pick a linked account</option>
                    {(vault?.entries ?? []).map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.label} ({entry.accountIdMasked})
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
            <p className="text-[11px] text-zinc-500">
              Bots spawn on this machine only (portal built-in or the optional Rust backend). No Epic
              credentials are needed for Virtual mode.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSpawnOpen(false)}
                className="px-3 py-2 rounded-md border border-zinc-800 bg-black text-xs text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy === 'spawn'}
                onClick={handleSpawn}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-black text-xs font-semibold"
              >
                <Play className="w-3.5 h-3.5" />
                {busy === 'spawn' ? 'Spawning...' : 'Spawn Bot'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Fleet */}
      {!snapshot && !error && (
        <div className="border border-zinc-800 bg-zinc-950 rounded-lg p-5 text-xs text-zinc-400">
          Loading lobby bots...
        </div>
      )}

      {snapshot && bots.length === 0 && (
        <div className="border border-dashed border-zinc-700 bg-zinc-950 rounded-lg p-8 text-center space-y-3">
          <Bot className="w-8 h-8 text-zinc-600 mx-auto" />
          <div className="text-sm font-medium text-zinc-200">No lobby bots yet</div>
          <p className="text-xs text-zinc-500 max-w-md mx-auto">
            Press <span className="text-amber-300">Spawn Instant Virtual Bot</span> to create one. Bots
            run inside the portal, so no separate backend is needed. No account login is needed.
          </p>
          <button
            type="button"
            onClick={() => {
              setSpawnMode('virtual');
              setSpawnOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md bg-amber-500 hover:bg-amber-400 text-black text-xs font-semibold"
          >
            <Plus className="w-3.5 h-3.5" />
            Spawn Instant Virtual Bot
          </button>
        </div>
      )}

      {bots.length > 0 && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
          {/* Fleet cards */}
          <div className="space-y-3 xl:col-span-1">
            <h3 className="text-xs font-semibold text-zinc-300 uppercase tracking-wider flex items-center gap-1.5">
              <Radio className="w-3.5 h-3.5 text-amber-400" />
              Bot Fleet ({bots.length})
            </h3>
            {bots.map((bot) => {
              const selected = active?.id === bot.id;
              const avatar = bot.equippedPngs?.outfitUrl;
              return (
                <button
                  key={bot.id}
                  type="button"
                  onClick={() => setSelectedBotId(bot.id)}
                  className={`w-full text-left rounded-lg border p-3 space-y-2 transition-colors ${
                    selected
                      ? 'border-amber-500/60 bg-amber-950/10'
                      : 'border-zinc-800 bg-zinc-950 hover:bg-zinc-900/60'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div className="relative w-12 h-12 shrink-0 rounded-md border border-zinc-800 bg-black overflow-hidden flex items-center justify-center">
                      <span className="text-xs font-mono text-zinc-500">{botInitials(bot.displayName)}</span>
                      {avatar && (
                        <img
                          src={avatar}
                          alt={bot.displayName}
                          className="absolute inset-0 w-full h-full object-contain"
                          onError={(e) => {
                            e.currentTarget.style.display = 'none';
                          }}
                        />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-sm font-medium text-white truncate">{bot.displayName}</span>
                        <span
                          className={`text-[9px] font-mono uppercase px-1.5 py-0.5 rounded border ${
                            bot.mode === 'linked'
                              ? 'border-sky-500/40 bg-sky-500/10 text-sky-300'
                              : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                          }`}
                        >
                          {bot.mode}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-zinc-500 truncate">{bot.accountId}</div>
                      <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`text-[10px] font-medium px-1.5 py-0.5 rounded border ${stateBadge(bot.state)}`}
                        >
                          {bot.state}
                        </span>
                        <span className="text-[10px] text-zinc-500 font-mono">
                          up {formatUptime(bot.uptimeSeconds)}
                        </span>
                        {bot.partyId && (
                          <span className="text-[10px] text-sky-300 font-mono">
                            party {bot.partyMembers.length}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Selected bot detail */}
          {active && (
            <div className="space-y-4 xl:col-span-2">
              <div className="border border-zinc-800 bg-zinc-950 rounded-lg p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="relative w-14 h-14 shrink-0 rounded-md border border-zinc-800 bg-black overflow-hidden flex items-center justify-center">
                      <span className="text-xs font-mono text-zinc-500">{botInitials(active.displayName)}</span>
                      {active.equippedPngs?.outfitUrl && (
                        <img
                          src={active.equippedPngs.outfitUrl}
                          alt={active.displayName}
                          className="absolute inset-0 w-full h-full object-contain"
                          onError={(e) => {
                            e.currentTarget.style.display = 'none';
                          }}
                        />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-white truncate">{active.displayName}</div>
                      <div className="text-[11px] font-mono text-zinc-500 truncate">{active.xmppJid}</div>
                      <div className="text-[11px] text-zinc-400">
                        {MODE_LABELS[active.settings.mode] || active.settings.mode} · {active.settings.platform}{' '}
                        platform badge
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={active.state !== 'Offline'}
                      onClick={handleResume}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-emerald-500/40 bg-emerald-950/30 hover:bg-emerald-900/40 disabled:opacity-40 text-[11px] text-emerald-200"
                    >
                      <Play className="w-3 h-3" />
                      Start
                    </button>
                    <button
                      type="button"
                      disabled={active.state === 'Offline'}
                      onClick={handleStop}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-amber-500/40 bg-amber-950/30 hover:bg-amber-900/40 disabled:opacity-40 text-[11px] text-amber-200"
                    >
                      <Square className="w-3 h-3" />
                      Stop
                    </button>
                    <button
                      type="button"
                      onClick={() => copyText('account', active.accountId)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-zinc-700 bg-black hover:bg-zinc-900 text-[11px] text-zinc-200"
                    >
                      {copied === 'account' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      Copy Username
                    </button>
                    <button
                      type="button"
                      disabled={busy === 'delete'}
                      onClick={handleDelete}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-red-500/40 bg-red-950/30 hover:bg-red-900/40 text-[11px] text-red-200"
                    >
                      <Trash2 className="w-3 h-3" />
                      Delete
                    </button>
                  </div>
                </div>

                {active.lastError && (
                  <div className="rounded border border-red-500/40 bg-red-950/30 px-2.5 py-1.5 text-[11px] text-red-200">
                    {active.lastError}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!active.partyId}
                    onClick={() => handleBotAction('party', '/party/action', { action: 'ready' })}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-lime-500/40 bg-lime-950/20 hover:bg-lime-900/30 disabled:opacity-40 text-[11px] text-lime-200"
                  >
                    Ready
                  </button>
                  <button
                    type="button"
                    disabled={!active.partyId}
                    onClick={() => handleBotAction('party', '/party/action', { action: 'unready' })}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-zinc-700 bg-black hover:bg-zinc-900 disabled:opacity-40 text-[11px] text-zinc-200"
                  >
                    Unready
                  </button>
                  <button
                    type="button"
                    disabled={!active.partyId}
                    onClick={() => handleBotAction('party', '/party/action', { action: 'leave' })}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-zinc-700 bg-black hover:bg-zinc-900 disabled:opacity-40 text-[11px] text-zinc-200"
                  >
                    <LogOut className="w-3 h-3" />
                    Leave Party
                  </button>
                  <button
                    type="button"
                    disabled={active.state === 'Offline'}
                    onClick={() => handleBotAction('party', '/party/action', { action: 'join', actor: eventFrom.trim() || 'local_player' })}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-sky-500/40 bg-sky-950/20 hover:bg-sky-900/30 disabled:opacity-40 text-[11px] text-sky-200"
                  >
                    <Users className="w-3 h-3" />
                    Join Local Party
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  <div className="rounded-md border border-zinc-800 bg-black/50 p-2.5 space-y-1.5">
                    <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                      Party roster ({partyCount})
                    </div>
                    {active.partyMembers.length === 0 ? (
                      <div className="text-[11px] text-zinc-500">Not in a party.</div>
                    ) : (
                      <div className="space-y-1">
                        {active.partyMembers.map((member) => (
                          <div key={member.accountId} className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="text-zinc-200 truncate">
                              {member.leader ? '★ ' : ''}
                              {member.displayName}
                              <span className="text-zinc-500 font-mono ml-1">({member.accountId})</span>
                            </span>
                            <span className={member.ready ? 'text-lime-300' : 'text-zinc-500'}>
                              {member.ready ? 'ready' : 'idle'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="rounded-md border border-zinc-800 bg-black/50 p-2.5 space-y-2">
                    <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                      Local events (test auto behaviors)
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        value={eventFrom}
                        onChange={(e) => setEventFrom(e.target.value)}
                        placeholder="player account"
                        className="w-32 px-2 py-1 rounded border border-zinc-800 bg-black text-[11px] text-white placeholder:text-zinc-600"
                      />
                      <button
                        type="button"
                        disabled={active.state === 'Offline'}
                        onClick={() => handleBotAction('event', '/events', { event: 'party_invite', fromAccount: eventFrom.trim() || 'local_player' })}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-zinc-700 bg-black hover:bg-zinc-900 disabled:opacity-40 text-[11px] text-zinc-200"
                      >
                        <UserPlus className="w-3 h-3" />
                        Party invite
                      </button>
                      <button
                        type="button"
                        disabled={active.state === 'Offline'}
                        onClick={() => handleBotAction('event', '/events', { event: 'friend_request', fromAccount: eventFrom.trim() || 'local_player' })}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-zinc-700 bg-black hover:bg-zinc-900 disabled:opacity-40 text-[11px] text-zinc-200"
                      >
                        Friend request
                      </button>
                      <button
                        type="button"
                        disabled={active.state === 'Offline'}
                        onClick={() => handleBotAction('event', '/events', { event: 'match_launch' })}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-zinc-700 bg-black hover:bg-zinc-900 disabled:opacity-40 text-[11px] text-zinc-200"
                      >
                        Match launch
                      </button>
                      <button
                        type="button"
                        disabled={active.state === 'Offline'}
                        onClick={() => handleBotAction('event', '/events', { event: 'randomize' })}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-zinc-700 bg-black hover:bg-zinc-900 disabled:opacity-40 text-[11px] text-zinc-200"
                      >
                        <Shuffle className="w-3 h-3" />
                        Randomize Flex
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        value={kickTarget}
                        onChange={(e) => setKickTarget(e.target.value)}
                        placeholder="kick target account"
                        className="w-36 px-2 py-1 rounded border border-zinc-800 bg-black text-[11px] text-white placeholder:text-zinc-600"
                      />
                      <button
                        type="button"
                        disabled={!active.partyId || !kickTarget.trim()}
                        onClick={() => handleBotAction('party', '/party/action', { action: 'kick', target: kickTarget.trim() })}
                        className="px-2 py-1 rounded border border-zinc-700 bg-black hover:bg-zinc-900 disabled:opacity-40 text-[11px] text-zinc-200"
                      >
                        Kick
                      </button>
                      <button
                        type="button"
                        disabled={!active.partyId}
                        onClick={() => handleBotAction('party', '/party/action', { action: 'promote', target: kickTarget.trim() || undefined })}
                        className="px-2 py-1 rounded border border-zinc-700 bg-black hover:bg-zinc-900 disabled:opacity-40 text-[11px] text-zinc-200"
                      >
                        Promote
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Visual locker & style customizer */}
              <div className="border border-zinc-800 bg-zinc-950 rounded-lg p-4 space-y-3">
                <h3 className="text-xs font-semibold text-zinc-300 uppercase tracking-wider">
                  Visual Locker &amp; Style Customizer
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {SLOTS.map((slot) => (
                    <button
                      key={slot.key}
                      type="button"
                      onClick={() => setCosSlot(slot.key)}
                      className={`px-2.5 py-1 rounded border text-[11px] ${
                        cosSlot === slot.key
                          ? 'border-amber-500/60 bg-amber-500/15 text-amber-200'
                          : 'border-zinc-800 bg-black text-zinc-300 hover:bg-zinc-900'
                      }`}
                    >
                      {slot.label}
                    </button>
                  ))}
                </div>
                <div className="text-[11px] text-zinc-400">
                  Equipped {cosSlotDef.label}:{' '}
                  <span className="font-mono text-zinc-200 break-all">
                    {active.equipped[cosSlot] || '(none)'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[180px]">
                    <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      value={cosQuery}
                      onChange={(e) => setCosQuery(e.target.value)}
                      placeholder={`Search ${cosSlotDef.label.toLowerCase()} by name or id`}
                      className="w-full pl-8 pr-3 py-2 rounded-md border border-zinc-800 bg-black text-xs text-white placeholder:text-zinc-600"
                    />
                  </div>
                  <input
                    value={cosManualId}
                    onChange={(e) => setCosManualId(e.target.value)}
                    placeholder="or paste template ID"
                    className="w-52 px-2.5 py-2 rounded-md border border-zinc-800 bg-black text-[11px] font-mono text-white placeholder:text-zinc-600"
                  />
                  <button
                    type="button"
                    disabled={!cosManualId.trim() || busy === 'cosmetic'}
                    onClick={() => applyCosmetic(cosSlot, cosManualId.trim())}
                    className="px-2.5 py-2 rounded-md border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 text-[11px] text-zinc-200"
                  >
                    Use ID
                  </button>
                  <button
                    type="button"
                    disabled={!active.equipped[cosSlot] || busy === 'cosmetic'}
                    onClick={() => applyCosmetic(cosSlot, '')}
                    className="px-2.5 py-2 rounded-md border border-zinc-800 bg-black hover:bg-zinc-900 disabled:opacity-40 text-[11px] text-zinc-400"
                  >
                    Clear
                  </button>
                </div>
                {cosLoading && <div className="text-[11px] text-zinc-500">Searching catalog...</div>}
                {!cosLoading && cosHits.length === 0 && (
                  <div className="text-[11px] text-zinc-500">
                    No cached {cosSlotDef.label.toLowerCase()} matches. Sync the asset catalog in Locker &amp;
                    Stats, or paste a template ID.
                  </div>
                )}
                <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-2 max-h-72 overflow-y-auto pr-1">
                  {cosHits.map((hit) => (
                    <button
                      key={hit.templateId}
                      type="button"
                      disabled={busy === 'cosmetic'}
                      onClick={() => applyCosmetic(cosSlot, hit.templateId)}
                      title={`${hit.name} — ${hit.templateId}`}
                      className={`rounded-md border p-1.5 bg-black hover:border-amber-500/50 text-left space-y-1 ${
                        active.equipped[cosSlot] === hit.templateId
                          ? 'border-amber-500/60'
                          : 'border-zinc-800'
                      }`}
                    >
                      <div className="h-16 flex items-center justify-center overflow-hidden">
                        {hit.pngUrl ? (
                          <img
                            src={hit.pngUrl}
                            alt={hit.name}
                            loading="lazy"
                            className="max-h-16 max-w-full object-contain"
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                            }}
                          />
                        ) : (
                          <Bot className="w-6 h-6 text-zinc-700" />
                        )}
                      </div>
                      <div className="text-[10px] text-zinc-200 truncate">{hit.name}</div>
                      <div className="text-[9px] font-mono text-zinc-500 truncate">{hit.bareId}</div>
                    </button>
                  ))}
                </div>

                {draft && (
                  <>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-zinc-800">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px] text-zinc-400">
                          <span>Level</span>
                          <span className="font-mono text-zinc-200">{draft.level}</span>
                        </div>
                        <input
                          type="range"
                          min={1}
                          max={1000}
                          value={draft.level}
                          onChange={(e) => setDraft({ ...draft, level: Number(e.target.value) })}
                          className="w-full accent-amber-500"
                        />
                      </div>
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px] text-zinc-400">
                          <span>Crown Wins</span>
                          <span className="font-mono text-zinc-200 flex items-center gap-1">
                            <Crown className="w-3 h-3 text-amber-400" />
                            {draft.crowns}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={9999}
                          value={draft.crowns}
                          onChange={(e) => setDraft({ ...draft, crowns: Number(e.target.value) })}
                          className="w-full accent-amber-500"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[11px] text-zinc-400">Platform badge</label>
                        <select
                          value={draft.platform}
                          onChange={(e) => setDraft({ ...draft, platform: e.target.value })}
                          className="w-full px-2.5 py-2 rounded-md border border-zinc-800 bg-black text-xs text-white"
                        >
                          {(snapshot?.platforms ?? ['WIN', 'PS5', 'XSX', 'SWT', 'IOS', 'AND']).map((p) => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="space-y-1">
                        <label className="text-[11px] text-zinc-400">Automation mode</label>
                        <select
                          value={draft.mode}
                          onChange={(e) => {
                            const mode = e.target.value;
                            setDraft({ ...draft, mode, autoLeaveOnLaunch: mode === 'bot_lobby' });
                          }}
                          className="w-full px-2.5 py-2 rounded-md border border-zinc-800 bg-black text-xs text-white"
                        >
                          {(snapshot?.automationModes ?? ['bot_lobby', 'stay_in_match', 'afkhub']).map((m) => (
                            <option key={m} value={m}>
                              {MODE_LABELS[m] || m}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="space-y-1">
                        <label className="text-[11px] text-zinc-400">Private-server playlist (virtual mode)</label>
                        <select
                          value={draft.playlist}
                          onChange={(e) => setDraft({ ...draft, playlist: e.target.value })}
                          className="w-full px-2.5 py-2 rounded-md border border-zinc-800 bg-black text-xs text-white"
                        >
                          {(snapshot?.playlists ?? [draft.playlist]).map((pl) => (
                            <option key={pl} value={pl}>
                              {pl}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="space-y-1">
                        <label className="text-[11px] text-zinc-400">AI bot fill (0 - 99)</label>
                        <input
                          type="number"
                          min={0}
                          max={99}
                          value={draft.botFill}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              botFill: Math.max(0, Math.min(99, Number(e.target.value) || 0)),
                            })
                          }
                          className="w-full px-2.5 py-2 rounded-md border border-zinc-800 bg-black text-xs text-white"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div className="space-y-2 rounded-md border border-zinc-800 bg-black/40 p-3">
                        <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                          Access control
                        </div>
                        <label className="flex items-center justify-between text-[11px] text-zinc-300">
                          Auto-accept friend requests
                          <input
                            type="checkbox"
                            checked={draft.autoAcceptFriends}
                            onChange={(e) => setDraft({ ...draft, autoAcceptFriends: e.target.checked })}
                            className="accent-amber-500"
                          />
                        </label>
                        <label className="flex items-center justify-between text-[11px] text-zinc-300">
                          Auto-accept party invites
                          <input
                            type="checkbox"
                            checked={draft.autoAcceptInvites}
                            onChange={(e) => setDraft({ ...draft, autoAcceptInvites: e.target.checked })}
                            className="accent-amber-500"
                          />
                        </label>
                        <label className="flex items-center justify-between text-[11px] text-zinc-300">
                          Leave party on match launch
                          <input
                            type="checkbox"
                            checked={draft.autoLeaveOnLaunch}
                            onChange={(e) =>
                              setDraft({
                                ...draft,
                                autoLeaveOnLaunch: e.target.checked,
                                mode: e.target.checked
                                  ? 'bot_lobby'
                                  : draft.mode === 'bot_lobby'
                                    ? 'stay_in_match'
                                    : draft.mode,
                              })
                            }
                            className="accent-amber-500"
                          />
                        </label>
                        <input
                          value={whitelistText}
                          onChange={(e) => setWhitelistText(e.target.value)}
                          placeholder="Whitelist (comma separated usernames)"
                          className="w-full px-2.5 py-1.5 rounded border border-zinc-800 bg-black text-[11px] text-white placeholder:text-zinc-600"
                        />
                        <input
                          value={draft.partyPin}
                          onChange={(e) =>
                            setDraft({ ...draft, partyPin: e.target.value.replace(/[^0-9]/g, '').slice(0, 8) })
                          }
                          placeholder="Optional party PIN (4-8 digits)"
                          className="w-full px-2.5 py-1.5 rounded border border-zinc-800 bg-black text-[11px] text-white placeholder:text-zinc-600"
                        />
                      </div>
                      <div className="space-y-2 rounded-md border border-zinc-800 bg-black/40 p-3">
                        <div className="text-[10px] uppercase tracking-wider text-zinc-500">
                          Shareable JSON preset
                        </div>
                        <textarea
                          value={presetJson}
                          onChange={(e) => setPresetJson(e.target.value)}
                          rows={7}
                          spellCheck={false}
                          className="w-full px-2 py-1.5 rounded border border-zinc-800 bg-black text-[10px] font-mono text-zinc-300"
                        />
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy === 'preset'}
                            onClick={handleSavePresetJson}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-zinc-700 bg-black hover:bg-zinc-900 disabled:opacity-40 text-[11px] text-zinc-200"
                          >
                            <Save className="w-3 h-3" />
                            Save JSON as preset
                          </button>
                          <button
                            type="button"
                            onClick={() => copyText('preset', presetJson)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-zinc-700 bg-black hover:bg-zinc-900 text-[11px] text-zinc-200"
                          >
                            {copied === 'preset' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                            Copy JSON
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <select
                          value={applyPresetId}
                          onChange={(e) => setApplyPresetId(e.target.value)}
                          className="px-2 py-1.5 rounded border border-zinc-800 bg-black text-[11px] text-white"
                        >
                          <option value="">Apply saved preset...</option>
                          {presets.map((preset) => (
                            <option key={preset.id} value={preset.id}>
                              {preset.name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={!applyPresetId || busy === 'preset'}
                          onClick={handleApplyPreset}
                          className="px-2 py-1.5 rounded border border-zinc-700 bg-black hover:bg-zinc-900 disabled:opacity-40 text-[11px] text-zinc-200"
                        >
                          Apply Preset
                        </button>
                      </div>
                      <button
                        type="button"
                        disabled={busy === 'settings'}
                        onClick={saveSettings}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-black text-xs font-semibold"
                      >
                        <Save className="w-3.5 h-3.5" />
                        {busy === 'settings' ? 'Saving...' : 'Save Settings'}
                      </button>
                    </div>
                  </>
                )}
              </div>

              {/* Party chat + activity */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="border border-zinc-800 bg-zinc-950 rounded-lg p-4 space-y-2">
                  <h3 className="text-xs font-semibold text-zinc-300 uppercase tracking-wider flex items-center gap-1.5">
                    <MessageSquare className="w-3.5 h-3.5 text-amber-400" />
                    Party Chat (local)
                  </h3>
                  <p className="text-[11px] text-zinc-500">
                    Type <span className="font-mono text-zinc-300">!help</span> or commands like{' '}
                    <span className="font-mono text-zinc-300">!emote EID_Floss</span>,{' '}
                    <span className="font-mono text-zinc-300">!level 250</span>,{' '}
                    <span className="font-mono text-zinc-300">!platform PS5</span>.
                  </p>
                  <div className="flex items-center gap-1.5">
                    <input
                      value={chatInput}
                      onChange={(e) => setChatInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleChatSend();
                      }}
                      placeholder={`Message ${active.displayName}`}
                      className="flex-1 px-2.5 py-2 rounded-md border border-zinc-800 bg-black text-xs text-white placeholder:text-zinc-600"
                    />
                    <button
                      type="button"
                      disabled={busy === 'chat' || !chatInput.trim()}
                      onClick={handleChatSend}
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-md bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-black text-xs font-semibold"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Send
                    </button>
                  </div>
                  {lastReply && (
                    <div className="rounded border border-amber-500/30 bg-amber-950/20 px-2.5 py-1.5 text-[11px] text-amber-100 break-words">
                      {lastReply}
                    </div>
                  )}
                </div>
                <div className="border border-zinc-800 bg-zinc-950 rounded-lg p-4 space-y-2">
                  <h3 className="text-xs font-semibold text-zinc-300 uppercase tracking-wider">
                    Live Activity
                  </h3>
                  {(snapshot?.activity ?? []).length === 0 ? (
                    <div className="text-[11px] text-zinc-500">No activity yet.</div>
                  ) : (
                    <div className="space-y-1 max-h-48 overflow-y-auto pr-1">
                      {(snapshot?.activity ?? []).slice(0, 30).map((line, idx) => (
                        <div key={idx} className="text-[11px] font-mono text-zinc-400 break-words">
                          {line}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};

export default LobbyBotManagerPanel;
