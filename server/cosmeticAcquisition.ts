import fs from 'node:fs';
import path from 'node:path';

export type AcquisitionMethodId =
  | 'og_season_1'
  | 'exclusive_promo'
  | 'battle_pass'
  | 'stw_founder'
  | 'competitive_ranked'
  | 'item_shop'
  | 'crew'
  | 'free_event'
  | 'unreleased';

export type CosmeticSourceStatus = 'RELEASED' | 'UNRELEASED_IN_FILES';

export interface AcquisitionInfo {
  id: AcquisitionMethodId;
  label: string;
  shortLabel: string;
  detail: string;
  sourceStatus: CosmeticSourceStatus;
  accentHex: string;
  isVaulted: boolean;
  daysSinceLastShop: number | null;
  priceVbucks: number | null;
  seasonLabel: string;
}

export interface BannerColorDef {
  id: string;
  templateId: string;
  name: string;
  hex: string;
  secondaryHex: string;
  category: 'Gold' | 'Classic' | 'Exclusive' | 'Vibrant';
}

export interface CosmeticVariantChannel {
  channel: string;
  active: string;
  owned: string[];
}

export interface VariantGrantResult {
  variants: CosmeticVariantChannel[];
  variantTokens: string[];
  unlockedCount: number;
  totalCount: number;
}

/**
 * Verified HomebaseBannerColor catalog matching client MCP `common_core` & `athena` profiles.
 * Provides authentic hex swatches for web UI previews and friend/party cards.
 */
export const HOMEBASE_BANNER_COLORS: BannerColorDef[] = [
  { id: 'DefaultColor17', templateId: 'HomebaseBannerColor:DefaultColor17', name: 'Imperial Gold', hex: '#D4AF37', secondaryHex: '#8C6A14', category: 'Gold' },
  { id: 'DefaultColor21', templateId: 'HomebaseBannerColor:DefaultColor21', name: 'Sovereign Obsidian', hex: '#14151B', secondaryHex: '#2A2D38', category: 'Gold' },
  { id: 'DefaultColor22', templateId: 'HomebaseBannerColor:DefaultColor22', name: 'Founder Amber', hex: '#E09F1F', secondaryHex: '#9A6300', category: 'Exclusive' },
  { id: 'DefaultColor1', templateId: 'HomebaseBannerColor:DefaultColor1', name: 'Sky Blue', hex: '#3B82F6', secondaryHex: '#1D4ED8', category: 'Classic' },
  { id: 'DefaultColor2', templateId: 'HomebaseBannerColor:DefaultColor2', name: 'Crimson Red', hex: '#DC2626', secondaryHex: '#991B1B', category: 'Classic' },
  { id: 'DefaultColor3', templateId: 'HomebaseBannerColor:DefaultColor3', name: 'Emerald Green', hex: '#16A34A', secondaryHex: '#166534', category: 'Classic' },
  { id: 'DefaultColor4', templateId: 'HomebaseBannerColor:DefaultColor4', name: 'Sunset Orange', hex: '#EA580C', secondaryHex: '#9A3412', category: 'Classic' },
  { id: 'DefaultColor5', templateId: 'HomebaseBannerColor:DefaultColor5', name: 'Royal Purple', hex: '#7C3AED', secondaryHex: '#5B21B6', category: 'Classic' },
  { id: 'DefaultColor6', templateId: 'HomebaseBannerColor:DefaultColor6', name: 'Cobalt Navy', hex: '#1E3A8A', secondaryHex: '#172554', category: 'Classic' },
  { id: 'DefaultColor7', templateId: 'HomebaseBannerColor:DefaultColor7', name: 'Magenta Rose', hex: '#DB2777', secondaryHex: '#9D174D', category: 'Vibrant' },
  { id: 'DefaultColor8', templateId: 'HomebaseBannerColor:DefaultColor8', name: 'Steel Slate', hex: '#475569', secondaryHex: '#1E293B', category: 'Classic' },
  { id: 'DefaultColor9', templateId: 'HomebaseBannerColor:DefaultColor9', name: 'Cyan Surge', hex: '#06B6D4', secondaryHex: '#0E7490', category: 'Vibrant' },
  { id: 'DefaultColor10', templateId: 'HomebaseBannerColor:DefaultColor10', name: 'Forest Moss', hex: '#15803D', secondaryHex: '#14532D', category: 'Classic' },
  { id: 'DefaultColor11', templateId: 'HomebaseBannerColor:DefaultColor11', name: 'Charcoal', hex: '#27272A', secondaryHex: '#09090B', category: 'Classic' },
  { id: 'DefaultColor12', templateId: 'HomebaseBannerColor:DefaultColor12', name: 'Teal Mist', hex: '#0D9488', secondaryHex: '#115E59', category: 'Classic' },
  { id: 'DefaultColor13', templateId: 'HomebaseBannerColor:DefaultColor13', name: 'Burgundy Wine', hex: '#881337', secondaryHex: '#4C0519', category: 'Exclusive' },
  { id: 'DefaultColor14', templateId: 'HomebaseBannerColor:DefaultColor14', name: 'Champagne Cream', hex: '#F6E27A', secondaryHex: '#B8962E', category: 'Gold' },
  { id: 'DefaultColor15', templateId: 'HomebaseBannerColor:DefaultColor15', name: 'Silver Platinum', hex: '#94A3B8', secondaryHex: '#475569', category: 'Exclusive' },
  { id: 'DefaultColor16', templateId: 'HomebaseBannerColor:DefaultColor16', name: 'Bronze Alloy', hex: '#996515', secondaryHex: '#5C3B0A', category: 'Gold' },
  { id: 'DefaultColor18', templateId: 'HomebaseBannerColor:DefaultColor18', name: 'Indigo Rift', hex: '#4338CA', secondaryHex: '#312E81', category: 'Vibrant' },
  { id: 'DefaultColor19', templateId: 'HomebaseBannerColor:DefaultColor19', name: 'Coral Flare', hex: '#F43F5E', secondaryHex: '#BE123C', category: 'Vibrant' },
  { id: 'DefaultColor20', templateId: 'HomebaseBannerColor:DefaultColor20', name: 'Lime Neon', hex: '#65A30D', secondaryHex: '#3F6212', category: 'Vibrant' },
  { id: 'DefaultColor23', templateId: 'HomebaseBannerColor:DefaultColor23', name: 'Galaxy Violet', hex: '#6D28D9', secondaryHex: '#3B0764', category: 'Exclusive' },
  { id: 'DefaultColor24', templateId: 'HomebaseBannerColor:DefaultColor24', name: 'Storm King Crimson', hex: '#7F1D1D', secondaryHex: '#450A0A', category: 'Exclusive' },
  { id: 'DefaultColor25', templateId: 'HomebaseBannerColor:DefaultColor25', name: 'Unreal Aurora', hex: '#0284C7', secondaryHex: '#0C4A6E', category: 'Exclusive' },
  { id: 'DefaultColor26', templateId: 'HomebaseBannerColor:DefaultColor26', name: 'Ivory Pearl', hex: '#F8F5EC', secondaryHex: '#D6CEBA', category: 'Gold' },
];

