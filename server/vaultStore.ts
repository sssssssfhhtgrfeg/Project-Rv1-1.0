import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { StwCrossEraProfileSnapshot, StwPerkMode, StwTierMode } from './stwCrossEraMax.ts';
import { evaluatePurgeCandidate, getSafeFallbackForSlot } from './releasePurge.ts';
import { isPhPlaceholderEntry } from './phIconDetector.ts';
import { getMyLockerItemKeys, isInMyLocker } from './myLockerAllowlist.ts';
import { isBuiltInEmoteId } from './builtInEmotes.ts';
import { isExclusivityRemovedTemplate } from './exclusivityRules.ts';
import { findVaultPack, VAULT_PACK_XP_PER_LEVEL, type VaultPackDef } from '../src/lib/vaultPacks.ts';

export type SpriteMasteryStatus = 'uncollected' | 'collected' | 'fully_mastered';
export type SyncProfileScope = 'both' | 'offline' | 'online';
export type PortalSessionMode = 'offline_single_player' | 'online_multiplayer';

export interface CustomLockerPreset {
  id: string;
  name: string;
  scope: SyncProfileScope;
  loadout: EquippedLoadout;
  emotes?: string[];
  bannerIcon?: string;
  bannerColor?: string;
  isFavorite?: boolean;
  isArchived?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface LockerItem {
  templateId: string;
  name: string;
  category:
    | 'Outfit'
    | 'Back Bling'
    | 'Pickaxe'
    | 'Glider'
    | 'Emote'
    | 'Wrap'
    | 'Kicks'
    | 'Sidekick'
    | 'Vehicle'
    | 'Instrument'
    | 'Jam Track'
    | 'LEGO'
    | 'Fall Guys'
    | 'Sprite'
    | 'Other';
  rarity: 'Common' | 'Uncommon' | 'Rare' | 'Epic' | 'Legendary' | 'Icon' | 'Marvel' | 'Gaming';
  seasonAdded: string;
  grantedAt: string;
  iconUrl?: string;
}

export interface EquippedLoadout {
  character: string;
  backpack: string;
  pickaxe: string;
  glider: string;
  emote: string;
  wrap: string;
  shoes: string;
  vehicle: string;
  companion?: string;
  instrument?: string;
  jamTrack?: string;
  sprite?: string;
}

export interface ShopCatalogOffer {
  offerId: string;
  title: string;
  description: string;
  section: 'Featured' | 'Daily' | 'Curated Bundles';
  templateId: string;
  category: LockerItem['category'];
  rarity: LockerItem['rarity'];
  priceVbucks: number;
  iconUrl?: string;
}

export interface StwMission {
  zone: string;
  missionName: string;
  powerLevel: number;
  vbucksReward: number;
}

export interface PlayerCareerStats {
  wins: number;
  eliminations: number;
  matchesPlayed: number;
  stwMissionsCompleted: number;
  creativeMinutes: number;
}

export interface StwMaxProfileState {
  founderTier: string;
  powerLevel: number;
  fortStats: {
    fortitude: number;
    offense: number;
    resistance: number;
    tech: number;
    total: number;
  };
  researchLevel: number;
  venturesLevel: number;
  commanderLoadoutHero: string;
  survivorSquads: Array<{
    squadId: string;
    leadTemplateId: string;
    personality: string;
    membersCount: number;
    leadLevel: number;
  }>;
  moddedSandboxWeapons: Array<{
    templateId: string;
    name: string;
    powerLevel: number;
    perks: string[];
    elementMode: string;
    quantity: number;
  }>;
  inventoryResources: Record<string, number>;
  updatedAt: string;
}

export interface PortalVaultState {
  accountId: string;
  displayName: string;
  sessionMode: PortalSessionMode;
  injectGameserver?: boolean;
  buildFolder?: string;
  pakSourcePath?: string;
  buildVersion: string;
  progressionMode: 'unlock_all' | 'progression';
  vbucks: number;
  returnTickets: number;
  battlePassLevel: number;
  xp: number;
  solidGoldPeelyPercent: number;
  scratched8BallPercent: number;
  stwPowerLevel: number;
  stwTwinePeaksUnlocked: boolean;
  stwMaxProfile?: StwMaxProfileState;
  stwMaxApplied?: boolean;
  stwTierMode?: StwTierMode;
  stwPerkMode?: StwPerkMode;
  stwIncludeFounders?: boolean;
  stwCrossEraSnapshot?: StwCrossEraProfileSnapshot;
  targetDevice: string;
  lanHostIp: string;
  playlistId: string;
  botCount: number;
  launcherPendingAction: string | null;
  sessionActive: boolean;
  secondaryLauncherPendingAction: string | null;
  secondaryLauncherActive: boolean;
  disableMarks?: boolean;
  classicEmoteWheel?: boolean;
  victoryCrowns?: number;
  rankedRank?: string;
  bannerIcon?: string;
  bannerColor?: string;
  lastModifiedBy: string;
  updatedAt: string;
  athenaCreated?: string;
  commonCoreCreated?: string;
  stats: PlayerCareerStats;
  equipped: EquippedLoadout;
  spriteProgress?: Record<string, SpriteMasteryStatus>;
  grantedItems: LockerItem[];
  favoriteTemplateIds?: string[];
  archivedTemplateIds?: string[];
  offlineFavoriteTemplateIds?: string[];
  onlineFavoriteTemplateIds?: string[];
  offlineArchivedTemplateIds?: string[];
  onlineArchivedTemplateIds?: string[];
  customPresets?: CustomLockerPreset[];
  activePresetId?: string | null;
  grantUnreleasedAssets?: boolean;
  selectedBannerIcon?: string;
  selectedBannerColor?: string;
  linkedDiscord?: {
    userId: string;
    username: string;
    linkedAt: string;
    guildId?: string;
    guildName?: string;
    botClientId?: string;
  };
  shopRotationId: string;
  shopRotatedAt: string;
  shopRotationCounter?: number;
  shopSource?: 'live' | 'curated';
  shopLockoutUntil?: number;
  shopOffers: ShopCatalogOffer[];
}

const VAULT_DIR = path.resolve(process.cwd(), 'ProjectR_Data');
const VAULT_FILE = path.join(VAULT_DIR, 'portal_vault.json');
const ONLINE_VAULT_FILE = path.join(VAULT_DIR, 'portal_vault_online.json');
const PORTAL_MODE_FILE = path.join(VAULT_DIR, 'portal_mode.json');
const LEGACY_DEV_ACCOUNT_IDS = new Set(['ProjectR_Offline_Account', 'ProjectR_OfflineUser', 'ProjectRUser', 'carmiela']);
const LEGACY_DEV_DISPLAY_NAMES = new Set(['mcarmiela', '[epic] mcarmiela', '[epic] carmiela', 'carmiela', 'projectruser', 'projectr_dev', 'projectr_offlineuser']);

export function normalizePortalMode(raw: unknown): PortalSessionMode {
  return String(raw || '').trim().toLowerCase().includes('online')
    ? 'online_multiplayer'
    : 'offline_single_player';
}

function vaultFileForMode(mode: PortalSessionMode): string {
  return mode === 'online_multiplayer' ? ONLINE_VAULT_FILE : VAULT_FILE;
}

export function getPortalMode(): PortalSessionMode {
  if (activePortalMode) return activePortalMode;
  try {
    if (fs.existsSync(PORTAL_MODE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(PORTAL_MODE_FILE, 'utf8')) as { mode?: unknown };
      activePortalMode = normalizePortalMode(parsed.mode);
      return activePortalMode;
    }
  } catch {
    // Default to offline workspace.
  }
  activePortalMode = 'offline_single_player';
  return activePortalMode;
}

function generateFreshIdentity(mode: PortalSessionMode): { accountId: string; displayName: string } {
  const hex = crypto.randomBytes(4).toString('hex').toUpperCase();
  const prefix = mode === 'online_multiplayer' ? 'Online' : 'Offline';
  return {
    accountId: `ProjectR_${prefix}_${hex}`,
    displayName: `Player_${hex.slice(0, 4)}`,
  };
}

export function resolveVaultPath(requestedName: string): string {
  if (
    !requestedName ||
    path.isAbsolute(requestedName) ||
    /^[a-zA-Z]:[\\/]/.test(requestedName) ||
    requestedName.startsWith('\\\\') ||
    requestedName.includes('\0')
  ) {
    throw new Error('Invalid vault path.');
  }
  const segments = requestedName.split(/[\\/]+/);
  if (segments.includes('..')) throw new Error('Invalid vault path.');
  const normalizedName = segments[0] === 'ProjectR_Data'
    ? segments.slice(1).join(path.sep)
    : requestedName;
  const resolved = fs.realpathSync(path.resolve(VAULT_DIR, normalizedName));
  const base = fs.realpathSync(VAULT_DIR);
  const relative = path.relative(base, resolved);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error('Invalid vault path.');
  }
  return resolved;
}

export const STW_MISSIONS: StwMission[] = [
  { zone: 'Stonewood', missionName: 'Fight the Storm (PL 5)', powerLevel: 5, vbucksReward: 50 },
  { zone: 'Plankerton', missionName: 'Ride the Lightning (PL 34)', powerLevel: 34, vbucksReward: 75 },
  { zone: 'Canny Valley', missionName: 'Deliver the Bomb (PL 70)', powerLevel: 70, vbucksReward: 100 },
  { zone: 'Twine Peaks', missionName: 'Category 4 Storm (PL 145)', powerLevel: 145, vbucksReward: 200 },
  { zone: 'Twine Peaks', missionName: 'Mythic Storm King (PL 140)', powerLevel: 140, vbucksReward: 250 },
];

