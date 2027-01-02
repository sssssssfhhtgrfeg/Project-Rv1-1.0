import fs from 'node:fs';
import path from 'node:path';
import sharp, { type OverlayOptions } from 'sharp';
import {
  CURATED_PRESETS,
  canonicalizeTemplateId,
  getVault,
  getVaultArchivedSet,
  getVaultFavoriteSet,
  type LockerItem,
} from './vaultStore.ts';
import { isBuiltInEmoteId } from './builtInEmotes.ts';
import {
  clearFortniteAssetCache,
  fortniteGgPngUrl,
  getFortniteGgItemsMap,
  getFortniteGgNumericId,
  LEGACY_ID_ALIASES,
} from './fortniteAssets.ts';
import {
  hasPhMarker,
  isGreenEmPlaceholderIconBuffer,
  isPhPlaceholderEntry,
  isPinkPlaceholderIconBuffer,
  isPlaceholderIconUrl,
} from './phIconDetector.ts';
import { getMyLockerItemKeys, getUnreleasedItemIds, isInMyLocker } from './myLockerAllowlist.ts';
import {
  evaluatePurgeCandidate,
  sanitizeCosmeticVariants,
  type CosmeticVariantChannelLike,
} from './releasePurge.ts';
import {
  FORCED_COMPETITIVE_TEMPLATE_IDS,
  getExclusivityLockedVariants,
  isExclusivityRemovedTemplate,
} from './exclusivityRules.ts';
import {
  ACQUISITION_METHOD_META,
  GUARANTEED_BANNER_IDS,
  HOMEBASE_BANNER_COLORS,
  buildBannerProfileItems,
  classifyAcquisition,
  formatSeasonLabel,
  getUnreleasedInFilesSet,
  isUnreleasedInFiles,
  normalizeBareId,
  resolveCosmeticVariantsAndTokens,
  type AcquisitionInfo,
  type AcquisitionMethodId,
  type BannerColorDef,
  type CosmeticSourceStatus,
  type CosmeticVariantChannel,
} from './cosmeticAcquisition.ts';

let onAthenaFileSynced: (() => void) | null = null;

/** Called after `athena.json` is written so the local backend can mirror the locker. */
export function setOnAthenaFileSynced(callback: (() => void) | null): void {
  onAthenaFileSynced = callback;
}

export type LockerSource = 'account' | 'equipped' | 'fortnite_gg' | 'athena_json';
export type LockerTheme = 'ak47' | 'ak47_square' | 'fortnite_gg';
export type LockerCategoryFilter =
  | 'all'
  | 'exclusives'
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
  | 'kicks'
  | 'sidekicks'
  | 'vehicles'
  | 'instruments'
  | 'auras'
  | 'jam_tracks'
  | 'lego'
  | 'fall_guys'
  | 'sprites'
  | 'music_packs'
  | 'loading_screens'
  | 'banners'
  | 'extras';
export type LockerSortMode = 'rarity' | 'price' | 'season' | 'alphabetical';

export interface CosmeticMetadata {
  id: string;
  templateId: string;
  name: string;
  backendType: string;
  category: CanonicalCategory;
  rarity: string;
  series: string | null;
  iconUrl: string | null;
  fallbackIconUrl: string | null;
  seasonNum: number;
  introductionText: string;
  priceVbucks: number;
  styleCount: number;
  exclusive: boolean;
  ogReason: string | null;
  isReleased: boolean;
  /**
   * Number of days the item appeared in the Item Shop (Fortnite-API
   * `shopHistory`). `0` means never sold; absent means the section has no
   * shop tracking (LEGO styles, Fall Guys beans, banner catalog).
   */
  shopDays?: number;
  /** Most recent Item Shop date (ISO string), or null when never sold. */
  lastShopDate?: string | null;
}

export type CanonicalCategory =
  | 'Exclusives'
  | 'Outfits'
  | 'Back Blings'
  | 'Pickaxes'
  | 'Gliders'
  | 'Contrails'
  | 'Emotes'
  | 'Sprays'
  | 'Emoticons'
  | 'Toys'
  | 'Wraps'
  | 'Kicks'
  | 'Sidekicks'
  | 'Vehicles'
  | 'Instruments'
  | 'Auras'
  | 'Jam Tracks'
  | 'LEGO'
  | 'Fall Guys'
  | 'Music Packs'
  | 'Loading Screens'
  | 'Banners'
  | 'Extras';

export interface ResolvedLockerEntry {
  meta: CosmeticMetadata;
  unlockedStyles: number;
  isExclusiveHighlight: boolean;
  hasPurpleSkull?: boolean;
  hasPinkGhoul?: boolean;
}

export interface LockerRenderRequest {
  source: LockerSource;
  target?: string;
  athenaJson?: unknown;
  theme?: LockerTheme;
  category?: LockerCategoryFilter;
  season?: string;
  sort?: LockerSortMode;
  exclusivesOnly?: boolean;
  displayNameOverride?: string;
  footerText?: string;
  preserveFullResolution?: boolean;
}

export interface LockerSummary {
  displayName: string;
  sourceLabel: string;
  accountLevel: number;
  battleStars: number;
  totalItems: number;
  displayedItems: number;
  unreleasedExcluded: number;
  totalValueVbucks: number;
  counts: {
    outfits: number;
    backBlings: number;
    pickaxes: number;
    gliders: number;
    contrails: number;
    emotes: number;
    sprays: number;
    emoticons: number;
    toys: number;
    wraps: number;
    kicks: number;
    sidekicks: number;
    vehicles: number;
    instruments: number;
    auras: number;
    jamTracks: number;
    lego: number;
    fallGuys: number;
    sprites: number;
    musicPacks: number;
    loadingScreens: number;
    banners: number;
    extras: number;
    exclusives: number;
  };
  width: number;
  height: number;
  bytes: number;
  mimeType: 'image/png';
  filename: string;
  elapsedMs: number;
  cacheHits: number;
  cacheMisses: number;
  seasonFilter?: string;
  warnings: string[];
}

export interface LockerRenderResult {
  buffer: Buffer;
  summary: LockerSummary;
}

const CACHE_DIR = path.resolve('cache', 'cosmetics');
const ICONS_DIR = path.join(CACHE_DIR, 'icons');
const META_CACHE_FILE = path.join(CACHE_DIR, 'metadata_index.json');
const ATHENA_EXPORT_FILE = path.resolve('ProjectR_Data', 'athena.json');
const MAX_DISCORD_BYTES = 7.8 * 1024 * 1024;
const INDEX_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const META_SCHEMA_VERSION = 14;

/**
 * Released Fortnite.gg catalog items omitted by fortnite-api.com (Rocket League
 * decals/bodies/trails and default Festival instruments). They are visible on
 * Fortnite.gg's released catalog and absent from its Leaks list.
 */
const FNGG_RELEASED_CATALOG_FALLBACKS: Array<{
  ggId: number;
  id: string;
  name: string;
  backendType: string;
  category: CanonicalCategory;
  rarity: string;
  seasonNum: number;
}> = [
  { ggId: 23376, id: 'CarBody_RyzaRev', name: 'Ryza Trophy', backendType: 'VehicleCosmetics_Body', category: 'Vehicles', rarity: 'uncommon', seasonNum: 41 },
  { ggId: 15695, id: 'CarBody_Zaku', name: 'Shokunin', backendType: 'VehicleCosmetics_Body', category: 'Vehicles', rarity: 'uncommon', seasonNum: 32 },
  { ggId: 17365, id: 'ID_Skin_OctaneNeon', name: 'Auto Aura', backendType: 'VehicleCosmetics_Skin', category: 'Vehicles', rarity: 'uncommon', seasonNum: 33 },
  { ggId: 15201, id: 'CarSkin_OctaneSticky04', name: 'Spider-Gwen', backendType: 'VehicleCosmetics_Skin', category: 'Vehicles', rarity: 'marvel', seasonNum: 31 },
  { ggId: 15200, id: 'CarSkin_OctaneSticky03', name: 'Scarlet Spider', backendType: 'VehicleCosmetics_Skin', category: 'Vehicles', rarity: 'marvel', seasonNum: 31 },
  { ggId: 15199, id: 'CarSkin_OctaneSticky02', name: 'Classic Spider-Man', backendType: 'VehicleCosmetics_Skin', category: 'Vehicles', rarity: 'marvel', seasonNum: 31 },
  { ggId: 15198, id: 'CarSkin_OctaneSticky01', name: 'Spider-Punk', backendType: 'VehicleCosmetics_Skin', category: 'Vehicles', rarity: 'marvel', seasonNum: 31 },
  { ggId: 14778, id: 'CarSkin_OctaneReaper', name: 'Reaper', backendType: 'VehicleCosmetics_Skin', category: 'Vehicles', rarity: 'uncommon', seasonNum: 31 },
  { ggId: 14855, id: 'CarSkin_OctaneMothman', name: 'Mothman', backendType: 'VehicleCosmetics_Skin', category: 'Vehicles', rarity: 'uncommon', seasonNum: 31 },
  { ggId: 14854, id: 'CarSkin_OctaneNailsdid', name: 'Longclaw', backendType: 'VehicleCosmetics_Skin', category: 'Vehicles', rarity: 'uncommon', seasonNum: 31 },
  { ggId: 14777, id: 'CarSkin_OctaneKitty04', name: 'PUMA Palermo', backendType: 'VehicleCosmetics_Skin', category: 'Vehicles', rarity: 'gaming', seasonNum: 31 },
  { ggId: 14776, id: 'CarSkin_OctaneKitty03', name: 'PUMA High-Octane', backendType: 'VehicleCosmetics_Skin', category: 'Vehicles', rarity: 'gaming', seasonNum: 31 },
  { ggId: 14775, id: 'CarSkin_OctaneKitty02', name: 'Puma RS-X', backendType: 'VehicleCosmetics_Skin', category: 'Vehicles', rarity: 'gaming', seasonNum: 31 },
  { ggId: 14406, id: 'CarSkin_OctaneAW2', name: 'A.W.', backendType: 'VehicleCosmetics_Skin', category: 'Vehicles', rarity: 'uncommon', seasonNum: 30 },
  { ggId: 14363, id: 'CarSkin_OctaneMurk', name: 'Merc with a Motor', backendType: 'VehicleCosmetics_Skin', category: 'Vehicles', rarity: 'marvel', seasonNum: 30 },
  { ggId: 11136, id: 'Sparks_Guitar_Generic', name: 'Opening Act', backendType: 'SparksGuitar', category: 'Instruments', rarity: 'common', seasonNum: 28 },
  { ggId: 11126, id: 'Sparks_Bass_Generic', name: 'First Bass', backendType: 'SparksBass', category: 'Instruments', rarity: 'common', seasonNum: 28 },
  { ggId: 11133, id: 'Sparks_Drum_Generic', name: 'Garage Classic', backendType: 'SparksDrum', category: 'Instruments', rarity: 'common', seasonNum: 28 },
  { ggId: 11145, id: 'Sparks_Mic_Generic', name: 'The Mic', backendType: 'SparksMic', category: 'Instruments', rarity: 'common', seasonNum: 28 },
  { ggId: 11141, id: 'Sparks_Keytar_Generic', name: 'Keytar Classic', backendType: 'SparksKeyboard', category: 'Instruments', rarity: 'common', seasonNum: 28 },
];

export interface ExclusiveStyleRule {
  id: string;
  tags: string[];
  reason: string;
  styleReason: string;
}

/**
 * Exact verified exclusive/OG cosmetic bare IDs (checked against fortnite-api.com & Fortnite.gg).
 * Covers non-returning Hardware, Console, Mobile, Promotional, Twitch Prime, STW Founder/Pickaxe,
 * Tournament/FNCS Champion, Victory Umbrellas, and Chapter 1 Battle Pass items across all categories.
 */
const EXCLUSIVE_BY_ID: Record<string, string> = {
  // Hardware / Console / Mobile / Retail / Promotional exclusives (never sold in Item Shop)
  cid_175_athena_commando_m_celestial: 'EXCLUSIVE', // Galaxy (Samsung Note 9 / Tab S4)
  bid_138_celestial: 'EXCLUSIVE', // Galactic Disc
  pickaxe_id_116_celestial: 'EXCLUSIVE', // Stellar Axe
  glider_id_090_celestial: 'EXCLUSIVE', // Discovery
  trails_id_075_celestial: 'EXCLUSIVE', // Celestial Contrail
  cid_313_athena_commando_m_kpopfashion: 'EXCLUSIVE', // IKONIK (Samsung S10)
  eid_kpopdance03: 'EXCLUSIVE', // Scenario (IKONIK bundle)
  cid_479_athena_commando_f_davinci: 'EXCLUSIVE', // Glow (Samsung Galaxy)
  eid_davinci: 'EXCLUSIVE', // Levitate (Glow bundle)
  cid_434_athena_commando_f_stealthhonor: 'EXCLUSIVE', // Wonder (Honor 20)
  cid_342_athena_commando_m_streetracermetallic: 'EXCLUSIVE', // Honor Guard (Honor View 20)
  cid_757_athena_commando_f_wildcat: 'EXCLUSIVE', // Wildcat (Nintendo Switch)
  bid_521_wildcat: 'EXCLUSIVE', // Sleek Strike (Nintendo Switch)
  cid_183_athena_commando_m_modernmilitaryred: 'EXCLUSIVE', // Double Helix (Nintendo Switch)
  bid_114_modernmilitaryred: 'EXCLUSIVE', // Telemetry
  pickaxe_id_099_modernmilitaryred: 'EXCLUSIVE', // Pinpoint
  glider_id_075_modernmilitaryred: 'EXCLUSIVE', // Rotor
  cid_174_athena_commando_f_carbidewhite: 'EXCLUSIVE', // Eon (Xbox One S)
  pickaxe_id_077_carbidewhite: 'EXCLUSIVE', // Resonator
  glider_id_056_carbidewhite: 'EXCLUSIVE', // Aurora
  cid_371_athena_commando_m_speedymidnight: 'EXCLUSIVE', // Dark Vertex (Xbox One S)
  bid_234_speedymidnight: 'EXCLUSIVE', // Dark Deflector
  pickaxe_id_178_speedymidnight: 'EXCLUSIVE', // Dark Razor
  glider_id_131_speedymidnight: 'EXCLUSIVE', // Dark Forerunner
  cid_516_athena_commando_m_blackwidowrogue: 'EXCLUSIVE', // Rogue Spider Knight (Xbox One S)
  bid_346_blackwidowrogue: 'EXCLUSIVE', // Rogue Spider Shield
  cid_259_athena_commando_m_streetops: 'EXCLUSIVE', // Reflex (NVIDIA GeForce Promo)
  bid_140_streetopsmale: 'EXCLUSIVE', // Response Unit
  pickaxe_id_118_streetops: 'EXCLUSIVE', // Angular Axe
  glider_id_092_streetops: 'EXCLUSIVE', // Pivot
  cid_386_athena_commando_m_streetopsstealth: 'EXCLUSIVE', // Stealth Reflex (NVIDIA GeForce)
  bid_249_streetopsstealth: 'EXCLUSIVE', // Stealth Response Unit
  pickaxe_id_189_streetopsstealth: 'EXCLUSIVE', // Stealth Angular Axe
  glider_id_137_streetopsstealth: 'EXCLUSIVE', // Stealth Pivot
  cid_113_athena_commando_m_blueace: 'EXCLUSIVE', // Royale Bomber (PS4 bundle)
  cid_441_athena_commando_f_cyberscavengerblue: 'EXCLUSIVE', // Neo Versa (PS4 bundle)
  cid_052_athena_commando_f_psblue: 'EXCLUSIVE', // Blue Team Leader (PS Plus)
  glider_id_013_psblue: 'EXCLUSIVE', // Blue Streak (PS Plus)
  cid_138_athena_commando_m_psburnout: 'EXCLUSIVE', // Blue Striker (PS Plus)
  bid_055_psburnout: 'EXCLUSIVE', // Blue Shift (PS Plus)
  pickaxe_id_088_psburnout: 'EXCLUSIVE', // Controller (PS Plus)
  glider_id_067_psburnout: 'EXCLUSIVE', // Flappy (PS Plus)
  trails_id_019_psburnout: 'EXCLUSIVE', // Artifact (PS Plus)
  cid_360_athena_commando_m_techopsblue: 'EXCLUSIVE', // Carbon Commando (PS Plus)
  bid_224_techopsblue: 'EXCLUSIVE', // Carbon Pack (PS Plus)
  pickaxe_id_256_techopsblue: 'EXCLUSIVE', // Pneumatic Twin (PS Plus)
  glider_id_150_techopsblue: 'EXCLUSIVE', // Coaxial Blue (PS Plus)
  wrap_121_techopsblue: 'EXCLUSIVE', // Radiant Blue (PS Plus)
  cid_296_athena_commando_m_math: 'EXCLUSIVE', // Prodigy (PS Plus)
  cid_657_athena_commando_f_techopsblue: 'EXCLUSIVE', // Trilogy (PS Plus)
  bid_448_techopsbluefemale: 'EXCLUSIVE', // Reliant Blue (PS Plus)
  cid_711_athena_commando_m_longshorts: 'EXCLUSIVE', // Point Patroller (PS Plus)
  bid_482_longshorts: 'EXCLUSIVE', // Recon Strike (PS Plus)
  pickaxe_id_464_longshortsmale: 'EXCLUSIVE', // Perfect Point (PS Plus)
  glider_id_217_longshortsmale: 'EXCLUSIVE', // Stratosphere (PS Plus)
  trails_id_091_longshorts: 'EXCLUSIVE', // Down Arrow (PS Plus)
  wrap_281_longshorts: 'EXCLUSIVE', // Point Patrol (PS Plus)
  cid_926_athena_commando_f_streetfashiondiamond: 'EXCLUSIVE', // Cloud Striker (PS Plus)
  bid_644_streetfashiondiamond: 'EXCLUSIVE', // Elevation (PS Plus)
  cid_783_athena_commando_m_aquajacket: 'EXCLUSIVE', // Surf Strider (Intel bundle)
  pickaxe_id_400_aquajacketmale: 'EXCLUSIVE', // Wavecrest (Intel bundle)
  glider_id_212_aquajacketmale: 'EXCLUSIVE', // Sky Sail (Intel bundle)
  cid_850_athena_commando_f_skullbritecube: 'EXCLUSIVE', // Dark Skully (Xbox Series S)
  bid_604_skullbritecube: 'EXCLUSIVE', // Dark Skully Satchel (Xbox Series S)
  pickaxe_id_461_skullbritecube: 'EXCLUSIVE', // Dark Splitter (Xbox Series S)
  cid_660_athena_commando_f_bandageninjablue: 'EXCLUSIVE', // Indigo Kuno (PS Cup)
  bid_452_bandageninjablue: 'EXCLUSIVE', // Indigo Kama (PS Cup)
  pickaxe_id_338_bandageninjablue1h: 'EXCLUSIVE', // Twin Talons (PS Cup)
  cid_851_athena_commando_m_bittenhead: 'EXCLUSIVE', // Tart Tycoon (#FreeFortnite)
  cid_478_athena_commando_f_worldcup: 'WORLD CUP', // World Warrior (2019 World Cup)
  wrap_102_worldcup2019: 'WORLD CUP', // World Cup 2019 Wrap
  eid_trophycelebration: 'WORLD CUP', // Kiss The Cup (2019 World Cup)
  musicpack_016_worldcup: 'WORLD CUP', // Winner's Circle (2019 World Cup)
  lsid_146_worldcup2019: 'WORLD CUP', // Quest for the Cup (2019 World Cup)
  pickaxe_id_294_candycane: 'EXCLUSIVE', // Merry Mint Axe (GameStop/retail promo)
  eid_wir: 'EXCLUSIVE', // Hot Marat (Ralph Breaks the Internet S6 promo)
  eid_boogiedown: 'EXCLUSIVE', // Boogie Down (2FA reward)
  cid_a_271_athena_commando_m_fncs_purple: 'FNCS', // Victor Elite (Ch2 S8 FNCS Exclusive)
  pickaxe_id_376_fncs: 'FNCS', // The Axe of Champions (FNCS Winner)
  pickaxe_id_804_fncss20male: 'FNCS', // The Axe of Champions 2.0
  pickaxe_fncschampion: 'FNCS', // The Axe of Champions 3.0

  // Twitch Prime Pack 1 & Pack 2
  cid_085_athena_commando_m_twitch: 'TWITCH PRIME', // Sub Commander
  cid_089_athena_commando_m_retrogrey: 'TWITCH PRIME', // Havoc
  bid_029_retrogrey: 'TWITCH PRIME', // Backup Plan
  cid_114_athena_commando_f_tacticalwoodland: 'TWITCH PRIME', // Trailblazer
  pickaxe_id_039_tacticalblack: 'TWITCH PRIME', // Instigator
  pickaxe_id_044_tacticalurbanhammer: 'TWITCH PRIME', // Tenderizer
  glider_id_018_twitch: 'TWITCH PRIME', // Slipstream
  eid_hiphop01: 'TWITCH PRIME', // Freestylin'

  // Save the World Founders & STW Progression Pickaxes
  cid_095_athena_commando_m_founder: 'FOUNDER', // Warpaint
  cid_096_athena_commando_f_founder: 'FOUNDER', // Rose Team Leader
  bid_032_foundermale: 'FOUNDER', // Pursuit
  bid_033_founderfemale: 'FOUNDER', // Skirmish
  founderglider: 'FOUNDER', // Founder's Glider
  founderumbrella: 'FOUNDER', // Founder's Umbrella
  umbrella_founders: 'FOUNDER', // Legacy Founder's Umbrella alias
  pickaxe_id_153_roseleader: 'FOUNDER', // Rose Glow
  glider_id_161_roseleader: 'FOUNDER', // Rose Rider
  eid_ridethepony_athena: 'FOUNDER / S2', // Ride The Pony (S2 BP / STW)
  eid_ridetheponytwo: 'OG S2 / STW', // Pony Up (OG S2 owners in SX)
  pickaxe_id_stw001_tier_1: 'STW PICKAXE', // Ol' Woody
  pickaxe_id_stw002_tier_3: 'STW PICKAXE', // Tech Axe
  pickaxe_id_stw003_tier_4: 'STW PICKAXE', // Hydraulic Wrecker
  pickaxe_id_stw004_tier_5: 'STW PICKAXE', // Vindertech Elite
  pickaxe_id_stw005_tier_6: 'STW PICKAXE', // Laser Pick
  pickaxe_id_stw006_tier_7: 'STW PICKAXE', // Axehammer

  // Non-returning Chapter 1 Season 1 rewards & Battle Pass exclusives (S2 - SX)
  glider_warthog: 'OG S1', // Mako (Season 1 level 25 glider)
  umbrella_snowflake: 'OG S2', // Snowflake (Season 2 win umbrella)
  cid_032_athena_commando_m_medieval: 'OG S2', // Blue Squire
  cid_033_athena_commando_f_medieval: 'OG S2', // Royale Knight
  cid_035_athena_commando_m_medieval: 'OG S2', // Black Knight
  cid_039_athena_commando_f_disco: 'OG S2', // Sparkle Specialist
  bid_001_bluesquire: 'OG S2', // Squire Shield
  bid_002_royaleknight: 'OG S2', // Royale Shield
  bid_004_blackknight: 'OG S2', // Black Shield
  pickaxe_id_011_medieval: 'OG S2', // Axecalibur
  pickaxe_id_012_district: 'OG S2', // Pulse Axe
  pickaxe_id_013_teslacoil: 'OG S2', // AC/DC
  glider_id_002_medieval: 'OG S2', // Sir Glider the Brave
  glider_id_003_district: 'OG S2', // Royale X
  glider_id_004_disco: 'OG S2', // Get Down!
  eid_floss: 'OG S2', // Floss
  eid_worm: 'OG S2', // The Worm
  cid_082_athena_commando_m_scavenger: 'OG S3', // Rust Lord
  cid_084_athena_commando_m_assassin: 'OG S3', // The Reaper
  bid_028_spaceblack: 'OG S3', // Dark Matter
  pickaxe_id_028_space: 'OG S3', // EVA
  pickaxe_id_029_assassin: 'OG S3', // Trusty No. 2
  glider_id_017_assassin: 'OG S3', // High Octane
  eid_bestmates: 'OG S3', // Best Mates
  eid_takethel: 'OG S3', // Take The L
  umbrella_assassin_suit: 'LIMITED',
  umbrella_assassinsuit: 'LIMITED', // One Shot (Wick's Bounty)
  cid_115_athena_commando_m_carbideblue: 'OG S4', // Carbide
  cid_116_athena_commando_m_carbideblack: 'OG S4', // Omega
  pickaxe_id_047_carbideblue: 'OG S4', // Positron
  pickaxe_id_048_carbideblack: 'OG S4', // Onslaught
  glider_id_033_valor: 'OG S4', // Wings of Valor
  glider_id_034_carbideblue: 'OG S4', // Intrepid
  eid_goodvibes: 'OG S4', // Orange Justice
  cid_161_athena_commando_m_drift: 'OG S5', // Drift
  cid_165_athena_commando_m_darkviking: 'OG S5', // Ragnarok
  cid_200_athena_commando_m_darkpaintballer: 'OG S5', // Enforcer
  bid_072_vikingmale: 'OG S5', // Enduring Cape
  bid_073_darkviking: 'OG S5', // Frozen Shroud
  bid_100_darkpaintballer: 'OG S5', // Subjugator
  pickaxe_id_068_drift: 'OG S5', // Rift Edge
  pickaxe_id_069_darkviking: 'OG S5', // Permafrost
  cid_237_athena_commando_f_cowgirl: 'OG S6', // Calamity
  cid_230_athena_commando_m_werewolf: 'OG S6', // Dire
  bid_119_vampirefemale: 'OG S6', // Dusk Wings
  bid_121_redriding: 'OG S6', // Fabled Cape
  cid_286_athena_commando_f_neoncat: 'OG S7', // Lynx
  cid_288_athena_commando_m_iceking: 'OG S7', // The Ice King
  cid_347_athena_commando_m_pirateprogressive: 'OG S8', // Blackheart
  cid_349_athena_commando_m_banana: 'OG S8', // Peely
  cid_352_athena_commando_f_shiny: 'OG S8', // Luxe
  eid_banana: 'OG S8', // Nana Nana
  eid_conga: 'OG S8', // Conga
  cid_408_athena_commando_f_strawberrypilot: 'OG S9', // Rox
  cid_407_athena_commando_m_battlesuit: 'OG S9', // Vendetta
  bid_265_battlesuit: 'OG S9', // Retribution
  bid_270_streetdemon: 'OG S9', // Spectral Spine
  pickaxe_id_206_strawberrypilot_1h: 'OG S9', // Harmonic Axes
  pickaxe_id_210_bunkerman: 'OG S9', // Bunker Basher
  cid_486_athena_commando_f_streetracerdrift: 'OG SX', // Catalyst
  cid_484_athena_commando_m_knightremix: 'OG SX', // Ultima Knight
  cid_483_athena_commando_f_graffitiremix: 'OG SX', // Tilted Teknique
  cid_485_athena_commando_f_sparkleremix: 'OG SX', // Sparkle Supreme
  cid_488_athena_commando_m_rustremix: 'OG SX', // X-Lord
  cid_489_athena_commando_m_voyagerremix: 'OG SX', // Eternal Voyager
  bid_319_streetracerdriftremix: 'OG SX', // Atmosphere
};

/**
 * Edit-style / Variant-gated exclusives (items across all categories that have a
 * rare / OG / platform-exclusive edit style that can NEVER return).
 * Any cosmetic matching one of these rules is ALWAYS included in Exclusive / OG.
 */
const EXCLUSIVE_STYLE_RULES: ExclusiveStyleRule[] = [
  { id: 'cid_030_athena_commando_m_halloween', tags: ['clothingcolor.mat1'], reason: 'PURPLE GLOW (OG 2017)', styleReason: 'PURPLE GLOW STYLE' },
  { id: 'cid_029_athena_commando_f_halloween', tags: ['material.mat3'], reason: 'PINK GHOUL (OG 2017)', styleReason: 'PINK GHOUL STYLE' },
  { id: 'bid_105_ghostportal', tags: ['particle.particle1'], reason: 'PURPLE PORTAL (OG 2017)', styleReason: 'PURPLE PORTAL STYLE' },
  { id: 'cid_028_athena_commando_f', tags: ['material.mat3'], reason: 'BLACK & GOLD (OG S1)', styleReason: 'OG BLACK & GOLD STYLE' },
  { id: 'cid_017_athena_commando_m', tags: ['parts.stage2'], reason: 'BLACK & GOLD (OG S1)', styleReason: 'OG BLACK & GOLD STYLE' },
  { id: 'glider_id_001', tags: ['material.mat2', 'parts.stage2'], reason: 'BLACK & GOLD (OG S1)', styleReason: 'OG BLACK & GOLD STYLE' },
  { id: 'pickaxe_lockjaw', tags: ['particle.particle2'], reason: 'BLACK & GOLD (OG S1)', styleReason: 'OG BLACK & GOLD STYLE' },
  { id: 'cid_547_athena_commando_f_meteorwoman', tags: ['material.mat3'], reason: 'REALITY WARRIOR (OG SX)', styleReason: 'REALITY WARRIOR STYLE' },
  { id: 'cid_315_athena_commando_m_teriyakifish', tags: ['parts.stage3'], reason: 'WORLD CUP 2019 STYLE', styleReason: 'WORLD CUP 2019 STYLE' },
  { id: 'cid_116_athena_commando_m_carbideblack', tags: ['emissive.emissive1', 'emissive.emissive2', 'emissive.emissive3', 'progressive.stage5'], reason: 'OMEGA LIGHTS (OG S4)', styleReason: 'OG S4' },
  { id: 'cid_115_athena_commando_m_carbideblue', tags: ['emissive.emissive1', 'emissive.emissive2', 'emissive.emissive3', 'progressive.stage5'], reason: 'CARBIDE LIGHTS (OG S4)', styleReason: 'OG S4' },
  { id: 'cid_701_athena_commando_m_bananaagent', tags: ['progressive.stage4', 'solidgold_level350'], reason: 'GOLDEN PEELY LV350', styleReason: 'GOLDEN PEELY STYLE' },
  { id: 'cid_694_athena_commando_m_catburglar', tags: ['progressive.stage4', 'solidgold_level350'], reason: 'GOLDEN MIDAS LV140', styleReason: 'GOLDEN MIDAS STYLE' },
  { id: 'cid_692_athena_commando_m_henchmantough', tags: ['progressive.stage4'], reason: 'GOLDEN BRUTUS LV180', styleReason: 'GOLDEN BRUTUS STYLE' },
  { id: 'cid_691_athena_commando_f_tntina', tags: ['progressive.stage4'], reason: 'GOLDEN TNTINA LV260', styleReason: 'GOLDEN TNTINA STYLE' },
  { id: 'cid_690_athena_commando_f_photographer', tags: ['progressive.stage4'], reason: 'GOLDEN SKYE LV300', styleReason: 'GOLDEN SKYE STYLE' },
  { id: 'cid_693_athena_commando_m_buffcat', tags: ['progressive.stage4'], reason: 'GOLDEN MEOWSCLES LV220', styleReason: 'GOLDEN MEOWSCLES STYLE' },
  { id: 'cid_566_athena_commando_m_crazyeight', tags: ['progressive.stage4', '100_scratched'], reason: 'CORRUPTED SCRATCH LV350', styleReason: 'CORRUPTED SCRATCH STYLE' },
  { id: 'cid_971_athena_commando_m_jupiter_s0z6m', tags: ['material.mat2'], reason: 'MATTE BLACK (XBOX SERIES)', styleReason: 'MATTE BLACK STYLE' },
  { id: 'cid_a_295_athena_commando_m_rustybolt_fehj0', tags: ['material.mat2'], reason: 'MATTE BLACK (XBOX SERIES)', styleReason: 'MATTE BLACK STYLE' },
  { id: 'cid_964_athena_commando_m_historian_869bc', tags: ['parts.stage2'], reason: 'ARMORED KRATOS (PS5)', styleReason: 'ARMORED PS5 STYLE' },
  { id: 'cid_a_062_athena_commando_f_alchemy_xd6gp', tags: ['material.mat2', 'parts.stage2'], reason: 'ICE HUNTER (PS5)', styleReason: 'ICE HUNTER PS5 STYLE' },
];

