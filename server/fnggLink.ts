import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { getFortniteGgItemsMap, LEGACY_ID_ALIASES } from './fortniteAssets.ts';
import { buildVaultAthenaProfile, getCosmeticIndex, isFortniteGgExportableCosmetic } from './lockerChecker.ts';
import { getVault } from './vaultStore.ts';
import { loadAccountsVault } from './lockerCheckerV2.ts';
import { isExclusivityRemovedTemplate } from './exclusivityRules.ts';
import { BUILT_IN_EMOTE_OWNERS } from './builtInEmotes.ts';

/**
 * Built-in Fortnite.gg locker link exporter for the web portal.
 *
 * The Rust backend has its own exporter. This module mirrors it so the portal
 * and its built-in local backend runtime can still build a link when the
 * ProjectR-Backend binary is not running.
 *
 * Payload format (same as the Rust exporter):
 * `{created},vb={total},al={accountLevel},lw={wins},bl={bookLevel},nm={name},{delta item ids}`
 * compressed with raw DEFLATE and encoded as URL-safe Base64 without padding.
 */

export const ATHENA_CREATED_MILESTONE_ISO = '2017-09-12T00:00:00.000Z';
export const FORTNITE_GG_LOCKER_URL_PREFIX = 'https://fortnite.gg/my-locker?items=';
const ACTIVE_ACCOUNT_ALIASES = new Set([
  'current',
  'projectr_offline_account',
  'projectr_offlineuser',
  'projectruser',
]);

/**
 * `athena` cosmetic template prefixes that Fortnite.gg can import.
 * Every `athena` item is looked up in the Fortnite.gg map regardless of prefix;
 * this list is used for `grantedItems` filtering and documentation.
 */
export const ATHENA_EXPORT_PREFIXES: readonly string[] = [
  'AthenaCharacter',
  'AthenaBackpack',
  'AthenaPickaxe',
  'AthenaGlider',
  'AthenaDance',
  'AthenaItemWrap',
  'AthenaSkyDiveContrail',
  'AthenaLoadingScreen',
  'AthenaMusicPack',
  'AthenaEmoji',
  'AthenaSpray',
  'AthenaToy',
  'AthenaShoes',
  'AthenaPetCarrier',
  'CosmeticShoes',
  'CosmeticCompanion',
  'BannerToken',
  'JunoOutfitStyle',
  'JunoBuildingProp',
  'JunoBuildingSet',
  'BeanOutfit',
  'VehicleCosmetics_Skin',
  'VehicleCosmetics_Wheel',
  'VehicleCosmetics_Body',
  'VehicleCosmetics_Booster',
  'VehicleCosmetics_DriftTrail',
  'SparksSong',
  'SparksGuitar',
  'SparksBass',
  'SparksDrum',
  'SparksKeyboard',
  'SparksMic',
  'SparksAura',
];

const COMMON_CORE_TOKEN_PREFIXES: readonly string[] = [
  'HomebaseBannerIcon',
  'HomebaseBannerColor',
  'CardPack',
  'Token',
  'Entitlement',
];

/**
 * Unused colour-variant "The Umbrella" test gliders (Ranker bronze/silver/gold/platinum).
 * They are not real released cosmetics, so they are left out of Fortnite.gg exports.
 */
const EXCLUDED_FNGG_BARE_IDS = new Set([
  'umbrella_bronze',
  'umbrella_silver',
  'umbrella_gold',
  'umbrella_platinum',
]);

/**
 * Save the World "Search for Survivors" creator banners (2017).
 * A player chose one commander and got only that commander's banner.
 * Drop the other creator banners and keep only Unreal Engine
 * (`InfluencerBanner38`) and Robo Ready (`OtherBanner59`).
 */
const KEPT_STW_COMMANDER_BANNERS = new Set(['influencerbanner38', 'otherbanner59']);

