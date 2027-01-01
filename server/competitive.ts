export const MODERN_RANKED_FIRST_SEASON = 24;
export const MODERN_RANKED_LAST_SEASON = 44;
export const LEGACY_ARENA_FIRST_SEASON = 8;
export const LEGACY_ARENA_LAST_SEASON = 23;
export const UNREAL_RANK = 'Unreal';
export const UNREAL_TIER_LEVEL = 8;
export const LEGACY_ARENA_DIVISION = 10;
export const LEGACY_ARENA_DIVISION_LABEL = 'Champion League Division III';
export const LEGACY_ARENA_HYPE = 10_000;
export const RANKED_MODES = [
  'Battle Royale',
  'Zero Build',
  'Reload',
  'OG',
  'Rocket Racing',
  'Ballistic',
] as const;

export type RankedModeName = (typeof RANKED_MODES)[number];

export interface CompetitiveVaultLike {
  rankedRank?: string;
  rankedPlacement?: number;
}

export function parseUnrealPlacement(raw?: string | null): number | null {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;
  const hashIdx = trimmed.lastIndexOf('#');
  const spaceIdx = trimmed.lastIndexOf(' ');
  const tail =
    hashIdx >= 0 ? trimmed.slice(hashIdx + 1) : spaceIdx >= 0 ? trimmed.slice(spaceIdx + 1) : trimmed;
  const digits = tail.replace(/[^0-9]/g, '');
  if (!digits || digits.length > 7) return null;
  const n = Number.parseInt(digits, 10);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.max(1, Math.min(1_000_000, n));
}

export function unrealRank(placement: number): string {
  return `Unreal #${Math.max(1, Math.trunc(placement || 1))}`;
}

export function resolveRankedPlacement(vault: CompetitiveVaultLike): number {
  const fromRank = parseUnrealPlacement(vault.rankedRank);
  if (fromRank != null) return fromRank;
  const explicit = Number(vault.rankedPlacement);
  if (Number.isFinite(explicit) && explicit > 0) {
    return Math.max(1, Math.min(1_000_000, Math.trunc(explicit)));
  }
  return 1;
}

export function resolveRankedRank(vault: CompetitiveVaultLike): string {
  return unrealRank(resolveRankedPlacement(vault));
}

function rankedModeEntry(mode: string, rank: string, placement: number, season: number) {
  return {
    mode,
    season,
    currentRank: rank,
    peakRank: rank,
    current: rank,
    peak: rank,
    rank,
    placement,
    tier: UNREAL_TIER_LEVEL,
    tierLabel: UNREAL_RANK,
    unreal: true,
  };
}

export function buildRankedSeasons(rank: string, placement: number): Record<string, unknown> {
  const seasons: Record<string, unknown> = {};
  for (let season = MODERN_RANKED_FIRST_SEASON; season <= MODERN_RANKED_LAST_SEASON; season += 1) {
    const modes: Record<string, unknown> = {};
    for (const mode of RANKED_MODES) {
      modes[mode] = rankedModeEntry(mode, rank, placement, season);
    }
    seasons[String(season)] = {
      season,
      seasonKey: `S${season}`,
      currentRank: rank,
      peakRank: rank,
      placement,
      unreal: true,
      modes,
    };
  }
  return seasons;
}

export function buildArenaSeasons(): Record<string, unknown> {
  const seasons: Record<string, unknown> = {};
  for (let season = LEGACY_ARENA_FIRST_SEASON; season <= LEGACY_ARENA_LAST_SEASON; season += 1) {
    seasons[String(season)] = {
      season,
      seasonKey: `S${season}`,
      division: LEGACY_ARENA_DIVISION,
      divisionLabel: LEGACY_ARENA_DIVISION_LABEL,
      arenaRank: LEGACY_ARENA_DIVISION_LABEL,
      hype: LEGACY_ARENA_HYPE,
      peakHype: LEGACY_ARENA_HYPE,
      peakDivision: LEGACY_ARENA_DIVISION,
      championIII: true,
    };
  }
  return seasons;
}

export function buildRankedModeBadges(vault: CompetitiveVaultLike) {
  const placement = resolveRankedPlacement(vault);
  const rank = unrealRank(placement);
  return RANKED_MODES.map((mode) => ({
    mode,
    current: rank,
    peak: rank,
    placement,
    unreal: true,
    color: '#a855f7',
  }));
}

