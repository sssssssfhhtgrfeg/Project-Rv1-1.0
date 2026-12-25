import fs from 'node:fs';
import path from 'node:path';
import { bareTemplateId, canonicalizeTemplateId } from './vaultStore.ts';

/**
 * Verified official Fortnite PNG URLs extracted from Fortnite game files via fortnite-api.com.
 * Zero AI-generated imagery. Every URL below is verified HTTP 200 image/png.
 */
export const FORTNITE_PNGS = {
  vbucks: 'https://fortnite-api.com/images/vbuck.png',
  midas: 'https://fortnite-api.com/images/cosmetics/br/cid_694_athena_commando_m_catburglar/icon.png',
  agentPeely: 'https://fortnite-api.com/images/cosmetics/br/cid_701_athena_commando_m_bananaagent/icon.png',
  eightBall: 'https://fortnite-api.com/images/cosmetics/br/cid_566_athena_commando_m_crazyeight/icon.png',
  renegadeRaider: 'https://fortnite-api.com/images/cosmetics/br/cid_028_athena_commando_f/icon.png',
  aerialAssault: 'https://fortnite-api.com/images/cosmetics/br/cid_017_athena_commando_m/icon.png',
  blackKnight: 'https://fortnite-api.com/images/cosmetics/br/cid_035_athena_commando_m_medieval/icon.png',
  blackShield: 'https://fortnite-api.com/images/cosmetics/br/bid_004_blackknight/icon.png',
  raidersRevenge: 'https://fortnite-api.com/images/cosmetics/br/pickaxe_lockjaw/icon.png',
  reaperScythe: 'https://fortnite-api.com/images/cosmetics/br/halloweenscythe/icon.png',
  starWand: 'https://fortnite-api.com/images/cosmetics/br/pickaxe_id_179_starwand/icon.png',
  mako: 'https://fortnite-api.com/images/cosmetics/br/glider_warthog/icon.png',
  takeTheL: 'https://fortnite-api.com/images/cosmetics/br/eid_takethel/icon.png',
  getGriddy: 'https://fortnite-api.com/images/cosmetics/br/eid_griddles/icon.png',
  midasMemory: 'https://fortnite-api.com/images/cosmetics/br/wrap_201_catburglar/icon.png',
  skullTrooper: 'https://fortnite-api.com/images/cosmetics/br/cid_030_athena_commando_m_halloween/icon.png',
  ghoulTrooper: 'https://fortnite-api.com/images/cosmetics/br/cid_029_athena_commando_f_halloween/icon.png',
  travisScott: 'https://fortnite-api.com/images/cosmetics/br/cid_703_athena_commando_m_cyclone/icon.png',
  spiderMan: 'https://fortnite-api.com/images/cosmetics/br/character_fearlessflighthero/icon.png',
  masterChief: 'https://fortnite-api.com/images/cosmetics/br/cid_971_athena_commando_m_jupiter_s0z6m/icon.png',
  airJordan: 'https://fortnite-api.com/images/cosmetics/br/shoes_atlasbrightattire/icon.png',
  octane: 'https://fortnite-api.com/images/cosmetics/br/bid_619_turbo/icon.png',
  roseTeamLeader: 'https://fortnite-api.com/images/cosmetics/br/cid_096_athena_commando_f_founder/icon.png',
  warpaint: 'https://fortnite-api.com/images/cosmetics/br/cid_095_athena_commando_m_founder/icon.png',
  roboRay: 'https://fortnite-api.com/images/cosmetics/br/cid_a_046_athena_commando_f_assembler/icon.png',
  lokBot: 'https://fortnite-api.com/images/cosmetics/br/cid_a_102_athena_commando_m_assemblel/icon.png',
  skirmish: 'https://fortnite-api.com/images/cosmetics/br/bid_033_founderfemale/icon.png',
  foundersGlider: 'https://fortnite-api.com/images/cosmetics/br/founderglider/icon.png',
  soloUmbrella: 'https://fortnite-api.com/images/cosmetics/br/solo_umbrella/icon.png',
  theScientist: 'https://fortnite-api.com/images/cosmetics/br/cid_540_athena_commando_m_meteormanremix/icon.png',
  theFoundation: 'https://fortnite-api.com/images/cosmetics/br/cid_a_286_athena_commando_m_turtleneck/icon.png',
  jonesy: 'https://fortnite-api.com/images/cosmetics/br/cid_883_athena_commando_m_chonejonesy/icon.png',
  briteBomber: 'https://fortnite-api.com/images/cosmetics/br/cid_044_athena_commando_f_scipop/icon.png',
  omega: 'https://fortnite-api.com/images/cosmetics/br/cid_116_athena_commando_m_carbideblack/icon.png',
  drift: 'https://fortnite-api.com/images/cosmetics/br/cid_161_athena_commando_m_drift/icon.png',
  meowscles: 'https://fortnite-api.com/images/cosmetics/br/cid_693_athena_commando_m_buffcat/icon.png',
  raven: 'https://fortnite-api.com/images/cosmetics/br/cid_102_athena_commando_m_raven/icon.png',
  battleBus: 'https://fortnite-api.com/images/cosmetics/br/emoji_battlebus/icon.png',
} as const;

