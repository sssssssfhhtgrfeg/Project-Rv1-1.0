import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Gamepad2, Heart, Loader2, RefreshCw, Star, Trophy, Users } from 'lucide-react';

interface LobbyTabsPanelProps {
  accountId?: string;
}

interface TabSummary {
  id: string;
  title: string;
  summary?: Record<string, any>;
}

interface LobbyOverview {
  ok: boolean;
  accountId: string;
  tabs: TabSummary[];
  library?: {
    accountId?: string;
    results?: string[];
    recentlyPlayed?: Array<{ mnemonic: string; title: string; playlistId: string; playedAt?: string }>;
  };
  arena?: Record<string, any>;
  error?: string;
}

interface PassReward {
  tier: number;
  free?: { title?: string; battleStars?: number; xp?: number };
  premium?: { title?: string; type?: string; battleStars?: number; xp?: number };
}

interface PassInfo {
  id: string;
  name: string;
  level: number;
  maxLevel: number;
  xp: number;
  xpPerLevel: number;
  premium: boolean;
  premiumCost: number;
  tierSkipCost: number;
  claimedTiers?: number[];
  rewards?: PassReward[];
}

interface SpriteInfo {
  id: string;
  name: string;
  element: string;
  variants: string[];
  discovered: boolean;
  variant: string;
  mastery: string;
  eliminations: number;
}

interface SpriteDeck {
  sprites?: SpriteInfo[];
  discoveredCount?: number;
  totalSprites?: number;
  infiniteEliminations?: number;
  infiniteMilestones?: Array<{ eliminations: number; claimed: boolean; rewardBattleStars: number }>;
}

interface QuestInfo {
  questId: string;
  category: string;
  title: string;
  current: number;
  target: number;
  completed: boolean;
  claimed: boolean;
  xpReward?: number;
  vbucksReward?: number;
}

interface CompeteEvent {
  eventId: string;
  displayName: string;
  description?: string;
  mode?: string;
  rounds?: number;
  schedule?: { windowStart?: string; windowEnd?: string; timezone?: string };
  leaderboard?: Array<{ rank: number; matchId?: string; placement?: number; eliminations?: number; points?: number; recordedAt?: string }>;
  myPoints?: number;
  matchesPlayed?: number;
}

interface DiscoveryItem {
  mnemonic: string;
  title: string;
  subtitle?: string;
  section?: string;
  isVaulted?: boolean;
  arena1v1?: boolean;
  islandCode?: string;
}

interface DiscoveryRow {
  rowId: string;
  title: string;
  items: DiscoveryItem[];
}

const NETWORK_KEYS = ['guitar', 'bass', 'drums', 'mic', 'keytar', 'vocals'] as const;

function formatNumber(value: unknown): string {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return '0';
  return n.toLocaleString('en-US');
}

function formatDate(value: unknown): string {
  if (typeof value !== 'string' || !value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString();
}

function Card({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <div className={`rounded-2xl border border-white/[0.08] bg-[#1C1C1E] p-4 ${className}`}>{children}</div>;
}

function ProgressBar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, Math.round((value / max) * 100))) : 0;
  return (
    <div className="h-2 w-full rounded-full bg-[#2C2C2E] overflow-hidden">
      <div className="h-full rounded-full bg-[#0A84FF] transition-all" style={{ width: `${pct}%` }} />
    </div>
  );
}

function FieldInput({
  label,
  value,
  onChange,
  type = 'text',
  placeholder,
  min,
  max,
  step,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  placeholder?: string;
  min?: number;
  max?: number;
  step?: number;
}) {
  return (
    <label className="block text-xs text-[#8E8E93] space-y-1">
      <span>{label}</span>
      <input
        type={type}
        value={value}
        min={min}
        max={max}
        step={step}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="w-full px-3 py-1.5 rounded-lg border border-white/[0.08] bg-[#2C2C2E] text-xs text-[#F5F5F7]"
      />
    </label>
  );
}

