import fs from 'node:fs';
import path from 'node:path';
import { bareTemplateId, canonicalizeTemplateId } from './vaultStore.ts';

/**
 * Official Fortnite PNG URLs resolved primarily from the Fortnite.gg API
 * (`https://fortnite.gg/api/items.json` -> `https://fortnite.gg/img/items/{numericId}/icon.png`)
 * with official Fortnite game-file PNG fallbacks only when a Fortnite.gg numeric ID is unavailable.
 * Zero AI-generated imagery. Zero dead template-ID Fortnite.gg URLs.
 */
const FORTNITE_GG_ITEMS_URL = 'https://fortnite.gg/api/items.json';
const FORTNITE_GG_CACHE_FILE = path.resolve('cache', 'cosmetics', 'fortnite_gg_items.json');
const FORTNITE_GG_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export function fortniteGgPngUrl(numericId: string | number): string {
  return `https://fortnite.gg/img/items/${String(numericId).trim()}/icon.png`;
}

/**
 * Verified Fortnite.gg numeric-ID PNGs (and official vbucks.png currency icon).
 * Every cosmetic entry below maps to a live Fortnite.gg `items.json` numeric ID.
 */
export const FORTNITE_PNGS = {
  vbucks: 'https://fortnite-api.com/images/vbuck.png',
  midas: fortniteGgPngUrl(261),            // CID_694_Athena_Commando_M_CatBurglar
  agentPeely: fortniteGgPngUrl(253),       // CID_701_Athena_Commando_M_BananaAgent
  eightBall: fortniteGgPngUrl(380),        // CID_566_Athena_Commando_M_CrazyEight
  renegadeRaider: fortniteGgPngUrl(899),   // CID_028_Athena_Commando_F
  aerialAssault: fortniteGgPngUrl(910),    // CID_017_Athena_Commando_M
  blackKnight: fortniteGgPngUrl(892),      // CID_035_Athena_Commando_M_Medieval
  blackShield: fortniteGgPngUrl(1606),     // BID_004_BlackKnight
  raidersRevenge: fortniteGgPngUrl(2550),  // Pickaxe_Lockjaw
  reaperScythe: fortniteGgPngUrl(2555),    // HalloweenScythe
  starWand: fortniteGgPngUrl(2642),        // Pickaxe_ID_179_StarWand
  mako: fortniteGgPngUrl(1379),            // Glider_Warthog
  takeTheL: fortniteGgPngUrl(4032),        // EID_TakeTheL
  getGriddy: fortniteGgPngUrl(4674),       // EID_Griddles
  midasMemory: fortniteGgPngUrl(3128),     // Wrap_201_CatBurglar
  skullTrooper: fortniteGgPngUrl(897),     // CID_030_Athena_Commando_M_Halloween
  ghoulTrooper: fortniteGgPngUrl(898),     // CID_029_Athena_Commando_F_Halloween
  travisScott: fortniteGgPngUrl(251),      // CID_703_Athena_Commando_M_Cyclone
  spiderMan: fortniteGgPngUrl(9656),       // Character_FearlessFlightHero
  masterChief: fortniteGgPngUrl(3281),     // CID_971_Athena_Commando_M_Jupiter_S0Z6M
  airJordan: fortniteGgPngUrl(23598),      // Shoes_AtlasBrightAttire
  octane: fortniteGgPngUrl(1941),          // BID_619_Turbo
  roseTeamLeader: fortniteGgPngUrl(831),   // CID_096_Athena_Commando_F_Founder
  warpaint: fortniteGgPngUrl(832),         // CID_095_Athena_Commando_M_Founder
  roboRay: fortniteGgPngUrl(4493),         // CID_A_046_Athena_Commando_F_Assembler
  lokBot: fortniteGgPngUrl(4901),          // CID_A_102_Athena_Commando_M_AssembleL
  skirmish: fortniteGgPngUrl(2056),        // BID_033_FounderFemale
  foundersGlider: fortniteGgPngUrl(1323),  // FounderGlider
  soloUmbrella: fortniteGgPngUrl(1495),    // Solo_Umbrella
  theScientist: fortniteGgPngUrl(405),     // CID_540_Athena_Commando_M_MeteorManRemix
  theFoundation: fortniteGgPngUrl(6022),   // CID_A_286_Athena_Commando_M_TurtleNeck
  jonesy: fortniteGgPngUrl(52),            // CID_883_Athena_Commando_M_ChOneJonesy
  briteBomber: fortniteGgPngUrl(883),      // CID_044_Athena_Commando_F_SciPop
  omega: fortniteGgPngUrl(811),            // CID_116_Athena_Commando_M_CarbideBlack
  drift: fortniteGgPngUrl(766),            // CID_161_Athena_Commando_M_Drift
  meowscles: fortniteGgPngUrl(260),        // CID_693_Athena_Commando_M_BuffCat
  raven: fortniteGgPngUrl(825),            // CID_102_Athena_Commando_M_Raven
  battleBus: fortniteGgPngUrl(1016),       // Emoji_BattleBus
} as const;