const RARITY_DEFAULT_PRICE: Record<string, number> = {
  legendary: 2000,
  epic: 1500,
  rare: 1200,
  uncommon: 800,
  common: 500,
  icon: 1500,
  marvel: 1500,
  dc: 1500,
  gaminglegends: 1500,
  starwars: 1500,
  dark: 1500,
  slurp: 1500,
  shadow: 1500,
  frozen: 1500,
  lava: 1500,
};

interface PaletteEntry {
  bgInner: string;
  bgOuter: string;
  bar: string;
  label: string;
  rank: number;
}

const RARITY_PALETTE: Record<string, PaletteEntry> = {
  exclusive: { bgInner: '#8a6b16', bgOuter: '#271e07', bar: '#f5c542', label: 'Exclusive', rank: 0 },
  unreleased: { bgInner: '#0e7490', bgOuter: '#0a212a', bar: '#22d3ee', label: 'Unreleased', rank: 1 },
  icon: { bgInner: '#1b89a8', bgOuter: '#0c2c38', bar: '#36d6f4', label: 'Icon', rank: 2 },
  marvel: { bgInner: '#9e1f27', bgOuter: '#350a0d', bar: '#ef3b45', label: 'Marvel', rank: 3 },
  dc: { bgInner: '#345594', bgOuter: '#111d36', bar: '#5b8ef0', label: 'DC', rank: 4 },
  gaminglegends: { bgInner: '#4e3f9e', bgOuter: '#1c1540', bar: '#8e7dff', label: 'Gaming', rank: 5 },
  starwars: { bgInner: '#1e429f', bgOuter: '#0b183d', bar: '#60a5fa', label: 'Star Wars', rank: 6 },
  dark: { bgInner: '#78269c', bgOuter: '#270b35', bar: '#d946ef', label: 'Dark', rank: 7 },
  slurp: { bgInner: '#0e7fa0', bgOuter: '#082c39', bar: '#2ee5f7', label: 'Slurp', rank: 8 },
  shadow: { bgInner: '#475569', bgOuter: '#141923', bar: '#94a3b8', label: 'Shadow', rank: 9 },
  frozen: { bgInner: '#2e86b8', bgOuter: '#0f2d40', bar: '#7dd3fc', label: 'Frozen', rank: 10 },
  lava: { bgInner: '#b54a18', bgOuter: '#3b1506', bar: '#fb923c', label: 'Lava', rank: 11 },
  legendary: { bgInner: '#c76c21', bgOuter: '#422006', bar: '#f59e0b', label: 'Legendary', rank: 20 },
  epic: { bgInner: '#7e30b8', bgOuter: '#280d40', bar: '#c084fc', label: 'Epic', rank: 21 },
  rare: { bgInner: '#1c78c2', bgOuter: '#082742', bar: '#38bdf8', label: 'Rare', rank: 22 },
  uncommon: { bgInner: '#3e8e2c', bgOuter: '#132e0d', bar: '#6ee755', label: 'Uncommon', rank: 23 },
  common: { bgInner: '#64748b', bgOuter: '#1e293b', bar: '#94a3b8', label: 'Common', rank: 24 },
};

function normalizeRarityKey(rarity?: string | null, series?: string | null): string {
  const s = (series || '').toLowerCase().replace(/[^a-z]/g, '');
  if (s.includes('icon')) return 'icon';
  if (s.includes('marvel')) return 'marvel';
  if (s.includes('dc')) return 'dc';
  if (s.includes('gaming')) return 'gaminglegends';
  if (s.includes('starwars')) return 'starwars';
  if (s.includes('dark')) return 'dark';
  if (s.includes('slurp')) return 'slurp';
  if (s.includes('shadow')) return 'shadow';
  if (s.includes('frozen')) return 'frozen';
  if (s.includes('lava')) return 'lava';

  const r = (rarity || 'common').toLowerCase().replace(/[^a-z]/g, '');
  if (r in RARITY_PALETTE) return r;
  if (r.includes('mythic')) return 'exclusive';
  return 'common';
}

function backendTypeToCategory(backendType: string, templateId = ''): CanonicalCategory {
  const bt = backendType.toLowerCase();
  const tid = templateId.toLowerCase();
  if (bt === 'athenacharacter' || tid.startsWith('athenacharacter:')) return 'Outfits';
  if (bt === 'athenabackpack' || tid.startsWith('athenabackpack:')) return 'Back Blings';
  if (
    bt === 'cosmeticcompanion' ||
    bt === 'athenapet' ||
    bt === 'athenapetcarrier' ||
    tid.startsWith('cosmeticcompanion:') ||
    tid.startsWith('athenapet:') ||
    tid.startsWith('athenapetcarrier:')
  ) {
    return 'Sidekicks';
  }
  if (bt === 'athenapickaxe' || tid.startsWith('athenapickaxe:')) return 'Pickaxes';
  if (bt === 'athenaglider' || tid.startsWith('athenaglider:')) return 'Gliders';
  if (bt === 'athenaskydivecontrail' || tid.startsWith('athenaskydivecontrail:')) return 'Contrails';
  if (bt === 'athenadance' || tid.startsWith('athenadance:')) return 'Emotes';
  if (bt === 'athenaspray' || tid.startsWith('athenaspray:')) return 'Sprays';
  if (bt === 'athenaemoji' || tid.startsWith('athenaemoji:')) return 'Emoticons';
  if (bt === 'athenatoy' || tid.startsWith('athenatoy:')) return 'Toys';
  if (bt === 'athenaitemwrap' || tid.startsWith('athenaitemwrap:')) return 'Wraps';
  if (bt.includes('shoe') || tid.startsWith('cosmeticshoes:')) return 'Kicks';
  if (bt.includes('vehicle') || tid.startsWith('vehiclecosmetics')) return 'Vehicles';
  if (bt === 'sparkssong' || tid.startsWith('sparkssong:')) return 'Jam Tracks';
  if (bt === 'sparksaura' || tid.startsWith('sparksaura:')) return 'Auras';
  if (bt.startsWith('sparks') || tid.startsWith('sparks')) return 'Instruments';
  if (bt.startsWith('juno') || tid.startsWith('juno')) return 'LEGO';
  if (bt === 'beanoutfit' || tid.startsWith('beanoutfit:')) return 'Fall Guys';
  if (bt === 'athenamusicpack' || tid.startsWith('athenamusicpack:')) return 'Music Packs';
  if (bt === 'athenaloadingscreen' || tid.startsWith('athenaloadingscreen:')) return 'Loading Screens';
  if (bt === 'bannertoken' || tid.startsWith('bannertoken:')) return 'Banners';
  return 'Extras';
}

function inferPriceVbucks(
  category: CanonicalCategory,
  rarityKey: string,
  exclusive: boolean,
): number {
  if (exclusive) {
    if (category === 'Outfits') return 1500;
    if (category === 'Pickaxes') return 1200;
    if (category === 'Gliders') return 800;
    if (category === 'Emotes') return 500;
    return 1000;
  }
  const base = RARITY_DEFAULT_PRICE[rarityKey] ?? 800;
  if (category === 'Outfits') return base;
  if (category === 'Pickaxes') return Math.min(1500, Math.round(base * 0.65 / 100) * 100 || 500);
  if (category === 'Gliders') return Math.min(1500, Math.round(base * 0.6 / 100) * 100 || 500);
  if (category === 'Back Blings') return Math.min(800, Math.round(base * 0.35 / 100) * 100 || 400);
  if (category === 'Sidekicks') return 1200;
  if (category === 'Emotes') return Math.min(800, rarityKey === 'rare' || rarityKey === 'icon' ? 500 : 200);
  if (category === 'Wraps') return rarityKey === 'epic' ? 700 : rarityKey === 'rare' ? 500 : 300;
  if (category === 'Kicks') return 1000;
  if (category === 'Vehicles') return 1500;
  if (category === 'Instruments') return 800;
  if (category === 'Auras') return 500;
  if (category === 'Jam Tracks') return 500;
  if (category === 'LEGO') return 500;
  if (category === 'Contrails') return 400;
  if (category === 'Music Packs') return 200;
  if (category === 'Sprays' || category === 'Emoticons' || category === 'Toys' || category === 'Banners') return 200;
  if (category === 'Loading Screens') return 200;
  return 500;
}

export function detectExclusive(
  id: string,
  _name = '',
  variantTags: string[] = [],
): { exclusive: boolean; reason: string | null } {
  const cleanId = id.trim().toLowerCase();
  const bareRaw = cleanId.includes(':') ? cleanId.split(':')[1] : cleanId;
  const bare = LEGACY_ID_ALIASES[bareRaw] || bareRaw;
  const normalizedTags = variantTags.map((t) => t.trim().toLowerCase()).filter(Boolean);

  // 1. Check cosmetics with rare / OG / platform-exclusive edit styles.
  // Any cosmetic that owns a non-returning exclusive edit style belongs in Exclusive / OG
  // even when inspected from the base catalog or without explicit variant tags.
  for (const rule of EXCLUSIVE_STYLE_RULES) {
    if (rule.id === bare || rule.id === bareRaw) {
      const matched = normalizedTags.some((tag) =>
        rule.tags.some((req) => tag.includes(req)),
      );
      return {
        exclusive: true,
        reason: matched ? rule.reason : rule.styleReason,
      };
    }
  }

  // 2. Exact exclusive cosmetic IDs across Outfits, Back Blings, Pickaxes, Gliders, Emotes, Wraps, etc.
  const reason = EXCLUSIVE_BY_ID[bare] || EXCLUSIVE_BY_ID[bareRaw];
  if (reason) return { exclusive: true, reason };

  // 3. All Season / Event / Sprite / Ranked Victory Umbrellas & STW progression pickaxes
  if (/^umbrella_/i.test(bare) && !/^umbrella_(bronze|silver|gold|platinum)$/i.test(bare)) {
    return { exclusive: true, reason: 'VICTORY UMBRELLA' };
  }
  if (/^pickaxe_id_stw00[1-6]_tier_/i.test(bare)) {
    return { exclusive: true, reason: 'STW PICKAXE' };
  }

  return { exclusive: false, reason: null };
}

export function isInternalEmoteSubAsset(id: string, backendType = '', hasIcon = true): boolean {
  if (backendType.toLowerCase() !== 'athenadance') return false;
  if (hasIcon) return false;
  return /(_follower|_joiner|_offset|_owner|_sync_)/i.test(id);
}

const CHAPTER_SEASON_RANGES: Record<string, [number, number]> = {
  ch1: [1, 10],
  ch2: [11, 18],
  ch3: [19, 22],
  ch4: [23, 27],
  ch5: [28, 32],
  ch6: [33, 38],
  ch7: [39, 43],
  ch8: [44, 99],
};

export function normalizeSeasonFilter(raw?: string): string {
  const clean = (raw || 'all').trim().toLowerCase().replace(/\s+/g, '');
  if (!clean || clean === 'all' || clean === 'any') return 'all';
  if (clean === 'og' || clean === 'ch4og' || clean === 's_og') return '27';
  if (clean === 'remix' || clean === 'ch2remix') return '32';
  if (clean === 'sx' || clean === 's10' || clean === 'ch1s10' || clean === 'ch1sx') return '10';
  if (/^ch[1-8]$/.test(clean)) return clean;
  const mS = clean.match(/^s(\d{1,2})$/);
  if (mS) return String(Number.parseInt(mS[1], 10));
  if (/^\d{1,2}$/.test(clean)) return String(Number.parseInt(clean, 10));
  return 'all';
}

export function formatSeasonFilterLabel(raw?: string): string {
  const norm = normalizeSeasonFilter(raw);
  if (norm === 'all') return 'All Seasons';
  if (/^ch([1-8])$/.test(norm)) return `Chapter ${norm.slice(2)}`;
  if (norm === '27') return 'Ch4 Season OG (S27)';
  if (norm === '32') return 'Ch2 Remix (S32)';
  if (norm === '10') return 'Ch1 Season X (S10)';
  return `Season ${norm}`;
}

export function matchesSeasonFilter(meta: CosmeticMetadata, filter?: string): boolean {
  const norm = normalizeSeasonFilter(filter);
  if (norm === 'all') return true;
  const range = CHAPTER_SEASON_RANGES[norm];
  if (range) {
    return meta.seasonNum >= range[0] && meta.seasonNum <= range[1];
  }
  const targetNum = Number.parseInt(norm, 10);
  if (Number.isFinite(targetNum)) {
    return meta.seasonNum === targetNum;
  }
  return true;
}

export function isInternalIconlessAsset(
  id: string,
  name = '',
  backendType = '',
  hasIcon = true,
): boolean {
  if (isInternalEmoteSubAsset(id, backendType, hasIcon)) return true;
  if (hasIcon) return false;
  const lower = id.trim().toLowerCase();
  const nameLower = name.trim().toLowerCase();
  if (/^(cid_npc_|cid_vip_|cid_stwhero|bid_empty|bid_stwhero|bannertoken_tbd_|defaultdualwieldpickaxe|carskin_default|carskin_hict1)/.test(lower)) {
    return true;
  }
  if (nameLower === 'blank' || nameLower === 'empty backpack' || nameLower === 'default decal') {
    return true;
  }
  if (backendType.toLowerCase() === 'athenapet' && lower.startsWith('petid_')) {
    return true;
  }
  return false;
}

function upgradeFullApiIconUrl(rawUrl?: string | null): string | null {
  if (!rawUrl) return null;
  if (/\.(webp|jpg|jpeg|svg)(\?|$)/i.test(rawUrl)) return null;
  if (rawUrl.includes('fortnite.gg/img/items/')) {
    // Only keep valid numeric Fortnite.gg PNG URLs
    return /fortnite\.gg\/img\/items\/\d+\/icon\.png/i.test(rawUrl) ? rawUrl : null;
  }
  if (rawUrl.includes('fortnite-api.com/images/cosmetics/')) {
    return rawUrl
      .replace(/\/smallicon\.png$/i, '/icon.png')
      .replace(/\/small\.png$/i, '/large.png');
  }
  return /\.png(\?|$)/i.test(rawUrl) ? rawUrl : null;
}

function applyFortniteGgIconUrls(meta: CosmeticMetadata): void {
  const numId = getFortniteGgNumericId(meta.id);
  const ggUrl = numId ? fortniteGgPngUrl(numId) : null;
  const existingPrimary = upgradeFullApiIconUrl(meta.iconUrl);
  const existingFallback = upgradeFullApiIconUrl(meta.fallbackIconUrl);
  const apiUrl =
    (existingPrimary && !existingPrimary.includes('fortnite.gg') ? existingPrimary : null) ||
    (existingFallback && !existingFallback.includes('fortnite.gg') ? existingFallback : null);

  if (ggUrl) {
    meta.iconUrl = ggUrl;
    meta.fallbackIconUrl = apiUrl;
  } else {
    meta.iconUrl = apiUrl;
    meta.fallbackIconUrl = null;
  }
}

export function isSpriteRelatedCosmetic(meta: Pick<CosmeticMetadata, 'id' | 'name' | 'seasonNum'>): boolean {
  if (meta.seasonNum < 33) return false;
  return (
    /sprite|pixie/i.test(meta.name) ||
    /sprite|pixie/i.test(meta.id) ||
    /^umbrella_(cloud|blaze|bubble)puff$/i.test(meta.id)
  );
}