const STARTER_LOCKER_ITEMS: LockerItem[] = [
  {
    templateId: 'AthenaCharacter:CID_694_Athena_Commando_M_CatBurglar',
    name: 'Midas',
    category: 'Outfit',
    rarity: 'Legendary',
    seasonAdded: '12.00',
    grantedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    templateId: 'AthenaCharacter:CID_028_Athena_Commando_F',
    name: 'Renegade Raider',
    category: 'Outfit',
    rarity: 'Epic',
    seasonAdded: '1.8.0',
    grantedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    templateId: 'AthenaCharacter:CID_035_Athena_Commando_M_Medieval',
    name: 'Black Knight',
    category: 'Outfit',
    rarity: 'Legendary',
    seasonAdded: '2.00',
    grantedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    templateId: 'AthenaCharacter:CID_701_Athena_Commando_M_BananaAgent',
    name: 'Agent Peely',
    category: 'Outfit',
    rarity: 'Epic',
    seasonAdded: '12.00',
    grantedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    templateId: 'AthenaCharacter:CID_566_Athena_Commando_M_CrazyEight',
    name: '8-Ball vs Scratch',
    category: 'Outfit',
    rarity: 'Epic',
    seasonAdded: '11.00',
    grantedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    templateId: 'AthenaCharacter:CID_703_Athena_Commando_M_Cyclone',
    name: 'Travis Scott',
    category: 'Outfit',
    rarity: 'Icon',
    seasonAdded: '12.41',
    grantedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    templateId: 'AthenaCharacter:CID_397_Athena_Commando_F_TreasureHunterFashion',
    name: 'Aura',
    category: 'Outfit',
    rarity: 'Uncommon',
    seasonAdded: '8.51',
    grantedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    templateId: 'AthenaBackpack:BID_004_BlackKnight',
    name: 'Black Shield',
    category: 'Back Bling',
    rarity: 'Legendary',
    seasonAdded: '2.00',
    grantedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    templateId: 'AthenaPickaxe:Pickaxe_Lockjaw',
    name: "Raider's Revenge",
    category: 'Pickaxe',
    rarity: 'Epic',
    seasonAdded: '1.8.0',
    grantedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    templateId: 'AthenaPickaxe:HalloweenScythe',
    name: 'Reaper Scythe',
    category: 'Pickaxe',
    rarity: 'Rare',
    seasonAdded: '1.8.0',
    grantedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    templateId: 'AthenaGlider:Glider_Warthog',
    name: 'Mako',
    category: 'Glider',
    rarity: 'Rare',
    seasonAdded: '1.8.0',
    grantedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    templateId: 'AthenaDance:EID_TakeTheL',
    name: 'Take The L',
    category: 'Emote',
    rarity: 'Rare',
    seasonAdded: '3.50',
    grantedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    templateId: 'AthenaItemWrap:Wrap_201_CatBurglar',
    name: 'Midas Memory',
    category: 'Wrap',
    rarity: 'Rare',
    seasonAdded: '12.00',
    grantedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    templateId: 'CosmeticShoes:Shoes_AtlasBrightAttire',
    name: 'Kicks',
    category: 'Kicks',
    rarity: 'Epic',
    seasonAdded: '31.40',
    grantedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    templateId: 'AthenaBackpack:BID_619_Turbo',
    name: 'Octane RL',
    category: 'Back Bling',
    rarity: 'Rare',
    seasonAdded: '28.00',
    grantedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    templateId: 'SparksGuitar:Sparks_AgarBelly_Guitar',
    name: 'The Jester Jammer',
    category: 'Instrument',
    rarity: 'Uncommon',
    seasonAdded: '28.00',
    grantedAt: '2026-01-01T00:00:00.000Z',
  },
];

const SHOP_POOL: Omit<ShopCatalogOffer, 'offerId'>[] = [
  {
    title: 'Renegade Raider',
    description: 'Season 1 Raider outfit.',
    section: 'Featured',
    templateId: 'AthenaCharacter:CID_028_Athena_Commando_F',
    category: 'Outfit',
    rarity: 'Epic',
    priceVbucks: 1200,
    iconUrl: 'https://fortnite.gg/img/items/899/icon.png',
  },
  {
    title: 'Aerial Assault Trooper',
    description: 'Original Chapter 1 Season 1 aviator.',
    section: 'Featured',
    templateId: 'AthenaCharacter:CID_017_Athena_Commando_M',
    category: 'Outfit',
    rarity: 'Rare',
    priceVbucks: 1200,
    iconUrl: 'https://fortnite.gg/img/items/910/icon.png',
  },
  {
    title: 'Skull Trooper',
    description: 'OG Fortnitemares reactive classic.',
    section: 'Featured',
    templateId: 'AthenaCharacter:CID_030_Athena_Commando_M_Halloween',
    category: 'Outfit',
    rarity: 'Epic',
    priceVbucks: 1500,
    iconUrl: 'https://fortnite.gg/img/items/897/icon.png',
  },
  {
    title: 'Ghoul Trooper',
    description: 'Classic Season 1 Fortnitemares survivor.',
    section: 'Featured',
    templateId: 'AthenaCharacter:CID_029_Athena_Commando_F_Halloween',
    category: 'Outfit',
    rarity: 'Epic',
    priceVbucks: 1500,
    iconUrl: 'https://fortnite.gg/img/items/898/icon.png',
  },
  {
    title: 'Travis Scott',
    description: 'Astronomical live event Icon Series outfit.',
    section: 'Curated Bundles',
    templateId: 'AthenaCharacter:CID_703_Athena_Commando_M_Cyclone',
    category: 'Outfit',
    rarity: 'Icon',
    priceVbucks: 1500,
    iconUrl: 'https://fortnite.gg/img/items/251/icon.png',
  },
  {
    title: 'Midas',
    description: 'Solid Gold Chapter 2 Season 2 mastermind.',
    section: 'Curated Bundles',
    templateId: 'AthenaCharacter:CID_694_Athena_Commando_M_CatBurglar',
    category: 'Outfit',
    rarity: 'Legendary',
    priceVbucks: 2000,
    iconUrl: 'https://fortnite.gg/img/items/261/icon.png',
  },
  {
    title: 'Spider-Man',
    description: 'Marvel crossover outfit.',
    section: 'Curated Bundles',
    templateId: 'AthenaCharacter:Character_FearlessFlightHero',
    category: 'Outfit',
    rarity: 'Marvel',
    priceVbucks: 1500,
    iconUrl: 'https://fortnite.gg/img/items/9656/icon.png',
  },
  {
    title: 'Master Chief',
    description: 'Gaming Legends UNSC Spartan.',
    section: 'Curated Bundles',
    templateId: 'AthenaCharacter:CID_971_Athena_Commando_M_Jupiter_S0Z6M',
    category: 'Outfit',
    rarity: 'Gaming',
    priceVbucks: 1500,
    iconUrl: 'https://fortnite.gg/img/items/3281/icon.png',
  },
  {
    title: 'Aura',
    description: 'Fan-favorite competitive outfit.',
    section: 'Featured',
    templateId: 'AthenaCharacter:CID_397_Athena_Commando_F_TreasureHunterFashion',
    category: 'Outfit',
    rarity: 'Uncommon',
    priceVbucks: 800,
    iconUrl: 'https://fortnite.gg/img/items/545/icon.png',
  },
  {
    title: 'Raven',
    description: 'Dark brooding Nevermore outfit.',
    section: 'Featured',
    templateId: 'AthenaCharacter:CID_102_Athena_Commando_M_Raven',
    category: 'Outfit',
    rarity: 'Legendary',
    priceVbucks: 2000,
    iconUrl: 'https://fortnite.gg/img/items/825/icon.png',
  },
  {
    title: 'Brite Bomber',
    description: 'Sunshine & Rainbows classic icon.',
    section: 'Featured',
    templateId: 'AthenaCharacter:CID_044_Athena_Commando_F_SciPop',
    category: 'Outfit',
    rarity: 'Rare',
    priceVbucks: 1200,
    iconUrl: 'https://fortnite.gg/img/items/883/icon.png',
  },
  {
    title: 'Drift',
    description: 'Chapter 1 Season 5 Worlds Collide outfit.',
    section: 'Curated Bundles',
    templateId: 'AthenaCharacter:CID_161_Athena_Commando_M_Drift',
    category: 'Outfit',
    rarity: 'Legendary',
    priceVbucks: 2000,
    iconUrl: 'https://fortnite.gg/img/items/766/icon.png',
  },
  {
    title: 'Black Knight',
    description: 'Chapter 1 Season 2 Fort Knights tier 70.',
    section: 'Curated Bundles',
    templateId: 'AthenaCharacter:CID_035_Athena_Commando_M_Medieval',
    category: 'Outfit',
    rarity: 'Legendary',
    priceVbucks: 2000,
    iconUrl: 'https://fortnite.gg/img/items/892/icon.png',
  },
  {
    title: 'Meowscles',
    description: 'Chapter 2 Season 2 swole agent.',
    section: 'Featured',
    templateId: 'AthenaCharacter:CID_693_Athena_Commando_M_BuffCat',
    category: 'Outfit',
    rarity: 'Epic',
    priceVbucks: 1500,
    iconUrl: 'https://fortnite.gg/img/items/260/icon.png',
  },
  {
    title: 'Rose Team Leader',
    description: 'Save the World Founder outfit.',
    section: 'Featured',
    templateId: 'AthenaCharacter:CID_096_Athena_Commando_F_Founder',
    category: 'Outfit',
    rarity: 'Legendary',
    priceVbucks: 2000,
    iconUrl: 'https://fortnite.gg/img/items/831/icon.png',
  },
  {
    title: 'Warpaint',
    description: 'Save the World Founder outfit.',
    section: 'Featured',
    templateId: 'AthenaCharacter:CID_095_Athena_Commando_M_Founder',
    category: 'Outfit',
    rarity: 'Legendary',
    priceVbucks: 2000,
    iconUrl: 'https://fortnite.gg/img/items/832/icon.png',
  },
  {
    title: 'Star Wand',
    description: 'Fan-favorite competitive harvesting tool.',
    section: 'Daily',
    templateId: 'AthenaPickaxe:Pickaxe_ID_179_StarWand',
    category: 'Pickaxe',
    rarity: 'Rare',
    priceVbucks: 800,
    iconUrl: 'https://fortnite.gg/img/items/2642/icon.png',
  },
  {
    title: 'Reaper',
    description: 'Chapter 1 spooky harvesting scythe.',
    section: 'Daily',
    templateId: 'AthenaPickaxe:HalloweenScythe',
    category: 'Pickaxe',
    rarity: 'Rare',
    priceVbucks: 800,
    iconUrl: 'https://fortnite.gg/img/items/2555/icon.png',
  },
  {
    title: "Raider's Revenge",
    description: 'Classic Season 1 spiked harvesting tool.',
    section: 'Daily',
    templateId: 'AthenaPickaxe:Pickaxe_Lockjaw',
    category: 'Pickaxe',
    rarity: 'Epic',
    priceVbucks: 1500,
    iconUrl: 'https://fortnite.gg/img/items/2550/icon.png',
  },
  {
    title: 'Get Griddy',
    description: 'Icon Series traversal emote.',
    section: 'Daily',
    templateId: 'AthenaDance:EID_Griddles',
    category: 'Emote',
    rarity: 'Icon',
    priceVbucks: 500,
    iconUrl: 'https://fortnite.gg/img/items/4674/icon.png',
  },
  {
    title: 'Take The L',
    description: 'Classic Season 3 emote.',
    section: 'Daily',
    templateId: 'AthenaDance:EID_TakeTheL',
    category: 'Emote',
    rarity: 'Rare',
    priceVbucks: 500,
    iconUrl: 'https://fortnite.gg/img/items/4032/icon.png',
  },
  {
    title: 'Midas Memory',
    description: 'Golden Ghost weapon wrap.',
    section: 'Daily',
    templateId: 'AthenaItemWrap:Wrap_201_CatBurglar',
    category: 'Wrap',
    rarity: 'Rare',
    priceVbucks: 500,
    iconUrl: 'https://fortnite.gg/img/items/3128/icon.png',
  },
  {
    title: 'Mako',
    description: 'Classic Season 1 shark glider.',
    section: 'Daily',
    templateId: 'AthenaGlider:Glider_Warthog',
    category: 'Glider',
    rarity: 'Rare',
    priceVbucks: 500,
    iconUrl: 'https://fortnite.gg/img/items/1379/icon.png',
  },
  {
    title: 'Octane RL',
    description: 'Rocket League crossover back bling.',
    section: 'Daily',
    templateId: 'AthenaBackpack:BID_619_Turbo',
    category: 'Back Bling',
    rarity: 'Rare',
    priceVbucks: 400,
    iconUrl: 'https://fortnite.gg/img/items/1941/icon.png',
  },
];

