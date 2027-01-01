import fs from 'node:fs';
import path from 'node:path';
import {
  buildFnggLinkForAccount,
  invalidateFnggUnreleasedCache,
} from './fnggLink.ts';
import {
  getCosmeticIndex,
  syncVaultAthenaFile,
} from './lockerChecker.ts';
import { loadAccountsVault } from './lockerCheckerV2.ts';
import { isPhPlaceholderEntry } from './phIconDetector.ts';
import {
  getVault,
  getVaultFavoriteSet,
} from './vaultStore.ts';

/**
 * Official Fortnite Release Watcher.
 *
 * Keeps an `unlock_all` locker continuously synced with everything Epic
 * officially releases across:
 *   - Item Shop (live `/v2/shop` + `shopHistory`)
 *   - Battle Pass, OG Pass, Music Pass, LEGO Pass, Racing Pass
 *   - Crew Packs & Starter Packs
 *   - Quests, Events, Tournaments & Promotional / Hardware Exclusives
 *
 * Safety guarantee: unreleased leaks, TBD/PH placeholders, and dev/NPC items
 * stay strictly blocked. An item inside `data/fngg_unreleased.json` is ONLY
 * graduated out of the blocklist once authoritative official release proof
 * confirms it went live (live Item Shop entry, non-empty `shopHistory`, or an
 * explicit official Fortnite-API source tag without unreleased flags).
 */

export type OfficialProofSource =
  | 'live_item_shop'
  | 'shop_history'
  | 'battle_pass'
  | 'crew_or_pack'
  | 'quest_or_event'
  | 'promo_or_exclusive';

export interface GraduatedItemRecord {
  id: string;
  name: string;
  proof: OfficialProofSource;
  detail: string;
  graduatedAt: string;
}

export interface OfficialReleaseSyncState {
  enabled: boolean;
  running: boolean;
  intervalMs: number;
  lastCheckedAt: string | null;
  lastFullCatalogRefreshAt: string | null;
  nextCheckAt: string | null;
  lastStatus: 'idle' | 'ok' | 'partial' | 'offline';
  lastError: string | null;
  totalChecks: number;
  totalOfficialItems: number;
  unreleasedExcluded: number;
  fnggExportedCount: number;
  fnggBundleCount: number;
  shopItemsSeen: number;
  lastGraduatedCount: number;
  lastNewItemsCount: number;
  recentlyGraduated: GraduatedItemRecord[];
  recentNewItemIds: string[];
  sources: string[];
}

export interface OfficialSyncRunOptions {
  forceCatalogRefresh?: boolean;
  reason?: 'startup' | 'interval' | 'manual';
  onSynced?: (state: OfficialReleaseSyncState) => void;
}

export interface LiveProofEntry {
  id: string;
  name: string;
  proof: OfficialProofSource;
  detail: string;
}

interface UnreleasedJsonFile {
  generatedAt?: string;
  description?: string;
  sources?: string[];
  counts?: {
    ggIds: number;
    itemIds: number;
    bundleKeys: number;
  };
  ggIds?: number[];
  itemIds?: string[];
  bundleKeys?: string[];
  graduatedHistory?: GraduatedItemRecord[];
}

interface ShopApiItemLike {
  id?: string;
  name?: string;
  description?: string;
  title?: string;
  devName?: string;
}

interface ShopApiEntryLike {
  brItems?: ShopApiItemLike[];
  tracks?: ShopApiItemLike[];
  instruments?: ShopApiItemLike[];
  cars?: ShopApiItemLike[];
  legoKits?: ShopApiItemLike[];
  bundle?: { name?: string };
}

interface CosmeticsApiItemLike {
  id?: string;
  name?: string;
  description?: string;
  title?: string;
  shopHistory?: string[];
  gameplayTags?: string[];
  images?: { icon?: string; smallIcon?: string; featured?: string };
}

const DEFAULT_INTERVAL_MS = 30 * 60 * 1000;
const MIN_INTERVAL_MS = 5 * 60 * 1000;
const FULL_CATALOG_REFRESH_MS = 6 * 60 * 60 * 1000;
const STARTUP_DELAY_MS = 15 * 1000;
const MAX_HISTORY_RECORDS = 100;