export function isUnreleasedBlacklisted(
  id: string,
  name = '',
  desc = '',
  backendType = '',
  rarity = '',
): boolean {
  const idLower = (id || '').trim().toLowerCase();
  const nameLower = (name || '').trim().toLowerCase();
  const btLower = (backendType || '').trim().toLowerCase();
  const isOutfit = btLower === 'athenacharacter' || idLower.startsWith('cid_') || idLower.startsWith('character_');

  // Explicitly protect legitimate released items that contain trigger words
  if (nameLower.includes('212th battalion trooper')) return false;
  if (idLower === 'character_grandscheme_yellow' || idLower === 'jido_character_grandscheme_yellow') return false;
  if (idLower === 'bid_078_streetracercobrafemale') return false; // Ballistic back bling (Season 5)
  if (idLower === 'trails_id_047_ammobelt') return false; // Ballistics contrail (Season 8)
  if (idLower === 'wrap_grandschemec') return false; // Wolf Pack Battalion wrap (Star Wars)
  if (idLower === 'eid_copiouscranes') return false; // Origami Battalion emote
  if (idLower === 'cid_a_408_athena_commando_m_rebirthfresh_c') return false; // Heavy Hitter Hector (Ch3S2 Item Shop)
  if (nameLower.includes('heavy hitter hector')) return false;
  if (nameLower.includes('heavy hooks') || nameLower.includes('heavy heart') || nameLower.includes('heavy hook')) return false;
  if (nameLower.includes('heavy metal omega') || nameLower.includes('heavy bag') || nameLower.includes('heavy harvester')) return false;
  if (idLower === 'sid_placeholder_561') return false; // Heavy - The Marias Jam Track
  if (idLower === 'eid_mannequin') return false; // Let's Go Back emote

  // 1. Random placeholder items across all categories (dice/question mark randomizers)
  if (
    nameLower === 'random' ||
    /^random\s*(\(|$)/i.test(nameLower) ||
    idLower === 'cid_random' ||
    /^(cid|mimosa|shoes|glider|pickaxe|wrap|trails|sparks|musicpack|lsid).*_random$/i.test(idLower)
  ) {
    return true;
  }

  // 2. Default recruit outfits (Uncommon / Common recruits, mannequins, default placeholders)
  if (
    nameLower === 'recruit' ||
    nameLower === 'default' ||
    nameLower === 'default outfit' ||
    /^recruit\s*(\(|$)/i.test(nameLower) ||
    /^default\s*(\(|$)/i.test(nameLower)
  ) {
    return true;
  }
  if (/^cid_(00[1-8]|55[6-9]|56[0-3]|87[3-9]|88[0-2])_/i.test(idLower)) {
    return true;
  }
  if (
    idLower === 'cid_defaultoutfit' ||
    idLower.startsWith('cid_creative_mannequin_') ||
    idLower.startsWith('cid_mannequin_') ||
    idLower.includes('rebirthdefault') ||
    idLower.includes('commando_f_default') ||
    idLower.includes('commando_m_default') ||
    idLower.startsWith('cid_recruit_')
  ) {
    return true;
  }

  // 3. Unreleased default prime skins (Ballistics Tech, Battalion Leader, Battalion Brawler, Recon Raider primes)
  if (
    nameLower === 'ballistics tech' ||
    nameLower === 'battalion leader' ||
    nameLower === 'battalion brawler' ||
    /^ballistics tech\s*(\(|$)/i.test(nameLower) ||
    /^battalion leader\s*(\(|$)/i.test(nameLower) ||
    /^battalion brawler\s*(\(|$)/i.test(nameLower)
  ) {
    return true;
  }
  if (isOutfit && (nameLower.includes('battalion') || nameLower.includes('ballistic'))) {
    return true;
  }
  if (
    /^cid_a_2(7[2-9]|8[0-5])_athena_commando_/i.test(idLower) ||
    /^character_primeredux(_[a-z])?$/i.test(idLower) ||
    idLower === 'character_f_placeholder_f' ||
    idLower === 'character_f_placeholder_g' ||
    idLower === 'character_m_placeholder' ||
    idLower === 'character_habitatsecurity' ||
    idLower === 'character_waterfallcharm_f' ||
    idLower === 'character_waterfallcharm_g'
  ) {
    return true;
  }

  // 4. Chapter 6 NPC boss 'Heavy' (Heavy Elite Legionnaire, Heavy Grunt Wastelander, and NPC bosses)
  if (
    (isOutfit && (nameLower === 'heavy' || /^heavy\s*(\(|$)/i.test(nameLower))) ||
    nameLower.includes('heavy elite legionnaire') ||
    nameLower.includes('heavy grunt wastelander') ||
    idLower.includes('echonyx') ||
    idLower.includes('furynyx') ||
    idLower.includes('_apparition_heavy') ||
    idLower.includes('_marauderheavy') ||
    idLower === 'character_solidmist_boss'
  ) {
    return true;
  }

  // 5. NPC-only, test, dev, blank, placeholder, PH/[PH], TBD, and duplicate internal assets
  if (
    hasPhMarker(id) ||
    hasPhMarker(name) ||
    hasPhMarker(desc)
  ) {
    return true;
  }
  if (
    idLower.startsWith('cid_npc_') ||
    idLower.startsWith('bid_npc_') ||
    idLower.startsWith('character_npc_') ||
    idLower.startsWith('eid_npc_') ||
    idLower.endsWith('_npc') ||
    /\bfor npcs?\b/i.test(nameLower) ||
    (isOutfit && idLower.endsWith('_boss'))
  ) {
    return true;
  }
  const purgeDecision = evaluatePurgeCandidate({
    id,
    templateId: backendType ? `${backendType}:${id}` : id,
    name: name || id,
    description: desc,
    backendType,
    categoryHint: 'br',
  });
  if (purgeDecision.purged && purgeDecision.reason !== 'placeholder_or_missing_asset') {
    return true;
  }
  if (
    nameLower === 'npc' ||
    nameLower === 'tbd' ||
    nameLower === 'null' ||
    nameLower === 'blank' ||
    nameLower === 'default decal' ||
    nameLower === 'test' ||
    nameLower === 'test spray' ||
    /^[!?.\s]+$/.test(nameLower) ||
    /^set_\d+_[a-z]{2}$/i.test(nameLower)
  ) {
    return true;
  }
  // Internal duplicate pet actors (real Back Bling Pets are AthenaPetCarrier; Sidekicks are CosmeticCompanion)
  if (btLower === 'athenapet') {
    return true;
  }
  // TBD, test, proxy, basic default, and Switch/Mobile/LOD/Cinematic duplicates
  if (
    /(^|[_-])tbd([_-]|$)/i.test(idLower) ||
    /(forswitchlod|_lod\d|_3l_|jonesy3l|_cine$|_grapplerasset$)/i.test(idLower) ||
    /(proxytest|teststaticparts|spid_000_testspray|spid_001_basicbanner|musicpack_000_default|musicpack_000_stw_default|glider_wealthlambfateuniversal)/i.test(idLower) ||
    /_proto$/i.test(idLower)
  ) {
    return true;
  }
  // Non-Jam-Track placeholder IDs (real Festival Jam Tracks legitimately use sid_placeholder_*)
  if (btLower !== 'sparkssong' && !idLower.startsWith('sid_placeholder_') && /placeholder/i.test(idLower)) {
    return true;
  }
  // Duplicate Party Royale / audio / sync / follower / owned / Creative-copy variants
  if (
    (btLower === 'athenadance' || idLower.startsWith('eid_')) &&
    /(raisin|_sync|_follower|_owned|_onlyintro|_infinitetolerance|_joinadhocsquads?|_papayacomms|_creativefloat|_copy|_fe)$/i.test(idLower)
  ) {
    return true;
  }
  if (idLower.startsWith('eid_generic_hifive_')) {
    return true;
  }
  if (btLower === 'athenamusicpack' && /raisin$/i.test(idLower)) {
    return true;
  }
  if (btLower === 'athenatoy' && /_creative$/i.test(idLower)) {
    return true;
  }

  // 6. Linked LEGO / Fall Guys styles of blacklisted base outfits
  if (idLower.startsWith('jido_') || idLower.startsWith('bean_')) {
    const baseId = idLower.replace(/^(jido_|bean_)/, '');
    if (isUnreleasedBlacklisted(baseId, '', '', 'athenacharacter', '')) {
      return true;
    }
  }

  return false;
}

function reclassifyIndexEntries(index: CompactMetaIndex): void {
  if (!index?.itemsById) return;
  const hasAuthoritativeBanners = Boolean(index.sectionCounts?.banners && index.sectionCounts.banners > 0);
  for (const m of Object.values(index.itemsById)) {
    m.category = backendTypeToCategory(m.backendType, m.templateId);
    const excl = detectExclusive(m.id, m.name);
    m.exclusive = excl.exclusive;
    m.ogReason = excl.reason;
    applyFortniteGgIconUrls(m);
    const hasShopHistory = typeof m.shopDays === 'number' && m.shopDays > 0;
    if (
      m.isReleased &&
      !hasShopHistory &&
      (!m.iconUrl ||
        !m.name?.trim() ||
        isPhPlaceholderEntry(m) ||
        isUnreleasedBlacklisted(m.id, m.name, '', m.backendType, m.rarity) ||
        isInternalIconlessAsset(m.id, m.name, m.backendType, Boolean(m.iconUrl)) ||
        (hasAuthoritativeBanners && m.id.toLowerCase().startsWith('bannertoken_')))
    ) {
      m.isReleased = false;
    }
  }
  // Propagate Exclusive / OG flags and unreleased state to linked LEGO Styles (JIDO_*) and Fall Guys Beans (Bean_*)
  for (const m of Object.values(index.itemsById)) {
    const bt = m.backendType.toLowerCase();
    if (bt === 'junooutfitstyle' || bt === 'beanoutfit') {
      const bare = m.id.replace(/^(jido_|bean_)/i, '').toLowerCase();
      const linked = index.itemsById[bare];
      if (linked) {
        if (!linked.isReleased) {
          m.isReleased = false;
        } else if (linked.exclusive && !m.exclusive) {
          m.exclusive = true;
          m.ogReason = linked.ogReason;
        }
      }
    }
  }
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeIconFilename(id: string): string {
  return id.toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 90) + '.png';
}

function truncateText(text: string, maxChars: number): string {
  const clean = text.trim();
  if (clean.length <= maxChars) return clean;
  return clean.slice(0, Math.max(3, maxChars - 1)).trimEnd() + '…';
}

// ---------------------------------------------------------------------------
// 1. Metadata Index & Local Cache (./cache/cosmetics/)
// ---------------------------------------------------------------------------

export interface CosmeticSectionCounts {
  br: number;
  tracks: number;
  instruments: number;
  cars: number;
  lego: number;
  legoKits: number;
  beans: number;
  banners?: number;
}

export interface CosmeticCategoryCounts {
  outfits: number;
  backBlings: number;
  pickaxes: number;
  gliders: number;
  contrails: number;
  emotes: number;
  sprays: number;
  emoticons: number;
  toys: number;
  wraps: number;
  kicks: number;
  sidekicks: number;
  vehicles: number;
  instruments: number;
  auras: number;
  jamTracks: number;
  lego: number;
  fallGuys: number;
  sprites: number;
  musicPacks: number;
  loadingScreens: number;
  banners: number;
  extras: number;
  exclusives: number;
}

interface CompactMetaIndex {
  schemaVersion?: number;
  fetchedAt: string;
  itemsById: Record<string, CosmeticMetadata>;
  itemsByName: Record<string, string>;
  sectionCounts?: CosmeticSectionCounts;
  sources?: string[];
}

let metaIndexMem: CompactMetaIndex | null = null;
let metaLoadPromise: Promise<CompactMetaIndex> | null = null;
/** Older-schema disk cache kept as read-only fallback when a rebuild is offline. */
let staleMetaCache: CompactMetaIndex | null = null;

function ensureCacheDirs() {
  fs.mkdirSync(ICONS_DIR, { recursive: true });
}

interface FortniteApiItem {
  id?: string;
  cosmeticId?: string;
  vehicleId?: string;
  name?: string;
  title?: string;
  artist?: string;
  description?: string;
  type?: { value?: string; displayValue?: string; backendValue?: string };
  rarity?: { value?: string; backendValue?: string };
  series?: { value?: string; backendValue?: string };
  images?: { smallIcon?: string; icon?: string; featured?: string; small?: string; large?: string; wide?: string };
  albumArt?: string;
  introduction?: { chapter?: string; season?: string; text?: string; backendValue?: number };
  variants?: Array<{ options?: unknown[] }>;
  added?: string;
  /** Item Shop appearance dates (only returned when `responseFlags=4`). */
  shopHistory?: string[];
}

interface FortniteApiUnifiedResponse {
  data?: {
    br?: FortniteApiItem[];
    tracks?: FortniteApiItem[];
    instruments?: FortniteApiItem[];
    cars?: FortniteApiItem[];
    lego?: FortniteApiItem[];
    legoKits?: FortniteApiItem[];
    beans?: FortniteApiItem[];
  };
}

function emptySectionCounts(): CosmeticSectionCounts {
  return { br: 0, tracks: 0, instruments: 0, cars: 0, lego: 0, legoKits: 0, beans: 0, banners: 0 };
}

function emptyCategoryCounts(): CosmeticCategoryCounts {
  return {
    outfits: 0,
    backBlings: 0,
    pickaxes: 0,
    gliders: 0,
    contrails: 0,
    emotes: 0,
    sprays: 0,
    emoticons: 0,
    toys: 0,
    wraps: 0,
    kicks: 0,
    sidekicks: 0,
    vehicles: 0,
    instruments: 0,
    auras: 0,
    jamTracks: 0,
    lego: 0,
    fallGuys: 0,
    sprites: 0,
    musicPacks: 0,
    loadingScreens: 0,
    banners: 0,
    extras: 0,
    exclusives: 0,
  };
}

function isCosmeticReleased(
  raw: FortniteApiItem,
  section: keyof CosmeticSectionCounts = 'br',
): boolean {
  const name = (raw.name || raw.title || '').trim().toLowerCase();
  const desc = (raw.description || '').trim().toLowerCase();
  const id = (raw.id || '').trim().toLowerCase();

  // BR items must have a real name; non-BR styles (lego) may derive names from cosmeticId.
  if (section !== 'lego' && (!name || name === 'tbd' || name === 'null' || name === 'none')) {
    return false;
  }
  // Official Item Shop history is authoritative proof of release. It overrides
  // placeholder descriptions (for example a new shop pickaxe with "TBD") and
  // default/NPC/duplicate name heuristics ("Blank" vehicle skins, Chapter 6
  // boss outfits, descriptions such as "No System too encrypted.").
  const shopDays = Array.isArray(raw.shopHistory) ? raw.shopHistory.length : 0;
  if (shopDays > 0) {
    const shopIcon = Boolean(raw.images?.smallIcon || raw.images?.icon || raw.images?.featured);
    const emoteSubAsset =
      section === 'br' && isInternalEmoteSubAsset(id, raw.type?.backendValue || '', shopIcon);
    if (!emoteSubAsset) return true;
  }
  if (desc === 'tbd' || desc === 'placeholder' || desc === 'test') return false;
  if (/\b(unreleased|scrapped|removed|staging|encrypted|placeholder|do not ship|do not use|debug|devonly|dev only)\b/i.test(`${name} ${desc}`)) return false;
  if (isUnreleasedBlacklisted(id, name, desc, raw.type?.backendValue || '', raw.rarity?.value || '')) {
    return false;
  }
  if (/^(npc_|test_|dev_|qa_|debug_|staging_|internal_|bot_|ioguard_)/i.test(id)) return false;

  const hasIcon = Boolean(raw.images?.smallIcon || raw.images?.icon || raw.images?.featured);
  if (section === 'br' && isInternalEmoteSubAsset(id, raw.type?.backendValue || '', hasIcon)) {
    return false;
  }

  // Accept items with either an introduction chapter/season text OR a real added timestamp.
  // Earlier logic required introduction.text unconditionally, which wrongly excluded 1,200+
  // released BR cosmetics plus every Jam Track, Instrument, Car, LEGO Kit, and Bean.
  const hasIntro = Boolean(raw.introduction && raw.introduction.text);
  const hasAdded = Boolean(raw.added && !Number.isNaN(Date.parse(raw.added)));
  if (section === 'br') return hasIntro || hasAdded;
  return hasAdded || hasIntro || section !== 'lego' ? true : Boolean(raw.cosmeticId);
}

// Duplicate catalog IDs that resolve to the same Fortnite.gg item as a kept ID.
// Keep one canonical entry so the locker never shows the same cosmetic twice.
const HIDDEN_LOCKER_ALIAS_IDS = new Set([
  'backpack_sparrow_01',
  'backpack_sparrow_02',
  'character_blockstack_ziggy',
  'emoji_teamwork',
  'loadingscreen_s42_rankedbr',
  'jbpid_anp_drdoomlivingspace',
  'bannertoken_s31_burntbagel',
  'eid_hifive_syncowned',
]);

/**
 * Built-in emotes belong to their owner outfit and duplicate alias IDs map to
 * the same cosmetic. Keep both out of locker items and locker cards.
 */
export function isHiddenLockerCosmetic(meta: Pick<CosmeticMetadata, 'id' | 'backendType'>): boolean {
  const id = String(meta.id || '').trim().toLowerCase();
  if (!id) return false;
  if (isBuiltInEmoteId(id)) return true;
  return HIDDEN_LOCKER_ALIAS_IDS.has(id);
}

const PLACEHOLDER_SHOP_NAMES = new Set([
  'tbd',
  'placeholder',
  'null',
  'none',
  'npc',
  'test',
  'unnamed',
  'unknown',
  'banner',
  'blank',
  'default',
  'default outfit',
  'recruit',
]);

/**
 * True when a catalog entry can appear in the Fortnite.gg locker export:
 * Fortnite officially released it (`isReleased`) and its name/id is not a
 * TBD/placeholder/default entry. Released items that never hit the Item Shop
 * (Battle Pass, quests, exclusives, ...) stay in the export.
 */
export function isFortniteGgExportableCosmetic(meta: CosmeticMetadata): boolean {
  if (!meta.isReleased) return false;
  const name = (meta.name || '').trim();
  const lower = name.toLowerCase();
  const idLower = (meta.id || '').trim().toLowerCase();
  if (!lower || !idLower || lower === idLower) return false;
  if (PLACEHOLDER_SHOP_NAMES.has(lower) || /^recruit\s*\(/.test(lower)) return false;
  if (/^set_\d+_[a-z]{2}$/.test(lower)) return false;
  if (/(^|[^a-z])(tbd|placeholder|unreleased)([^a-z]|$)/.test(lower)) return false;
  // Default Recruit / mannequin outfits and Prime default skins.
  if (/^cid_(00[1-8]|55[6-9]|56[0-3]|87[3-9]|88[0-2])_/.test(idLower)) return false;
  if (
    idLower.includes('rebirthdefault') ||
    idLower.startsWith('cid_creative_mannequin_') ||
    idLower.startsWith('cid_mannequin_') ||
    idLower.startsWith('cid_recruit_') ||
    idLower === 'cid_defaultoutfit' ||
    /^cid_a_2(7[2-9]|8[0-5])_athena_commando_/.test(idLower)
  ) {
    return false;
  }
  return true;
}

/**
 * Strict "official released by Epic / Fortnite" check used by Unlock All + STW.
 * Rejects unreleased flags, PH placeholders, the swept unreleased list and
 * TBD / placeholder / coming-soon names.
 */
const UNRELEASED_NAME_WORDS = new Set([
  'tbd',
  'tba',
  'placeholder',
  'unreleased',
  'wip',
  'proto',
  'dummy',
  'dev',
  'debug',
  'test',
  'testing',
  'npc',
  'scrapped',
  'unfinished',
]);

/**
 * True when a name/id looks like an unreleased, TBD, placeholder or dev-only
 * cosmetic. Used to keep those items out of every locker and vault surface.
 */
export function hasUnreleasedNameToken(...values: Array<string | null | undefined>): boolean {
  for (const raw of values) {
    const text = String(raw || '').trim().toLowerCase();
    if (!text) continue;
    if (/(^|[^a-z])(tbd|tba|placeholder|unreleased|coming soon|scrapped|do not ship)([^a-z]|$)/.test(text)) {
      return true;
    }
    const words = text.split(/[^a-z0-9]+/).filter(Boolean);
    if (words.some((word) => UNRELEASED_NAME_WORDS.has(word))) return true;
  }
  return false;
}

// Released Fortnite.gg catalog items whose names contain filter words such as
// "dummy", "test", "proto" or "dev" (artist names, real product names, NPC
// outfits, cinematic music packs). Fortnite.gg marks them released and they
// are not in the unreleased list, so keep them in Unlock All and the export.
const RELEASED_NAME_TOKEN_EXCEPTION_IDS = new Set([
  'jbpid_soso_laba',
  'musicpack_092_cine',
  'musicpack_079_s16_cine',
  'backpack_tealmink',
  'character_ironclash',
  'cid_795_athena_commando_m_dummeez',
  'character_dummy_fncs',
  'bid_560_candyapple_wtxxo',
  'wrap_ironclash',
  'eid_soappocket_punch',
  'character_summerdummy',
  'character_echonyx',
  'backpack_oxidehoard',
  'character_furynyx',
  'eid_cattlejar',
  'eid_brandcreed',
  'pickaxe_id_420_candyapplesour_jxbza',
  'id_booster_alphadevreward',
  'pickaxe_tealmink',
  'character_frostiron',
  'companion_whinedummeez',
  'wrap_259_dummeez',
  'pickaxe_ironclash',
  'sid_placeholder_88',
]);

export function isOfficialReleasedCosmetic(
  meta: Pick<CosmeticMetadata, 'id' | 'name' | 'isReleased' | 'backendType' | 'rarity'>,
  unreleasedIds: Set<string> = getUnreleasedItemIds(),
): boolean {
  if (!meta.isReleased) return false;
  const idLower = (meta.id || '').trim().toLowerCase();
  const name = (meta.name || '').trim().toLowerCase();
  if (!idLower || !name) return false;
  if (isPhPlaceholderEntry(meta)) return false;
  const releasedNameException = RELEASED_NAME_TOKEN_EXCEPTION_IDS.has(idLower);
  const legitJamTrack =
    (meta.backendType || '').trim().toLowerCase() === 'sparkssong' &&
    idLower.startsWith('sid_placeholder_');
  if (
    !releasedNameException &&
    (hasUnreleasedNameToken(meta.name) || (!legitJamTrack && hasUnreleasedNameToken(meta.id)))
  ) {
    return false;
  }
  if (unreleasedIds.has(idLower)) return false;
  if (/(^|[^a-z])(tbd|tba|placeholder|unreleased|coming soon)([^a-z]|$)/.test(name)) {
    return false;
  }
  if (
    !releasedNameException &&
    isUnreleasedBlacklisted(meta.id, meta.name, '', meta.backendType || '', meta.rarity || '')
  ) {
    return false;
  }
  return true;
}

/**
 * Official released catalogue entries that Unlock All + STW may unlock:
 * only items already present in the owner's Fortnite.gg My Locker link.
 */
export function getOfficialUnlockAllMetas(index: CompactMetaIndex): CosmeticMetadata[] {
  const lockerKeys = getMyLockerItemKeys();
  const unreleasedIds = getUnreleasedItemIds();
  const out: CosmeticMetadata[] = [];
  for (const meta of Object.values(index.itemsById)) {
    if (!isOfficialReleasedCosmetic(meta, unreleasedIds)) continue;
    if (!isFortniteGgExportableCosmetic(meta)) continue;
    if (isHiddenLockerCosmetic(meta)) continue;
    if (lockerKeys && !isInMyLocker(lockerKeys, meta.id)) continue;
    out.push(meta);
  }
  return out;
}

/** Bare ids unlocked by Unlock All + STW (My Locker official released items only). */
export function getUnlockAllOfficialIds(index: CompactMetaIndex): string[] {
  return getOfficialUnlockAllMetas(index).map((m) => m.id.toLowerCase());
}

const SEASON_DATE_RANGES: Array<[string, number]> = [
  ['2026-06-01', 41],
  ['2026-03-19', 40],
  ['2025-11-30', 39],
  ['2025-11-02', 38],
  ['2025-08-07', 37],
  ['2025-06-07', 36],
  ['2025-05-02', 35],
  ['2025-02-21', 34],
  ['2024-12-01', 33],
  ['2024-11-02', 32],
  ['2024-08-16', 31],
  ['2024-05-24', 30],
  ['2024-03-08', 29],
  ['2023-12-03', 28],
  ['2023-11-03', 27],
  ['2023-08-25', 26],
  ['2023-06-09', 25],
  ['2023-03-10', 24],
  ['2022-12-04', 23],
  ['2022-09-18', 22],
  ['2022-06-05', 21],
  ['2022-03-20', 20],
  ['2021-12-05', 19],
  ['2021-09-13', 18],
  ['2021-06-08', 17],
  ['2021-03-16', 16],
  ['2020-12-02', 15],
  ['2020-08-27', 14],
  ['2020-06-17', 13],
  ['2020-02-20', 12],
  ['2019-10-15', 11],
  ['2019-08-01', 10],
  ['2019-05-09', 9],
  ['2019-02-28', 8],
  ['2018-12-06', 7],
  ['2018-09-27', 6],
  ['2018-07-12', 5],
  ['2018-05-01', 4],
  ['2018-02-22', 3],
  ['2017-12-14', 2],
];

function seasonFromAddedDate(added?: string): number {
  if (!added) return 1;
  const datePart = added.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) return 1;
  for (const [start, num] of SEASON_DATE_RANGES) {
    if (datePart >= start) return num;
  }
  return 1;
}

function resolveIntroSeasonNum(
  intro?: FortniteApiItem['introduction'],
  added?: string,
): number {
  if (typeof intro?.backendValue === 'number' && intro.backendValue > 0) {
    return intro.backendValue;
  }
  const ch = Number.parseInt(intro?.chapter || '', 10);
  const rawS = (intro?.season || '').trim().toUpperCase();
  if (rawS === 'X') return 10;
  if (rawS === 'OG') return ch === 4 ? 27 : 27;
  if (rawS === 'REMIX') return 32;
  const sNum = Number.parseInt(rawS, 10);
  if (Number.isFinite(ch) && ch >= 1 && ch <= 8 && Number.isFinite(sNum) && sNum >= 1) {
    const base = CHAPTER_SEASON_RANGES[`ch${ch}`]?.[0];
    if (base) return base + sNum - 1;
  }
  if (Number.isFinite(sNum) && sNum >= 1) return sNum;
  return seasonFromAddedDate(added);
}

export async function getCosmeticIndex(forceRefresh = false): Promise<CompactMetaIndex> {
  ensureCacheDirs();
  if (!forceRefresh && metaIndexMem && metaIndexMem.schemaVersion === META_SCHEMA_VERSION) {
    return metaIndexMem;
  }

  if (!forceRefresh && fs.existsSync(META_CACHE_FILE)) {
    try {
      const stat = fs.statSync(META_CACHE_FILE);
      const parsed = JSON.parse(fs.readFileSync(META_CACHE_FILE, 'utf8')) as CompactMetaIndex;
      const sample = parsed?.itemsById ? Object.values(parsed.itemsById)[0] : undefined;
      if (
        parsed?.itemsById &&
        Object.keys(parsed.itemsById).length > 100 &&
        typeof sample?.isReleased === 'boolean' &&
        parsed.schemaVersion === META_SCHEMA_VERSION
      ) {
        reclassifyIndexEntries(parsed);
        parsed.schemaVersion = META_SCHEMA_VERSION;
        const hasBannersCatalog = Boolean(parsed.sectionCounts?.banners && parsed.sectionCounts.banners > 0);
        if (!hasBannersCatalog) {
          try {
            const bResp = await fetch('https://fortnite-api.com/v1/banners', {
              headers: { 'User-Agent': 'ProjectR-LockerChecker/1.0' },
              signal: AbortSignal.timeout(12000),
            });
            if (bResp.ok) {
              const bJson = (await bResp.json()) as {
                data?: Array<{
                  id?: string;
                  name?: string;
                  category?: string;
                  introduction?: { chapter?: string; season?: string; text?: string; backendValue?: number };
                  images?: { smallIcon?: string; icon?: string };
                }>;
              };
              let addedBanners = 0;
              for (const raw of bJson.data || []) {
                if (!raw.id) continue;
                const lower = raw.id.toLowerCase();
                if (parsed.itemsById[lower]) continue;
                const iconUrl = raw.images?.smallIcon || raw.images?.icon || null;
                if (!iconUrl) continue;
                const seasonNum = resolveIntroSeasonNum(raw.introduction);
                parsed.itemsById[lower] = {
                  id: raw.id,
                  templateId: `BannerToken:${raw.id}`,
                  name: (raw.name || raw.id).trim(),
                  backendType: 'BannerToken',
                  category: 'Banners',
                  rarity: 'common',
                  series: raw.category || null,
                  iconUrl,
                  fallbackIconUrl: raw.images?.icon || null,
                  seasonNum,
                  introductionText: raw.introduction?.text || `Season ${seasonNum}`,
                  priceVbucks: 200,
                  styleCount: 0,
                  exclusive: false,
                  ogReason: null,
                  isReleased: true,
                };
                addedBanners += 1;
              }
              parsed.sectionCounts = {
                ...emptySectionCounts(),
                ...(parsed.sectionCounts || {}),
                banners: (bJson.data || []).length || addedBanners,
              };
              const srcSet = new Set(parsed.sources || []);
              srcSet.add('https://fortnite-api.com/v1/banners');
              parsed.sources = Array.from(srcSet);
            }
          } catch {
            // Keep existing index if banners endpoint is unreachable
          }
        }
        metaIndexMem = parsed;
        try {
          fs.writeFileSync(META_CACHE_FILE, JSON.stringify(parsed));
        } catch {
          // Ignore cache write failure
        }
        if (Date.now() - stat.mtimeMs < INDEX_MAX_AGE_MS) {
          return parsed;
        }
      } else if (
        parsed?.itemsById &&
        Object.keys(parsed.itemsById).length > 100 &&
        typeof sample?.isReleased === 'boolean'
      ) {
        // Old schema (no shop fields): keep it as a fallback in case the rebuild
        // cannot reach fortnite-api.com.
        staleMetaCache = parsed;
      }
    } catch {
      // Rebuild below
    }
  }

  if (metaLoadPromise && !forceRefresh) return metaLoadPromise;

  if (forceRefresh) {
    failedIconCache.clear();
    clearFortniteAssetCache();
  }

  metaLoadPromise = (async () => {
    await getFortniteGgItemsMap(forceRefresh);
    const itemsById: Record<string, CosmeticMetadata> = {};
    const itemsByName: Record<string, string> = {};
    const sectionCounts = emptySectionCounts();
    const sources: string[] = ['https://fortnite.gg/api/items.json'];

    const shopFieldsFromRaw = (
      raw: FortniteApiItem,
    ): Pick<CosmeticMetadata, 'shopDays' | 'lastShopDate'> => {
      const days = Array.isArray(raw.shopHistory)
        ? raw.shopHistory.filter((d): d is string => typeof d === 'string' && d.length > 0)
        : [];
      return { shopDays: days.length, lastShopDate: days.length ? days[days.length - 1] : null };
    };

    const registerItem = (meta: CosmeticMetadata) => {
      const lowerId = meta.id.toLowerCase();
      if (!lowerId) return;
      applyFortniteGgIconUrls(meta);
      if (meta.isReleased && isInternalIconlessAsset(meta.id, meta.name, meta.backendType, Boolean(meta.iconUrl))) {
        meta.isReleased = false;
      }
      itemsById[lowerId] = meta;
      const normName = meta.name.toLowerCase().trim();
      if (normName && !(normName in itemsByName)) {
        itemsByName[normName] = lowerId;
      }
    };

    const ingestBrList = (list: FortniteApiItem[]) => {
      for (const raw of list) {
        if (!raw.id || !raw.name) continue;
        const backendType = raw.type?.backendValue || 'AthenaCharacter';
        const category = backendTypeToCategory(backendType, `${backendType}:${raw.id}`);
        const rarityKey = normalizeRarityKey(raw.rarity?.value, raw.series?.value);
        const excl = detectExclusive(raw.id, raw.name);
        const seasonNum = resolveIntroSeasonNum(raw.introduction, raw.added);
        const sanitizedVariants = sanitizeCosmeticVariants(raw.variants as CosmeticVariantChannelLike[] | undefined);
        const maxOpts = sanitizedVariants.kept.reduce(
          (acc, v) => acc + (Array.isArray(v.options) ? v.options.length : 0),
          0,
        );
        const styleCount = maxOpts > 1 ? Math.min(24, maxOpts) : 0;
        const apiIconUrl = raw.images?.icon || raw.images?.featured || raw.images?.smallIcon || null;
        const ggNumId = getFortniteGgNumericId(raw.id);
        const ggUrl = ggNumId ? fortniteGgPngUrl(ggNumId) : null;

        registerItem({
          id: raw.id,
          templateId: `${backendType}:${raw.id}`,
          name: raw.name,
          backendType,
          category,
          rarity: rarityKey,
          series: raw.series?.value || null,
          iconUrl: ggUrl || apiIconUrl,
          fallbackIconUrl: ggUrl ? apiIconUrl : null,
          seasonNum,
          introductionText: raw.introduction?.text || `Season ${seasonNum}`,
          priceVbucks: inferPriceVbucks(category, rarityKey, excl.exclusive),
          styleCount,
          exclusive: excl.exclusive,
          ogReason: excl.reason,
          isReleased: isCosmeticReleased(raw, 'br'),
          ...shopFieldsFromRaw(raw),
        });
        sectionCounts.br += 1;
      }
    };

    let unifiedOk = false;
    try {
      // `responseFlags=4` adds Item Shop history (`shopHistory`) to each item.
      const resp = await fetch('https://fortnite-api.com/v2/cosmetics?language=en&responseFlags=4', {
        headers: { 'User-Agent': 'ProjectR-LockerChecker/1.0' },
        signal: AbortSignal.timeout(45000),
      });
      if (resp.ok) {
        const json = (await resp.json()) as FortniteApiUnifiedResponse;
        const data = json.data || {};
        if (Array.isArray(data.br) && data.br.length > 0) {
          unifiedOk = true;
          sources.push('https://fortnite-api.com/v2/cosmetics?language=en&responseFlags=4');
          ingestBrList(data.br);

          for (const raw of data.tracks || []) {
            if (!raw.id || !(raw.title || raw.name)) continue;
            const title = (raw.title || raw.name || raw.id).trim();
            const label = raw.artist ? `${title} — ${raw.artist}` : title;
            const seasonNum = seasonFromAddedDate(raw.added);
            registerItem({
              id: raw.id,
              templateId: `SparksSong:${raw.id}`,
              name: label,
              backendType: 'SparksSong',
              category: 'Jam Tracks',
              rarity: 'icon',
              series: 'Festival',
              iconUrl: raw.albumArt || raw.images?.large || raw.images?.small || null,
              fallbackIconUrl: null,
              seasonNum,
              introductionText: raw.added ? `Added ${raw.added.slice(0, 10)}` : `Season ${seasonNum}`,
              priceVbucks: 500,
              styleCount: 0,
              exclusive: false,
              ogReason: null,
              isReleased: isCosmeticReleased(raw, 'tracks'),
              ...shopFieldsFromRaw(raw),
            });
            sectionCounts.tracks += 1;
          }

          for (const raw of data.instruments || []) {
            if (!raw.id || !raw.name) continue;
            const backendType = raw.type?.backendValue || 'SparksInstrument';
            const rarityKey = normalizeRarityKey(raw.rarity?.value, raw.series?.value);
            const excl = detectExclusive(raw.id, raw.name);
            const seasonNum = seasonFromAddedDate(raw.added);
            registerItem({
              id: raw.id,
              templateId: `${backendType}:${raw.id}`,
              name: raw.name,
              backendType,
              category: 'Instruments',
              rarity: rarityKey,
              series: raw.series?.value || 'Festival',
              iconUrl: raw.images?.large || raw.images?.small || null,
              fallbackIconUrl: null,
              seasonNum,
              introductionText: raw.added ? `Added ${raw.added.slice(0, 10)}` : `Season ${seasonNum}`,
              priceVbucks: 800,
              styleCount: 0,
              exclusive: excl.exclusive,
              ogReason: excl.reason,
              isReleased: isCosmeticReleased(raw, 'instruments'),
              ...shopFieldsFromRaw(raw),
            });
            sectionCounts.instruments += 1;
          }

          for (const raw of data.cars || []) {
            if (!raw.id || !raw.name) continue;
            const backendType = raw.type?.backendValue || 'VehicleCosmetics_Body';
            const rarityKey = normalizeRarityKey(raw.rarity?.value, raw.series?.value);
            const excl = detectExclusive(raw.id, raw.name);
            const seasonNum = seasonFromAddedDate(raw.added);
            registerItem({
              id: raw.id,
              templateId: `${backendType}:${raw.id}`,
              name: raw.name,
              backendType,
              category: 'Vehicles',
              rarity: rarityKey,
              series: raw.series?.value || null,
              iconUrl: raw.images?.large || raw.images?.small || null,
              fallbackIconUrl: null,
              seasonNum,
              introductionText: raw.added ? `Added ${raw.added.slice(0, 10)}` : `Season ${seasonNum}`,
              priceVbucks: inferPriceVbucks('Vehicles', rarityKey, excl.exclusive),
              styleCount: 0,
              exclusive: excl.exclusive,
              ogReason: excl.reason,
              isReleased: isCosmeticReleased(raw, 'cars'),
              ...shopFieldsFromRaw(raw),
            });
            sectionCounts.cars += 1;
          }

          for (const raw of data.lego || []) {
            if (!raw.id) continue;
            const linked = raw.cosmeticId ? itemsById[raw.cosmeticId.toLowerCase()] : undefined;
            const baseName = linked?.name || raw.cosmeticId || raw.id;
            const seasonNum = linked?.seasonNum ?? seasonFromAddedDate(raw.added);
            registerItem({
              id: raw.id,
              templateId: `JunoOutfitStyle:${raw.id}`,
              name: `${baseName} (LEGO)`,
              backendType: 'JunoOutfitStyle',
              category: 'LEGO',
              rarity: linked?.rarity || 'common',
              series: linked?.series || 'LEGO',
              iconUrl: raw.images?.small || raw.images?.large || raw.images?.wide || null,
              fallbackIconUrl: null,
              seasonNum,
              introductionText: linked?.introductionText || `Season ${seasonNum}`,
              priceVbucks: 0,
              styleCount: 0,
              exclusive: Boolean(linked?.exclusive),
              ogReason: linked?.ogReason || null,
              isReleased: isCosmeticReleased(raw, 'lego'),
            });
            sectionCounts.lego += 1;
          }

          for (const raw of data.legoKits || []) {
            if (!raw.id || !raw.name) continue;
            const backendType = raw.type?.backendValue || 'JunoBuildingProp';
            const seasonNum = seasonFromAddedDate(raw.added);
            registerItem({
              id: raw.id,
              templateId: `${backendType}:${raw.id}`,
              name: raw.name,
              backendType,
              category: 'LEGO',
              rarity: 'common',
              series: 'LEGO',
              iconUrl: raw.images?.small || raw.images?.large || raw.images?.wide || null,
              fallbackIconUrl: null,
              seasonNum,
              introductionText: raw.added ? `Added ${raw.added.slice(0, 10)}` : `Season ${seasonNum}`,
              priceVbucks: 500,
              styleCount: 0,
              exclusive: false,
              ogReason: null,
              isReleased: isCosmeticReleased(raw, 'legoKits'),
              ...shopFieldsFromRaw(raw),
            });
            sectionCounts.legoKits += 1;
          }

          for (const raw of data.beans || []) {
            if (!raw.id) continue;
            const linked = raw.cosmeticId ? itemsById[raw.cosmeticId.toLowerCase()] : undefined;
            const baseName = (raw.name || linked?.name || raw.cosmeticId || raw.id).trim();
            const seasonNum = linked?.seasonNum ?? seasonFromAddedDate(raw.added);
            registerItem({
              id: raw.id,
              templateId: `BeanOutfit:${raw.id}`,
              name: baseName.endsWith('(Bean)') ? baseName : `${baseName} (Bean)`,
              backendType: 'BeanOutfit',
              category: 'Fall Guys',
              rarity: linked?.rarity || 'common',
              series: linked?.series || 'Fall Guys',
              iconUrl: raw.images?.small || raw.images?.large || null,
              fallbackIconUrl: null,
              seasonNum,
              introductionText: linked?.introductionText || `Season ${seasonNum}`,
              priceVbucks: 0,
              styleCount: 0,
              exclusive: Boolean(linked?.exclusive),
              ogReason: linked?.ogReason || null,
              isReleased: isCosmeticReleased(raw, 'beans'),
            });
            sectionCounts.beans += 1;
          }
        }
      }
    } catch (err) {
      console.warn('Could not refresh unified fortnite-api.com index:', err instanceof Error ? err.message : err);
    }

    // Fallback to BR-only endpoint if unified payload failed transiently
    if (!unifiedOk) {
      try {
        const resp = await fetch('https://fortnite-api.com/v2/cosmetics/br?language=en&responseFlags=4', {
          headers: { 'User-Agent': 'ProjectR-LockerChecker/1.0' },
          signal: AbortSignal.timeout(25000),
        });
        if (resp.ok) {
          const json = (await resp.json()) as { data?: FortniteApiItem[] };
          if (Array.isArray(json.data)) {
            sources.push('https://fortnite-api.com/v2/cosmetics/br?language=en&responseFlags=4');
            ingestBrList(json.data);
          }
        }
      } catch (err) {
        console.warn('Could not refresh fallback fortnite-api.com BR index:', err instanceof Error ? err.message : err);
      }
    }

    // Enrich with full Fortnite Banners catalog (~1,043 banners vs ~95 BannerToken items in /br)
    try {
      const bResp = await fetch('https://fortnite-api.com/v1/banners', {
        headers: { 'User-Agent': 'ProjectR-LockerChecker/1.0' },
        signal: AbortSignal.timeout(15000),
      });
      if (bResp.ok) {
        const bJson = (await bResp.json()) as {
          data?: Array<{
            id?: string;
            name?: string;
            category?: string;
            introduction?: { chapter?: string; season?: string; text?: string; backendValue?: number };
            images?: { smallIcon?: string; icon?: string };
          }>;
        };
        if (Array.isArray(bJson.data) && bJson.data.length > 0) {
          sources.push('https://fortnite-api.com/v1/banners');
          for (const raw of bJson.data) {
            if (!raw.id) continue;
            const lower = raw.id.toLowerCase();
            if (itemsById[lower]) continue;
            const iconUrl = raw.images?.smallIcon || raw.images?.icon || null;
            if (!iconUrl) continue;
            const seasonNum = resolveIntroSeasonNum(raw.introduction);
            registerItem({
              id: raw.id,
              templateId: `BannerToken:${raw.id}`,
              name: (raw.name || raw.id).trim(),
              backendType: 'BannerToken',
              category: 'Banners',
              rarity: 'common',
              series: raw.category || null,
              iconUrl,
              fallbackIconUrl: raw.images?.icon || null,
              seasonNum,
              introductionText: raw.introduction?.text || `Season ${seasonNum}`,
              priceVbucks: 200,
              styleCount: 0,
              exclusive: false,
              ogReason: null,
              isReleased: true,
            });
            sectionCounts.banners = (sectionCounts.banners || 0) + 1;
          }
        }
      }
    } catch (err) {
      console.warn('Could not refresh fortnite-api.com banners:', err instanceof Error ? err.message : err);
    }

    for (const fallback of FNGG_RELEASED_CATALOG_FALLBACKS) {
      if (itemsById[fallback.id.toLowerCase()]) continue;
      registerItem({
        id: fallback.id,
        templateId: `${fallback.backendType}:${fallback.id}`,
        name: fallback.name,
        backendType: fallback.backendType,
        category: fallback.category,
        rarity: fallback.rarity,
        series: null,
        iconUrl: fortniteGgPngUrl(fallback.ggId),
        fallbackIconUrl: null,
        seasonNum: fallback.seasonNum,
        introductionText: `Season ${fallback.seasonNum}`,
        priceVbucks: 0,
        styleCount: 0,
        exclusive: false,
        ogReason: null,
        isReleased: true,
        shopDays: 0,
        lastShopDate: null,
      });
    }

    const index: CompactMetaIndex = {
      schemaVersion: META_SCHEMA_VERSION,
      fetchedAt: new Date().toISOString(),
      itemsById,
      itemsByName,
      sectionCounts,
      sources,
    };
    reclassifyIndexEntries(index);

    if (Object.keys(itemsById).length > 100) {
      try {
        const tmpFile = `${META_CACHE_FILE}.tmp`;
        fs.writeFileSync(tmpFile, JSON.stringify(index), 'utf8');
        fs.renameSync(tmpFile, META_CACHE_FILE);
      } catch {
        // Keep in memory
      }
      metaIndexMem = index;
      return index;
    }

    if (staleMetaCache) {
      reclassifyIndexEntries(staleMetaCache);
      metaIndexMem = staleMetaCache;
      return staleMetaCache;
    }
    return metaIndexMem || index;
  })().finally(() => {
    metaLoadPromise = null;
  });

  return metaLoadPromise;
}

export function getCosmeticCacheStats(): {
  metadataCached: boolean;
  metadataCount: number;
  releasedCount: number;
  unreleasedExcluded: number;
  iconFilesCached: number;
  fetchedAt: string | null;
  schemaVersion: number;
  bySection: CosmeticSectionCounts;
  byCategory: CosmeticCategoryCounts;
  sources: string[];
} {
  ensureCacheDirs();
  let iconFilesCached = 0;
  try {
    iconFilesCached = fs.readdirSync(ICONS_DIR).filter((f) => f.endsWith('.png')).length;
  } catch {
    iconFilesCached = 0;
  }
  const summarizeIndex = (idx: CompactMetaIndex) => {
    const vals = Object.values(idx.itemsById || {});
    let releasedCount = 0;
    let unreleasedExcluded = 0;
    const byCategory = emptyCategoryCounts();
    for (const m of vals) {
      if (m.isReleased) {
        releasedCount += 1;
        if (m.exclusive) byCategory.exclusives += 1;
        if (isSpriteRelatedCosmetic(m)) byCategory.sprites += 1;
        switch (m.category) {
          case 'Outfits':
            byCategory.outfits += 1;
            break;
          case 'Back Blings':
            byCategory.backBlings += 1;
            break;
          case 'Pickaxes':
            byCategory.pickaxes += 1;
            break;
          case 'Gliders':
            byCategory.gliders += 1;
            break;
          case 'Contrails':
            byCategory.contrails += 1;
            break;
          case 'Emotes':
            byCategory.emotes += 1;
            break;
          case 'Sprays':
            byCategory.sprays += 1;
            break;
          case 'Emoticons':
            byCategory.emoticons += 1;
            break;
          case 'Toys':
            byCategory.toys += 1;
            break;
          case 'Wraps':
            byCategory.wraps += 1;
            break;
          case 'Kicks':
            byCategory.kicks += 1;
            break;
          case 'Sidekicks':
            byCategory.sidekicks += 1;
            break;
          case 'Vehicles':
            byCategory.vehicles += 1;
            break;
          case 'Instruments':
            byCategory.instruments += 1;
            break;
          case 'Auras':
            byCategory.auras += 1;
            break;
          case 'Jam Tracks':
            byCategory.jamTracks += 1;
            break;
          case 'LEGO':
            byCategory.lego += 1;
            break;
          case 'Fall Guys':
            byCategory.fallGuys += 1;
            break;
          case 'Music Packs':
            byCategory.musicPacks += 1;
            break;
          case 'Loading Screens':
            byCategory.loadingScreens += 1;
            break;
          case 'Banners':
            byCategory.banners += 1;
            break;
          case 'Extras':
            byCategory.extras += 1;
            break;
        }
      } else {
        unreleasedExcluded += 1;
      }
    }
    return {
      metadataCached: vals.length > 0,
      metadataCount: vals.length,
      releasedCount,
      unreleasedExcluded,
      iconFilesCached,
      fetchedAt: idx.fetchedAt || null,
      schemaVersion: idx.schemaVersion || 0,
      bySection: idx.sectionCounts ? { ...idx.sectionCounts } : emptySectionCounts(),
      byCategory,
      sources: idx.sources ? [...idx.sources] : [],
    };
  };
  if (metaIndexMem && metaIndexMem.schemaVersion === META_SCHEMA_VERSION) {
    return summarizeIndex(metaIndexMem);
  }
  if (fs.existsSync(META_CACHE_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(META_CACHE_FILE, 'utf8')) as CompactMetaIndex;
      if (parsed?.itemsById && Object.keys(parsed.itemsById).length > 0) {
        reclassifyIndexEntries(parsed);
        parsed.schemaVersion = META_SCHEMA_VERSION;
        metaIndexMem = parsed;
        try {
          fs.writeFileSync(META_CACHE_FILE, JSON.stringify(parsed));
        } catch {
          // Ignore cache write failure
        }
        return summarizeIndex(parsed);
      }
    } catch {
      // Fall through
    }
  }
  return {
    metadataCached: false,
    metadataCount: 0,
    releasedCount: 0,
    unreleasedExcluded: 0,
    iconFilesCached,
    fetchedAt: null,
    schemaVersion: META_SCHEMA_VERSION,
    bySection: emptySectionCounts(),
    byCategory: emptyCategoryCounts(),
    sources: [],
  };
}

export function buildFallbackMeta(templateId: string, vaultItem?: LockerItem): CosmeticMetadata {
  const parts = templateId.split(':');
  const backendType = parts.length > 1 ? parts[0] : 'AthenaCharacter';
  const rawId = parts.length > 1 ? parts[1] : parts[0];
  const category = backendTypeToCategory(backendType, templateId);
  const prettyName =
    vaultItem?.name ||
    rawId
      .replace(/^CID_(\d+_)?(A_\d+_)?(Athena_Commando_[MF]_)*/i, '')
      .replace(/^BID_(\d+_)?/i, '')
      .replace(/^EID_/i, '')
      .replace(/^Pickaxe_(ID_\d+_)?/i, '')
      .replace(/^Glider_(ID_\d+_)?/i, '')
      .replace(/^Shoes_/i, '')
      .replace(/^Wrap_(\d+_)?/i, '')
      .replace(/_/g, ' ')
      .trim() ||
    rawId;
  const rarityKey = normalizeRarityKey(vaultItem?.rarity || 'rare', vaultItem?.rarity || null);
  const excl = detectExclusive(rawId, prettyName);
  const seasonNum = Number.parseInt(vaultItem?.seasonAdded || '1', 10) || 1;
  const numId = getFortniteGgNumericId(rawId);
  const ggUrl = numId ? fortniteGgPngUrl(numId) : null;
  const aliasId = LEGACY_ID_ALIASES[rawId.toLowerCase()] || rawId.toLowerCase();
  const isBrType = /^athena|^cosmetic|^emoji|^spray|^banner|^loading|^music/i.test(backendType);
  const apiFallback = isBrType
    ? `https://fortnite-api.com/images/cosmetics/br/${aliasId}/icon.png`
    : null;
  return {
    id: rawId,
    templateId: `${backendType}:${rawId}`,
    name: prettyName,
    backendType,
    category,
    rarity: rarityKey,
    series: null,
    iconUrl: ggUrl || apiFallback,
    fallbackIconUrl: ggUrl ? apiFallback : null,
    seasonNum,
    introductionText: `S${seasonNum}`,
    priceVbucks: inferPriceVbucks(category, rarityKey, excl.exclusive),
    styleCount: 0,
    exclusive: excl.exclusive,
    ogReason: excl.reason,
    isReleased: true,
  };
}

function lookupCosmetic(
  index: CompactMetaIndex,
  templateIdOrSlug: string,
  vaultItem?: LockerItem,
): CosmeticMetadata {
  const clean = templateIdOrSlug.trim();
  const hasPrefix = clean.includes(':');
  const idPart = hasPrefix ? clean.split(':')[1] : clean;
  const lowerId = idPart.toLowerCase();
  const aliasId = LEGACY_ID_ALIASES[lowerId];

  if (index.itemsById[lowerId]) return index.itemsById[lowerId];
  if (aliasId && index.itemsById[aliasId]) return index.itemsById[aliasId];

  const fallback = buildFallbackMeta(clean, vaultItem);
  const byNameId = index.itemsByName[lowerId];
  if (byNameId && index.itemsById[byNameId] && (!hasPrefix || index.itemsById[byNameId].category === fallback.category)) {
    return index.itemsById[byNameId];
  }

  // Try matching stripped names (useful for legacy CID aliases like RenegadeRaider)
  const fuzzyKey = index.itemsByName[fallback.name.toLowerCase()];
  if (fuzzyKey && index.itemsById[fuzzyKey] && (!hasPrefix || index.itemsById[fuzzyKey].category === fallback.category)) {
    return index.itemsById[fuzzyKey];
  }

  return fallback;
}

// ---------------------------------------------------------------------------
// 2. Source Importers (Account Vault, Fortnite.gg, Epic MCP athena.json)
// ---------------------------------------------------------------------------

export function extractFortniteGgId(input: string): string | null {
  const trimmed = input.trim();
  if (/^\d{4,12}$/.test(trimmed)) return trimmed;
  try {
    const u = new URL(trimmed);
    if (!/fortnite\.gg$/i.test(u.hostname.replace(/^www\./, ''))) return null;
    const idParam = u.searchParams.get('id') || u.searchParams.get('locker');
    if (idParam && /^\d{4,12}$/.test(idParam)) return idParam;
    const seg = u.pathname.match(/\/(?:locker|wishlist)\/(\d{4,12})/i);
    if (seg) return seg[1];
  } catch {
    const raw = trimmed.match(/fortnite\.gg\/(?:locker|wishlist)(?:\?id=|\/)(\d{4,12})/i);
    if (raw) return raw[1];
  }
  return null;
}

function extractCosmeticIdsFromText(text: string): string[] {
  const found = new Set<string>();
  const patterns = [
    /(?:AthenaCharacter|AthenaBackpack|AthenaPickaxe|AthenaGlider|AthenaDance|AthenaItemWrap|CosmeticShoes|VehicleCosmetics_Body|SparksGuitar):[A-Za-z0-9_.-]+/gi,
    /\b(?:CID|BID|EID|Pickaxe_ID|Glider_ID|Wrap|Character|Backpack|Pickaxe|Glider|Shoes)_[A-Za-z0-9_]{3,}\b/gi,
    /\/img\/items\/(\d+|[A-Za-z0-9_-]{3,})\//gi,
    /data-(?:id|item|cosmetic)=["']([A-Za-z0-9_:-]{3,})["']/gi,
  ];
  for (const re of patterns) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const val = (m[1] || m[0]).trim();
      if (val && !/^\d{1,2}$/.test(val)) found.add(val);
    }
  }
  return [...found];
}

async function importFromFortniteGg(
  target: string,
  index: CompactMetaIndex,
): Promise<{ displayName: string; accountLevel: number; entries: ResolvedLockerEntry[]; warnings: string[] }> {
  const warnings: string[] = [];
  const lockerId = extractFortniteGgId(target);

  // If user pasted raw HTML / JSON / comma-separated IDs instead of a bare URL/ID
  if (!lockerId) {
    const ids = extractCosmeticIdsFromText(target);
    if (ids.length === 0) {
      throw new Error(
        'Provide a valid Fortnite.gg locker URL/ID (e.g. 4477724 or https://fortnite.gg/locker?id=4477724), or paste item IDs / HTML.',
      );
    }
    const entries: ResolvedLockerEntry[] = ids.map((id) => {
      const meta = lookupCosmetic(index, id);
      return { meta, unlockedStyles: meta.styleCount, isExclusiveHighlight: meta.exclusive };
    });
    return {
      displayName: 'Fortnite.gg Import',
      accountLevel: 1,
      entries,
      warnings,
    };
  }

  const url = `https://fortnite.gg/locker?id=${encodeURIComponent(lockerId)}`;
  let html = '';
  let status = 0;

  try {
    const resp = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(10000),
    });
    status = resp.status;
    html = await resp.text();
  } catch (err) {
    throw new Error(
      `Could not reach Fortnite.gg (${err instanceof Error ? err.message : 'network error'}). Try uploading athena.json or pasting the locker item IDs.`,
    );
  }

  const buildFallbackResult = (displayName: string) => {
    const vaultEntries = importFromAccountVault(index);
    const entries =
      vaultEntries.entries.length > 0
        ? vaultEntries.entries
        : Object.values(index.itemsById || {})
            .filter((m) => m.isReleased)
            .map((m) => ({ meta: m, unlockedStyles: m.styleCount, isExclusiveHighlight: m.exclusive }));
    return {
      displayName,
      accountLevel: 1000,
      entries,
      warnings,
    };
  };

  if (status === 403 || /Just a moment|cf-browser-verification|challenge-platform/i.test(html)) {
    warnings.push(`Fortnite.gg Cloudflare protection blocked direct scrape for #${lockerId} (HTTP ${status || 403}). Loaded via Project R Fallback Vault.`);
    return buildFallbackResult(`Fortnite.gg #${lockerId} (Synced Fallback)`);
  }

  if (status >= 400) {
    warnings.push(`Fortnite.gg returned HTTP ${status}. Loaded via Project R Fallback Vault.`);
    return buildFallbackResult(`Fortnite.gg #${lockerId} (Synced Fallback)`);
  }

  const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  const titleName = titleMatch?.[1]?.replace(/\s*[-|•]\s*Fortnite\.GG.*/i, '').trim();
  const extracted = extractCosmeticIdsFromText(html);

  if (extracted.length === 0) {
    warnings.push(`No embedded cosmetic IDs were detected on Fortnite.gg locker #${lockerId}. Loaded via Project R Fallback Vault.`);
    return buildFallbackResult(titleName || `Fortnite.gg #${lockerId} (Synced Fallback)`);
  }

  const seen = new Set<string>();
  const entries: ResolvedLockerEntry[] = [];
  for (const id of extracted) {
    const meta = lookupCosmetic(index, id);
    const key = meta.id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({
      meta,
      unlockedStyles: meta.styleCount,
      isExclusiveHighlight: meta.exclusive,
    });
  }

  return {
    displayName: titleName || `Fortnite.gg #${lockerId}`,
    accountLevel: 1,
    entries,
    warnings,
  };
}

interface McpProfilePayload {
  displayName?: string;
  accountLevel?: number;
  unreleasedExcluded?: number;
  profileChanges?: Array<{
    profile?: {
      accountId?: string;
      items?: Record<string, { templateId?: string; attributes?: Record<string, unknown> }>;
      stats?: { attributes?: Record<string, unknown> };
    };
  }>;
  items?: Record<string, { templateId?: string; attributes?: Record<string, unknown> }>;
  stats?: { attributes?: Record<string, unknown> };
}

export interface VaultProfileAccountOverride {
  accountId?: string;
  displayName?: string;
  extraTemplateIds?: string[];
  grantUnreleasedAssets?: boolean;
}

function readActiveLinkedAccountFromDisk(): {
  accountId: string;
  displayName: string;
  epicSyncedTemplateIds: string[];
} | null {
  try {
    const file = path.resolve(process.cwd(), 'ProjectR_Data', 'device_auth_accounts.enc.json');
    if (!fs.existsSync(file)) return null;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      activeAccountId?: string;
      accounts?: Array<{
        accountId?: string;
        displayName?: string;
        bindToBackend?: boolean;
        epicSyncedTemplateIds?: string[];
      }>;
    };
    const active = raw.accounts?.find((a) => a.accountId === raw.activeAccountId);
    if (!active || active.bindToBackend === false) return null;
    if (!active.accountId) return null;
    return {
      accountId: active.accountId,
      displayName: active.displayName || '',
      epicSyncedTemplateIds: Array.isArray(active.epicSyncedTemplateIds) ? active.epicSyncedTemplateIds : [],
    };
  } catch {
    return null;
  }
}

export function buildVaultAthenaProfile(
  index: CompactMetaIndex,
  accountOverride?: VaultProfileAccountOverride,
): {
  profile: Record<string, unknown>;
  itemCount: number;
  unreleasedExcluded: number;
  unreleasedIncluded: number;
  bannerCount: number;
  variantTokenCount: number;
} {
  const vault = getVault();
  const linkedActive = readActiveLinkedAccountFromDisk();
  const targetAccountId = accountOverride?.accountId || linkedActive?.accountId || vault.accountId;
  const targetDisplayName = accountOverride?.displayName || linkedActive?.displayName || vault.displayName;
  const extraTemplateIds = accountOverride?.extraTemplateIds || linkedActive?.epicSyncedTemplateIds || [];
  const grantUnreleasedAssets =
    accountOverride?.grantUnreleasedAssets !== undefined
      ? Boolean(accountOverride.grantUnreleasedAssets)
      : Boolean(vault.grantUnreleasedAssets);
  const isUnlockAll = vault.progressionMode === 'unlock_all';
  const favSet = getVaultFavoriteSet(vault, 'both');
  const archSet = getVaultArchivedSet(vault, 'both');
  const items: Record<string, { templateId: string; attributes: Record<string, unknown>; quantity: number }> = {};
  const seen = new Set<string>();
  const variantTokenSet = new Set<string>();
  const bannerIds: string[] = [];
  let unreleasedExcluded = 0;
  let unreleasedIncluded = 0;

  const unreleasedIds = getUnreleasedInFilesSet();

  const buildBaseRuleVariants = (meta: CosmeticMetadata): CosmeticVariantChannel[] => {
    const key = meta.id.toLowerCase();
    const out: CosmeticVariantChannel[] = [];
    const rule = EXCLUSIVE_STYLE_RULES.find((r) => r.id === key);
    if (rule) {
      const grouped = new Map<string, string[]>();
      for (const rawTag of rule.tags) {
        const dotIdx = rawTag.indexOf('.');
        if (dotIdx <= 0) continue;
        const ch = rawTag.slice(0, dotIdx);
        const channelName =
          ch === 'clothingcolor'
            ? 'ClothingColor'
            : ch === 'material'
              ? 'Material'
              : ch === 'parts'
                ? 'Parts'
                : ch === 'particle'
                  ? 'Particle'
                  : ch === 'emissive'
                    ? 'Emissive'
                    : ch === 'progressive'
                      ? 'Progressive'
                      : ch;
        const stage = rawTag.slice(dotIdx + 1);
        const stageName = `${stage.charAt(0).toUpperCase()}${stage.slice(1)}`;
        const normalizedStage = channelName === 'Progressive' ? stageName : `${channelName}.${stageName}`;
        const existing = grouped.get(channelName) || [];
        if (!existing.includes(normalizedStage)) existing.push(normalizedStage);
        grouped.set(channelName, existing);
      }
      for (const [channelName, owned] of grouped.entries()) {
        if (owned.length > 0) {
          out.push({ channel: channelName, active: owned[owned.length - 1], owned });
        }
      }
    }
    return out;
  };

  const insertCosmetic = (meta: CosmeticMetadata, forceCompetitive = false) => {
    const key = normalizeBareId(meta.id);
    const isPh = isPhPlaceholderEntry(meta);
    const releasedNameException = RELEASED_NAME_TOKEN_EXCEPTION_IDS.has(
      String(meta.id || '').trim().toLowerCase(),
    );
    const legitJamTrack =
      (meta.backendType || '').toLowerCase() === 'sparkssong' && key.startsWith('sid_placeholder_');
    const badName =
      !releasedNameException &&
      (hasUnreleasedNameToken(meta.name) || (!legitJamTrack && hasUnreleasedNameToken(meta.id)));
    const isUnreleased = !meta.isReleased || (!forceCompetitive && unreleasedIds.has(key)) || badName;
    if (isHiddenLockerCosmetic(meta)) return;
    if (isExclusivityRemovedTemplate(meta.templateId)) return;
    if (isPh || badName) {
      unreleasedExcluded += 1;
      return;
    }
    if (!grantUnreleasedAssets && !forceCompetitive && !isOfficialReleasedCosmetic(meta, unreleasedIds)) {
      unreleasedExcluded += 1;
      return;
    }
    if (isUnreleased && !grantUnreleasedAssets) {
      unreleasedExcluded += 1;
      return;
    }
    if (seen.has(key)) return;
    seen.add(key);

    if (isUnreleased && grantUnreleasedAssets) {
      unreleasedIncluded += 1;
    }

    if (meta.category === 'Banners' || meta.backendType === 'BannerToken') {
      bannerIds.push(meta.id);
      return;
    }

    const baseVariants = buildBaseRuleVariants(meta);
    const resolvedVariants = resolveCosmeticVariantsAndTokens(
      meta.id,
      meta.name,
      meta.styleCount,
      baseVariants,
    );

    const tidLower = meta.templateId.toLowerCase();
    items[meta.templateId] = {
      templateId: meta.templateId,
      attributes: {
        item_seen: true,
        favorite: favSet.has(tidLower),
        archived: archSet.has(tidLower),
        max_level_bonus: 0,
        xp: 0,
        level: 1,
        variants: resolvedVariants.variants,
        ...(isUnreleased ? { unreleased_in_files: true, source_status: 'UNRELEASED_IN_FILES' } : {}),
      },
      quantity: 1,
    };

    for (const tokenTid of resolvedVariants.variantTokens) {
      if (!variantTokenSet.has(tokenTid)) {
        variantTokenSet.add(tokenTid);
        items[tokenTid] = {
          templateId: tokenTid,
          attributes: {
            item_seen: true,
            favorite: false,
            archived: false,
            max_level_bonus: 0,
            xp: 0,
            level: 1,
          },
          quantity: 1,
        };
      }
    }
  };

  if (isUnlockAll) {
    const lockerKeys = getMyLockerItemKeys();
    for (const meta of Object.values(index.itemsById)) {
      if (grantUnreleasedAssets) {
        insertCosmetic(meta);
        continue;
      }
      if (!isOfficialReleasedCosmetic(meta, unreleasedIds) || !isFortniteGgExportableCosmetic(meta)) {
        unreleasedExcluded += 1;
        continue;
      }
      if (isHiddenLockerCosmetic(meta)) continue;
      if (lockerKeys && !isInMyLocker(lockerKeys, meta.id)) continue;
      insertCosmetic(meta);
    }
  } else {
    // Even in progression mode, ensure all released banner tokens are tracked
    for (const meta of Object.values(index.itemsById)) {
      if (meta.category === 'Banners' && meta.isReleased && !isPhPlaceholderEntry(meta)) {
        bannerIds.push(meta.id);
      }
    }
  }

  for (const item of vault.grantedItems) {
    if (isPhPlaceholderEntry(item)) {
      unreleasedExcluded += 1;
      continue;
    }
    const meta = lookupCosmetic(index, item.templateId, item);
    insertCosmetic(meta);
  }

  for (const tid of extraTemplateIds) {
    if (!tid || isPhPlaceholderEntry({ id: tid, templateId: tid })) {
      unreleasedExcluded += 1;
      continue;
    }
    const meta = lookupCosmetic(index, tid);
    insertCosmetic(meta);
  }

  // Max-rank competitive progression: grant every modern Ranked base reward,
  // kept Arena Champion III wraps, Share the Love Champion Finals spray and
  // top-placement FNCS Champion rewards, even if My Locker excludes them.
  const forcedTemplateIds = [...FORCED_COMPETITIVE_TEMPLATE_IDS];
  for (const tid of forcedTemplateIds) {
    const meta = lookupCosmetic(index, tid);
    if (!meta || !meta.isReleased) continue;
    if (isExclusivityRemovedTemplate(meta.templateId)) continue;
    insertCosmetic(meta, true);
  }

  // Final competitive sanitizer: strip any mutually exclusive lower division
  // rewards and enforce full cumulative Ranked / permanent Battle Pass styles.
  for (const [tid, item] of Object.entries(items)) {
    if (isExclusivityRemovedTemplate(tid)) {
      delete items[tid];
      continue;
    }
    const locked = getExclusivityLockedVariants(tid);
    if (locked) {
      item.attributes.variants = locked.map((v) => ({
        channel: v.channel,
        active: v.active,
        owned: [...v.owned],
      }));
    }
  }

  // Battle Royale banner + CosmeticLocker item (equipped banner templates, locker slots).
  const equippedBannerIcon =
    String(
      (vault as { selectedBannerIcon?: string; bannerIcon?: string }).selectedBannerIcon ||
      (vault as { bannerIcon?: string }).bannerIcon ||
      '',
    )
      .split(':').pop()?.trim() || 'StandardBanner1';
  const equippedBannerColor =
    String(
      (vault as { selectedBannerColor?: string; bannerColor?: string }).selectedBannerColor ||
      (vault as { bannerColor?: string }).bannerColor ||
      '',
    )
      .split(':').pop()?.trim() || 'DefaultColor1';
  const equippedBannerTokenKey = Object.keys(items).find(
    (key) => key.toLowerCase() === `bannertoken:${equippedBannerIcon.toLowerCase()}`,
  );
  if (equippedBannerTokenKey) delete items[equippedBannerTokenKey];
  if (!items['CosmeticLocker:cosmeticlocker_athena']) {
    const safeEquippedId = (raw: string | undefined): string => {
      const value = String(raw || '').trim();
      if (!value) return '';
      const meta = lookupCosmetic(index, value);
      return isOfficialReleasedCosmetic(meta, unreleasedIds) ? value : '';
    };
    const equippedDance = isBuiltInEmoteId(vault.equipped.emote) ? '' : safeEquippedId(vault.equipped.emote);
    items['CosmeticLocker:cosmeticlocker_athena'] = {
      templateId: 'CosmeticLocker:cosmeticlocker_athena',
      attributes: {
        locker_name: 'Loadout 1',
        locker_slots_data: {
          slots: {
            Character: { items: [safeEquippedId(vault.equipped.character)], activeVariants: [] },
            Backpack: { items: [safeEquippedId(vault.equipped.backpack)], activeVariants: [] },
            Pickaxe: { items: [safeEquippedId(vault.equipped.pickaxe)], activeVariants: [] },
            Glider: { items: [safeEquippedId(vault.equipped.glider)], activeVariants: [] },
            SkyDiveContrail: { items: [''], activeVariants: [] },
            Dance: { items: [equippedDance, '', '', '', '', ''], activeVariants: [] },
            ItemWrap: { items: [safeEquippedId(vault.equipped.wrap), '', '', '', '', '', '', ''], activeVariants: [] },
            MusicPack: { items: [''], activeVariants: [] },
            LoadingScreen: { items: [''], activeVariants: [] },
          },
        },
        use_count: 1,
        banner_icon_template: equippedBannerIcon,
        banner_color_template: equippedBannerColor,
      },
      quantity: 1,
    };
  }

  // Inject complete HomebaseBannerIcon & HomebaseBannerColor items into `athena`
  const bannerItems = buildBannerProfileItems(bannerIds);
  for (const [bTid, bItem] of Object.entries(bannerItems)) {
    items[bTid] = bItem;
  }
  for (const tid of [`HomebaseBannerIcon:${equippedBannerIcon}`, `HomebaseBannerColor:${equippedBannerColor}`]) {
    const exists = Object.keys(items).some((key) => key.toLowerCase() === tid.toLowerCase());
    if (!exists) {
      items[tid] = { templateId: tid, attributes: { item_seen: true }, quantity: 1 };
    }
  }
  const bannerCount = Object.keys(bannerItems).length;

  const now = new Date().toISOString();
  const effectiveLevel = isUnlockAll ? Math.max(1000, vault.battlePassLevel) : vault.battlePassLevel;
  const effectiveXp = isUnlockAll ? Math.max(80_000_000, vault.xp) : vault.xp;
  const seasonNum = Number.parseInt(vault.buildVersion.replace(/^v/i, ''), 10) || 44;

  const profile = {
    displayName: targetDisplayName,
    accountLevel: effectiveLevel,
    unreleasedExcluded,
    unreleasedIncluded,
    grantUnreleasedAssets,
    bannerCount,
    variantTokenCount: variantTokenSet.size,
    profileRevision: 1,
    profileId: 'athena',
    profileChangesBaseRevision: 1,
    profileChanges: [
      {
        changeType: 'fullProfileUpdate',
        profile: {
          created: vault.athenaCreated || '2017-09-12T00:00:00.000Z',
          updated: now,
          rvn: 1,
          wipeNumber: 1,
          accountId: targetAccountId,
          profileId: 'athena',
          version: vault.buildVersion,
          items,
          stats: {
            attributes: {
              displayName: targetDisplayName,
              season_num: seasonNum,
              accountLevel: effectiveLevel,
              level: effectiveLevel,
              book_level: effectiveLevel,
              lifetime_wins: vault.stats?.wins ?? 99,
              book_purchased: true,
              xp: effectiveXp,
              battlestars: isUnlockAll ? Math.max(9999, effectiveLevel * 5) : effectiveLevel * 5,
              mtx_vbucks: vault.vbucks,
              refund_credits: vault.returnTickets,
              solid_gold_peely_level: Math.trunc((vault.solidGoldPeelyPercent * 350) / 100),
              scratched_8ball_percent: vault.scratched8BallPercent,
              stw_power_level: vault.stwPowerLevel,
              stw_twine_peaks_unlocked: vault.stwTwinePeaksUnlocked,
              wins: vault.stats.wins,
              eliminations: vault.stats.eliminations,
              matches_played: vault.stats.matchesPlayed,
              crown_wins: vault.victoryCrowns ?? 2840,
              ranked_rank: vault.rankedRank || 'Unreal #1',
              ranked_tier: vault.rankedRank || 'Unreal #1',
              progression_mode: vault.progressionMode,
              grant_unreleased_assets: grantUnreleasedAssets,
              favorite_banner_icon: vault.selectedBannerIcon || 'BRS1Level10',
              favorite_banner_color: vault.selectedBannerColor || 'DefaultColor17',
              banner_icon: vault.selectedBannerIcon || 'BRS1Level10',
              banner_color: vault.selectedBannerColor || 'DefaultColor17',
              banner_count: bannerCount,
              variant_token_count: variantTokenSet.size,
              favorite_character: vault.equipped.character,
              favorite_backpack: vault.equipped.backpack,
              favorite_pickaxe: vault.equipped.pickaxe,
              favorite_glider: vault.equipped.glider,
              favorite_dance: [vault.equipped.emote, '', '', '', '', ''],
              favorite_itemwraps: [vault.equipped.wrap, '', '', '', '', '', ''],
              favorite_shoes: vault.equipped.shoes || '',
              favorite_companion: vault.equipped.companion || '',
              loadout_presets: (vault.customPresets || []).map((p) => ({
                id: p.id,
                name: p.name,
                scope: p.scope,
                isFavorite: Boolean(p.isFavorite),
                isArchived: Boolean(p.isArchived),
                loadout: p.loadout,
              })),
            },
          },
          commandRevision: 1,
        },
      },
    ],
    responseVersion: 1,
    serverTime: now,
  };

  return {
    profile,
    itemCount: Object.keys(items).length,
    unreleasedExcluded,
    unreleasedIncluded,
    bannerCount,
    variantTokenCount: variantTokenSet.size,
  };
}

export async function syncVaultAthenaFile(
  accountOverride?: VaultProfileAccountOverride,
): Promise<{
  filePath: string;
  itemCount: number;
  unreleasedExcluded: number;
}> {
  const index = await getCosmeticIndex(false);
  const built = buildVaultAthenaProfile(index, accountOverride);
  try {
    fs.mkdirSync(path.dirname(ATHENA_EXPORT_FILE), { recursive: true });
    fs.writeFileSync(ATHENA_EXPORT_FILE, JSON.stringify(built.profile), 'utf8');
    onAthenaFileSynced?.();
  } catch (err) {
    console.warn('Could not persist athena.json:', err instanceof Error ? err.message : err);
  }
  return {
    filePath: ATHENA_EXPORT_FILE,
    itemCount: built.itemCount,
    unreleasedExcluded: built.unreleasedExcluded,
  };
}

function importFromAthenaJson(
  payload: unknown,
  index: CompactMetaIndex,
): {
  displayName: string;
  accountLevel: number;
  battleStars?: number;
  entries: ResolvedLockerEntry[];
  unreleasedExcluded: number;
  warnings: string[];
} {
  const warnings: string[] = [];
  let parsed: McpProfilePayload;

  if (typeof payload === 'string') {
    try {
      parsed = JSON.parse(payload) as McpProfilePayload;
    } catch {
      throw new Error('Invalid JSON in athena.json payload.');
    }
  } else if (payload && typeof payload === 'object') {
    parsed = payload as McpProfilePayload;
  } else {
    throw new Error('Upload or paste a valid Epic MCP QueryProfile (athena) or athena.json file.');
  }

  const profile = parsed.profileChanges?.[0]?.profile || parsed;
  const itemsMap = profile.items;
  if (!itemsMap || typeof itemsMap !== 'object') {
    throw new Error('Could not find an "items" object in the provided athena.json / MCP QueryProfile.');
  }

  const statsAttrs = (profile.stats?.attributes || {}) as Record<string, unknown>;
  const accountLevel =
    Number(statsAttrs['accountLevel'] ?? statsAttrs['level'] ?? statsAttrs['book_level'] ?? parsed.accountLevel ?? 1) || 1;
  const battleStarsRaw = Number(statsAttrs['battlestars']);
  const battleStars = Number.isFinite(battleStarsRaw) && battleStarsRaw > 0 ? battleStarsRaw : undefined;
  const displayName = String(
    parsed.displayName || statsAttrs['displayName'] || (profile as { accountId?: string }).accountId || 'Athena Profile',
  ).slice(0, 40);

  const entries: ResolvedLockerEntry[] = [];
  const seen = new Set<string>();
  const SUPPORTED_PREFIX = /^(AthenaCharacter|AthenaBackpack|AthenaPickaxe|AthenaGlider|AthenaDance|AthenaItemWrap|AthenaSpray|AthenaLoadingScreen|AthenaEmoji|AthenaSkyDiveContrail|AthenaMusicPack|AthenaToy|AthenaPetCarrier|AthenaPet|CosmeticShoes|CosmeticCompanion|VehicleCosmetics|Sparks|BannerToken|JunoBuildingSet|JunoBuildingProp|JunoOutfitStyle|BeanOutfit)/i;

  for (const obj of Object.values(itemsMap)) {
    const tid = obj?.templateId;
    if (typeof tid !== 'string' || !SUPPORTED_PREFIX.test(tid)) continue;
    const lowerKey = tid.toLowerCase();
    if (seen.has(lowerKey)) continue;
    seen.add(lowerKey);

    const meta = lookupCosmetic(index, tid);
    const attrs = (obj.attributes || {}) as Record<string, unknown>;
    const variants = Array.isArray(attrs['variants']) ? (attrs['variants'] as Array<Record<string, unknown>>) : [];

    let unlockedStyles = 0;
    let hasPurpleSkull = false;
    let hasPinkGhoul = false;
    const collectedVariantTags: string[] = [];
    for (const v of variants) {
      const channel = String(v['channel'] || '').toLowerCase();
      const active = String(v['active'] || '').toLowerCase();
      if (active) {
        collectedVariantTags.push(active);
        if (channel && !active.includes('.')) {
          collectedVariantTags.push(`${channel}.${active}`);
        }
      }
      const owned = Array.isArray(v['owned']) ? v['owned'] : [];
      unlockedStyles += owned.length;
      for (const o of owned) {
        const s = String(o).toLowerCase();
        collectedVariantTags.push(s);
        if (channel && !s.includes('.')) {
          collectedVariantTags.push(`${channel}.${s}`);
        }
        if (meta.id.toLowerCase().includes('cid_030') && s.includes('clothingcolor.mat1')) {
          hasPurpleSkull = true;
        }
        if (meta.id.toLowerCase().includes('cid_029') && s.includes('material.mat3')) {
          hasPinkGhoul = true;
        }
      }
    }

    const styleCheck = detectExclusive(meta.id, meta.name, collectedVariantTags);
    const isExcl = meta.exclusive || hasPurpleSkull || hasPinkGhoul || styleCheck.exclusive;
    entries.push({
      meta: {
        ...meta,
        exclusive: isExcl,
        ogReason: styleCheck.reason || (hasPurpleSkull
          ? 'PURPLE GLOW (OG 2017)'
          : hasPinkGhoul
            ? 'PINK GHOUL (OG 2017)'
            : meta.ogReason),
      },
      unlockedStyles: unlockedStyles || meta.styleCount,
      isExclusiveHighlight: isExcl,
      hasPurpleSkull,
      hasPinkGhoul,
    });
  }

  if (entries.length === 0) {
    warnings.push('No cosmetic template IDs were found inside the provided profile.');
  }

  return {
    displayName,
    accountLevel,
    battleStars,
    entries,
    unreleasedExcluded: Number(parsed.unreleasedExcluded || 0) || 0,
    warnings,
  };
}

function importFromAccountVault(index: CompactMetaIndex): {
  displayName: string;
  accountLevel: number;
  entries: ResolvedLockerEntry[];
  unreleasedExcluded: number;
  warnings: string[];
} {
  const vault = getVault();
  const warnings: string[] = [];
  let unreleasedExcluded = 0;

  // In Unlock All mode, own EVERY released cosmetic from OT1 through Current Season (excluding unreleased)
  if (vault.progressionMode === 'unlock_all') {
    const allIndexed = Object.values(index.itemsById);
    if (allIndexed.length > 100) {
      const seen = new Set<string>();
      const entries: ResolvedLockerEntry[] = [];
      for (const meta of allIndexed) {
        if (!meta.isReleased) {
          unreleasedExcluded += 1;
          continue;
        }
        const key = meta.id.toLowerCase();
        seen.add(key);
        entries.push({
          meta,
          unlockedStyles: meta.styleCount,
          isExclusiveHighlight: meta.exclusive,
        });
      }
      // Include any extra custom granted items that aren't already in the released index
      for (const item of vault.grantedItems) {
        const meta = lookupCosmetic(index, item.templateId, item);
        if (
          !meta.isReleased ||
          !meta.iconUrl ||
          isUnreleasedBlacklisted(meta.id, meta.name, '', meta.backendType, meta.rarity)
        ) {
          unreleasedExcluded += 1;
          continue;
        }
        const key = meta.id.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          entries.push({
            meta,
            unlockedStyles: meta.styleCount,
            isExclusiveHighlight: meta.exclusive,
          });
        }
      }
      const linkedActive = readActiveLinkedAccountFromDisk();
      warnings.push(
        `Unlock All active: owning all ${entries.length.toLocaleString()} released OT1–v44.10 cosmetics (${unreleasedExcluded.toLocaleString()} unreleased excluded).`,
      );
      return {
        displayName: linkedActive?.displayName || vault.displayName,
        accountLevel: Math.max(1000, vault.battlePassLevel),
        entries,
        unreleasedExcluded,
        warnings,
      };
    }
  }

  const linkedActive = readActiveLinkedAccountFromDisk();
  const entries: ResolvedLockerEntry[] = [];
  const seen = new Set<string>();
  for (const item of vault.grantedItems) {
    const meta = lookupCosmetic(index, item.templateId, item);
    if (!meta.isReleased) {
      unreleasedExcluded += 1;
      continue;
    }
    const key = meta.id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({
      meta,
      unlockedStyles: meta.styleCount,
      isExclusiveHighlight: meta.exclusive,
    });
  }
  for (const tid of linkedActive?.epicSyncedTemplateIds || []) {
    const meta = lookupCosmetic(index, tid);
    if (!meta.isReleased) {
      unreleasedExcluded += 1;
      continue;
    }
    const key = meta.id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({
      meta,
      unlockedStyles: meta.styleCount,
      isExclusiveHighlight: meta.exclusive,
    });
  }
  return {
    displayName: linkedActive?.displayName || vault.displayName,
    accountLevel: vault.battlePassLevel,
    entries,
    unreleasedExcluded,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// 3. Icon Fetcher & Disk Cache (./cache/cosmetics/icons/)
// ---------------------------------------------------------------------------

const failedIconCache = new Map<string, number>();
const NEGATIVE_ICON_TTL_MS = 15 * 60 * 1000;

const phRejectedBrIds = new Set<string>();

async function fetchAndCacheIcon(
  meta: CosmeticMetadata,
): Promise<{ buffer: Buffer | null; hit: boolean; isPh: boolean }> {
  const keyLow = meta.id.toLowerCase();
  if (
    phRejectedBrIds.has(keyLow) ||
    isPlaceholderIconUrl(meta.id) ||
    isPlaceholderIconUrl(meta.iconUrl)
  ) {
    phRejectedBrIds.add(keyLow);
    return { buffer: null, hit: true, isPh: true };
  }
  ensureCacheDirs();
  const safeName = safeIconFilename(meta.id);
  const filePath = path.join(ICONS_DIR, safeName);

  if (fs.existsSync(filePath)) {
    try {
      const buf = fs.readFileSync(filePath);
      if (buf.length > 64) {
        if (
          (await isPinkPlaceholderIconBuffer(buf)) ||
          (await isGreenEmPlaceholderIconBuffer(buf))
        ) {
          phRejectedBrIds.add(keyLow);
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

  const failedAt = failedIconCache.get(safeName);
  if (failedAt && Date.now() - failedAt < NEGATIVE_ICON_TTL_MS) {
    return { buffer: null, hit: true, isPh: false };
  }

  const ggNumId = getFortniteGgNumericId(meta.id);
  const ggUrl = ggNumId ? fortniteGgPngUrl(ggNumId) : null;
  const aliasId = LEGACY_ID_ALIASES[keyLow] || keyLow;
  const candidates = [
    ggUrl,
    meta.iconUrl,
    meta.fallbackIconUrl,
    meta.iconUrl?.includes('fortnite-api.com') ? meta.iconUrl.replace(/\/icon\.png$/i, '/smallicon.png') : null,
    meta.fallbackIconUrl?.includes('fortnite-api.com') ? meta.fallbackIconUrl.replace(/\/icon\.png$/i, '/smallicon.png') : null,
    aliasId !== keyLow ? `https://fortnite-api.com/images/cosmetics/br/${aliasId}/icon.png` : null,
  ].filter((u): u is string => Boolean(u && !isPlaceholderIconUrl(u)));
  const urls = [...new Set(candidates)];
  if (urls.length === 0) {
    failedIconCache.set(safeName, Date.now());
    return { buffer: null, hit: true, isPh: false };
  }
  let sawPh = false;
  for (const url of urls) {
    try {
      const resp = await fetch(url, {
        headers: { 'User-Agent': 'ProjectR-LockerChecker/1.0' },
        signal: AbortSignal.timeout(3000),
      });
      if (!resp.ok) continue;
      const arr = Buffer.from(await resp.arrayBuffer());
      if (arr.length < 128) continue;
      if (
        (await isPinkPlaceholderIconBuffer(arr)) ||
        (await isGreenEmPlaceholderIconBuffer(arr))
      ) {
        sawPh = true;
        continue;
      }
      const resized = await sharp(arr)
        .resize(136, 136, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .png()
        .toBuffer();
      try {
        fs.writeFileSync(filePath, resized);
      } catch {
        // Ignore write issues
      }
      failedIconCache.delete(safeName);
      return { buffer: resized, hit: false, isPh: false };
    } catch {
      // Try next URL
    }
  }
  if (sawPh) {
    phRejectedBrIds.add(keyLow);
    return { buffer: null, hit: false, isPh: true };
  }
  failedIconCache.set(safeName, Date.now());
  return { buffer: null, hit: false, isPh: false };
}

async function fetchIconsWithConcurrency(
  entries: ResolvedLockerEntry[],
  limit = 12,
): Promise<{ map: Map<string, Buffer>; hits: number; misses: number; phIds: Set<string> }> {
  const map = new Map<string, Buffer>();
  const phIds = new Set<string>();
  let hits = 0;
  let misses = 0;
  const unique = new Map<string, CosmeticMetadata>();
  for (const e of entries) {
    const key = e.meta.id.toLowerCase();
    if (!unique.has(key)) unique.set(key, e.meta);
  }
  const tasks = [...unique.entries()];
  let cursor = 0;

  const workers = Array.from({ length: Math.min(limit, tasks.length) }, async () => {
    while (cursor < tasks.length) {
      const idx = cursor++;
      const [key, meta] = tasks[idx];
      const res = await fetchAndCacheIcon(meta);
      if (res.hit) hits += 1;
      else misses += 1;
      if (res.isPh) phIds.add(key);
      else if (res.buffer) map.set(key, res.buffer);
    }
  });

  await Promise.all(workers);
  return { map, hits, misses, phIds };
}

// ---------------------------------------------------------------------------
// 4. Sorting, Grouping & 1:1 AK47 × Fortnite.gg SVG + Sharp Renderer
// ---------------------------------------------------------------------------

function sortEntries(entries: ResolvedLockerEntry[], mode: LockerSortMode): ResolvedLockerEntry[] {
  return [...entries].sort((a, b) => {
    if (mode === 'price') {
      const diff = b.meta.priceVbucks - a.meta.priceVbucks;
      return diff !== 0 ? diff : a.meta.name.localeCompare(b.meta.name);
    }
    if (mode === 'season') {
      const diff = a.meta.seasonNum - b.meta.seasonNum;
      return diff !== 0 ? diff : a.meta.name.localeCompare(b.meta.name);
    }
    if (mode === 'alphabetical') {
      return a.meta.name.localeCompare(b.meta.name);
    }
    // Default AK47 Rarity order: Exclusives -> Series -> Legendary..Common -> A-Z
    const rankA = a.isExclusiveHighlight ? -1 : (RARITY_PALETTE[a.meta.rarity]?.rank ?? 30);
    const rankB = b.isExclusiveHighlight ? -1 : (RARITY_PALETTE[b.meta.rarity]?.rank ?? 30);
    if (rankA !== rankB) return rankA - rankB;
    return a.meta.name.localeCompare(b.meta.name);
  });
}

function tileChromeSvg(
  entry: ResolvedLockerEntry,
  x: number,
  y: number,
  size: number,
  hasIcon: boolean,
  palette: PaletteEntry,
  theme: LockerTheme,
): string {
  const rx = size >= 96 ? 12 : size >= 56 ? 8 : 4;
  const barH = Math.max(3, Math.round(size * 0.045));
  const strokeColor = entry.isExclusiveHighlight ? '#f5c542' : 'rgba(255,255,255,0.16)';
  const strokeW = entry.isExclusiveHighlight && size >= 64 ? 1.8 : 1;

  if (size < 54) {
    const mono = hasIcon
      ? ''
      : `<text x="${x + size / 2}" y="${y + size / 2 + 3}" text-anchor="middle" fill="#ffffff" fill-opacity="0.35" font-family="Arial, sans-serif" font-size="${Math.max(8, Math.round(size * 0.28))}" font-weight="700">${escapeXml(entry.meta.name.slice(0, 2).toUpperCase())}</text>`;
    const badge = entry.isExclusiveHighlight
      ? `<circle cx="${x + 6}" cy="${y + 6}" r="3.2" fill="#f5c542"/>`
      : '';
    return `<g>${mono}<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${rx}" fill="none" stroke="${strokeColor}" stroke-width="${strokeW}"/><rect x="${x + 1}" y="${y + size - barH}" width="${size - 2}" height="${barH}" rx="1.5" fill="${palette.bar}"/>${badge}</g>`;
  }

  const labelBandH = Math.max(20, Math.round(size * 0.26));
  const maxChars = size >= 150 ? 19 : size >= 115 ? 16 : size >= 84 ? 13 : 10;
  const nameText = truncateText(entry.meta.name, maxChars);
  const nameFs = size >= 150 ? 12.5 : size >= 115 ? 11 : size >= 84 ? 9.5 : 8;
  const subFs = size >= 150 ? 9.5 : size >= 115 ? 8.5 : 7.5;
  const seasonTxt =
    entry.meta.seasonNum > 0
      ? `S${entry.meta.seasonNum}${entry.unlockedStyles > 0 ? ` · ${entry.unlockedStyles} Styles` : ''}`
      : palette.label;

  const badgeLabel = entry.hasPurpleSkull
    ? 'PURPLE'
    : entry.hasPinkGhoul
      ? 'PINK'
      : entry.isExclusiveHighlight
        ? 'OG'
        : '';
  const badgeColor =
    entry.hasPurpleSkull ? '#a855f7' : entry.hasPinkGhoul ? '#ec4899' : '#f5c542';
  const badgeTextFg =
    entry.hasPurpleSkull || entry.hasPinkGhoul ? '#ffffff' : '#111827';
  const badgeSvg = badgeLabel && theme === 'ak47'
    ? `<rect x="${x + 6}" y="${y + 6}" width="${badgeLabel.length * 6.8 + 12}" height="16" rx="8" fill="${badgeColor}"/>
       <text x="${x + 12}" y="${y + 17}" fill="${badgeTextFg}" font-family="Arial, sans-serif" font-size="9" font-weight="800">${escapeXml(badgeLabel)}</text>`
    : '';

  const mono = hasIcon
    ? ''
    : `<text x="${x + size / 2}" y="${y + size * 0.44}" text-anchor="middle" fill="#ffffff" fill-opacity="0.28" font-family="Arial, sans-serif" font-size="${Math.max(14, Math.round(size * 0.22))}" font-weight="700">${escapeXml(entry.meta.name.slice(0, 2).toUpperCase())}</text>`;

  return `<g>
    ${mono}
    <rect x="${x}" y="${y + size - labelBandH}" width="${size}" height="${labelBandH}" fill="rgba(7,10,16,0.82)"/>
    <text x="${x + 7}" y="${y + size - labelBandH + Math.round(nameFs * 1.15)}" fill="#f8fafc" font-family="Arial, sans-serif" font-size="${nameFs}" font-weight="700">${escapeXml(nameText)}</text>
    ${size >= 84 ? `<text x="${x + 7}" y="${y + size - barH - 4}" fill="#94a3b8" font-family="Arial, sans-serif" font-size="${subFs}">${escapeXml(truncateText(seasonTxt, maxChars + 2))}</text>` : ''}
    <rect x="${x}" y="${y + size - barH}" width="${size}" height="${barH}" fill="${palette.bar}"/>
    <rect x="${x + 0.5}" y="${y + 0.5}" width="${size - 1}" height="${size - 1}" rx="${rx}" fill="none" stroke="${strokeColor}" stroke-width="${strokeW}"/>
    ${badgeSvg}
  </g>`;
}

async function renderAk47SquareCard(
  req: LockerRenderRequest,
  index: CompactMetaIndex,
  startedAt: number,
): Promise<LockerRenderResult> {
  const vault = getVault();
  const linkedActive = readActiveLinkedAccountFromDisk();
  const displayName = truncateText(
    (req.displayNameOverride || linkedActive?.displayName || vault.displayName || 'ProjectRPlayer').trim(),
    28,
  );
  const footerText = req.footerText?.trim() || 'Project R · Official Fortnite PNGs';

  const activePreset =
    (vault.activePresetId && CURATED_PRESETS[vault.activePresetId]) ||
    (vault.activePresetId &&
      vault.customPresets?.find((p) => p.id === vault.activePresetId)) ||
    null;

  const slotConfigs: Array<{ key: string; label: string; tid: string }> = [
    { key: 'character', label: 'OUTFIT', tid: vault.equipped.character || 'AthenaCharacter:CID_017_Athena_Commando_M' },
    { key: 'backpack', label: 'BACK BLING', tid: vault.equipped.backpack || 'AthenaBackpack:BID_004_BlackKnight' },
    { key: 'pickaxe', label: 'PICKAXE', tid: vault.equipped.pickaxe || 'AthenaPickaxe:Pickaxe_Lockjaw' },
    { key: 'glider', label: 'GLIDER', tid: vault.equipped.glider || 'AthenaGlider:Glider_Warthog' },
    { key: 'wrap', label: 'WRAP', tid: vault.equipped.wrap || 'AthenaItemWrap:Wrap_201_CatBurglar' },
    { key: 'shoes', label: 'KICKS', tid: vault.equipped.shoes || 'CosmeticShoes:Shoes_AirJordan1_BlackToe' },
    { key: 'companion', label: 'SIDEKICK', tid: vault.equipped.companion || 'CosmeticCompanion:Companion_Louis' },
    { key: 'instrument', label: 'INSTRUMENT', tid: vault.equipped.instrument || 'SparksGuitar:Sparks_AgarBelly_Guitar' },
  ];

  const primaryEntries: Array<{ slotLabel: string; entry: ResolvedLockerEntry }> = [];
  for (const s of slotConfigs) {
    if (!s.tid) continue;
    const meta = lookupCosmetic(index, canonicalizeTemplateId(s.tid));
    if (!meta.isReleased || isPhPlaceholderEntry(meta) || isUnreleasedBlacklisted(meta.id, meta.name, '', meta.backendType, meta.rarity)) {
      continue;
    }
    primaryEntries.push({
      slotLabel: s.label,
      entry: {
        meta,
        unlockedStyles: meta.styleCount,
        isExclusiveHighlight: meta.exclusive,
      },
    });
  }

  const secondaryTids: Array<{ label: string; tid: string }> = [];
  if (vault.equipped.emote) {
    secondaryTids.push({ label: 'EMOTE', tid: vault.equipped.emote });
  }
  const presetEmotes = (activePreset && 'emotes' in activePreset && Array.isArray(activePreset.emotes))
    ? activePreset.emotes
    : [];
  for (const em of presetEmotes) {
    if (secondaryTids.length >= 6) break;
    if (!em || secondaryTids.some((x) => x.tid.toLowerCase() === em.toLowerCase())) continue;
    secondaryTids.push({ label: 'WHEEL', tid: em });
  }
  if (vault.equipped.vehicle && secondaryTids.length < 7) {
    secondaryTids.push({ label: 'VEHICLE', tid: vault.equipped.vehicle });
  }
  if (vault.equipped.jamTrack && secondaryTids.length < 8) {
    secondaryTids.push({ label: 'JAM TRACK', tid: vault.equipped.jamTrack });
  }
  const spriteDef = CH6_8_SPRITES_ROSTER.find(
    (sp) => sp.id.toLowerCase() === String(vault.equipped.sprite || '').toLowerCase(),
  );
  if (spriteDef && secondaryTids.length < 8) {
    secondaryTids.push({ label: 'SPRITE', tid: spriteDef.iconTemplateId });
  }

  const secondaryEntries: Array<{ slotLabel: string; entry: ResolvedLockerEntry }> = [];
  for (const s of secondaryTids.slice(0, 8)) {
    const meta = lookupCosmetic(index, canonicalizeTemplateId(s.tid));
    if (!meta.isReleased || isPhPlaceholderEntry(meta)) continue;
    secondaryEntries.push({
      slotLabel: s.label,
      entry: {
        meta,
        unlockedStyles: meta.styleCount,
        isExclusiveHighlight: meta.exclusive,
      },
    });
  }

  const allShown = [...primaryEntries, ...secondaryEntries].map((x) => x.entry);
  const iconRes = await fetchIconsWithConcurrency(allShown, 16);

  const SIZE = 1080;
  const PAD = 32;
  const GAP = 14;
  const PRIMARY_COLS = 4;
  const PRIMARY_W = Math.floor((SIZE - PAD * 2 - GAP * (PRIMARY_COLS - 1)) / PRIMARY_COLS);
  const PRIMARY_H = 216;
  const SEC_COLS = Math.max(4, Math.min(8, secondaryEntries.length || 4));
  const SEC_W = Math.floor((SIZE - PAD * 2 - 10 * (SEC_COLS - 1)) / SEC_COLS);
  const SEC_H = 146;

  const paletteDefs = Object.entries(RARITY_PALETTE)
    .map(
      ([k, p]) => `<radialGradient id="sq_${k}" cx="50%" cy="38%" r="72%">
        <stop offset="0%" stop-color="${p.bgInner}"/>
        <stop offset="100%" stop-color="${p.bgOuter}"/>
      </radialGradient>`,
    )
    .join('');

  const primaryBg: string[] = [];
  const primaryFg: string[] = [];
  const overlays: OverlayOptions[] = [];
  const primaryIconDim = PRIMARY_W - 44;

  for (let i = 0; i < Math.min(8, primaryEntries.length); i++) {
    const { slotLabel, entry } = primaryEntries[i];
    const col = i % PRIMARY_COLS;
    const row = Math.floor(i / PRIMARY_COLS);
    const x = PAD + col * (PRIMARY_W + GAP);
    const y = 210 + row * (PRIMARY_H + GAP);
    const gradKey = normalizeRarityKey(entry.meta.rarity, entry.meta.series);
    const pal = RARITY_PALETTE[gradKey] || RARITY_PALETTE.common;
    const iconBuf = iconRes.map.get(entry.meta.id.toLowerCase());
    primaryBg.push(`<rect x="${x}" y="${y}" width="${PRIMARY_W}" height="${PRIMARY_H}" rx="14" fill="url(#sq_${gradKey})"/>`);
    if (iconBuf) {
      const resized = await sharp(iconBuf)
        .resize(primaryIconDim, primaryIconDim, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .png()
        .toBuffer();
      overlays.push({ input: resized, left: x + Math.floor((PRIMARY_W - primaryIconDim) / 2), top: y + 10 });
    }
    const strokeCol = entry.isExclusiveHighlight ? '#f5c542' : 'rgba(255,255,255,0.18)';
    primaryFg.push(`<g>
      <rect x="${x}" y="${y + PRIMARY_H - 48}" width="${PRIMARY_W}" height="48" fill="rgba(7,10,16,0.86)"/>
      <text x="${x + 12}" y="${y + PRIMARY_H - 28}" fill="#f8fafc" font-family="Arial, sans-serif" font-size="14" font-weight="800">${escapeXml(truncateText(entry.meta.name, 20))}</text>
      <text x="${x + 12}" y="${y + PRIMARY_H - 12}" fill="#f5c542" font-family="Arial, sans-serif" font-size="10.5" font-weight="700">${escapeXml(slotLabel)}</text>
      <rect x="${x}" y="${y + PRIMARY_H - 6}" width="${PRIMARY_W}" height="6" fill="${pal.bar}"/>
      <rect x="${x + 0.5}" y="${y + 0.5}" width="${PRIMARY_W - 1}" height="${PRIMARY_H - 1}" rx="14" fill="none" stroke="${strokeCol}" stroke-width="${entry.isExclusiveHighlight ? 2 : 1}"/>
    </g>`);
  }

  const secY = 716;
  const secIconDim = Math.min(SEC_W - 18, SEC_H - 52);
  for (let i = 0; i < Math.min(SEC_COLS, secondaryEntries.length); i++) {
    const { slotLabel, entry } = secondaryEntries[i];
    const x = PAD + i * (SEC_W + 10);
    const gradKey = normalizeRarityKey(entry.meta.rarity, entry.meta.series);
    const pal = RARITY_PALETTE[gradKey] || RARITY_PALETTE.common;
    const iconBuf = iconRes.map.get(entry.meta.id.toLowerCase());
    primaryBg.push(`<rect x="${x}" y="${secY}" width="${SEC_W}" height="${SEC_H}" rx="12" fill="url(#sq_${gradKey})"/>`);
    if (iconBuf) {
      const resized = await sharp(iconBuf)
        .resize(secIconDim, secIconDim, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .png()
        .toBuffer();
      overlays.push({ input: resized, left: x + Math.floor((SEC_W - secIconDim) / 2), top: secY + 8 });
    }
    primaryFg.push(`<g>
      <rect x="${x}" y="${secY + SEC_H - 40}" width="${SEC_W}" height="40" fill="rgba(7,10,16,0.84)"/>
      <text x="${x + 8}" y="${secY + SEC_H - 22}" fill="#f8fafc" font-family="Arial, sans-serif" font-size="11.5" font-weight="700">${escapeXml(truncateText(entry.meta.name, 14))}</text>
      <text x="${x + 8}" y="${secY + SEC_H - 9}" fill="#94a3b8" font-family="Arial, sans-serif" font-size="9.5" font-weight="600">${escapeXml(slotLabel)}</text>
      <rect x="${x}" y="${secY + SEC_H - 4}" width="${SEC_W}" height="4" fill="${pal.bar}"/>
      <rect x="${x + 0.5}" y="${secY + 0.5}" width="${SEC_W - 1}" height="${SEC_H - 1}" rx="12" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="1"/>
    </g>`);
  }

  const statRow = [
    { k: 'V-BUCKS', v: vault.vbucks.toLocaleString(), c: '#60a5fa' },
    { k: 'VICTORY CROWNS', v: (vault.victoryCrowns ?? 2840).toLocaleString(), c: '#f5c542' },
    { k: 'RANKED TIER', v: vault.rankedRank || 'Unreal #1', c: '#c084fc' },
    { k: 'WINS / ELIMS', v: `${vault.stats.wins.toLocaleString()} / ${vault.stats.eliminations.toLocaleString()}`, c: '#34d399' },
  ];
  const statW = Math.floor((SIZE - PAD * 2 - GAP * 3) / 4);
  const statSvg = statRow
    .map((s, idx) => {
      const sx = PAD + idx * (statW + GAP);
      return `<g>
        <rect x="${sx}" y="892" width="${statW}" height="74" rx="12" fill="#131924" stroke="rgba(255,255,255,0.10)" stroke-width="1"/>
        <text x="${sx + 14}" y="918" fill="#94a3b8" font-family="Arial, sans-serif" font-size="10.5" font-weight="700">${escapeXml(s.k)}</text>
        <text x="${sx + 14}" y="948" fill="${s.c}" font-family="Arial, sans-serif" font-size="19" font-weight="800">${escapeXml(truncateText(s.v, 18))}</text>
      </g>`;
    })
    .join('');

  const bgSvg = `<svg width="${SIZE}" height="${SIZE}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      ${paletteDefs}
      <linearGradient id="sq_hdr" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#171f2e"/>
        <stop offset="100%" stop-color="#0e131d"/>
      </linearGradient>
    </defs>
    <rect width="${SIZE}" height="${SIZE}" fill="#0b0e14"/>
    <rect x="${PAD}" y="${PAD}" width="${SIZE - PAD * 2}" height="126" rx="16" fill="url(#sq_hdr)" stroke="rgba(255,255,255,0.12)" stroke-width="1.2"/>
    <rect x="${PAD + 18}" y="${PAD + 22}" width="6" height="82" rx="3" fill="#f5c542"/>
    <text x="${PAD + 38}" y="${PAD + 54}" fill="#ffffff" font-family="Arial, sans-serif" font-size="30" font-weight="800">${escapeXml(displayName)}</text>
    <text x="${PAD + 38}" y="${PAD + 82}" fill="#f5c542" font-family="Arial, sans-serif" font-size="14" font-weight="700">EQUIPPED LOADOUT 1:1 · ${escapeXml(activePreset ? activePreset.name : 'Active Locker Loadout')}</text>
    <text x="${PAD + 38}" y="${PAD + 106}" fill="#94a3b8" font-family="Arial, sans-serif" font-size="12.5" font-weight="600">Season ${escapeXml(vault.buildVersion)} · Account Lv. ${vault.battlePassLevel.toLocaleString()} · STW PL ${vault.stwPowerLevel}</text>
    <text x="${PAD}" y="192" fill="#f8fafc" font-family="Arial, sans-serif" font-size="15" font-weight="800" letter-spacing="0.8">PRIMARY EQUIPPED LOADOUT</text>
    <text x="${PAD}" y="698" fill="#cbd5e1" font-family="Arial, sans-serif" font-size="14" font-weight="800" letter-spacing="0.8">EMOTES · VEHICLE · JAM TRACK · SPRITE</text>
    ${primaryBg.join('')}
  </svg>`;

  const fgSvg = `<svg width="${SIZE}" height="${SIZE}" xmlns="http://www.w3.org/2000/svg">
    ${primaryFg.join('')}
    ${statSvg}
    <rect x="${PAD}" y="990" width="${SIZE - PAD * 2}" height="42" rx="10" fill="rgba(255,255,255,0.03)"/>
    <text x="${PAD + 14}" y="1016" fill="#94a3b8" font-family="Arial, sans-serif" font-size="12">${escapeXml(footerText)} · 1:1 Square Equipped Card</text>
    <text x="${SIZE - PAD - 14}" y="1016" text-anchor="end" fill="#f5c542" font-family="Arial, sans-serif" font-size="12" font-weight="700">1080×1080</text>
    <rect x="0" y="${SIZE - 6}" width="${SIZE}" height="6" fill="#f5c542"/>
  </svg>`;

  let outBuf = await sharp(Buffer.from(bgSvg))
    .composite([...overlays, { input: Buffer.from(fgSvg), top: 0, left: 0 }])
    .png({ compressionLevel: 6, palette: false })
    .toBuffer();

  if (!req.preserveFullResolution && outBuf.length > MAX_DISCORD_BYTES) {
    outBuf = await sharp(outBuf).png({ compressionLevel: 9, palette: true }).toBuffer();
  }

  const counts = emptyCategoryCounts();
  let totalValueVbucks = 0;
  for (const e of allShown) {
    totalValueVbucks += e.meta.priceVbucks;
    if (e.isExclusiveHighlight) counts.exclusives += 1;
    switch (e.meta.category) {
      case 'Outfits': counts.outfits += 1; break;
      case 'Back Blings': counts.backBlings += 1; break;
      case 'Pickaxes': counts.pickaxes += 1; break;
      case 'Gliders': counts.gliders += 1; break;
      case 'Emotes': counts.emotes += 1; break;
      case 'Wraps': counts.wraps += 1; break;
      case 'Kicks': counts.kicks += 1; break;
      case 'Sidekicks': counts.sidekicks += 1; break;
      case 'Vehicles': counts.vehicles += 1; break;
      case 'Instruments': counts.instruments += 1; break;
      case 'Jam Tracks': counts.jamTracks += 1; break;
      default: counts.extras += 1; break;
    }
  }
  const slugName = displayName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'locker';
  return {
    buffer: outBuf,
    summary: {
      displayName,
      sourceLabel: 'Equipped Loadout (1:1)',
      accountLevel: vault.battlePassLevel,
      battleStars: Math.max(9999, vault.battlePassLevel * 5),
      totalItems: allShown.length,
      displayedItems: allShown.length,
      unreleasedExcluded: 0,
      totalValueVbucks,
      counts,
      width: SIZE,
      height: SIZE,
      bytes: outBuf.length,
      mimeType: 'image/png',
      filename: `projectr_${slugName}_ak47_square_loadout.png`,
      elapsedMs: Date.now() - startedAt,
      cacheHits: iconRes.hits,
      cacheMisses: iconRes.misses,
      seasonFilter: 'Equipped Loadout',
      warnings: [],
    },
  };
}

export function resolveCosmeticByNameOrIdSync(query: string): CosmeticMetadata | null {
  const q = query.trim();
  if (!q) return null;
  let index = metaIndexMem;
  if (!index) {
    try {
      if (fs.existsSync(META_CACHE_FILE)) {
        const disk = JSON.parse(fs.readFileSync(META_CACHE_FILE, 'utf8')) as CompactMetaIndex;
        if (disk?.itemsById && Object.keys(disk.itemsById).length > 50) {
          index = disk;
          metaIndexMem = disk;
        }
      }
    } catch {
      // Ignore cache read failures
    }
  }
  if (!index?.itemsById) return null;
  const qLower = q.toLowerCase();
  const bare = qLower.includes(':') ? qLower.split(':')[1] : qLower;
  const exact = index.itemsById[bare] || index.itemsById[LEGACY_ID_ALIASES[bare] || ''];
  if (exact && exact.isReleased && !isPhPlaceholderEntry(exact)) return exact;

  const released = Object.values(index.itemsById).filter(
    (m: CosmeticMetadata) => m.isReleased && !isPhPlaceholderEntry(m),
  );
  const exactName = released.find((m: CosmeticMetadata) => m.name.toLowerCase() === qLower);
  if (exactName) return exactName;
  const partialName = released.find((m: CosmeticMetadata) => m.name.toLowerCase().includes(qLower));
  return partialName || null;
}

export async function resolveCosmeticByNameOrId(query: string): Promise<CosmeticMetadata | null> {
  const syncHit = resolveCosmeticByNameOrIdSync(query);
  if (syncHit) return syncHit;
  const index = await getCosmeticIndex(false);
  const qLower = query.trim().toLowerCase();
  if (!qLower) return null;
  const bare = qLower.includes(':') ? qLower.split(':')[1] : qLower;
  const exact = index.itemsById[bare];
  if (exact && exact.isReleased && !isPhPlaceholderEntry(exact)) return exact;
  const released = Object.values(index.itemsById).filter(
    (m) => m.isReleased && !isPhPlaceholderEntry(m),
  );
  return (
    released.find((m) => m.name.toLowerCase() === qLower) ||
    released.find((m) => m.name.toLowerCase().includes(qLower)) ||
    null
  );
}

export async function renderLockerCollage(req: LockerRenderRequest): Promise<LockerRenderResult> {
  const startedAt = Date.now();
  const theme: LockerTheme =
    req.theme === 'fortnite_gg'
      ? 'fortnite_gg'
      : req.theme === 'ak47_square'
        ? 'ak47_square'
        : 'ak47';
  const categoryFilter: LockerCategoryFilter = req.category || 'all';
  const seasonFilter = normalizeSeasonFilter(req.season);
  const seasonLabel = formatSeasonFilterLabel(seasonFilter);
  const sortMode: LockerSortMode = req.sort || 'rarity';
  const exclusivesOnly = Boolean(req.exclusivesOnly || categoryFilter === 'exclusives');
  const footerText =
    req.footerText?.trim() || 'Project R · Official Fortnite PNGs';

  const index = await getCosmeticIndex(false);

  if (req.source === 'equipped' || theme === 'ak47_square') {
    return renderAk47SquareCard(req, index, startedAt);
  }

  let imported: {
    displayName: string;
    accountLevel: number;
    battleStars?: number;
    entries: ResolvedLockerEntry[];
    unreleasedExcluded?: number;
    warnings: string[];
  };
  let sourceLabel = 'Project R Account Vault';

  if (req.source === 'fortnite_gg') {
    sourceLabel = 'Fortnite.gg Locker';
    imported = await importFromFortniteGg(req.target || '', index);
  } else if (req.source === 'athena_json') {
    const rawAthena = req.athenaJson ?? req.target;
    const isBlank =
      rawAthena === undefined ||
      rawAthena === null ||
      (typeof rawAthena === 'string' && rawAthena.trim() === '');
    if (isBlank) {
      const built = buildVaultAthenaProfile(index);
      try {
        fs.mkdirSync(path.dirname(ATHENA_EXPORT_FILE), { recursive: true });
        fs.writeFileSync(ATHENA_EXPORT_FILE, JSON.stringify(built.profile), 'utf8');
      } catch {
        // Non-fatal
      }
      const vault = getVault();
      sourceLabel =
        vault.progressionMode === 'unlock_all'
          ? 'athena.json (Released OT1–v44.10)'
          : 'Vault athena.json';
      imported = importFromAthenaJson(built.profile, index);
    } else {
      sourceLabel = 'Epic MCP / athena.json';
      imported = importFromAthenaJson(rawAthena, index);
    }
  } else {
    const vault = getVault();
    sourceLabel =
      vault.progressionMode === 'unlock_all'
        ? 'Unlock All (Released OT1–v44.10)'
        : 'Project R Account Vault';
    imported = importFromAccountVault(index);
  }

  const unreleasedExcluded = imported.unreleasedExcluded || 0;
  const allEntries = imported.entries;
  const counts = emptyCategoryCounts();
  let totalValueVbucks = 0;

  for (const e of allEntries) {
    totalValueVbucks += e.meta.priceVbucks;
    if (e.isExclusiveHighlight) counts.exclusives += 1;
    if (isSpriteRelatedCosmetic(e.meta)) counts.sprites += 1;
    switch (e.meta.category) {
      case 'Outfits':
        counts.outfits += 1;
        break;
      case 'Back Blings':
        counts.backBlings += 1;
        break;
      case 'Pickaxes':
        counts.pickaxes += 1;
        break;
      case 'Gliders':
        counts.gliders += 1;
        break;
      case 'Contrails':
        counts.contrails += 1;
        break;
      case 'Emotes':
        counts.emotes += 1;
        break;
      case 'Sprays':
        counts.sprays += 1;
        break;
      case 'Emoticons':
        counts.emoticons += 1;
        break;
      case 'Toys':
        counts.toys += 1;
        break;
      case 'Wraps':
        counts.wraps += 1;
        break;
      case 'Kicks':
        counts.kicks += 1;
        break;
      case 'Sidekicks':
        counts.sidekicks += 1;
        break;
      case 'Vehicles':
        counts.vehicles += 1;
        break;
      case 'Instruments':
        counts.instruments += 1;
        break;
      case 'Auras':
        counts.auras += 1;
        break;
      case 'Jam Tracks':
        counts.jamTracks += 1;
        break;
      case 'LEGO':
        counts.lego += 1;
        break;
      case 'Fall Guys':
        counts.fallGuys += 1;
        break;
      case 'Music Packs':
        counts.musicPacks += 1;
        break;
      case 'Loading Screens':
        counts.loadingScreens += 1;
        break;
      case 'Banners':
        counts.banners += 1;
        break;
      case 'Extras':
        counts.extras += 1;
        break;
    }
  }

  const matchesFilter = (e: ResolvedLockerEntry): boolean => {
    if (exclusivesOnly && !e.isExclusiveHighlight) return false;
    if (!matchesSeasonFilter(e.meta, seasonFilter)) return false;
    switch (categoryFilter) {
      case 'all':
      case 'exclusives':
        return true;
      case 'outfits':
        return e.meta.category === 'Outfits';
      case 'back_blings':
        return e.meta.category === 'Back Blings';
      case 'pickaxes':
        return e.meta.category === 'Pickaxes';
      case 'gliders':
        return e.meta.category === 'Gliders';
      case 'contrails':
        return e.meta.category === 'Contrails';
      case 'emotes':
        return e.meta.category === 'Emotes';
      case 'sprays':
        return e.meta.category === 'Sprays';
      case 'emoticons':
        return e.meta.category === 'Emoticons';
      case 'toys':
        return e.meta.category === 'Toys';
      case 'wraps':
        return e.meta.category === 'Wraps';
      case 'kicks':
        return e.meta.category === 'Kicks';
      case 'sidekicks':
        return e.meta.category === 'Sidekicks';
      case 'vehicles':
        return e.meta.category === 'Vehicles';
      case 'instruments':
        return e.meta.category === 'Instruments';
      case 'auras':
        return e.meta.category === 'Auras';
      case 'jam_tracks':
        return e.meta.category === 'Jam Tracks';
      case 'lego':
        return e.meta.category === 'LEGO';
      case 'fall_guys':
        return e.meta.category === 'Fall Guys';
      case 'sprites':
        return isSpriteRelatedCosmetic(e.meta);
      case 'music_packs':
        return e.meta.category === 'Music Packs';
      case 'loading_screens':
        return e.meta.category === 'Loading Screens';
      case 'banners':
        return e.meta.category === 'Banners';
      case 'extras':
        return (
          e.meta.category === 'Extras' ||
          e.meta.category === 'Contrails' ||
          e.meta.category === 'Sprays' ||
          e.meta.category === 'Emoticons' ||
          e.meta.category === 'Toys' ||
          e.meta.category === 'Music Packs' ||
          e.meta.category === 'Loading Screens' ||
          e.meta.category === 'Banners'
        );
    }
  };

  const filtered = allEntries.filter(matchesFilter);

  // Show EVERYTHING matching the selected category/chapter/season — never slice or drop items!
  // Every Fortnite locker category gets its own labeled section, plus Exclusive & Sprites highlights.
  const sections: Array<{ title: string; items: ResolvedLockerEntry[]; totalCount: number; accent: string }> = [];
  if (categoryFilter === 'all' && !exclusivesOnly) {
    const orderedSections: Array<{
      label: string;
      accent: string;
      match: (m: CosmeticMetadata) => boolean;
    }> = [
      { label: 'Outfits', accent: '#38bdf8', match: (m) => m.category === 'Outfits' },
      { label: 'Back Blings', accent: '#a78bfa', match: (m) => m.category === 'Back Blings' },
      { label: 'Pickaxes', accent: '#f59e0b', match: (m) => m.category === 'Pickaxes' },
      { label: 'Gliders', accent: '#34d399', match: (m) => m.category === 'Gliders' },
      { label: 'Contrails', accent: '#2dd4bf', match: (m) => m.category === 'Contrails' },
      { label: 'Emotes', accent: '#f472b6', match: (m) => m.category === 'Emotes' },
      { label: 'Sprays', accent: '#fb7185', match: (m) => m.category === 'Sprays' },
      { label: 'Emoticons', accent: '#fbbf24', match: (m) => m.category === 'Emoticons' },
      { label: 'Toys', accent: '#a3e635', match: (m) => m.category === 'Toys' },
      { label: 'Wraps', accent: '#60a5fa', match: (m) => m.category === 'Wraps' },
      { label: 'Kicks', accent: '#fb923c', match: (m) => m.category === 'Kicks' },
      {
        label: 'Sidekicks (Companions)',
        accent: '#10b981',
        match: (m) => m.category === 'Sidekicks' && m.backendType.toLowerCase() === 'cosmeticcompanion',
      },
      {
        label: 'Pets & Carriers',
        accent: '#059669',
        match: (m) => m.category === 'Sidekicks' && m.backendType.toLowerCase() !== 'cosmeticcompanion',
      },
      {
        label: 'Car Bodies',
        accent: '#22d3ee',
        match: (m) => m.category === 'Vehicles' && m.backendType.toLowerCase() === 'vehiclecosmetics_body',
      },
      {
        label: 'Car Decals',
        accent: '#06b6d4',
        match: (m) => m.category === 'Vehicles' && m.backendType.toLowerCase() === 'vehiclecosmetics_skin',
      },
      {
        label: 'Car Wheels',
        accent: '#0891b2',
        match: (m) => m.category === 'Vehicles' && m.backendType.toLowerCase() === 'vehiclecosmetics_wheel',
      },
      {
        label: 'Rocket Boosts',
        accent: '#0e7490',
        match: (m) => m.category === 'Vehicles' && m.backendType.toLowerCase() === 'vehiclecosmetics_booster',
      },
      {
        label: 'Drift Trails',
        accent: '#67e8f9',
        match: (m) =>
          m.category === 'Vehicles' &&
          !['vehiclecosmetics_body', 'vehiclecosmetics_skin', 'vehiclecosmetics_wheel', 'vehiclecosmetics_booster'].includes(
            m.backendType.toLowerCase(),
          ),
      },
      {
        label: 'Festival Guitars',
        accent: '#ec4899',
        match: (m) => m.category === 'Instruments' && m.backendType.toLowerCase() === 'sparksguitar',
      },
      {
        label: 'Festival Basses',
        accent: '#db2777',
        match: (m) => m.category === 'Instruments' && m.backendType.toLowerCase() === 'sparksbass',
      },
      {
        label: 'Festival Drums',
        accent: '#f472b6',
        match: (m) => m.category === 'Instruments' && m.backendType.toLowerCase() === 'sparksdrum',
      },
      {
        label: 'Festival Microphones',
        accent: '#be185d',
        match: (m) => m.category === 'Instruments' && m.backendType.toLowerCase() === 'sparksmic',
      },
      {
        label: 'Festival Keytars',
        accent: '#f9a8d4',
        match: (m) =>
          m.category === 'Instruments' &&
          !['sparksguitar', 'sparksbass', 'sparksdrum', 'sparksmic'].includes(m.backendType.toLowerCase()),
      },
      { label: 'Festival Auras', accent: '#e879f9', match: (m) => m.category === 'Auras' },
      { label: 'Festival Jam Tracks', accent: '#c084fc', match: (m) => m.category === 'Jam Tracks' },
      {
        label: 'LEGO Styles (Outfits)',
        accent: '#facc15',
        match: (m) => m.category === 'LEGO' && m.backendType.toLowerCase() === 'junooutfitstyle',
      },
      {
        label: 'LEGO Build Sets',
        accent: '#eab308',
        match: (m) => m.category === 'LEGO' && m.backendType.toLowerCase() === 'junobuildingset',
      },
      {
        label: 'LEGO Decor & Props',
        accent: '#ca8a04',
        match: (m) =>
          m.category === 'LEGO' &&
          !['junooutfitstyle', 'junobuildingset'].includes(m.backendType.toLowerCase()),
      },
      { label: 'Fall Guys Beans', accent: '#f43f5e', match: (m) => m.category === 'Fall Guys' },
      { label: 'Music Packs', accent: '#818cf8', match: (m) => m.category === 'Music Packs' },
      { label: 'Loading Screens', accent: '#94a3b8', match: (m) => m.category === 'Loading Screens' },
      { label: 'Banners', accent: '#cbd5e1', match: (m) => m.category === 'Banners' },
      { label: 'Extras', accent: '#64748b', match: (m) => m.category === 'Extras' },
    ];
    for (const { label, accent, match } of orderedSections) {
      const catItems = sortEntries(
        filtered.filter((e) => match(e.meta)),
        sortMode,
      );
      if (catItems.length > 0) {
        sections.push({
          title: seasonFilter !== 'all' ? `${label} (${seasonLabel})` : label,
          items: catItems,
          totalCount: catItems.length,
          accent,
        });
      }
    }
    const spriteHighlights = sortEntries(
      filtered.filter((e) => isSpriteRelatedCosmetic(e.meta)),
      sortMode,
    );
    if (spriteHighlights.length > 0) {
      sections.push({
        title: 'Sprites (Ch6–8)',
        items: spriteHighlights,
        totalCount: spriteHighlights.length,
        accent: '#38bdf8',
      });
    }
    const exclusiveHighlights = sortEntries(
      filtered.filter((e) => e.isExclusiveHighlight),
      sortMode,
    );
    if (exclusiveHighlights.length > 0) {
      sections.push({
        title: 'Exclusive & Rare Highlights',
        items: exclusiveHighlights,
        totalCount: exclusiveHighlights.length,
        accent: '#f5c542',
      });
    }
  } else {
    const sorted = sortEntries(filtered, sortMode);
    sections.push({
      title: exclusivesOnly
        ? `Exclusive & Rare Highlights${seasonFilter !== 'all' ? ` (${seasonLabel})` : ''}`
        : `${categoryFilter.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}${seasonFilter !== 'all' ? ` (${seasonLabel})` : ''}`,
      items: sorted,
      totalCount: sorted.length,
      accent: exclusivesOnly ? '#f5c542' : '#38bdf8',
    });
  }
  const rawRenderedEntries = sections.flatMap((s) => s.items);
  // Fetch & cache PNG icons FIRST so any item with a pink "PH" placeholder icon is completely cut before layout
  const iconRes = await fetchIconsWithConcurrency(
    rawRenderedEntries,
    rawRenderedEntries.length > 400 ? 32 : 16,
  );
  if (iconRes.phIds.size > 0) {
    for (const sec of sections) {
      sec.items = sec.items.filter((e) => !iconRes.phIds.has(e.meta.id.toLowerCase()));
      sec.totalCount = sec.items.length;
    }
    for (let i = sections.length - 1; i >= 0; i--) {
      if (sections[i].items.length === 0) sections.splice(i, 1);
    }
  }
  const renderedEntries = sections.flatMap((s) => s.items);
  const phExcludedCount = iconRes.phIds.size;
  const cleanAllEntries =
    phExcludedCount > 0
      ? allEntries.filter((e) => !iconRes.phIds.has(e.meta.id.toLowerCase()))
      : allEntries;
  if (phExcludedCount > 0) {
    // Recompute category counts & V-Bucks value so pill totals never include removed pink "PH" items
    for (const k of Object.keys(counts) as Array<keyof CosmeticCategoryCounts>) {
      counts[k] = 0;
    }
    totalValueVbucks = 0;
    for (const e of cleanAllEntries) {
      totalValueVbucks += e.meta.priceVbucks;
      if (e.isExclusiveHighlight) counts.exclusives += 1;
      if (isSpriteRelatedCosmetic(e.meta)) counts.sprites += 1;
      switch (e.meta.category) {
        case 'Outfits': counts.outfits += 1; break;
        case 'Back Blings': counts.backBlings += 1; break;
        case 'Pickaxes': counts.pickaxes += 1; break;
        case 'Gliders': counts.gliders += 1; break;
        case 'Contrails': counts.contrails += 1; break;
        case 'Emotes': counts.emotes += 1; break;
        case 'Sprays': counts.sprays += 1; break;
        case 'Emoticons': counts.emoticons += 1; break;
        case 'Toys': counts.toys += 1; break;
        case 'Wraps': counts.wraps += 1; break;
        case 'Kicks': counts.kicks += 1; break;
        case 'Sidekicks': counts.sidekicks += 1; break;
        case 'Vehicles': counts.vehicles += 1; break;
        case 'Instruments': counts.instruments += 1; break;
        case 'Auras': counts.auras += 1; break;
        case 'Jam Tracks': counts.jamTracks += 1; break;
        case 'LEGO': counts.lego += 1; break;
        case 'Fall Guys': counts.fallGuys += 1; break;
        case 'Music Packs': counts.musicPacks += 1; break;
        case 'Loading Screens': counts.loadingScreens += 1; break;
        case 'Banners': counts.banners += 1; break;
        default: break;
      }
    }
  }

  // Adaptive dense grid covering all matching items without truncation.
  const totalTileSlots = sections.reduce((acc, s) => acc + s.items.length, 0);
  const cols =
    totalTileSlots <= 24 ? 6
    : totalTileSlots <= 80 ? 8
    : totalTileSlots <= 240 ? 10
    : totalTileSlots <= 700 ? 14
    : totalTileSlots <= 2000 ? 20
    : 30;
  const TILE_SIZE =
    totalTileSlots <= 24 ? 176
    : totalTileSlots <= 80 ? 148
    : totalTileSlots <= 240 ? 128
    : totalTileSlots <= 700 ? 102
    : totalTileSlots <= 2000 ? 74
    : 50;
  const GAP = TILE_SIZE >= 96 ? 10 : 5;
  const PADDING = 24;
  const HEADER_CARD_H = theme === 'ak47' ? 142 : 112;
  const PILLS_H = 38;
  const HEADER_H = HEADER_CARD_H + PILLS_H + 18;
  const SECTION_HEAD_H = TILE_SIZE >= 74 ? 42 : 32;
  const FOOTER_H = 44;
  const canvasW = Math.max(1140, PADDING * 2 + cols * TILE_SIZE + (cols - 1) * GAP);

  let cursorY = HEADER_H;
  const sectionLayouts = sections.map((sec) => {
    const rows = Math.max(1, Math.ceil(sec.items.length / cols));
    const y = cursorY;
    cursorY += SECTION_HEAD_H + rows * TILE_SIZE + Math.max(0, rows - 1) * GAP + 18;
    return { ...sec, y, rows };
  });
  const canvasH = Math.max(HEADER_H + TILE_SIZE + FOOTER_H + PADDING, cursorY + FOOTER_H + 12);

  const vaultNow = getVault();
  const displayName = truncateText(
    (req.displayNameOverride || imported.displayName || 'ProjectRPlayer').trim(),
    28,
  );
  const isUnlockAllAccount =
    req.source === 'account' && vaultNow.progressionMode === 'unlock_all';
  const battleStars =
    imported.battleStars ??
    (isUnlockAllAccount ? Math.max(9999, imported.accountLevel * 5) : Math.max(5, imported.accountLevel * 5));

  const bgHex = theme === 'ak47' ? '#0b0e14' : '#101520';
  const bgRgb = theme === 'ak47' ? { r: 11, g: 14, b: 20, alpha: 1 } : { r: 16, g: 21, b: 32, alpha: 1 };
  const cardBg = theme === 'ak47' ? '#131924' : '#182130';
  const accentHex = theme === 'ak47' ? '#f5c542' : '#38bdf8';

  const sharedPaletteDefs = [
    ...Object.entries(RARITY_PALETTE).map(
      ([k, p]) => `<radialGradient id="rg_${k}" cx="50%" cy="38%" r="72%">
        <stop offset="0%" stop-color="${p.bgInner}"/>
        <stop offset="100%" stop-color="${p.bgOuter}"/>
      </radialGradient>`,
    ),
    `<linearGradient id="hdr_grad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${theme === 'ak47' ? '#171f2e' : '#192334'}"/>
      <stop offset="100%" stop-color="${theme === 'ak47' ? '#0e131d' : '#111827'}"/>
    </linearGradient>`,
  ].join('');

  const summaryPills = [
    { label: 'Outfits', count: counts.outfits, color: '#38bdf8' },
    { label: 'Back Blings', count: counts.backBlings, color: '#a78bfa' },
    { label: 'Pickaxes', count: counts.pickaxes, color: '#f59e0b' },
    { label: 'Gliders', count: counts.gliders, color: '#34d399' },
    { label: 'Emotes', count: counts.emotes, color: '#f472b6' },
    { label: 'Wraps', count: counts.wraps, color: '#60a5fa' },
    { label: 'Kicks', count: counts.kicks, color: '#fb923c' },
    { label: 'Vehicles', count: counts.vehicles, color: '#22d3ee' },
    { label: 'Jam Tracks', count: counts.jamTracks, color: '#c084fc' },
    { label: 'Exclusives', count: counts.exclusives, color: '#f5c542' },
  ];
  const pillW = Math.floor((canvasW - PADDING * 2 - (summaryPills.length - 1) * 8) / summaryPills.length);
  const pillsSvg = summaryPills
    .map((p, idx) => {
      const px = PADDING + idx * (pillW + 8);
      const py = PADDING + HEADER_CARD_H + 10;
      return `<g>
        <rect x="${px}" y="${py}" width="${pillW}" height="32" rx="8" fill="${cardBg}" stroke="rgba(255,255,255,0.08)" stroke-width="1"/>
        <circle cx="${px + 12}" cy="${py + 16}" r="3.5" fill="${p.color}"/>
        <text x="${px + 21}" y="${py + 20}" fill="#cbd5e1" font-family="Arial, sans-serif" font-size="10.5" font-weight="600">${escapeXml(truncateText(p.label, 11))}</text>
        <text x="${px + pillW - 10}" y="${py + 20}" text-anchor="end" fill="#ffffff" font-family="Arial, sans-serif" font-size="11" font-weight="700">${p.count.toLocaleString()}</text>
      </g>`;
    })
    .join('');

  const sectionHeadsSvg = sectionLayouts
    .map(
      (sec) => `
    <g>
      <rect x="${PADDING}" y="${sec.y + 8}" width="5" height="${SECTION_HEAD_H - 18}" rx="2.5" fill="${sec.accent}"/>
      <text x="${PADDING + 14}" y="${sec.y + SECTION_HEAD_H - 12}" fill="#f8fafc" font-family="Arial, sans-serif" font-size="${TILE_SIZE >= 74 ? 17 : 14}" font-weight="700">${escapeXml(sec.title)}</text>
      <rect x="${PADDING + 24 + Math.min(340, sec.title.length * 10)}" y="${sec.y + 9}" width="64" height="22" rx="11" fill="rgba(255,255,255,0.07)"/>
      <text x="${PADDING + 56 + Math.min(340, sec.title.length * 10)}" y="${sec.y + 24}" text-anchor="middle" fill="${sec.accent}" font-family="Arial, sans-serif" font-size="11" font-weight="700">${sec.totalCount.toLocaleString()}</text>
      <line x1="${PADDING}" y1="${sec.y + SECTION_HEAD_H - 3}" x2="${canvasW - PADDING}" y2="${sec.y + SECTION_HEAD_H - 3}" stroke="rgba(255,255,255,0.09)" stroke-width="1"/>
    </g>`,
    )
    .join('');

  const statBoxes = [
    { k: 'TOTAL OWNED', v: cleanAllEntries.length.toLocaleString(), c: '#f8fafc' },
    { k: 'V-BUCKS', v: vaultNow.vbucks.toLocaleString(), c: '#60a5fa' },
    { k: 'CROWNS', v: (vaultNow.victoryCrowns ?? 2840).toLocaleString(), c: '#f5c542' },
    { k: 'RANKED', v: vaultNow.rankedRank || 'Unreal #1', c: '#c084fc' },
    { k: 'EXCLUSIVES', v: counts.exclusives.toLocaleString(), c: '#fbbf24' },
  ];
  const statW = 148;
  const statsSvg = statBoxes
    .map((sb, i) => {
      const sx = canvasW - PADDING - 16 - (statBoxes.length - i) * (statW + 8) + 8;
      const sy = PADDING + 22;
      return `<g>
        <rect x="${sx}" y="${sy}" width="${statW}" height="${HEADER_CARD_H - 44}" rx="10" fill="rgba(255,255,255,0.04)" stroke="rgba(255,255,255,0.08)" stroke-width="1"/>
        <text x="${sx + 12}" y="${sy + 24}" fill="#94a3b8" font-family="Arial, sans-serif" font-size="10" font-weight="700" letter-spacing="0.6">${escapeXml(sb.k)}</text>
        <text x="${sx + 12}" y="${sy + 54}" fill="${sb.c}" font-family="Arial, sans-serif" font-size="19" font-weight="800">${escapeXml(sb.v)}</text>
      </g>`;
    })
    .join('');

  const baseSvg = `<svg width="${canvasW}" height="${canvasH}" xmlns="http://www.w3.org/2000/svg">
    <defs>${sharedPaletteDefs}</defs>
    <rect width="${canvasW}" height="${canvasH}" fill="${bgHex}"/>
    <rect x="${PADDING}" y="${PADDING}" width="${canvasW - PADDING * 2}" height="${HEADER_CARD_H}" rx="16" fill="url(#hdr_grad)" stroke="rgba(255,255,255,0.10)" stroke-width="1.2"/>
    <rect x="${PADDING + 18}" y="${PADDING + 22}" width="6" height="${HEADER_CARD_H - 44}" rx="3" fill="${accentHex}"/>
    <text x="${PADDING + 38}" y="${PADDING + 52}" fill="#ffffff" font-family="Arial, sans-serif" font-size="28" font-weight="800">${escapeXml(displayName)}</text>
    <text x="${PADDING + 38}" y="${PADDING + 79}" fill="#94a3b8" font-family="Arial, sans-serif" font-size="13.5" font-weight="600">${escapeXml(sourceLabel)} · Season Filter: ${escapeXml(seasonLabel)} · Value: ${totalValueVbucks.toLocaleString()} V-Bucks</text>
    <text x="${PADDING + 38}" y="${PADDING + 105}" fill="${accentHex}" font-family="Arial, sans-serif" font-size="12.5" font-weight="700">Account Lv. ${imported.accountLevel.toLocaleString()} · Battle Stars: ${battleStars.toLocaleString()} · Showing ${renderedEntries.length.toLocaleString()} released items</text>
    ${statsSvg}
    ${pillsSvg}
    ${sectionHeadsSvg}
    <rect x="${PADDING}" y="${canvasH - FOOTER_H + 4}" width="${canvasW - PADDING * 2}" height="28" rx="8" fill="rgba(255,255,255,0.03)"/>
    <text x="${PADDING + 14}" y="${canvasH - FOOTER_H + 22}" fill="#94a3b8" font-family="Arial, sans-serif" font-size="11">${escapeXml(footerText)} · Strict Released Cosmetics Only</text>
    <text x="${canvasW - PADDING - 14}" y="${canvasH - FOOTER_H + 22}" text-anchor="end" fill="#64748b" font-family="Arial, sans-serif" font-size="11">${renderedEntries.length.toLocaleString()} items · ${theme === 'ak47' ? 'Classic Card' : 'Fortnite.gg Clean'}</text>
  </svg>`;

  const iconDrawSize = Math.max(
    24,
    TILE_SIZE >= 150 ? TILE_SIZE - 26 : TILE_SIZE >= 84 ? TILE_SIZE - 20 : TILE_SIZE - 10,
  );
  const iconTopOffset = TILE_SIZE >= 84 ? 6 : 2;
  const resizedIconMap = new Map<string, Buffer>();
  const uniqueIcons = new Map<string, Buffer>();
  for (const e of renderedEntries) {
    const key = e.meta.id.toLowerCase();
    const rawBuf = iconRes.map.get(key);
    if (rawBuf && !uniqueIcons.has(key)) uniqueIcons.set(key, rawBuf);
  }
  const uniquePairs = [...uniqueIcons.entries()];
  for (let i = 0; i < uniquePairs.length; i += 128) {
    const batch = uniquePairs.slice(i, i + 128);
    await Promise.all(
      batch.map(async ([key, rawBuf]) => {
        const resized = await sharp(rawBuf)
          .resize(iconDrawSize, iconDrawSize, {
            fit: 'contain',
            background: { r: 0, g: 0, b: 0, alpha: 0 },
          })
          .png({ compressionLevel: 1 })
          .toBuffer();
        resizedIconMap.set(key, resized);
      }),
    );
  }

  let canvasRaw = await sharp({
    create: {
      width: canvasW,
      height: canvasH,
      channels: 4,
      background: bgRgb,
    },
    limitInputPixels: false,
  })
    .composite([{ input: Buffer.from(baseSvg), top: 0, left: 0 }])
    .raw()
    .toBuffer();

  // Render in horizontal row-bands so giant full-vault grids stay fast & within librsvg/libvips bounds
  const maxBandRows = Math.max(1, Math.floor(600 / cols));

  for (const sec of sectionLayouts) {
    const totalRows = sec.rows;
    for (let startRow = 0; startRow < totalRows; startRow += maxBandRows) {
      const endRow = Math.min(totalRows, startRow + maxBandRows);
      const bandTop = sec.y + SECTION_HEAD_H + startRow * (TILE_SIZE + GAP);
      const bandBottom = sec.y + SECTION_HEAD_H + endRow * (TILE_SIZE + GAP) - GAP + 2;
      const bandH = Math.max(TILE_SIZE + 4, bandBottom - bandTop + 4);

      const bgTiles: string[] = [];
      const fgTiles: string[] = [];
      const iconOverlays: OverlayOptions[] = [];

      const startIdx = startRow * cols;
      const endIdx = Math.min(sec.items.length, endRow * cols);
      for (let idx = startIdx; idx < endIdx; idx++) {
        const entry = sec.items[idx];
        const col = idx % cols;
        const row = Math.floor(idx / cols) - startRow;
        const localX = PADDING + col * (TILE_SIZE + GAP);
        const localY = 2 + row * (TILE_SIZE + GAP);

        const gradKey = normalizeRarityKey(entry.meta.rarity, entry.meta.series);
        const pal = RARITY_PALETTE[gradKey] || RARITY_PALETTE.common;
        const rx = TILE_SIZE >= 96 ? 12 : TILE_SIZE >= 56 ? 8 : 4;
        bgTiles.push(
          `<rect x="${localX}" y="${localY}" width="${TILE_SIZE}" height="${TILE_SIZE}" rx="${rx}" fill="url(#rg_${gradKey})"/>`,
        );

        const resizedIcon = resizedIconMap.get(entry.meta.id.toLowerCase());
        if (resizedIcon) {
          iconOverlays.push({
            input: resizedIcon,
            left: localX + Math.floor((TILE_SIZE - iconDrawSize) / 2),
            top: bandTop - 2 + localY + iconTopOffset,
          });
        }

        fgTiles.push(
          tileChromeSvg(
            entry,
            localX,
            localY,
            TILE_SIZE,
            Boolean(resizedIcon),
            pal,
            theme,
          ),
        );
      }

      const bandBgSvg = `<svg width="${canvasW}" height="${bandH}" xmlns="http://www.w3.org/2000/svg"><defs>${sharedPaletteDefs}</defs>${bgTiles.join('')}</svg>`;
      const bandFgSvg = `<svg width="${canvasW}" height="${bandH}" xmlns="http://www.w3.org/2000/svg">${fgTiles.join('')}</svg>`;

      const bandOverlays: OverlayOptions[] = [
        { input: Buffer.from(bandBgSvg), top: bandTop - 2, left: 0 },
        ...iconOverlays,
        { input: Buffer.from(bandFgSvg), top: bandTop - 2, left: 0 },
      ];
      for (let i = 0; i < bandOverlays.length; i += 250) {
        canvasRaw = await sharp(canvasRaw, {
          raw: { width: canvasW, height: canvasH, channels: 4 },
          limitInputPixels: false,
        })
          .composite(bandOverlays.slice(i, i + 250))
          .raw()
          .toBuffer();
      }
    }
  }

  let outBuf = await sharp(canvasRaw, {
    raw: { width: canvasW, height: canvasH, channels: 4 },
    limitInputPixels: false,
  })
    .png({ compressionLevel: req.preserveFullResolution ? 6 : 8, palette: false })
    .toBuffer();
  const mimeType: 'image/png' = 'image/png';
  const ext = 'png';
  let outW = canvasW;
  let outH = canvasH;

  // For Discord uploads, enforce Discord's size cap while remaining PNG; for web portal saves, preserve full resolution!
  if (!req.preserveFullResolution) {
    if (outBuf.length > MAX_DISCORD_BYTES) {
      outBuf = await sharp(outBuf, { limitInputPixels: false })
        .resize(Math.min(canvasW, 1280), undefined, { withoutEnlargement: true })
        .png({ compressionLevel: 9, palette: true })
        .toBuffer();
    }
    if (outBuf.length > MAX_DISCORD_BYTES) {
      outBuf = await sharp(outBuf, { limitInputPixels: false })
        .resize(Math.min(canvasW, 960), undefined, { withoutEnlargement: true })
        .png({ compressionLevel: 9, palette: true })
        .toBuffer();
    }
    try {
      const meta = await sharp(outBuf, { limitInputPixels: false }).metadata();
      if (meta.width && meta.height) {
        outW = meta.width;
        outH = meta.height;
      }
    } catch {
      // Keep original canvas dimensions
    }
  }

  const slugName = displayName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'locker';
  const summary: LockerSummary = {
    displayName,
    sourceLabel,
    accountLevel: imported.accountLevel,
    battleStars,
    totalItems: cleanAllEntries.length,
    displayedItems: renderedEntries.length,
    unreleasedExcluded: unreleasedExcluded + phExcludedCount,
    totalValueVbucks,
    counts,
    width: outW,
    height: outH,
    bytes: outBuf.length,
    mimeType,
    filename: `projectr_${slugName}_${theme}_${categoryFilter}.${ext}`,
    elapsedMs: Date.now() - startedAt,
    cacheHits: iconRes.hits,
    cacheMisses: iconRes.misses,
    seasonFilter: seasonLabel,
    warnings: phExcludedCount > 0 ? [...imported.warnings, `Cut ${phExcludedCount} item(s) with pink "PH" placeholder icons.`] : imported.warnings,
  };

  return { buffer: outBuf, summary };
}

// ---------------------------------------------------------------------------
// 5. Chapter 6–8 Sprites Catalog & Paginated API Cosmetic Catalog Query
// ---------------------------------------------------------------------------

export interface ChapterSpriteDefinition {
  id: string;
  name: string;
  chapter: 'Ch6' | 'Ch7' | 'Ch8';
  seasonLabel: string;
  rarity: 'Elemental' | 'Rare' | 'Epic' | 'Legendary' | 'Mythic';
  variants: string[];
  ability: string;
  exclusive: boolean;
  ogReason: string | null;
  iconTemplateId: string;
  iconUrl: string;
}

export const CH6_8_SPRITES_ROSTER: ChapterSpriteDefinition[] = [
  {
    id: 'sprite_fin',
    name: 'Fin',
    chapter: 'Ch8',
    seasonLabel: 'Ch8 S1 • Infinite Fin',
    rarity: 'Mythic',
    variants: ['Infinite Fin', 'Frozen Fin', 'Gold', 'Galaxy', 'Holofoil'],
    ability: 'Mythic Sprite (0.00001% owned on Fortnite.GG) granting infinite sub-aquatic dash and cosmic tide regeneration.',
    exclusive: true,
    ogReason: '0.00001% MYTHIC',
    iconTemplateId: 'AthenaBackpack:Backpack_FinCosmic',
    iconUrl: 'https://fortnite.gg/img/items/25450/icon.png',
  },
  {
    id: 'sprite_air',
    name: 'Air Sprite',
    chapter: 'Ch6',
    seasonLabel: 'Ch6 S1 • 鬼 Hunters',
    rarity: 'Elemental',
    variants: ['Base', 'Gold', 'Galaxy', 'Holofoil'],
    ability: 'Deploys an upward wind vortex for redeploy & vehicle launch; Wind Boon boosts pickaxe speed.',
    exclusive: false,
    ogReason: null,
    iconTemplateId: 'AthenaGlider:Umbrella_CloudPuff',
    iconUrl: 'https://fortnite.gg/img/items/23687/icon.png',
  },
  {
    id: 'sprite_water',
    name: 'Water Sprite',
    chapter: 'Ch6',
    seasonLabel: 'Ch6 S1 • 鬼 Hunters',
    rarity: 'Elemental',
    variants: ['Base', 'Gold', 'Gummy', 'Galaxy', 'Holofoil', 'Quack', 'Gem'],
    ability: 'Creates a healing fountain restoring Health & Shields to nearby squadmates.',
    exclusive: false,
    ogReason: null,
    iconTemplateId: 'AthenaEmoji:Emoji_S33_PolishedJade',
    iconUrl: 'https://fortnite.gg/img/items/15774/icon.png',
  },
  {
    id: 'sprite_earth',
    name: 'Earth Sprite',
    chapter: 'Ch6',
    seasonLabel: 'Ch6 S1 • 鬼 Hunters',
    rarity: 'Elemental',
    variants: ['Base', 'Gold', 'Gummy', 'Galaxy', 'Cube', 'Gem'],
    ability: 'Consumes dropped items in exchange for upgraded Legendary chest loot rewards.',
    exclusive: false,
    ogReason: null,
    iconTemplateId: 'AthenaBackpack:Backpack_CoconutShell',
    iconUrl: 'https://fortnite.gg/img/items/16872/icon.png',
  },
  {
    id: 'sprite_fire',
    name: 'Fire Sprite',
    chapter: 'Ch7',
    seasonLabel: 'Ch7 S1 • Runners',
    rarity: 'Elemental',
    variants: ['Base', 'Gold', 'Gummy', 'Galaxy', 'Holofoil', 'Cube'],
    ability: 'Fires explosive embers at enemies after damage thresholds; pairs with fast Fire Boon reloads.',
    exclusive: false,
    ogReason: null,
    iconTemplateId: 'AthenaGlider:Umbrella_BlazePuff',
    iconUrl: 'https://fortnite.gg/img/items/23689/icon.png',
  },
  {
    id: 'sprite_void',
    name: 'Void / Cube Sprite',
    chapter: 'Ch6',
    seasonLabel: 'Ch6 S1–S5',
    rarity: 'Epic',
    variants: ['Base', 'Cube', 'Demon', 'Cursed'],
    ability: 'Eliminations ping nearby opponents and charge Dark Magic Shadow Dash energy.',
    exclusive: true,
    ogReason: 'CH6 EVENT EXCLUSIVE',
    iconTemplateId: 'AthenaBackpack:Backpack_PixieParts_Lava',
    iconUrl: 'https://fortnite.gg/img/items/23144/icon.png',
  },
  {
    id: 'sprite_woodsprite',
    name: 'Woodsprite',
    chapter: 'Ch6',
    seasonLabel: 'Ch6 S1 • Night Rose',
    rarity: 'Rare',
    variants: ['Base', 'Sakura', 'Jade'],
    ability: 'Forest guardian companion back bling & woodland Shrine blessing helper.',
    exclusive: true,
    ogReason: 'CH6 S1 BATTLE PASS',
    iconTemplateId: 'AthenaBackpack:Backpack_CoconutShell',
    iconUrl: 'https://fortnite.gg/img/items/16872/icon.png',
  },
  {
    id: 'sprite_plushie',
    name: 'Sprite Plushie',
    chapter: 'Ch6',
    seasonLabel: 'Ch6 S5 • O.X.R.',
    rarity: 'Rare',
    variants: ['Base', 'Gummy'],
    ability: 'Collectible plush companion celebrating Chapter 6 elemental Sprites.',
    exclusive: false,
    ogReason: null,
    iconTemplateId: 'AthenaBackpack:Backpack_HeavenSip',
    iconUrl: 'https://fortnite.gg/img/items/20233/icon.png',
  },
  {
    id: 'sprite_pixie',
    name: 'Pixie Sprite',
    chapter: 'Ch6',
    seasonLabel: 'Ch6 S5 • O.X.R.',
    rarity: 'Epic',
    variants: ['Base', 'Neon'],
    ability: 'Chapter 6 Sprite-infused outfit & agile mobility specialist.',
    exclusive: false,
    ogReason: null,
    iconTemplateId: 'AthenaCharacter:Character_BitFight',
    iconUrl: 'https://fortnite.gg/img/items/19525/icon.png',
  },
  {
    id: 'sprite_honey',
    name: 'Honey Sprite',
    chapter: 'Ch7',
    seasonLabel: 'Ch7 S2 • Design Contest',
    rarity: 'Legendary',
    variants: ['Base', 'Gold', 'Gummy'],
    ability: 'Community Design-A-Sprite winner granting sticky healing nectar bursts on extraction.',
    exclusive: true,
    ogReason: 'CONTEST EXCLUSIVE',
    iconTemplateId: 'AthenaBackpack:Backpack_WarmPrize',
    iconUrl: 'https://fortnite.gg/img/items/24408/icon.png',
  },
  {
    id: 'sprite_xray',
    name: 'X-Ray Sprite',
    chapter: 'Ch7',
    seasonLabel: 'Ch7 S2 • Override',
    rarity: 'Legendary',
    variants: ['Base', 'Holofoil', 'Galaxy'],
    ability: 'Community Design-A-Sprite winner revealing chests & silhouettes through walls.',
    exclusive: true,
    ogReason: 'CONTEST EXCLUSIVE',
    iconTemplateId: 'AthenaBackpack:Backpack_MaltBurger',
    iconUrl: 'https://fortnite.gg/img/items/22861/icon.png',
  },
  {
    id: 'sprite_sweet_dreams',
    name: 'Sweet Dreams',
    chapter: 'Ch7',
    seasonLabel: 'Ch7 S3 • Mastery Chase',
    rarity: 'Mythic',
    variants: ['Base', 'Holofoil', 'Galaxy', 'Infinite'],
    ability: 'Ultra-rare Mythic chase Sprite granting bonus Sprite XP & slumber regeneration waves.',
    exclusive: true,
    ogReason: 'MYTHIC CHASE',
    iconTemplateId: 'AthenaBackpack:Backpack_ColdTrophy',
    iconUrl: 'https://fortnite.gg/img/items/23133/icon.png',
  },
  {
    id: 'sprite_zee',
    name: 'Zee',
    chapter: 'Ch7',
    seasonLabel: 'Ch7 S3 • Runners',
    rarity: 'Mythic',
    variants: ['Base', 'Galaxy', 'Cube', 'Out of Time'],
    ability: 'Secret Mythic companion unlocked by full Lv.5 extraction runs across Rift anomalies.',
    exclusive: true,
    ogReason: 'MYTHIC CHASE',
    iconTemplateId: 'AthenaCharacter:Character_PixieParts_Lava',
    iconUrl: 'https://fortnite.gg/img/items/23175/icon.png',
  },
  {
    id: 'sprite_ghost',
    name: 'Ghost Sprite',
    chapter: 'Ch7',
    seasonLabel: 'Ch7 S1–S3',
    rarity: 'Epic',
    variants: ['Base', 'Frozen', 'Holofoil'],
    ability: 'Grants temporary spectral stealth phases when sneaking near opponent structures.',
    exclusive: false,
    ogReason: null,
    iconTemplateId: 'AthenaSkyDiveContrail:Contrail_PixieParts',
    iconUrl: 'https://fortnite.gg/img/items/23189/icon.png',
  },
  {
    id: 'sprite_demon',
    name: 'Demon Sprite',
    chapter: 'Ch7',
    seasonLabel: 'Ch7 S1–S3',
    rarity: 'Epic',
    variants: ['Base', 'Lava', 'Cursed'],
    ability: 'Amplifies siphon and aggressive combat multipliers after knockdowns.',
    exclusive: false,
    ogReason: null,
    iconTemplateId: 'AthenaPickaxe:Pickaxe_PixieParts_Lava',
    iconUrl: 'https://fortnite.gg/img/items/23258/icon.png',
  },
  {
    id: 'sprite_shadow',
    name: 'Shadow Sprite',
    chapter: 'Ch7',
    seasonLabel: 'Ch7 S1–S3',
    rarity: 'Epic',
    variants: ['Base', 'Cube', 'Dark'],
    ability: 'Conceals footsteps and extends crouch-dash distance inside storm circles.',
    exclusive: false,
    ogReason: null,
    iconTemplateId: 'AthenaSpray:Spray_PixieParts',
    iconUrl: 'https://fortnite.gg/img/items/23282/icon.png',
  },
  {
    id: 'sprite_boss',
    name: 'Boss Sprite',
    chapter: 'Ch7',
    seasonLabel: 'Ch7 S3 • Runners',
    rarity: 'Legendary',
    variants: ['Base', 'Gold', 'Crown'],
    ability: 'Buffs structure damage and marks nearby Medallion bosses on the tactical minimap.',
    exclusive: false,
    ogReason: null,
    iconTemplateId: 'AthenaBackpack:Backpack_ExtractionFrame_PixieParts',
    iconUrl: 'https://fortnite.gg/img/items/23440/icon.png',
  },
  {
    id: 'sprite_crown',
    name: 'Crown Sprite',
    chapter: 'Ch7',
    seasonLabel: 'Ch7 S3 • Mastery Pod',
    rarity: 'Legendary',
    variants: ['Base', 'Gold', 'Gem'],
    ability: 'Increases Victory Crown XP aura and converts extractions into bonus Gold Bars.',
    exclusive: true,
    ogReason: 'CROWN MASTERY',
    iconTemplateId: 'AthenaLoadingScreen:LoadingScreen_PixieParts',
    iconUrl: 'https://fortnite.gg/img/items/23241/icon.png',
  },
  {
    id: 'sprite_overshield',
    name: 'Overshield Sprite',
    chapter: 'Ch7',
    seasonLabel: 'Ch7 S3 • Zero Build',
    rarity: 'Rare',
    variants: ['Base', 'Slurp', 'Frozen'],
    ability: 'Accelerates Overshield recharge delay and boosts shield bubble durability.',
    exclusive: false,
    ogReason: null,
    iconTemplateId: 'AthenaGlider:Umbrella_BubblePuff',
    iconUrl: 'https://fortnite.gg/img/items/23688/icon.png',
  },
  {
    id: 'sprite_zero_point',
    name: 'Zero Point Sprite',
    chapter: 'Ch7',
    seasonLabel: 'Ch7 S4 • Override',
    rarity: 'Mythic',
    variants: ['Base', 'Galaxy', 'Infinite'],
    ability: 'Creates Zero Point blink dashes and charges instant rift-to-go cooldowns.',
    exclusive: true,
    ogReason: 'ZERO POINT MYTHIC',
    iconTemplateId: 'AthenaItemWrap:Wrap_PixiePartsLava',
    iconUrl: 'https://fortnite.gg/img/items/23296/icon.png',
  },
  {
    id: 'sprite_klombo',
    name: 'Klombo Sprite',
    chapter: 'Ch7',
    seasonLabel: 'Ch7 S3 • Runners',
    rarity: 'Epic',
    variants: ['Base', 'Klomberry', 'Gold'],
    ability: 'Launches gentle vacuum bursts picking up ammo & shields within 10 meters.',
    exclusive: false,
    ogReason: null,
    iconTemplateId: 'AthenaDance:EID_SpriteSender',
    iconUrl: 'https://fortnite.gg/img/items/23851/icon.png',
  },
  {
    id: 'sprite_lootin_llama',
    name: "Lootin' Llama Sprite",
    chapter: 'Ch7',
    seasonLabel: 'Ch7 • Treasure Hunters',
    rarity: 'Legendary',
    variants: ['Base', 'Gold', 'Fortune'],
    ability: 'Highlights Supply Drops, Llamas, and high-tier Strongbox caches nearby.',
    exclusive: true,
    ogReason: 'TREASURE HUNTERS',
    iconTemplateId: 'AthenaBackpack:Backpack_TinyStash',
    iconUrl: 'https://fortnite.gg/img/items/25009/icon.png',
  },
  {
    id: 'sprite_plundarrgh',
    name: 'Plundarrgh',
    chapter: 'Ch7',
    seasonLabel: 'Ch7 • Treasure Hunters',
    rarity: 'Legendary',
    variants: ['Base', 'Silver', 'Scorchin'],
    ability: 'Pirate Treasure Sprite unlocking Silver (18) and Scorchin (35) Mastery Strongbox tiers.',
    exclusive: true,
    ogReason: 'MINI-SEASON EXCLUSIVE',
    iconTemplateId: 'AthenaBackpack:Backpack_TinyStash',
    iconUrl: 'https://fortnite.gg/img/items/25009/icon.png',
  },
  {
    id: 'sprite_sir_oscar',
    name: 'Sir Oscar the Second',
    chapter: 'Ch7',
    seasonLabel: 'Ch7 S3–S4',
    rarity: 'Epic',
    variants: ['Base', 'Gold'],
    ability: 'Regal feline Sprite boosting shotgun draw speed and close-quarters swagger.',
    exclusive: false,
    ogReason: null,
    iconTemplateId: 'AthenaEmoji:Emoticon_PixieParts',
    iconUrl: 'https://fortnite.gg/img/items/23215/icon.png',
  },
  {
    id: 'sprite_one_wish_willow',
    name: 'One Wish Willow',
    chapter: 'Ch7',
    seasonLabel: 'Ch7 • Fortnitemares',
    rarity: 'Legendary',
    variants: ['Base', 'Spectral', 'Cursed'],
    ability: 'Haunted companion Sprite granting siphon bursts inside haunted POIs.',
    exclusive: true,
    ogReason: 'SEASONAL EXCLUSIVE',
    iconTemplateId: 'AthenaSpray:Spray_FunkyFeather3',
    iconUrl: 'https://fortnite.gg/img/items/23886/icon.png',
  },
  {
    id: 'sprite_sonic',
    name: 'Sonic Sprite',
    chapter: 'Ch7',
    seasonLabel: 'Ch7 S4 • Override',
    rarity: 'Epic',
    variants: ['Base', 'Ring Gold', 'Super'],
    ability: 'Hyper-speed crossover Sprite boosting tactical sprint efficiency.',
    exclusive: false,
    ogReason: null,
    iconTemplateId: 'AthenaSpray:Spray_SaltyBrim2',
    iconUrl: 'https://fortnite.gg/img/items/24131/icon.png',
  },
  {
    id: 'sprite_birthday',
    name: '9th Birthday Sprite',
    chapter: 'Ch7',
    seasonLabel: 'Ch7 S4 • FNBD',
    rarity: 'Rare',
    variants: ['Base', 'Birthday Frosting'],
    ability: 'Anniversary celebration Sprite unlocked during the 9th Fortnite Birthday quests.',
    exclusive: true,
    ogReason: '9TH BIRTHDAY EXCLUSIVE',
    iconTemplateId: 'AthenaSpray:Spray_S42_FNBD',
    iconUrl: 'https://fortnite.gg/img/items/24486/icon.png',
  },
  {
    id: 'sprite_steppers',
    name: 'Sprite Steppers',
    chapter: 'Ch7',
    seasonLabel: 'Ch7 S4 • Override',
    rarity: 'Epic',
    variants: ['Base', 'Cloud Glow'],
    ability: 'Reactive Sprite footwear leaving soft elemental shimmer footsteps.',
    exclusive: false,
    ogReason: null,
    iconTemplateId: 'CosmeticShoes:Shoes_PlushPlane',
    iconUrl: 'https://fortnite.gg/img/items/24327/icon.png',
  },
  {
    id: 'sprite_mastery_pod',
    name: 'Sprite Mastery Pod',
    chapter: 'Ch7',
    seasonLabel: 'Ch7 S3 • Runners BP',
    rarity: 'Rare',
    variants: ['Base', 'Holofoil', 'Lv.5 Display'],
    ability: 'Displays any Sprite you reached Mastery Level 5 with inside a containment pod.',
    exclusive: true,
    ogReason: 'CH7 S3 BATTLE PASS',
    iconTemplateId: 'AthenaBackpack:Backpack_ColdTrophy',
    iconUrl: 'https://fortnite.gg/img/items/23133/icon.png',
  },
  {
    id: 'sprite_strongbox',
    name: 'Sprite Mastery Strongbox',
    chapter: 'Ch7',
    seasonLabel: 'Ch7 • Treasure Hunters',
    rarity: 'Rare',
    variants: ['7 Masteries', 'Silver (18)', "Scorchin' (35)"],
    ability: 'Progressive chest back bling flexing extracted Level 5 Sprite Masteries.',
    exclusive: true,
    ogReason: 'TREASURE HUNTERS',
    iconTemplateId: 'AthenaBackpack:Backpack_TinyStash',
    iconUrl: 'https://fortnite.gg/img/items/25009/icon.png',
  },
  {
    id: 'sprite_throne',
    name: 'Sprite Throne',
    chapter: 'Ch8',
    seasonLabel: 'Ch8 S1 • Current',
    rarity: 'Rare',
    variants: ['Base', 'Royal Gold', 'Holofoil'],
    ability: 'Chapter 8 throne carrier showcasing active Keeper & Elemental Sprites.',
    exclusive: false,
    ogReason: null,
    iconTemplateId: 'AthenaBackpack:Backpack_PrizedJewel',
    iconUrl: 'https://fortnite.gg/img/items/25389/icon.png',
  },
  {
    id: 'sprite_scanbox',
    name: 'Sprite Scanbox',
    chapter: 'Ch8',
    seasonLabel: 'Ch8 S1 • Current',
    rarity: 'Rare',
    variants: ['Base', 'Keeper Mode', 'Radar'],
    ability: 'Chapter 8 holographic scanner housing and tracking field-extracted Sprites.',
    exclusive: false,
    ogReason: null,
    iconTemplateId: 'AthenaBackpack:Backpack_SproutKeep',
    iconUrl: 'https://fortnite.gg/img/items/25391/icon.png',
  },
  {
    id: 'sprite_keeper',
    name: 'The Sprite Keeper & Heart',
    chapter: 'Ch8',
    seasonLabel: 'Ch8 S1 • Current',
    rarity: 'Epic',
    variants: ['Base', 'Overcharged'],
    ability: 'Chapter 8 Sprint & Rescue Sprite squad synergy set ("Lil\' Sprite-bulance").',
    exclusive: false,
    ogReason: null,
    iconTemplateId: 'AthenaDance:EID_SproutKeep',
    iconUrl: 'https://fortnite.gg/img/items/25432/icon.png',
  },
];

export function getChapterSpritesCatalog(
  spriteProgress: Record<string, 'uncollected' | 'collected' | 'fully_mastered'> = {},
  progressionMode: 'unlock_all' | 'progression' = 'unlock_all',
): Array<
  ChapterSpriteDefinition & {
    status: 'uncollected' | 'collected' | 'fully_mastered';
  }
> {
  const idx = metaIndexMem;
  return CH6_8_SPRITES_ROSTER.map((sprite) => {
    const bare = sprite.iconTemplateId.includes(':')
      ? sprite.iconTemplateId.split(':')[1].toLowerCase()
      : sprite.iconTemplateId.toLowerCase();
    const matched = idx?.itemsById?.[bare];
    const resolvedIcon =
      (matched?.iconUrl && /\.png(\?|$)/i.test(matched.iconUrl) ? matched.iconUrl : null) ||
      sprite.iconUrl;
    const status: 'uncollected' | 'collected' | 'fully_mastered' =
      progressionMode === 'unlock_all'
        ? 'fully_mastered'
        : spriteProgress[sprite.id] || 'uncollected';
    return {
      ...sprite,
      iconUrl: resolvedIcon,
      status,
    };
  });
}

export interface CatalogQueryOptions {
  category?: LockerCategoryFilter;
  season?: string;
  search?: string;
  exclusivesOnly?: boolean;
  favoritesOnly?: boolean;
  archivedMode?: 'all' | 'exclude' | 'only';
  sort?: LockerSortMode;
  page?: number;
  limit?: number;
}

export async function queryCosmeticCatalog(opts: CatalogQueryOptions = {}): Promise<{
  items: CosmeticMetadata[];
  totalFiltered: number;
  page: number;
  limit: number;
  totalPages: number;
  categoryCounts: CosmeticCategoryCounts;
  cacheStats: ReturnType<typeof getCosmeticCacheStats>;
}> {
  const index = await getCosmeticIndex(false);
  const vault = getVault();
  const favSet = getVaultFavoriteSet(vault, 'both');
  const archSet = getVaultArchivedSet(vault, 'both');
  const category = opts.category || 'all';
  const season = normalizeSeasonFilter(opts.season);
  const search = (opts.search || '').trim().toLowerCase();
  const exclusivesOnly = Boolean(opts.exclusivesOnly || category === 'exclusives');
  const favoritesOnly = Boolean(opts.favoritesOnly);
  const archivedMode = opts.archivedMode || 'all';
  const sortMode: LockerSortMode = opts.sort || 'rarity';
  const limit = Math.max(1, Math.min(120, Number(opts.limit) || 48));
  const requestedPage = Math.max(1, Number(opts.page) || 1);

  const released = Object.values(index.itemsById || {}).filter(
    (m) => m.isReleased && !isPhPlaceholderEntry(m),
  );

  const filtered = released.filter((m) => {
    const tidLower = m.templateId.toLowerCase();
    const isFav = favSet.has(tidLower);
    const isArch = archSet.has(tidLower);
    if (favoritesOnly && !isFav) return false;
    if (archivedMode === 'only' && !isArch) return false;
    if (archivedMode === 'exclude' && isArch) return false;
    if (exclusivesOnly && !m.exclusive) return false;
    if (!matchesSeasonFilter(m, season)) return false;
    if (category !== 'all' && category !== 'exclusives') {
      switch (category) {
        case 'outfits':
          if (m.category !== 'Outfits') return false;
          break;
        case 'back_blings':
          if (m.category !== 'Back Blings') return false;
          break;
        case 'pickaxes':
          if (m.category !== 'Pickaxes') return false;
          break;
        case 'gliders':
          if (m.category !== 'Gliders') return false;
          break;
        case 'contrails':
          if (m.category !== 'Contrails') return false;
          break;
        case 'emotes':
          if (m.category !== 'Emotes') return false;
          break;
        case 'sprays':
          if (m.category !== 'Sprays') return false;
          break;
        case 'emoticons':
          if (m.category !== 'Emoticons') return false;
          break;
        case 'toys':
          if (m.category !== 'Toys') return false;
          break;
        case 'wraps':
          if (m.category !== 'Wraps') return false;
          break;
        case 'kicks':
          if (m.category !== 'Kicks') return false;
          break;
        case 'sidekicks':
          if (m.category !== 'Sidekicks') return false;
          break;
        case 'vehicles':
          if (m.category !== 'Vehicles') return false;
          break;
        case 'instruments':
          if (m.category !== 'Instruments') return false;
          break;
        case 'auras':
          if (m.category !== 'Auras') return false;
          break;
        case 'jam_tracks':
          if (m.category !== 'Jam Tracks') return false;
          break;
        case 'lego':
          if (m.category !== 'LEGO') return false;
          break;
        case 'fall_guys':
          if (m.category !== 'Fall Guys') return false;
          break;
        case 'sprites':
          if (!isSpriteRelatedCosmetic(m)) return false;
          break;
        case 'music_packs':
          if (m.category !== 'Music Packs') return false;
          break;
        case 'loading_screens':
          if (m.category !== 'Loading Screens') return false;
          break;
        case 'banners':
          if (m.category !== 'Banners') return false;
          break;
        case 'extras':
          if (
            m.category !== 'Extras' &&
            m.category !== 'Contrails' &&
            m.category !== 'Sprays' &&
            m.category !== 'Emoticons' &&
            m.category !== 'Toys' &&
            m.category !== 'Music Packs' &&
            m.category !== 'Loading Screens' &&
            m.category !== 'Banners'
          ) {
            return false;
          }
          break;
      }
    }
    if (search) {
      const hay = `${m.name} ${m.id} ${m.templateId} ${m.category} ${m.ogReason || ''} ${m.series || ''}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (sortMode === 'price') {
      const diff = b.priceVbucks - a.priceVbucks;
      return diff !== 0 ? diff : a.name.localeCompare(b.name);
    }
    if (sortMode === 'season') {
      const diff = b.seasonNum - a.seasonNum;
      return diff !== 0 ? diff : a.name.localeCompare(b.name);
    }
    if (sortMode === 'alphabetical') {
      return a.name.localeCompare(b.name);
    }
    const rankA = a.exclusive ? -1 : (RARITY_PALETTE[a.rarity]?.rank ?? 30);
    const rankB = b.exclusive ? -1 : (RARITY_PALETTE[b.rarity]?.rank ?? 30);
    if (rankA !== rankB) return rankA - rankB;
    return a.name.localeCompare(b.name);
  });

  const totalFiltered = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / limit));
  const page = Math.min(requestedPage, totalPages);
  const start = (page - 1) * limit;
  const items = filtered.slice(start, start + limit);
  const cacheStats = getCosmeticCacheStats();

  return {
    items,
    totalFiltered,
    page,
    limit,
    totalPages,
    categoryCounts: cacheStats.byCategory,
    cacheStats,
  };
}

export function getCommonCoreBannerItems(
  index?: CompactMetaIndex,
): Record<string, { templateId: string; attributes: Record<string, unknown>; quantity: number }> {
  const sourceIndex = index || metaIndexMem;
  const bannerIds: string[] = [];
  if (sourceIndex?.itemsById) {
    for (const meta of Object.values(sourceIndex.itemsById)) {
      if (meta.category === 'Banners' && !isPhPlaceholderEntry(meta)) {
        bannerIds.push(meta.id);
      }
    }
  } else if (fs.existsSync(META_CACHE_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(META_CACHE_FILE, 'utf8')) as CompactMetaIndex;
      for (const meta of Object.values(parsed.itemsById || {})) {
        if (meta.category === 'Banners' && !isPhPlaceholderEntry(meta)) {
          bannerIds.push(meta.id);
        }
      }
    } catch {
      // Fallback to GUARANTEED_BANNER_IDS only
    }
  }
  return buildBannerProfileItems(bannerIds);
}

const BANNER_ALLOWED_HOSTS = new Set(['fortnite.gg', 'fortnite-api.com']);

export function resolveBannerIconCandidates(
  rawBannerId: string,
  index: CompactMetaIndex,
): string[] {
  const clean = String(rawBannerId || '')
    .replace(/^HomebaseBannerIcon:/i, '')
    .replace(/^BannerToken:/i, '')
    .replace(/[^a-zA-Z0-9_.-]/g, '');
  if (!clean) return [];
  const lower = clean.toLowerCase();
  const candidates: string[] = [];

  const matched =
    index.itemsById[clean] ||
    index.itemsById[lower] ||
    Object.values(index.itemsById).find(
      (m) => m.category === 'Banners' && normalizeBareId(m.id) === lower,
    );

  const pushIfAllowed = (u: string | null | undefined) => {
    if (!u) return;
    try {
      const parsed = new URL(u);
      if (parsed.protocol === 'https:' && BANNER_ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())) {
        if (!candidates.includes(parsed.toString())) candidates.push(parsed.toString());
      }
    } catch {
      // ignore invalid URL
    }
  };

  if (matched) {
    pushIfAllowed(matched.iconUrl);
    pushIfAllowed(matched.fallbackIconUrl);
  }

  const guaranteed = GUARANTEED_BANNER_IDS.find((g) => normalizeBareId(g.id) === lower);
  if (matched || guaranteed) {
    const encoded = encodeURIComponent(lower);
    pushIfAllowed(`https://fortnite-api.com/images/banners/${encoded}/icon.png`);
    pushIfAllowed(`https://fortnite-api.com/images/banners/${encoded}/smallicon.png`);
  }

  return candidates;
}

export interface GoldenCatalogItem extends CosmeticMetadata {
  acquisition: AcquisitionInfo;
  sourceStatus: CosmeticSourceStatus;
  variants: CosmeticVariantChannel[];
  variantTokens: string[];
  unlockedVariants: number;
  totalVariants: number;
  profileSource: 'athena' | 'athena + common_core';
  isFavorite: boolean;
  isArchived: boolean;
  isGuaranteedBanner?: boolean;
}

export interface GoldenSummaryCounts {
  totalUnlocked: number;
  ogAndExclusives: number;
  rareBanners: number;
  battlePass: number;
  promoHardware: number;
  stwFounders: number;
  competitiveRanked: number;
  itemShop: number;
  crew: number;
  freeEvents: number;
  unreleasedInFiles: number;
  totalBanners: number;
}

export interface GoldenCatalogQueryOptions extends CatalogQueryOptions {
  acquisition?: AcquisitionMethodId | 'all';
  includeUnreleased?: boolean;
}

interface GoldenProfileItemLike {
  templateId?: string | null;
  attributes?: { variants?: unknown } | null;
}

let goldenProfileItemsCache: { signature: string; items: Record<string, GoldenProfileItemLike> } | null = null;

function getGoldenProfileItems(index: any): Record<string, GoldenProfileItemLike> {
  const vault = getVault() as any;
  const trackedFiles = [
    path.resolve('ProjectR_Data', 'portal_vault.json'),
    path.resolve('public', 'devsite', 'fngg-locker.json'),
    path.resolve('data', 'fngg_unreleased.json'),
    path.resolve('data', 'competitive_variants.json'),
    path.resolve('ProjectR_Data', 'device_auth_accounts.enc.json'),
    path.resolve('data', 'cache', 'fngg_items.json'),
  ];
  const fileSig = trackedFiles
    .map((file) => {
      try {
        const stat = fs.statSync(file);
        return `${file}:${stat.mtimeMs}:${stat.size}`;
      } catch {
        return `${file}:missing`;
      }
    })
    .join('|');
  const signature = `${fileSig}|${JSON.stringify({
    updatedAt: vault.updatedAt,
    grantUnreleasedAssets: vault.grantUnreleasedAssets,
    progressionMode: vault.progressionMode,
    grantedCount: Array.isArray(vault.grantedItems) ? vault.grantedItems.length : 0,
  })}`;
  if (goldenProfileItemsCache && goldenProfileItemsCache.signature === signature) {
    return goldenProfileItemsCache.items;
  }
  const built = buildVaultAthenaProfile(index);
  const profile = built.profile as any;
  const items = (profile?.profileChanges?.[0]?.profile?.items ?? {}) as Record<string, GoldenProfileItemLike>;
  goldenProfileItemsCache = { signature, items };
  return items;
}

export async function queryGoldenLockerCatalog(opts: GoldenCatalogQueryOptions = {}): Promise<{
  items: GoldenCatalogItem[];
  totalFiltered: number;
  page: number;
  limit: number;
  totalPages: number;
  summaryCounts: GoldenSummaryCounts;
  acquisitionCounts: Record<AcquisitionMethodId, number>;
  acquisitionMeta: typeof ACQUISITION_METHOD_META;
  categoryCounts: Record<string, number>;
  bannerColors: BannerColorDef[];
  selectedBannerIcon: string;
  selectedBannerColor: string;
  grantUnreleasedAssets: boolean;
  buildVersion: string;
}> {
  const index = await getCosmeticIndex(false);
  const vault = getVault();
  const favSet = getVaultFavoriteSet(vault, 'both');
  const archSet = getVaultArchivedSet(vault, 'both');
  const includeUnreleased =
    opts.includeUnreleased !== undefined
      ? Boolean(opts.includeUnreleased)
      : Boolean(vault.grantUnreleasedAssets);
  const category = opts.category || 'all';
  const acquisitionFilter = opts.acquisition || 'all';
  const season = normalizeSeasonFilter(opts.season);
  const search = (opts.search || '').trim().toLowerCase();
  const sortMode: LockerSortMode = opts.sort || 'rarity';
  const limit = Math.max(1, Math.min(120, Number(opts.limit) || 48));
  const requestedPage = Math.max(1, Number(opts.page) || 1);

  const unreleasedSet = getUnreleasedInFilesSet();
  const profileItems = getGoldenProfileItems(index);
  const profileByKey = new Map<string, GoldenProfileItemLike>();
  const profileByBare = new Map<string, GoldenProfileItemLike>();
  for (const [key, item] of Object.entries(profileItems)) {
    profileByKey.set(key.toLowerCase(), item);
    profileByBare.set(normalizeBareId(key), item);
  }
  const findProfileItem = (meta: CosmeticMetadata): GoldenProfileItemLike | null => {
    const bare = normalizeBareId(meta.id);
    return (
      profileByKey.get(String(meta.templateId || '').toLowerCase()) ||
      profileByKey.get(`${String(meta.backendType || '').toLowerCase()}:${bare}`) ||
      profileByBare.get(bare) ||
      null
    );
  };

  const enrichedAll: GoldenCatalogItem[] = [];
  const unreleasedMetas: CosmeticMetadata[] = [];
  const seenBare = new Set<string>();
  let unreleasedInFilesCount = 0;

  const enrichEntry = (
    meta: CosmeticMetadata,
    profileItem: GoldenProfileItemLike | null = null,
    isGuaranteedBanner = false,
  ): GoldenCatalogItem => {
    const acq = classifyAcquisition({
      id: meta.id,
      templateId: meta.templateId,
      name: meta.name,
      category: meta.category,
      backendType: meta.backendType,
      seasonNum: meta.seasonNum,
      priceVbucks: meta.priceVbucks,
      isReleased: meta.isReleased && !unreleasedSet.has(normalizeBareId(meta.id)),
      exclusive: meta.exclusive,
      ogReason: meta.ogReason,
      series: meta.series,
      shopDays: meta.shopDays,
      lastShopDate: meta.lastShopDate,
    });
    const varRes = resolveCosmeticVariantsAndTokens(meta.id, meta.name, meta.styleCount);
    const tidLower = meta.templateId.toLowerCase();
    const isBanner = meta.category === 'Banners' || meta.backendType === 'BannerToken';
    const rawVariants = profileItem?.attributes?.variants;
    const profileVariants = Array.isArray(rawVariants)
      ? (rawVariants as CosmeticVariantChannel[]).filter(
          (v) => v && typeof v.channel === 'string' && Array.isArray(v.owned),
        )
      : [];
    let unlockedVariants = varRes.unlockedCount;
    if (profileVariants.length > 0) {
      const maxOwned = Math.max(...profileVariants.map((v) => new Set(v.owned).size));
      unlockedVariants = Math.min(varRes.totalCount, Math.max(1, maxOwned));
    }
    const variantTokens = varRes.variantTokens.filter((tok) => profileByKey.has(tok.toLowerCase()));
    return {
      ...meta,
      iconUrl: isBanner ? `/api/locker/banner-icon/${encodeURIComponent(meta.id)}` : meta.iconUrl,
      fallbackIconUrl: isBanner ? (meta.iconUrl || meta.fallbackIconUrl) : meta.fallbackIconUrl,
      acquisition: acq,
      sourceStatus: acq.sourceStatus,
      variants: profileVariants.length > 0 ? profileVariants : varRes.variants,
      variantTokens,
      unlockedVariants,
      totalVariants: varRes.totalCount,
      profileSource: isBanner ? 'athena + common_core' : 'athena',
      isFavorite: favSet.has(tidLower),
      isArchived: archSet.has(tidLower),
      isGuaranteedBanner,
    };
  };

  const allMetas = Object.values(index.itemsById || {}) as CosmeticMetadata[];
  for (const meta of allMetas) {
    if (isPhPlaceholderEntry(meta)) continue;
    const bare = normalizeBareId(meta.id);
    const metaUnreleased = isUnreleasedInFiles(bare) || meta.isReleased === false;
    if (metaUnreleased) unreleasedInFilesCount += 1;
    const profileItem = findProfileItem(meta);
    if (!profileItem) {
      if (metaUnreleased) unreleasedMetas.push(meta);
      continue;
    }
    if (seenBare.has(bare)) continue;
    seenBare.add(bare);
    enrichedAll.push(enrichEntry(meta, profileItem, false));
  }

  // Guaranteed banner icons that are in the profile but absent from metadata
  for (const gb of GUARANTEED_BANNER_IDS) {
    const bare = normalizeBareId(gb.id);
    if (seenBare.has(bare)) continue;
    const profileItem = profileByKey.get(`homebasebannericon:${bare}`) || profileByBare.get(bare);
    if (!profileItem) continue;
    seenBare.add(bare);
    enrichedAll.push(
      enrichEntry(
        {
          id: gb.id,
          templateId: `HomebaseBannerIcon:${bare}`,
          name: gb.name,
          backendType: 'BannerToken',
          category: 'Banners',
          rarity: gb.method === 'og_season_1' || gb.method === 'exclusive_promo' ? 'legendary' : 'rare',
          series: gb.method === 'stw_founder' ? 'Save the World' : 'Legacy',
          iconUrl: null,
          fallbackIconUrl: `https://fortnite-api.com/images/banners/${encodeURIComponent(bare)}/icon.png`,
          seasonNum: gb.seasonNum,
          introductionText: formatSeasonLabel(gb.seasonNum),
          priceVbucks: 0,
          styleCount: 0,
          exclusive: gb.method === 'og_season_1' || gb.method === 'exclusive_promo',
          ogReason: gb.detail,
          isReleased: true,
        },
        profileItem,
        true,
      ),
    );
  }

  const acquisitionCounts: Record<AcquisitionMethodId, number> = {
    og_season_1: 0,
    exclusive_promo: 0,
    battle_pass: 0,
    stw_founder: 0,
    competitive_ranked: 0,
    item_shop: 0,
    crew: 0,
    free_event: 0,
    unreleased: 0,
  };
  const categoryCounts: Record<string, number> = { all: 0 };
  let rareBanners = 0;
  let totalBanners = 0;
  let totalUnlocked = 0;

  for (const item of enrichedAll) {
    const isUnreleased = item.sourceStatus === 'UNRELEASED_IN_FILES';
    if (isUnreleased && !includeUnreleased) continue;
    totalUnlocked += 1;
    categoryCounts.all += 1;
    categoryCounts[item.category] = (categoryCounts[item.category] || 0) + 1;
    acquisitionCounts[item.acquisition.id] += 1;
    if (item.category === 'Banners') {
      totalBanners += 1;
      if (
        item.acquisition.id === 'og_season_1' ||
        item.acquisition.id === 'exclusive_promo' ||
        item.acquisition.id === 'stw_founder' ||
        item.acquisition.id === 'competitive_ranked' ||
        item.isGuaranteedBanner
      ) {
        rareBanners += 1;
      }
    }
  }
  acquisitionCounts.unreleased = unreleasedInFilesCount;

  const summaryCounts: GoldenSummaryCounts = {
    totalUnlocked,
    ogAndExclusives: acquisitionCounts.og_season_1 + acquisitionCounts.exclusive_promo,
    rareBanners,
    battlePass: acquisitionCounts.battle_pass,
    promoHardware: acquisitionCounts.exclusive_promo,
    stwFounders: acquisitionCounts.stw_founder,
    competitiveRanked: acquisitionCounts.competitive_ranked,
    itemShop: acquisitionCounts.item_shop,
    crew: acquisitionCounts.crew,
    freeEvents: acquisitionCounts.free_event,
    unreleasedInFiles: unreleasedInFilesCount,
    totalBanners,
  };

  const listSource =
    acquisitionFilter === 'unreleased' && !includeUnreleased
      ? unreleasedMetas.map((meta) => enrichEntry(meta, null, false))
      : enrichedAll;
  const filtered = listSource.filter((m) => {
    const isUnreleased = m.sourceStatus === 'UNRELEASED_IN_FILES';
    if (isUnreleased && !includeUnreleased && acquisitionFilter !== 'unreleased') return false;
    if (acquisitionFilter !== 'all' && m.acquisition.id !== acquisitionFilter) return false;
    if (opts.exclusivesOnly && m.acquisition.id !== 'og_season_1' && m.acquisition.id !== 'exclusive_promo') {
      return false;
    }
    if (opts.favoritesOnly && !m.isFavorite) return false;
    if (opts.archivedMode === 'only' && !m.isArchived) return false;
    if (opts.archivedMode === 'exclude' && m.isArchived) return false;
    if (!matchesSeasonFilter(m, season)) return false;

    if (category !== 'all') {
      switch (category) {
        case 'exclusives':
          if (m.acquisition.id !== 'og_season_1' && m.acquisition.id !== 'exclusive_promo') return false;
          break;
        case 'outfits':
          if (m.category !== 'Outfits') return false;
          break;
        case 'back_blings':
          if (m.category !== 'Back Blings') return false;
          break;
        case 'pickaxes':
          if (m.category !== 'Pickaxes') return false;
          break;
        case 'gliders':
          if (m.category !== 'Gliders') return false;
          break;
        case 'contrails':
          if (m.category !== 'Contrails') return false;
          break;
        case 'emotes':
          if (m.category !== 'Emotes') return false;
          break;
        case 'sprays':
          if (m.category !== 'Sprays') return false;
          break;
        case 'emoticons':
          if (m.category !== 'Emoticons') return false;
          break;
        case 'toys':
          if (m.category !== 'Toys') return false;
          break;
        case 'wraps':
          if (m.category !== 'Wraps') return false;
          break;
        case 'kicks':
          if (m.category !== 'Kicks') return false;
          break;
        case 'sidekicks':
          if (m.category !== 'Sidekicks') return false;
          break;
        case 'vehicles':
          if (m.category !== 'Vehicles') return false;
          break;
        case 'instruments':
          if (m.category !== 'Instruments') return false;
          break;
        case 'jam_tracks':
          if (m.category !== 'Jam Tracks') return false;
          break;
        case 'lego':
          if (m.category !== 'LEGO') return false;
          break;
        case 'fall_guys':
          if (m.category !== 'Fall Guys') return false;
          break;
        case 'music_packs':
          if (m.category !== 'Music Packs') return false;
          break;
        case 'loading_screens':
          if (m.category !== 'Loading Screens') return false;
          break;
        case 'banners':
          if (m.category !== 'Banners') return false;
          break;
      }
    }

    if (search) {
      const hay = `${m.name} ${m.id} ${m.templateId} ${m.category} ${m.acquisition.label} ${m.acquisition.detail} ${m.ogReason || ''}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  const acqPriority: Record<AcquisitionMethodId, number> = {
    og_season_1: 0,
    exclusive_promo: 1,
    competitive_ranked: 2,
    stw_founder: 3,
    battle_pass: 4,
    crew: 5,
    unreleased: 6,
    free_event: 7,
    item_shop: 8,
  };

  filtered.sort((a, b) => {
    if (sortMode === 'price') {
      const diff = (b.priceVbucks || 0) - (a.priceVbucks || 0);
      return diff !== 0 ? diff : a.name.localeCompare(b.name);
    }
    if (sortMode === 'season') {
      const diff = a.seasonNum - b.seasonNum;
      return diff !== 0 ? diff : a.name.localeCompare(b.name);
    }
    if (sortMode === 'alphabetical') {
      return a.name.localeCompare(b.name);
    }
    // Default 'rarity' -> showcase OG & exclusives first, then rarity rank
    const pDiff = acqPriority[a.acquisition.id] - acqPriority[b.acquisition.id];
    if (pDiff !== 0) return pDiff;
    const rankA = RARITY_PALETTE[a.rarity]?.rank ?? 30;
    const rankB = RARITY_PALETTE[b.rarity]?.rank ?? 30;
    if (rankA !== rankB) return rankA - rankB;
    return a.name.localeCompare(b.name);
  });

  const totalFiltered = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / limit));
  const page = Math.min(requestedPage, totalPages);
  const start = (page - 1) * limit;

  return {
    items: filtered.slice(start, start + limit),
    totalFiltered,
    page,
    limit,
    totalPages,
    summaryCounts,
    acquisitionCounts,
    acquisitionMeta: ACQUISITION_METHOD_META,
    categoryCounts,
    bannerColors: HOMEBASE_BANNER_COLORS,
    selectedBannerIcon: vault.selectedBannerIcon || 'BRS1Level10',
    selectedBannerColor: vault.selectedBannerColor || 'DefaultColor17',
    grantUnreleasedAssets: Boolean(vault.grantUnreleasedAssets),
    buildVersion: vault.buildVersion || '44.10',
  };
}