const LEGACY_TEMPLATE_PNG_MAP: Record<string, string> = {
  cid_690_athena_commando_m_midas_gold: FORTNITE_PNGS.midas,
  cid_028_athena_commando_f_renegaderaider: FORTNITE_PNGS.renegadeRaider,
  cid_028_athena_commando_f: FORTNITE_PNGS.renegadeRaider,
  cid_017_athena_commando_m: FORTNITE_PNGS.aerialAssault,
  cid_035_athena_commando_m_medieval: FORTNITE_PNGS.blackKnight,
  cid_694_athena_commando_m_bananaagent_gold: FORTNITE_PNGS.agentPeely,
  cid_701_athena_commando_m_bananaagent: FORTNITE_PNGS.agentPeely,
  cid_563_athena_commando_m_8ball: FORTNITE_PNGS.eightBall,
  cid_566_athena_commando_m_crazyeight: FORTNITE_PNGS.eightBall,
  cid_703_athena_commando_m_cyclone: FORTNITE_PNGS.travisScott,
  cid_030_athena_commando_m_halloween: FORTNITE_PNGS.skullTrooper,
  cid_029_athena_commando_f_halloween: FORTNITE_PNGS.ghoulTrooper,
  cid_a_406_athena_commando_m_webhead: FORTNITE_PNGS.spiderMan,
  cid_971_athena_commando_m_jupiter: FORTNITE_PNGS.masterChief,
  cid_971_athena_commando_m_jupiter_s0z6m: FORTNITE_PNGS.masterChief,
  bid_004_blackknight: FORTNITE_PNGS.blackShield,
  pickaxe_lockjaw: FORTNITE_PNGS.raidersRevenge,
  halloweenscythe: FORTNITE_PNGS.reaperScythe,
  pickaxe_id_178_starwand: FORTNITE_PNGS.starWand,
  pickaxe_id_179_starwand: FORTNITE_PNGS.starWand,
  glider_id_001_shark: FORTNITE_PNGS.mako,
  glider_warthog: FORTNITE_PNGS.mako,
  eid_takethel: FORTNITE_PNGS.takeTheL,
  eid_griddy: FORTNITE_PNGS.getGriddy,
  eid_griddles: FORTNITE_PNGS.getGriddy,
  wrap_042_gold: FORTNITE_PNGS.midasMemory,
  wrap_201_catburglar: FORTNITE_PNGS.midasMemory,
  shoes_airjordan1_chicago: FORTNITE_PNGS.airJordan,
  carbody_octane_classic: FORTNITE_PNGS.octane,
  sparks_guitar_classic: FORTNITE_PNGS.briteBomber,
};

interface CachedMetaRow {
  iconUrl?: string | null;
  name?: string;
}

let cachedById: Map<string, string> | null = null;
let cachedByName: Map<string, string> | null = null;