const STATE_FILE = path.resolve('ProjectR_Data', 'official_release_sync.json');
const UNRELEASED_FILE = path.resolve('data', 'fngg_unreleased.json');
const DEVSITE_FNGG_FILE = path.resolve('public', 'devsite', 'fngg-locker.json');

const OFFICIAL_SOURCE_PATTERNS: Array<{
  regex: RegExp;
  proof: OfficialProofSource;
  label: string;
}> = [
  { regex: /cosmetics\.source\.season\d+\.battlepass/i, proof: 'battle_pass', label: 'Battle Pass' },
  { regex: /cosmetics\.source\.(ogpass|musicpass|legopass|racingpass)/i, proof: 'battle_pass', label: 'Seasonal Pass' },
  { regex: /cosmetics\.source\.(crew|starterpack|starter)/i, proof: 'crew_or_pack', label: 'Crew / Pack' },
  { regex: /cosmetics\.source\.(quest|challenge|event|tournament|comp)/i, proof: 'quest_or_event', label: 'Quest / Event / Tournament' },
  { regex: /cosmetics\.source\.(promo|hardware|platform|exclusive|twitch|discord|reboot)/i, proof: 'promo_or_exclusive', label: 'Promotional / Exclusive' },
  { regex: /cosmetics\.source\.itemshop/i, proof: 'shop_history', label: 'Item Shop' },
];

const BLOCKED_TAG_REGEX = /(unreleased|do_?not_?ship|do_?not_?use|dev_?only|qa_?only|staging|encrypted|scrapped|deprecated|unobtainable)/i;

const KNOWN_ITEM_IDS_CACHE_FILE = path.resolve('ProjectR_Data', 'official_known_items.json');

function resolveIntervalMs(): number {
  const raw = Number(process.env['OFFICIAL_RELEASE_SYNC_INTERVAL_MS']);
  if (Number.isFinite(raw) && raw > 0) {
    return Math.max(MIN_INTERVAL_MS, Math.trunc(raw));
  }
  return DEFAULT_INTERVAL_MS;
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function createInitialState(): OfficialReleaseSyncState {
  return {
    enabled: true,
    running: false,
    intervalMs: resolveIntervalMs(),
    lastCheckedAt: null,
    lastFullCatalogRefreshAt: null,
    nextCheckAt: null,
    lastStatus: 'idle',
    lastError: null,
    totalChecks: 0,
    totalOfficialItems: 0,
    unreleasedExcluded: 0,
    fnggExportedCount: 0,
    fnggBundleCount: 0,
    shopItemsSeen: 0,
    lastGraduatedCount: 0,
    lastNewItemsCount: 0,
    recentlyGraduated: [],
    recentNewItemIds: [],
    sources: [
      'https://fortnite-api.com/v2/shop?language=en',
      'https://fortnite-api.com/v2/cosmetics?language=en&responseFlags=4',
      'https://fortnite-api.com/v1/banners',
      'https://fortnite.gg/api/items.json',
    ],
  };
}

let watcherState: OfficialReleaseSyncState = (() => {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) as Partial<OfficialReleaseSyncState>;
      return {
        ...createInitialState(),
        ...parsed,
        running: false,
        intervalMs: resolveIntervalMs(),
        recentlyGraduated: Array.isArray(parsed.recentlyGraduated)
          ? parsed.recentlyGraduated.slice(0, MAX_HISTORY_RECORDS)
          : [],
        recentNewItemIds: Array.isArray(parsed.recentNewItemIds)
          ? parsed.recentNewItemIds.slice(0, 50)
          : [],
      };
    }
  } catch {
    // Fall back to fresh initial state.
  }
  return createInitialState();
})();

let activeRunPromise: Promise<OfficialReleaseSyncState> | null = null;
let intervalTimer: ReturnType<typeof setInterval> | null = null;
let startupTimer: ReturnType<typeof setTimeout> | null = null;

function persistState(): void {
  try {
    writeJsonAtomic(STATE_FILE, watcherState);
  } catch (err) {
    console.warn('Could not persist official release sync state:', err instanceof Error ? err.message : err);
  }
}

export function getOfficialReleaseSyncState(): OfficialReleaseSyncState {
  return {
    ...watcherState,
    recentlyGraduated: [...watcherState.recentlyGraduated],
    recentNewItemIds: [...watcherState.recentNewItemIds],
    sources: [...watcherState.sources],
  };
}