function fnv1aHash(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

export function buildShopRotation(seedOffset = 0, targetCount = 12): {
  shopRotationId: string;
  shopRotatedAt: string;
  shopRotationCounter: number;
  shopSource: 'curated';
  shopOffers: ShopCatalogOffer[];
} {
  const now = new Date();
  const utcDay = now.toISOString().slice(0, 10);
  const seedKey = `${utcDay}:r${seedOffset}`;
  const ranked = [...SHOP_POOL].sort(
    (a, b) => fnv1aHash(`${seedKey}:${a.templateId}`) - fnv1aHash(`${seedKey}:${b.templateId}`),
  );
  const count = Math.max(1, Math.min(targetCount, ranked.length));
  const seenTemplates = new Set<string>();
  const offers: ShopCatalogOffer[] = [];
  for (const item of ranked) {
    if (offers.length >= count) break;
    const key = canonicalizeTemplateId(item.templateId).toLowerCase();
    if (seenTemplates.has(key)) continue;
    seenTemplates.add(key);
    offers.push({
      ...item,
      offerId: `offer_${utcDay.replace(/-/g, '')}_${seedOffset}_${offers.length}`,
    });
  }
  return {
    shopRotationId: `rot_${utcDay.replace(/-/g, '')}_${seedOffset}_${fnv1aHash(seedKey).toString(36).slice(0, 5)}`,
    shopRotatedAt: now.toISOString(),
    shopRotationCounter: seedOffset,
    shopSource: 'curated',
    shopOffers: offers,
  };
}

export function canonicalizeTemplateId(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.includes(':')) return trimmed;
  const upper = trimmed.toUpperCase();
  if (upper.startsWith('CID_') || upper.startsWith('CHARACTER_')) return `AthenaCharacter:${trimmed}`;
  if (upper.startsWith('BID_') || upper.startsWith('BACKPACK_')) return `AthenaBackpack:${trimmed}`;
  if (upper.startsWith('COMPANION_')) return `CosmeticCompanion:${trimmed}`;
  if (upper.startsWith('PETID_')) return `AthenaPet:${trimmed}`;
  if (upper.startsWith('PICKAXE_')) return `AthenaPickaxe:${trimmed}`;
  if (upper.startsWith('GLIDER_') || upper.startsWith('UMBRELLA_')) return `AthenaGlider:${trimmed}`;
  if (upper.startsWith('EID_')) return `AthenaDance:${trimmed}`;
  if (upper.startsWith('WRAP_')) return `AthenaItemWrap:${trimmed}`;
  if (upper.startsWith('SHOES_')) return `CosmeticShoes:${trimmed}`;
  if (upper.startsWith('CARBODY_')) return `VehicleCosmetics_Body:${trimmed}`;
  if (upper.startsWith('WHEEL_')) return `VehicleCosmetics_Wheel:${trimmed}`;
  if (upper.startsWith('SPARKS_')) return `SparksGuitar:${trimmed}`;
  if (upper.startsWith('JAMTRACK_')) return `SparksSong:${trimmed}`;
  if (upper.startsWith('JIDO_')) return `JunoOutfitStyle:${trimmed}`;
  if (upper.startsWith('BEAN_')) return `BeanOutfit:${trimmed}`;
  return trimmed;
}

export function bareTemplateId(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  const idx = trimmed.indexOf(':');
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
}

export function isTemplateIdMatch(a: string, b: string): boolean {
  const left = a.trim().toLowerCase();
  const right = b.trim().toLowerCase();
  if (!left || !right) return false;
  if (left === right) return true;
  if (canonicalizeTemplateId(left).toLowerCase() === canonicalizeTemplateId(right).toLowerCase()) {
    return true;
  }
  if (!left.includes(':') || !right.includes(':')) {
    return bareTemplateId(left) === bareTemplateId(right);
  }
  return false;
}

export function findOwnedVaultItem(vault: PortalVaultState, templateId: string): LockerItem | undefined {
  return vault.grantedItems.find((existing) => isTemplateIdMatch(existing.templateId, templateId));
}

const UNRELEASED_VAULT_WORDS = new Set([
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
]);

/** True when a template id or name looks unreleased / TBD / placeholder / dev-only. */
export function looksUnreleasedTemplate(templateId: string, name?: string): boolean {
  for (const raw of [templateId, name]) {
    const text = String(raw || '').trim().toLowerCase();
    if (!text) continue;
    if (/(^|[^a-z])(tbd|tba|placeholder|unreleased|coming soon|scrapped|do not ship)([^a-z]|$)/.test(text)) {
      return true;
    }
    const words = text.split(/[^a-z0-9]+/).filter(Boolean);
    if (words.some((word) => UNRELEASED_VAULT_WORDS.has(word))) return true;
  }
  return false;
}

export function isVaultItemOwned(vault: PortalVaultState, templateId: string): boolean {
  if (!templateId.trim()) return false;
  if (looksUnreleasedTemplate(templateId)) return false;
  if (findOwnedVaultItem(vault, templateId)) return true;
  if (vault.progressionMode === 'unlock_all') {
    const lockerKeys = getMyLockerItemKeys();
    return !lockerKeys || isInMyLocker(lockerKeys, templateId);
  }
  return false;
}

function deduplicateLockerItems(items: LockerItem[]): LockerItem[] {
  const seen = new Set<string>();
  const result: LockerItem[] = [];
  for (const item of items) {
    const canon = canonicalizeTemplateId(item.templateId || '');
    const key = canon.toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push({ ...item, templateId: canon });
  }
  return result;
}

function deduplicateShopOffers(offers: ShopCatalogOffer[]): ShopCatalogOffer[] {
  const seen = new Set<string>();
  const result: ShopCatalogOffer[] = [];
  for (const offer of offers) {
    const key = canonicalizeTemplateId(offer.templateId || '').toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(offer);
  }
  return result;
}

export function inferCategoryFromTemplateId(templateId: string): LockerItem['category'] {
  const prefix = templateId.split(':')[0] || '';
  if (prefix === 'AthenaCharacter') return 'Outfit';
  if (prefix === 'AthenaBackpack') return 'Back Bling';
  if (prefix === 'CosmeticCompanion' || prefix === 'AthenaPet' || prefix === 'AthenaPetCarrier') {
    return 'Sidekick';
  }
  if (prefix === 'AthenaPickaxe') return 'Pickaxe';
  if (prefix === 'AthenaGlider') return 'Glider';
  if (prefix === 'AthenaDance') return 'Emote';
  if (prefix === 'AthenaItemWrap') return 'Wrap';
  if (prefix === 'CosmeticShoes') return 'Kicks';
  if (prefix.startsWith('VehicleCosmetics')) return 'Vehicle';
  if (prefix === 'SparksSong') return 'Jam Track';
  if (prefix.startsWith('Sparks')) return 'Instrument';
  if (prefix.startsWith('Juno')) return 'LEGO';
  if (prefix === 'BeanOutfit') return 'Fall Guys';
  return 'Other';
}

export function prettifyTemplateName(templateId: string): string {
  const raw = (templateId.split(':')[1] || templateId)
    .replace(/^CID_(\d+_)?(A_\d+_)?(Athena_Commando_[MF]_)*/i, '')
    .replace(/^BID_(\d+_)?/i, '')
    .replace(/^EID_/i, '')
    .replace(/^Pickaxe_(ID_\d+_)?/i, '')
    .replace(/^Glider_(ID_\d+_)?/i, '')
    .replace(/^Shoes_/i, '')
    .replace(/^Wrap_(\d+_)?/i, '')
    .replace(/_/g, ' ')
    .trim();
  return raw || templateId;
}

export function isOtBuildVersion(version: string): boolean {
  const cleaned = version.trim();
  const match = /^OT[-_ ]?([1-9]|1[0-5])(?:\.(\d{1,2}))?$/i.exec(cleaned);
  return match !== null;
}

export function isSupportedBuildVersion(version: string): boolean {
  const trimmed = version.trim();
  if (!trimmed) return false;
  if (isOtBuildVersion(trimmed)) return true;
  const cleaned = trimmed.replace(/^v/i, '');
  const parts = cleaned.split('.');
  const major = Number.parseInt(parts[0] || '', 10);
  const minor = Number.parseInt(parts[1] || '0', 10);
  if (Number.isNaN(major) || major < 0 || Number.isNaN(minor) || minor < 0 || minor > 99) {
    return false;
  }
  return major <= 44;
}

export function isPrivateLanIpv4(ip: string): boolean {
  const clean = ip.trim();
  if (clean === '127.0.0.1') return true;
  if (!/^(\d{1,3}\.){3}\d{1,3}$/.test(clean)) return false;
  const octets = clean.split('.').map((n) => Number.parseInt(n, 10));
  if (octets.some((o) => Number.isNaN(o) || o < 0 || o > 255)) return false;
  if (octets[0] === 10) return true;
  if (octets[0] === 192 && octets[1] === 168) return true;
  if (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) return true;
  return false;
}

const VALID_DEVICES = new Set([
  'windows_desktop',
  'gaming_laptop',
  'handheld_windows',
  'linux_desktop',
  'handheld_linux',
  'chromebook',
  'mac_apple',
  'xbox_dev_mode',
  'ps5_jailbroken',
  'switch2_party_bridge',
]);