/**
 * Maps legacy/placeholder template IDs (bare lowercase) to real canonical IDs in Fortnite.gg & Fortnite-API.
 */
export const LEGACY_ID_ALIASES: Record<string, string> = {
  cid_690_athena_commando_m_midas_gold: 'cid_694_athena_commando_m_catburglar',
  cid_028_athena_commando_f_renegaderaider: 'cid_028_athena_commando_f',
  cid_694_athena_commando_m_bananaagent_gold: 'cid_701_athena_commando_m_bananaagent',
  cid_563_athena_commando_m_8ball: 'cid_566_athena_commando_m_crazyeight',
  cid_412_athena_commando_f_raptor: 'cid_397_athena_commando_f_treasurehunterfashion',
  cid_a_406_athena_commando_m_webhead: 'character_fearlessflighthero',
  cid_971_athena_commando_m_jupiter: 'cid_971_athena_commando_m_jupiter_s0z6m',
  pickaxe_id_178_starwand: 'pickaxe_id_179_starwand',
  glider_id_001_shark: 'glider_warthog',
  eid_griddy: 'eid_griddles',
  wrap_042_gold: 'wrap_201_catburglar',
  shoes_airjordan1_chicago: 'shoes_atlasbrightattire',
  carbody_octane_classic: 'bid_619_turbo',
  sparks_guitar_classic: 'sparks_agarbelly_guitar',
  petid_001_dog: 'petcarrier_001_dog',
  petid_002_chameleon: 'petcarrier_002_chameleon',
  petid_003_dragon: 'petcarrier_003_dragon',
  petid_004_hamster: 'petcarrier_004_hamster',
  petid_005_wolf: 'petcarrier_005_wolf',
  petid_006_gingerbread: 'petcarrier_006_gingerbread',
  petid_007_woodsy: 'petcarrier_007_woodsy',
  petid_008_fox: 'petcarrier_008_fox',
  petid_009_cat: 'petcarrier_009_cat',
  bid_tbd_mechanicalengineer_owl: 'bid_533_mechanicalengineer',
};

/**
 * Static Fortnite.gg numeric IDs for the well-known cosmetics used by embeds and tests.
 * Keeps thumbnails stable on clean machines where the local Fortnite.gg cache is absent.
 */
const STATIC_FORTNITE_GG_IDS: Record<string, string> = {
  cid_694_athena_commando_m_catburglar: '261',
  cid_701_athena_commando_m_bananaagent: '253',
  cid_566_athena_commando_m_crazyeight: '380',
  cid_028_athena_commando_f: '899',
  cid_017_athena_commando_m: '910',
  cid_035_athena_commando_m_medieval: '892',
  bid_004_blackknight: '1606',
  pickaxe_lockjaw: '2550',
  halloweenscythe: '2555',
  pickaxe_id_179_starwand: '2642',
  glider_warthog: '1379',
  eid_takethel: '4032',
  eid_griddles: '4674',
  wrap_201_catburglar: '3128',
  cid_030_athena_commando_m_halloween: '897',
  cid_029_athena_commando_f_halloween: '898',
  cid_703_athena_commando_m_cyclone: '251',
  character_fearlessflighthero: '9656',
  cid_971_athena_commando_m_jupiter_s0z6m: '3281',
  shoes_atlasbrightattire: '23598',
  bid_619_turbo: '1941',
  cid_096_athena_commando_f_founder: '831',
  cid_095_athena_commando_m_founder: '832',
  cid_a_046_athena_commando_f_assembler: '4493',
  cid_a_102_athena_commando_m_assemblel: '4901',
  bid_033_founderfemale: '2056',
  founderglider: '1323',
  solo_umbrella: '1495',
  cid_540_athena_commando_m_meteormanremix: '405',
  cid_a_286_athena_commando_m_turtleneck: '6022',
  cid_883_athena_commando_m_chonejonesy: '52',
  cid_044_athena_commando_f_scipop: '883',
  cid_116_athena_commando_m_carbideblack: '811',
  cid_161_athena_commando_m_drift: '766',
  cid_693_athena_commando_m_buffcat: '260',
  cid_102_athena_commando_m_raven: '825',
  emoji_battlebus: '1016',
};