/**
 * Pure helper: extract authoritative official release proof from a
 * Fortnite-API cosmetic item. Returns null when the item lacks proof or
 * carries unreleased/dev/placeholder flags.
 */
export function extractOfficialReleaseProof(item: CosmeticsApiItemLike): LiveProofEntry | null {
  const id = String(item.id || '').trim();
  const name = String(item.name || item.title || '').trim();
  if (!id || !name) return null;
  const lowerName = name.toLowerCase();
  if (lowerName === 'tbd' || lowerName === 'null' || lowerName === 'none' || lowerName === 'placeholder') {
    return null;
  }
  if (isPhPlaceholderEntry({ id, name, description: item.description, iconUrl: item.images?.icon || item.images?.smallIcon })) {
    return null;
  }
  const tags = Array.isArray(item.gameplayTags) ? item.gameplayTags : [];
  if (tags.some((t) => BLOCKED_TAG_REGEX.test(t))) {
    return null;
  }

  // Strongest proof: official Item Shop history.
  if (Array.isArray(item.shopHistory) && item.shopHistory.length > 0) {
    return {
      id,
      name,
      proof: 'shop_history',
      detail: `Official Item Shop history (${item.shopHistory.length} appearance${item.shopHistory.length === 1 ? '' : 's'})`,
    };
  }

  // Second strongest proof: official Fortnite-API source tag + retail icon.
  const hasIcon = Boolean(item.images?.icon || item.images?.smallIcon || item.images?.featured);
  if (!hasIcon) return null;

  for (const tag of tags) {
    for (const pattern of OFFICIAL_SOURCE_PATTERNS) {
      if (pattern.regex.test(tag)) {
        return {
          id,
          name,
          proof: pattern.proof,
          detail: `Official Fortnite source tag: ${pattern.label}`,
        };
      }
    }
  }

  return null;
}

/**
 * Pure helper: collect official live Item Shop IDs from `/v2/shop` entries.
 */
export function extractLiveShopProofs(entries: ShopApiEntryLike[]): Map<string, LiveProofEntry> {
  const proofs = new Map<string, LiveProofEntry>();
  const addItem = (raw: ShopApiItemLike | undefined, bundleName?: string) => {
    const id = String(raw?.id || '').trim();
    const name = String(raw?.name || raw?.title || '').trim();
    if (!id || !name) return;
    const lowerName = name.toLowerCase();
    if (lowerName === 'tbd' || lowerName === 'null' || lowerName === 'none') return;
    if (isPhPlaceholderEntry({ id, name, description: raw?.description })) return;
    const key = id.toLowerCase();
    if (!proofs.has(key)) {
      proofs.set(key, {
        id,
        name,
        proof: 'live_item_shop',
        detail: bundleName ? `Live Item Shop (${bundleName})` : 'Live Item Shop rotation',
      });
    }
  };

  for (const entry of entries) {
    const bundleName = entry.bundle?.name?.trim();
    for (const list of [entry.brItems, entry.tracks, entry.instruments, entry.cars, entry.legoKits]) {
      if (!Array.isArray(list)) continue;
      for (const item of list) addItem(item, bundleName);
    }
  }

  return proofs;
}

/**
 * Pure helper: graduate any IDs in `unreleasedIds` that appear in `proofs`.
 * Returns the remaining blocklist and the newly graduated records.
 */
export function computeBlocklistGraduations(
  unreleasedItemIds: string[],
  proofs: Map<string, LiveProofEntry>,
  nowIso: string,
): { remainingIds: string[]; graduated: GraduatedItemRecord[] } {
  const remainingIds: string[] = [];
  const graduated: GraduatedItemRecord[] = [];
  const seenGraduated = new Set<string>();

  for (const rawId of unreleasedItemIds) {
    const clean = String(rawId || '').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    const proof = proofs.get(key);
    if (proof) {
      if (!seenGraduated.has(key)) {
        seenGraduated.add(key);
        graduated.push({
          id: proof.id || clean,
          name: proof.name || clean,
          proof: proof.proof,
          detail: proof.detail,
          graduatedAt: nowIso,
        });
      }
      continue;
    }
    remainingIds.push(clean);
  }

  return { remainingIds, graduated };
}