export function normalizeDeviceId(raw: string): string | null {
  const v = raw.trim().toLowerCase();
  if (VALID_DEVICES.has(v)) return v;
  if (v === 'windows' || v === 'pc') return 'windows_desktop';
  if (v === 'laptop') return 'gaming_laptop';
  if (v === 'handheld') return 'handheld_windows';
  if (v === 'linux' || v === 'ubuntu' || v === 'fedora' || v === 'arch') return 'linux_desktop';
  if (v === 'steamos' || v === 'steamdeck' || v === 'steam_deck') return 'handheld_linux';
  if (v === 'chromebook' || v === 'chromeos' || v === 'crostini') return 'chromebook';
  if (v === 'mac' || v === 'macos') return 'mac_apple';
  if (v === 'xbox' || v === 'xbox_dev') return 'xbox_dev_mode';
  if (v === 'ps5') return 'ps5_jailbroken';
  if (v === 'switch' || v === 'switch2' || v === 'nintendo' || v === 'nintendo_switch' || v === 'switch_bridge') return 'switch2_party_bridge';
  return null;
}

export function applyUnlockAllMax(draft: PortalVaultState): void {
  draft.progressionMode = 'unlock_all';
  draft.vbucks = 250_000;
  draft.returnTickets = 3;
  draft.battlePassLevel = 1000;
  draft.xp = 80_000_000;
  draft.solidGoldPeelyPercent = 100;
  draft.scratched8BallPercent = 100;
  draft.stwPowerLevel = 145;
  draft.stwTwinePeaksUnlocked = true;
}

function createDefaultVault(mode: PortalSessionMode = 'offline_single_player'): PortalVaultState {
  const shop = buildShopRotation(0);
  const identity = generateFreshIdentity(mode);
  const online = mode === 'online_multiplayer';
  return {
    accountId: identity.accountId,
    displayName: identity.displayName,
    sessionMode: mode,
    injectGameserver: true,
    buildFolder: '',
    pakSourcePath: '',
    buildVersion: '44.10',
    progressionMode: 'unlock_all',
    vbucks: 250_000,
    returnTickets: 3,
    battlePassLevel: 1000,
    xp: 80_000_000,
    solidGoldPeelyPercent: 100,
    scratched8BallPercent: 100,
    stwPowerLevel: 145,
    stwTwinePeaksUnlocked: true,
    targetDevice: 'windows_desktop',
    lanHostIp: online ? '192.168.1.50' : '127.0.0.1',
    playlistId: 'Playlist_DefaultSolo',
    botCount: 99,
    launcherPendingAction: null,
    sessionActive: false,
    secondaryLauncherPendingAction: null,
    secondaryLauncherActive: false,
    disableMarks: false,
    classicEmoteWheel: false,
    victoryCrowns: 2840,
    rankedRank: 'Unreal #1',
    bannerIcon: 'HomebaseBannerIcon:OT11Banner',
    bannerColor: 'HomebaseBannerColor:DefaultColor17',
    lastModifiedBy: 'System',
    updatedAt: new Date().toISOString(),
    athenaCreated: '2017-09-12T00:00:00.000Z',
    commonCoreCreated: '2017-07-25T00:00:00.000Z',
    stats: {
      wins: 10640,
      eliminations: 163620,
      matchesPlayed: 37334,
      stwMissionsCompleted: 29,
      creativeMinutes: 240,
    },
    equipped: {
      character: 'AthenaCharacter:CID_017_Athena_Commando_M',
      backpack: 'AthenaBackpack:BID_093_Celestial',
      pickaxe: 'AthenaPickaxe:Pickaxe_Lockjaw',
      glider: 'AthenaGlider:Glider_ID_001',
      emote: 'AthenaDance:EID_Floss',
      wrap: 'AthenaItemWrap:Wrap_253_NeonParty',
      shoes: 'CosmeticShoes:Shoes_AirJordan1_BlackToe',
      vehicle: 'AthenaBackpack:BID_619_Turbo',
      companion: 'CosmeticCompanion:Companion_Louis',
      instrument: 'SparksGuitar:Sparks_AgarBelly_Guitar',
      jamTrack: 'SparksSong:sid_placeholder_649',
      sprite: 'sprite_fin',
    },
    spriteProgress: {
      sprite_fin: 'fully_mastered',
      sprite_air: 'fully_mastered',
      sprite_water: 'fully_mastered',
      sprite_earth: 'fully_mastered',
      sprite_fire: 'fully_mastered',
    },
    grantedItems: [...STARTER_LOCKER_ITEMS],
    favoriteTemplateIds: [],
    archivedTemplateIds: [],
    offlineFavoriteTemplateIds: [],
    onlineFavoriteTemplateIds: [],
    offlineArchivedTemplateIds: [],
    onlineArchivedTemplateIds: [],
    customPresets: [],
    activePresetId: null,
    ...shop,
  };
}

let activePortalMode: PortalSessionMode | null = null;
let vaultCache: PortalVaultState | null = null;

export function setPortalMode(mode: PortalSessionMode): PortalVaultState {
  activePortalMode = normalizePortalMode(mode);
  vaultCache = null;
  try {
    fs.mkdirSync(VAULT_DIR, { recursive: true });
    fs.writeFileSync(PORTAL_MODE_FILE, JSON.stringify({ mode: activePortalMode }, null, 2), 'utf8');
  } catch (err) {
    console.warn('Could not persist portal_mode.json:', err);
  }
  return getVault();
}

function persistVault(vault: PortalVaultState): PortalVaultState {
  vault.updatedAt = new Date().toISOString();
  vaultCache = vault;
  try {
    fs.mkdirSync(VAULT_DIR, { recursive: true });
    fs.writeFileSync(vaultFileForMode(vault.sessionMode), JSON.stringify(vault, null, 2), 'utf8');
  } catch (err) {
    console.warn('Could not persist portal vault:', err);
  }
  return vault;
}

export function getVault(): PortalVaultState {
  const activeMode = getPortalMode();
  const activeFile = vaultFileForMode(activeMode);
  if (vaultCache && vaultCache.sessionMode === activeMode) return vaultCache;
  try {
    if (fs.existsSync(activeFile)) {
      const parsed = JSON.parse(fs.readFileSync(activeFile, 'utf8')) as Partial<PortalVaultState>;
      const def = createDefaultVault(activeMode);
      const rawAccountId = typeof parsed.accountId === 'string' ? parsed.accountId.trim() : '';
      const rawDisplayName = typeof parsed.displayName === 'string' ? parsed.displayName.trim() : '';
      const freshIdentity = generateFreshIdentity(activeMode);
      const identity = {
        accountId: !rawAccountId || LEGACY_DEV_ACCOUNT_IDS.has(rawAccountId)
          ? freshIdentity.accountId
          : rawAccountId,
        displayName: !rawDisplayName || LEGACY_DEV_DISPLAY_NAMES.has(rawDisplayName.toLowerCase())
          ? freshIdentity.displayName
          : rawDisplayName,
      };
      const loadedItems = Array.isArray(parsed.grantedItems) && parsed.grantedItems.length > 0
        ? deduplicateLockerItems(parsed.grantedItems)
        : def.grantedItems;
      const loadedOffers = Array.isArray(parsed.shopOffers) && parsed.shopOffers.length > 0
        ? deduplicateShopOffers(parsed.shopOffers)
        : def.shopOffers;
      const counter = Number.isFinite(parsed.shopRotationCounter)
        ? Math.max(0, Math.trunc(Number(parsed.shopRotationCounter)))
        : 0;
      const todayUtc = new Date().toISOString().slice(0, 10);
      const rotatedDayUtc = typeof parsed.shopRotatedAt === 'string' ? parsed.shopRotatedAt.slice(0, 10) : '';
      const isStaleDay = rotatedDayUtc !== todayUtc;
      const activeShop = isStaleDay || loadedOffers.length < 4
        ? buildShopRotation(counter + (isStaleDay ? 1 : 0))
        : {
            shopRotationId: parsed.shopRotationId || def.shopRotationId,
            shopRotatedAt: parsed.shopRotatedAt || def.shopRotatedAt,
            shopRotationCounter: counter,
            shopSource: parsed.shopSource || 'curated',
            shopOffers: loadedOffers,
          };
      const sanitizeItemList = (list: LockerItem[]) =>
        deduplicateLockerItems(list).filter(
          (it) =>
            !isExclusivityRemovedTemplate(it.templateId) &&
            !evaluatePurgeCandidate({
              id: it.templateId,
              templateId: it.templateId,
              name: it.name,
              iconUrl: it.iconUrl,
              categoryHint: 'br',
            }).purged,
        );
      const sanitizeOfferList = (list: ShopCatalogOffer[]) =>
        deduplicateShopOffers(list).filter(
          (off) =>
            !evaluatePurgeCandidate({
              id: off.templateId,
              templateId: off.templateId,
              name: off.title,
              description: off.description,
              iconUrl: off.iconUrl,
              hasShopHistory: true,
              categoryHint: 'br',
            }).purged,
        );
      const rawEquipped = { ...def.equipped, ...(parsed.equipped || {}) } as EquippedLoadout;
      for (const slot of Object.keys(rawEquipped) as Array<keyof EquippedLoadout>) {
        const val = rawEquipped[slot];
        if (!val) continue;
        if (slot === 'sprite') continue;
        if (slot === 'emote' && isBuiltInEmoteId(val)) {
          rawEquipped[slot] = getSafeFallbackForSlot('emote');
          continue;
        }
        if (isExclusivityRemovedTemplate(val)) {
          rawEquipped[slot] = getSafeFallbackForSlot(slot);
          continue;
        }
        if (
          evaluatePurgeCandidate({
            id: val,
            templateId: val,
            name: prettifyTemplateName(val),
            categoryHint: 'br',
          }).purged
        ) {
          rawEquipped[slot] = getSafeFallbackForSlot(slot);
        }
      }
      const cleanItems = sanitizeItemList(loadedItems);
      const cleanOffers = sanitizeOfferList(loadedOffers);
      const cleanIdList = (raw: unknown): string[] => {
        if (!Array.isArray(raw)) return [];
        const seen = new Set<string>();
        const out: string[] = [];
        for (const v of raw) {
          if (typeof v !== 'string') continue;
          const canon = canonicalizeTemplateId(v.trim());
          if (!canon || isPhPlaceholderEntry({ templateId: canon, id: canon })) continue;
          const key = canon.toLowerCase();
          if (seen.has(key)) continue;
          seen.add(key);
          out.push(canon);
        }
        return out;
      };
      const offlineFavs = cleanIdList(parsed.offlineFavoriteTemplateIds ?? parsed.favoriteTemplateIds);
      const onlineFavs = cleanIdList(parsed.onlineFavoriteTemplateIds ?? parsed.favoriteTemplateIds);
      const unionFavs = cleanIdList([...(parsed.favoriteTemplateIds || []), ...offlineFavs, ...onlineFavs]);
      const offlineArch = cleanIdList(parsed.offlineArchivedTemplateIds ?? parsed.archivedTemplateIds);
      const onlineArch = cleanIdList(parsed.onlineArchivedTemplateIds ?? parsed.archivedTemplateIds);
      const unionArch = cleanIdList([...(parsed.archivedTemplateIds || []), ...offlineArch, ...onlineArch]);
      const cleanCustomPresets: CustomLockerPreset[] = Array.isArray(parsed.customPresets)
        ? parsed.customPresets
            .filter((p): p is CustomLockerPreset => Boolean(p && typeof p.id === 'string' && typeof p.name === 'string' && p.loadout))
            .map((p) => ({
              ...p,
              id: p.id.trim(),
              name: p.name.trim().slice(0, 64) || 'Custom Preset',
              scope: p.scope === 'offline' || p.scope === 'online' ? p.scope : 'both',
              loadout: { ...def.equipped, ...p.loadout },
              isFavorite: Boolean(p.isFavorite),
              isArchived: Boolean(p.isArchived),
              createdAt: p.createdAt || def.updatedAt,
              updatedAt: p.updatedAt || def.updatedAt,
            }))
        : [];
      const athenaCreated =
        typeof parsed.athenaCreated === 'string' && parsed.athenaCreated <= '2017-09-12T00:00:00.000Z'
          ? parsed.athenaCreated
          : '2017-09-12T00:00:00.000Z';
      const commonCoreCreated =
        typeof parsed.commonCoreCreated === 'string' && parsed.commonCoreCreated <= '2017-07-25T00:00:00.000Z'
          ? parsed.commonCoreCreated
          : '2017-07-25T00:00:00.000Z';
      const loadedVault: PortalVaultState = {
        ...def,
        ...parsed,
        accountId: identity.accountId,
        displayName: identity.displayName,
        sessionMode: activeMode,
        injectGameserver: parsed.injectGameserver !== false,
        lanHostIp: activeMode === 'offline_single_player'
          ? '127.0.0.1'
          : (parsed.lanHostIp || def.lanHostIp),
        athenaCreated,
        commonCoreCreated,
        stats: { ...def.stats, ...(parsed.stats || {}) },
        equipped: rawEquipped,
        grantedItems: cleanItems.length > 0 ? cleanItems : def.grantedItems,
        favoriteTemplateIds: unionFavs,
        archivedTemplateIds: unionArch,
        offlineFavoriteTemplateIds: offlineFavs,
        onlineFavoriteTemplateIds: onlineFavs,
        offlineArchivedTemplateIds: offlineArch,
        onlineArchivedTemplateIds: onlineArch,
        customPresets: cleanCustomPresets,
        activePresetId: typeof parsed.activePresetId === 'string' ? parsed.activePresetId : null,
        ...activeShop,
        shopOffers: activeShop.shopOffers === loadedOffers ? cleanOffers : activeShop.shopOffers,
      };
      vaultCache = loadedVault;
      const needsIdentityPersist =
        parsed.accountId !== loadedVault.accountId ||
        parsed.displayName !== loadedVault.displayName ||
        parsed.sessionMode !== loadedVault.sessionMode;
      return needsIdentityPersist ? persistVault(loadedVault) : loadedVault;
    }
  } catch {
    // Fallback to clean defaults
  }
  return persistVault(createDefaultVault(activeMode));
}