interface CachedMetaRow {
  iconUrl?: string | null;
  fallbackIconUrl?: string | null;
  name?: string;
}

let fortniteGgById: Map<string, string> | null = null;
let fortniteGgLoadPromise: Promise<Map<string, string>> | null = null;
let cachedMetaById: Map<string, string> | null = null;
let cachedMetaByName: Map<string, string> | null = null;
let staticPngsHydrated = false;

function normalizeGgMap(raw: Record<string, unknown>): Map<string, string> {
  const map = new Map<string, string>();
  for (const [id, numVal] of Object.entries(raw)) {
    const cleanId = id.trim().toLowerCase();
    const numStr = String(numVal ?? '').trim();
    if (cleanId && /^\d+$/.test(numStr)) {
      map.set(cleanId, numStr);
    }
  }
  return map;
}

function hydrateLocalFortniteGgMap(): Map<string, string> {
  if (fortniteGgById && fortniteGgById.size > 0) return fortniteGgById;
  fortniteGgById = new Map();
  try {
    if (fs.existsSync(FORTNITE_GG_CACHE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(FORTNITE_GG_CACHE_FILE, 'utf8')) as Record<string, unknown>;
      fortniteGgById = normalizeGgMap(parsed);
    }
  } catch {
    // Will refresh remotely on demand
  }
  return fortniteGgById;
}

/**
 * Fetches and caches the live Fortnite.gg numeric ID map (`https://fortnite.gg/api/items.json`).
 * Returns a lowercase templateId -> numeric Fortnite.gg item ID map.
 */
export async function getFortniteGgItemsMap(forceRefresh = false): Promise<Map<string, string>> {
  if (!forceRefresh) {
    const local = hydrateLocalFortniteGgMap();
    if (local.size > 1000) {
      try {
        const stat = fs.statSync(FORTNITE_GG_CACHE_FILE);
        if (Date.now() - stat.mtimeMs < FORTNITE_GG_MAX_AGE_MS) {
          return local;
        }
      } catch {
        return local;
      }
    }
  }

  if (fortniteGgLoadPromise && !forceRefresh) return fortniteGgLoadPromise;

  fortniteGgLoadPromise = (async () => {
    try {
      const resp = await fetch(FORTNITE_GG_ITEMS_URL, {
        headers: { 'User-Agent': 'ProjectR-LockerChecker/1.0' },
        signal: AbortSignal.timeout(15000),
      });
      if (resp.ok) {
        const raw = (await resp.json()) as Record<string, unknown>;
        const map = normalizeGgMap(raw);
        if (map.size > 1000) {
          fs.mkdirSync(path.dirname(FORTNITE_GG_CACHE_FILE), { recursive: true });
          const tmp = `${FORTNITE_GG_CACHE_FILE}.tmp`;
          fs.writeFileSync(tmp, JSON.stringify(raw), 'utf8');
          fs.renameSync(tmp, FORTNITE_GG_CACHE_FILE);
          fortniteGgById = map;
          staticPngsHydrated = false;
          return map;
        }
      }
    } catch (err) {
      console.warn('Could not refresh fortnite.gg/api/items.json:', err instanceof Error ? err.message : err);
    }
    return hydrateLocalFortniteGgMap();
  })().finally(() => {
    fortniteGgLoadPromise = null;
  });

  return fortniteGgLoadPromise;
}

