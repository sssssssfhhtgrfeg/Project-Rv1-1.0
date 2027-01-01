import fs from 'node:fs';
import path from 'node:path';
import sharp, { type OverlayOptions } from 'sharp';
import { getVault, getVaultArchivedSet, getVaultFavoriteSet } from './vaultStore.ts';
import { buildFallbackMeta } from './lockerChecker.ts';
import { evaluatePurgeCandidate } from './releasePurge.ts';
import {
  isGreenEmPlaceholderIconBuffer,
  isPhPlaceholderEntry,
  isPinkPlaceholderIconBuffer,
} from './phIconDetector.ts';
import { getVerifiedReleasedStwCatalog, type StwMaxEntry } from './stwCrossEraMax.ts';
import { getMyLockerItemKeys, isInMyLocker } from './myLockerAllowlist.ts';

export type LosslessGroup = 'locker' | 'stw';

export type LockerCategoryKey =
  | 'outfits'
  | 'back_blings'
  | 'pickaxes'
  | 'gliders'
  | 'contrails'
  | 'emotes'
  | 'sprays'
  | 'emoticons'
  | 'toys'
  | 'wraps'
  | 'lobby_music'
  | 'loading_screens'
  | 'kicks'
  | 'sidekicks'
  | 'auras'
  | 'jam_tracks'
  | 'instruments'
  | 'vehicles'
  | 'lego'
  | 'fall_guys'
  | 'banners'
  | 'other_locker';

export type StwCategoryKey =
  | 'stw_heroes'
  | 'stw_lead_survivors'
  | 'stw_survivors'
  | 'stw_defenders'
  | 'stw_ranged'
  | 'stw_melee'
  | 'stw_traps'
  | 'stw_resources_llamas'
  | 'other_stw';

export type AllCategoryKey = LockerCategoryKey | StwCategoryKey;
export type OwnershipState = 'OWNED' | 'SLOTTED' | 'OWNED_AND_SLOTTED' | 'MISSING';
export type OwnershipFilter = 'all' | 'owned' | 'slotted' | 'missing' | 'exclusives' | 'favorites' | 'archived';

export interface CategoryMeta {
  key: AllCategoryKey;
  group: LosslessGroup;
  label: string;
  shortLabel: string;
  icon: string;
  order: number;
}

export const ALL_28_CATEGORIES: CategoryMeta[] = [
  // 22 Locker Types
  { key: 'outfits', group: 'locker', label: 'Outfits', shortLabel: 'Outfits', icon: 'shirt', order: 1 },
  { key: 'back_blings', group: 'locker', label: 'Back Blings', shortLabel: 'Back Blings', icon: 'backpack', order: 2 },
  { key: 'pickaxes', group: 'locker', label: 'Pickaxes', shortLabel: 'Pickaxes', icon: 'pickaxe', order: 3 },
  { key: 'gliders', group: 'locker', label: 'Gliders', shortLabel: 'Gliders', icon: 'wind', order: 4 },
  { key: 'contrails', group: 'locker', label: 'Contrails', shortLabel: 'Contrails', icon: 'sparkles', order: 5 },
  { key: 'emotes', group: 'locker', label: 'Emotes & Dances', shortLabel: 'Emotes', icon: 'smile', order: 6 },
  { key: 'sprays', group: 'locker', label: 'Sprays', shortLabel: 'Sprays', icon: 'spray', order: 7 },
  { key: 'emoticons', group: 'locker', label: 'Emoticons', shortLabel: 'Emoticons', icon: 'heart', order: 8 },
  { key: 'toys', group: 'locker', label: 'Toys', shortLabel: 'Toys', icon: 'gamepad', order: 9 },
  { key: 'wraps', group: 'locker', label: 'Wraps', shortLabel: 'Wraps', icon: 'palette', order: 10 },
  { key: 'lobby_music', group: 'locker', label: 'Lobby Music', shortLabel: 'Music', icon: 'music', order: 11 },
  { key: 'loading_screens', group: 'locker', label: 'Loading Screens', shortLabel: 'Screens', icon: 'image', order: 12 },
  { key: 'kicks', group: 'locker', label: 'Kicks', shortLabel: 'Kicks', icon: 'footprints', order: 13 },
  { key: 'sidekicks', group: 'locker', label: 'Sidekicks & Pets', shortLabel: 'Sidekicks', icon: 'heart', order: 14 },
  { key: 'auras', group: 'locker', label: 'Festival Auras', shortLabel: 'Auras', icon: 'sparkles', order: 15 },
  { key: 'jam_tracks', group: 'locker', label: 'Jam Tracks', shortLabel: 'Jam Tracks', icon: 'disc', order: 16 },
  { key: 'instruments', group: 'locker', label: 'Instruments', shortLabel: 'Instruments', icon: 'guitar', order: 17 },
  { key: 'vehicles', group: 'locker', label: 'Cars & Vehicles', shortLabel: 'Vehicles', icon: 'car', order: 18 },
  { key: 'lego', group: 'locker', label: 'LEGO Kits & Decor', shortLabel: 'LEGO', icon: 'blocks', order: 19 },
  { key: 'fall_guys', group: 'locker', label: 'Fall Guys Beans', shortLabel: 'Fall Guys', icon: 'gamepad', order: 20 },
  { key: 'banners', group: 'locker', label: 'Banners & Colors', shortLabel: 'Banners', icon: 'flag', order: 21 },
  { key: 'other_locker', group: 'locker', label: 'Other Locker Items', shortLabel: 'Other', icon: 'layers', order: 22 },
  // 9 STW Types
  { key: 'stw_heroes', group: 'stw', label: 'STW Heroes', shortLabel: 'Heroes', icon: 'shield', order: 23 },
  { key: 'stw_lead_survivors', group: 'stw', label: 'Lead Survivors', shortLabel: 'Leads', icon: 'crown', order: 24 },
  { key: 'stw_survivors', group: 'stw', label: 'Survivors', shortLabel: 'Survivors', icon: 'users', order: 25 },
  { key: 'stw_defenders', group: 'stw', label: 'Defenders', shortLabel: 'Defenders', icon: 'crosshair', order: 26 },
  { key: 'stw_ranged', group: 'stw', label: 'Ranged Schematics', shortLabel: 'Ranged', icon: 'zap', order: 27 },
  { key: 'stw_melee', group: 'stw', label: 'Melee Schematics', shortLabel: 'Melee', icon: 'sword', order: 28 },
  { key: 'stw_traps', group: 'stw', label: 'Trap Schematics', shortLabel: 'Traps', icon: 'grid', order: 29 },
  { key: 'stw_resources_llamas', group: 'stw', label: 'Resources & Llamas', shortLabel: 'Resources', icon: 'package', order: 30 },
  { key: 'other_stw', group: 'stw', label: 'Other STW Items', shortLabel: 'Other STW', icon: 'archive', order: 31 },
];