export function updateVault(
  mutator: (draft: PortalVaultState) => void,
  actor = 'Web Portal',
): PortalVaultState {
  const current = structuredClone(getVault());
  mutator(current);
  current.lastModifiedBy = actor;
  return persistVault(current);
}

export function grantVaultItem(
  templateId: string,
  actor = 'Web Portal',
  options?: { name?: string; category?: LockerItem['category']; rarity?: LockerItem['rarity'] },
): { ok: boolean; alreadyOwned?: boolean; error?: string; vault: PortalVaultState; item: LockerItem } {
  const cleanId = canonicalizeTemplateId(templateId);
  const candidateName = options?.name?.trim() || prettifyTemplateName(cleanId);
  const purgeCheck = evaluatePurgeCandidate({
    id: cleanId,
    templateId: cleanId,
    name: candidateName,
    categoryHint: 'br',
  });
  const unreleasedLike = looksUnreleasedTemplate(cleanId, candidateName);
  if (isExclusivityRemovedTemplate(cleanId)) {
    const removedItem: LockerItem = {
      templateId: cleanId,
      name: candidateName,
      category: options?.category || inferCategoryFromTemplateId(cleanId),
      rarity: options?.rarity || 'Epic',
      seasonAdded: getVault().buildVersion,
      grantedAt: new Date().toISOString(),
    };
    return {
      ok: false,
      error: `Blocked ${cleanId}: this item or style is removed by your exclusivity rules.`,
      vault: getVault(),
      item: removedItem,
    };
  }
  if (purgeCheck.purged || unreleasedLike) {
    const fallbackItem: LockerItem = {
      templateId: cleanId,
      name: candidateName,
      category: options?.category || inferCategoryFromTemplateId(cleanId),
      rarity: options?.rarity || 'Epic',
      seasonAdded: getVault().buildVersion,
      grantedAt: new Date().toISOString(),
    };
    return {
      ok: false,
      error: `Blocked purged/unreleased item ${cleanId} (${purgeCheck.purged ? purgeCheck.reason : 'unreleased, TBD or placeholder item'}). Only officially released cosmetics can be granted.`,
      vault: getVault(),
      item: fallbackItem,
    };
  }
  const current = getVault();
  const existing = findOwnedVaultItem(current, cleanId);
  if (existing) {
    return {
      ok: false,
      alreadyOwned: true,
      error: `You already own ${existing.name} (${existing.templateId}) — duplicate cosmetics cannot be granted.`,
      vault: current,
      item: existing,
    };
  }
  if (current.progressionMode === 'unlock_all' && isVaultItemOwned(current, cleanId)) {
    const label = options?.name?.trim() || prettifyTemplateName(cleanId);
    const placeholder: LockerItem = {
      templateId: cleanId,
      name: label,
      category: options?.category || inferCategoryFromTemplateId(cleanId),
      rarity: options?.rarity || 'Epic',
      seasonAdded: current.buildVersion,
      grantedAt: new Date().toISOString(),
    };
    return {
      ok: false,
      alreadyOwned: true,
      error: `Unlock All + STW is active — you already own ${label} (${cleanId}) from your locker. Duplicate cosmetics cannot be granted.`,
      vault: current,
      item: placeholder,
    };
  }

  const category = options?.category || inferCategoryFromTemplateId(cleanId);
  const item: LockerItem = {
    templateId: cleanId,
    name: options?.name?.trim() || prettifyTemplateName(cleanId),
    category,
    rarity: options?.rarity || 'Epic',
    seasonAdded: current.buildVersion,
    grantedAt: new Date().toISOString(),
  };

  const vault = updateVault((v) => {
    if (!v.grantedItems.some((e) => isTemplateIdMatch(e.templateId, cleanId))) {
      v.grantedItems.unshift(item);
    }
  }, actor);

  return { ok: true, alreadyOwned: false, vault, item };
}

export function revokeVaultItem(templateId: string, actor = 'Web Portal'): PortalVaultState {
  const cleanId = templateId.trim();
  return updateVault((v) => {
    v.grantedItems = v.grantedItems.filter((item) => !isTemplateIdMatch(item.templateId, cleanId));
  }, actor);
}

function bareTemplateSuffix(raw: string): string {
  const text = String(raw || '').trim();
  return (text.includes(':') ? text.slice(text.lastIndexOf(':') + 1) : text).trim();
}

export function equipVaultItem(
  slot: keyof EquippedLoadout,
  templateId: string,
  actor = 'Web Portal',
): PortalVaultState {
  const slotName = String(slot);
  if (slotName === 'bannerIcon' || slotName === 'bannerColor') {
    const bare = bareTemplateSuffix(templateId);
    return updateVault((v) => {
      if (slotName === 'bannerIcon') {
        v.bannerIcon = `HomebaseBannerIcon:${bare}`;
      } else {
        v.bannerColor = `HomebaseBannerColor:${bare}`;
      }
    }, actor);
  }
  const clean = slot === 'sprite' ? templateId.trim() : canonicalizeTemplateId(templateId);
  const isPurged =
    slot !== 'sprite' &&
    Boolean(clean) &&
    evaluatePurgeCandidate({
      id: clean,
      templateId: clean,
      name: prettifyTemplateName(clean),
      categoryHint: 'br',
    }).purged;
  const isBuiltInDance = slot === 'emote' && isBuiltInEmoteId(clean);
  const isUnreleasedLike =
    slot !== 'sprite' && Boolean(clean) && looksUnreleasedTemplate(clean, prettifyTemplateName(clean));
  const isRemoved = slot !== 'sprite' && Boolean(clean) && isExclusivityRemovedTemplate(clean);
  const finalId = isPurged || isUnreleasedLike || isBuiltInDance || isRemoved ? getSafeFallbackForSlot(slot) : clean;
  return updateVault((v) => {
    v.equipped[slot] = finalId;
  }, actor);
}

export interface CuratedLockerPreset {
  id: string;
  name: string;
  description: string;
  tag: string;
  rankedTier: string;
  loadout: EquippedLoadout;
  emotes?: string[];
  bannerIcon?: string;
  bannerColor?: string;
  sprites?: Record<string, SpriteMasteryStatus>;
}

