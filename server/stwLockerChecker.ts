import fs from 'node:fs';
import path from 'node:path';
import sharp, { type OverlayOptions } from 'sharp';
import { getVault } from './vaultStore.ts';
import { isPinkPlaceholderIconBuffer, isPlaceholderIconUrl } from './phIconDetector.ts';
import { evaluatePurgeCandidate } from './releasePurge.ts';

export type StwCategoryFilter =
  | 'all'
  | 'founders'
  | 'heroes'
  | 'ranged'
  | 'melee'
  | 'traps'
  | 'survivors'
  | 'defenders'
  | 'team_perks'
  | 'gadgets'
  | 'ingredients'
  | 'resources'
  | 'ammo'
  | 'llamas';

export type StwSortMode = 'rarity' | 'tier' | 'alphabetical' | 'subtype';
export type StwTheme = 'ak47' | 'fortnite_gg';

export type StwCanonicalCategory =
  | 'Heroes'
  | 'Ranged Weapons'
  | 'Melee Weapons'
  | 'Traps'
  | 'Survivors'
  | 'Defenders'
  | 'Team Perks'
  | 'Gadgets'
  | 'Ingredients'
  | 'Resources'
  | 'Ammo'
  | 'Llamas';

export interface StwItemMetadata {
  id: string;
  templateId: string;
  name: string;
  itemType: string;
  category: StwCanonicalCategory;
  subType: string;
  rarity: string;
  tier: number;
  isFounder: boolean;
  isMythic: boolean;
  isManager: boolean;
  iconUrl: string | null;
  fallbackIconUrl: string | null;
  description: string;
}

export interface StwCategoryCounts {
  heroes: number;
  ranged: number;
  melee: number;
  traps: number;
  survivors: number;
  defenders: number;
  teamPerks: number;
  gadgets: number;
  ingredients: number;
  resources: number;
  ammo: number;
  llamas: number;
  founders: number;
}

export interface StwCacheStats {
  metadataCached: boolean;
  metadataCount: number;
  deduplicatedExcluded: number;
  iconFilesCached: number;
  fetchedAt: string | null;
  schemaVersion: number;
  byCategory: StwCategoryCounts;
  source: string;
}

export interface StwRenderRequest {
  category?: StwCategoryFilter;
  sort?: StwSortMode;
  theme?: StwTheme;
  foundersOnly?: boolean;
  displayNameOverride?: string;
}

export interface StwRenderSummary {
  displayName: string;
  totalItems: number;
  displayedItems: number;
  deduplicatedExcluded: number;
  counts: StwCategoryCounts;
  width: number;
  height: number;
  bytes: number;
  mimeType: 'image/png';
  filename: string;
  elapsedMs: number;
  cacheHits: number;
  cacheMisses: number;
  warnings: string[];
}

export interface StwRenderResult {
  buffer: Buffer;
  summary: StwRenderSummary;
}

interface RawStwItem {
  Type?: string;
  Name?: string;
  ItemName?: string;
  ItemDescription?: string;
  Category?: string;
  SubType?: string;
  Rarity?: string;
  Tier?: number;
  AssetPath?: string;
  ImagePaths?: Record<string, string | undefined>;
}

interface StwIndexFile {
  schemaVersion: number;
  fetchedAt: string;
  source: string;
  rawTotal: number;
  excludedCount: number;
  items: StwItemMetadata[];
}

const STW_CDN_BASE = 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/';
const CACHE_DIR = path.resolve('cache', 'stw');
const ICONS_DIR = path.join(CACHE_DIR, 'icons');
const META_CACHE_FILE = path.join(CACHE_DIR, 'metadata_index.json');
const META_SCHEMA_VERSION = 1;
const INDEX_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const RARITY_RANK: Record<string, number> = {
  mythic: 6,
  legendary: 5,
  epic: 4,
  rare: 3,
  uncommon: 2,
  common: 1,
};

const RARITY_PALETTE: Record<string, { top: string; bottom: string; border: string; badge: string }> = {
  mythic: { top: '#7c5c00', bottom: '#2b1e00', border: '#f5c542', badge: '#f5c542' },
  legendary: { top: '#8c4b00', bottom: '#2e1600', border: '#f97316', badge: '#fb923c' },
  epic: { top: '#5b2185', bottom: '#1e0a2d', border: '#a855f7', badge: '#c084fc' },
  rare: { top: '#1d4ed8', bottom: '#0a1b4a', border: '#38bdf8', badge: '#38bdf8' },
  uncommon: { top: '#15803d', bottom: '#062614', border: '#4ade80', badge: '#4ade80' },
  common: { top: '#3f3f46', bottom: '#18181b', border: '#71717a', badge: '#a1a1aa' },
};

const RANGED_SUBTYPES = new Set(['assault', 'smg', 'shotgun', 'sniper', 'pistol', 'explosive']);
const MELEE_SUBTYPES = new Set(['sword', 'axe', 'hardware', 'club', 'spear', 'scythe']);

let indexMem: StwIndexFile | null = null;
let loadPromise: Promise<StwIndexFile> | null = null;
const failedIconUrls = new Set<string>();

function ensureDirs(): void {
  fs.mkdirSync(ICONS_DIR, { recursive: true });
}

function emptyCounts(): StwCategoryCounts {
  return {
    heroes: 0,
    ranged: 0,
    melee: 0,
    traps: 0,
    survivors: 0,
    defenders: 0,
    teamPerks: 0,
    gadgets: 0,
    ingredients: 0,
    resources: 0,
    ammo: 0,
    llamas: 0,
    founders: 0,
  };
}

function normalizeRarity(raw?: string): string {
  const r = (raw || 'common').trim().toLowerCase();
  if (r.includes('mythic')) return 'mythic';
  if (r.includes('legend')) return 'legendary';
  if (r.includes('epic') || r.includes('veryrare')) return 'epic';
  if (r.includes('rare')) return 'rare';
  if (r.includes('uncommon')) return 'uncommon';
  return 'common';
}

function extractTier(id: string, explicitTier?: number): number {
  if (typeof explicitTier === 'number' && Number.isFinite(explicitTier) && explicitTier > 0) {
    return Math.min(5, Math.max(1, Math.trunc(explicitTier)));
  }
  const m = id.match(/_t0([1-5])(?:_|$)/i);
  if (m) return Number.parseInt(m[1], 10);
  return 0;
}

function toCdnPngUrl(rel?: string): string | null {
  if (!rel || typeof rel !== 'string') return null;
  const norm = rel.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!norm.toLowerCase().endsWith('.png')) return null;
  const encoded = norm
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `${STW_CDN_BASE}${encoded}`;
}