export function isExcludedFnggTemplate(templateId: string): boolean {
  const bare = (templateId.split(':').pop() || '').trim().toLowerCase();
  if (EXCLUDED_FNGG_BARE_IDS.has(bare)) return true;
  return /^influencerbanner\d+$/.test(bare) && !KEPT_STW_COMMANDER_BANNERS.has(bare);
}

interface FnggUnreleasedData {
  itemIds?: string[];
  bundleKeys?: string[];
}

let fnggUnreleasedCache: {
  mtimeMs: number;
  itemIds: Set<string>;
  bundleKeys: Set<string>;
} | null = null;

/** Clear the in-memory `fngg_unreleased.json` cache after auto-graduation updates it. */
export function invalidateFnggUnreleasedCache(): void {
  fnggUnreleasedCache = null;
}

/**
 * Swept unreleased catalog ids and bundle keys from `data/fngg_unreleased.json`.
 * The list combines Fortnite.gg's unreleased (leaks) list, the Osirion upcoming
 * API, the fnbr.co upcoming list and a release-date cross-check.
 */
export function getFnggUnreleasedSets(): { itemIds: Set<string>; bundleKeys: Set<string> } {
  const filePath = path.resolve('data', 'fngg_unreleased.json');
  try {
    const stat = fs.statSync(filePath);
    if (fnggUnreleasedCache && fnggUnreleasedCache.mtimeMs === stat.mtimeMs) {
      return {
        itemIds: fnggUnreleasedCache.itemIds,
        bundleKeys: fnggUnreleasedCache.bundleKeys,
      };
    }
    const itemIds = new Set<string>();
    const bundleKeys = new Set<string>();
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as FnggUnreleasedData;
    for (const id of raw.itemIds || []) itemIds.add(String(id).trim().toLowerCase());
    for (const key of raw.bundleKeys || []) bundleKeys.add(String(key).trim().toLowerCase());
    fnggUnreleasedCache = { mtimeMs: stat.mtimeMs, itemIds, bundleKeys };
    return { itemIds, bundleKeys };
  } catch {
    // Missing list: fall back to metadata release flags only.
    return { itemIds: new Set<string>(), bundleKeys: new Set<string>() };
  }
}

export function isFnggUnreleasedItemId(id: string): boolean {
  return getFnggUnreleasedSets().itemIds.has(id.trim().toLowerCase());
}

export function isFnggUnreleasedBundleKey(key: string): boolean {
  return getFnggUnreleasedSets().bundleKeys.has(key.trim().toLowerCase());
}

/**
 * Real cosmetic item keys that happen to contain "pack" (for example
 * `character_pinetrimpack` = MrSavage outfit, `backpack_zoneolive_pack` =
 * Legolas' Quiver). They are items, not bundles.
 */
const FNGG_ITEM_PACK_PREFIXES: readonly string[] = [
  'backpack_', 'banner_', 'character_', 'pickaxe_', 'spray_', 'loadingscreen_',
  'wrap_', 'emoticon_', 'companion_', 'eid_', 'sid_', 'shoes_', 'glider_',
  'trails_', 'bid_', 'cid_', 'vehicle', 'carskin_', 'wheel_', 'sparks_',
  'musicpack_', 'lsid_', 'jido_', 'bean_', 'bannertoken_', 'petcarrier_', 'petid_',
];

/**
 * Released Fortnite.gg bundle keys whose map key does not contain "bundle" or
 * "pack" (older Locker Bundles, Jam Bundles and trail bundles). Verified
 * against Fortnite.gg's released catalog; none are in the Leaks list.
 */
