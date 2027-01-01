import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Copy, Heart, Plus, RefreshCw, Shield, Trash2, UserMinus, Users, X } from 'lucide-react';

interface CosmeticEntry {
  templateId?: string;
  name?: string;
  category?: string;
  iconUrl?: string;
  officialIconUrl?: string | null;
}

interface SocialStats {
  accountLevel?: number;
  wins?: number;
  lifetimeWins?: number;
  eliminations?: number;
  matchesPlayed?: number;
  kdRatio?: number;
  winRatePercent?: number;
  crownWins?: number;
  rankedDivision?: string;
  competePoints?: number;
}

interface SocialProfile {
  accountId: string;
  displayName: string;
  online?: boolean;
  status?: string;
  playlistId?: string;
  matchId?: string;
  accountLevel?: number;
  passLevel?: number;
  favorite?: boolean;
  alias?: string;
  stats?: SocialStats;
  cosmetics?: Record<string, CosmeticEntry | string | null> & {
    avatarUrl?: string;
    avatarOfficialUrl?: string;
    bannerIcon?: string;
    bannerColor?: string;
  };
  iconUrl?: { local?: string; official?: string } | string | null;
  officialIconUrl?: string | null;
}

interface FriendsPayload {
  ok: boolean;
  accountId: string;
  self?: SocialProfile;
  friends: SocialProfile[];
  incoming: SocialProfile[];
  outgoing: SocialProfile[];
  blocked: SocialProfile[];
  recent: SocialProfile[];
  onlineFriends?: number;
  totalFriends?: number;
  error?: string;
}

const ACCOUNT_STORAGE_KEY = 'projectr.social.accountId';
const DEFAULT_ACCOUNT = 'ProjectR_OfflineUser';

const SLOT_LABELS: Array<[string, string]> = [
  ['character', 'Outfit'],
  ['backpack', 'Back Bling'],
  ['pickaxe', 'Pickaxe'],
  ['glider', 'Glider'],
  ['contrail', 'Contrail'],
  ['emote', 'Emote'],
  ['wrap', 'Wrap'],
  ['shoes', 'Kicks'],
  ['companion', 'Sidekick'],
  ['vehicle', 'Vehicle'],
  ['instrument', 'Instrument'],
  ['jamTrack', 'Jam Track'],
  ['musicPack', 'Music Pack'],
  ['loadingScreen', 'Loading Screen'],
];

function statusLabel(profile: SocialProfile): string {
  switch (profile.status) {
    case 'in_match':
      return profile.playlistId ? `In game — ${profile.playlistId.replace(/^Playlist_/, '')}` : 'In game';
    case 'in_lobby':
      return profile.playlistId ? `In lobby — ${profile.playlistId.replace(/^Playlist_/, '')}` : 'In lobby';
    case 'online':
      return 'Online';
    default:
      return 'Offline';
  }
}

function statusColor(profile: SocialProfile): string {
  if (profile.status === 'in_match') return 'bg-[#ff9f0a]';
  if (profile.online) return 'bg-[#30d158]';
  return 'bg-[#5b6572]';
}

function cosmeticOf(profile: SocialProfile, slot: string): CosmeticEntry | null {
  const value = profile.cosmetics?.[slot];
  if (!value || typeof value !== 'object') return null;
  if (!value.templateId && !value.iconUrl) return null;
  return value;
}

function avatarCandidates(profile: SocialProfile): string[] {
  const list: string[] = [];
  const fromIcon = typeof profile.iconUrl === 'string' ? profile.iconUrl : profile.iconUrl?.local;
  const fromIconOfficial = typeof profile.iconUrl === 'object' && profile.iconUrl ? profile.iconUrl.official : profile.officialIconUrl;
  const fromCosmetics = profile.cosmetics?.character && typeof profile.cosmetics.character === 'object' ? profile.cosmetics.character.iconUrl : undefined;
  const fromCosmeticsOfficial =
    profile.cosmetics?.character && typeof profile.cosmetics.character === 'object'
      ? profile.cosmetics.character.officialIconUrl ?? undefined
      : undefined;
  for (const url of [fromIcon, fromCosmetics, fromCosmeticsOfficial, fromIconOfficial]) {
    if (url && !list.includes(url)) list.push(url);
  }
  return list;
}