export function getFortniteGgNumericId(idOrTemplate: string): string | null {
  const rawBare = bareTemplateId(idOrTemplate);
  if (!rawBare) return null;
  const map = hydrateLocalFortniteGgMap();
  if (map.has(rawBare)) return map.get(rawBare)!;
  const alias = LEGACY_ID_ALIASES[rawBare];
  if (alias && map.has(alias)) return map.get(alias)!;
  const staticId = STATIC_FORTNITE_GG_IDS[rawBare] || (alias ? STATIC_FORTNITE_GG_IDS[alias] : undefined);
  if (staticId) return staticId;
  return null;
}

export function getFortniteGgPngForId(idOrTemplate: string): string | null {
  const numId = getFortniteGgNumericId(idOrTemplate);
  return numId ? fortniteGgPngUrl(numId) : null;
}

function hydrateFortniteGgForStaticKey(bareId: string, fallback: string): string {
  const gg = getFortniteGgPngForId(bareId);
  return gg || fallback;
}

function upgradeOfficialPngUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.hostname === 'fortnite.gg') {
      // Only allow numeric Fortnite.gg item PNG URLs (template-ID URLs 404).
      if (/^\/img\/items\/\d+\/icon\.png$/i.test(parsed.pathname)) {
        return parsed.toString();
      }
      return null;
    }
    if (parsed.hostname === 'fortnite-api.com') {
      if (parsed.pathname.endsWith('/smallicon.png')) {
        return `https://fortnite-api.com${parsed.pathname.replace(/\/smallicon\.png$/, '/icon.png')}`;
      }
      if (parsed.pathname.endsWith('/small.png')) {
        return `https://fortnite-api.com${parsed.pathname.replace(/\/small\.png$/, '/large.png')}`;
      }
      if (parsed.pathname.toLowerCase().endsWith('.png')) {
        return parsed.toString();
      }
    }
    if (parsed.hostname === 'cdn.fortnite-api.com' && parsed.pathname.toLowerCase().endsWith('.png')) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function ensureLocalMetaIndex(): void {
  if (cachedMetaById && cachedMetaByName) return;
  cachedMetaById = new Map();
  cachedMetaByName = new Map();
  const metaPath = path.resolve('cache', 'cosmetics', 'metadata_index.json');
  try {
    if (!fs.existsSync(metaPath)) return;
    const raw = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as {
      itemsById?: Record<string, CachedMetaRow>;
    };
    const items = raw.itemsById;
    if (!items || typeof items !== 'object') return;
    for (const [id, entry] of Object.entries(items)) {
      const lowerId = id.trim().toLowerCase();
      const ggUrl = getFortniteGgPngForId(lowerId);
      const apiUrl =
        (entry?.iconUrl ? upgradeOfficialPngUrl(entry.iconUrl) : null) ||
        (entry?.fallbackIconUrl ? upgradeOfficialPngUrl(entry.fallbackIconUrl) : null);
      const best = ggUrl || apiUrl;
      if (!best) continue;
      cachedMetaById.set(lowerId, best);
      if (entry.name) {
        const nameKey = entry.name.trim().toLowerCase();
        if (nameKey && !cachedMetaByName.has(nameKey)) {
          cachedMetaByName.set(nameKey, best);
        }
      }
    }
  } catch {
    // Gracefully fall back
  }
}

export function clearFortniteAssetCache(): void {
  cachedMetaById = null;
  cachedMetaByName = null;
}

export function resolveCosmeticPngUrl(
  templateId: string,
  fallbackName?: string,
  fallbackUrl: string = FORTNITE_PNGS.midas,
): string {
  const bare = bareTemplateId(templateId);
  const alias = LEGACY_ID_ALIASES[bare] || bare;

  // 1. Always prefer live Fortnite.gg numeric PNG when available
  const ggDirect = getFortniteGgPngForId(alias) || getFortniteGgPngForId(bare);
  if (ggDirect) return ggDirect;

  // 2. Check cached metadata index (Fortnite.gg first, then official Fortnite-API PNG)
  ensureLocalMetaIndex();
  const canonBare = bareTemplateId(canonicalizeTemplateId(templateId));
  for (const key of [alias, canonBare, bare]) {
    if (key && cachedMetaById?.has(key)) {
      return cachedMetaById.get(key)!;
    }
  }

  if (fallbackName) {
    const cleanName = fallbackName.trim().toLowerCase();
    if (cachedMetaByName?.has(cleanName)) {
      return cachedMetaByName.get(cleanName)!;
    }
  }

  return fallbackUrl;
}