function isBlacklistedStwItem(id: string, name: string, assetPath = ''): boolean {
  const idLow = id.trim().toLowerCase();
  const nameLow = name.trim().toLowerCase();
  const apLow = assetPath.trim().toLowerCase();

  if (!idLow || !nameLow) return true;
  if (/^[!?.\s\-_]+$/.test(nameLow)) return true;
  if (
    nameLow === 'tbd' ||
    nameLow === 'test' ||
    nameLow === 'temp' ||
    nameLow === 'null' ||
    nameLow === 'blank' ||
    nameLow === 'placeholder' ||
    nameLow === 'unused' ||
    nameLow === 'default' ||
    nameLow === 'debug' ||
    nameLow.startsWith('test ') ||
    nameLow.includes('do not use') ||
    nameLow.includes('[wip]') ||
    nameLow.includes('devtest')
  ) {
    return true;
  }
  if (
    isPlaceholderIconUrl(id) ||
    isPlaceholderIconUrl(assetPath) ||
    /(^|[_-])(tbd|test|temp|placeholder|unused|debug|dummy|devtest|deprecated|obsolete|scrapped|removed|encrypted|staging|donotship|do_not_ship|do_not_use|internal|cutcontent|unfinished|pickaxe_dev|test_god|tier_?0?6|_t0?6|rainbow_crystal|spectrolite|moonglow|vindertech_mechanical)([_-]|$)/i.test(idLow) ||
    /(rainbow\s+crystal|spectrolite\s+ore|moonglow\s+crystal|vindertech\s+mechanical|test\s+god\s+gun|debug\s+blaster)/i.test(nameLow) ||
    apLow.includes('/test/') ||
    apLow.includes('/dev/') ||
    apLow.includes('/staging/') ||
    apLow.includes('/deprecated/') ||
    apLow.includes('/_unused/')
  ) {
    return true;
  }
  const decision = evaluatePurgeCandidate({
    id,
    templateId: id,
    name,
    assetPath,
    categoryHint: 'stw',
  });
  return decision.purged;
}

function classifySchematicSubType(subTypeRaw: string, categoryRaw: string, name: string): {
  category: StwCanonicalCategory;
  subType: string;
} | null {
  const st = (subTypeRaw || '').trim().toLowerCase();
  const cat = (categoryRaw || '').trim().toLowerCase();
  if (cat === 'ammo' || cat === 'ingredient') return null; // Already covered by Ammo.json & Ingredient.json
  if (st === 'trap' || cat === 'trap') {
    return { category: 'Traps', subType: 'Trap' };
  }
  if (RANGED_SUBTYPES.has(st)) {
    const label =
      st === 'assault'
        ? 'Assault Rifle'
        : st === 'smg'
          ? 'SMG'
          : st === 'shotgun'
            ? 'Shotgun'
            : st === 'sniper'
              ? 'Sniper'
              : st === 'pistol'
                ? 'Pistol'
                : 'Explosive';
    return { category: 'Ranged Weapons', subType: label };
  }
  if (MELEE_SUBTYPES.has(st)) {
    const label = st.charAt(0).toUpperCase() + st.slice(1);
    return { category: 'Melee Weapons', subType: label };
  }
  if (cat === 'ranged') {
    return { category: 'Ranged Weapons', subType: name.toLowerCase().includes('launcher') ? 'Explosive' : 'Assault Rifle' };
  }
  if (cat === 'melee') {
    return { category: 'Melee Weapons', subType: 'Sword' };
  }
  return null;
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function truncateText(text: string, maxChars: number): string {
  const clean = text.trim();
  if (clean.length <= maxChars) return clean;
  return clean.slice(0, Math.max(3, maxChars - 1)).trimEnd() + '…';
}

function safeIconFilename(id: string): string {
  return id.toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 96) + '.png';
}

function computeCounts(items: StwItemMetadata[]): StwCategoryCounts {
  const counts = emptyCounts();
  for (const it of items) {
    if (it.isFounder || it.isMythic) counts.founders += 1;
    switch (it.category) {
      case 'Heroes':
        counts.heroes += 1;
        break;
      case 'Ranged Weapons':
        counts.ranged += 1;
        break;
      case 'Melee Weapons':
        counts.melee += 1;
        break;
      case 'Traps':
        counts.traps += 1;
        break;
      case 'Survivors':
        counts.survivors += 1;
        break;
      case 'Defenders':
        counts.defenders += 1;
        break;
      case 'Team Perks':
        counts.teamPerks += 1;
        break;
      case 'Gadgets':
        counts.gadgets += 1;
        break;
      case 'Ingredients':
        counts.ingredients += 1;
        break;
      case 'Resources':
        counts.resources += 1;
        break;
      case 'Ammo':
        counts.ammo += 1;
        break;
      case 'Llamas':
        counts.llamas += 1;
        break;
    }
  }
  return counts;
}

function scoreForDedup(item: StwItemMetadata): number {
  const r = RARITY_RANK[item.rarity] ?? 1;
  const isCrystal = item.id.toLowerCase().includes('_crystal_') ? 1 : 0;
  return r * 100 + item.tier * 10 + isCrystal;
}