function SelectField({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: Array<{ value: string; label: string }>;
}) {
  return (
    <label className="block text-xs text-[#8E8E93] space-y-1">
      <span>{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full px-3 py-1.5 rounded-lg border border-white/[0.08] bg-[#2C2C2E] text-xs text-[#F5F5F7]"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function LobbyTabsPanel({ accountId = 'ProjectR_OfflineUser' }: LobbyTabsPanelProps) {
  const [overview, setOverview] = useState<LobbyOverview | null>(null);
  const [discovery, setDiscovery] = useState<DiscoveryRow[]>([]);
  const [activeTab, setActiveTab] = useState('play');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [librarySearch, setLibrarySearch] = useState('');

  // Pass / Quest / Sprite / Compete / Career / LEGO / Festival / Arena form state.
  const [scoreEventId, setScoreEventId] = useState('ranked_cup');
  const [scoreMatchId, setScoreMatchId] = useState('');
  const [scorePlacement, setScorePlacement] = useState('1');
  const [scoreElims, setScoreElims] = useState('0');
  const [replayMatchId, setReplayMatchId] = useState('');
  const [replayPlaylist, setReplayPlaylist] = useState('Playlist_DefaultSolo');
  const [replayOutcome, setReplayOutcome] = useState('victory');
  const [replayElims, setReplayElims] = useState('0');
  const [replayDuration, setReplayDuration] = useState('0');
  const [legoWorld, setLegoWorld] = useState('odyssey');
  const [legoJson, setLegoJson] = useState('{\n  "villageLevel": 1\n}');
  const [festivalSongId, setFestivalSongId] = useState('');
  const [festivalStage, setFestivalStage] = useState('main_stage');
  const [festivalScore, setFestivalScore] = useState('0');
  const [festivalAccuracy, setFestivalAccuracy] = useState('100');
  const [festivalStars, setFestivalStars] = useState('5');
  const [festivalInstruments, setFestivalInstruments] = useState<string[]>(['guitar']);
  const [arenaSeconds, setArenaSeconds] = useState('30');
  const [arenaBuildReset, setArenaBuildReset] = useState(true);
  const [arenaResetOnElim, setArenaResetOnElim] = useState(true);
  const [arenaUnlimitedMats, setArenaUnlimitedMats] = useState(false);
  const [arenaUnlimitedAmmo, setArenaUnlimitedAmmo] = useState(false);
  const [arenaLoadout, setArenaLoadout] = useState('1v1_shotgun');

  const accountQuery = useMemo(() => `account_id=${encodeURIComponent(accountId)}`, [accountId]);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await fetch(`/api/projectr/lobby?${accountQuery}`, { signal: AbortSignal.timeout(5000) });
        const json = (await res.json()) as LobbyOverview;
        if (!res.ok || !json.ok) {
          setError(json.error || 'Could not load lobby tabs. Is the Rust backend running?');
          return;
        }
        setError(null);
        setOverview(json);
        const arena = (json.arena?.arena || json.arena || {}) as Record<string, any>;
        if (typeof arena.autoResetSeconds === 'number') setArenaSeconds(String(arena.autoResetSeconds));
        if (typeof arena.buildReset === 'boolean') setArenaBuildReset(arena.buildReset);
        if (typeof arena.resetOnElimination === 'boolean') setArenaResetOnElim(arena.resetOnElimination);
        if (typeof arena.unlimitedMats === 'boolean') setArenaUnlimitedMats(arena.unlimitedMats);
        if (typeof arena.unlimitedAmmo === 'boolean') setArenaUnlimitedAmmo(arena.unlimitedAmmo);
        if (typeof arena.loadout === 'string') setArenaLoadout(arena.loadout);
        const disc = await fetch(`/api/v1/discovery/surface/${encodeURIComponent(accountId)}`, {
          signal: AbortSignal.timeout(5000),
        });
        if (disc.ok) {
          const discJson = (await disc.json()) as { discoveryRows?: DiscoveryRow[] };
          setDiscovery(Array.isArray(discJson.discoveryRows) ? discJson.discoveryRows : []);
        }
      } catch {
        setError('Could not reach the local backend. Start the Rust backend to use the lobby tabs.');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [accountId, accountQuery],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const post = useCallback(
    async (path: string, body: Record<string, unknown>, successMessage?: string) => {
      setBusy(path);
      setNotice(null);
      setError(null);
      try {
        const res = await fetch(path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ account_id: accountId, ...body }),
          signal: AbortSignal.timeout(6000),
        });
        const json = (await res.json()) as { ok?: boolean; error?: string };
        if (!res.ok || json.ok === false) {
          setError(json.error || 'Action failed.');
          return;
        }
        if (successMessage) setNotice(successMessage);
        await load(true);
      } catch {
        setError('Could not reach the local backend.');
      } finally {
        setBusy(null);
      }
    },
    [accountId, load],
  );

  const tabById = useCallback((id: string) => overview?.tabs?.find((t) => t.id === id), [overview]);

  const passes: PassInfo[] = tabById('passes')?.summary?.passes || [];
  const quests: QuestInfo[] = tabById('quests')?.summary?.quests || [];
  const spriteDeck: SpriteDeck = (tabById('quests')?.summary?.spritedeck || {}) as SpriteDeck;
  const compete = tabById('compete')?.summary || {};
  const competeEvents: CompeteEvent[] = compete.events || [];
  const career = tabById('career')?.summary || {};
  const careerReplays: Array<Record<string, any>> = career.replays || [];
  const lego = (tabById('lego')?.summary?.lego || {}) as Record<string, any>;
  const festival = (tabById('festival')?.summary?.festival || {}) as Record<string, any>;
  const festivalSongs = Object.values((festival.songs || {}) as Record<string, Record<string, any>>);
  const libraryFavorites: string[] = overview?.library?.results || [];
  const recentlyPlayed = overview?.library?.recentlyPlayed || [];
  const filteredFavorites = libraryFavorites.filter((id) => id.toLowerCase().includes(librarySearch.trim().toLowerCase()));

  const tabs: Array<{ id: string; title: string }> = [
    ...(overview?.tabs?.map((t) => ({ id: t.id, title: t.title })) || []),
    { id: 'arena', title: 'Arena 1v1' },
  ];
  const allTabIds = tabs.map((t) => t.id);
  const currentTab = allTabIds.includes(activeTab) ? activeTab : 'play';

  const toggleFavorite = (mnemonic: string) =>
    post(`/favorites/api/v1/${encodeURIComponent(accountId)}/favorites`, { mnemonic });

  const claimNextPassTier = (p: PassInfo) => {
    const claimed = new Set((p.claimedTiers || []).map(Number));
    const next = (p.rewards || []).find((r) => r.tier <= p.level && !claimed.has(r.tier));
    if (!next && !(p.rewards || []).some((r) => r.tier > p.level && !claimed.has(r.tier))) {
      setNotice(`${p.name}: no unlocked tier is ready to claim.`);
      return;
    }
    if (next) {
      void post('/api/projectr/passes/claim', { pass_id: p.id, tier: next.tier }, `${p.name}: claimed tier ${next.tier}.`);
    }
  };

  const submitFestival = () => {
    if (!festivalSongId.trim()) {
      setError('Enter a song ID to submit a Festival score.');
      return;
    }
    void post(
      '/api/projectr/festival',
      {
        song_id: festivalSongId.trim(),
        stage: festivalStage,
        score: Number(festivalScore) || 0,
        accuracy: Number(festivalAccuracy) || 0,
        stars: Number(festivalStars) || 0,
        instruments: festivalInstruments,
      },
      `Festival score saved for ${festivalSongId.trim()}.`,
    ).then(() => setFestivalSongId(''));
  };

  const submitLego = () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(legoJson);
    } catch {
      setError('LEGO world state must be valid JSON.');
      return;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      setError('LEGO world state must be a JSON object.');
      return;
    }
    void post('/api/projectr/lego/world', { world: legoWorld, state: parsed }, `LEGO ${legoWorld === 'odyssey' ? 'Odyssey' : 'Brick Life'} world saved.`);
  };

  return (
    <section className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <Gamepad2 className="w-4 h-4 text-[#0A84FF]" /> Lobby Tabs
            </h2>
            <p className="text-xs text-[#8E8E93] mt-1">
              v44.10 lobby tabs for account <span className="font-mono text-[#F5F5F7]">{accountId}</span>: passes, SpriteDeck, quests,
              Compete, Career, Play &amp; Discover, Library, LEGO, Festival and Arena 1v1. All data stays in your local vault.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/[0.08] bg-[#2C2C2E] hover:bg-[#3A3A3C] text-xs text-[#F5F5F7]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
        {error && <div className="mt-3 rounded-lg border border-[#ff453a]/40 bg-[#ff453a]/10 px-3 py-2 text-xs text-[#ff6961]">{error}</div>}
        {notice && <div className="mt-3 rounded-lg border border-[#30d158]/40 bg-[#30d158]/10 px-3 py-2 text-xs text-[#30d158]">{notice}</div>}
        <div className="mt-4 flex flex-wrap gap-1.5">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                currentTab === t.id
                  ? 'bg-[#0A84FF] border-[#0A84FF] text-white'
                  : 'bg-[#2C2C2E] border-white/[0.08] text-[#C7C7CC] hover:bg-[#3A3A3C]'
              }`}
            >
              {t.title}
            </button>
          ))}
        </div>
      </Card>

      {!overview && loading && (
        <Card>
          <div className="flex items-center gap-2 text-xs text-[#8E8E93]">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading lobby tabs…
          </div>
        </Card>
      )}

      {overview && currentTab === 'play' && (
        <div className="space-y-4">
          {discovery.map((row) => (
            <Card key={row.rowId}>
              <h3 className="text-sm font-semibold text-white mb-3">{row.title}</h3>
              <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
                {row.items.map((item) => {
                  const fav = libraryFavorites.some((f) => f.toLowerCase() === item.mnemonic.toLowerCase());
                  return (
                    <div
                      key={`${row.rowId}-${item.mnemonic}`}
                      className="flex items-center gap-2 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 px-3 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-medium text-[#F5F5F7] truncate">{item.title}</div>
                        <div className="text-[10px] text-[#8E8E93] truncate">
                          {item.subtitle || row.title}
                          {item.arena1v1 ? ' · 1v1 Arena' : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        title={fav ? 'Remove from favorites' : 'Add to favorites'}
                        onClick={() => void toggleFavorite(item.mnemonic)}
                        className="p-1.5 rounded-lg border border-white/[0.08] bg-[#1C1C1E] hover:bg-[#3A3A3C]"
                      >
                        <Heart className={`w-3.5 h-3.5 ${fav ? 'text-[#ff375f] fill-[#ff375f]' : 'text-[#8E8E93]'}`} />
                      </button>
                    </div>
                  );
                })}
                {row.items.length === 0 && <div className="text-xs text-[#8E8E93]">No items in this row yet.</div>}
              </div>
            </Card>
          ))}
          {discovery.length === 0 && (
            <Card>
              <p className="text-xs text-[#8E8E93]">No discovery rows loaded. Refresh to load By Epic, Vaulted Originals and Custom Islands.</p>
            </Card>
          )}
        </div>
      )}

      {overview && currentTab === 'library' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="text-sm font-semibold text-white">Favorite mnemonics ({libraryFavorites.length})</h3>
              <input
                value={librarySearch}
                onChange={(e) => setLibrarySearch(e.target.value)}
                placeholder="Search favorites"
                className="px-2.5 py-1.5 rounded-lg border border-white/[0.08] bg-[#2C2C2E] text-xs text-[#F5F5F7] w-44"
              />
            </div>
            {filteredFavorites.length === 0 ? (
              <p className="text-xs text-[#8E8E93]">No favorites yet. Add favorites from Play &amp; Discover or the Locker.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {filteredFavorites.map((mnemonic) => (
                  <span
                    key={mnemonic}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-white/[0.08] bg-[#2C2C2E] text-[11px] text-[#F5F5F7]"
                  >
                    {mnemonic}
                    <button type="button" onClick={() => void toggleFavorite(mnemonic)} title="Remove favorite" className="text-[#8E8E93] hover:text-[#ff6961]">
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
          </Card>
          <Card>
            <h3 className="text-sm font-semibold text-white mb-3">Recently played ({recentlyPlayed.length})</h3>
            {recentlyPlayed.length === 0 ? (
              <p className="text-xs text-[#8E8E93]">No recently played islands or modes yet.</p>
            ) : (
              <div className="space-y-2">
                {recentlyPlayed.map((r) => (
                  <div key={r.mnemonic} className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 px-3 py-2">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[#F5F5F7] truncate">{r.title || r.mnemonic}</div>
                      <div className="text-[10px] text-[#8E8E93] truncate font-mono">
                        {r.mnemonic} · {r.playlistId || '—'}
                      </div>
                    </div>
                    <div className="text-[10px] text-[#8E8E93] whitespace-nowrap">{formatDate(r.playedAt)}</div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {overview && currentTab === 'passes' && (
        <div className="space-y-4">
          <Card>
            <div className="flex flex-wrap items-center gap-4 text-xs text-[#8E8E93]">
              <span>
                Account level <span className="text-[#F5F5F7] font-semibold">{formatNumber(tabById('passes')?.summary?.accountLevel ?? 1)}</span>
              </span>
              <span>
                Battle Stars <span className="text-[#F5F5F7] font-semibold">{formatNumber(tabById('passes')?.summary?.battleStars ?? 0)}</span>
              </span>
              <span>
                XP <span className="text-[#F5F5F7] font-semibold">{formatNumber(tabById('passes')?.summary?.xp ?? 0)}</span>
              </span>
            </div>
          </Card>
          <div className="grid gap-4 xl:grid-cols-2">
            {passes.map((p) => {
              const claimed = new Set((p.claimedTiers || []).map(Number));
              const nextReward = (p.rewards || []).find((r) => r.tier <= p.level && !claimed.has(r.tier));
              const upcoming = (p.rewards || []).filter((r) => !claimed.has(r.tier)).slice(0, 8);
              return (
                <Card key={p.id}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-white">{p.name}</h3>
                      <div className="text-xs text-[#8E8E93]">
                        Level {p.level} / {p.maxLevel} · {p.premium ? 'Premium unlocked' : 'Free pass'}
                      </div>
                    </div>
                    {p.premium && (
                      <span className="px-2 py-0.5 rounded bg-[#ffd60a]/15 text-[#ffd60a] text-[10px] font-medium uppercase">Premium</span>
                    )}
                  </div>
                  <div className="mt-3 space-y-1">
                    <ProgressBar value={p.xp} max={p.xpPerLevel} />
                    <div className="text-[10px] text-[#8E8E93]">
                      {formatNumber(p.xp)} / {formatNumber(p.xpPerLevel)} XP to next level
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={!nextReward || busy === '/api/projectr/passes/claim'}
                      onClick={() => claimNextPassTier(p)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#30d158] text-black text-xs font-medium disabled:opacity-40"
                    >
                      <Check className="w-3.5 h-3.5" /> {nextReward ? `Claim tier ${nextReward.tier}` : 'No tier ready'}
                    </button>
                    <button
                      type="button"
                      disabled={p.level >= p.maxLevel || busy === '/api/projectr/passes/skip'}
                      onClick={() => void post('/api/projectr/passes/skip', { pass_id: p.id, count: 1 }, `${p.name}: skipped 1 tier for ${p.tierSkipCost} V-Bucks.`)}
                      className="px-3 py-1.5 rounded-lg border border-white/[0.08] bg-[#2C2C2E] hover:bg-[#3A3A3C] text-xs text-[#F5F5F7] disabled:opacity-40"
                    >
                      Skip tier ({formatNumber(p.tierSkipCost)} V-Bucks)
                    </button>
                    {!p.premium && (
                      <button
                        type="button"
                        disabled={busy === '/api/projectr/passes/premium'}
                        onClick={() => void post('/api/projectr/passes/premium', { pass_id: p.id }, `${p.name}: premium pass unlocked.`)}
                        className="px-3 py-1.5 rounded-lg border border-[#ffd60a]/40 bg-[#ffd60a]/10 text-xs text-[#ffd60a] disabled:opacity-40"
                      >
                        Unlock premium ({formatNumber(p.premiumCost)} V-Bucks)
                      </button>
                    )}
                  </div>
                  <div className="mt-3 space-y-1">
                    {upcoming.map((r) => (
                      <div key={r.tier} className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-[#2C2C2E]/60 px-2.5 py-1.5 text-[11px]">
                        <span className="text-[#8E8E93] w-14 shrink-0">Tier {r.tier}</span>
                        <span className="text-[#F5F5F7] truncate flex-1">{r.free?.title || 'Free reward'}</span>
                        <span className="text-[#ffd60a] truncate flex-1">{r.premium?.title || 'Premium reward'}</span>
                        {r.tier <= p.level ? (
                          <span className="text-[#30d158] text-[10px]">Unlocked</span>
                        ) : (
                          <span className="text-[#8E8E93] text-[10px]">Locked</span>
                        )}
                      </div>
                    ))}
                  </div>
                </Card>
              );
            })}
          </div>
        </div>
      )}

      {overview && currentTab === 'quests' && (
        <div className="space-y-4">
          <Card>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-white">
                Quests ({quests.length}) ·{' '}
                <span className="text-[#30d158]">
                  {tabById('quests')?.summary?.claimableCount ?? 0} ready to claim
                </span>
              </h3>
            </div>
            <div className="space-y-2">
              {quests.map((q) => (
                <div key={q.questId} className="flex flex-wrap items-center gap-3 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-[#F5F5F7] truncate">{q.title}</div>
                    <div className="text-[10px] text-[#8E8E93] font-mono">
                      {q.category} · {q.questId} · {q.xpReward ?? 0} XP{q.vbucksReward ? ` · ${q.vbucksReward} V-Bucks` : ''}
                    </div>
                  </div>
                  <div className="w-28">
                    <ProgressBar value={q.current} max={Math.max(1, q.target)} />
                    <div className="text-[10px] text-[#8E8E93] text-right mt-0.5">
                      {q.current}/{q.target}
                    </div>
                  </div>
                  {q.claimed ? (
                    <span className="px-2 py-1 rounded bg-[#30d158]/15 text-[#30d158] text-[10px]">Claimed</span>
                  ) : q.completed ? (
                    <button
                      type="button"
                      disabled={busy === '/api/projectr/quests/claim'}
                      onClick={() => void post('/api/projectr/quests/claim', { questId: q.questId }, `Quest claimed: ${q.title}`)}
                      className="px-3 py-1.5 rounded-lg bg-[#30d158] text-black text-xs font-medium disabled:opacity-40"
                    >
                      Claim
                    </button>
                  ) : (
                    <span className="px-2 py-1 rounded bg-[#2C2C2E] border border-white/[0.08] text-[10px] text-[#8E8E93]">In progress</span>
                  )}
                </div>
              ))}
              {quests.length === 0 && <p className="text-xs text-[#8E8E93]">No quests in this vault yet.</p>}
            </div>
          </Card>

          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h3 className="text-sm font-semibold text-white">
                SpriteDeck {spriteDeck.discoveredCount ?? 0}/{spriteDeck.totalSprites ?? 10} · Infinite eliminations{' '}
                {formatNumber(spriteDeck.infiniteEliminations ?? 0)}
              </h3>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy === '/api/projectr/spritedeck/eliminations'}
                  onClick={() => void post('/api/projectr/spritedeck/eliminations', { count: 1 }, 'Infinite elimination counted.')}
                  className="px-3 py-1.5 rounded-lg bg-[#30d158] text-black text-xs font-medium disabled:opacity-40"
                >
                  +1 elimination
                </button>
                <button
                  type="button"
                  disabled={busy === '/api/projectr/spritedeck/eliminations'}
                  onClick={() => void post('/api/projectr/spritedeck/eliminations', { count: 10 }, '10 Infinite eliminations counted.')}
                  className="px-3 py-1.5 rounded-lg border border-white/[0.08] bg-[#2C2C2E] text-xs text-[#F5F5F7] disabled:opacity-40"
                >
                  +10
                </button>
              </div>
            </div>
            <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
              {(spriteDeck.sprites || []).map((s) => (
                <div key={s.id} className="rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 p-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-[#F5F5F7]">{s.name}</div>
                      <div className="text-[10px] text-[#8E8E93] uppercase">{s.element}</div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] ${
                        s.mastery === 'fully_mastered'
                          ? 'bg-[#ffd60a]/15 text-[#ffd60a]'
                          : s.discovered
                            ? 'bg-[#30d158]/15 text-[#30d158]'
                            : 'bg-[#1C1C1E] text-[#8E8E93]'
                      }`}
                    >
                      {s.mastery.replace('_', ' ')}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      disabled={busy === '/api/projectr/spritedeck'}
                      onClick={() => void post('/api/projectr/spritedeck', { sprite_id: s.id, variant: s.variants[0] }, `${s.name} collected (${s.variants[0]}).`)}
                      className="px-2.5 py-1 rounded-lg bg-[#0A84FF] text-white text-[11px] disabled:opacity-40"
                    >
                      {s.discovered ? 'Change variant' : 'Collect'}
                    </button>
                    <select
                      value={s.variant || s.variants[0]}
                      onChange={(e) => void post('/api/projectr/spritedeck', { sprite_id: s.id, variant: e.target.value }, `${s.name}: variant set.`)}
                      className="px-2 py-1 rounded-lg border border-white/[0.08] bg-[#1C1C1E] text-[11px] text-[#F5F5F7]"
                    >
                      {s.variants.map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!s.discovered || busy === '/api/projectr/spritedeck'}
                      title={s.discovered ? 'Set mastery to fully mastered' : 'Collect this Sprite first'}
                      onClick={() => void post('/api/projectr/spritedeck', { sprite_id: s.id, mastery: 'fully_mastered' }, `${s.name} fully mastered.`)}
                      className="px-2.5 py-1 rounded-lg border border-white/[0.08] bg-[#1C1C1E] text-[11px] text-[#ffd60a] disabled:opacity-40"
                    >
                      Master
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <div className="mt-4">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-[#8E8E93] mb-2">Infinite milestones (50 Battle Stars each)</h4>
              <div className="flex flex-wrap gap-1.5">
                {(spriteDeck.infiniteMilestones || []).map((m) => (
                  <span
                    key={m.eliminations}
                    className={`px-2 py-1 rounded-lg border text-[11px] ${
                      m.claimed ? 'border-[#30d158]/40 bg-[#30d158]/10 text-[#30d158]' : 'border-white/[0.08] bg-[#2C2C2E] text-[#8E8E93]'
                    }`}
                  >
                    {formatNumber(m.eliminations)} elims {m.claimed ? '✓' : ''}
                  </span>
                ))}
              </div>
            </div>
          </Card>
        </div>
      )}

      {overview && currentTab === 'compete' && (
        <div className="space-y-4">
          <Card>
            <h3 className="text-sm font-semibold text-white mb-3 flex items-center gap-2">
              <Trophy className="w-4 h-4 text-[#ffd60a]" /> Submit a Compete score
            </h3>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
              <SelectField
                label="Event"
                value={scoreEventId}
                onChange={setScoreEventId}
                options={
                  competeEvents.length > 0
                    ? competeEvents.map((e) => ({ value: e.eventId, label: e.displayName }))
                    : [{ value: 'ranked_cup', label: 'Ranked Cup' }]
                }
              />
              <FieldInput label="Match ID" value={scoreMatchId} onChange={setScoreMatchId} placeholder="match-123" />
              <FieldInput label="Placement" type="number" min={1} max={100} value={scorePlacement} onChange={setScorePlacement} />
              <FieldInput label="Eliminations" type="number" min={0} max={500} value={scoreElims} onChange={setScoreElims} />
              <div className="flex items-end">
                <button
                  type="button"
                  disabled={busy === '/api/projectr/compete/score'}
                  onClick={() =>
                    void post(
                      '/api/projectr/compete/score',
                      {
                        eventId: scoreEventId,
                        matchId: scoreMatchId.trim(),
                        placement: Number(scorePlacement) || 0,
                        eliminations: Number(scoreElims) || 0,
                      },
                      'Compete score saved.',
                    ).then(() => setScoreMatchId(''))
                  }
                  className="w-full px-3 py-1.5 rounded-lg bg-[#30d158] text-black text-xs font-medium disabled:opacity-40"
                >
                  Save score
                </button>
              </div>
            </div>
          </Card>
          <div className="grid gap-4 xl:grid-cols-3">
            {competeEvents.map((ev) => (
              <Card key={ev.eventId}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-white">{ev.displayName}</h3>
                    <p className="text-[11px] text-[#8E8E93] mt-1">{ev.description}</p>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-[#0A84FF]/15 text-[#0A84FF] text-[10px] whitespace-nowrap uppercase">{ev.mode || 'cup'}</span>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 text-[11px]">
                  <div className="rounded-lg bg-[#2C2C2E]/70 px-2.5 py-1.5">
                    <div className="text-[10px] text-[#8E8E93]">My points</div>
                    <div className="text-[#F5F5F7] font-semibold">{formatNumber(ev.myPoints ?? 0)}</div>
                  </div>
                  <div className="rounded-lg bg-[#2C2C2E]/70 px-2.5 py-1.5">
                    <div className="text-[10px] text-[#8E8E93]">Matches played</div>
                    <div className="text-[#F5F5F7] font-semibold">{ev.matchesPlayed ?? 0}</div>
                  </div>
                </div>
                <div className="mt-2 text-[10px] text-[#8E8E93]">
                  Window: {formatDate(ev.schedule?.windowStart)} → {formatDate(ev.schedule?.windowEnd)} ({ev.schedule?.timezone || 'UTC'})
                </div>
                <div className="mt-3">
                  <div className="text-[10px] uppercase tracking-wide text-[#8E8E93] mb-1">Leaderboard</div>
                  {(ev.leaderboard || []).length === 0 ? (
                    <p className="text-[11px] text-[#8E8E93]">No scores yet.</p>
                  ) : (
                    <div className="space-y-1">
                      {(ev.leaderboard || []).slice(0, 8).map((row) => (
                        <div key={`${row.rank}-${row.matchId || ''}`} className="flex items-center justify-between text-[11px] rounded-lg bg-[#2C2C2E]/60 px-2 py-1">
                          <span className="text-[#8E8E93]">#{row.rank}</span>
                          <span className="text-[#F5F5F7] flex-1 truncate px-2 font-mono text-[10px]">{row.matchId || '—'}</span>
                          <span className="text-[#8E8E93]">P{row.placement ?? '—'}/E{row.eliminations ?? 0}</span>
                          <span className="text-[#ffd60a] font-semibold w-10 text-right">{row.points ?? 0}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </Card>
            ))}
            {competeEvents.length === 0 && <Card><p className="text-xs text-[#8E8E93]">No Compete events in this vault.</p></Card>}
          </div>
        </div>
      )}

      {overview && currentTab === 'career' && (
        <div className="space-y-4">
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h3 className="text-sm font-semibold text-white">Career — {career.displayName || accountId}</h3>
              <span className="text-[11px] text-[#8E8E93]">Updated {formatDate(career.updatedAt)}</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
              {[
                ['Level', career.accountLevel ?? 1],
                ['Wins', career.lifetimeWins ?? 0],
                ['Eliminations', career.eliminations ?? 0],
                ['Matches', career.matchesPlayed ?? 0],
                ['K/D', career.kdRatio ?? 0],
                ['Win Rate', `${career.winRatePercent ?? 0}%`],
                ['Crown Wins', career.crownWins ?? 0],
                ['Rank', career.rankedDivision || 'Unranked'],
              ].map(([label, value]) => (
                <div key={String(label)} className="rounded-lg border border-white/[0.08] bg-[#2C2C2E]/70 px-3 py-2">
                  <div className="text-[10px] uppercase tracking-wide text-[#8E8E93]">{label}</div>
                  <div className="text-sm font-semibold text-[#F5F5F7] truncate">{typeof value === 'number' ? formatNumber(value) : String(value)}</div>
                </div>
              ))}
            </div>
            <div className="mt-3 text-[11px] text-[#8E8E93]">
              Infinite Royale: {career.infinite?.isInfinite ? 'Unlocked' : 'Locked'} · Level {career.infinite?.infiniteLevel ?? 0} · Compete points{' '}
              {formatNumber(career.competePoints ?? 0)} · Replays {career.replayCount ?? 0}
            </div>
          </Card>
          <Card>
            <h3 className="text-sm font-semibold text-white mb-3">Index a replay</h3>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
              <FieldInput label="Match ID" value={replayMatchId} onChange={setReplayMatchId} placeholder="match-456" />
              <FieldInput label="Playlist" value={replayPlaylist} onChange={setReplayPlaylist} />
              <SelectField
                label="Outcome"
                value={replayOutcome}
                onChange={setReplayOutcome}
                options={[
                  { value: 'victory', label: 'Victory' },
                  { value: 'eliminated', label: 'Eliminated' },
                  { value: 'completed', label: 'Completed' },
                ]}
              />
              <FieldInput label="Eliminations" type="number" min={0} max={500} value={replayElims} onChange={setReplayElims} />
              <FieldInput label="Duration (s)" type="number" min={0} value={replayDuration} onChange={setReplayDuration} />
              <div className="flex items-end">
                <button
                  type="button"
                  disabled={busy === '/api/projectr/career/replay'}
                  onClick={() =>
                    void post(
                      '/api/projectr/career/replay',
                      {
                        matchId: replayMatchId.trim(),
                        playlistId: replayPlaylist.trim(),
                        outcome: replayOutcome,
                        eliminations: Number(replayElims) || 0,
                        durationSeconds: Number(replayDuration) || 0,
                      },
                      'Replay indexed.',
                    ).then(() => setReplayMatchId(''))
                  }
                  className="w-full px-3 py-1.5 rounded-lg bg-[#30d158] text-black text-xs font-medium disabled:opacity-40"
                >
                  Save replay
                </button>
              </div>
            </div>
          </Card>
          <Card>
            <h3 className="text-sm font-semibold text-white mb-3">Replays ({careerReplays.length})</h3>
            {careerReplays.length === 0 ? (
              <p className="text-xs text-[#8E8E93]">No replays indexed yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[11px]">
                  <thead className="text-[#8E8E93] uppercase text-[10px]">
                    <tr>
                      <th className="py-1.5 pr-3">Match</th>
                      <th className="py-1.5 pr-3">Playlist</th>
                      <th className="py-1.5 pr-3">Outcome</th>
                      <th className="py-1.5 pr-3">Elims</th>
                      <th className="py-1.5 pr-3">Duration</th>
                      <th className="py-1.5">Recorded</th>
                    </tr>
                  </thead>
                  <tbody className="text-[#F5F5F7]">
                    {careerReplays.map((r) => (
                      <tr key={String(r.replayId || r.matchId)} className="border-t border-white/[0.06]">
                        <td className="py-1.5 pr-3 font-mono text-[10px]">{r.matchId}</td>
                        <td className="py-1.5 pr-3">{r.playlistId}</td>
                        <td className="py-1.5 pr-3">{r.outcome}</td>
                        <td className="py-1.5 pr-3">{r.eliminations}</td>
                        <td className="py-1.5 pr-3">{r.durationSeconds}s</td>
                        <td className="py-1.5 text-[#8E8E93]">{formatDate(r.recordedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {overview && currentTab === 'lego' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <h3 className="text-sm font-semibold text-white mb-3">Save LEGO Fortnite world</h3>
            <div className="space-y-2">
              <SelectField
                label="World"
                value={legoWorld}
                onChange={setLegoWorld}
                options={[
                  { value: 'odyssey', label: 'LEGO Fortnite Odyssey' },
                  { value: 'brick_life', label: 'LEGO Fortnite Brick Life' },
                ]}
              />
              <label className="block text-xs text-[#8E8E93] space-y-1">
                <span>World state (JSON object)</span>
                <textarea
                  value={legoJson}
                  onChange={(e) => setLegoJson(e.target.value)}
                  rows={9}
                  spellCheck={false}
                  className="w-full px-3 py-2 rounded-lg border border-white/[0.08] bg-[#2C2C2E] text-xs font-mono text-[#F5F5F7]"
                />
              </label>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy === '/api/projectr/lego/world'}
                  onClick={submitLego}
                  className="px-3 py-1.5 rounded-lg bg-[#30d158] text-black text-xs font-medium disabled:opacity-40"
                >
                  Save world
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const current = lego[legoWorld];
                    setLegoJson(JSON.stringify(current && typeof current === 'object' ? current : {}, null, 2));
                  }}
                  className="px-3 py-1.5 rounded-lg border border-white/[0.08] bg-[#2C2C2E] text-xs text-[#F5F5F7]"
                >
                  Load saved state
                </button>
              </div>
            </div>
          </Card>
          <Card>
            <h3 className="text-sm font-semibold text-white mb-3">Saved LEGO worlds</h3>
            {['odyssey', 'brick_life'].map((world) => {
              const data = lego[world];
              return (
                <div key={world} className="mb-3">
                  <div className="text-xs font-medium text-[#F5F5F7] mb-1">{world === 'odyssey' ? 'LEGO Fortnite Odyssey' : 'LEGO Fortnite Brick Life'}</div>
                  {data && typeof data === 'object' ? (
                    <pre className="text-[10px] font-mono text-[#C7C7CC] rounded-lg border border-white/[0.08] bg-[#2C2C2E]/60 p-2.5 overflow-x-auto max-h-40">
                      {JSON.stringify(data, null, 2)}
                    </pre>
                  ) : (
                    <p className="text-[11px] text-[#8E8E93]">No saved world state yet.</p>
                  )}
                </div>
              );
            })}
          </Card>
        </div>
      )}

      {overview && currentTab === 'festival' && (
        <div className="space-y-4">
          <Card>
            <div className="flex flex-wrap gap-4 text-xs text-[#8E8E93]">
              <span>
                Main Stage plays <span className="text-[#F5F5F7] font-semibold">{formatNumber(festival.main_stage_plays ?? 0)}</span>
              </span>
              <span>
                Main Stage best <span className="text-[#F5F5F7] font-semibold">{formatNumber(festival.main_stage_best_score ?? 0)}</span>
              </span>
              <span>
                Jam Stage mixes <span className="text-[#F5F5F7] font-semibold">{formatNumber(festival.jam_stage_mixes ?? 0)}</span>
              </span>
              <span>
                Songs tracked <span className="text-[#F5F5F7] font-semibold">{festivalSongs.length}</span>
              </span>
            </div>
          </Card>
          <Card>
            <h3 className="text-sm font-semibold text-white mb-3">Submit a Festival score</h3>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
              <FieldInput label="Song ID" value={festivalSongId} onChange={setFestivalSongId} placeholder="Song_…" />
              <SelectField
                label="Stage"
                value={festivalStage}
                onChange={setFestivalStage}
                options={[
                  { value: 'main_stage', label: 'Main Stage' },
                  { value: 'jam_stage', label: 'Jam Stage' },
                  { value: 'battle_stage', label: 'Battle Stage' },
                ]}
              />
              <FieldInput label="Score" type="number" min={0} value={festivalScore} onChange={setFestivalScore} />
              <FieldInput label="Accuracy %" type="number" min={0} max={100} value={festivalAccuracy} onChange={setFestivalAccuracy} />
              <SelectField
                label="Stars"
                value={festivalStars}
                onChange={setFestivalStars}
                options={['0', '1', '2', '3', '4', '5'].map((v) => ({ value: v, label: `${v}★` }))}
              />
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              {NETWORK_KEYS.map((inst) => (
                <label key={inst} className="inline-flex items-center gap-1.5 text-xs text-[#C7C7CC] capitalize">
                  <input
                    type="checkbox"
                    checked={festivalInstruments.includes(inst)}
                    onChange={(e) =>
                      setFestivalInstruments((prev) => (e.target.checked ? [...prev, inst] : prev.filter((i) => i !== inst)))
                    }
                  />
                  {inst === 'mic' ? 'Mic' : inst}
                </label>
              ))}
              <button
                type="button"
                disabled={busy === '/api/projectr/festival'}
                onClick={submitFestival}
                className="ml-auto px-3 py-1.5 rounded-lg bg-[#30d158] text-black text-xs font-medium disabled:opacity-40"
              >
                Save score
              </button>
            </div>
          </Card>
          <Card>
            <h3 className="text-sm font-semibold text-white mb-3">Best scores per song</h3>
            {festivalSongs.length === 0 ? (
              <p className="text-xs text-[#8E8E93]">No Festival scores yet.</p>
            ) : (
              <div className="space-y-1.5">
                {festivalSongs.map((s) => (
                  <div key={String(s.songId)} className="flex flex-wrap items-center gap-3 rounded-lg border border-white/[0.06] bg-[#2C2C2E]/60 px-3 py-2 text-[11px]">
                    <span className="font-mono text-[#F5F5F7] flex-1 truncate">{s.songId}</span>
                    <span className="text-[#8E8E93] uppercase">{s.stage}</span>
                    <span className="text-[#ffd60a]">{'★'.repeat(Number(s.stars) || 0)}</span>
                    <span className="text-[#F5F5F7] font-semibold">{formatNumber(s.bestScore ?? 0)}</span>
                    <span className="text-[#8E8E93]">{s.bestAccuracy ?? 0}%</span>
                    <span className="text-[#8E8E93]">×{s.plays ?? 0}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {overview && currentTab === 'arena' && (
        <Card>
          <h3 className="text-sm font-semibold text-white mb-1">Arena 1v1 settings</h3>
          <p className="text-xs text-[#8E8E93] mb-3">
            Writes to the vault and <span className="font-mono">ProjectR_Data/arena_1v1_settings.json</span> for the gameserver. Unlimited ammo and
            materials are off by default; turn them on only for arena matches.
          </p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <FieldInput label="Auto reset seconds (3–600)" type="number" min={3} max={600} value={arenaSeconds} onChange={setArenaSeconds} />
            <SelectField
              label="Loadout"
              value={arenaLoadout}
              onChange={setArenaLoadout}
              options={[
                { value: '1v1_shotgun', label: '1v1 Shotgun' },
                { value: '1v1_shotgun_smg', label: '1v1 Shotgun + SMG' },
                { value: '1v1_rifle_shotgun', label: '1v1 Rifle + Shotgun' },
              ]}
            />
            <div className="flex flex-col justify-end gap-1.5 text-xs text-[#C7C7CC]">
              <label className="inline-flex items-center gap-2">
                <input type="checkbox" checked={arenaBuildReset} onChange={(e) => setArenaBuildReset(e.target.checked)} /> Build reset
              </label>
              <label className="inline-flex items-center gap-2">
                <input type="checkbox" checked={arenaResetOnElim} onChange={(e) => setArenaResetOnElim(e.target.checked)} /> Reset on elimination
              </label>
              <label className="inline-flex items-center gap-2">
                <input type="checkbox" checked={arenaUnlimitedMats} onChange={(e) => setArenaUnlimitedMats(e.target.checked)} /> Unlimited materials
              </label>
              <label className="inline-flex items-center gap-2">
                <input type="checkbox" checked={arenaUnlimitedAmmo} onChange={(e) => setArenaUnlimitedAmmo(e.target.checked)} /> Unlimited ammo
              </label>
            </div>
          </div>
          <button
            type="button"
            disabled={busy === '/api/projectr/arena/settings'}
            onClick={() =>
              void post(
                '/api/projectr/arena/settings',
                {
                  arena: {
                    arena_1v1: true,
                    autoResetSeconds: Math.max(3, Math.min(600, Number(arenaSeconds) || 30)),
                    buildReset: arenaBuildReset,
                    resetOnElimination: arenaResetOnElim,
                    unlimitedMats: arenaUnlimitedMats,
                    unlimitedAmmo: arenaUnlimitedAmmo,
                    loadout: arenaLoadout,
                  },
                },
                'Arena 1v1 settings saved.',
              )
            }
            className="mt-4 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#30d158] text-black text-xs font-medium disabled:opacity-40"
          >
            <Star className="w-3.5 h-3.5" /> Save arena settings
          </button>
        </Card>
      )}

      {overview && currentTab !== 'library' && currentTab !== 'play' && (
        <div className="text-[11px] text-[#8E8E93] flex items-center gap-1.5">
          <Users className="w-3.5 h-3.5" /> Values are stored by the local backend for {accountId}. Use Refresh after an in-game match to see new XP,
          quests and pass progress.
        </div>
      )}
    </section>
  );
}

export default LobbyTabsPanel;