function graduateUnreleasedFile(proofs: Map<string, LiveProofEntry>, nowIso: string): GraduatedItemRecord[] {
  if (proofs.size === 0 || !fs.existsSync(UNRELEASED_FILE)) return [];
  let parsed: UnreleasedJsonFile;
  try {
    parsed = JSON.parse(fs.readFileSync(UNRELEASED_FILE, 'utf8')) as UnreleasedJsonFile;
  } catch {
    return [];
  }

  const existingIds = Array.isArray(parsed.itemIds) ? parsed.itemIds : [];
  const { remainingIds, graduated } = computeBlocklistGraduations(existingIds, proofs, nowIso);
  if (graduated.length === 0) return [];

  const history = [...graduated, ...(Array.isArray(parsed.graduatedHistory) ? parsed.graduatedHistory : [])].slice(
    0,
    MAX_HISTORY_RECORDS,
  );

  const updated: UnreleasedJsonFile = {
    ...parsed,
    generatedAt: nowIso,
    counts: {
      ggIds: Array.isArray(parsed.ggIds) ? parsed.ggIds.length : 0,
      itemIds: remainingIds.length,
      bundleKeys: Array.isArray(parsed.bundleKeys) ? parsed.bundleKeys.length : 0,
    },
    itemIds: remainingIds,
    graduatedHistory: history,
  };

  writeJsonAtomic(UNRELEASED_FILE, updated);
  invalidateFnggUnreleasedCache();
  return graduated;
}

async function fetchLiveShopProofs(): Promise<Map<string, LiveProofEntry> | null> {
  try {
    const resp = await fetch('https://fortnite-api.com/v2/shop?language=en', {
      headers: { 'User-Agent': 'ProjectR-OfficialReleaseWatcher/1.0' },
      signal: AbortSignal.timeout(12000),
    });
    if (!resp.ok) return null;
    const json = (await resp.json()) as { data?: { entries?: ShopApiEntryLike[] } };
    const entries = Array.isArray(json.data?.entries) ? json.data.entries : [];
    return extractLiveShopProofs(entries);
  } catch {
    return null;
  }
}

async function fetchUnifiedCosmeticProofs(): Promise<Map<string, LiveProofEntry> | null> {
  try {
    const resp = await fetch('https://fortnite-api.com/v2/cosmetics?language=en&responseFlags=4', {
      headers: { 'User-Agent': 'ProjectR-OfficialReleaseWatcher/1.0' },
      signal: AbortSignal.timeout(25000),
    });
    if (!resp.ok) return null;
    const json = (await resp.json()) as { data?: Record<string, CosmeticsApiItemLike[]> };
    const sections = json.data && typeof json.data === 'object' ? Object.values(json.data) : [];
    const proofs = new Map<string, LiveProofEntry>();
    for (const list of sections) {
      if (!Array.isArray(list)) continue;
      for (const raw of list) {
        const proof = extractOfficialReleaseProof(raw);
        if (!proof) continue;
        const key = proof.id.toLowerCase();
        if (!proofs.has(key) || proof.proof === 'shop_history') {
          proofs.set(key, proof);
        }
      }
    }
    return proofs;
  } catch {
    return null;
  }
}

function loadKnownItemIds(): Set<string> | null {
  try {
    if (!fs.existsSync(KNOWN_ITEM_IDS_CACHE_FILE)) return null;
    const parsed = JSON.parse(fs.readFileSync(KNOWN_ITEM_IDS_CACHE_FILE, 'utf8')) as { itemIds?: string[] };
    if (!Array.isArray(parsed.itemIds)) return null;
    return new Set(parsed.itemIds.map((id) => String(id).toLowerCase()));
  } catch {
    return null;
  }
}

function saveKnownItemIds(itemIds: string[]): void {
  try {
    writeJsonAtomic(KNOWN_ITEM_IDS_CACHE_FILE, {
      updatedAt: new Date().toISOString(),
      count: itemIds.length,
      itemIds,
    });
  } catch {
    // Non-fatal baseline snapshot error.
  }
}