export const ACQUISITION_METHOD_META: Record<
  AcquisitionMethodId,
  { label: string; shortLabel: string; accentHex: string; description: string }
> = {
  og_season_1: {
    label: 'OG Style / Season 1',
    shortLabel: 'OG / S1',
    accentHex: '#F6E27A',
    description: 'Season 1 Shop, Battle Bus banner, & OG edit style grants',
  },
  exclusive_promo: {
    label: 'Exclusive Promo / Hardware',
    shortLabel: 'Promo / HW',
    accentHex: '#E5C158',
    description: 'Phone, console, GPU, retail, Twitch Prime & creator promos',
  },
  battle_pass: {
    label: 'Battle Pass',
    shortLabel: 'Battle Pass',
    accentHex: '#D4AF37',
    description: 'Seasonal Battle Pass tiers, secret skins, banners & Super Levels',
  },
  stw_founder: {
    label: 'STW Founder / Endurance',
    shortLabel: 'STW / Founder',
    accentHex: '#C49A45',
    description: "Founder's Packs, Frostnite 128, Twine Endurance & challenge banners",
  },
  competitive_ranked: {
    label: 'Competitive / Unreal Ranked',
    shortLabel: 'Comp / Ranked',
    accentHex: '#F2C94C',
    description: 'FNCS, World Cup, Generations Cup, Tournaments & Ranked Unreal',
  },
  item_shop: {
    label: 'Item Shop / Vaulted',
    shortLabel: 'Shop / Vaulted',
    accentHex: '#B8A88A',
    description: 'Standard Item Shop or 1,000+ day vaulted shop cosmetics',
  },
  crew: {
    label: 'Fortnite Crew',
    shortLabel: 'Crew',
    accentHex: '#E6D28C',
    description: 'Monthly Fortnite Crew Pack items, banners & legacy styles',
  },
  free_event: {
    label: 'Free Event / Quest',
    shortLabel: 'Event / Quest',
    accentHex: '#D6CEBA',
    description: 'Winterfest, Summer events, Reboot Rally & free challenge rewards',
  },
  unreleased: {
    label: 'Unreleased / In-Files',
    shortLabel: 'In-Files',
    accentHex: '#67E8F9',
    description: 'Unreleased / datamined assets present in game files (toggleable)',
  },
};

/**
 * Verified unreleased / datamined-only in-file overrides (always tagged UNRELEASED_IN_FILES).
 * Merged dynamically with `data/fngg_unreleased.json` when present.
 */
const EXPLICIT_UNRELEASED_IN_FILES = new Set<string>([
  'cid_619_athena_commando_f_techllama', // Brilliant Bomber
]);

let cachedUnreleasedSet: Set<string> | null = null;
let cachedUnreleasedMtime = 0;

export function getUnreleasedInFilesSet(): Set<string> {
  const filePath = path.resolve('data', 'fngg_unreleased.json');
  try {
    const stat = fs.statSync(filePath);
    if (cachedUnreleasedSet && stat.mtimeMs === cachedUnreleasedMtime) {
      return cachedUnreleasedSet;
    }
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as { itemIds?: string[] };
    const merged = new Set<string>(EXPLICIT_UNRELEASED_IN_FILES);
    for (const id of raw.itemIds || []) {
      const clean = String(id).trim().toLowerCase();
      if (clean) merged.add(clean);
    }
    cachedUnreleasedSet = merged;
    cachedUnreleasedMtime = stat.mtimeMs;
    return merged;
  } catch {
    return EXPLICIT_UNRELEASED_IN_FILES;
  }
}

export function isUnreleasedInFiles(id: string): boolean {
  const bare = normalizeBareId(id);
  return getUnreleasedInFilesSet().has(bare);
}

/**
 * Guaranteed curated released rare & retired banners across Season 1, STW,
 * Founders, Promo/Retail, Creator Events, FNCS, and Paragon legacy promos.
 * Ensures every requested banner exists in both `athena` and `common_core`
 * MCP profiles even when running offline.
 */
