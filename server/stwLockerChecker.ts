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
const STW_RAW_GITHUB_BASE = 'https://raw.githubusercontent.com/PegLegFN/PegLegResources/major/GameAssets/';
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
      const rel = `NamedItems/${filename}`;
      let lastStatus = 0;
      for (const base of [STW_CDN_BASE, STW_RAW_GITHUB_BASE]) {
        try {
          const resp = await fetch(`${base}${rel}`, {
            headers: { 'User-Agent': 'ProjectR-STW-Armory/1.0' },
            signal: AbortSignal.timeout(20000),
          });
          if (resp.ok) return (await resp.json()) as Record<string, RawStwItem>;
          lastStatus = resp.status;
        } catch {
          // Try the next mirror.
        }
      }
      throw new Error(`Failed to fetch STW ${filename} (HTTP ${lastStatus})`);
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
  const urls = [item.iconUrl, item.fallbackIconUrl]
    .filter((u): u is string => Boolean(u && !failedIconUrls.has(u) && !isPlaceholderIconUrl(u)))
    .flatMap((u) => (u.startsWith(STW_CDN_BASE) ? [u, `${STW_RAW_GITHUB_BASE}${u.slice(STW_CDN_BASE.length)}`] : [u]));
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

  const cols =
    totalSlots <= 24 ? 6
    : totalSlots <= 90 ? 8
    : totalSlots <= 260 ? 10
    : totalSlots <= 700 ? 14
    : 20;
  const TILE_SIZE =
    totalSlots <= 24 ? 172
    : totalSlots <= 90 ? 144
    : totalSlots <= 260 ? 124
    : totalSlots <= 700 ? 100
    : 76;
  const GAP = TILE_SIZE >= 96 ? 10 : 6;
  const PADDING = 24;
  const HEADER_CARD_H = theme === 'ak47' ? 132 : 108;
  const HEADER_H = HEADER_CARD_H + 54;
  const SECTION_HEAD_H = 40;
  const FOOTER_H = 42;
  const canvasW = Math.max(1140, PADDING * 2 + cols * TILE_SIZE + (cols - 1) * GAP);

  let cursorY = HEADER_H;
  const layoutSections = cleanSections.map((sec) => {
    const rows = Math.max(1, Math.ceil(sec.items.length / cols));
    const y = cursorY;
    cursorY += SECTION_HEAD_H + rows * TILE_SIZE + Math.max(0, rows - 1) * GAP + 16;
    return { ...sec, y };
  });
  const canvasH = Math.max(HEADER_H + TILE_SIZE + FOOTER_H + PADDING, cursorY + FOOTER_H + 10);
  const phCutCount = cutPhIds.size;
  void counts;

  // Pre-resize icons in batches
  const iconDim = Math.max(24, TILE_SIZE >= 120 ? TILE_SIZE - 26 : TILE_SIZE - 16);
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

  const bgHex = theme === 'ak47' ? '#0b0e14' : '#0f172a';
  const accentHex = '#f5c542';
  const paletteDefs = Object.entries(RARITY_PALETTE)
    .map(
      ([k, pal]) => `<linearGradient id="stw_g_${k}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${pal.top}"/>
        <stop offset="100%" stop-color="${pal.bottom}"/>
      </linearGradient>`,
    )
    .join('');

  const pills = [
    { label: 'Heroes', val: cleanCounts.heroes, col: '#38bdf8' },
    { label: 'Ranged', val: cleanCounts.ranged, col: '#f59e0b' },
    { label: 'Melee', val: cleanCounts.melee, col: '#e879f9' },
    { label: 'Traps', val: cleanCounts.traps, col: '#10b981' },
    { label: 'Survivors', val: cleanCounts.survivors, col: '#facc15' },
    { label: 'Defenders', val: cleanCounts.defenders, col: '#818cf8' },
    { label: "Founder's", val: cleanCounts.founders, col: '#f5c542' },
  ];
  const pillW = Math.floor((canvasW - PADDING * 2 - (pills.length - 1) * 8) / pills.length);
  const pillsSvg = pills
    .map((p, idx) => {
      const px = PADDING + idx * (pillW + 8);
      const py = PADDING + HEADER_CARD_H + 10;
      return `<g>
        <rect x="${px}" y="${py}" width="${pillW}" height="32" rx="8" fill="#131924" stroke="rgba(255,255,255,0.08)" stroke-width="1"/>
        <circle cx="${px + 12}" cy="${py + 16}" r="3.5" fill="${p.col}"/>
        <text x="${px + 22}" y="${py + 20}" fill="#cbd5e1" font-family="Arial, sans-serif" font-size="11" font-weight="600">${escapeXml(p.label)}</text>
        <text x="${px + pillW - 10}" y="${py + 20}" text-anchor="end" fill="#ffffff" font-family="Arial, sans-serif" font-size="11.5" font-weight="700">${p.val.toLocaleString()}</text>
      </g>`;
    })
    .join('');

  const sectionHeadersSvg = layoutSections
    .map(
      (sec) => `
    <g>
      <rect x="${PADDING}" y="${sec.y + 8}" width="5" height="${SECTION_HEAD_H - 18}" rx="2.5" fill="${sec.accent}"/>
      <text x="${PADDING + 14}" y="${sec.y + SECTION_HEAD_H - 12}" fill="#f8fafc" font-family="Arial, sans-serif" font-size="16.5" font-weight="700">${escapeXml(sec.title)}</text>
      <text x="${canvasW - PADDING}" y="${sec.y + SECTION_HEAD_H - 12}" text-anchor="end" fill="${sec.accent}" font-family="Arial, sans-serif" font-size="12" font-weight="700">${sec.items.length.toLocaleString()} items</text>
      <line x1="${PADDING}" y1="${sec.y + SECTION_HEAD_H - 3}" x2="${canvasW - PADDING}" y2="${sec.y + SECTION_HEAD_H - 3}" stroke="rgba(255,255,255,0.09)" stroke-width="1"/>
    </g>`,
    )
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
      const rk = normalizeRarity(item.rarity);
      const pal = RARITY_PALETTE[rk] || RARITY_PALETTE.common;
      const rx = TILE_SIZE >= 96 ? 12 : 8;

      tileBackgroundsSvg.push(
        `<rect x="${x}" y="${y}" width="${TILE_SIZE}" height="${TILE_SIZE}" rx="${rx}" fill="url(#stw_g_${rk})" stroke="${item.isFounder ? '#f5c542' : pal.border}" stroke-opacity="${item.isFounder ? '0.85' : '0.45'}" stroke-width="${item.isFounder ? 1.8 : 1}"/>`,
      );

      const resized = resizedMap.get(item.id);
      if (resized) {
        composites.push({
          input: resized,
          left: x + Math.floor((TILE_SIZE - iconDim) / 2),
          top: y + 6,
        });
      }

      const bandH = Math.max(22, Math.round(TILE_SIZE * 0.27));
      const maxChars = TILE_SIZE >= 140 ? 18 : TILE_SIZE >= 100 ? 14 : 11;
      const nameFs = TILE_SIZE >= 140 ? 11.5 : TILE_SIZE >= 100 ? 10 : 8.5;
      const subText = item.subType || item.category;
      const topBadge = item.isFounder
        ? 'FOUNDER'
        : foundersOnly && item.tier === 5
          ? 'PL 144'
          : item.isMythic
            ? 'MYTHIC'
            : null;
      const badgeSvg = topBadge
        ? `<rect x="${x + 6}" y="${y + 6}" width="${Math.min(TILE_SIZE - 12, topBadge.length * 6.8 + 12)}" height="16" rx="8" fill="${item.isFounder ? '#f5c542' : '#fb923c'}"/>
           <text x="${x + 12}" y="${y + 17}" fill="#111827" font-family="Arial, sans-serif" font-size="8.5" font-weight="800">${escapeXml(topBadge)}</text>`
        : '';

      labelOverlaysSvg.push(`<g>
        <rect x="${x}" y="${y + TILE_SIZE - bandH}" width="${TILE_SIZE}" height="${bandH}" fill="rgba(7,10,16,0.82)"/>
        <text x="${x + 7}" y="${y + TILE_SIZE - bandH + Math.round(nameFs * 1.15)}" fill="#f8fafc" font-family="Arial, sans-serif" font-size="${nameFs}" font-weight="700">${escapeXml(truncateText(item.name, maxChars))}</text>
        <text x="${x + 7}" y="${y + TILE_SIZE - 6}" fill="#94a3b8" font-family="Arial, sans-serif" font-size="${Math.max(7.5, nameFs - 2)}">${escapeXml(truncateText(subText, maxChars + 2))}</text>
        <rect x="${x}" y="${y + TILE_SIZE - 3}" width="${TILE_SIZE}" height="3" fill="${pal.badge}"/>
        ${badgeSvg}
      </g>`);
    });
  }

  const baseSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${canvasW}" height="${canvasH}">
    <defs>${paletteDefs}</defs>
    <rect width="100%" height="100%" fill="${bgHex}"/>
    <rect x="${PADDING}" y="${PADDING}" width="${canvasW - PADDING * 2}" height="${HEADER_CARD_H}" rx="16" fill="#131924" stroke="rgba(255,255,255,0.10)" stroke-width="1.2"/>
    <rect x="${PADDING + 18}" y="${PADDING + 20}" width="6" height="${HEADER_CARD_H - 40}" rx="3" fill="${accentHex}"/>
    <text x="${PADDING + 38}" y="${PADDING + 50}" fill="#ffffff" font-family="Arial, sans-serif" font-size="26" font-weight="800">${escapeXml(displayName)} — Save the World</text>
    <text x="${PADDING + 38}" y="${PADDING + 76}" fill="#94a3b8" font-family="Arial, sans-serif" font-size="13" font-weight="600">Homebase PL ${vault.stwPowerLevel} · Ultimate Founder&apos;s Edition · ${allRendered.length.toLocaleString()} released items displayed</text>
    <text x="${PADDING + 38}" y="${PADDING + 102}" fill="${accentHex}" font-family="Arial, sans-serif" font-size="12" font-weight="700">Twine Peaks ${vault.stwTwinePeaksUnlocked ? 'Unlocked' : 'Locked'} · Storm King Mythics · Zero DevOnly / Zero PH Icons</text>
    ${pillsSvg}
    ${sectionHeadersSvg}
    ${tileBackgroundsSvg.join('')}
    <text x="${PADDING + 10}" y="${canvasH - 16}" fill="#64748b" font-family="Arial, sans-serif" font-size="11">Project R Save the World Checker · Released Items Only</text>
  </svg>`;

  const labelSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${canvasW}" height="${canvasH}">${labelOverlaysSvg.join('')}</svg>`;

  const buffer = await sharp(Buffer.from(baseSvg))
    .composite([...composites, { input: Buffer.from(labelSvg), top: 0, left: 0 }])
    .png({ compressionLevel: 6, palette: false })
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