const EXTRA_RELEASED_FNGG_BUNDLE_KEYS = new Set([
  'drifttrail_standard_aurora',
  'drifttrail_standard_classic',
  'sid_placeholder_x',
  'sid_placeholder_9',
  'sid_placeholder_6',
  'twentytwo',
  'architect_punkdevilsummer_two',
  'soccergirl',
  'soccerdude',
  'orbitteal',
  'nightcapsule',
  'hitman',
  'logarithm',
  'architect_fancycandy',
  'lateral',
  'architect_streetfashionholiday',
  'male_golf',
  'pliantgear',
  'dojo',
  'foray',
  'bluecheese',
  'architect_femalescrapyard',
  'fortniteclassics',
  'b_cid_424_athena_commando_m_vigilante',
]);

/**
 * Fortnite.gg recognizes bundles/packs as a separate locker category. In its
 * item map, bundle keys contain "bundle" (`darkminionbundle`, `_bundle`,
 * `bundle_*`), start with `pack_` or end with `pack` (`galaxypack`,
 * `*leveluppack`), while LEGO building props (`jbpid_*`) and items listed in
 * `FNGG_ITEM_PACK_PREFIXES` are normal cosmetics.
 */
export function isFortniteGgBundleKey(rawKey: string): boolean {
  const key = rawKey.trim().toLowerCase();
  if (!key || key.startsWith('jbpid_')) return false;
  if (EXTRA_RELEASED_FNGG_BUNDLE_KEYS.has(key)) return true;
  const looksLikeBundle =
    key.includes('bundle') || key.startsWith('pack_') || key.endsWith('pack');
  if (!looksLikeBundle) return false;
  if (key.endsWith('pack') && FNGG_ITEM_PACK_PREFIXES.some((prefix) => key.startsWith(prefix))) {
    return false;
  }
  return true;
}

const EXTRA_FNGG_ALIASES: Record<string, string> = {
  ...LEGACY_ID_ALIASES,
  cid_017_athena_commando_m_aerialassault: 'cid_017_athena_commando_m',
  glider_founder_umbrella: 'founderumbrella',
  umbrella_founders: 'founderumbrella',
};

export interface FnggLockerLinkResult {
  ok: true;
  accountId: string;
  displayName: string;
  url: string;
  created: string;
  vbucks: number;
  accountLevel: number;
  lifetimeWins: number;
  bookLevel: number;
  exportedCount: number;
  bundleCount: number;
  unmappedCount: number;
  customCount: number;
  totalOwned: number;
}

export type FnggLinkOutcome =
  | { status: 200; body: FnggLockerLinkResult }
  | { status: 400 | 404 | 500 | 503; body: { ok: false; error: string } };

/** Compress with raw DEFLATE (no zlib header) and encode as URL-safe Base64 without padding. */
export function encodeFnggPayload(payload: string): string {
  return zlib.deflateRawSync(Buffer.from(payload, 'utf8')).toString('base64url');
}

/** Reverse of `encodeFnggPayload`. */
export function decodeFnggPayload(encoded: string): string {
  return zlib.inflateRawSync(Buffer.from(encoded.trim(), 'base64url')).toString('utf8');
}

function sanitizeNameToken(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^A-Za-z0-9_.-]/g, '_')
    .slice(0, 32);
  return cleaned.replace(/^_+|_+$/g, '') ? cleaned : 'ProjectRUser';
}