export const GUARANTEED_BANNER_IDS: Array<{
  id: string;
  name: string;
  method: AcquisitionMethodId;
  detail: string;
  seasonNum: number;
}> = [
  // Season 1 & OG Banners
  { id: 'BRS1Level10', name: 'Battle Bus (Season 1 Lv. 10)', method: 'og_season_1', detail: 'Season 1 Level 10 Reward', seasonNum: 1 },
  { id: 'OT11Banner', name: 'Alpha / OG Bus Banner', method: 'og_season_1', detail: 'Early Chapter 1 Alpha / OG Reward', seasonNum: 1 },
  { id: 'BRSeason02Salt', name: 'Salty Salt Shaker', method: 'og_season_1', detail: 'Chapter 1 Season 2 Battle Pass Banner', seasonNum: 2 },
  { id: 'BRSeason02Bush', name: 'OG Bush Banner', method: 'og_season_1', detail: 'Chapter 1 Season 2 Battle Pass Banner', seasonNum: 2 },
  { id: 'BRSeason01Van', name: 'Early Access Van', method: 'og_season_1', detail: 'Early Access / Season 1 Legacy Banner', seasonNum: 1 },
  // STW Founder's Pack Tiers
  { id: 'FounderTier1Banner1', name: 'Founder Tier 1 — Standard Crest', method: 'stw_founder', detail: "STW Standard Founder's Pack", seasonNum: 1 },
  { id: 'FounderTier2Banner1', name: 'Founder Tier 2 — Deluxe Crest', method: 'stw_founder', detail: "STW Deluxe Founder's Pack", seasonNum: 1 },
  { id: 'FounderTier3Banner1', name: 'Founder Tier 3 — Super Deluxe', method: 'stw_founder', detail: "STW Super Deluxe Founder's Pack", seasonNum: 1 },
  { id: 'FounderTier4Banner1', name: 'Founder Tier 4 — Limited Edition', method: 'stw_founder', detail: "STW Limited Edition Founder's Pack", seasonNum: 1 },
  { id: 'Banner_Founder_Ultimate', name: 'Founder Tier 5 — Ultimate Edition', method: 'stw_founder', detail: "STW Ultimate Founder's Pack", seasonNum: 1 },
  // STW Endurance & Challenges
  { id: 'AchievementPlaysWellWithOthers', name: 'Play With Others (1,000 Missions)', method: 'stw_founder', detail: 'STW Challenge — 1,000 Play With Others', seasonNum: 1 },
  { id: 'AchievementTalentedBuilder', name: 'Talented Builder (500,000 Structures)', method: 'stw_founder', detail: 'STW Challenge — 500,000 Builds', seasonNum: 1 },
  { id: 'AchievementGuardianAngel', name: 'Guardian Angel (10,000 Survivors)', method: 'stw_founder', detail: 'STW Challenge — 10,000 Survivors', seasonNum: 1 },
  { id: 'AchievementWorldExplorer', name: 'World Explorer (1,500 Zones)', method: 'stw_founder', detail: 'STW Challenge — 1,500 Explored Zones', seasonNum: 1 },
  { id: 'AchievementUnspeakableHorrors', name: 'Unspeakable Horrors (20,000 Mist Monsters)', method: 'stw_founder', detail: 'STW Challenge — 20,000 Mist Monsters', seasonNum: 1 },
  { id: 'AchievementLootLegend', name: 'Loot Legend (300 Chests)', method: 'stw_founder', detail: 'STW Challenge — 300 Treasure Chests', seasonNum: 1 },
  { id: 'AchievementGoGnome', name: 'Go Gnome! (100 Gnomes)', method: 'stw_founder', detail: 'STW Challenge — 100 Gnomes', seasonNum: 1 },
  { id: 'Frostnite128Banner', name: 'Frostnite 128 Waves', method: 'stw_founder', detail: 'STW Frostnite PL 128 Endurance Banner', seasonNum: 7 },
  { id: 'TwinePeaksEndurance', name: 'Twine Peaks Endurance', method: 'stw_founder', detail: 'STW Twine Peaks 30-Wave Endurance', seasonNum: 9 },
  { id: 'HitTheRoadBanner', name: 'Hit the Road', method: 'stw_founder', detail: 'STW Hit the Road Event Banner', seasonNum: 10 },
  { id: 'DungeonsBanner', name: 'Dungeons Master', method: 'stw_founder', detail: 'STW Dungeons Event Banner', seasonNum: 11 },
  { id: 'SurviveTheHordeBanner', name: 'Survive the Horde', method: 'stw_founder', detail: 'STW Survive the Horde Banner', seasonNum: 24 },
  { id: 'WargamesBanner', name: 'Wargames Commander', method: 'stw_founder', detail: 'STW Wargames Simulation Banner', seasonNum: 9 },
  // Promo, Retail & Creator Event Banners
  { id: 'OtherBanner51', name: 'Paragon Legacy Banner', method: 'exclusive_promo', detail: 'Paragon / Epic Legacy Promo (OtherBanner51)', seasonNum: 1 },
  { id: 'GedoreBanner', name: 'Gedore Retail Promo', method: 'exclusive_promo', detail: 'Gedore Retail Partner Exclusive Banner', seasonNum: 1 },
  { id: 'RoboReadyBanner', name: 'Robo-Ready Promo', method: 'exclusive_promo', detail: 'Twitch Prime / Robo-Ready Promo Banner', seasonNum: 4 },
  { id: 'UnrealLegacyBanner', name: 'Unreal Engine Legacy', method: 'exclusive_promo', detail: 'Unreal / Epic Games Legacy Banner', seasonNum: 1 },
  { id: 'SearchForSurvivorsCreator', name: 'Search for Survivors — Creator Event', method: 'exclusive_promo', detail: 'STW Search for Survivors Creator Event', seasonNum: 1 },
  { id: 'BRS23_FNCS_Drops', name: 'FNCS Viewer Drops Banner', method: 'competitive_ranked', detail: 'FNCS Broadcast Drops Exclusive', seasonNum: 23 },
  { id: 'BannerToken_003_2019WorldCup', name: 'World Cup 2019 Banner', method: 'competitive_ranked', detail: '2019 Fortnite World Cup Event', seasonNum: 9 },
];

export function normalizeBareId(id: string): string {
  const clean = String(id || '').trim().toLowerCase();
  const colonIdx = clean.indexOf(':');
  return colonIdx >= 0 ? clean.slice(colonIdx + 1) : clean;
}

export function formatSeasonLabel(seasonNum: number): string {
  const s = Math.max(1, Math.trunc(seasonNum || 1));
  if (s <= 9) return `Ch1 S${s}`;
  if (s === 10) return 'Ch1 SX';
  if (s <= 18) return `Ch2 S${s - 10}`;
  if (s <= 22) return `Ch3 S${s - 18}`;
  if (s <= 26) return `Ch4 S${s - 22}`;
  if (s === 27) return 'Ch4 OG';
  if (s <= 31) return `Ch5 S${s - 27}`;
  if (s === 32) return 'Ch5 Remix';
  if (s <= 38) return `Ch6 S${s - 32}`;
  if (s <= 43) return `Ch7 S${s - 38}`;
  return `Ch8 S${s - 43}`;
}

/**
 * Explicit acquisition overrides keyed by normalized bare ID.
 */