function CosmeticIcon({
  entry,
  size = 40,
  label,
}: {
  entry: CosmeticEntry | null;
  size?: number;
  label?: string;
}) {
  const [step, setStep] = useState(0);
  if (!entry) return null;
  const urls = [entry.iconUrl, entry.officialIconUrl].filter((u): u is string => Boolean(u));
  const url = urls[step];
  const style = { width: size, height: size };
  if (!url) {
    return (
      <div
        style={style}
        className="rounded-lg border border-white/[0.08] bg-[#2C2C2E] flex items-center justify-center text-[10px] text-[#8E8E93]"
        title={label || entry.name}
      >
        {(entry.name || '?').slice(0, 2).toUpperCase()}
      </div>
    );
  }
  return (
    <img
      src={url}
      alt={label || entry.name || 'Cosmetic'}
      title={label ? `${label}: ${entry.name || entry.templateId || ''}` : entry.name || entry.templateId || 'Cosmetic'}
      style={style}
      className="rounded-lg border border-white/[0.08] bg-[#2C2C2E] object-contain p-1"
      loading="lazy"
      onError={() => setStep((prev) => (prev + 1 < urls.length ? prev + 1 : 99))}
    />
  );
}

function Avatar({ profile, size = 48 }: { profile: SocialProfile; size?: number }) {
  const urls = avatarCandidates(profile);
  const [step, setStep] = useState(0);
  const url = urls[step];
  const style = { width: size, height: size };
  if (!url) {
    return (
      <div
        style={style}
        className="rounded-full border border-white/[0.12] bg-[#2C2C2E] flex items-center justify-center text-sm font-semibold text-[#F5F5F7]"
      >
        {(profile.alias || profile.displayName || profile.accountId || '?').slice(0, 2).toUpperCase()}
      </div>
    );
  }
  return (
    <img
      src={url}
      alt={profile.displayName || profile.accountId}
      style={style}
      className="rounded-full border border-white/[0.12] bg-[#2C2C2E] object-cover"
      loading="lazy"
      onError={() => setStep((prev) => (prev + 1 < urls.length ? prev + 1 : 99))}
    />
  );
}

function StatPill({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg border border-white/[0.08] bg-[#2C2C2E]/70 px-3 py-2">
      <div className="text-[10px] uppercase tracking-wide text-[#8E8E93]">{label}</div>
      <div className="text-sm font-semibold text-[#F5F5F7]">{value}</div>
    </div>
  );
}

function StatsGrid({ profile }: { profile: SocialProfile }) {
  const stats = profile.stats || {};
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
      <StatPill label="Level" value={stats.accountLevel ?? profile.accountLevel ?? 1} />
      <StatPill label="Wins" value={stats.wins ?? stats.lifetimeWins ?? 0} />
      <StatPill label="Eliminations" value={stats.eliminations ?? 0} />
      <StatPill label="K/D" value={stats.kdRatio ?? 0} />
      <StatPill label="Win Rate" value={`${stats.winRatePercent ?? 0}%`} />
      <StatPill label="Crown Wins" value={stats.crownWins ?? 0} />
      <StatPill label="Rank" value={stats.rankedDivision || 'Unranked'} />
      <StatPill label="Pass Level" value={profile.passLevel ?? 1} />
    </div>
  );
}

function EquippedIcons({ profile, size = 34 }: { profile: SocialProfile; size?: number }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {SLOT_LABELS.map(([slot, label]) => {
        const entry = cosmeticOf(profile, slot);
        if (!entry) return null;
        return <CosmeticIcon key={slot} entry={entry} size={size} label={label} />;
      })}
    </div>
  );
}