function upgradeToFullIconPng(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    // Prefer full-resolution official PNG icons for Discord embeds.
    if (parsed.hostname === 'fortnite-api.com' && parsed.pathname.endsWith('/smallicon.png')) {
      return `https://fortnite-api.com${parsed.pathname.replace(/\/smallicon\.png$/, '/icon.png')}`;
    }
    if (parsed.hostname === 'fortnite-api.com' && parsed.pathname.endsWith('.png')) {
      return parsed.toString();
    }
    if (parsed.hostname === 'fortnite.gg' && parsed.pathname.endsWith('.png')) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function ensureLocalMetaIndex(): void {
  if (cachedById && cachedByName) return;
  cachedById = new Map();
  cachedByName = new Map();
  const metaPath = path.resolve('cache', 'cosmetics', 'metadata_index.json');
  try {
    if (!fs.existsSync(metaPath)) return;
    const raw = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as {
      itemsById?: Record<string, CachedMetaRow>;
    };
    const items = raw.itemsById;
    if (!items || typeof items !== 'object') return;
    for (const [id, entry] of Object.entries(items)) {
      if (!entry?.iconUrl) continue;
      const upgraded = upgradeToFullIconPng(entry.iconUrl);
      if (!upgraded) continue;
      cachedById.set(id.trim().toLowerCase(), upgraded);
      if (entry.name) {
        const nameKey = entry.name.trim().toLowerCase();
        if (nameKey && !cachedByName.has(nameKey)) {
          cachedByName.set(nameKey, upgraded);
        }
      }
    }
  } catch {
    // Gracefully fall back to verified static Fortnite-API PNGs if cache is unavailable.
  }
}

export function resolveCosmeticPngUrl(
  templateId: string,
  fallbackName?: string,
  fallbackUrl: string = FORTNITE_PNGS.midas,
): string {
  const bare = bareTemplateId(templateId);
  if (bare && bare in LEGACY_TEMPLATE_PNG_MAP) {
    return LEGACY_TEMPLATE_PNG_MAP[bare];
  }

  ensureLocalMetaIndex();

  const canonBare = bareTemplateId(canonicalizeTemplateId(templateId));
  if (canonBare && cachedById?.has(canonBare)) {
    return cachedById.get(canonBare)!;
  }
  if (bare && cachedById?.has(bare)) {
    return cachedById.get(bare)!;
  }

  if (fallbackName) {
    const cleanName = fallbackName.trim().toLowerCase();
    if (cachedByName?.has(cleanName)) {
      return cachedByName.get(cleanName)!;
    }
  }

  return fallbackUrl;
}

export function getChapterPngUrl(chapter: number): string {
  switch (Math.trunc(chapter)) {
    case 1:
      return FORTNITE_PNGS.blackKnight;
    case 2:
      return FORTNITE_PNGS.midas;
    case 3:
      return FORTNITE_PNGS.theFoundation;
    case 4:
      return FORTNITE_PNGS.omega;
    case 5:
      return FORTNITE_PNGS.drift;
    case 6:
      return FORTNITE_PNGS.meowscles;
    case 7:
      return FORTNITE_PNGS.raven;
    case 8:
      return FORTNITE_PNGS.theScientist;
    default:
      return FORTNITE_PNGS.jonesy;
  }
}

export function getSeasonPngUrl(version: string): string {
  const clean = version.trim().replace(/^v/i, '');
  if (/^ot/i.test(clean)) return FORTNITE_PNGS.roseTeamLeader;
  const major = Number.parseInt(clean.split('.')[0] || '0', 10);
  if (major <= 10) return FORTNITE_PNGS.blackKnight;
  if (major <= 18) return FORTNITE_PNGS.midas;
  if (major <= 22) return FORTNITE_PNGS.theFoundation;
  if (major <= 27) return FORTNITE_PNGS.omega;
  if (major <= 31) return FORTNITE_PNGS.drift;
  if (major <= 38) return FORTNITE_PNGS.meowscles;
  return FORTNITE_PNGS.theScientist;
}

export function getPlatformPngUrl(device: string): string {
  const clean = device.toLowerCase();
  if (clean.includes('xbox')) return FORTNITE_PNGS.masterChief;
  if (clean.includes('ps5')) return FORTNITE_PNGS.spiderMan;
  if (clean.includes('chromebook') || clean.includes('linux')) return FORTNITE_PNGS.theScientist;
  if (clean.includes('mac')) return FORTNITE_PNGS.briteBomber;
  return FORTNITE_PNGS.jonesy;
}

export function getEventPngUrl(eventName: string): string {
  const clean = eventName.toLowerCase();
  if (clean.includes('blackhole') || clean.includes('end')) return FORTNITE_PNGS.theScientist;
  if (clean.includes('galactus') || clean.includes('nexus')) return FORTNITE_PNGS.spiderMan;
  if (clean.includes('doomsday') || clean.includes('device')) return FORTNITE_PNGS.midas;
  if (clean.includes('bigbang') || clean.includes('multiverse')) return FORTNITE_PNGS.drift;
  if (clean.includes('winterfest')) return FORTNITE_PNGS.briteBomber;
  return FORTNITE_PNGS.theFoundation;
}