const ACQUISITION_OVERRIDES: Record<string, { method: AcquisitionMethodId; detail: string }> = {
  // OG Style / Season 1
  cid_028_athena_commando_f: { method: 'og_season_1', detail: 'Season 1 Shop · OG Black & Gold + Checkered Styles' },
  cid_017_athena_commando_m: { method: 'og_season_1', detail: 'Season 1 Shop · OG Black & Gold Style' },
  pickaxe_lockjaw: { method: 'og_season_1', detail: "Season 1 Shop · Raider's Revenge OG Style" },
  glider_id_001: { method: 'og_season_1', detail: 'Season 1 Shop · Aerial Assault One OG Style' },
  glider_warthog: { method: 'og_season_1', detail: 'Season 1 Level 25 Reward (Mako)' },
  cid_030_athena_commando_m_halloween: { method: 'og_season_1', detail: '2017 Fortnitemares · Purple Glow OG Style' },
  cid_029_athena_commando_f_halloween: { method: 'og_season_1', detail: '2017 Fortnitemares · Pink Ghoul OG Style' },
  bid_105_ghostportal: { method: 'og_season_1', detail: 'Skull Trooper Challenge · Purple Portal OG Style' },
  cid_547_athena_commando_f_meteorwoman: { method: 'og_season_1', detail: 'The End SX Exclusive · Reality Warrior OG Style' },
  cid_524_athena_commando_f_visitor: { method: 'og_season_1', detail: 'The End SX Exclusive · Reality Warrior OG Style' },

  // Hardware, Retail & Promo Exclusives
  cid_175_athena_commando_m_celestial: { method: 'exclusive_promo', detail: 'Samsung Galaxy Note 9 / Tab S4 Promo' },
  bid_138_celestial: { method: 'exclusive_promo', detail: 'Samsung Galaxy Set (Galactic Disc)' },
  pickaxe_id_116_celestial: { method: 'exclusive_promo', detail: 'Samsung Galaxy Set (Stellar Axe)' },
  glider_id_090_celestial: { method: 'exclusive_promo', detail: 'Samsung Galaxy Set (Discovery)' },
  cid_313_athena_commando_m_kpopfashion: { method: 'exclusive_promo', detail: 'Samsung Galaxy S10+ IKONIK Promo' },
  eid_kpopdance03: { method: 'exclusive_promo', detail: 'Samsung Galaxy S10+ Scenario Emote' },
  cid_479_athena_commando_f_davinci: { method: 'exclusive_promo', detail: 'Samsung Galaxy Device Glow Promo' },
  eid_davinci: { method: 'exclusive_promo', detail: 'Samsung Galaxy Device Levitate Emote' },
  cid_342_athena_commando_m_streetracermetallic: { method: 'exclusive_promo', detail: 'Honor View 20 Promo' },
  cid_434_athena_commando_f_stealthhonor: { method: 'exclusive_promo', detail: 'Honor 20 Wonder Promo' },
  cid_183_athena_commando_m_modernmilitaryred: { method: 'exclusive_promo', detail: 'Nintendo Switch Double Helix Bundle' },
  bid_114_modernmilitaryred: { method: 'exclusive_promo', detail: 'Nintendo Switch Double Helix Set' },
  pickaxe_id_099_modernmilitaryred: { method: 'exclusive_promo', detail: 'Nintendo Switch Double Helix Set' },
  glider_id_075_modernmilitaryred: { method: 'exclusive_promo', detail: 'Nintendo Switch Double Helix Set' },
  cid_757_athena_commando_f_wildcat: { method: 'exclusive_promo', detail: 'Nintendo Switch Wildcat Bundle (3 Styles)' },
  bid_521_wildcat: { method: 'exclusive_promo', detail: 'Nintendo Switch Wildcat Bundle' },
  cid_113_athena_commando_m_blueace: { method: 'exclusive_promo', detail: 'PS4 / DualShock Royale Bomber Bundle' },
  cid_441_athena_commando_f_cyberscavengerblue: { method: 'exclusive_promo', detail: 'PS4 Neo Versa Hardware Bundle' },
  cid_174_athena_commando_f_carbidewhite: { method: 'exclusive_promo', detail: 'Xbox One S Eon Bundle' },
  pickaxe_id_077_carbidewhite: { method: 'exclusive_promo', detail: 'Xbox One S Eon Set' },
  glider_id_056_carbidewhite: { method: 'exclusive_promo', detail: 'Xbox One S Eon Set' },
  cid_371_athena_commando_m_speedymidnight: { method: 'exclusive_promo', detail: 'Xbox One S Dark Vertex Bundle' },
  bid_234_speedymidnight: { method: 'exclusive_promo', detail: 'Xbox One S Dark Vertex Set' },
  pickaxe_id_178_speedymidnight: { method: 'exclusive_promo', detail: 'Xbox One S Dark Vertex Set' },
  glider_id_131_speedymidnight: { method: 'exclusive_promo', detail: 'Xbox One S Dark Vertex Set' },
  cid_516_athena_commando_m_blackwidowrogue: { method: 'exclusive_promo', detail: 'Xbox One S Rogue Spider Knight Bundle' },
  bid_346_blackwidowrogue: { method: 'exclusive_promo', detail: 'Xbox One S Rogue Spider Knight Set' },
  cid_259_athena_commando_m_streetops: { method: 'exclusive_promo', detail: 'NVIDIA GeForce GTX Reflex Bundle' },
  bid_140_streetopsmale: { method: 'exclusive_promo', detail: 'NVIDIA GeForce GTX Reflex Set' },
  pickaxe_id_118_streetops: { method: 'exclusive_promo', detail: 'NVIDIA GeForce GTX Reflex Set' },
  glider_id_092_streetops: { method: 'exclusive_promo', detail: 'NVIDIA GeForce GTX Reflex Set' },
  cid_386_athena_commando_m_streetopsstealth: { method: 'exclusive_promo', detail: 'NVIDIA GeForce Stealth Reflex Exclusive' },
  bid_249_streetopsstealth: { method: 'exclusive_promo', detail: 'NVIDIA GeForce Stealth Reflex Set' },
  pickaxe_id_189_streetopsstealth: { method: 'exclusive_promo', detail: 'NVIDIA GeForce Stealth Reflex Set' },
  glider_id_137_streetopsstealth: { method: 'exclusive_promo', detail: 'NVIDIA GeForce Stealth Reflex Set' },
  pickaxe_id_294_candycane: { method: 'exclusive_promo', detail: 'GameStop / Retail Holiday Minty Card' },
  cid_515_athena_commando_m_barbequelarry: { method: 'exclusive_promo', detail: 'Borderlands 3 / Epic Store Psycho Bandit Promo' },
  cid_085_athena_commando_m_twitch: { method: 'exclusive_promo', detail: 'Twitch Prime Pack #1' },
  cid_089_athena_commando_m_retrogrey: { method: 'exclusive_promo', detail: 'Twitch Prime Pack #1' },
  cid_114_athena_commando_f_tacticalwoodland: { method: 'exclusive_promo', detail: 'Twitch Prime Pack #2' },
  eid_hiphop01: { method: 'exclusive_promo', detail: "Twitch Prime Pack #2 (Freestylin')" },
  cid_850_athena_commando_f_skullbritecube: { method: 'exclusive_promo', detail: 'Xbox Series S Dark Skully Bundle' },
  cid_783_athena_commando_m_aquajacket: { method: 'exclusive_promo', detail: 'Intel Gaming Access Bundle' },
  otherbanner51: { method: 'exclusive_promo', detail: 'Paragon Legacy Promo (OtherBanner51)' },

  // Competitive & Ranked
  cid_660_athena_commando_f_bandageninjablue: { method: 'competitive_ranked', detail: 'PS5 Generations Cup Exclusive (Indigo Kuno)' },
  bid_452_bandageninjablue: { method: 'competitive_ranked', detail: 'PS5 Generations Cup Exclusive' },
  pickaxe_id_338_bandageninjablue1h: { method: 'competitive_ranked', detail: 'PS5 Generations Cup Exclusive' },
  cid_478_athena_commando_f_worldcup: { method: 'competitive_ranked', detail: '2019 Fortnite World Cup Exclusive' },
  cid_851_athena_commando_m_bittenhead: { method: 'competitive_ranked', detail: '#FreeFortnite Cup Exclusive (Tart Tycoon)' },
  cid_a_271_athena_commando_m_fncs_purple: { method: 'competitive_ranked', detail: 'Ch2 S8 FNCS Exclusive (Victor Elite)' },
  pickaxe_id_376_fncs: { method: 'competitive_ranked', detail: 'FNCS Champion Pickaxe' },
  pickaxe_id_804_fncss20male: { method: 'competitive_ranked', detail: 'FNCS Champion Pickaxe 2.0' },
  pickaxe_fncschampion: { method: 'competitive_ranked', detail: 'FNCS Champion Pickaxe 3.0' },

  // STW Founder's & Pickaxes
  cid_095_athena_commando_m_founder: { method: 'stw_founder', detail: "Save the World Founder's Pack (Warpaint)" },
  cid_096_athena_commando_f_founder: { method: 'stw_founder', detail: "Save the World Founder's Pack (Rose Team Leader)" },
  bid_032_foundermale: { method: 'stw_founder', detail: "STW Founder's Pack (Pursuit)" },
  bid_033_founderfemale: { method: 'stw_founder', detail: "STW Founder's Pack (Skirmish)" },
  founderglider: { method: 'stw_founder', detail: "STW Founder's Glider" },
  founderumbrella: { method: 'stw_founder', detail: "STW Founder's Umbrella" },
  pickaxe_id_stw001_tier_1: { method: 'stw_founder', detail: 'STW Upgrade Pickaxe Tier 1' },
  pickaxe_id_stw002_tier_3: { method: 'stw_founder', detail: 'STW Upgrade Pickaxe Tier 3' },
  pickaxe_id_stw003_tier_4: { method: 'stw_founder', detail: 'STW Upgrade Pickaxe Tier 4' },
  pickaxe_id_stw004_tier_5: { method: 'stw_founder', detail: 'STW Upgrade Pickaxe Tier 5' },
  pickaxe_id_stw005_tier_6: { method: 'stw_founder', detail: 'STW Upgrade Pickaxe Tier 6' },
  pickaxe_id_stw006_tier_7: { method: 'stw_founder', detail: 'STW Upgrade Pickaxe Tier 7 (Axehammer)' },

  // Rare / Vaulted Item Shop
  cid_703_athena_commando_m_cyclone: { method: 'item_shop', detail: 'Icon Series · Astronomical Vaulted Shop' },
  cid_704_athena_commando_m_cyclonespace: { method: 'item_shop', detail: 'Icon Series · Astro Jack Vaulted Shop' },
  cid_252_athena_commando_m_muertos: { method: 'item_shop', detail: 'Day of the Dead Shop (Dante)' },
  eid_fresh: { method: 'item_shop', detail: 'Vaulted Item Shop Emote (Fresh)' },
  eid_tidy: { method: 'item_shop', detail: 'Vaulted Item Shop Emote (Tidy)' },
  eid_zippy: { method: 'item_shop', detail: 'Vaulted Item Shop Emote (Rambunctious)' },
};