function parseNumericId(raw: string | undefined): number | null {
  if (!raw) return null;
  const clean = raw.trim();
  if (!/^\d+$/.test(clean)) return null;
  const value = Number(clean);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function lookupFnggItemId(map: Map<string, string>, templateId: string): number | null {
  const bare = (templateId.split(':').pop() || '').trim().toLowerCase();
  if (!bare) return null;
  const direct = parseNumericId(map.get(bare));
  if (direct !== null) return direct;
  // LEGO outfit styles (`JunoOutfitStyle:JIDO_...`) use Fortnite.gg keys
  // without the `jido_` / `jid_` prefix (for example `character_accentwall`).
  for (const prefix of ['jido_', 'jid_']) {
    if (bare.startsWith(prefix)) {
      const stripped = parseNumericId(map.get(bare.slice(prefix.length)));
      if (stripped !== null) return stripped;
    }
  }
  const alias = EXTRA_FNGG_ALIASES[bare];
  if (alias) return parseNumericId(map.get(alias));
  return null;
}

async function loadItemMap(): Promise<Map<string, string>> {
  let map = new Map<string, string>();
  try {
    map = await getFortniteGgItemsMap(false);
  } catch {
    map = new Map();
  }
  if (map.size < 100) {
    // Fallback to the cache written by the Rust backend (same 24h cache file).
    try {
      const raw = JSON.parse(
        fs.readFileSync(path.resolve('data', 'cache', 'fngg_items.json'), 'utf8'),
      ) as Record<string, unknown>;
      for (const [key, value] of Object.entries(raw)) {
        const cleanKey = key.trim().toLowerCase();
        const numeric = parseNumericId(String(value ?? ''));
        if (cleanKey && numeric !== null) map.set(cleanKey, String(numeric));
      }
    } catch {
      // Offline with no item cache: the link still carries account metadata.
    }
  }
  // Fortnite.gg lists Save the World Mood under 22650. The live map contains
  // two case-variant keys with different IDs; keep the catalog ID that the
  // Fortnite.gg page actually recognizes.
  map.set('emoticon_stw_f2p', '22650');
  return map;
}

export async function buildFnggLinkForAccount(requestedAccountId: string): Promise<FnggLinkOutcome> {
  const vault = getVault();
  const accountsVault = loadAccountsVault();
  const requested = requestedAccountId.trim();
  const reqLower = requested.toLowerCase();
  const activeAccount =
    accountsVault.accounts.find((a) => a.accountId === accountsVault.activeAccountId) ||
    accountsVault.accounts[0];
  const isActiveAlias = !requested || ACTIVE_ACCOUNT_ALIASES.has(reqLower);
  const matchedAcct = isActiveAlias
    ? activeAccount
    : accountsVault.accounts.find(
        (a) =>
          a.accountId.toLowerCase() === reqLower ||
          a.displayName.trim().toLowerCase() === reqLower ||
          a.label.trim().toLowerCase() === reqLower,
      );

  const matchesLocal =
    isActiveAlias ||
    Boolean(matchedAcct) ||
    requested === vault.accountId ||
    reqLower === vault.displayName.trim().toLowerCase();
  if (!matchesLocal) {
    return {
      status: 404,
      body: { ok: false, error: `Account ${requested.slice(0, 64)} is not stored on this portal.` },
    };
  }

  const targetAccountId = matchedAcct?.accountId || vault.accountId;
  const targetDisplayName = matchedAcct?.displayName || vault.displayName;

  const index = await getCosmeticIndex(false);
  const built = buildVaultAthenaProfile(index, {
    accountId: targetAccountId,
    displayName: targetDisplayName,
    extraTemplateIds: matchedAcct?.epicSyncedTemplateIds,
  });
  const profileChanges = (
    built.profile as {
      profileChanges?: Array<{ profile?: { items?: Record<string, { templateId?: string }> } }>;
    }
  ).profileChanges;
  const athenaItems = Object.values(profileChanges?.[0]?.profile?.items || {});

  const map = await loadItemMap();
  const exportedIds = new Set<number>();
  const seenTemplates = new Set<string>();
  let unmapped = 0;
  let totalOwned = 0;

  const consider = (templateId: string, fromGrantedItems: boolean) => {
    const prefix = templateId.split(':')[0] || '';
    if (!prefix || !templateId.includes(':')) return;
    // The locker container is not a cosmetic item.
    if (prefix === 'CosmeticLocker') return;
    if (isExclusivityRemovedTemplate(templateId)) return;
    if (isExcludedFnggTemplate(templateId)) return;
    // `athena` holds every cosmetic category (outfits, LEGO styles/builds,
    // racing, festival, banners, companions, kicks, ...). Export all of them.
    if (fromGrantedItems) {
      const isExtra =
        ATHENA_EXPORT_PREFIXES.includes(prefix) ||
        COMMON_CORE_TOKEN_PREFIXES.includes(prefix) ||
        templateId.toLowerCase().includes('founder');
      if (!isExtra) return;
    }
    const key = templateId.toLowerCase();
    if (seenTemplates.has(key)) return;
    seenTemplates.add(key);
    totalOwned += 1;
    // Fortnite.gg shows every officially released item, except TBD/placeholder entries.
    const bare = (templateId.split(':').pop() || '').trim().toLowerCase();
    const meta = index.itemsById[bare];
    if (!meta || !isFortniteGgExportableCosmetic(meta)) return;
    if (isFnggUnreleasedItemId(meta.id)) return;
    const numericId = lookupFnggItemId(map, templateId);
    if (numericId !== null) exportedIds.add(numericId);
    else unmapped += 1;
  };

  for (const item of athenaItems) {
    if (typeof item.templateId === 'string' && item.templateId) consider(item.templateId, false);
  }
  for (const item of vault.grantedItems) {
    if (typeof item.templateId === 'string' && item.templateId) consider(item.templateId, true);
  }
  // Built-in (ParentAttached) emotes stay hidden in the locker profile, but
  // Fortnite.gg lists them as separate collectible items. Add every released
  // built-in emote back to the export.
  for (const emoteId of Object.keys(BUILT_IN_EMOTE_OWNERS)) {
    const meta = index.itemsById[emoteId] || index.itemsById[emoteId.toLowerCase()];
    if (!meta?.templateId) continue;
    if (!isFortniteGgExportableCosmetic(meta) || isFnggUnreleasedItemId(meta.id)) continue;
    consider(meta.templateId, false);
  }

  const itemCount = exportedIds.size;

  // Add every bundle/pack that Fortnite.gg supports (its map keys); `exportedIds`
  // already holds the owned cosmetics, so an overlapping id is not counted twice.
  let bundleCount = 0;
  for (const [key, value] of map) {
    if (!isFortniteGgBundleKey(key) || isFnggUnreleasedBundleKey(key)) continue;
    const numericId = parseNumericId(value);
    if (numericId === null || exportedIds.has(numericId)) continue;
    exportedIds.add(numericId);
    bundleCount += 1;
  }

  const unlockAll = vault.progressionMode === 'unlock_all';
  const bookLevel = Math.max(
    1,
    Math.trunc(unlockAll ? Math.max(1000, vault.battlePassLevel) : vault.battlePassLevel),
  );
  const accountLevel = bookLevel;
  const lifetimeWins = Math.max(0, Math.trunc(vault.stats?.wins ?? 0));
  const vbucks = Math.trunc(vault.vbucks);
  const created = ATHENA_CREATED_MILESTONE_ISO;
  const sortedIds = [...exportedIds].sort((a, b) => a - b);

  const tokens: string[] = [
    created,
    `vb=${vbucks}`,
    `al=${accountLevel}`,
    `lw=${lifetimeWins}`,
    `bl=${bookLevel}`,
    `nm=${sanitizeNameToken(targetDisplayName)}`,
  ];
  let previous = 0;
  sortedIds.forEach((id, idx) => {
    tokens.push(String(idx === 0 ? id : id - previous));
    previous = id;
  });

  const encoded = encodeFnggPayload(tokens.join(','));
  return {
    status: 200,
    body: {
      ok: true,
      accountId: targetAccountId,
      displayName: targetDisplayName,
      url: `${FORTNITE_GG_LOCKER_URL_PREFIX}${encoded}`,
      created,
      vbucks,
      accountLevel,
      lifetimeWins,
      bookLevel,
      exportedCount: itemCount,
      bundleCount,
      unmappedCount: unmapped,
      customCount: unmapped,
      totalOwned,
    },
  };
}