export function buildCompetitiveProfileAttributes(
  vault: CompetitiveVaultLike,
): Record<string, unknown> {
  const placement = resolveRankedPlacement(vault);
  const rank = unrealRank(placement);
  const modes: Record<string, unknown> = {};
  for (const mode of RANKED_MODES) {
    modes[mode] = rankedModeEntry(mode, rank, placement, MODERN_RANKED_LAST_SEASON);
  }
  const rankedSeasons = buildRankedSeasons(rank, placement);
  const arenaSeasons = buildArenaSeasons();
  return {
    ranked_rank: rank,
    ranked_tier: rank,
    peak_ranked_rank: rank,
    ranked_placement: placement,
    ranked_unreal: true,
    ranked_active_season: MODERN_RANKED_LAST_SEASON,
    ranked_modes: modes,
    ranked_seasons: rankedSeasons,
    ranked_season_count: MODERN_RANKED_LAST_SEASON - MODERN_RANKED_FIRST_SEASON + 1,
    arena_hype: LEGACY_ARENA_HYPE,
    peak_arena_hype: LEGACY_ARENA_HYPE,
    arena_division: LEGACY_ARENA_DIVISION,
    arena_division_label: LEGACY_ARENA_DIVISION_LABEL,
    arena_rank: LEGACY_ARENA_DIVISION_LABEL,
    arena_champion_iii: true,
    arena_active_season: LEGACY_ARENA_LAST_SEASON,
    arena_seasons: arenaSeasons,
    arena_season_count: LEGACY_ARENA_LAST_SEASON - LEGACY_ARENA_FIRST_SEASON + 1,
    competitive_placement: placement,
    competitive_sanitized: true,
    competitive: {
      rank,
      rankedRank: rank,
      peakRank: rank,
      placement,
      unreal: true,
      arenaHype: LEGACY_ARENA_HYPE,
      arenaDivision: LEGACY_ARENA_DIVISION,
      arenaDivisionLabel: LEGACY_ARENA_DIVISION_LABEL,
      arenaRank: LEGACY_ARENA_DIVISION_LABEL,
      modernSeasons: [MODERN_RANKED_FIRST_SEASON, MODERN_RANKED_LAST_SEASON],
      arenaSeasons: [LEGACY_ARENA_FIRST_SEASON, LEGACY_ARENA_LAST_SEASON],
    },
    last_ranked_match: null,
  };
}

export function buildCompetitivePayload(accountId: string, vault: CompetitiveVaultLike) {
  const placement = resolveRankedPlacement(vault);
  const rank = unrealRank(placement);
  const modes = RANKED_MODES.map((mode) => ({
    ...rankedModeEntry(mode, rank, placement, MODERN_RANKED_LAST_SEASON),
    color: '#a855f7',
  }));
  const rankedSeasons = buildRankedSeasons(rank, placement);
  const arenaSeasons = buildArenaSeasons();
  const arena = {
    activeSeason: LEGACY_ARENA_LAST_SEASON,
    firstSeason: LEGACY_ARENA_FIRST_SEASON,
    lastSeason: LEGACY_ARENA_LAST_SEASON,
    division: LEGACY_ARENA_DIVISION,
    divisionLabel: LEGACY_ARENA_DIVISION_LABEL,
    rank: LEGACY_ARENA_DIVISION_LABEL,
    arenaRank: LEGACY_ARENA_DIVISION_LABEL,
    hype: LEGACY_ARENA_HYPE,
    peakHype: LEGACY_ARENA_HYPE,
    championIII: true,
    current: {
      season: LEGACY_ARENA_LAST_SEASON,
      division: LEGACY_ARENA_DIVISION,
      divisionLabel: LEGACY_ARENA_DIVISION_LABEL,
      rank: LEGACY_ARENA_DIVISION_LABEL,
      hype: LEGACY_ARENA_HYPE,
      peakHype: LEGACY_ARENA_HYPE,
      peakDivision: LEGACY_ARENA_DIVISION,
      championIII: true,
    },
    seasons: arenaSeasons,
  };
  return {
    ok: true,
    accountId,
    placement,
    rank,
    rankedRank: rank,
    rankedTier: rank,
    peakRank: rank,
    unreal: true,
    activeSeason: MODERN_RANKED_LAST_SEASON,
    modernSeasons: [MODERN_RANKED_FIRST_SEASON, MODERN_RANKED_LAST_SEASON],
    arenaSeasons: [LEGACY_ARENA_FIRST_SEASON, LEGACY_ARENA_LAST_SEASON],
    ranked: {
      activeSeason: MODERN_RANKED_LAST_SEASON,
      firstSeason: MODERN_RANKED_FIRST_SEASON,
      lastSeason: MODERN_RANKED_LAST_SEASON,
      rank,
      rankedRank: rank,
      peakRank: rank,
      placement,
      unreal: true,
      modes,
      seasons: rankedSeasons,
    },
    legacyArena: arena,
    arena,
    modes,
    seasons: { ranked: rankedSeasons, arena: arenaSeasons },
    profile: {
      ranked_rank: rank,
      ranked_tier: rank,
      ranked_placement: placement,
      peak_ranked_rank: rank,
      arena_hype: LEGACY_ARENA_HYPE,
      arena_division: LEGACY_ARENA_DIVISION,
      arena_division_label: LEGACY_ARENA_DIVISION_LABEL,
      arena_rank: LEGACY_ARENA_DIVISION_LABEL,
    },
  };
}