export const CURATED_PRESETS: Record<string, CuratedLockerPreset> = {
  preset_1: {
    id: 'preset_1',
    name: 'Preset 1: #1 Rarest Black, Gold & Cosmic Prestige (Unreal)',
    description: "Aerial Assault Trooper (OG Black & Gold), Galactic Disc, Raider's Revenge (OG Black & Gold), Aerial Assault One, Artifact contrail, Air Jordan 1 'Black Toe', Afterparty wrap, Louis sidekick, Fin Mythic Sprite, Unreal Ranked all modes.",
    tag: 'UNREAL #1 • 2014–2026 RARITY',
    rankedTier: 'Unreal #1 (Top Leaderboard)',
    loadout: {
      character: 'AthenaCharacter:CID_017_Athena_Commando_M',
      backpack: 'AthenaBackpack:BID_093_Celestial',
      pickaxe: 'AthenaPickaxe:Pickaxe_Lockjaw',
      glider: 'AthenaGlider:Glider_ID_001',
      emote: 'AthenaDance:EID_Floss',
      wrap: 'AthenaItemWrap:Wrap_253_NeonParty',
      shoes: 'CosmeticShoes:Shoes_AirJordan1_BlackToe',
      vehicle: 'AthenaBackpack:BID_619_Turbo',
      companion: 'CosmeticCompanion:Companion_Louis',
      instrument: 'SparksGuitar:Sparks_AgarBelly_Guitar',
      jamTrack: 'SparksSong:sid_placeholder_649',
      sprite: 'sprite_fin',
    },
    emotes: [
      'AthenaDance:EID_Floss',
      'AthenaDance:EID_KPopDance03',
      'AthenaToy:Toy_GolfBall_Gold',
      'AthenaSpray:Spray_ChalkOutline',
      'AthenaEmoji:Emoji_F',
      'AthenaToy:Toy_FlyingDisc_Gold',
    ],
    bannerIcon: 'HomebaseBannerIcon:OT11Banner',
    bannerColor: 'HomebaseBannerColor:DefaultColor17',
    sprites: {
      sprite_fin: 'fully_mastered',
      sprite_air: 'fully_mastered',
      sprite_water: 'fully_mastered',
      sprite_earth: 'fully_mastered',
      sprite_fire: 'fully_mastered',
    },
  },
  preset_2: {
    id: 'preset_2',
    name: 'Preset 2: OG Galaxy & Midas Prestige (Unreal)',
    description: 'Galaxy (2018), Stealth Response Unit, Stellar Axe, Discovery glider, Celestial contrail, Radiant Blue wrap, Scenario emote, Air Jordan 1 Chicago, Galaxy Grim Sprite, Zee Mythic Sprite.',
    tag: 'UNREAL #1 • COSMIC GALAXY',
    rankedTier: 'Unreal #1 (Top Leaderboard)',
    loadout: {
      character: 'AthenaCharacter:CID_175_Athena_Commando_M_Celestial',
      backpack: 'AthenaBackpack:BID_141_StreetOpsStealth',
      pickaxe: 'AthenaPickaxe:Pickaxe_ID_116_Celestial',
      glider: 'AthenaGlider:Glider_ID_090_Celestial',
      emote: 'AthenaDance:EID_KPopDance03',
      wrap: 'AthenaItemWrap:Wrap_121_TechOpsBlue',
      shoes: 'CosmeticShoes:Shoes_AirJordan1_Chicago',
      vehicle: 'AthenaBackpack:BID_619_Turbo',
      companion: 'CosmeticCompanion:Companion_AutoMeow',
      instrument: 'SparksGuitar:Sparks_AgarBelly_Guitar',
      jamTrack: 'SparksSong:sid_placeholder_649',
      sprite: 'sprite_zee',
    },
    emotes: [
      'AthenaDance:EID_KPopDance03',
      'AthenaDance:EID_TakeTheL',
      'AthenaToy:Toy_GolfBall_Gold',
      'AthenaSpray:Spray_ChalkOutline',
      'AthenaEmoji:Emoji_S11_SlurpGG',
      'AthenaToy:Toy_FlyingDisc_Gold',
    ],
    bannerIcon: 'HomebaseBannerIcon:Banner_Founder_Ultimate',
    bannerColor: 'HomebaseBannerColor:DefaultColor21',
    sprites: {
      sprite_zee: 'fully_mastered',
      sprite_air: 'fully_mastered',
      sprite_water: 'fully_mastered',
      sprite_earth: 'fully_mastered',
      sprite_fire: 'fully_mastered',
    },
  },
  preset_3: {
    id: 'preset_3',
    name: 'Preset 3: Renegade Raider & Black Shield (OG S1/S2)',
    description: "Renegade Raider with OG Black & Gold style, Black Shield back bling, Raider's Revenge pickaxe, Mako glider, The Worm emote, Midas Memory wrap.",
    tag: 'OG SEASON 1 & 2 LEGEND',
    rankedTier: 'Unreal #1 (Top Leaderboard)',
    loadout: {
      character: 'AthenaCharacter:CID_028_Athena_Commando_F',
      backpack: 'AthenaBackpack:BID_004_BlackKnight',
      pickaxe: 'AthenaPickaxe:Pickaxe_Lockjaw',
      glider: 'AthenaGlider:Glider_Warthog',
      emote: 'AthenaDance:EID_Worm',
      wrap: 'AthenaItemWrap:Wrap_201_CatBurglar',
      shoes: 'CosmeticShoes:Shoes_AtlasBrightAttire',
      vehicle: 'AthenaBackpack:BID_619_Turbo',
      companion: 'CosmeticCompanion:Companion_Louis',
      instrument: 'SparksGuitar:Sparks_AgarBelly_Guitar',
      jamTrack: 'SparksSong:sid_placeholder_649',
      sprite: 'sprite_air',
    },
    sprites: {
      sprite_air: 'fully_mastered',
    },
  },
  preset_4: {
    id: 'preset_4',
    name: 'Preset 4: Save the World Ultimate Founder Prestige',
    description: "Warpaint, Pursuit back bling, Rose Glow pickaxe, Founder's Umbrella, Ride The Pony emote.",
    tag: 'STW ULTIMATE FOUNDER',
    rankedTier: 'Unreal #1 (Top Leaderboard)',
    loadout: {
      character: 'AthenaCharacter:CID_095_Athena_Commando_M_Founder',
      backpack: 'AthenaBackpack:BID_032_FounderMale',
      pickaxe: 'AthenaPickaxe:Pickaxe_ID_153_RoseLeader',
      glider: 'AthenaGlider:Glider_Founder_Umbrella',
      emote: 'AthenaDance:EID_RideThePony_Athena',
      wrap: 'AthenaItemWrap:Wrap_201_CatBurglar',
      shoes: 'CosmeticShoes:Shoes_AtlasBrightAttire',
      vehicle: 'AthenaBackpack:BID_619_Turbo',
      companion: 'CosmeticCompanion:Companion_Louis',
      instrument: 'SparksGuitar:Sparks_AgarBelly_Guitar',
      jamTrack: 'SparksSong:sid_placeholder_649',
      sprite: 'sprite_air',
    },
    sprites: {
      sprite_air: 'fully_mastered',
    },
  },
};

export function applyCuratedPreset(
  presetKey: string,
  actor = 'Web Portal',
): { ok: boolean; preset?: CuratedLockerPreset | CustomLockerPreset; vault: PortalVaultState; error?: string } {
  const normKey = presetKey.toLowerCase().replace(/[^a-z0-9]/g, '');
  let targetPreset: CuratedLockerPreset | CustomLockerPreset | undefined;
  if (normKey === '1' || normKey === 'preset1') {
    targetPreset = CURATED_PRESETS['preset_1'];
  } else if (normKey === '2' || normKey === 'preset2') {
    targetPreset = CURATED_PRESETS['preset_2'];
  } else if (normKey === '3' || normKey === 'preset3') {
    targetPreset = CURATED_PRESETS['preset_3'];
  } else if (normKey === '4' || normKey === 'preset4') {
    targetPreset = CURATED_PRESETS['preset_4'];
  } else {
    const customList = getVault().customPresets || [];
    targetPreset =
      CURATED_PRESETS[presetKey] ||
      customList.find((p) => p.id === presetKey || p.name.toLowerCase() === presetKey.trim().toLowerCase()) ||
      Object.values(CURATED_PRESETS).find(
        (p) => p.id === presetKey || p.name.toLowerCase().includes(presetKey.toLowerCase()),
      );
  }

  if (!targetPreset) {
    return {
      ok: false,
      error: `Preset "${presetKey}" not found.`,
      vault: getVault(),
    };
  }

  const spritesToMerge = 'sprites' in targetPreset ? targetPreset.sprites : undefined;

  const updated = updateVault((v) => {
    v.equipped = { ...v.equipped, ...targetPreset!.loadout };
    v.activePresetId = targetPreset!.id;
    const presetBannerIcon = (targetPreset as { bannerIcon?: string }).bannerIcon;
    const presetBannerColor = (targetPreset as { bannerColor?: string }).bannerColor;
    if (presetBannerIcon) v.bannerIcon = `HomebaseBannerIcon:${bareTemplateSuffix(presetBannerIcon)}`;
    if (presetBannerColor) v.bannerColor = `HomebaseBannerColor:${bareTemplateSuffix(presetBannerColor)}`;
    if (spritesToMerge) {
      if (!v.spriteProgress) v.spriteProgress = {};
      Object.assign(v.spriteProgress, spritesToMerge);
    }
    const itemsToEnsure: Array<{
      tid: string;
      name: string;
      category: LockerItem['category'];
      rarity: LockerItem['rarity'];
    }> = [
      {
        tid: targetPreset!.loadout.character,
        name: targetPreset!.loadout.character.split(':')[1] || 'Character',
        category: 'Outfit',
        rarity: 'Legendary',
      },
      {
        tid: targetPreset!.loadout.backpack,
        name: targetPreset!.loadout.backpack.split(':')[1] || 'Backpack',
        category: 'Back Bling',
        rarity: 'Legendary',
      },
      {
        tid: targetPreset!.loadout.pickaxe,
        name: targetPreset!.loadout.pickaxe.split(':')[1] || 'Pickaxe',
        category: 'Pickaxe',
        rarity: 'Epic',
      },
      {
        tid: targetPreset!.loadout.glider,
        name: targetPreset!.loadout.glider.split(':')[1] || 'Glider',
        category: 'Glider',
        rarity: 'Rare',
      },
      {
        tid: targetPreset!.loadout.emote,
        name: targetPreset!.loadout.emote.split(':')[1] || 'Emote',
        category: 'Emote',
        rarity: 'Rare',
      },
      {
        tid: targetPreset!.loadout.wrap,
        name: targetPreset!.loadout.wrap.split(':')[1] || 'Wrap',
        category: 'Wrap',
        rarity: 'Rare',
      },
      {
        tid: targetPreset!.loadout.shoes,
        name: targetPreset!.loadout.shoes.split(':')[1] || 'Shoes',
        category: 'Kicks',
        rarity: 'Epic',
      },
      {
        tid: targetPreset!.loadout.companion || '',
        name: (targetPreset!.loadout.companion || '').split(':')[1] || 'Sidekick',
        category: 'Sidekick',
        rarity: 'Epic',
      },
    ];
    for (const item of itemsToEnsure) {
      if (!item.tid) continue;
      const canonical = canonicalizeTemplateId(item.tid);
      if (
        !v.grantedItems.some(
          (g) => canonicalizeTemplateId(g.templateId).toLowerCase() === canonical.toLowerCase(),
        )
      ) {
        v.grantedItems.unshift({
          templateId: canonical,
          name: item.name,
          category: item.category,
          rarity: item.rarity,
          seasonAdded: v.buildVersion,
          grantedAt: new Date().toISOString(),
        });
      }
    }
  }, actor);

  return { ok: true, preset: targetPreset, vault: updated };
}