export interface CheckerItemRecord {
  id: string;
  template_id: string;
  normalized_asset_id: string;
  name: string;
  category: AllCategoryKey;
  group: LosslessGroup;
  profile_source: 'athena' | 'common_core' | 'campaign' | 'collection_book_people0' | 'collection_book_schematics0';
  ownership_state: OwnershipState;
  rarity: string;
  series: string | null;
  season_introduced: string;
  icon_url: string | null;
  is_exclusive_or_og: boolean;
  exclusive_reason: string | null;
  power_level: number | null;
  supercharger_level: number;
  hero_class: string | null;
  commander_perk: string | null;
  standard_perk: string | null;
  perks: string[];
  quantity: number;
  is_favorite?: boolean;
  is_archived?: boolean;
}

export interface CategorySummaryRow {
  key: AllCategoryKey;
  group: LosslessGroup;
  label: string;
  shortLabel: string;
  icon: string;
  owned: number;
  slotted: number;
  total: number;
  percent: number;
  thumbnails: Array<{ id: string; name: string; icon_url: string | null; rarity: string }>;
}

export interface CheckerApiResponse {
  account_id: string;
  display_name: string;
  generated_at: string;
  account_level: number;
  vbucks: number;
  founder_status: string;
  stw_stats: {
    power_level: number;
    commander_level: number;
    collection_book_level: number;
    ventures_level: number;
    founder_status: string;
    mythic_leads: number;
    trap_durability_pct: number;
  };
  totals: {
    locker_owned: number;
    locker_total: number;
    stw_owned: number;
    stw_total: number;
    overall_owned: number;
    overall_total: number;
    exclusives_owned: number;
    overall_percent: number;
  };
  lossless_check: {
    sum_category_owned: number;
    total_unique_owned: number;
    verified: boolean;
  };
  summary: CategorySummaryRow[];
  pagination: {
    page: number;
    page_size: number;
    total_items: number;
    total_pages: number;
  };
  items: CheckerItemRecord[];
}

const META_INDEX_FILE = path.resolve(process.cwd(), 'cache', 'cosmetics', 'metadata_index.json');
const ICONS_DIR = path.resolve(process.cwd(), 'cache', 'cosmetics', 'icons');
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Strip STW evolution/tier suffixes (`_SR_Ore_T05`, `_VR_Crystal_T04`, `_C_T01`, etc.). */
export function normalizeStwAssetId(rawTemplateId: string): string {
  const bare = rawTemplateId.includes(':') ? rawTemplateId.split(':')[1] : rawTemplateId;
  return bare
    .replace(/_(sr|vr|r|uc|c)_(ore|crystal)_t0?[1-6]$/i, '')
    .replace(/_(ore|crystal)_t0?[1-6]$/i, '')
    .replace(/_(sr|vr|r|uc|c)_t0?[1-6]$/i, '')
    .replace(/_t0?[1-6]$/i, '');
}

/** Lossless category classifier for `athena` and `common_core` templates. */
export function classifyLockerTemplate(
  templateId: string,
  backendType = '',
  gameplayTags: string[] = [],
  categoryHint = '',
): LockerCategoryKey {
  const prefix = (templateId.split(':')[0] || backendType || '').toLowerCase();
  const bt = backendType.toLowerCase();
  const cat = categoryHint.toLowerCase();
  const tagsL = gameplayTags.map((t) => t.toLowerCase());

  if (prefix === 'athenacharacter' || bt === 'athenacharacter') return 'outfits';
  if (
    prefix === 'cosmeticcompanion' ||
    prefix === 'athenapet' ||
    prefix === 'athenapetcarrier' ||
    bt === 'cosmeticcompanion' ||
    bt === 'athenapet' ||
    bt === 'athenapetcarrier' ||
    cat === 'sidekicks'
  ) {
    return 'sidekicks';
  }
  if (prefix === 'athenabackpack' || bt === 'athenabackpack') return 'back_blings';
  if (prefix === 'athenapickaxe' || bt === 'athenapickaxe') return 'pickaxes';
  if (prefix === 'athenaglider' || bt === 'athenaglider') return 'gliders';
  if (prefix === 'athenaskydivecontrail' || bt === 'athenaskydivecontrail') return 'contrails';

  if (prefix === 'athenaemoji' || bt === 'athenaemoji' || cat === 'emoticons' || tagsL.some((t) => t.includes('emotetype.emoji'))) return 'emoticons';
  if (prefix === 'athenaspray' || bt === 'athenaspray' || cat === 'sprays' || tagsL.some((t) => t.includes('emotetype.spray'))) return 'sprays';
  if (prefix === 'athenatoy' || bt === 'athenatoy' || cat === 'toys' || tagsL.some((t) => t.includes('emotetype.toy'))) return 'toys';
  if (prefix === 'athenadance' || bt === 'athenadance') return 'emotes';

  if (prefix === 'athenaitemwrap' || bt === 'athenaitemwrap') return 'wraps';
  if (prefix === 'athenamusicpack' || bt === 'athenamusicpack') return 'lobby_music';
  if (prefix === 'athenaloadingscreen' || bt === 'athenaloadingscreen') return 'loading_screens';
  if (prefix === 'athenashoes' || prefix === 'cosmeticshoes' || bt.includes('shoes')) return 'kicks';
  if (prefix === 'sparksaura' || bt === 'sparksaura' || cat === 'auras') return 'auras';
  if (prefix === 'sparkssong' || bt === 'sparkssong') return 'jam_tracks';
  if (
    ['sparksguitar', 'sparksbass', 'sparksdrums', 'sparksmic', 'sparkskeyboard', 'sparksinstrument'].includes(prefix) ||
    (bt.startsWith('sparks') && bt !== 'sparksaura' && bt !== 'sparkssong')
  ) {
    return 'instruments';
  }
  if (prefix.startsWith('vehiclecosmetics') || bt.startsWith('vehiclecosmetics') || bt.startsWith('delmar')) return 'vehicles';
  if (prefix.startsWith('juno_') || prefix.startsWith('juno') || bt.startsWith('juno') || bt === 'buildingset' || bt === 'decorbundle') return 'lego';
  if (prefix === 'beanoutfit' || bt === 'beanoutfit' || prefix.startsWith('bean_') || bt.startsWith('bean') || cat === 'fall guys') return 'fall_guys';
  if (prefix === 'bannertoken' || bt === 'bannertoken' || prefix.startsWith('homebasebanner') || bt.includes('banner')) return 'banners';
  return 'other_locker';
}