async function writeDevsiteFnggLockerJson(): Promise<{
  exportedCount: number;
  bundleCount: number;
  totalOwned: number;
} | null> {
  const vault = getVault();
  const accountsVault = loadAccountsVault();
  const activeAccountId = accountsVault.activeAccountId || vault.accountId;
  const outcome = await buildFnggLinkForAccount(activeAccountId);
  if (outcome.status !== 200) return null;
  const link = outcome.body;
  const payload = {
    url: link.url,
    displayName: link.displayName,
    created: link.created,
    exportedCount: link.exportedCount,
    bundleCount: link.bundleCount,
    unmappedCount: link.unmappedCount,
    totalOwned: link.totalOwned,
    vbucks: vault.vbucks,
    victoryCrowns: vault.victoryCrowns ?? 2840,
    rankedRank: vault.rankedRank || 'Unreal #1',
    stats: vault.stats,
    favoriteCount: getVaultFavoriteSet(vault, 'both').size,
    offlineFavoriteCount: getVaultFavoriteSet(vault, 'offline').size,
    onlineFavoriteCount: getVaultFavoriteSet(vault, 'online').size,
    presetCount: Array.isArray(vault.customPresets) ? vault.customPresets.length : 0,
    syncScope: 'both',
    generatedAt: new Date().toISOString(),
  };
  writeJsonAtomic(DEVSITE_FNGG_FILE, payload);
  return {
    exportedCount: link.exportedCount,
    bundleCount: link.bundleCount,
    totalOwned: link.totalOwned,
  };
}

/**
 * Run one official release check & sync cycle. Safe to call concurrently —
 * overlapping calls share the active promise.
 */
export async function runOfficialReleaseSync(
  options: OfficialSyncRunOptions = {},
): Promise<OfficialReleaseSyncState> {
  if (activeRunPromise) return activeRunPromise;

  activeRunPromise = (async () => {
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    watcherState.running = true;
    watcherState.lastError = null;
    persistState();

    const errors: string[] = [];
    const mergedProofs = new Map<string, LiveProofEntry>();
    let shopReachable = false;
    let catalogReachable = false;

    try {
      // 1. Always check live Item Shop so new drops hit the locker fast.
      const shopProofs = await fetchLiveShopProofs();
      if (shopProofs) {
        shopReachable = true;
        watcherState.shopItemsSeen = shopProofs.size;
        for (const [k, v] of shopProofs) mergedProofs.set(k, v);
      } else {
        errors.push('Could not reach live Item Shop API');
      }

      // 2. Refresh full official catalog (Battle Pass, Crew, Packs, Quests, Events, Promos)
      //    when forced, never refreshed, or past the full-catalog refresh window.
      const lastFullMs = watcherState.lastFullCatalogRefreshAt
        ? Date.parse(watcherState.lastFullCatalogRefreshAt)
        : 0;
      const shouldRefreshCatalog =
        Boolean(options.forceCatalogRefresh) ||
        !lastFullMs ||
        Number.isNaN(lastFullMs) ||
        now - lastFullMs >= FULL_CATALOG_REFRESH_MS;

      if (shouldRefreshCatalog) {
        const cosmeticProofs = await fetchUnifiedCosmeticProofs();
        if (cosmeticProofs) {
          catalogReachable = true;
          for (const [k, v] of cosmeticProofs) {
            if (!mergedProofs.has(k)) mergedProofs.set(k, v);
          }
          await getCosmeticIndex(true).catch((err) => {
            errors.push(`Catalog index refresh failed: ${err instanceof Error ? err.message : String(err)}`);
          });
          watcherState.lastFullCatalogRefreshAt = nowIso;
        } else {
          errors.push('Could not reach unified Fortnite cosmetics API');
        }
      }

      // 3. Graduate newly released official items out of data/fngg_unreleased.json.
      const graduated = graduateUnreleasedFile(mergedProofs, nowIso);
      if (graduated.length > 0) {
        watcherState.recentlyGraduated = [...graduated, ...watcherState.recentlyGraduated].slice(
          0,
          MAX_HISTORY_RECORDS,
        );
        if (!shouldRefreshCatalog) {
          await getCosmeticIndex(true).catch((err) => {
            errors.push(`Catalog index refresh after graduation failed: ${err instanceof Error ? err.message : String(err)}`);
          });
        }
      }
      watcherState.lastGraduatedCount = graduated.length;

      // 4. Rebuild athena.json & detect newly released items entering the locker.
      const index = await getCosmeticIndex(false);
      const currentReleasedIds = Object.values(index.itemsById)
        .filter((m) => m.isReleased && !isPhPlaceholderEntry(m))
        .map((m) => m.id);
      const known = loadKnownItemIds();
      const newIds = known
        ? currentReleasedIds.filter((id) => !known.has(id.toLowerCase()))
        : [];
      saveKnownItemIds(currentReleasedIds);
      watcherState.lastNewItemsCount = newIds.length;
      if (newIds.length > 0) {
        watcherState.recentNewItemIds = [...newIds, ...watcherState.recentNewItemIds].slice(0, 50);
      }

      const syncedAthena = await syncVaultAthenaFile();
      watcherState.totalOfficialItems = syncedAthena.itemCount;
      watcherState.unreleasedExcluded = syncedAthena.unreleasedExcluded;

      // 5. Refresh dev site Fortnite.gg locker link whenever something changed,
      //    when running manually, or when the dev site file is missing.
      const shouldUpdateFngg =
        graduated.length > 0 ||
        newIds.length > 0 ||
        shouldRefreshCatalog ||
        options.reason === 'manual' ||
        !fs.existsSync(DEVSITE_FNGG_FILE);

      if (shouldUpdateFngg) {
        const fnggMeta = await writeDevsiteFnggLockerJson();
        if (fnggMeta) {
          watcherState.fnggExportedCount = fnggMeta.exportedCount;
          watcherState.fnggBundleCount = fnggMeta.bundleCount;
        }
      }

      watcherState.totalChecks += 1;
      watcherState.lastCheckedAt = nowIso;
      watcherState.nextCheckAt = new Date(Date.now() + watcherState.intervalMs).toISOString();
      if (errors.length === 0) {
        watcherState.lastStatus = 'ok';
        watcherState.lastError = null;
      } else if (shopReachable || catalogReachable) {
        watcherState.lastStatus = 'partial';
        watcherState.lastError = errors.join('; ');
      } else {
        watcherState.lastStatus = 'offline';
        watcherState.lastError = errors.join('; ');
      }

      if (graduated.length > 0 || newIds.length > 0) {
        console.log(
          `[OfficialReleaseWatcher] Synced ${syncedAthena.itemCount} official items ` +
            `(${graduated.length} graduated from unreleased blocklist, ${newIds.length} new releases).`,
        );
      }

      if (options.onSynced) {
        try {
          options.onSynced(getOfficialReleaseSyncState());
        } catch {
          // Non-fatal callback error.
        }
      }
    } catch (err) {
      watcherState.lastStatus = 'offline';
      watcherState.lastError = err instanceof Error ? err.message : String(err);
      watcherState.lastCheckedAt = nowIso;
      watcherState.nextCheckAt = new Date(Date.now() + watcherState.intervalMs).toISOString();
    } finally {
      watcherState.running = false;
      persistState();
      activeRunPromise = null;
    }

    return getOfficialReleaseSyncState();
  })();

  return activeRunPromise;
}