export function setVaultSpriteProgress(
  spriteIds: string[],
  status: SpriteMasteryStatus,
  actor = 'Web Portal',
): PortalVaultState {
  return updateVault((v) => {
    if (!v.spriteProgress) v.spriteProgress = {};
    for (const id of spriteIds) {
      const clean = id.trim();
      if (clean) v.spriteProgress[clean] = status;
    }
  }, actor);
}

export function rotateVaultShop(actor = 'Web Portal'): PortalVaultState {
  const current = getVault();
  const nextCounter = (current.shopRotationCounter ?? 0) + 1;
  const nextShop = buildShopRotation(nextCounter);
  return updateVault((v) => {
    v.shopRotationId = nextShop.shopRotationId;
    v.shopRotatedAt = nextShop.shopRotatedAt;
    v.shopRotationCounter = nextShop.shopRotationCounter;
    v.shopSource = nextShop.shopSource;
    v.shopOffers = nextShop.shopOffers;
  }, actor);
}

export function setVaultShopRotation(
  rotation: {
    shopRotationId: string;
    shopRotatedAt: string;
    shopRotationCounter: number;
    shopSource: 'live' | 'curated';
    shopOffers: ShopCatalogOffer[];
  },
  actor = 'Web Portal',
): PortalVaultState {
  return updateVault((v) => {
    v.shopRotationId = rotation.shopRotationId;
    v.shopRotatedAt = rotation.shopRotatedAt;
    v.shopRotationCounter = rotation.shopRotationCounter;
    v.shopSource = rotation.shopSource;
    v.shopOffers = deduplicateShopOffers(rotation.shopOffers);
  }, actor);
}

export function buyVaultShopOffer(
  offerId: string,
  actor = 'Web Portal',
): { ok: boolean; alreadyOwned?: boolean; error?: string; vault: PortalVaultState; boughtTitle?: string } {
  const current = getVault();
  if (current.shopLockoutUntil && current.shopLockoutUntil > Date.now()) {
    return {
      ok: false,
      error: 'Item Shop purchases are temporarily locked out by an administrator.',
      vault: current,
    };
  }
  const offer = current.shopOffers.find((o) => o.offerId === offerId);
  if (!offer) {
    return { ok: false, error: 'Shop offer not found in current rotation.', vault: current };
  }
  const canonicalId = canonicalizeTemplateId(offer.templateId);
  if (isVaultItemOwned(current, canonicalId)) {
    return {
      ok: false,
      alreadyOwned: true,
      error: `You already own ${offer.title} — cannot buy a duplicate.`,
      vault: current,
    };
  }
  if (current.vbucks < offer.priceVbucks) {
    return {
      ok: false,
      error: `Not enough V-Bucks (${current.vbucks} < ${offer.priceVbucks}). Add V-Bucks first.`,
      vault: current,
    };
  }
  const vault = updateVault((v) => {
    if (isVaultItemOwned(v, canonicalId)) return;
    v.vbucks -= offer.priceVbucks;
    v.grantedItems.unshift({
      templateId: canonicalId,
      name: offer.title,
      category: offer.category,
      rarity: offer.rarity,
      seasonAdded: v.buildVersion,
      grantedAt: new Date().toISOString(),
    });
  }, actor);
  return { ok: true, vault, boughtTitle: offer.title };
}

/**
 * Claim a free built-in pack in the portal vault: V-Bucks packs, money packs
 * (Starter/Level Up/Quest) and Fortnite Crew. Original prices are display-only;
 * every pack costs 0. V-Bucks are added (portal wallet cap 1,000,000), granted
 * cosmetics are added once, and Battle Pass levels are added to the portal level.
 */
export function buyVaultPack(
  packId: string,
  actor = 'Web Portal',
): { ok: boolean; error?: string; vault: PortalVaultState; boughtTitle?: string; pack?: VaultPackDef } {
  const current = getVault();
  const pack = findVaultPack(packId);
  if (!pack) {
    return { ok: false, error: 'Pack not found.', vault: current };
  }
  const vault = updateVault((v) => {
    if (pack.vbucks > 0) {
      v.vbucks = Math.min(1_000_000, Math.max(0, v.vbucks) + pack.vbucks);
    }
    for (const item of pack.items) {
      const exists = v.grantedItems.some(
        (existing) => existing.templateId.toLowerCase() === item.templateId.toLowerCase(),
      );
      if (!exists) {
        v.grantedItems.unshift({
          templateId: item.templateId,
          name: item.name,
          category: item.category,
          rarity: item.rarity,
          seasonAdded: v.buildVersion,
          grantedAt: new Date().toISOString(),
        });
      }
    }
    if (pack.passLevels > 0) {
      v.battlePassLevel = Math.min(1000, Math.max(1, v.battlePassLevel || 1) + pack.passLevels);
      v.xp = Math.min(80_000_000, Math.max(0, v.xp || 0) + pack.passLevels * VAULT_PACK_XP_PER_LEVEL);
    }
  }, actor);
  return { ok: true, vault, boughtTitle: pack.title, pack };
}

// ---------------------------------------------------------------------------
// Favorites, Archiving & Custom Named Presets (Offline & Online Sync)
// ---------------------------------------------------------------------------

export function normalizeSyncScope(raw: unknown): SyncProfileScope {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'offline') return 'offline';
  if (clean === 'online') return 'online';
  return 'both';
}

function addIdToList(list: string[] | undefined, canonicalId: string): string[] {
  const arr = Array.isArray(list) ? [...list] : [];
  if (!arr.some((existing) => isTemplateIdMatch(existing, canonicalId))) {
    arr.unshift(canonicalId);
  }
  return arr;
}

function removeIdFromList(list: string[] | undefined, canonicalId: string): string[] {
  if (!Array.isArray(list)) return [];
  return list.filter((existing) => !isTemplateIdMatch(existing, canonicalId));
}

function unionIdLists(...lists: Array<string[] | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      const canon = canonicalizeTemplateId(String(raw || '').trim());
      if (!canon) continue;
      const key = canon.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(canon);
    }
  }
  return out;
}

export function getVaultFavoriteSet(vault: PortalVaultState, scope: SyncProfileScope = 'both'): Set<string> {
  const out = new Set<string>();
  const addAll = (arr?: string[]) => {
    for (const id of arr || []) {
      const canon = canonicalizeTemplateId(id).toLowerCase();
      if (canon) out.add(canon);
    }
  };
  if (scope === 'offline') {
    addAll(vault.offlineFavoriteTemplateIds);
  } else if (scope === 'online') {
    addAll(vault.onlineFavoriteTemplateIds);
  } else {
    addAll(vault.favoriteTemplateIds);
    addAll(vault.offlineFavoriteTemplateIds);
    addAll(vault.onlineFavoriteTemplateIds);
  }
  return out;
}

export function getVaultArchivedSet(vault: PortalVaultState, scope: SyncProfileScope = 'both'): Set<string> {
  const out = new Set<string>();
  const addAll = (arr?: string[]) => {
    for (const id of arr || []) {
      const canon = canonicalizeTemplateId(id).toLowerCase();
      if (canon) out.add(canon);
    }
  };
  if (scope === 'offline') {
    addAll(vault.offlineArchivedTemplateIds);
  } else if (scope === 'online') {
    addAll(vault.onlineArchivedTemplateIds);
  } else {
    addAll(vault.archivedTemplateIds);
    addAll(vault.offlineArchivedTemplateIds);
    addAll(vault.onlineArchivedTemplateIds);
  }
  return out;
}

export function isVaultItemFavorite(
  vault: PortalVaultState,
  templateId: string,
  scope: SyncProfileScope = 'both',
): boolean {
  const canon = canonicalizeTemplateId(templateId).toLowerCase();
  if (!canon) return false;
  return getVaultFavoriteSet(vault, scope).has(canon);
}

export function isVaultItemArchived(
  vault: PortalVaultState,
  templateId: string,
  scope: SyncProfileScope = 'both',
): boolean {
  const canon = canonicalizeTemplateId(templateId).toLowerCase();
  if (!canon) return false;
  return getVaultArchivedSet(vault, scope).has(canon);
}

export function toggleVaultFavorite(
  templateId: string,
  options?: { favorite?: boolean; scope?: SyncProfileScope; actor?: string },
): { ok: boolean; templateId: string; isFavorite: boolean; scope: SyncProfileScope; vault: PortalVaultState; error?: string } {
  const canon = canonicalizeTemplateId(String(templateId || '').trim());
  const scope = normalizeSyncScope(options?.scope);
  const actor = options?.actor || 'Web Portal';
  if (
    !canon ||
    isPhPlaceholderEntry({ templateId: canon, id: canon }) ||
    evaluatePurgeCandidate({ id: canon, templateId: canon, name: prettifyTemplateName(canon), categoryHint: 'br' }).purged
  ) {
    return {
      ok: false,
      templateId: canon,
      isFavorite: false,
      scope,
      vault: getVault(),
      error: 'Invalid, placeholder, or unreleased templateId.',
    };
  }
  const current = getVault();
  const currentlyFav = isVaultItemFavorite(current, canon, scope);
  const nextFav = typeof options?.favorite === 'boolean' ? options.favorite : !currentlyFav;

  const vault = updateVault((v) => {
    const updateOne = (arr: string[] | undefined) =>
      nextFav ? addIdToList(arr, canon) : removeIdFromList(arr, canon);
    if (scope === 'offline' || scope === 'both') {
      v.offlineFavoriteTemplateIds = updateOne(v.offlineFavoriteTemplateIds);
    }
    if (scope === 'online' || scope === 'both') {
      v.onlineFavoriteTemplateIds = updateOne(v.onlineFavoriteTemplateIds);
    }
    v.favoriteTemplateIds = unionIdLists(
      v.offlineFavoriteTemplateIds,
      v.onlineFavoriteTemplateIds,
    );
  }, actor);

  return { ok: true, templateId: canon, isFavorite: nextFav, scope, vault };
}