// Also register guaranteed banner overrides automatically
for (const b of GUARANTEED_BANNER_IDS) {
  ACQUISITION_OVERRIDES[b.id.toLowerCase()] = { method: b.method, detail: b.detail };
}

/**
 * Classifies how any cosmetic or banner was officially obtained (100% factual source engine).
 */
export function classifyAcquisition(meta: {
  id: string;
  templateId?: string;
  name?: string;
  category?: string;
  backendType?: string;
  seasonNum?: number;
  priceVbucks?: number;
  exclusive?: boolean;
  ogReason?: string | null;
  series?: string | null;
  isReleased?: boolean;
  shopDays?: number;
  lastShopDate?: string | null;
}): AcquisitionInfo {
  const bare = normalizeBareId(meta.id || meta.templateId || '');
  const nameLower = (meta.name || '').toLowerCase();
  const seriesLower = (meta.series || '').toLowerCase();
  const ogLower = (meta.ogReason || '').toLowerCase();
  const seasonNum = meta.seasonNum || 1;
  const seasonLabel = formatSeasonLabel(seasonNum);
  const isBanner =
    meta.category === 'Banners' ||
    (meta.backendType || '').toLowerCase().includes('banner') ||
    bare.startsWith('bannertoken_') ||
    bare.startsWith('homebasebanner');

  let daysSinceLastShop: number | null = null;
  if (meta.lastShopDate) {
    const parsed = Date.parse(meta.lastShopDate);
    if (Number.isFinite(parsed)) {
      daysSinceLastShop = Math.max(0, Math.floor((Date.now() - parsed) / 86_400_000));
    }
  }
  const isVaulted = typeof daysSinceLastShop === 'number' && daysSinceLastShop >= 1000;

  // 1. Explicit UNRELEASED_IN_FILES check (takes precedence for factual tagging)
  if (isUnreleasedInFiles(bare) || meta.isReleased === false) {
    const m = ACQUISITION_METHOD_META.unreleased;
    return {
      id: 'unreleased',
      label: m.label,
      shortLabel: m.shortLabel,
      detail: bare === 'cid_619_athena_commando_f_techllama'
        ? 'In-Files Asset · Brilliant Bomber (grantUnreleasedAssets)'
        : 'Datamined / In-Files Asset (Not Officially Released)',
      sourceStatus: 'UNRELEASED_IN_FILES',
      accentHex: m.accentHex,
      isVaulted: false,
      daysSinceLastShop,
      priceVbucks: null,
      seasonLabel,
    };
  }

  // 2. Explicit verified override table
  const ov = ACQUISITION_OVERRIDES[bare];
  if (ov) {
    const m = ACQUISITION_METHOD_META[ov.method];
    return {
      id: ov.method,
      label: ov.method === 'battle_pass' ? `Battle Pass — ${seasonLabel}` : m.label,
      shortLabel: m.shortLabel,
      detail: isVaulted && ov.method === 'item_shop'
        ? `${ov.detail} · Last seen ${daysSinceLastShop}d ago`
        : ov.detail,
      sourceStatus: 'RELEASED',
      accentHex: m.accentHex,
      isVaulted,
      daysSinceLastShop,
      priceVbucks: ov.method === 'item_shop' ? (meta.priceVbucks || null) : null,
      seasonLabel,
    };
  }

  // 3. Banner-specific factual heuristics
  if (isBanner) {
    if (
      /founder|stw|frostnite|twine|endurance|horde|wargame|dungeon|hittheroad|achievement/i.test(bare) ||
      /founder|endurance|frostnite|survivor|talented builder|guardian angel|world explorer|unspeakable/i.test(nameLower)
    ) {
      const m = ACQUISITION_METHOD_META.stw_founder;
      return {
        id: 'stw_founder',
        label: m.label,
        shortLabel: m.shortLabel,
        detail: /founder/i.test(bare + nameLower) ? "STW Founder's Pack Banner" : 'STW Challenge / Event Banner',
        sourceStatus: 'RELEASED',
        accentHex: m.accentHex,
        isVaulted: false,
        daysSinceLastShop,
        priceVbucks: null,
        seasonLabel,
      };
    }
    if (/fncs|worldcup|skirmish|bannercup|ranked|unreal|competitive/i.test(bare + nameLower)) {
      const m = ACQUISITION_METHOD_META.competitive_ranked;
      return {
        id: 'competitive_ranked',
        label: m.label,
        shortLabel: m.shortLabel,
        detail: /fncs/i.test(bare + nameLower) ? 'FNCS Tournament / Drop Banner' : 'Competitive / Ranked Reward Banner',
        sourceStatus: 'RELEASED',
        accentHex: m.accentHex,
        isVaulted: false,
        daysSinceLastShop,
        priceVbucks: null,
        seasonLabel,
      };
    }
    if (/influencer|otherbanner|paragon|gedore|twitch|roboready|unreal|epic/i.test(bare + nameLower)) {
      const m = ACQUISITION_METHOD_META.exclusive_promo;
      return {
        id: 'exclusive_promo',
        label: m.label,
        shortLabel: m.shortLabel,
        detail: /influencer/i.test(bare) ? 'Creator / Influencer Event Banner' : 'Promotional / Partner Banner',
        sourceStatus: 'RELEASED',
        accentHex: m.accentHex,
        isVaulted: false,
        daysSinceLastShop,
        priceVbucks: null,
        seasonLabel,
      };
    }
    if (seasonNum <= 2 && /brseason0?1|brseason0?2|brs1|ot\d/i.test(bare)) {
      const m = ACQUISITION_METHOD_META.og_season_1;
      return {
        id: 'og_season_1',
        label: m.label,
        shortLabel: m.shortLabel,
        detail: `${seasonLabel} Early Access / OG Banner`,
        sourceStatus: 'RELEASED',
        accentHex: m.accentHex,
        isVaulted: false,
        daysSinceLastShop,
        priceVbucks: null,
        seasonLabel,
      };
    }
    if (/brseason|brs\d+|battlepass|bp_/i.test(bare)) {
      const m = ACQUISITION_METHOD_META.battle_pass;
      return {
        id: 'battle_pass',
        label: `Battle Pass — ${seasonLabel}`,
        shortLabel: seasonLabel,
        detail: `${seasonLabel} Battle Pass Banner`,
        sourceStatus: 'RELEASED',
        accentHex: m.accentHex,
        isVaulted: false,
        daysSinceLastShop,
        priceVbucks: null,
        seasonLabel,
      };
    }
  }

  // 4. General tag/series/history heuristics
  if (/crew|monthlycrew|crewpack/i.test(bare + seriesLower + ogLower)) {
    const m = ACQUISITION_METHOD_META.crew;
    return {
      id: 'crew',
      label: m.label,
      shortLabel: m.shortLabel,
      detail: `Fortnite Crew Pack (${seasonLabel})`,
      sourceStatus: 'RELEASED',
      accentHex: m.accentHex,
      isVaulted: false,
      daysSinceLastShop,
      priceVbucks: null,
      seasonLabel,
    };
  }
  if (/founder|stw_tier|pickaxe_id_stw/i.test(bare + ogLower)) {
    const m = ACQUISITION_METHOD_META.stw_founder;
    return {
      id: 'stw_founder',
      label: m.label,
      shortLabel: m.shortLabel,
      detail: `Save the World Founder / Campaign Reward`,
      sourceStatus: 'RELEASED',
      accentHex: m.accentHex,
      isVaulted: false,
      daysSinceLastShop,
      priceVbucks: null,
      seasonLabel,
    };
  }
  if (/fncs|world cup|worldcup|ranked|unreal|champions|cup/i.test(bare + ogLower + nameLower) && (meta.shopDays === 0 || !meta.shopDays)) {
    const m = ACQUISITION_METHOD_META.competitive_ranked;
    return {
      id: 'competitive_ranked',
      label: m.label,
      shortLabel: m.shortLabel,
      detail: meta.ogReason || `Competitive / Ranked Reward (${seasonLabel})`,
      sourceStatus: 'RELEASED',
      accentHex: m.accentHex,
      isVaulted: false,
      daysSinceLastShop,
      priceVbucks: null,
      seasonLabel,
    };
  }
  if (ogLower.includes('twitch') || ogLower.includes('exclusive') || ogLower.includes('ps5') || ogLower.includes('xbox')) {
    const m = ACQUISITION_METHOD_META.exclusive_promo;
    return {
      id: 'exclusive_promo',
      label: m.label,
      shortLabel: m.shortLabel,
      detail: meta.ogReason || 'Hardware / Retail / Promo Exclusive',
      sourceStatus: 'RELEASED',
      accentHex: m.accentHex,
      isVaulted: false,
      daysSinceLastShop,
      priceVbucks: null,
      seasonLabel,
    };
  }
  if (seasonNum === 1 || ogLower.includes('og s1')) {
    const m = ACQUISITION_METHOD_META.og_season_1;
    return {
      id: 'og_season_1',
      label: m.label,
      shortLabel: m.shortLabel,
      detail: meta.ogReason || 'Chapter 1 Season 1 Release',
      sourceStatus: 'RELEASED',
      accentHex: m.accentHex,
      isVaulted: isVaulted,
      daysSinceLastShop,
      priceVbucks: meta.shopDays ? (meta.priceVbucks || null) : null,
      seasonLabel,
    };
  }
  if (meta.exclusive && ogLower.includes('og s')) {
    const m = ACQUISITION_METHOD_META.battle_pass;
    return {
      id: 'battle_pass',
      label: `Battle Pass — ${seasonLabel}`,
      shortLabel: seasonLabel,
      detail: meta.ogReason || `${seasonLabel} Battle Pass Exclusive`,
      sourceStatus: 'RELEASED',
      accentHex: m.accentHex,
      isVaulted: false,
      daysSinceLastShop,
      priceVbucks: null,
      seasonLabel,
    };
  }
  if (/winterfest|summer|referfriend|referafriend|reboot|birthday|quest|fortnitemares|challenge|free/i.test(bare + nameLower) && (!meta.shopDays || meta.shopDays === 0)) {
    const m = ACQUISITION_METHOD_META.free_event;
    return {
      id: 'free_event',
      label: m.label,
      shortLabel: m.shortLabel,
      detail: `Event / Challenge Reward (${seasonLabel})`,
      sourceStatus: 'RELEASED',
      accentHex: m.accentHex,
      isVaulted: false,
      daysSinceLastShop,
      priceVbucks: null,
      seasonLabel,
    };
  }
  if (typeof meta.shopDays === 'number' && meta.shopDays > 0) {
    const m = ACQUISITION_METHOD_META.item_shop;
    const price = meta.priceVbucks && meta.priceVbucks > 0 ? meta.priceVbucks : null;
    const detailParts = [
      price ? `${price.toLocaleString()} V-Bucks` : 'Item Shop',
      isVaulted && daysSinceLastShop !== null
        ? `Vaulted (${daysSinceLastShop.toLocaleString()}d)`
        : `${meta.shopDays} shop day${meta.shopDays === 1 ? '' : 's'}`,
    ];
    return {
      id: 'item_shop',
      label: isVaulted ? 'Item Shop · Vaulted' : 'Item Shop',
      shortLabel: isVaulted ? 'Vaulted Shop' : 'Item Shop',
      detail: detailParts.join(' · '),
      sourceStatus: 'RELEASED',
      accentHex: m.accentHex,
      isVaulted,
      daysSinceLastShop,
      priceVbucks: price,
      seasonLabel,
    };
  }

  // Default fallback for non-shop released cosmetics: Battle Pass / Season Pass if seasonal, else Free Event
  const m = ACQUISITION_METHOD_META.battle_pass;
  return {
    id: 'battle_pass',
    label: `Battle Pass — ${seasonLabel}`,
    shortLabel: seasonLabel,
    detail: `${seasonLabel} Pass / Progression Reward`,
    sourceStatus: 'RELEASED',
    accentHex: m.accentHex,
    isVaulted: false,
    daysSinceLastShop,
    priceVbucks: null,
    seasonLabel,
  };
}