/**
 * Start automatic background polling for official Fortnite releases.
 */
export function startOfficialReleaseWatcher(options?: {
  onSynced?: (state: OfficialReleaseSyncState) => void;
}): void {
  if (intervalTimer || startupTimer) return;
  const intervalMs = resolveIntervalMs();
  watcherState.enabled = true;
  watcherState.intervalMs = intervalMs;
  watcherState.nextCheckAt = new Date(Date.now() + STARTUP_DELAY_MS).toISOString();
  persistState();

  startupTimer = setTimeout(() => {
    startupTimer = null;
    void runOfficialReleaseSync({ reason: 'startup', onSynced: options?.onSynced });
  }, STARTUP_DELAY_MS);
  if (typeof startupTimer.unref === 'function') startupTimer.unref();

  intervalTimer = setInterval(() => {
    void runOfficialReleaseSync({ reason: 'interval', onSynced: options?.onSynced });
  }, intervalMs);
  if (typeof intervalTimer.unref === 'function') intervalTimer.unref();

  console.log(
    `[OfficialReleaseWatcher] Active — checking official Epic/Fortnite releases every ${Math.round(intervalMs / 60000)}m.`,
  );
}

export function stopOfficialReleaseWatcher(): void {
  if (startupTimer) {
    clearTimeout(startupTimer);
    startupTimer = null;
  }
  if (intervalTimer) {
    clearInterval(intervalTimer);
    intervalTimer = null;
  }
  watcherState.enabled = false;
  watcherState.nextCheckAt = null;
  persistState();
}