export function toggleVaultArchive(
  templateId: string,
  options?: { archived?: boolean; scope?: SyncProfileScope; actor?: string },
): { ok: boolean; templateId: string; isArchived: boolean; scope: SyncProfileScope; vault: PortalVaultState; error?: string } {
  const canon = canonicalizeTemplateId(String(templateId || '').trim());
  const scope = normalizeSyncScope(options?.scope);
  const actor = options?.actor || 'Web Portal';
  if (
    !canon ||
    isPhPlaceholderEntry({ templateId: canon, id: canon }) ||
    evaluatePurgeCandidate({ id: canon, templateId: canon, name: prettifyTemplateName(canon), categoryHint: 'br' }).purged
  ) {
    return {
      ok: false,
      templateId: canon,
      isArchived: false,
      scope,
      vault: getVault(),
      error: 'Invalid, placeholder, or unreleased templateId.',
    };
  }
  const current = getVault();
  const currentlyArch = isVaultItemArchived(current, canon, scope);
  const nextArch = typeof options?.archived === 'boolean' ? options.archived : !currentlyArch;

  const vault = updateVault((v) => {
    const updateOne = (arr: string[] | undefined) =>
      nextArch ? addIdToList(arr, canon) : removeIdFromList(arr, canon);
    if (scope === 'offline' || scope === 'both') {
      v.offlineArchivedTemplateIds = updateOne(v.offlineArchivedTemplateIds);
    }
    if (scope === 'online' || scope === 'both') {
      v.onlineArchivedTemplateIds = updateOne(v.onlineArchivedTemplateIds);
    }
    v.archivedTemplateIds = unionIdLists(
      v.offlineArchivedTemplateIds,
      v.onlineArchivedTemplateIds,
    );
  }, actor);

  return { ok: true, templateId: canon, isArchived: nextArch, scope, vault };
}

export function setVaultItemsFavoriteBatch(
  templateIds: string[],
  favorite: boolean,
  scopeRaw: SyncProfileScope = 'both',
  actor = 'MCP',
): PortalVaultState {
  const scope = normalizeSyncScope(scopeRaw);
  const cleaned = unionIdLists(
    templateIds
      .map((t) => canonicalizeTemplateId(String(t || '').trim()))
      .filter(
        (t) =>
          Boolean(t) &&
          !isPhPlaceholderEntry({ templateId: t, id: t }) &&
          !evaluatePurgeCandidate({ id: t, templateId: t, name: prettifyTemplateName(t), categoryHint: 'br' }).purged,
      ),
  );
  const removeKeys = new Set(cleaned.map((t) => t.toLowerCase()));
  const apply = (current: string[] | undefined): string[] =>
    favorite
      ? unionIdLists(current, cleaned)
      : (Array.isArray(current) ? current : []).filter(
          (existing) => !removeKeys.has(canonicalizeTemplateId(String(existing || '').trim()).toLowerCase()),
        );
  return updateVault((v) => {
    if (scope === 'offline' || scope === 'both') {
      v.offlineFavoriteTemplateIds = apply(v.offlineFavoriteTemplateIds);
    }
    if (scope === 'online' || scope === 'both') {
      v.onlineFavoriteTemplateIds = apply(v.onlineFavoriteTemplateIds);
    }
    v.favoriteTemplateIds = unionIdLists(
      v.offlineFavoriteTemplateIds,
      v.onlineFavoriteTemplateIds,
    );
  }, actor);
}

export function setVaultItemsArchivedBatch(
  templateIds: string[],
  archived: boolean,
  scopeRaw: SyncProfileScope = 'both',
  actor = 'MCP',
): PortalVaultState {
  const scope = normalizeSyncScope(scopeRaw);
  const cleaned = unionIdLists(
    templateIds
      .map((t) => canonicalizeTemplateId(String(t || '').trim()))
      .filter(
        (t) =>
          Boolean(t) &&
          !isPhPlaceholderEntry({ templateId: t, id: t }) &&
          !evaluatePurgeCandidate({ id: t, templateId: t, name: prettifyTemplateName(t), categoryHint: 'br' }).purged,
      ),
  );
  const removeKeys = new Set(cleaned.map((t) => t.toLowerCase()));
  const apply = (current: string[] | undefined): string[] =>
    archived
      ? unionIdLists(current, cleaned)
      : (Array.isArray(current) ? current : []).filter(
          (existing) => !removeKeys.has(canonicalizeTemplateId(String(existing || '').trim()).toLowerCase()),
        );
  return updateVault((v) => {
    if (scope === 'offline' || scope === 'both') {
      v.offlineArchivedTemplateIds = apply(v.offlineArchivedTemplateIds);
    }
    if (scope === 'online' || scope === 'both') {
      v.onlineArchivedTemplateIds = apply(v.onlineArchivedTemplateIds);
    }
    v.archivedTemplateIds = unionIdLists(
      v.offlineArchivedTemplateIds,
      v.onlineArchivedTemplateIds,
    );
  }, actor);
}

export function createCustomPreset(
  input: {
    name: string;
    scope?: SyncProfileScope;
    loadout?: Partial<EquippedLoadout>;
    emotes?: string[];
    bannerIcon?: string;
    bannerColor?: string;
    isFavorite?: boolean;
  },
  actor = 'Web Portal',
): { ok: boolean; preset?: CustomLockerPreset; vault: PortalVaultState; error?: string } {
  const cleanName = String(input.name || '').trim().slice(0, 64);
  if (!cleanName) {
    return { ok: false, vault: getVault(), error: 'Preset name is required.' };
  }
  const now = new Date().toISOString();
  const scope = normalizeSyncScope(input.scope);
  const current = getVault();
  const mergedLoadout: EquippedLoadout = {
    ...current.equipped,
    ...(input.loadout || {}),
  };
  for (const slot of Object.keys(mergedLoadout) as Array<keyof EquippedLoadout>) {
    const val = mergedLoadout[slot];
    if (!val || slot === 'sprite') continue;
    const canonVal = canonicalizeTemplateId(String(val));
    mergedLoadout[slot] = evaluatePurgeCandidate({
      id: canonVal,
      templateId: canonVal,
      name: prettifyTemplateName(canonVal),
      categoryHint: 'br',
    }).purged
      ? getSafeFallbackForSlot(slot)
      : canonVal;
  }
  const preset: CustomLockerPreset = {
    id: `custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    scope,
    loadout: mergedLoadout,
    emotes: Array.isArray(input.emotes) ? input.emotes.slice(0, 6) : undefined,
    bannerIcon: input.bannerIcon,
    bannerColor: input.bannerColor,
    isFavorite: Boolean(input.isFavorite),
    isArchived: false,
    createdAt: now,
    updatedAt: now,
  };
  const vault = updateVault((v) => {
    const existing = Array.isArray(v.customPresets) ? [...v.customPresets] : [];
    existing.unshift(preset);
    v.customPresets = existing;
    v.activePresetId = preset.id;
  }, actor);
  return { ok: true, preset, vault };
}

export function updateCustomPreset(
  input: {
    id: string;
    name?: string;
    scope?: SyncProfileScope;
    isFavorite?: boolean;
    isArchived?: boolean;
    useCurrentLoadout?: boolean;
    loadout?: Partial<EquippedLoadout>;
  },
  actor = 'Web Portal',
): { ok: boolean; preset?: CustomLockerPreset; vault: PortalVaultState; error?: string } {
  const targetId = String(input.id || '').trim();
  if (!targetId) {
    return { ok: false, vault: getVault(), error: 'Preset id is required.' };
  }
  const current = getVault();
  const existingList = Array.isArray(current.customPresets) ? current.customPresets : [];
  const idx = existingList.findIndex((p) => p.id === targetId);
  if (idx < 0) {
    return { ok: false, vault: current, error: `Custom preset "${targetId}" not found.` };
  }
  let updatedPreset: CustomLockerPreset | undefined;
  const vault = updateVault((v) => {
    const list = Array.isArray(v.customPresets) ? [...v.customPresets] : [];
    const target = { ...list[idx] };
    if (typeof input.name === 'string') {
      const cleanName = input.name.trim().slice(0, 64);
      if (cleanName) target.name = cleanName;
    }
    if (input.scope !== undefined) {
      target.scope = normalizeSyncScope(input.scope);
    }
    if (typeof input.isFavorite === 'boolean') {
      target.isFavorite = input.isFavorite;
    }
    if (typeof input.isArchived === 'boolean') {
      target.isArchived = input.isArchived;
    }
    if (input.useCurrentLoadout) {
      target.loadout = { ...v.equipped };
    } else if (input.loadout) {
      target.loadout = { ...target.loadout, ...input.loadout };
    }
    target.updatedAt = new Date().toISOString();
    list[idx] = target;
    v.customPresets = list;
    updatedPreset = target;
  }, actor);
  return { ok: true, preset: updatedPreset, vault };
}

export function deleteCustomPreset(
  id: string,
  actor = 'Web Portal',
): { ok: boolean; vault: PortalVaultState; error?: string } {
  const targetId = String(id || '').trim();
  if (!targetId) {
    return { ok: false, vault: getVault(), error: 'Preset id is required.' };
  }
  const current = getVault();
  const existingList = Array.isArray(current.customPresets) ? current.customPresets : [];
  if (!existingList.some((p) => p.id === targetId)) {
    return { ok: false, vault: current, error: `Custom preset "${targetId}" not found.` };
  }
  const vault = updateVault((v) => {
    v.customPresets = (v.customPresets || []).filter((p) => p.id !== targetId);
    if (v.activePresetId === targetId) v.activePresetId = null;
  }, actor);
  return { ok: true, vault };
}

export function setVaultGrantUnreleasedAssets(
  enabled: boolean,
  actor = 'Web Portal',
): PortalVaultState {
  return updateVault((v) => {
    v.grantUnreleasedAssets = Boolean(enabled);
  }, actor);
}

export function setVaultSelectedBanner(
  bannerIcon: string,
  bannerColor: string,
  actor = 'Web Portal',
): PortalVaultState {
  const cleanIcon = String(bannerIcon || '')
    .replace(/^HomebaseBannerIcon:/i, '')
    .replace(/[^a-zA-Z0-9_.-]/g, '')
    .slice(0, 96);
  const cleanColor = String(bannerColor || '')
    .replace(/^HomebaseBannerColor:/i, '')
    .replace(/[^a-zA-Z0-9_.-]/g, '')
    .slice(0, 64);
  return updateVault((v) => {
    if (cleanIcon) v.selectedBannerIcon = cleanIcon;
    if (cleanColor) v.selectedBannerColor = cleanColor;
  }, actor);
}