export async function getStwIndex(forceRefresh = false): Promise<StwIndexFile> {
  ensureDirs();
  if (!forceRefresh && indexMem && indexMem.schemaVersion === META_SCHEMA_VERSION) {
    return indexMem;
  }
  if (!forceRefresh && fs.existsSync(META_CACHE_FILE)) {
    try {
      const stat = fs.statSync(META_CACHE_FILE);
      const parsed = JSON.parse(fs.readFileSync(META_CACHE_FILE, 'utf8')) as StwIndexFile;
      if (parsed?.schemaVersion === META_SCHEMA_VERSION && Array.isArray(parsed.items) && parsed.items.length > 100) {
        indexMem = parsed;
        if (Date.now() - stat.mtimeMs < INDEX_MAX_AGE_MS) {
          return parsed;
        }
      }
    } catch {
      // Rebuild below
    }
  }
  if (loadPromise && !forceRefresh) return loadPromise;
  if (forceRefresh) failedIconUrls.clear();

  loadPromise = (async () => {
    const fetchNamedJson = async (filename: string): Promise<Record<string, RawStwItem>> => {
      const resp = await fetch(`${STW_CDN_BASE}NamedItems/${filename}`, {
        headers: { 'User-Agent': 'ProjectR-STW-Armory/1.0' },
        signal: AbortSignal.timeout(20000),
      });
      if (!resp.ok) throw new Error(`Failed to fetch STW ${filename} (HTTP ${resp.status})`);
      return (await resp.json()) as Record<string, RawStwItem>;
    };

    const [
      heroesRaw,
      schematicsRaw,
      workersRaw,
      defendersRaw,
      teamPerksRaw,
      gadgetsRaw,
      ingredientsRaw,
      resourcesRaw,
      ammoRaw,
      vehiclesRaw,
      cardPacksRaw,
    ] = await Promise.all([
      fetchNamedJson('Hero.json'),
      fetchNamedJson('Schematic.json'),
      fetchNamedJson('Worker.json'),
      fetchNamedJson('Defender.json'),
      fetchNamedJson('TeamPerk.json'),
      fetchNamedJson('Gadget.json'),
      fetchNamedJson('Ingredient.json'),
      fetchNamedJson('AccountResource.json'),
      fetchNamedJson('Ammo.json'),
      fetchNamedJson('PersonalVehicle.json'),
      fetchNamedJson('CardPack.json'),
    ]);

    const bestByKey = new Map<string, StwItemMetadata>();
    let rawTotal = 0;

    const consider = (item: StwItemMetadata, dedupKey: string) => {
      const existing = bestByKey.get(dedupKey);
      if (!existing || scoreForDedup(item) > scoreForDedup(existing)) {
        bestByKey.set(dedupKey, item);
      }
    };

    const pickIcons = (raw: RawStwItem): { primary: string | null; fallback: string | null } => {
      const imgs = raw.ImagePaths || {};
      const smallRaw = toCdnPngUrl(imgs['SmallPreview'] || imgs['Icon']);
      const largeRaw = toCdnPngUrl(imgs['LargePreview']);
      const small = smallRaw && !isPlaceholderIconUrl(smallRaw) ? smallRaw : null;
      const large = largeRaw && !isPlaceholderIconUrl(largeRaw) ? largeRaw : null;
      return {
        primary: small || large,
        fallback: large && large !== small ? large : null,
      };
    };

    // 1. Heroes
    for (const [tid, raw] of Object.entries(heroesRaw)) {
      rawTotal += 1;
      const id = raw.Name || tid.split(':').pop() || tid;
      const name = (raw.ItemName || '').trim();
      const assetPath = raw.AssetPath || '';
      if (isBlacklistedStwItem(id, name, assetPath)) continue;
      if (!assetPath.toLowerCase().includes('savetheworld')) continue;
      const { primary, fallback } = pickIcons(raw);
      if (!primary) continue;
      const rarity = normalizeRarity(raw.Rarity);
      const tier = extractTier(id, raw.Tier);
      const subType = (raw.SubType || 'Soldier').trim();
      const isFounder = /founder/i.test(id) || /founder/i.test(name);
      consider(
        {
          id,
          templateId: tid,
          name,
          itemType: 'Hero',
          category: 'Heroes',
          subType,
          rarity,
          tier,
          isFounder,
          isMythic: rarity === 'mythic',
          isManager: false,
          iconUrl: primary,
          fallbackIconUrl: fallback,
          description: (raw.ItemDescription || '').trim(),
        },
        `Heroes::${subType.toLowerCase()}::${name.toLowerCase()}`,
      );
    }

    // 2. Schematics (Ranged Weapons, Melee Weapons, Traps)
    for (const [tid, raw] of Object.entries(schematicsRaw)) {
      rawTotal += 1;
      const id = raw.Name || tid.split(':').pop() || tid;
      const name = (raw.ItemName || '').trim();
      const assetPath = raw.AssetPath || '';
      if (isBlacklistedStwItem(id, name, assetPath)) continue;
      if (!assetPath.toLowerCase().includes('savetheworld')) continue;
      const mapped = classifySchematicSubType(raw.SubType || '', raw.Category || '', name);
      if (!mapped) continue;
      const { primary, fallback } = pickIcons(raw);
      if (!primary) continue;
      const rarity = normalizeRarity(raw.Rarity);
      const tier = extractTier(id, raw.Tier);
      const isFounder = /founder/i.test(id) || /founder/i.test(name) || /nocturno/i.test(name);
      consider(
        {
          id,
          templateId: tid,
          name,
          itemType: 'Schematic',
          category: mapped.category,
          subType: mapped.subType,
          rarity,
          tier,
          isFounder,
          isMythic: rarity === 'mythic',
          isManager: false,
          iconUrl: primary,
          fallbackIconUrl: fallback,
          description: (raw.ItemDescription || '').trim(),
        },
        `${mapped.category}::${mapped.subType.toLowerCase()}::${name.toLowerCase()}`,
      );
    }

    // 3. Survivors & Lead Survivors
    for (const [tid, raw] of Object.entries(workersRaw)) {
      rawTotal += 1;
      const id = raw.Name || tid.split(':').pop() || tid;
      const name = (raw.ItemName || '').trim();
      const assetPath = raw.AssetPath || '';
      if (isBlacklistedStwItem(id, name, assetPath)) continue;
      if (!assetPath.toLowerCase().includes('savetheworld')) continue;
      const { primary, fallback } = pickIcons(raw);
      if (!primary) continue;
      const rarity = normalizeRarity(raw.Rarity);
      const tier = extractTier(id, raw.Tier);
      const isManager = /manager/i.test(id) || /^lead\s/i.test(name);
      const subType = isManager ? 'Lead Survivor' : 'Survivor';
      consider(
        {
          id,
          templateId: tid,
          name,
          itemType: 'Worker',
          category: 'Survivors',
          subType,
          rarity,
          tier,
          isFounder: false,
          isMythic: rarity === 'mythic',
          isManager,
          iconUrl: primary,
          fallbackIconUrl: fallback,
          description: (raw.ItemDescription || '').trim(),
        },
        `Survivors::${subType}::${name.toLowerCase()}`,
      );
    }

    // 4. Defenders
    for (const [tid, raw] of Object.entries(defendersRaw)) {
      rawTotal += 1;
      const id = raw.Name || tid.split(':').pop() || tid;
      const name = (raw.ItemName || '').trim();
      const assetPath = raw.AssetPath || '';
      if (isBlacklistedStwItem(id, name, assetPath)) continue;
      if (!assetPath.toLowerCase().includes('savetheworld')) continue;
      const { primary, fallback } = pickIcons(raw);
      if (!primary) continue;
      const rarity = normalizeRarity(raw.Rarity);
      const tier = extractTier(id, raw.Tier);
      const subType = (raw.SubType || 'Defender').trim();
      const isFounder = /founder/i.test(id) || /founder/i.test(name);
      consider(
        {
          id,
          templateId: tid,
          name,
          itemType: 'Defender',
          category: 'Defenders',
          subType,
          rarity,
          tier,
          isFounder,
          isMythic: rarity === 'mythic',
          isManager: false,
          iconUrl: primary,
          fallbackIconUrl: fallback,
          description: (raw.ItemDescription || '').trim(),
        },
        `Defenders::${subType.toLowerCase()}::${name.toLowerCase()}`,
      );
    }

    // 5. Team Perks
    for (const [tid, raw] of Object.entries(teamPerksRaw)) {
      rawTotal += 1;
      const id = raw.Name || tid.split(':').pop() || tid;
      const name = (raw.ItemName || '').trim();
      if (isBlacklistedStwItem(id, name, raw.AssetPath || '')) continue;
      const { primary, fallback } = pickIcons(raw);
      if (!primary) continue;
      consider(
        {
          id,
          templateId: tid,
          name,
          itemType: 'TeamPerk',
          category: 'Team Perks',
          subType: 'Team Perk',
          rarity: 'mythic',
          tier: 0,
          isFounder: false,
          isMythic: false,
          isManager: false,
          iconUrl: primary,
          fallbackIconUrl: fallback,
          description: (raw.ItemDescription || '').trim(),
        },
        `TeamPerks::${name.toLowerCase()}`,
      );
    }

    // 6. Gadgets
    for (const [tid, raw] of Object.entries(gadgetsRaw)) {
      rawTotal += 1;
      const id = raw.Name || tid.split(':').pop() || tid;
      const name = (raw.ItemName || '').trim();
      if (isBlacklistedStwItem(id, name, raw.AssetPath || '')) continue;
      if (!(raw.AssetPath || '').toLowerCase().includes('savetheworld')) continue;
      const { primary, fallback } = pickIcons(raw);
      if (!primary) continue;
      const rarity = normalizeRarity(raw.Rarity);
      consider(
        {
          id,
          templateId: tid,
          name,
          itemType: 'Gadget',
          category: 'Gadgets',
          subType: 'Gadget',
          rarity,
          tier: 0,
          isFounder: false,
          isMythic: false,
          isManager: false,
          iconUrl: primary,
          fallbackIconUrl: fallback,
          description: (raw.ItemDescription || '').trim(),
        },
        `Gadgets::${name.toLowerCase()}`,
      );
    }

    // 7. Ingredients
    for (const [tid, raw] of Object.entries(ingredientsRaw)) {
      rawTotal += 1;
      const id = raw.Name || tid.split(':').pop() || tid;
      const name = (raw.ItemName || '').trim();
      if (isBlacklistedStwItem(id, name, raw.AssetPath || '')) continue;
      const { primary, fallback } = pickIcons(raw);
      if (!primary) continue;
      const rarity = normalizeRarity(raw.Rarity);
      consider(
        {
          id,
          templateId: tid,
          name,
          itemType: 'Ingredient',
          category: 'Ingredients',
          subType: 'Ingredient',
          rarity,
          tier: extractTier(id, raw.Tier),
          isFounder: false,
          isMythic: false,
          isManager: false,
          iconUrl: primary,
          fallbackIconUrl: fallback,
          description: (raw.ItemDescription || '').trim(),
        },
        `Ingredients::${name.toLowerCase()}`,
      );
    }

    // 8. Account Resources (STW-only — excludes Battle Royale Battle Stars etc.)
    for (const [tid, raw] of Object.entries(resourcesRaw)) {
      rawTotal += 1;
      const id = raw.Name || tid.split(':').pop() || tid;
      const name = (raw.ItemName || '').trim();
      const assetPath = raw.AssetPath || '';
      if (isBlacklistedStwItem(id, name, assetPath)) continue;
      if (!assetPath.toLowerCase().includes('savetheworld')) continue;
      if (/athena|battlestar|crown/i.test(id)) continue;
      const { primary, fallback } = pickIcons(raw);
      if (!primary) continue;
      const rarity = normalizeRarity(raw.Rarity);
      consider(
        {
          id,
          templateId: tid,
          name,
          itemType: 'AccountResource',
          category: 'Resources',
          subType: 'Resource',
          rarity,
          tier: 0,
          isFounder: /founder/i.test(id) || /founder/i.test(name),
          isMythic: rarity === 'mythic',
          isManager: false,
          iconUrl: primary,
          fallbackIconUrl: fallback,
          description: (raw.ItemDescription || '').trim(),
        },
        `Resources::${name.toLowerCase()}`,
      );
    }

    // 9. Ammo & Hoverboard
    for (const [tid, raw] of [...Object.entries(ammoRaw), ...Object.entries(vehiclesRaw)]) {
      rawTotal += 1;
      const id = raw.Name || tid.split(':').pop() || tid;
      const name = (raw.ItemName || '').trim();
      if (isBlacklistedStwItem(id, name, raw.AssetPath || '')) continue;
      const { primary, fallback } = pickIcons(raw);
      if (!primary) continue;
      const rarity = normalizeRarity(raw.Rarity);
      consider(
        {
          id,
          templateId: tid,
          name,
          itemType: raw.Type || 'Ammo',
          category: 'Ammo',
          subType: raw.Type === 'PersonalVehicle' ? 'Hoverboard' : 'Ammo',
          rarity,
          tier: 0,
          isFounder: false,
          isMythic: false,
          isManager: false,
          iconUrl: primary,
          fallbackIconUrl: fallback,
          description: (raw.ItemDescription || '').trim(),
        },
        `Ammo::${name.toLowerCase()}`,
      );
    }

    // 10. STW Llamas & Caches (CardPacks)
    for (const [tid, raw] of Object.entries(cardPacksRaw)) {
      rawTotal += 1;
      const id = raw.Name || tid.split(':').pop() || tid;
      const name = (raw.ItemName || '').trim();
      const assetPath = raw.AssetPath || '';
      if (isBlacklistedStwItem(id, name, assetPath)) continue;
      if (!assetPath.toLowerCase().includes('savetheworld')) continue;
      if (/debug|test|grant|bundle_hidden/i.test(id)) continue;
      const { primary, fallback } = pickIcons(raw);
      if (!primary) continue;
      const rarity = normalizeRarity(raw.Rarity);
      consider(
        {
          id,
          templateId: tid,
          name,
          itemType: 'CardPack',
          category: 'Llamas',
          subType: /cache/i.test(name) ? 'Cache' : 'Llama',
          rarity,
          tier: 0,
          isFounder: /founder/i.test(id) || /founder/i.test(name),
          isMythic: rarity === 'mythic',
          isManager: false,
          iconUrl: primary,
          fallbackIconUrl: fallback,
          description: (raw.ItemDescription || '').trim(),
        },
        `Llamas::${name.toLowerCase()}`,
      );
    }

    const items = Array.from(bestByKey.values());
    const index: StwIndexFile = {
      schemaVersion: META_SCHEMA_VERSION,
      fetchedAt: new Date().toISOString(),
      source: 'PegLegFN/PegLegResources (official STW exports)',
      rawTotal,
      excludedCount: Math.max(0, rawTotal - items.length),
      items,
    };

    try {
      const tmp = `${META_CACHE_FILE}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(index), 'utf8');
      fs.renameSync(tmp, META_CACHE_FILE);
    } catch {
      // Keep in memory
    }
    indexMem = index;
    return index;
  })().finally(() => {
    loadPromise = null;
  });

  return loadPromise;
}

export function getStwCacheStats(): StwCacheStats {
  ensureDirs();
  let iconFilesCached = 0;
  try {
    iconFilesCached = fs.readdirSync(ICONS_DIR).filter((f) => f.endsWith('.png')).length;
  } catch {
    iconFilesCached = 0;
  }
  const idx =
    indexMem && indexMem.schemaVersion === META_SCHEMA_VERSION
      ? indexMem
      : (() => {
          if (!fs.existsSync(META_CACHE_FILE)) return null;
          try {
            const parsed = JSON.parse(fs.readFileSync(META_CACHE_FILE, 'utf8')) as StwIndexFile;
            if (parsed?.schemaVersion === META_SCHEMA_VERSION && Array.isArray(parsed.items)) {
              indexMem = parsed;
              return parsed;
            }
          } catch {
            return null;
          }
          return null;
        })();

  if (!idx) {
    return {
      metadataCached: false,
      metadataCount: 0,
      deduplicatedExcluded: 0,
      iconFilesCached,
      fetchedAt: null,
      schemaVersion: META_SCHEMA_VERSION,
      byCategory: emptyCounts(),
      source: 'PegLegFN/PegLegResources (official STW exports)',
    };
  }
  return {
    metadataCached: true,
    metadataCount: idx.items.length,
    deduplicatedExcluded: idx.excludedCount,
    iconFilesCached,
    fetchedAt: idx.fetchedAt,
    schemaVersion: idx.schemaVersion,
    byCategory: computeCounts(idx.items),
    source: idx.source,
  };
}

const phRejectedStwIds = new Set<string>();

async function fetchStwIcon(item: StwItemMetadata): Promise<{ buffer: Buffer | null; hit: boolean; isPh: boolean }> {
  if (phRejectedStwIds.has(item.id) || isPlaceholderIconUrl(item.iconUrl) || isPlaceholderIconUrl(item.id)) {
    phRejectedStwIds.add(item.id);
    return { buffer: null, hit: true, isPh: true };
  }
  ensureDirs();
  const filePath = path.join(ICONS_DIR, safeIconFilename(item.id));
  if (fs.existsSync(filePath)) {
    try {
      const buf = fs.readFileSync(filePath);
      if (buf.length > 64) {
        if (await isPinkPlaceholderIconBuffer(buf)) {
          phRejectedStwIds.add(item.id);
          try {
            fs.unlinkSync(filePath);
          } catch {
            // Ignore unlink error
          }
          return { buffer: null, hit: true, isPh: true };
        }
        return { buffer: buf, hit: true, isPh: false };
      }
    } catch {
      // Re-fetch
    }
  }
  const urls = [item.iconUrl, item.fallbackIconUrl].filter(
    (u): u is string => Boolean(u && !failedIconUrls.has(u) && !isPlaceholderIconUrl(u)),
  );
  if (urls.length === 0) return { buffer: null, hit: true, isPh: false };

  let sawPh = false;
  for (const u of urls) {
    try {
      const resp = await fetch(u, {
        headers: { 'User-Agent': 'ProjectR-STW-Armory/1.0' },
        signal: AbortSignal.timeout(4000),
      });
      if (!resp.ok) {
        failedIconUrls.add(u);
        continue;
      }
      const arr = await resp.arrayBuffer();
      const buf = Buffer.from(arr);
      if (buf.length > 64) {
        if (await isPinkPlaceholderIconBuffer(buf)) {
          sawPh = true;
          failedIconUrls.add(u);
          continue;
        }
        try {
          fs.writeFileSync(filePath, buf);
        } catch {
          // Ignore cache write errors
        }
        return { buffer: buf, hit: false, isPh: false };
      }
    } catch {
      failedIconUrls.add(u);
    }
  }
  if (sawPh) {
    phRejectedStwIds.add(item.id);
    return { buffer: null, hit: false, isPh: true };
  }
  return { buffer: null, hit: false, isPh: false };
}

function sortStwItems(items: StwItemMetadata[], sort: StwSortMode): StwItemMetadata[] {
  return [...items].sort((a, b) => {
    if (sort === 'alphabetical') return a.name.localeCompare(b.name);
    if (sort === 'tier') {
      const tDiff = b.tier - a.tier;
      if (tDiff !== 0) return tDiff;
    }
    if (sort === 'subtype') {
      const sDiff = a.subType.localeCompare(b.subType);
      if (sDiff !== 0) return sDiff;
    }
    const fDiff = Number(b.isFounder) - Number(a.isFounder);
    if (fDiff !== 0 && sort === 'rarity') return fDiff;
    const rDiff = (RARITY_RANK[b.rarity] ?? 1) - (RARITY_RANK[a.rarity] ?? 1);
    if (rDiff !== 0) return rDiff;
    const tDiff = b.tier - a.tier;
    if (tDiff !== 0) return tDiff;
    return a.name.localeCompare(b.name);
  });
}

function matchesStwCategory(item: StwItemMetadata, cat: StwCategoryFilter): boolean {
  switch (cat) {
    case 'all':
      return true;
    case 'founders':
      return item.isFounder || item.isMythic;
    case 'heroes':
      return item.category === 'Heroes';
    case 'ranged':
      return item.category === 'Ranged Weapons';
    case 'melee':
      return item.category === 'Melee Weapons';
    case 'traps':
      return item.category === 'Traps';
    case 'survivors':
      return item.category === 'Survivors';
    case 'defenders':
      return item.category === 'Defenders';
    case 'team_perks':
      return item.category === 'Team Perks';
    case 'gadgets':
      return item.category === 'Gadgets';
    case 'ingredients':
      return item.category === 'Ingredients';
    case 'resources':
      return item.category === 'Resources';
    case 'ammo':
      return item.category === 'Ammo';
    case 'llamas':
      return item.category === 'Llamas';
  }
}

export async function renderStwCollage(req: StwRenderRequest = {}): Promise<StwRenderResult> {
  const startedAt = Date.now();
  const warnings: string[] = [];
  const index = await getStwIndex(false);
  const vault = getVault();
  const categoryFilter: StwCategoryFilter = req.category || 'all';
  const sortMode: StwSortMode = req.sort || 'rarity';
  const theme: StwTheme = req.theme === 'fortnite_gg' ? 'fortnite_gg' : 'ak47';
  const foundersOnly = Boolean(req.foundersOnly || categoryFilter === 'founders');
  const displayName = (req.displayNameOverride || vault.displayName || 'ProjectRPlayer').trim();

  const counts = computeCounts(index.items);
  const filtered = index.items.filter((it) => {
    if (foundersOnly && !(it.isFounder || it.isMythic)) return false;
    return matchesStwCategory(it, categoryFilter);
  });

  const sections: Array<{ title: string; items: StwItemMetadata[]; accent: string }> = [];
  if (categoryFilter === 'all' && !foundersOnly) {
    const ordered: Array<{ label: string; accent: string; match: (m: StwItemMetadata) => boolean }> = [
      { label: 'Heroes — Soldiers', accent: '#f97316', match: (m) => m.category === 'Heroes' && m.subType === 'Soldier' },
      { label: 'Heroes — Constructors', accent: '#facc15', match: (m) => m.category === 'Heroes' && m.subType === 'Constructor' },
      { label: 'Heroes — Ninjas', accent: '#22d3ee', match: (m) => m.category === 'Heroes' && m.subType === 'Ninja' },
      { label: 'Heroes — Outlanders', accent: '#a78bfa', match: (m) => m.category === 'Heroes' && m.subType === 'Outlander' },
      { label: 'Ranged — Assault Rifles', accent: '#38bdf8', match: (m) => m.category === 'Ranged Weapons' && m.subType === 'Assault Rifle' },
      { label: 'Ranged — SMGs', accent: '#60a5fa', match: (m) => m.category === 'Ranged Weapons' && m.subType === 'SMG' },
      { label: 'Ranged — Shotguns', accent: '#fb7185', match: (m) => m.category === 'Ranged Weapons' && m.subType === 'Shotgun' },
      { label: 'Ranged — Snipers & Bows', accent: '#34d399', match: (m) => m.category === 'Ranged Weapons' && m.subType === 'Sniper' },
      { label: 'Ranged — Pistols', accent: '#fbbf24', match: (m) => m.category === 'Ranged Weapons' && m.subType === 'Pistol' },
      { label: 'Ranged — Explosives & Launchers', accent: '#ef4444', match: (m) => m.category === 'Ranged Weapons' && m.subType === 'Explosive' },
      { label: 'Melee — Swords', accent: '#e879f9', match: (m) => m.category === 'Melee Weapons' && m.subType === 'Sword' },
      { label: 'Melee — Hardware', accent: '#fb923c', match: (m) => m.category === 'Melee Weapons' && m.subType === 'Hardware' },
      { label: 'Melee — Axes', accent: '#a3e635', match: (m) => m.category === 'Melee Weapons' && m.subType === 'Axe' },
      { label: 'Melee — Spears', accent: '#2dd4bf', match: (m) => m.category === 'Melee Weapons' && m.subType === 'Spear' },
      { label: 'Melee — Clubs', accent: '#f59e0b', match: (m) => m.category === 'Melee Weapons' && m.subType === 'Club' },
      { label: 'Melee — Scythes', accent: '#c084fc', match: (m) => m.category === 'Melee Weapons' && m.subType === 'Scythe' },
      { label: 'Traps', accent: '#10b981', match: (m) => m.category === 'Traps' },
      { label: 'Lead Survivors', accent: '#f5c542', match: (m) => m.category === 'Survivors' && m.isManager },
      { label: 'Survivors', accent: '#94a3b8', match: (m) => m.category === 'Survivors' && !m.isManager },
      { label: 'Defenders', accent: '#818cf8', match: (m) => m.category === 'Defenders' },
      { label: 'Team Perks', accent: '#f43f5e', match: (m) => m.category === 'Team Perks' },
      { label: 'Gadgets', accent: '#06b6d4', match: (m) => m.category === 'Gadgets' },
      { label: 'Ingredients & Crafting Materials', accent: '#84cc16', match: (m) => m.category === 'Ingredients' },
      { label: 'Evolution & Account Resources', accent: '#eab308', match: (m) => m.category === 'Resources' },
      { label: 'Ammo & Hoverboard', accent: '#cbd5e1', match: (m) => m.category === 'Ammo' },
      { label: 'Llamas & Caches', accent: '#ec4899', match: (m) => m.category === 'Llamas' },
    ];
    for (const { label, accent, match } of ordered) {
      const catItems = sortStwItems(filtered.filter(match), sortMode);
      if (catItems.length > 0) {
        sections.push({ title: label, items: catItems, accent });
      }
    }
  } else {
    const label = foundersOnly
      ? "Founder's & Mythic Highlights"
      : categoryFilter.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    sections.push({ title: label, items: sortStwItems(filtered, sortMode), accent: '#f5c542' });
  }

  const rawRendered = sections.flatMap((s) => s.items);
  // Concurrent icon fetches first so pink "PH" placeholder items are completely cut before layout
  const iconMap = new Map<string, Buffer>();
  const cutPhIds = new Set<string>();
  let cacheHits = 0;
  let cacheMisses = 0;
  const rawUniqueItems = Array.from(new Map(rawRendered.map((i) => [i.id, i])).values());
  const CONCURRENCY = 28;
  for (let i = 0; i < rawUniqueItems.length; i += CONCURRENCY) {
    const batch = rawUniqueItems.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async (item) => {
        const res = await fetchStwIcon(item);
        if (res.hit) cacheHits += 1;
        else cacheMisses += 1;
        if (res.isPh) cutPhIds.add(item.id);
        else if (res.buffer) iconMap.set(item.id, res.buffer);
      }),
    );
  }

  const cleanSections = sections
    .map((sec) => ({
      ...sec,
      items: sec.items.filter((it) => !cutPhIds.has(it.id)),
    }))
    .filter((sec) => sec.items.length > 0);
  const allRendered = cleanSections.flatMap((s) => s.items);
  const uniqueItems = Array.from(new Map(allRendered.map((i) => [i.id, i])).values());
  const cleanCounts = computeCounts(index.items.filter((it) => !cutPhIds.has(it.id) && !phRejectedStwIds.has(it.id)));
  const totalSlots = allRendered.length;
  const excludedTotal = index.excludedCount + cutPhIds.size;

  let TILE_SIZE: number;
  let cols: number;
  if (totalSlots <= 36) {
    TILE_SIZE = 136;
    cols = 6;
  } else if (totalSlots <= 100) {
    TILE_SIZE = 112;
    cols = 8;
  } else if (totalSlots <= 240) {
    TILE_SIZE = 96;
    cols = 12;
  } else if (totalSlots <= 600) {
    TILE_SIZE = 76;
    cols = 16;
  } else {
    TILE_SIZE = 62;
    cols = 20;
  }

  const GAP = TILE_SIZE >= 96 ? 6 : 4;
  const PADDING = 28;
  const SECTION_HEAD_H = 42;
  const FOOTER_H = 52;
  const canvasW = Math.max(980, PADDING * 2 + cols * TILE_SIZE + (cols - 1) * GAP);

  const pills: Array<{ label: string; count: number; color: string }> = [
    { label: 'HEROES', count: cleanCounts.heroes, color: '#f97316' },
    { label: 'RANGED', count: cleanCounts.ranged, color: '#38bdf8' },
    { label: 'MELEE', count: cleanCounts.melee, color: '#e879f9' },
    { label: 'TRAPS', count: cleanCounts.traps, color: '#10b981' },
    { label: 'SURVIVORS', count: cleanCounts.survivors, color: '#f5c542' },
    { label: 'DEFENDERS', count: cleanCounts.defenders, color: '#818cf8' },
    { label: 'TEAM PERKS', count: cleanCounts.teamPerks, color: '#f43f5e' },
    { label: 'GADGETS', count: cleanCounts.gadgets, color: '#06b6d4' },
    { label: 'INGREDIENTS', count: cleanCounts.ingredients, color: '#84cc16' },
    { label: 'RESOURCES', count: cleanCounts.resources, color: '#eab308' },
    { label: 'AMMO & BOARD', count: cleanCounts.ammo, color: '#cbd5e1' },
    { label: 'LLAMAS', count: cleanCounts.llamas, color: '#ec4899' },
    { label: 'FOUNDER/MYTHIC', count: cleanCounts.founders, color: '#f5c542' },
  ];

  const pillCols = canvasW >= 1300 ? 7 : 5;
  const pillRows = Math.ceil(pills.length / pillCols);
  const pillGap = 7;
  const pillH = 44;
  const pillStartY = 124;
  const headerBoxH = pillStartY - 18 + pillRows * pillH + (pillRows - 1) * pillGap + 18;
  const effectiveHeaderH = 18 + headerBoxH + 18;

  let cursorY = effectiveHeaderH + 12;
  const layoutSections = cleanSections.map((sec) => {
    const rows = Math.max(1, Math.ceil(sec.items.length / cols));
    const y = cursorY;
    cursorY += SECTION_HEAD_H + rows * TILE_SIZE + Math.max(0, rows - 1) * GAP + 18;
    return { ...sec, y };
  });
  const canvasH = Math.max(420, cursorY + FOOTER_H);
  void counts;
  const phCutCount = cutPhIds.size;

  // Pre-resize icons in batches
  const iconDim = Math.max(24, TILE_SIZE - 10);
  const resizedMap = new Map<string, Buffer>();
  const RESIZE_BATCH = 96;
  for (let i = 0; i < uniqueItems.length; i += RESIZE_BATCH) {
    const batch = uniqueItems.slice(i, i + RESIZE_BATCH);
    await Promise.all(
      batch.map(async (item) => {
        const raw = iconMap.get(item.id);
        if (!raw) return;
        try {
          const out = await sharp(raw)
            .resize(iconDim, iconDim, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
            .png({ compressionLevel: 1 })
            .toBuffer();
          resizedMap.set(item.id, out);
        } catch {
          // Skip invalid PNG
        }
      }),
    );
  }

  const bgColor = theme === 'fortnite_gg' ? '#0b1120' : '#09090b';
  const statsLine = `STW PL ${vault.stwPowerLevel}  •  TWINE PEAKS ${vault.stwTwinePeaksUnlocked ? 'UNLOCKED' : 'LOCKED'}  •  ${vault.stats.stwMissionsCompleted.toLocaleString()} MISSIONS  •  ${vault.vbucks.toLocaleString()} V-BUCKS  •  SEASON ${vault.buildVersion}  •  ${excludedTotal.toLocaleString()} DUPES / PH / UNRELEASED EXCLUDED`;

  const innerPillW = canvasW - PADDING * 2 - 44;
  const pw = Math.floor((innerPillW - pillGap * (pillCols - 1)) / pillCols);
  const pillsSvg = pills
    .map((p, idx) => {
      const r = Math.floor(idx / pillCols);
      const c = idx % pillCols;
      const x = PADDING + 22 + c * (pw + pillGap);
      const y = pillStartY + r * (pillH + pillGap);
      return `<rect x="${x}" y="${y}" width="${pw}" height="${pillH}" rx="7" fill="#0f172a" stroke="${p.color}" stroke-opacity="0.45" stroke-width="1"/>
      <text x="${x + 10}" y="${y + 17}" fill="#94a3b8" font-family="sans-serif" font-size="9.5" font-weight="700" letter-spacing="0.4">${escapeXml(p.label)}</text>
      <text x="${x + 10}" y="${y + 34}" fill="${p.color}" font-family="sans-serif" font-size="15" font-weight="800">${p.count.toLocaleString()}</text>`;
    })
    .join('');

  const sectionHeadersSvg = layoutSections
    .map((sec) => {
      return `<rect x="${PADDING}" y="${sec.y + 8}" width="5" height="22" rx="2.5" fill="${sec.accent}"/>
      <text x="${PADDING + 14}" y="${sec.y + 25}" fill="#f8fafc" font-family="sans-serif" font-size="16" font-weight="800" letter-spacing="0.4">${escapeXml(sec.title.toUpperCase())}</text>
      <text x="${canvasW - PADDING}" y="${sec.y + 24}" text-anchor="end" fill="#94a3b8" font-family="monospace" font-size="12" font-weight="700">${sec.items.length.toLocaleString()} UNIQUE</text>
      <line x1="${PADDING}" y1="${sec.y + 34}" x2="${canvasW - PADDING}" y2="${sec.y + 34}" stroke="#27272a" stroke-width="1"/>`;
    })
    .join('');

  const tileBackgroundsSvg: string[] = [];
  const labelOverlaysSvg: string[] = [];
  const composites: OverlayOptions[] = [];

  for (const sec of layoutSections) {
    sec.items.forEach((item, idx) => {
      const r = Math.floor(idx / cols);
      const c = idx % cols;
      const x = PADDING + c * (TILE_SIZE + GAP);
      const y = sec.y + SECTION_HEAD_H + r * (TILE_SIZE + GAP);
      const pal = RARITY_PALETTE[item.rarity] || RARITY_PALETTE['common'];
      const gradId = `g_${item.rarity}`;
      tileBackgroundsSvg.push(
        `<rect x="${x}" y="${y}" width="${TILE_SIZE}" height="${TILE_SIZE}" rx="6" fill="url(#${gradId})" stroke="${item.isFounder ? '#f5c542' : pal.border}" stroke-opacity="${item.isFounder ? '0.95' : '0.65'}" stroke-width="${item.isFounder ? '1.6' : '1'}"/>`,
      );

      const resized = resizedMap.get(item.id);
      if (resized) {
        composites.push({
          input: resized,
          left: x + Math.floor((TILE_SIZE - iconDim) / 2),
          top: y + Math.floor((TILE_SIZE - iconDim) / 2) - (TILE_SIZE >= 76 ? 4 : 0),
        });
      }

      if (TILE_SIZE >= 62) {
        const label = truncateText(item.name, TILE_SIZE >= 112 ? 17 : TILE_SIZE >= 96 ? 13 : 10);
        const fontSize = TILE_SIZE >= 112 ? 10 : TILE_SIZE >= 96 ? 9 : 7.5;
        labelOverlaysSvg.push(
          `<rect x="${x + 1}" y="${y + TILE_SIZE - 18}" width="${TILE_SIZE - 2}" height="17" rx="4" fill="#000000" fill-opacity="0.76"/>` +
            `<text x="${x + TILE_SIZE / 2}" y="${y + TILE_SIZE - 6}" text-anchor="middle" fill="#f8fafc" font-family="sans-serif" font-size="${fontSize}" font-weight="700">${escapeXml(label)}</text>`,
        );
      }

      if (item.tier > 0 && TILE_SIZE >= 62) {
        const badgeText = item.tier === 5 ? '144' : `T${item.tier}`;
        labelOverlaysSvg.push(
          `<rect x="${x + 3}" y="${y + 3}" width="${badgeText.length * 6 + 6}" height="13" rx="3" fill="#000000" fill-opacity="0.8"/>` +
            `<text x="${x + 3 + (badgeText.length * 6 + 6) / 2}" y="${y + 12.5}" text-anchor="middle" fill="${item.tier === 5 ? '#f5c542' : '#e2e8f0'}" font-family="monospace" font-size="8.5" font-weight="800">${badgeText}</text>`,
        );
      }
      if (item.isFounder && TILE_SIZE >= 62) {
        labelOverlaysSvg.push(
          `<circle cx="${x + TILE_SIZE - 9}" cy="${y + 9}" r="6" fill="#f5c542"/>` +
            `<text x="${x + TILE_SIZE - 9}" y="${y + 12}" text-anchor="middle" fill="#000" font-family="sans-serif" font-size="8.5" font-weight="900">F</text>`,
        );
      }
    });
  }

  const gradDefs = Object.entries(RARITY_PALETTE)
    .map(
      ([k, p]) =>
        `<linearGradient id="g_${k}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${p.top}"/><stop offset="100%" stop-color="${p.bottom}"/></linearGradient>`,
    )
    .join('');

  const baseSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${canvasW}" height="${canvasH}">
    <defs>${gradDefs}</defs>
    <rect width="100%" height="100%" fill="${bgColor}"/>
    <rect x="${PADDING}" y="18" width="${canvasW - PADDING * 2}" height="${headerBoxH}" rx="12" fill="#111827" stroke="#27272a" stroke-width="1.2"/>
    <text x="${PADDING + 22}" y="52" fill="#ffffff" font-family="sans-serif" font-size="24" font-weight="900" letter-spacing="0.4">${escapeXml(displayName.toUpperCase())} — SAVE THE WORLD ARMORY</text>
    <text x="${PADDING + 22}" y="76" fill="#f5c542" font-family="sans-serif" font-size="11.5" font-weight="800" letter-spacing="0.5">PROJECT R  •  OFFICIAL EPIC STW CATALOG  •  MAX TIER &amp; DEDUPLICATED</text>
    <text x="${canvasW - PADDING - 22}" y="52" text-anchor="end" fill="#e2e8f0" font-family="sans-serif" font-size="13" font-weight="800">PL ${vault.stwPowerLevel}  •  ${allRendered.length.toLocaleString()} SHOWN / ${index.items.length.toLocaleString()} UNIQUE STW</text>
    <text x="${PADDING + 22}" y="102" fill="#38bdf8" font-family="sans-serif" font-size="10.5" font-weight="800" letter-spacing="0.2">${escapeXml(statsLine)}</text>
    ${pillsSvg}
    ${sectionHeadersSvg}
    ${tileBackgroundsSvg.join('')}
    <text x="${PADDING}" y="${canvasH - 22}" fill="#71717a" font-family="monospace" font-size="11">${allRendered.length.toLocaleString()} UNIQUE OFFICIAL STW ITEMS  •  ${excludedTotal.toLocaleString()} DUPES / TBD / PH / UNRELEASED EXCLUDED${phCutCount > 0 ? ` (${phCutCount} PH CUT)` : ''}</text>
    <text x="${canvasW - PADDING}" y="${canvasH - 22}" text-anchor="end" fill="#71717a" font-family="monospace" font-size="11">PROJECT R • ${escapeXml(new Date().toISOString().slice(0, 10))}</text>
  </svg>`;

  const labelSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${canvasW}" height="${canvasH}">${labelOverlaysSvg.join('')}</svg>`;

  const buffer = await sharp(Buffer.from(baseSvg))
    .composite([...composites, { input: Buffer.from(labelSvg), top: 0, left: 0 }])
    .png({ compressionLevel: 6 })
    .toBuffer();

  const slug = displayName.toLowerCase().replace(/[^a-z0-9_-]+/g, '_').slice(0, 28) || 'player';
  const filename = `projectr_stw_${slug}_${categoryFilter}.png`;

  return {
    buffer,
    summary: {
      displayName,
      totalItems: index.items.length - phCutCount,
      displayedItems: allRendered.length,
      deduplicatedExcluded: excludedTotal,
      counts: cleanCounts,
      width: canvasW,
      height: canvasH,
      bytes: buffer.length,
      mimeType: 'image/png',
      filename,
      elapsedMs: Date.now() - startedAt,
      cacheHits,
      cacheMisses,
      warnings: phCutCount > 0 ? [...warnings, `Cut ${phCutCount} item(s) with pink "PH" placeholder icons.`] : warnings,
    },
  };
}