/**
 * Resolves full VariantChannels and standalone CosmeticVariantToken (`VTID_*`) grants
 * for exclusive, OG, Battle Pass, Enlightened, Ranked, and Hardware cosmetics.
 */
const FULL_VARIANT_PRESETS: Record<string, { channels: CosmeticVariantChannel[]; tokens: string[] }> = {
  cid_028_athena_commando_f: {
    channels: [
      { channel: 'Material', active: 'Material.Mat3', owned: ['Material.Mat1', 'Material.Mat2', 'Material.Mat3'] },
    ],
    tokens: ['CosmeticVariantToken:VTID_RenegadeRaider_OG_BlackGold', 'CosmeticVariantToken:VTID_RenegadeRaider_Checkered'],
  },
  cid_017_athena_commando_m: {
    channels: [
      { channel: 'Parts', active: 'Parts.Stage2', owned: ['Parts.Stage1', 'Parts.Stage2'] },
    ],
    tokens: ['CosmeticVariantToken:VTID_AerialAssault_OG_BlackGold'],
  },
  pickaxe_lockjaw: {
    channels: [
      { channel: 'Particle', active: 'Particle.Particle2', owned: ['Particle.Particle1', 'Particle.Particle2'] },
    ],
    tokens: ['CosmeticVariantToken:VTID_RaidersRevenge_OG'],
  },
  glider_id_001: {
    channels: [
      { channel: 'Material', active: 'Material.Mat2', owned: ['Material.Mat1', 'Material.Mat2'] },
      { channel: 'Parts', active: 'Parts.Stage2', owned: ['Parts.Stage1', 'Parts.Stage2'] },
    ],
    tokens: ['CosmeticVariantToken:VTID_AerialAssaultOne_OG'],
  },
  cid_030_athena_commando_m_halloween: {
    channels: [
      { channel: 'ClothingColor', active: 'ClothingColor.Mat1', owned: ['ClothingColor.Mat0', 'ClothingColor.Mat1', 'ClothingColor.Mat2', 'ClothingColor.Mat3'] },
    ],
    tokens: ['CosmeticVariantToken:VTID_SkullTrooper_PurpleGlow'],
  },
  cid_029_athena_commando_f_halloween: {
    channels: [
      { channel: 'Material', active: 'Material.Mat3', owned: ['Material.Mat1', 'Material.Mat2', 'Material.Mat3'] },
    ],
    tokens: ['CosmeticVariantToken:VTID_GhoulTrooper_Pink'],
  },
  bid_105_ghostportal: {
    channels: [
      { channel: 'Particle', active: 'Particle.Particle1', owned: ['Particle.Particle0', 'Particle.Particle1', 'Particle.Particle2'] },
    ],
    tokens: ['CosmeticVariantToken:VTID_GhostPortal_Purple'],
  },
  cid_547_athena_commando_f_meteorwoman: {
    channels: [
      { channel: 'Material', active: 'Material.Mat3', owned: ['Material.Mat1', 'Material.Mat2', 'Material.Mat3'] },
    ],
    tokens: ['CosmeticVariantToken:VTID_Paradigm_RealityWarrior'],
  },
  cid_757_athena_commando_f_wildcat: {
    channels: [
      { channel: 'ClothingColor', active: 'ClothingColor.Mat3', owned: ['ClothingColor.Mat1', 'ClothingColor.Mat2', 'ClothingColor.Mat3'] },
    ],
    tokens: ['CosmeticVariantToken:VTID_Wildcat_AllStyles'],
  },
  cid_516_athena_commando_m_blackwidowrogue: {
    channels: [
      { channel: 'Material', active: 'Material.Mat3', owned: ['Material.Mat1', 'Material.Mat2', 'Material.Mat3'] },
    ],
    tokens: ['CosmeticVariantToken:VTID_RogueSpiderKnight_AllStyles'],
  },
  cid_116_athena_commando_m_carbideblack: {
    channels: [
      { channel: 'Progressive', active: 'Stage5', owned: ['Stage1', 'Stage2', 'Stage3', 'Stage4', 'Stage5'] },
      { channel: 'Emissive', active: 'Emissive.Emissive4', owned: ['Emissive.Emissive1', 'Emissive.Emissive2', 'Emissive.Emissive3', 'Emissive.Emissive4'] },
    ],
    tokens: ['CosmeticVariantToken:VTID_Omega_Lights_Max'],
  },
  cid_701_athena_commando_m_bananaagent: {
    channels: [
      { channel: 'Progressive', active: 'Stage4', owned: ['Stage1', 'Stage2', 'Stage3', 'Stage4'] },
    ],
    tokens: ['CosmeticVariantToken:VTID_GoldenPeely_Lv350'],
  },
  cid_566_athena_commando_m_crazyeight: {
    channels: [
      { channel: 'Progressive', active: 'Stage4', owned: ['Stage1', 'Stage2', 'Stage3', 'Stage4'] },
    ],
    tokens: ['CosmeticVariantToken:VTID_8Ball_Corrupted_Max'],
  },
  cid_934_athena_commando_m_kepler: {
    channels: [
      { channel: 'Parts', active: 'Parts.Stage5', owned: ['Parts.Stage1', 'Parts.Stage2', 'Parts.Stage3', 'Parts.Stage4', 'Parts.Stage5'] },
    ],
    tokens: ['CosmeticVariantToken:VTID_Mandalorian_FullBeskar'],
  },
  // Ranked Cup Season 1 prizes: Pink / Purple / Orange Hex styles (Orange Hex active).
  character_noblehit: {
    channels: [
      { channel: 'Material', active: 'Mat3', owned: ['Mat0', 'Mat1', 'Mat2', 'Mat3'] },
    ],
    tokens: [],
  },
  pickaxe_noblehit: {
    channels: [
      { channel: 'Particle', active: 'Stage4', owned: ['Stage1', 'Stage2', 'Stage3', 'Stage4'] },
    ],
    tokens: [],
  },
  backpack_noblehit: {
    channels: [
      { channel: 'Particle', active: 'Stage4', owned: ['Stage1', 'Stage2', 'Stage3', 'Stage4'] },
      { channel: 'Material', active: 'Stage0', owned: ['Stage0', 'Stage1'] },
    ],
    tokens: [],
  },
  glider_br44_victory: {
    channels: [
      { channel: 'Particle', active: 'Particle2', owned: ['Particle1', 'Particle2'] },
    ],
    tokens: [],
  },
};