/** Lossless 9-category classifier for `campaign` and `collection_book_*` templates. */
export function classifyStwTemplate(
  templateId: string,
  itemTypeHint?: string,
  isManager?: boolean,
): StwCategoryKey {
  const prefix = (templateId.split(':')[0] || '').toLowerCase();
  const bare = (templateId.split(':')[1] || templateId).toLowerCase();
  if (prefix === 'hero' || prefix === 'teamperk' || itemTypeHint === 'hero' || itemTypeHint === 'team_perk') {
    return 'stw_heroes';
  }
  if (prefix === 'worker' || itemTypeHint === 'lead_survivor' || itemTypeHint === 'survivor') {
    if (isManager || itemTypeHint === 'lead_survivor' || bare.startsWith('manager')) {
      return 'stw_lead_survivors';
    }
    return 'stw_survivors';
  }
  if (prefix === 'defender' || itemTypeHint === 'defender') return 'stw_defenders';
  if (prefix === 'schematic' || itemTypeHint === 'ranged_weapon' || itemTypeHint === 'melee_weapon' || itemTypeHint === 'trap') {
    if (itemTypeHint === 'trap' || bare.includes('_trap_') || bare.startsWith('tid_')) return 'stw_traps';
    if (itemTypeHint === 'melee_weapon' || /sword|axe|scythe|spear|hardware|club|blunt|edged|piercing/i.test(bare)) return 'stw_melee';
    return 'stw_ranged';
  }
  if (
    ['accountresource', 'cardpack', 'ingredient', 'weapon', 'trap', 'gadget', 'ammo', 'personalvehicle'].includes(prefix) ||
    ['gadget', 'ingredient', 'resource', 'ammo', 'llama'].includes(itemTypeHint || '')
  ) {
    return 'stw_resources_llamas';
  }
  return 'other_stw';
}

function inferHeroClass(tid: string): string | null {
  const l = tid.toLowerCase();
  if (l.includes('constructor')) return 'Constructor';
  if (l.includes('ninja')) return 'Ninja';
  if (l.includes('outlander')) return 'Outlander';
  if (l.includes('commando') || l.includes('soldier')) return 'Soldier';
  return null;
}