export function getChapterPngUrl(chapter: number): string {
  if (!staticPngsHydrated) {
    staticPngsHydrated = true;
  }
  switch (Math.trunc(chapter)) {
    case 1:
      return hydrateFortniteGgForStaticKey('cid_035_athena_commando_m_medieval', FORTNITE_PNGS.blackKnight);
    case 2:
      return hydrateFortniteGgForStaticKey('cid_694_athena_commando_m_catburglar', FORTNITE_PNGS.midas);
    case 3:
      return hydrateFortniteGgForStaticKey('cid_a_286_athena_commando_m_turtleneck', FORTNITE_PNGS.theFoundation);
    case 4:
      return hydrateFortniteGgForStaticKey('cid_116_athena_commando_m_carbideblack', FORTNITE_PNGS.omega);
    case 5:
      return hydrateFortniteGgForStaticKey('cid_161_athena_commando_m_drift', FORTNITE_PNGS.drift);
    case 6:
      return hydrateFortniteGgForStaticKey('cid_693_athena_commando_m_buffcat', FORTNITE_PNGS.meowscles);
    case 7:
      return hydrateFortniteGgForStaticKey('cid_102_athena_commando_m_raven', FORTNITE_PNGS.raven);
    case 8:
      return hydrateFortniteGgForStaticKey('cid_540_athena_commando_m_meteormanremix', FORTNITE_PNGS.theScientist);
    default:
      return hydrateFortniteGgForStaticKey('cid_883_athena_commando_m_chonejonesy', FORTNITE_PNGS.jonesy);
  }
}

export function getSeasonPngUrl(version: string): string {
  const clean = version.trim().replace(/^v/i, '');
  if (/^ot/i.test(clean)) return hydrateFortniteGgForStaticKey('cid_096_athena_commando_f_founder', FORTNITE_PNGS.roseTeamLeader);
  const major = Number.parseInt(clean.split('.')[0] || '0', 10);
  if (major <= 10) return getChapterPngUrl(1);
  if (major <= 18) return getChapterPngUrl(2);
  if (major <= 22) return getChapterPngUrl(3);
  if (major <= 27) return getChapterPngUrl(4);
  if (major <= 31) return getChapterPngUrl(5);
  if (major <= 38) return getChapterPngUrl(6);
  return getChapterPngUrl(8);
}

export function getPlatformPngUrl(device: string): string {
  const clean = device.toLowerCase();
  if (clean.includes('xbox')) return hydrateFortniteGgForStaticKey('cid_971_athena_commando_m_jupiter_s0z6m', FORTNITE_PNGS.masterChief);
  if (clean.includes('ps5')) return hydrateFortniteGgForStaticKey('character_fearlessflighthero', FORTNITE_PNGS.spiderMan);
  if (clean.includes('chromebook') || clean.includes('linux')) return getChapterPngUrl(8);
  if (clean.includes('switch')) return hydrateFortniteGgForStaticKey('cid_044_athena_commando_f_scipop', FORTNITE_PNGS.briteBomber);
  if (clean.includes('mac')) return hydrateFortniteGgForStaticKey('cid_044_athena_commando_f_scipop', FORTNITE_PNGS.briteBomber);
  return hydrateFortniteGgForStaticKey('cid_883_athena_commando_m_chonejonesy', FORTNITE_PNGS.jonesy);
}

export function getEventPngUrl(eventName: string): string {
  const clean = eventName.toLowerCase();
  if (clean.includes('blackhole') || clean.includes('end')) return getChapterPngUrl(8);
  if (clean.includes('galactus') || clean.includes('nexus')) return hydrateFortniteGgForStaticKey('character_fearlessflighthero', FORTNITE_PNGS.spiderMan);
  if (clean.includes('doomsday') || clean.includes('device')) return getChapterPngUrl(2);
  if (clean.includes('bigbang') || clean.includes('multiverse')) return getChapterPngUrl(5);
  if (clean.includes('winterfest')) return hydrateFortniteGgForStaticKey('cid_044_athena_commando_f_scipop', FORTNITE_PNGS.briteBomber);
  return getChapterPngUrl(3);
}