export function resolveCosmeticVariantsAndTokens(
  bareId: string,
  name: string,
  styleCount: number,
  existingVariants: CosmeticVariantChannel[] = [],
): VariantGrantResult {
  const key = normalizeBareId(bareId);
  const variants: CosmeticVariantChannel[] = existingVariants.map((v) => ({
    channel: v.channel,
    active: v.active,
    owned: [...v.owned],
  }));
  const tokens: string[] = [];

  const pushChannel = (ch: CosmeticVariantChannel) => {
    const idx = variants.findIndex((v) => v.channel.toLowerCase() === ch.channel.toLowerCase());
    if (idx >= 0) {
      const mergedOwned = Array.from(new Set([...variants[idx].owned, ...ch.owned]));
      variants[idx] = { channel: ch.channel, active: ch.active, owned: mergedOwned };
    } else {
      variants.push({ channel: ch.channel, active: ch.active, owned: [...ch.owned] });
    }
  };

  const preset = FULL_VARIANT_PRESETS[key];
  if (preset) {
    for (const ch of preset.channels) pushChannel(ch);
    tokens.push(...preset.tokens);
  }

  // Ranked Bronze -> Unreal styles
  if (/ranked|brellaranked|ranker/i.test(key + ' ' + name)) {
    const rankedOwned = [
      'Bronze',
      'Silver',
      'Gold',
      'Platinum',
      'Diamond',
      'Elite',
      'Champion',
      'Unreal',
    ];
    pushChannel({ channel: 'RankedTier', active: 'Unreal', owned: rankedOwned });
    tokens.push('CosmeticVariantToken:VTID_Ranked_Unreal_Unlock');
  }

  // Maya & Build-A-Brella finalized customizer presets
  if (key.includes('cid_695') || name.toLowerCase().includes('gear specialist maya')) {
    pushChannel({ channel: 'Customizer', active: 'Finalized_Tactical', owned: ['Default', 'Finalized_Tactical'] });
    tokens.push('CosmeticVariantToken:VTID_Maya_Finalized');
  }
  if (key.includes('brella') || name.toLowerCase().includes('build-a-brella')) {
    pushChannel({ channel: 'Customizer', active: 'Finalized_Gold', owned: ['Default', 'Finalized_Gold'] });
    tokens.push('CosmeticVariantToken:VTID_Brella_Finalized');
  }

  // Marvel Holo Foil styles
  if (/ironman|thor|groot|storm|mystique|shehulk|drdoom|wolverine/i.test(key) && styleCount >= 3) {
    pushChannel({
      channel: 'Enlightened',
      active: 'HoloFoil',
      owned: ['Default', 'SilverFoil', 'GoldFoil', 'HoloFoil'],
    });
  }

  if (styleCount > 1 && variants.length === 0) {
    pushChannel({
      channel: 'Progressive',
      active: `Stage${styleCount}`,
      owned: Array.from({ length: styleCount }, (_, i) => `Stage${i + 1}`),
    });
  }

  const totalCount = Math.max(
    styleCount || 0,
    variants.reduce((acc, v) => Math.max(acc, v.owned.length), 1),
  );
  return {
    variants,
    variantTokens: Array.from(new Set(tokens)),
    unlockedCount: totalCount,
    totalCount,
  };
}