const STW_EXTRA_RESOURCES: Array<{ tid: string; name: string; rarity: string; qty: number; iconUrl: string }> = [
  { tid: 'AccountResource:reagent_c_t01', name: 'Pure Drop of Rain', rarity: 'rare', qty: 24500, iconUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Items-Reagent-C-T01.png' },
  { tid: 'AccountResource:reagent_c_t02', name: 'Lightning in a Bottle', rarity: 'epic', qty: 18200, iconUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Items-Reagent-C-T02.png' },
  { tid: 'AccountResource:reagent_c_t03', name: 'Eye of the Storm', rarity: 'legendary', qty: 12400, iconUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Items-Reagent-C-T03.png' },
  { tid: 'AccountResource:reagent_c_t04', name: 'Storm Shard', rarity: 'mythic', qty: 9800, iconUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Items-Reagent-C-T04.png' },
  { tid: 'AccountResource:reagent_alteration_upgrade_sr', name: 'Legendary PERK-UP!', rarity: 'legendary', qty: 42000, iconUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Items-WeaponPerkup-Legendary.png' },
  { tid: 'AccountResource:reagent_alteration_upgrade_vr', name: 'Epic PERK-UP!', rarity: 'epic', qty: 38000, iconUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Items-WeaponPerkup-Epic.png' },
  { tid: 'AccountResource:voucher_herobuyback', name: 'Hero Recruitment Voucher', rarity: 'mythic', qty: 12, iconUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Items-Currency-HeroRecruitmentVoucher.png' },
  { tid: 'AccountResource:voucher_item_buyback', name: 'Weapon Research Voucher', rarity: 'mythic', qty: 12, iconUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Items-Currency-WeaponVoucher.png' },
  { tid: 'Ingredient:ingredient_crystal_sunbeam', name: 'Sunbeam Crystal', rarity: 'legendary', qty: 999, iconUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Icon-S-Loot-Crystal-Red.png' },
  { tid: 'Ingredient:ingredient_ore_brightcore', name: 'Brightcore Ore', rarity: 'legendary', qty: 999, iconUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Icon-S-Loot-Metal-Brightcore.png' },
  { tid: 'Ingredient:ingredient_mechanical_parts_t05', name: 'Efficient Mechanical Parts', rarity: 'legendary', qty: 999, iconUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Icon-Items-MechanicalParts-05.png' },
  { tid: 'CardPack:cardpack_event_founders', name: "Founder's Llama", rarity: 'legendary', qty: 6, iconUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/PinataFoundersPack.png' },
];

interface CachedMetaEntry {
  id: string;
  templateId: string;
  name: string;
  backendType: string;
  category: string;
  rarity: string;
  series: string | null;
  iconUrl: string | null;
  seasonNum: number;
  introductionText: string;
  priceVbucks: number;
  exclusive: boolean;
  ogReason: string | null;
  isReleased: boolean;
}

let cachedAllItems: { at: number; signature: string; records: CheckerItemRecord[] } | null = null;

function buildAllRecordsForAccount(): CheckerItemRecord[] {
  const vault = getVault();
  const isUnlockAll = vault.progressionMode === 'unlock_all';
  const lockerKeys = isUnlockAll ? getMyLockerItemKeys() : null;
  const ownedTemplateSet = new Set(vault.grantedItems.map((i) => i.templateId.toLowerCase()));
  const stwSnap = vault.stwCrossEraSnapshot;

  const uniqueRecords = new Map<string, CheckerItemRecord>();

  // 1. Ingest `athena` + `common_core` from cached released index
  if (fs.existsSync(META_INDEX_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(META_INDEX_FILE, 'utf8')) as {
        itemsById?: Record<string, CachedMetaEntry>;
      };
      for (const m of Object.values(parsed.itemsById || {})) {
        if (!m?.isReleased) continue;
        if (isPhPlaceholderEntry(m)) continue;
        const dec = evaluatePurgeCandidate({
          id: m.id,
          templateId: m.templateId,
          name: m.name,
          backendType: m.backendType,
          iconUrl: m.iconUrl,
          hasIntroduction: Boolean(m.introductionText),
          hasShopHistory: m.priceVbucks != null,
          hasPublicProvenanceTag: Boolean(m.exclusive),
          requireIcon: true,
          requireProvenance: true,
          categoryHint: 'br',
        });
        if (dec.purged) continue;

        const key = m.templateId.toLowerCase();
        if (uniqueRecords.has(key)) continue;

        const category = classifyLockerTemplate(m.templateId, m.backendType, [], m.category);
        const profileSource: CheckerItemRecord['profile_source'] =
          category === 'banners' ? 'common_core' : 'athena';
        const owned =
          (isUnlockAll && (!lockerKeys || isInMyLocker(lockerKeys, m.templateId))) || ownedTemplateSet.has(key);

        uniqueRecords.set(key, {
          id: m.id,
          template_id: m.templateId,
          normalized_asset_id: m.id,
          name: m.name,
          category,
          group: 'locker',
          profile_source: profileSource,
          ownership_state: owned ? 'OWNED' : 'MISSING',
          rarity: (m.rarity || 'common').toLowerCase(),
          series: m.series || null,
          season_introduced: m.introductionText || `Season ${m.seasonNum || 1}`,
          icon_url: m.iconUrl || null,
          is_exclusive_or_og: Boolean(m.exclusive),
          exclusive_reason: m.ogReason || null,
          power_level: null,
          supercharger_level: 0,
          hero_class: null,
          commander_perk: null,
          standard_perk: null,
          perks: [],
          quantity: 1,
        });
      }
    } catch {
      // Fallback below if cache unreadable
    }
  }

  // Fallback locker items if metadata_index unavailable
  if (uniqueRecords.size === 0) {
    for (const it of vault.grantedItems) {
      const key = it.templateId.toLowerCase();
      const cat = classifyLockerTemplate(it.templateId, '', [], it.category);
      uniqueRecords.set(key, {
        id: it.templateId.split(':')[1] || it.templateId,
        template_id: it.templateId,
        normalized_asset_id: it.templateId.split(':')[1] || it.templateId,
        name: it.name,
        category: cat,
        group: 'locker',
        profile_source: cat === 'banners' ? 'common_core' : 'athena',
        ownership_state: 'OWNED',
        rarity: it.rarity.toLowerCase(),
        series: null,
        season_introduced: `v${it.seasonAdded}`,
        icon_url: it.iconUrl || null,
        is_exclusive_or_og: false,
        exclusive_reason: null,
        power_level: null,
        supercharger_level: 0,
        hero_class: null,
        commander_perk: null,
        standard_perk: null,
        perks: [],
        quantity: 1,
      });
    }
  }

  // 1b. Vault favorites and archived items must stay visible even when the
  // offline metadata cache is missing (fresh checkout with no network).
  const pinnedTemplateIds = new Set([
    ...getVaultFavoriteSet(vault, 'both'),
    ...getVaultArchivedSet(vault, 'both'),
  ]);
  for (const pinned of pinnedTemplateIds) {
    const key = pinned.toLowerCase();
    if (uniqueRecords.has(key)) continue;
    const fallback = buildFallbackMeta(pinned);
    if (isPhPlaceholderEntry(fallback)) continue;
    const category = classifyLockerTemplate(fallback.templateId, fallback.backendType, [], fallback.category);
    uniqueRecords.set(key, {
      id: fallback.id,
      template_id: fallback.templateId,
      normalized_asset_id: fallback.id,
      name: fallback.name,
      category,
      group: 'locker',
      profile_source: category === 'banners' ? 'common_core' : 'athena',
      ownership_state: 'OWNED',
      rarity: (fallback.rarity || 'common').toLowerCase(),
      series: fallback.series || null,
      season_introduced: fallback.introductionText || `Season ${fallback.seasonNum || 1}`,
      icon_url: fallback.iconUrl || null,
      is_exclusive_or_og: Boolean(fallback.exclusive),
      exclusive_reason: fallback.ogReason || null,
      power_level: null,
      supercharger_level: 0,
      hero_class: null,
      commander_perk: null,
      standard_perk: null,
      perks: [],
      quantity: 1,
    });
  }

  // 2. Ingest `campaign` + `collection_book_people0` + `collection_book_schematics0`
  const cbPeopleTids = new Set(
    Object.values(stwSnap?.collectionBookPeople0 || {}).map((i) => i.templateId.toLowerCase()),
  );
  const cbSchemTids = new Set(
    Object.values(stwSnap?.collectionBookSchematics0 || {}).map((i) => i.templateId.toLowerCase()),
  );
  const campaignTids = new Set(
    Object.values(stwSnap?.campaign || {}).map((i) => i.templateId.toLowerCase()),
  );

  const seenStwResourceNames = new Set<string>();
  const stwCatalog: StwMaxEntry[] = getVerifiedReleasedStwCatalog();
  for (const entry of stwCatalog) {
    if (isPhPlaceholderEntry({
      id: entry.baseArchetypeId,
      templateId: entry.schematicTemplateId,
      name: entry.displayName,
      description: entry.description,
      iconUrl: entry.iconUrl,
      assetPath: entry.assetPath,
    })) {
      continue;
    }
    const key = entry.schematicTemplateId.toLowerCase();
    if (uniqueRecords.has(key)) continue;

    const category = classifyStwTemplate(entry.schematicTemplateId, entry.itemType, entry.itemType === 'lead_survivor');
    if (category === 'stw_resources_llamas') {
      seenStwResourceNames.add(entry.displayName.toLowerCase());
    }
    const inCampaign = isUnlockAll || vault.stwMaxApplied || campaignTids.has(key);
    const inCb = cbPeopleTids.has(key) || cbSchemTids.has(key);
    const ownership: OwnershipState =
      inCampaign && inCb ? 'OWNED_AND_SLOTTED' : inCb ? 'SLOTTED' : inCampaign ? 'OWNED' : 'MISSING';
    const isPerson = ['stw_heroes', 'stw_lead_survivors', 'stw_survivors', 'stw_defenders'].includes(category);
    const profileSource: CheckerItemRecord['profile_source'] =
      inCb && !inCampaign
        ? isPerson
          ? 'collection_book_people0'
          : 'collection_book_schematics0'
        : 'campaign';
    const heroClass = category === 'stw_heroes' ? inferHeroClass(entry.schematicTemplateId) : null;
    const isMax = Boolean(vault.stwMaxApplied || isUnlockAll);
    const defaultQty =
      entry.itemType === 'ingredient' || entry.itemType === 'resource'
        ? 999
        : entry.itemType === 'ammo'
          ? 9999
          : 1;

    uniqueRecords.set(key, {
      id: entry.baseArchetypeId,
      template_id: entry.schematicTemplateId,
      normalized_asset_id: normalizeStwAssetId(entry.schematicTemplateId),
      name: entry.displayName,
      category,
      group: 'stw',
      profile_source: profileSource,
      ownership_state: ownership,
      rarity: entry.rarity,
      series: entry.isFounder ? "Founder's" : entry.isMythic ? 'Mythic' : null,
      season_introduced: entry.subType || (entry.isFounder ? 'Early Access (2017)' : 'Save the World'),
      icon_url: entry.iconUrl || null,
      is_exclusive_or_og: entry.isFounder || entry.isMythic,
      exclusive_reason: entry.isFounder ? "Founder's Exclusive" : entry.isMythic ? 'Mythic' : null,
      power_level:
        category === 'stw_resources_llamas'
          ? null
          : isMax
            ? (stwSnap?.itemPowerLevel ?? 144)
            : 130,
      supercharger_level: category === 'stw_resources_llamas' ? 0 : isMax ? 5 : 0,
      hero_class: heroClass,
      commander_perk: heroClass ? `${entry.displayName} +` : null,
      standard_perk: heroClass ? `${entry.displayName} Standard` : null,
      perks: [...entry.perkHint],
      quantity: defaultQty,
    });
  }

  for (const resItem of STW_EXTRA_RESOURCES) {
    const key = resItem.tid.toLowerCase();
    if (uniqueRecords.has(key) || seenStwResourceNames.has(resItem.name.toLowerCase())) continue;
    uniqueRecords.set(key, {
      id: resItem.tid.split(':')[1] || resItem.tid,
      template_id: resItem.tid,
      normalized_asset_id: normalizeStwAssetId(resItem.tid),
      name: resItem.name,
      category: 'stw_resources_llamas',
      group: 'stw',
      profile_source: 'campaign',
      ownership_state: isUnlockAll || vault.stwMaxApplied ? 'OWNED' : 'MISSING',
      rarity: resItem.rarity,
      series: null,
      season_introduced: 'Save the World',
      icon_url: resItem.iconUrl,
      is_exclusive_or_og: resItem.tid.includes('founders'),
      exclusive_reason: resItem.tid.includes('founders') ? "Founder's Llama" : null,
      power_level: null,
      supercharger_level: 0,
      hero_class: null,
      commander_perk: null,
      standard_perk: null,
      perks: [],
      quantity: resItem.qty,
    });
  }

  return Array.from(uniqueRecords.values());
}

function getCachedAllRecords(force = false): CheckerItemRecord[] {
  const vault = getVault();
  const favoriteSig = Array.from(getVaultFavoriteSet(vault, 'both')).sort().join(',');
  const archivedSig = Array.from(getVaultArchivedSet(vault, 'both')).sort().join(',');
  const signature = `${vault.progressionMode}:${vault.stwMaxApplied ? '1' : '0'}:${vault.grantedItems.length}:${vault.stwCrossEraSnapshot?.updatedAt || ''}:${vault.buildVersion}:${favoriteSig}:${archivedSig}`;
  if (!force && cachedAllItems && cachedAllItems.signature === signature && Date.now() - cachedAllItems.at < 5000) {
    return cachedAllItems.records;
  }
  const records = buildAllRecordsForAccount();
  cachedAllItems = { at: Date.now(), signature, records };
  return records;
}

export function queryLosslessChecker(options?: {
  accountId?: string;
  category?: string;
  ownership?: OwnershipFilter;
  rarity?: string;
  search?: string;
  sort?: string;
  page?: number;
  pageSize?: number;
  forceRefresh?: boolean;
}): CheckerApiResponse {
  const vault = getVault();
  const accountId = options?.accountId || vault.accountId;
  const allRecords = getCachedAllRecords(Boolean(options?.forceRefresh));

  // Build exact 28-category summary with lossless accounting
  const summaryMap = new Map<AllCategoryKey, CategorySummaryRow>();
  for (const meta of ALL_28_CATEGORIES) {
    summaryMap.set(meta.key, {
      key: meta.key,
      group: meta.group,
      label: meta.label,
      shortLabel: meta.shortLabel,
      icon: meta.icon,
      owned: 0,
      slotted: 0,
      total: 0,
      percent: 0,
      thumbnails: [],
    });
  }

  let totalUniqueOwned = 0;
  let lockerOwned = 0;
  let lockerTotal = 0;
  let stwOwned = 0;
  let stwTotal = 0;
  let exclusivesOwned = 0;

  for (const rec of allRecords) {
    const row = summaryMap.get(rec.category)!;
    row.total += 1;
    const isOwnedOrSlotted = rec.ownership_state !== 'MISSING';
    if (isOwnedOrSlotted) {
      row.owned += 1;
      totalUniqueOwned += 1;
      if (rec.group === 'locker') lockerOwned += 1;
      else stwOwned += 1;
      if (rec.is_exclusive_or_og) exclusivesOwned += 1;
    }
    if (rec.ownership_state === 'SLOTTED' || rec.ownership_state === 'OWNED_AND_SLOTTED') {
      row.slotted += 1;
    }
    if (rec.group === 'locker') lockerTotal += 1;
    else stwTotal += 1;

    if (row.thumbnails.length < 4 && rec.icon_url) {
      row.thumbnails.push({
        id: rec.id,
        name: rec.name,
        icon_url: rec.icon_url,
        rarity: rec.rarity,
      });
    }
  }

  const summary = ALL_28_CATEGORIES.map((m) => {
    const r = summaryMap.get(m.key)!;
    r.percent = r.total > 0 ? Math.round((r.owned / r.total) * 1000) / 10 : 0;
    return r;
  });

  const sumCategoryOwned = summary.reduce((acc, s) => acc + s.owned, 0);

  // Filter items
  let filtered = allRecords;
  const catFilter = (options?.category || 'summary').toLowerCase();
  if (catFilter && catFilter !== 'summary' && catFilter !== 'all') {
    if (catFilter === 'locker') filtered = filtered.filter((r) => r.group === 'locker');
    else if (catFilter === 'stw') filtered = filtered.filter((r) => r.group === 'stw');
    else filtered = filtered.filter((r) => r.category === catFilter);
  }

  const favSet = getVaultFavoriteSet(vault, 'both');
  const archSet = getVaultArchivedSet(vault, 'both');
  const isFavRecord = (r: CheckerItemRecord) => favSet.has(r.template_id.toLowerCase());
  const isArchRecord = (r: CheckerItemRecord) => archSet.has(r.template_id.toLowerCase());

  const ownFilter: OwnershipFilter = options?.ownership || 'all';
  if (ownFilter === 'owned') filtered = filtered.filter((r) => r.ownership_state === 'OWNED' || r.ownership_state === 'OWNED_AND_SLOTTED');
  else if (ownFilter === 'slotted') filtered = filtered.filter((r) => r.ownership_state === 'SLOTTED' || r.ownership_state === 'OWNED_AND_SLOTTED');
  else if (ownFilter === 'missing') filtered = filtered.filter((r) => r.ownership_state === 'MISSING');
  else if (ownFilter === 'exclusives') filtered = filtered.filter((r) => r.is_exclusive_or_og);
  else if (ownFilter === 'favorites') filtered = filtered.filter((r) => isFavRecord(r));
  else if (ownFilter === 'archived') filtered = filtered.filter((r) => isArchRecord(r));

  if (options?.rarity && options.rarity !== 'all') {
    const rar = options.rarity.toLowerCase();
    filtered = filtered.filter((r) => r.rarity === rar || (r.series || '').toLowerCase() === rar);
  }

  if (options?.search?.trim()) {
    const q = options.search.trim().toLowerCase();
    filtered = filtered.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.template_id.toLowerCase().includes(q) ||
        r.normalized_asset_id.toLowerCase().includes(q) ||
        (r.exclusive_reason || '').toLowerCase().includes(q) ||
        (r.hero_class || '').toLowerCase().includes(q),
    );
  }

  const rarityRank: Record<string, number> = {
    mythic: 100,
    icon: 90,
    gaming: 88,
    marvel: 87,
    dc: 86,
    legendary: 80,
    epic: 60,
    rare: 40,
    uncommon: 20,
    common: 10,
  };
  const sortMode = options?.sort || 'rarity';
  filtered = [...filtered].sort((a, b) => {
    if (sortMode === 'name') return a.name.localeCompare(b.name);
    if (sortMode === 'pl') return (b.power_level ?? 0) - (a.power_level ?? 0) || a.name.localeCompare(b.name);
    if (sortMode === 'season') return b.season_introduced.localeCompare(a.season_introduced);
    if (a.is_exclusive_or_og !== b.is_exclusive_or_og) return a.is_exclusive_or_og ? -1 : 1;
    const ra = rarityRank[a.rarity] || 0;
    const rb = rarityRank[b.rarity] || 0;
    if (ra !== rb) return rb - ra;
    return a.name.localeCompare(b.name);
  });

  const pageSize = Math.max(1, Math.min(200, Math.trunc(options?.pageSize ?? 60)));
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.max(1, Math.min(totalPages, Math.trunc(options?.page ?? 1)));
  const slice = filtered.slice((page - 1) * pageSize, page * pageSize).map((item) => ({
    ...item,
    is_favorite: isFavRecord(item),
    is_archived: isArchRecord(item),
  }));

  const stwSnap = vault.stwCrossEraSnapshot;
  const overallTotal = lockerTotal + stwTotal;
  const overallOwned = lockerOwned + stwOwned;

  return {
    account_id: accountId,
    display_name: vault.displayName,
    generated_at: new Date().toISOString(),
    account_level: vault.battlePassLevel,
    vbucks: vault.vbucks,
    founder_status: stwSnap?.includeFounders === false ? 'Standard' : 'Ultimate',
    stw_stats: {
      power_level: stwSnap?.powerLevel ?? vault.stwPowerLevel,
      commander_level: stwSnap?.stats.commanderLevel ?? 310,
      collection_book_level: Math.min(1020, Math.max(1, (stwSnap?.counts.collectionBookSchematics ?? 100) * 5)),
      ventures_level: stwSnap?.stats.venturesLevel ?? 50,
      founder_status: stwSnap?.includeFounders === false ? 'None' : 'Ultimate Founder',
      mythic_leads: 8,
      trap_durability_pct: 192,
    },
    totals: {
      locker_owned: lockerOwned,
      locker_total: lockerTotal,
      stw_owned: stwOwned,
      stw_total: stwTotal,
      overall_owned: overallOwned,
      overall_total: overallTotal,
      exclusives_owned: exclusivesOwned,
      overall_percent: overallTotal > 0 ? Math.round((overallOwned / overallTotal) * 1000) / 10 : 0,
    },
    lossless_check: {
      sum_category_owned: sumCategoryOwned,
      total_unique_owned: totalUniqueOwned,
      verified: sumCategoryOwned === totalUniqueOwned,
    },
    summary,
    pagination: {
      page,
      page_size: pageSize,
      total_items: filtered.length,
      total_pages: totalPages,
    },
    items: slice,
  };
}

// ---------------------------------------------------------------------------
// Apple HIG 2x Retina Composite PNG Renderer (`#111113` canvas, `#1C1C1E` cards)
// ---------------------------------------------------------------------------

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function rarityDotColor(r: string): string {
  switch (r.toLowerCase()) {
    case 'mythic': return '#ffd60a';
    case 'legendary': return '#ff9f0a';
    case 'epic': return '#bf5af2';
    case 'rare': return '#0a84ff';
    case 'uncommon': return '#30d158';
    default: return '#8e8e93';
  }
}

const STW_ICONS_DIR = path.resolve(process.cwd(), 'cache', 'stw', 'icons');

async function readStrictCachedPng(id: string, size: number): Promise<Buffer | null> {
  const bare = id.includes(':') ? id.split(':')[1] : id;
  const safe = bare.toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 90) + '.png';
  const candidates = [path.join(ICONS_DIR, safe), path.join(STW_ICONS_DIR, safe)];
  const full = candidates.find((p) => fs.existsSync(p));
  if (!full) return null;
  try {
    const raw = fs.readFileSync(full);
    if (raw.length < 24 || !raw.subarray(0, 8).equals(PNG_MAGIC)) return null;
    if ((await isPinkPlaceholderIconBuffer(raw)) || (await isGreenEmPlaceholderIconBuffer(raw))) {
      return null;
    }
    return await sharp(raw).resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  } catch {
    return null;
  }
}

export async function renderAppleCheckerPng(options?: {
  accountId?: string;
  scope?: 'all' | 'locker' | 'stw';
  category?: string;
  ownership?: OwnershipFilter;
  page?: number;
  theme?: 'dark' | 'light';
}): Promise<{ buffer: Buffer; width: number; height: number; data: CheckerApiResponse }> {
  const scope = options?.scope || 'all';
  const isGridMode = Boolean(options?.category && options.category !== 'summary' && options.category !== 'all' && options.category !== 'locker' && options.category !== 'stw');
  const data = queryLosslessChecker({
    accountId: options?.accountId,
    category: isGridMode ? options?.category : 'summary',
    ownership: options?.ownership || 'all',
    page: options?.page || 1,
    pageSize: 25,
  });

  const isDark = (options?.theme || 'dark') !== 'light';
  const bg = isDark ? '#111113' : '#F5F5F7';
  const card = isDark ? '#1C1C1E' : '#FFFFFF';
  const cardInner = isDark ? '#2C2C2E' : '#EFEFF4';
  const stroke = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)';
  const fg = isDark ? '#F5F5F7' : '#1D1D1F';
  const muted = isDark ? '#8E8E93' : '#6E6E73';
  const accent = '#0A84FF';
  const green = '#30D158';

  const pad = 48; // 24px * 2x Retina
  const width = 2200;
  const headerH = 216;
  const overlays: OverlayOptions[] = [];

  if (isGridMode) {
    // 5x5 2x Retina Apple Card Grid on 2200px canvas matching Bento summary aesthetics.
    const catLabel = ALL_28_CATEGORIES.find((m) => m.key === options?.category)?.label || options?.category || 'Items';
    const items = data.items.slice(0, 25);
    const cols = 5;
    const gap = 24;
    const cardW = (width - pad * 2 - gap * (cols - 1)) / cols;
    const cardH = 440;
    const rows = Math.max(1, Math.ceil(items.length / cols));
    const height = headerH + 54 + rows * cardH + Math.max(0, rows - 1) * gap + 84;
    const innerBoxH = cardH - 134;
    const iconDim = Math.min(Math.round(cardW - 68), innerBoxH - 28);

    const rarityDot = (rarity: string): string => {
      const r = rarity.toLowerCase();
      if (r.includes('mythic')) return '#f5c451';
      if (r.includes('legend')) return '#f97316';
      if (r.includes('epic') || r.includes('dark')) return '#bf5af2';
      if (r.includes('rare') || r.includes('icon')) return '#0a84ff';
      if (r.includes('uncommon')) return '#30d158';
      return '#8e8e93';
    };

    const iconBufs = await Promise.all(items.map((it) => readStrictCachedPng(it.id, iconDim)));
    const cardsSvg: string[] = [];

    items.forEach((it, i) => {
      const c = i % cols;
      const r = Math.floor(i / cols);
      const x = pad + c * (cardW + gap);
      const y = headerH + 44 + r * (cardH + gap);
      const dot = rarityDot(it.rarity);
      const buf = iconBufs[i];
      if (buf) {
        overlays.push({
          input: buf,
          left: Math.round(x + (cardW - iconDim) / 2),
          top: Math.round(y + 16 + (innerBoxH - iconDim) / 2),
        });
      }
      const cleanName = it.name.length > 21 ? `${it.name.slice(0, 20).trimEnd()}…` : it.name;
      const subLine = `${it.rarity.toUpperCase()} · ${it.season_introduced || it.category}`.slice(0, 32);
      const ownLabel = it.ownership_state === 'OWNED_AND_SLOTTED' ? 'OWNED & SLOTTED' : it.ownership_state;
      cardsSvg.push(`<g>
        <rect x="${x}" y="${y}" width="${cardW}" height="${cardH}" rx="28" fill="${card}" stroke="${stroke}" stroke-width="2" />
        <rect x="${x + 16}" y="${y + 16}" width="${cardW - 32}" height="${cardH - 134}" rx="20" fill="${cardInner}" />
        <circle cx="${x + 34}" cy="${y + cardH - 86}" r="7" fill="${dot}" />
        <text x="${x + 50}" y="${y + cardH - 78}" fill="${fg}" font-family="-apple-system, Arial, sans-serif" font-size="23" font-weight="700">${esc(cleanName)}</text>
        <text x="${x + 24}" y="${y + cardH - 46}" fill="${muted}" font-family="-apple-system, Arial, sans-serif" font-size="16">${esc(subLine)}</text>
        <text x="${x + cardW - 24}" y="${y + cardH - 20}" text-anchor="end" fill="${it.ownership_state === 'MISSING' ? muted : green}" font-family="-apple-system, Arial, sans-serif" font-size="14" font-weight="700">${esc(ownLabel)}</text>
      </g>`);
    });

    const svg = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <rect width="${width}" height="${height}" fill="${bg}" />
      <text x="${pad}" y="86" fill="${fg}" font-family="-apple-system, Arial, sans-serif" font-size="56" font-weight="700" letter-spacing="-1">${esc(data.display_name)} · ${esc(catLabel)}</text>
      <text x="${pad}" y="132" fill="${muted}" font-family="-apple-system, Arial, sans-serif" font-size="26">Account Lv. ${data.account_level.toLocaleString()}  ·  Page ${data.pagination.page}/${Math.max(1, data.pagination.total_pages)}  ·  ${data.pagination.total_items.toLocaleString()} items</text>
      <text x="${width - pad}" y="86" text-anchor="end" fill="${fg}" font-family="-apple-system, Arial, sans-serif" font-size="44" font-weight="700">${data.totals.overall_owned.toLocaleString()}</text>
      <text x="${width - pad}" y="124" text-anchor="end" fill="${muted}" font-family="-apple-system, Arial, sans-serif" font-size="22">${esc(data.founder_status)}</text>
      ${cardsSvg.join('')}
      <text x="${pad}" y="${height - 32}" fill="${muted}" font-family="-apple-system, Arial, sans-serif" font-size="20">Project R  ·  5×5 Apple Card Grid  ·  2× Retina PNG</text>
    </svg>`;

    const buffer = await sharp(Buffer.from(svg))
      .composite(overlays)
      .png({ compressionLevel: 7 })
      .toBuffer();
    return { buffer, width, height, data };
  }

  // Bento Summary Mode (All 28, Locker 19, or STW 9)
  const rowsToDraw = data.summary.filter((r) => (scope === 'all' ? true : r.group === scope));
  const cols = scope === 'stw' ? 3 : 4;
  const gap = 24;
  const cardW = (width - pad * 2 - gap * (cols - 1)) / cols;
  const cardH = 166;
  const rowsCount = Math.ceil(rowsToDraw.length / cols);
  const height = headerH + 64 + rowsCount * cardH + Math.max(0, rowsCount - 1) * gap + 84;

  const progressW = width - pad * 2;
  const overallFillW = Math.max(12, Math.round((data.totals.overall_percent / 100) * progressW));

  const bentoSvg = rowsToDraw
    .map((r, i) => {
      const c = i % cols;
      const row = Math.floor(i / cols);
      const x = pad + c * (cardW + gap);
      const y = headerH + 54 + row * (cardH + gap);
      const barW = cardW - 56;
      const fillW = Math.round((r.percent / 100) * barW);
      return `<g>
        <rect x="${x}" y="${y}" width="${cardW}" height="${cardH}" rx="28" fill="${card}" stroke="${stroke}" stroke-width="2" />
        <text x="${x + 28}" y="${y + 48}" fill="${fg}" font-family="-apple-system, Arial, sans-serif" font-size="26" font-weight="600">${esc(r.label)}</text>
        <text x="${x + 28}" y="${y + 88}" fill="${muted}" font-family="-apple-system, Arial, sans-serif" font-size="22">${r.owned.toLocaleString()} / ${r.total.toLocaleString()} owned${r.slotted > 0 ? `  ·  ${r.slotted} slotted` : ''}</text>
        <text x="${x + cardW - 28}" y="${y + 88}" text-anchor="end" fill="${fg}" font-family="-apple-system, Arial, sans-serif" font-size="22" font-weight="600">${r.percent}%</text>
        <rect x="${x + 28}" y="${y + 114}" width="${barW}" height="8" rx="4" fill="${cardInner}" />
        <rect x="${x + 28}" y="${y + 114}" width="${Math.max(fillW > 0 ? 8 : 0, fillW)}" height="8" rx="4" fill="${r.group === 'stw' ? green : accent}" />
      </g>`;
    })
    .join('');

  const scopeTitle = scope === 'locker' ? '22 Locker Categories' : scope === 'stw' ? '9 Save the World Categories' : 'All 31 Categories · Lossless Summary';

  const svg = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <rect width="${width}" height="${height}" fill="${bg}" />
    <text x="${pad}" y="86" fill="${fg}" font-family="-apple-system, Arial, sans-serif" font-size="60" font-weight="700" letter-spacing="-1">${esc(data.display_name)}</text>
    <text x="${pad}" y="132" fill="${muted}" font-family="-apple-system, Arial, sans-serif" font-size="26">${esc(scopeTitle)}  ·  Account Lv. ${data.account_level.toLocaleString()}  ·  PL ${data.stw_stats.power_level}  ·  CB ${data.stw_stats.collection_book_level.toLocaleString()}  ·  ${esc(data.founder_status)}</text>
    <text x="${width - pad}" y="86" text-anchor="end" fill="${fg}" font-family="-apple-system, Arial, sans-serif" font-size="48" font-weight="700">${data.totals.overall_owned.toLocaleString()}</text>
    <text x="${width - pad}" y="124" text-anchor="end" fill="${muted}" font-family="-apple-system, Arial, sans-serif" font-size="22">of ${data.totals.overall_total.toLocaleString()} unique items (${data.totals.overall_percent}%)</text>
    <rect x="${pad}" y="${headerH - 22}" width="${progressW}" height="12" rx="6" fill="${cardInner}" />
    <rect x="${pad}" y="${headerH - 22}" width="${overallFillW}" height="12" rx="6" fill="${accent}" />
    ${bentoSvg}
    <text x="${pad}" y="${height - 32}" fill="${muted}" font-family="-apple-system, Arial, sans-serif" font-size="20">Project R  ·  Lossless Check: ${data.lossless_check.verified ? 'VERIFIED' : 'MISMATCH'} (${data.lossless_check.sum_category_owned.toLocaleString()} = ${data.lossless_check.total_unique_owned.toLocaleString()})  ·  2× Retina PNG</text>
  </svg>`;

  const buffer = await sharp(Buffer.from(svg)).png({ compressionLevel: 7 }).toBuffer();
  return { buffer, width, height, data };
}