export function FriendsPanel() {
  const [accountId, setAccountId] = useState<string>(() => {
    if (typeof window === 'undefined') return DEFAULT_ACCOUNT;
    return window.localStorage.getItem(ACCOUNT_STORAGE_KEY) || DEFAULT_ACCOUNT;
  });
  const [accountDraft, setAccountDraft] = useState(accountId);
  const [data, setData] = useState<FriendsPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [addInput, setAddInput] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [selected, setSelected] = useState<SocialProfile | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const load = useCallback(
    async (targetAccount: string, silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await fetch(`/api/social/friends?account_id=${encodeURIComponent(targetAccount)}`, {
          signal: AbortSignal.timeout(4000),
        });
        const json = (await res.json()) as FriendsPayload;
        if (!res.ok || !json.ok) {
          setError(json.error || 'Could not load friends. Is the local backend running?');
          return;
        }
        setError(null);
        setData(json);
        setSelected((prev) => {
          if (!prev) return prev;
          const all = [...(json.friends || []), ...(json.incoming || []), ...(json.outgoing || []), ...(json.recent || [])];
          return all.find((p) => p.accountId === prev.accountId) || prev;
        });
      } catch {
        setError('Could not reach the local backend. Start the Rust backend to use the friends list.');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void load(accountId);
    const poll = window.setInterval(() => void load(accountId, true), 6000);
    const heartbeat = window.setInterval(() => {
      void fetch('/api/social/presence', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account_id: accountId, status: 'online' }),
      }).catch(() => {});
    }, 30000);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(heartbeat);
    };
  }, [accountId, load]);

  const action = useCallback(
    async (path: string, body: Record<string, unknown>, successMessage?: string) => {
      setBusy(path);
      setNotice(null);
      try {
        const res = await fetch(`/api/social/${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ account_id: accountId, ...body }),
          signal: AbortSignal.timeout(5000),
        });
        const json = (await res.json()) as { ok?: boolean; error?: string; status?: string; favorite?: boolean };
        if (!res.ok || json.ok === false) {
          setError(json.error || 'Action failed.');
          return;
        }
        setError(null);
        if (successMessage) setNotice(successMessage);
        else if (path === 'request') setNotice(json.status === 'accepted' ? 'Friend request accepted. You are now friends.' : 'Friend request sent.');
        await load(accountId, true);
      } catch {
        setError('Could not reach the local backend.');
      } finally {
        setBusy(null);
      }
    },
    [accountId, load],
  );

  const applyAccount = () => {
    const clean = accountDraft.trim() || DEFAULT_ACCOUNT;
    setAccountDraft(clean);
    setAccountId(clean);
    if (typeof window !== 'undefined') window.localStorage.setItem(ACCOUNT_STORAGE_KEY, clean);
  };

  const copyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      window.setTimeout(() => setCopied((prev) => (prev === key ? null : prev)), 1500);
    } catch {
      // Clipboard can be blocked; ignore.
    }
  };

  const sortedFriends = useMemo(() => {
    const list = [...(data?.friends || [])];
    list.sort((a, b) => Number(Boolean(b.online)) - Number(Boolean(a.online)) || (a.alias || a.displayName || '').localeCompare(b.alias || b.displayName || ''));
    return list;
  }, [data]);

  const self = data?.self;

  return (
    <section className="space-y-5">
      <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <Users className="w-4 h-4 text-[#0A84FF]" /> Friends &amp; Party
            </h2>
            <p className="text-xs text-[#8E8E93] mt-1">
              Add friends by account ID or display name. Open a friend to see their stats and the icons of the cosmetics they wear.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load(accountId)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.08] bg-[#2C2C2E] hover:bg-[#3A3A3C] text-xs text-[#F5F5F7]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs text-[#8E8E93] space-y-1">
            <span className="block">Your account ID on this server</span>
            <input
              value={accountDraft}
              onChange={(e) => setAccountDraft(e.target.value)}
              className="w-64 px-3 py-1.5 rounded-lg border border-white/[0.08] bg-[#2C2C2E] text-xs text-[#F5F5F7]"
              placeholder="ProjectR_OfflineUser"
            />
          </label>
          <button
            type="button"
            onClick={applyAccount}
            className="px-3 py-1.5 rounded-lg bg-[#0A84FF] hover:bg-[#0071E3] text-xs font-medium text-white"
          >
            Use this account
          </button>
          {self && (
            <div className="ml-auto flex items-center gap-2 text-xs text-[#8E8E93]">
              <Avatar profile={self} size={32} />
              <span className="text-[#F5F5F7]">{self.displayName}</span>
              <span className="font-mono text-[10px]">{self.accountId}</span>
            </div>
          )}
        </div>
        {error && (
          <div className="rounded-lg border border-[#ff453a]/40 bg-[#ff453a]/10 px-3 py-2 text-xs text-[#ff6961]">{error}</div>
        )}
        {notice && (
          <div className="rounded-lg border border-[#30d158]/40 bg-[#30d158]/10 px-3 py-2 text-xs text-[#30d158]">{notice}</div>
        )}
      </div>

      <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-3">
        <h3 className="text-sm font-semibold text-white">Add a friend</h3>
        <div className="flex flex-wrap gap-2">
          <input
            value={addInput}
            onChange={(e) => setAddInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && addInput.trim()) {
                void action('request', { friend_id: addInput.trim() }).then(() => setAddInput(''));
              }
            }}
            placeholder="Account ID or display name (for example Player2)"
            className="flex-1 min-w-[220px] px-3 py-2 rounded-lg border border-white/[0.08] bg-[#2C2C2E] text-xs text-[#F5F5F7]"
          />
          <button
            type="button"
            disabled={!addInput.trim() || busy === 'request'}
            onClick={() => void action('request', { friend_id: addInput.trim() }).then(() => setAddInput(''))}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#30d158] hover:bg-[#28b84c] disabled:opacity-40 text-xs font-medium text-black"
          >
            <UserMinus className="w-3.5 h-3.5 rotate-180" /> Add Friend
          </button>
        </div>
        <p className="text-[11px] text-[#8E8E93]">
          On your private LAN every player uses the same server. Use the account ID that shows in the game (or your friend&apos;s display name).
        </p>
      </div>

      {(data?.incoming?.length || 0) > 0 && (
        <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-semibold text-white">Friend requests ({data?.incoming?.length})</h3>
          <div className="space-y-2">
            {data?.incoming.map((p) => (
              <div key={p.accountId} className="flex items-center gap-3 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 p-3">
                <Avatar profile={p} />
                <button type="button" onClick={() => setSelected(p)} className="text-left">
                  <div className="text-sm font-medium text-[#F5F5F7]">{p.displayName}</div>
                  <div className="text-[11px] font-mono text-[#8E8E93]">{p.accountId}</div>
                </button>
                <div className="ml-auto flex gap-2">
                  <button
                    type="button"
                    disabled={busy === 'accept'}
                    onClick={() => void action('accept', { friend_id: p.accountId }, `${p.displayName} is now your friend.`)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#30d158] text-black text-xs font-medium disabled:opacity-40"
                  >
                    <Check className="w-3.5 h-3.5" /> Accept
                  </button>
                  <button
                    type="button"
                    disabled={busy === 'decline'}
                    onClick={() => void action('decline', { friend_id: p.accountId }, 'Request declined.')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-white/[0.08] bg-[#2C2C2E] text-xs text-[#F5F5F7]"
                  >
                    <X className="w-3.5 h-3.5" /> Decline
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {(data?.outgoing?.length || 0) > 0 && (
        <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-semibold text-white">Sent requests ({data?.outgoing?.length})</h3>
          <div className="space-y-2">
            {data?.outgoing.map((p) => (
              <div key={p.accountId} className="flex items-center gap-3 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 p-3">
                <Avatar profile={p} size={36} />
                <div>
                  <div className="text-sm font-medium text-[#F5F5F7]">{p.displayName}</div>
                  <div className="text-[11px] font-mono text-[#8E8E93]">{p.accountId} · Pending</div>
                </div>
                <button
                  type="button"
                  onClick={() => void action('decline', { friend_id: p.accountId }, 'Request cancelled.')}
                  className="ml-auto px-3 py-1.5 rounded-lg border border-white/[0.08] bg-[#2C2C2E] text-xs text-[#F5F5F7]"
                >
                  Cancel
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">
            Friends ({data?.friends?.length || 0}) · <span className="text-[#30d158]">{data?.onlineFriends || 0} online</span>
          </h3>
        </div>
        {sortedFriends.length === 0 ? (
          <p className="text-xs text-[#8E8E93]">No friends yet. Add a friend by account ID or display name above.</p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {sortedFriends.map((p) => (
              <div
                key={p.accountId}
                className="rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 p-3 space-y-2 hover:border-[#0A84FF]/50 transition-colors"
              >
                <div className="flex items-start gap-3">
                  <button type="button" onClick={() => setSelected(p)} className="relative shrink-0">
                    <Avatar profile={p} size={52} />
                    <span className={`absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full border-2 border-[#1C1C1E] ${statusColor(p)}`} />
                  </button>
                  <button type="button" onClick={() => setSelected(p)} className="flex-1 text-left min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-semibold text-[#F5F5F7] truncate">{p.alias || p.displayName}</span>
                      {p.favorite && <Heart className="w-3.5 h-3.5 text-[#ff375f] fill-[#ff375f]" />}
                    </div>
                    <div className="text-[11px] font-mono text-[#8E8E93] truncate">{p.accountId}</div>
                    <div className="text-[11px] text-[#8E8E93] mt-0.5">{statusLabel(p)}</div>
                  </button>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      title={p.favorite ? 'Remove favorite' : 'Favorite'}
                      onClick={() => void action('favorite', { friend_id: p.accountId })}
                      className="p-1.5 rounded-lg border border-white/[0.08] bg-[#2C2C2E] hover:bg-[#3A3A3C]"
                    >
                      <Heart className={`w-3.5 h-3.5 ${p.favorite ? 'text-[#ff375f] fill-[#ff375f]' : 'text-[#8E8E93]'}`} />
                    </button>
                    <button
                      type="button"
                      title="Remove friend"
                      onClick={() => void action('remove', { friend_id: p.accountId }, `${p.displayName} removed from friends.`)}
                      className="p-1.5 rounded-lg border border-white/[0.08] bg-[#2C2C2E] hover:bg-[#3A3A3C]"
                    >
                      <Trash2 className="w-3.5 h-3.5 text-[#8E8E93]" />
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5 text-[10px] text-[#8E8E93]">
                  <span className="px-2 py-0.5 rounded bg-[#1C1C1E] border border-white/[0.06]">Lv {p.stats?.accountLevel ?? p.accountLevel ?? 1}</span>
                  <span className="px-2 py-0.5 rounded bg-[#1C1C1E] border border-white/[0.06]">Wins {p.stats?.wins ?? 0}</span>
                  <span className="px-2 py-0.5 rounded bg-[#1C1C1E] border border-white/[0.06]">K/D {p.stats?.kdRatio ?? 0}</span>
                  <span className="px-2 py-0.5 rounded bg-[#1C1C1E] border border-white/[0.06]">Crowns {p.stats?.crownWins ?? 0}</span>
                </div>
                <EquippedIcons profile={p} />
                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setSelected(p)}
                    className="flex-1 px-2 py-1.5 rounded-lg bg-[#0A84FF] hover:bg-[#0071E3] text-[11px] font-medium text-white"
                  >
                    View stats &amp; cosmetics
                  </button>
                  <button
                    type="button"
                    title="Block"
                    onClick={() => void action('block', { friend_id: p.accountId }, `${p.displayName} blocked.`)}
                    className="px-2 py-1.5 rounded-lg border border-white/[0.08] bg-[#2C2C2E] hover:bg-[#3A3A3C] text-[11px] text-[#8E8E93] inline-flex items-center gap-1"
                  >
                    <Shield className="w-3 h-3" /> Block
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {(data?.recent?.length || 0) > 0 && (
        <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-semibold text-white">Recent players</h3>
          <div className="space-y-2">
            {data?.recent.map((p) => (
              <div key={p.accountId} className="flex items-center gap-3 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 p-2.5">
                <Avatar profile={p} size={34} />
                <div className="min-w-0">
                  <div className="text-xs font-medium text-[#F5F5F7] truncate">{p.alias || p.displayName}</div>
                  <div className="text-[10px] font-mono text-[#8E8E93] truncate">{p.accountId}</div>
                </div>
                <button
                  type="button"
                  onClick={() => void action('request', { friend_id: p.accountId })}
                  className="ml-auto inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#30d158] text-black text-[11px] font-medium"
                >
                  <Plus className="w-3 h-3" /> Add
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {(data?.blocked?.length || 0) > 0 && (
        <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-semibold text-white">Blocked ({data?.blocked?.length})</h3>
          <div className="space-y-2">
            {data?.blocked.map((p) => (
              <div key={p.accountId} className="flex items-center gap-3 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 p-2.5">
                <div className="text-xs text-[#F5F5F7]">{p.displayName}</div>
                <div className="text-[10px] font-mono text-[#8E8E93]">{p.accountId}</div>
                <button
                  type="button"
                  onClick={() => void action('unblock', { friend_id: p.accountId }, `${p.displayName} unblocked.`)}
                  className="ml-auto px-2.5 py-1.5 rounded-lg border border-white/[0.08] bg-[#2C2C2E] text-[11px] text-[#F5F5F7]"
                >
                  Unblock
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {selected && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelected(null);
          }}
        >
          <div className="w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-2xl border border-white/[0.12] bg-[#1C1C1E] p-5 space-y-4">
            <div className="flex items-start gap-4">
              <div className="relative">
                <Avatar profile={selected} size={84} />
                <span className={`absolute bottom-1 right-1 w-4 h-4 rounded-full border-2 border-[#1C1C1E] ${statusColor(selected)}`} />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-lg font-semibold text-white truncate">{selected.displayName}</h3>
                <div className="text-xs font-mono text-[#8E8E93]">{selected.accountId}</div>
                <div className="text-xs text-[#8E8E93] mt-1">{statusLabel(selected)}</div>
                {selected.matchId && <div className="text-[11px] font-mono text-[#8E8E93] mt-0.5">Match: {selected.matchId}</div>}
              </div>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => void copyText(selected.accountId, selected.accountId)}
                  className="p-2 rounded-lg border border-white/[0.08] bg-[#2C2C2E] hover:bg-[#3A3A3C]"
                  title="Copy account ID"
                >
                  {copied === selected.accountId ? <Check className="w-4 h-4 text-[#30d158]" /> : <Copy className="w-4 h-4 text-[#8E8E93]" />}
                </button>
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  className="p-2 rounded-lg border border-white/[0.08] bg-[#2C2C2E] hover:bg-[#3A3A3C]"
                  title="Close"
                >
                  <X className="w-4 h-4 text-[#8E8E93]" />
                </button>
              </div>
            </div>

            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wide text-[#8E8E93] mb-2">Stats</h4>
              <StatsGrid profile={selected} />
            </div>

            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wide text-[#8E8E93] mb-2">Equipped cosmetics</h4>
              {SLOT_LABELS.some(([slot]) => cosmeticOf(selected, slot)) ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {SLOT_LABELS.map(([slot, label]) => {
                    const entry = cosmeticOf(selected, slot);
                    if (!entry) return null;
                    return (
                      <div key={slot} className="flex items-center gap-2 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 p-2">
                        <CosmeticIcon entry={entry} size={44} label={label} />
                        <div className="min-w-0">
                          <div className="text-[10px] uppercase tracking-wide text-[#8E8E93]">{label}</div>
                          <div className="text-xs font-medium text-[#F5F5F7] truncate">{entry.name || entry.templateId}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-[#8E8E93]">No equipped cosmetics were found for this player yet.</p>
              )}
            </div>

            {(selected.cosmetics?.bannerIcon || selected.cosmetics?.bannerColor) && (
              <div className="text-[11px] text-[#8E8E93]">
                Banner: <span className="font-mono text-[#F5F5F7]">{selected.cosmetics?.bannerIcon || '—'}</span> · Color:{' '}
                <span className="font-mono text-[#F5F5F7]">{selected.cosmetics?.bannerColor || '—'}</span>
              </div>
            )}

            {data?.friends?.some((f) => f.accountId === selected.accountId) && (
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void action('favorite', { friend_id: selected.accountId })}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-white/[0.08] bg-[#2C2C2E] hover:bg-[#3A3A3C] text-xs text-[#F5F5F7]"
                >
                  <Heart className={`w-3.5 h-3.5 ${selected.favorite ? 'text-[#ff375f] fill-[#ff375f]' : ''}`} />
                  {selected.favorite ? 'Remove favorite' : 'Favorite'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void action('remove', { friend_id: selected.accountId }, `${selected.displayName} removed from friends.`);
                    setSelected(null);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#ff453a]/40 bg-[#ff453a]/10 text-xs text-[#ff6961]"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Remove friend
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