/**
 * Builds the complete HomebaseBannerIcon & HomebaseBannerColor items map
 * for insertion into BOTH `athena` and `common_core` MCP profiles.
 */
export function buildBannerProfileItems(bannerIds: string[]): Record<
  string,
  { templateId: string; attributes: Record<string, unknown>; quantity: number }
> {
  const out: Record<string, { templateId: string; attributes: Record<string, unknown>; quantity: number }> = {};

  const orderedIds: string[] = [];
  for (const gb of GUARANTEED_BANNER_IDS) orderedIds.push(gb.id);
  for (const id of bannerIds) orderedIds.push(String(id).trim());

  // Deduplicate case-insensitively and keep the canonical guaranteed casing.
  const seenBare = new Set<string>();
  for (const id of orderedIds) {
    if (!id) continue;
    const bare = normalizeBareId(id);
    const bareKey = bare.toLowerCase();
    if (!bare || seenBare.has(bareKey)) continue;
    seenBare.add(bareKey);
    const tid = `HomebaseBannerIcon:${bare}`;
    out[tid] = {
      templateId: tid,
      attributes: {
        item_seen: true,
        banner_id: id,
      },
      quantity: 1,
    };
  }

  for (const c of HOMEBASE_BANNER_COLORS) {
    out[c.templateId] = {
      templateId: c.templateId,
      attributes: {
        item_seen: true,
        color_hex: c.hex,
        secondary_hex: c.secondaryHex,
      },
      quantity: 1,
    };
  }

  return out;
}
