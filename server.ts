import 'dotenv/config';
import { config as applyDotenvConfig } from 'dotenv';
applyDotenvConfig({ path: '.env.local', override: true });
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cookieParser from 'cookie-parser';
import { createServer as createViteServer } from 'vite';
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthStateDetailed,
  createOAuthState,
  deleteSessionToken,
  getRedirectUri,
  getSessionEntry,
  getSessionToken,
  isAllowedRequestOrigin,
  renderOAuthCallbackHtml,
  saveSessionToken,
  setSessionBinding,
  setSessionIdentity,
} from './server/oauthHelpers.ts';
import { isBuiltInEmoteId } from './server/builtInEmotes.ts';
import {
  CURATED_PRESETS,
  STW_MISSIONS,
  applyCuratedPreset,
  applyUnlockAllMax,
  buyVaultPack,
  buyVaultShopOffer,
  createCustomPreset,
  deleteCustomPreset,
  equipVaultItem,
  getPortalMode,
  getVault,
  grantVaultItem,
  isPrivateLanIpv4,
  isSupportedBuildVersion,
  normalizeDeviceId,
  normalizePortalMode,
  normalizeSyncScope,
  revokeVaultItem,
  rotateVaultShop,
  setPortalMode,
  setVaultSpriteProgress,
  toggleVaultArchive,
  toggleVaultFavorite,
  updateCustomPreset,
  updateVault,
  type EquippedLoadout,
  type SpriteMasteryStatus,
} from './server/vaultStore.ts';
import {
  CH6_8_SPRITES_ROSTER,
  buildVaultAthenaProfile,
  getChapterSpritesCatalog,
  getCosmeticCacheStats,
  getCosmeticIndex,
  getUnlockAllOfficialIds,
  queryCosmeticCatalog,
  renderLockerCollage,
  setOnAthenaFileSynced,
  syncVaultAthenaFile,
  type LockerCategoryFilter,
  type LockerSortMode,
  type LockerSource,
  type LockerTheme,
} from './server/lockerChecker.ts';
import {
  getStwCacheStats,
  getStwIndex,
  renderStwCollage,
  type StwCategoryFilter,
  type StwSortMode,
  type StwTheme,
} from './server/stwLockerChecker.ts';
import {
  diffUnreleasedBuilds,
  equipUnreleasedSandboxItem,
  getUnreleasedItemByTemplateId,
  getUnreleasedSummary,
  queryUnreleasedCatalog,
  setUnreleasedSandboxMode,
  triggerUnreleasedCatalogSync,
} from './server/unreleasedCatalog.ts';
import {
  buildFullCheckerReport,
  deleteCheckerAccount,
  listPublicAccounts,
  renderCheckerCompositePng,
  saveDeviceAuthAccount,
  setActiveCheckerAccount,
  updateCheckerPrivacy,
  type CheckerViewMode,
} from './server/lockerCheckerV2.ts';
import { purgeCachedCosmeticsMetadataIndex } from './server/releasePurge.ts';
import {
  STW_EVOLUTION_PATH,
  applyStwSandboxMax,
  getItemsForStwBundle,
  grantStwBundleToVault,
  inspectStwExclusiveItem,
  listFilteredStwExclusives,
  renderStwExclusivesShowcaseCard,
  type StwBundleId,
  type StwExclusiveCategory,
} from './server/stwExclusives.ts';
import {
  applyStwCrossEraMaxToVault,
  applyStwDropPackInVault,
  isOnlineProgressionBlocked,
  renderStwSummaryCardPng,
  resetStwCrossEraInventoryInVault,
  type StwPerkMode,
  type StwTierMode,
} from './server/stwCrossEraMax.ts';
import { rotateVaultShopLive } from './server/shopSync.ts';
import { resolveCosmeticPngUrl } from './server/fortniteAssets.ts';
import { getBotGatewayStatus, startDiscordBotGateway } from './server/discordGateway.ts';
import { localVoiceRelay } from './server/voiceRelay.ts';
import { setupDataminerRoutes } from './server/dataminerRoutes.ts';
import { isOwnerDiscordUser, setupDevRoutes } from './server/devConsole.ts';
import { registerLobbyBotRoutes } from './server/lobbyBotsProxy.ts';
import { registerLocalLobbyBotsWs } from './server/lobbyBotsLocal.ts';
import {
  getLocalBackendStatus,
  startLocalBackendRuntime,
  stopLocalBackendRuntime,
} from './server/localBackendRuntime.ts';
import {
  queryLosslessChecker,
  renderAppleCheckerPng,
  type OwnershipFilter,
} from './server/appleChecker.ts';
import { buildFnggLinkForAccount } from './server/fnggLink.ts';
import {
  getOfficialReleaseSyncState,
  runOfficialReleaseSync,
  startOfficialReleaseWatcher,
} from './server/officialReleaseWatcher.ts';
import {
  buildHostsAndProxyGuide,
  connectEpicAccount,
  exportAthenaJsonForAccount,
  getEpicBridgeStatus,
  syncConnectedEpicAccount,
} from './server/epicBridge.ts';

const DISCORD_AUTHORIZE_URL = 'https://discord.com/oauth2/authorize';
const DISCORD_TOKEN_URL = 'https://discord.com/api/oauth2/token';
const DISCORD_API_BASE = 'https://discord.com/api/v10';
const DISCORD_SCOPES = 'identify guilds';

interface DiscordUserResponse {
  id: string;
  username: string;
  global_name?: string | null;
  avatar?: string | null;
  discriminator?: string;
}

interface DiscordGuildResponse {
  id: string;
  name: string;
  icon?: string | null;
  owner?: boolean;
  permissions?: string;
}

function isSnowflake(value: unknown): value is string {
  return typeof value === 'string' && /^\d{17,22}$/.test(value.trim());
}

function canManageGuild(guild: DiscordGuildResponse): boolean {
  if (guild.owner) return true;
  try {
    const perms = BigInt(guild.permissions || '0');
    const ADMINISTRATOR = 0x8n;
    const MANAGE_GUILD = 0x20n;
    return (perms & ADMINISTRATOR) !== 0n || (perms & MANAGE_GUILD) !== 0n;
  } catch {
    return false;
  }
}

interface SlashCommandSpec {
  name: string;
  description: string;
  type: 1;
  category: 'Launcher' | 'Game & Locker' | 'Shop & STW' | 'Diagnostics' | 'Lobby Bots';
  example: string;
  options?: Array<Record<string, unknown>>;
}

const DISCORD_SLASH_COMMANDS: SlashCommandSpec[] = [
  {
    name: 'status',
    description: 'Show live Project R backend, active Fortnite season, and launcher status',
    type: 1,
    category: 'Diagnostics',
    example: '/status',
  },
  {
    name: 'stats',
    description: 'View or modify Locker items, V-Bucks, Wins, Eliminations, and BP Level without launching the game',
    type: 1,
    category: 'Game & Locker',
    example: '/stats wins:50 eliminations:750 level:250',
    options: [
      {
        name: 'wins',
        description: 'Set Career Victory Royales count',
        type: 4,
        required: false,
        min_value: 0,
        max_value: 100000,
      },
      {
        name: 'eliminations',
        description: 'Set Career Eliminations count',
        type: 4,
        required: false,
        min_value: 0,
        max_value: 1000000,
      },
      {
        name: 'level',
        description: 'Set Battle Pass Level (1 - 1000)',
        type: 4,
        required: false,
        min_value: 1,
        max_value: 1000,
      },
    ],
  },
  {
    name: 'season',
    description: 'Switch the active Project R Fortnite build version (OT1 - 44.10)',
    type: 1,
    category: 'Launcher',
    example: '/season version:44.10',
    options: [
      {
        name: 'version',
        description: 'Target build version OT1 - 44.10 (e.g. 44.10, 31.40, 12.61, 8.51, OT6.5)',
        type: 3,
        required: true,
      },
    ],
  },
  {
    name: 'chapter',
    description: 'Admin: jump directly to a Fortnite Chapter (1-8)',
    type: 1,
    category: 'Launcher',
    example: '/chapter number:2',
    options: [
      {
        name: 'number',
        description: 'Chapter number (1 - 8)',
        type: 4,
        required: true,
        min_value: 1,
        max_value: 8,
      },
    ],
  },
  {
    name: 'lockout',
    description: 'Admin: lock Item Shop purchases for a duration (0 minutes clears lockout)',
    type: 1,
    category: 'Shop & STW',
    example: '/lockout minutes:60',
    options: [
      {
        name: 'minutes',
        description: 'Lockout duration in minutes (0 - 10080)',
        type: 4,
        required: true,
        min_value: 0,
        max_value: 10080,
      },
    ],
  },
  {
    name: 'launcher',
    description: 'Control or check ProjectR-Launcher.exe session, playlist, and AI bots',
    type: 1,
    category: 'Launcher',
    example: '/launcher action:Launch Game Session playlist:Reload (Solo) bots:99',
    options: [
      {
        name: 'action',
        description: 'Action to send to ProjectR-Launcher.exe',
        type: 3,
        required: true,
        choices: [
          { name: 'Status', value: 'status' },
          { name: 'Prepare Build Folder', value: 'prepare' },
          { name: 'Launch Game Session', value: 'launch' },
          { name: 'Stop Game Session', value: 'stop' },
        ],
      },
      {
        name: 'playlist',
        description: 'Game mode / playlist ID',
        type: 3,
        required: false,
        choices: [
          { name: 'Battle Royale (Solo)', value: 'Playlist_DefaultSolo' },
          { name: 'Zero Build (Solo)', value: 'Playlist_NoBuildBR_Solo' },
          { name: 'Reload (Solo)', value: 'Playlist_BlastBerry_Solo' },
          { name: 'Reload (Squads)', value: 'Playlist_BlastBerry_Squads' },
          { name: 'Party Royale', value: 'Playlist_Papaya' },
          { name: 'Creative', value: 'Playlist_PlaygroundV2' },
          { name: 'Save the World (Twine Peaks)', value: 'Playlist_Campaign_TwinePeaks' },
        ],
      },
      {
        name: 'bots',
        description: 'AI Bot Fill count (0 - 99)',
        type: 4,
        required: false,
        min_value: 0,
        max_value: 99,
      },
      {
        name: 'version',
        description: 'Optional build version override (OT1 - 44.10)',
        type: 3,
        required: false,
      },
    ],
  },
  {
    name: 'launcher-hybrid',
    description: 'Control ProjectR-Launcher (portal sync to local backend, offline session start/stop)',
    type: 1,
    category: 'Launcher',
    example: '/launcher-hybrid action:launch mode:local',
    options: [
      {
        name: 'action',
        description: 'Launcher action',
        type: 3,
        required: true,
        choices: [
          { name: 'Status Check', value: 'status' },
          { name: 'Launch Local Session', value: 'launch' },
          { name: 'Stop Local Session', value: 'stop' },
          { name: 'Sync Portal to Local Backend', value: 'bypass' },
        ],
      },
      {
        name: 'mode',
        description: 'Session mode label',
        type: 3,
        required: false,
        choices: [
          { name: 'Portal Sync (Local Backend)', value: 'hybrid' },
          { name: 'Full Offline Private Server', value: 'offline' },
        ],
      },
    ],
  },
  {
    name: 'locker',
    description: 'Generate an AK47 × Fortnite.gg locker collage PNG (or apply Unlock All + STW)',
    type: 1,
    category: 'Game & Locker',
    example: '/locker source:Account theme:AK47 (1:1) category:All sort:Rarity',
    options: [
      {
        name: 'user',
        description: 'Optional: player display name or account ID',
        type: 3,
        required: false,
      },
      {
        name: 'source',
        description: 'Locker data source',
        type: 3,
        required: false,
        choices: [
          { name: 'Account', value: 'account' },
          { name: 'Equipped Loadout (1:1)', value: 'equipped' },
          { name: 'Fortnite.gg ID/URL', value: 'fortnite_gg' },
          { name: 'athena.json', value: 'athena_json' },
        ],
      },
      {
        name: 'target',
        description: 'Optional: Fortnite.gg ID/URL, custom athena.json path, or leave blank for synced Vault',
        type: 3,
        required: false,
      },
      {
        name: 'theme',
        description: 'Visual renderer theme',
        type: 3,
        required: false,
        choices: [
          { name: 'AK47 (1:1)', value: 'ak47' },
          { name: 'AK47 Square Loadout Card', value: 'ak47_square' },
          { name: 'Fortnite.gg Grid', value: 'fortnite_gg' },
        ],
      },
      {
        name: 'category',
        description: 'Category section filter',
        type: 3,
        required: false,
        choices: [
          { name: 'All', value: 'all' },
          { name: 'Outfits', value: 'outfits' },
          { name: 'Pickaxes', value: 'pickaxes' },
          { name: 'Back Blings', value: 'back_blings' },
          { name: 'Gliders', value: 'gliders' },
          { name: 'Emotes', value: 'emotes' },
          { name: 'Wraps', value: 'wraps' },
          { name: 'Kicks', value: 'kicks' },
          { name: 'Vehicles', value: 'vehicles' },
          { name: 'Jam Tracks', value: 'jam_tracks' },
          { name: 'Extras', value: 'extras' },
          { name: 'Exclusives', value: 'exclusives' },
        ],
      },
      {
        name: 'sort',
        description: 'Item sort order',
        type: 3,
        required: false,
        choices: [
          { name: 'Rarity', value: 'rarity' },
          { name: 'Price (V-Bucks)', value: 'price' },
          { name: 'Season', value: 'season' },
          { name: 'Alphabetical', value: 'alphabetical' },
        ],
      },
      {
        name: 'season',
        description: 'Filter by Chapter or Season (Fortnite.gg style)',
        type: 3,
        required: false,
        choices: [
          { name: 'All Seasons', value: 'all' },
          { name: 'Chapter 1 (S1–SX)', value: 'ch1' },
          { name: 'Chapter 2 (S1–S8)', value: 'ch2' },
          { name: 'Chapter 3 (S1–S4)', value: 'ch3' },
          { name: 'Chapter 4 (S1–OG)', value: 'ch4' },
          { name: 'Chapter 5 (S1–Remix)', value: 'ch5' },
          { name: 'Chapter 6 (S1–S6)', value: 'ch6' },
          { name: 'Chapter 7 (S1–S5)', value: 'ch7' },
          { name: 'Chapter 8 (S1)', value: 'ch8' },
          { name: 'Ch1 Season 1', value: 's1' },
          { name: 'Ch1 Season 2', value: 's2' },
          { name: 'Ch1 Season 3', value: 's3' },
          { name: 'Ch1 Season 4', value: 's4' },
          { name: 'Ch1 Season 5', value: 's5' },
          { name: 'Ch1 Season 6', value: 's6' },
          { name: 'Ch1 Season 7', value: 's7' },
          { name: 'Ch1 Season 8', value: 's8' },
          { name: 'Ch1 Season 9', value: 's9' },
          { name: 'Ch1 Season X', value: 's10' },
          { name: 'Ch2 Season 2', value: 's12' },
          { name: 'Ch2 Season 4', value: 's14' },
          { name: 'Ch4 Season OG (S27)', value: 's27' },
          { name: 'Ch2 Remix (S32)', value: 's32' },
          { name: 'Ch6 Season 1 (S33)', value: 's33' },
          { name: 'Ch8 Season 1 (S44)', value: 's44' },
        ],
      },
      {
        name: 'exclusives_only',
        description: 'Only display OG / Exclusive highlighted items',
        type: 5,
        required: false,
      },
      {
        name: 'mode',
        description: 'Optional: apply Unlock All + STW without generating an image (My Locker official released items only)',
        type: 3,
        required: false,
        choices: [
          { name: 'Unlock All + STW (My Locker official released items)', value: 'unlock_all' },
        ],
      },
    ],
  },
  {
    name: 'grant',
    description: 'Grant a Fortnite cosmetic ID to your locker (shows real Fortnite PNG)',
    type: 1,
    category: 'Game & Locker',
    example: '/grant template_id:AthenaCharacter:CID_028_Athena_Commando_F',
    options: [
      {
        name: 'template_id',
        description: 'Example: AthenaCharacter:CID_028_Athena_Commando_F',
        type: 3,
        required: true,
      },
    ],
  },
  {
    name: 'vbucks',
    description: 'Set your offline Project R V-Bucks balance',
    type: 1,
    category: 'Game & Locker',
    example: '/vbucks amount:50000',
    options: [
      {
        name: 'amount',
        description: 'V-Bucks balance (0 - 1,000,000)',
        type: 4,
        required: true,
        min_value: 0,
        max_value: 1000000,
      },
    ],
  },
  {
    name: 'peely',
    description: 'Set Solid Gold Peely (to Level 350) or Scratched 8-Ball corruption %',
    type: 1,
    category: 'Game & Locker',
    example: '/peely skin:Golden Peely percent:100',
    options: [
      {
        name: 'skin',
        description: 'Target progressive skin',
        type: 3,
        required: true,
        choices: [
          { name: 'Golden Peely', value: 'peely' },
          { name: 'Scratched 8-Ball', value: '8ball' },
        ],
      },
      {
        name: 'percent',
        description: 'Completion percentage (0 - 100)',
        type: 4,
        required: true,
        min_value: 0,
        max_value: 100,
      },
    ],
  },
  {
    name: 'shop',
    description: 'View 24h Item Shop rotation with real Fortnite PNGs or force refresh',
    type: 1,
    category: 'Shop & STW',
    example: '/shop rotate:True',
    options: [
      {
        name: 'rotate',
        description: 'Force a new deduplicated 24h Item Shop rotation',
        type: 5,
        required: false,
      },
    ],
  },
  {
    name: 'stw',
    description: 'List Save the World missions (PL 145) with real Fortnite PNGs',
    type: 1,
    category: 'Shop & STW',
    example: '/stw',
  },
  {
    name: 'shield',
    description: 'Inspect V4.0.0 Shield, redb 2.1 vault isolation, and /ws/voice status',
    type: 1,
    category: 'Diagnostics',
    example: '/shield',
  },
  {
    name: 'platform',
    description: 'Configure target device (Linux, Mac M1-M6+, Xbox Dev Mode, PS5, Laptop, Handheld)',
    type: 1,
    category: 'Launcher',
    example: '/platform device:Linux Desktop (Ubuntu / Fedora / Arch / Proton)',
    options: [
      {
        name: 'device',
        description: 'Target device profile',
        type: 3,
        required: true,
        choices: [
          { name: 'Windows Desktop (x64)', value: 'windows_desktop' },
          { name: 'Gaming Laptop (144Hz+ DX12)', value: 'gaming_laptop' },
          { name: 'Windows Handheld (ROG Ally / Legion Go / Claw)', value: 'handheld_windows' },
          { name: 'Linux Desktop (Ubuntu / Fedora / Arch / Proton)', value: 'linux_desktop' },
          { name: 'Steam Deck / Linux Handheld (SteamOS)', value: 'handheld_linux' },
          { name: 'Chromebook (ChromeOS Linux / Crostini / Android)', value: 'chromebook' },
          { name: 'Mac (Apple Silicon M1-M6+ & Intel)', value: 'mac_apple' },
          { name: 'Xbox Dev Mode (Series X|S / One)', value: 'xbox_dev_mode' },
          { name: 'Jailbroken PS5 (etaHEN / kstuff + Itemzflow)', value: 'ps5_jailbroken' },
        ],
      },
      {
        name: 'host_ip',
        description: 'Private LAN IP of host Mac/PC (e.g. 192.168.1.50) for Xbox Dev Mode or PS5',
        type: 3,
        required: false,
      },
    ],
  },
  {
    name: 'presets',
    description: 'Show your BR locker presets with real Fortnite PNG previews',
    type: 1,
    category: 'Game & Locker',
    example: '/presets',
  },
  {
    name: 'backpack',
    description: 'Show your STW backpack inventory & redb 2.1 vault status (real PNG)',
    type: 1,
    category: 'Shop & STW',
    example: '/backpack',
  },
  {
    name: 'claim',
    description: 'Claim STW rewards, mission alerts, or caches (real Fortnite PNG)',
    type: 1,
    category: 'Shop & STW',
    example: '/claim type:all',
    options: [
      {
        name: 'type',
        description: 'Claim type',
        type: 3,
        required: false,
        choices: [
          { name: 'All Rewards & Chests', value: 'all' },
          { name: 'Mission Alerts', value: 'alerts' },
          { name: 'Reward Caches', value: 'caches' },
        ],
      },
    ],
  },
  {
    name: 'stwshop',
    description: 'Save the World daily shop with real Fortnite PNGs',
    type: 1,
    category: 'Shop & STW',
    example: '/stwshop action:view',
    options: [
      {
        name: 'action',
        description: 'Shop action',
        type: 3,
        required: false,
        choices: [
          { name: 'View Shop', value: 'view' },
          { name: 'Buy All Items', value: 'buyall' },
        ],
      },
    ],
  },
  {
    name: 'stw-quests',
    description: 'Save the World quest log & details with real Fortnite PNGs',
    type: 1,
    category: 'Shop & STW',
    example: '/stw-quests mode:view',
    options: [
      {
        name: 'mode',
        description: 'Quest action',
        type: 3,
        required: false,
        choices: [
          { name: 'View Quest Log', value: 'view' },
          { name: 'Quest Details', value: 'detail' },
        ],
      },
    ],
  },
  {
    name: 'sites',
    description: 'Static Online Site, Offline Standalone Site, and GitHub release links',
    type: 1,
    category: 'Launcher',
    example: '/sites',
  },
  {
    name: 'dataminer',
    description: 'Check V4.0.0 dataminer keyring, timeline overrides, banner catalog, and hardware profile',
    type: 1,
    category: 'Diagnostics',
    example: '/dataminer',
  },
  {
    name: 'shop-rotate',
    description: 'Force a fresh deduplicated 24h Item Shop rotation (Admin)',
    type: 1,
    category: 'Shop & STW',
    example: '/shop-rotate',
  },
  {
    name: 'revoke',
    description: 'Remove a cosmetic template ID from the locker (Admin)',
    type: 1,
    category: 'Game & Locker',
    example: '/revoke template_id:CID_028_Athena_Commando_F_RenegadeRaider',
    options: [
      {
        name: 'template_id',
        description: 'Cosmetic template ID to remove',
        type: 3,
        required: true,
      },
    ],
  },
  {
    name: 'event',
    description: 'Toggle a calendar timeline event flag on or off (Admin)',
    type: 1,
    category: 'Shop & STW',
    example: '/event name:Event_Winterfest active:true',
    options: [
      {
        name: 'name',
        description: 'Event flag name (letters, digits, _, ., -)',
        type: 3,
        required: true,
      },
      {
        name: 'active',
        description: 'Enable or disable the event',
        type: 5,
        required: true,
      },
    ],
  },
  {
    name: 'playlist',
    description: 'Override or clear the active playlist in timeline config (Admin)',
    type: 1,
    category: 'Game & Locker',
    example: '/playlist playlist_id:Playlist_DefaultSolo',
    options: [
      {
        name: 'playlist_id',
        description: 'Playlist ID, or "clear" to remove override',
        type: 3,
        required: true,
      },
    ],
  },
  {
    name: 'owner',
    description: 'Owner-only private control command (ephemeral response)',
    type: 1,
    category: 'Diagnostics',
    example: '/owner action:overview',
    options: [
      {
        name: 'action',
        description: 'Owner action to run privately',
        type: 3,
        required: true,
        choices: [
          { name: 'Private Overview', value: 'overview' },
          { name: 'Sync athena_profile.json', value: 'sync' },
          { name: 'Clear Timeline Events', value: 'clear-events' },
          { name: 'Lift Shop Lockout', value: 'lift-lockout' },
          { name: 'Mode: Unlock All', value: 'mode-unlock' },
          { name: 'Mode: Progression', value: 'mode-progress' },
        ],
      },
    ],
  },
  {
    name: 'preset',
    description: 'Load curated Unreal #1 & OG locker presets (Preset 1: Black/Gold & Cosmic, Preset 2: OG Galaxy)',
    type: 1,
    category: 'Game & Locker',
    example: '/preset id:preset_1',
    options: [
      {
        name: 'id',
        description: 'Preset ID or number (preset_1, preset_2, preset_3, preset_4)',
        type: 3,
        required: true,
        choices: [
          { name: 'Preset 1: #1 Rarest Black, Gold & Cosmic (Unreal)', value: 'preset_1' },
          { name: 'Preset 2: OG Galaxy & Midas Prestige (Unreal)', value: 'preset_2' },
          { name: 'Preset 3: Renegade Raider & Black Shield (OG S1/S2)', value: 'preset_3' },
          { name: 'Preset 4: STW Ultimate Founder Prestige', value: 'preset_4' },
        ],
      },
    ],
  },
  {
    name: 'equip',
    description: 'Equip an item to your active locker loadout (character, backpack, pickaxe, glider, wrap, etc.)',
    type: 1,
    category: 'Game & Locker',
    example: '/equip slot:character template_id:AthenaCharacter:CID_017_Athena_Commando_M',
    options: [
      {
        name: 'slot',
        description: 'Locker loadout slot to equip',
        type: 3,
        required: true,
        choices: [
          { name: 'Outfit / Character', value: 'character' },
          { name: 'Back Bling', value: 'backpack' },
          { name: 'Pickaxe', value: 'pickaxe' },
          { name: 'Glider', value: 'glider' },
          { name: 'Emote / Dance', value: 'emote' },
          { name: 'Item Wrap', value: 'wrap' },
          { name: 'Kicks / Shoes', value: 'shoes' },
          { name: 'Companion / Sidekick', value: 'companion' },
          { name: 'Sprite', value: 'sprite' },
        ],
      },
      {
        name: 'template_id',
        description: 'Cosmetic template ID (e.g. AthenaCharacter:CID_017_Athena_Commando_M)',
        type: 3,
        required: true,
      },
    ],
  },
  {
    name: 'grant-all-clean',
    description: 'Grant all released clean cosmetics to locker without dev/test/unreleased items',
    type: 1,
    category: 'Game & Locker',
    example: '/grant-all-clean',
  },
  {
    name: 'stw-profile',
    description: 'Show Save the World Commander profile (PL 145, Ultimate Founder, F.O.R.T. stats 3240, Superchargers)',
    type: 1,
    category: 'Shop & STW',
    example: '/stw-profile',
  },
  {
    name: 'stw-grant',
    description: 'Grant a Save the World schematic, hero, or survivor with max 144 level and godroll perks',
    type: 1,
    category: 'Shop & STW',
    example: '/stw-grant item_name:Nocturno type:schematic',
    options: [
      {
        name: 'item_name',
        description: 'Name of the STW item (e.g. Nocturno, Grave Digger, Mythic Storm King)',
        type: 3,
        required: true,
      },
      {
        name: 'type',
        description: 'STW item type',
        type: 3,
        required: false,
        choices: [
          { name: 'Weapon Schematic', value: 'schematic' },
          { name: 'Hero', value: 'hero' },
          { name: 'Survivor', value: 'survivor' },
          { name: 'Lead Survivor', value: 'lead_survivor' },
        ],
      },
    ],
  },
  {
    name: 'stw-founder',
    description: 'Grant Founder status tier (Standard, Deluxe, Super Deluxe, Limited, Ultimate Founder)',
    type: 1,
    category: 'Shop & STW',
    example: '/stw-founder tier:ultimate',
    options: [
      {
        name: 'tier',
        description: 'Founder tier to grant',
        type: 3,
        required: true,
        choices: [
          { name: 'Ultimate Founder', value: 'ultimate' },
          { name: 'Limited Edition Founder', value: 'limited' },
          { name: 'Super Deluxe Founder', value: 'super_deluxe' },
          { name: 'Deluxe Founder', value: 'deluxe' },
          { name: 'Standard Founder', value: 'standard' },
        ],
      },
    ],
  },
  {
    name: 'stw-pickaxes',
    description: 'Unlock all 7 Save the World Campaign Upgrade Pickaxes for Battle Royale locker',
    type: 1,
    category: 'Shop & STW',
    example: '/stw-pickaxes',
  },
  {
    name: 'stw-banners',
    description: 'Unlock all Save the World Founder, Mythic Storm King, and Frostnite 128 Endurance banners',
    type: 1,
    category: 'Shop & STW',
    example: '/stw-banners',
  },
  {
    name: 'stw-autosquad',
    description: 'Auto-configure and optimize all 8 Survivor Squads for PL 145',
    type: 1,
    category: 'Shop & STW',
    example: '/stw-autosquad',
  },
  {
    name: 'stw-claim-daily',
    description: 'Claim STW Daily Login Founder V-Bucks reward and all active daily quests',
    type: 1,
    category: 'Shop & STW',
    example: '/stw-claim-daily',
  },
  {
    name: 'bot',
    description: 'Local lobby bots: spawn, gear up, party control and device-auth vault',
    type: 1,
    category: 'Lobby Bots',
    example: '/bot spawn mode:virtual name:Helper',
    options: [
      {
        name: 'spawn',
        description: 'Spawn a lobby bot on the local backend',
        type: 1,
        options: [
          {
            name: 'mode',
            description: 'Bot mode (default: virtual, zero setup)',
            type: 3,
            required: false,
            choices: [
              { name: 'Virtual (zero setup)', value: 'virtual' },
              { name: 'Linked (vault account)', value: 'linked' },
            ],
          },
          { name: 'name', description: 'Bot display name', type: 3, required: false },
          { name: 'vault_label', description: 'Vault label or id (linked mode)', type: 3, required: false },
          { name: 'preset', description: 'Preset name or id', type: 3, required: false },
        ],
      },
      {
        name: 'link',
        description: 'Link and encrypt Epic device auth (admin only, ephemeral)',
        type: 1,
        options: [
          { name: 'label', description: 'Vault label', type: 3, required: true },
          { name: 'account_id', description: 'Epic account id', type: 3, required: true },
          { name: 'device_id', description: 'Device auth device id', type: 3, required: true },
          { name: 'secret', description: 'Device auth secret', type: 3, required: true },
        ],
      },
      {
        name: 'unlink',
        description: 'Wipe a stored device auth entry (admin only, ephemeral)',
        type: 1,
        options: [{ name: 'label', description: 'Vault label or id', type: 3, required: true }],
      },
      {
        name: 'stop',
        description: 'Stop a lobby bot',
        type: 1,
        options: [{ name: 'bot_id', description: 'Bot id or name (default: first bot)', type: 3, required: false }],
      },
      { name: 'status', description: 'Show the local lobby bot fleet', type: 1 },
      {
        name: 'skin',
        description: 'Change the bot outfit',
        type: 1,
        options: [
          { name: 'query', description: 'Cosmetic name, bare id or template id', type: 3, required: true },
          { name: 'bot_id', description: 'Bot id or name', type: 3, required: false },
        ],
      },
      {
        name: 'backbling',
        description: 'Change the bot back bling',
        type: 1,
        options: [
          { name: 'query', description: 'Cosmetic name, bare id or template id', type: 3, required: true },
          { name: 'bot_id', description: 'Bot id or name', type: 3, required: false },
        ],
      },
      {
        name: 'pickaxe',
        description: 'Change the bot pickaxe',
        type: 1,
        options: [
          { name: 'query', description: 'Cosmetic name, bare id or template id', type: 3, required: true },
          { name: 'bot_id', description: 'Bot id or name', type: 3, required: false },
        ],
      },
      {
        name: 'emote',
        description: 'Change the bot emote',
        type: 1,
        options: [
          { name: 'query', description: 'Cosmetic name, bare id or template id', type: 3, required: true },
          { name: 'bot_id', description: 'Bot id or name', type: 3, required: false },
        ],
      },
      {
        name: 'kicks',
        description: 'Change the bot kicks',
        type: 1,
        options: [
          { name: 'query', description: 'Cosmetic name, bare id or template id', type: 3, required: true },
          { name: 'bot_id', description: 'Bot id or name', type: 3, required: false },
        ],
      },
      {
        name: 'style',
        description: 'Set bot level, crown wins and platform badge',
        type: 1,
        options: [
          { name: 'level', description: 'Level 1 - 1000', type: 4, required: false, min_value: 1, max_value: 1000 },
          { name: 'crowns', description: 'Crown wins 0 - 9999', type: 4, required: false, min_value: 0, max_value: 9999 },
          {
            name: 'platform',
            description: 'Platform badge',
            type: 3,
            required: false,
            choices: [
              { name: 'Windows', value: 'WIN' },
              { name: 'PlayStation 5', value: 'PS5' },
              { name: 'Xbox Series X|S', value: 'XSX' },
              { name: 'Switch', value: 'SWT' },
              { name: 'iOS', value: 'IOS' },
              { name: 'Android', value: 'AND' },
            ],
          },
          { name: 'bot_id', description: 'Bot id or name', type: 3, required: false },
        ],
      },
      {
        name: 'party',
        description: 'Remote party control for a local bot',
        type: 1,
        options: [
          {
            name: 'action',
            description: 'Party action',
            type: 3,
            required: true,
            choices: [
              { name: 'Ready', value: 'ready' },
              { name: 'Unready', value: 'unready' },
              { name: 'Leave', value: 'leave' },
              { name: 'Promote', value: 'promote' },
              { name: 'Kick', value: 'kick' },
              { name: 'Join', value: 'join' },
            ],
          },
          { name: 'target', description: 'Target account (or leader for join)', type: 3, required: false },
          { name: 'bot_id', description: 'Bot id or name', type: 3, required: false },
        ],
      },
      {
        name: 'mode',
        description: 'Set bot automation mode',
        type: 1,
        options: [
          {
            name: 'mode',
            description: 'Automation mode',
            type: 3,
            required: true,
            choices: [
              { name: 'Bot Lobby (leave on launch)', value: 'bot_lobby' },
              { name: 'Stay in Match', value: 'stay_in_match' },
              { name: 'AFK Hub', value: 'afkhub' },
            ],
          },
          { name: 'bot_id', description: 'Bot id or name', type: 3, required: false },
        ],
      },
      {
        name: 'whitelist',
        description: 'Manage the bot whitelist',
        type: 1,
        options: [
          {
            name: 'action',
            description: 'Whitelist action',
            type: 3,
            required: true,
            choices: [
              { name: 'Add', value: 'add' },
              { name: 'Remove', value: 'remove' },
              { name: 'List', value: 'list' },
            ],
          },
          { name: 'username', description: 'Username for add/remove', type: 3, required: false },
          { name: 'bot_id', description: 'Bot id or name', type: 3, required: false },
        ],
      },
      {
        name: 'chat',
        description: 'Send a party chat command to the bot',
        type: 1,
        options: [
          { name: 'message', description: 'Chat line or !command', type: 3, required: true },
          { name: 'bot_id', description: 'Bot id or name', type: 3, required: false },
        ],
      },
    ],
  },
  {
    name: 'stw-exclusives',
    description: 'Browse, inspect, grant, or max Save the World Founder, Platform, Event & Mythic items',
    type: 1,
    category: 'Shop & STW',
    example: '/stw-exclusives grant user:ProjectRUser bundle:founders_ultimate',
    options: [
      {
        name: 'list',
        description: 'List verified retail STW exclusives & render PNG showcase card',
        type: 1,
        options: [
          {
            name: 'category',
            description: 'Optional category filter',
            type: 3,
            required: false,
            choices: [
              { name: "Founder's Packs", value: 'founders' },
              { name: 'Platform & Promotional (PS+/Xbox/Twitch/Battle Breakers)', value: 'platform_promo' },
              { name: 'STW Starter Packs', value: 'starter_packs' },
              { name: 'Storm King Mythics, Birthday & Event', value: 'event_mythics' },
              { name: 'Cross-Mode BR Founder Cosmetics', value: 'cross_mode_br' },
            ],
          },
        ],
      },
      {
        name: 'grant',
        description: 'Grant a verified STW exclusive bundle (Admin/Mod in Online Progression; open in Sandbox)',
        type: 1,
        options: [
          {
            name: 'user',
            description: 'Target account ID or Discord user',
            type: 3,
            required: true,
          },
          {
            name: 'bundle',
            description: 'Exclusive bundle key',
            type: 3,
            required: true,
            choices: [
              { name: "Founder's Ultimate (Nocturno + All Limited Pairs + BR)", value: 'founders_ultimate' },
              { name: "Founder's Limited (4 Class Packs + Revolt + BR)", value: 'founders_limited' },
              { name: 'Platform Exclusives (PS+ / Xbox / Twitch / Promos)', value: 'platform_ps_xbox' },
              { name: 'All STW Starter Packs (Metal Team Leader -> Vinderbot)', value: 'starter_packs_all' },
              { name: 'Battle Breakers (Razor, Kurohomura, Arcade Banner)', value: 'battle_breakers' },
              { name: 'Birthday Brigade Heroes & Cake Sploder', value: 'birthday_heroes' },
              { name: 'Mythic Storm King (All 5 MSK Schematics)', value: 'storm_king_mythics' },
            ],
          },
        ],
      },
      {
        name: 'inspect',
        description: 'Inspect an STW Founder/exclusive item & render its verified PNG card',
        type: 1,
        options: [
          {
            name: 'item_id',
            description: 'Item name or template ID (e.g. Nocturno, Blazing Masamune, Razor)',
            type: 3,
            required: true,
          },
        ],
      },
      {
        name: 'max',
        description: 'Max STW inventory, all Mythics, PL 145 Survivor Squads, and Sandbox modded weapons',
        type: 1,
        options: [
          {
            name: 'include_modded',
            description: 'Include Offline/Sandbox double-element & PL 144 presets (default true)',
            type: 5,
            required: false,
          },
        ],
      },
      {
        name: 'max-inventory',
        description: 'All-in-One cross-era STW max (PL 130/144, 240/160 caps, zero TBD/dupes/PH) + 1920x1080 PNG',
        type: 1,
        options: [
          {
            name: 'tier',
            description: 'Power level tier mode',
            type: 3,
            required: false,
            choices: [
              { name: 'Auto-Era Max', value: 'auto_era_max' },
              { name: 'PL 130 (Legacy Cap)', value: 'pl_130' },
              { name: 'PL 144 (Supercharged)', value: 'pl_144' },
            ],
          },
          {
            name: 'perks',
            description: 'Schematic perk preset',
            type: 3,
            required: false,
            choices: [
              { name: 'Standard God-Roll', value: 'standard_godroll' },
              { name: 'Legacy Dual-Element (Sandbox)', value: 'legacy_double_element' },
              { name: 'Modded 6x God-Roll (Sandbox)', value: 'modded_6x_godroll' },
            ],
          },
          {
            name: 'founders',
            description: "Include Founder's Pack exclusives (default true)",
            type: 5,
            required: false,
          },
        ],
      },
      {
        name: 'drop-pack',
        description: 'Fill Backpack (up to 240 slots) with curated STW drop pack weapons/traps',
        type: 1,
        options: [
          {
            name: 'preset',
            description: 'Drop pack preset',
            type: 3,
            required: false,
            choices: [
              { name: 'All Ranged & Melee Weapons', value: 'all' },
              { name: 'Storm King Mythics', value: 'msk' },
              { name: "Founder's Exclusives", value: 'founders' },
              { name: 'All 15 Canonical Traps', value: 'traps' },
            ],
          },
        ],
      },
    ],
  },
  {
    name: 'unreleased',
    description: 'Search, diff, or sandbox-grant unreleased, TBD, NPC/boss, and scrapped cosmetics',
    type: 1,
    category: 'Game & Locker',
    example: '/unreleased search query:NPC status:DEV_NPC_BOSS_ONLY',
    options: [
      {
        name: 'search',
        description: 'Search unreleased, TBD, NPC/boss, or scrapped archive entries',
        type: 1,
        options: [
          { name: 'query', description: 'Search name, templateId, or season', type: 3, required: true },
          {
            name: 'status',
            description: 'Release status bucket filter',
            type: 3,
            required: false,
            choices: [
              { name: 'Encrypted Pak', value: 'UNRELEASED_ENCRYPTED' },
              { name: 'Decrypted Leak', value: 'UNRELEASED_DECRYPTED' },
              { name: 'TBD & Test', value: 'TBD_PLACEHOLDER' },
              { name: 'NPC / Boss / Cine', value: 'DEV_NPC_BOSS_ONLY' },
              { name: 'Scrapped', value: 'SCRAPPED_REMOVED' },
            ],
          },
          { name: 'category', description: 'Cosmetic category (Outfits, Emotes, Pickaxes, etc.)', type: 3, required: false },
        ],
      },
      {
        name: 'grant',
        description: 'Grant one unreleased item or all sandbox items to an account (isolated from CleanAll)',
        type: 1,
        options: [
          { name: 'user', description: 'Target account ID or display name', type: 3, required: true },
          { name: 'template_id', description: 'Template ID or "all"', type: 3, required: true },
        ],
      },
      {
        name: 'diff',
        description: 'Compare unreleased archive entries between two build versions',
        type: 1,
        options: [
          { name: 'old_build', description: 'Starting build version (e.g. 28.00)', type: 3, required: true },
          { name: 'new_build', description: 'Target build version (e.g. 44.10)', type: 3, required: true },
        ],
      },
    ],
  },
  {
    name: 'fngg',
    description: 'Generate a shareable Fortnite.gg locker link with all synced cosmetics & Founder stats',
    type: 1,
    category: 'Game & Locker',
    example: '/fngg user:[EPIC] Player',
    options: [
      {
        name: 'user',
        description: 'Optional: Epic account ID or display name (default: active connected account)',
        type: 3,
        required: false,
      },
    ],
  },
  {
    name: 'check',
    description: 'Render an all-in-one 2K composite PNG locker & STW check for your connected account',
    type: 1,
    category: 'Game & Locker',
    example: '/check view:exclusives',
    options: [
      {
        name: 'user',
        description: 'Optional: player display name or account ID',
        type: 3,
        required: false,
      },
      {
        name: 'view',
        description: 'Composite PNG layout mode',
        type: 3,
        required: false,
        choices: [
          { name: 'All-in-One Summary', value: 'summary' },
          { name: 'Full Locker', value: 'full' },
          { name: 'Exclusives & OG Only', value: 'exclusives' },
          { name: 'STW Deep Dive', value: 'stw' },
        ],
      },
    ],
  },
  {
    name: 'checkall',
    description: 'Inspect all 28 cosmetic + STW categories with ownership breakdown',
    type: 1,
    category: 'Game & Locker',
    example: '/checkall scope:all',
    options: [
      {
        name: 'scope',
        description: 'Filter scope',
        type: 3,
        required: false,
        choices: [
          { name: 'All (BR + STW)', value: 'all' },
          { name: 'Locker Only', value: 'locker' },
          { name: 'STW Only', value: 'stw' },
        ],
      },
      {
        name: 'category',
        description: 'Category filter (or summary)',
        type: 3,
        required: false,
      },
      {
        name: 'user',
        description: 'Optional: player display name or account ID',
        type: 3,
        required: false,
      },
    ],
  },
  {
    name: 'login',
    description: 'Connect your Epic account to Project R backend & AK47 1:1 Discord bot (ephemeral, AES-256-GCM)',
    type: 1,
    category: 'Game & Locker',
    example: '/login account_id:<epic_id> display_name:[EPIC] Player',
    options: [
      {
        name: 'account_id',
        description: 'Your Epic Games Account ID (32-hex ID or username)',
        type: 3,
        required: false,
      },
      {
        name: 'display_name',
        description: 'Display name (e.g. [EPIC] Player)',
        type: 3,
        required: false,
      },
      {
        name: 'device_id',
        description: 'Optional Epic Device Auth device_id',
        type: 3,
        required: false,
      },
      {
        name: 'secret',
        description: 'Optional Epic Device Auth secret (stored AES-256-GCM encrypted)',
        type: 3,
        required: false,
      },
      {
        name: 'auth_code',
        description: 'Optional Epic Authorization Code (requires server OAuth client)',
        type: 3,
        required: false,
      },
      {
        name: 'bind_to_backend',
        description: 'Bind as active account on Project R backend (:3551) & Discord bot (default true)',
        type: 5,
        required: false,
      },
    ],
  },
  {
    name: 'accounts',
    description: 'List saved Epic/checker accounts or switch active backend profile',
    type: 1,
    category: 'Game & Locker',
    example: '/accounts switch:<epic_account_id>',
    options: [
      {
        name: 'switch',
        description: 'Account ID to set active across backend & Discord bot',
        type: 3,
        required: false,
      },
    ],
  },
  {
    name: 'privacy',
    description: 'Toggle hiding Display Name, Account ID, and V-Bucks on checker PNGs',
    type: 1,
    category: 'Game & Locker',
    example: '/privacy hide_name:false hide_id:true hide_vbucks:false',
    options: [
      { name: 'hide_name', description: 'Hide Display Name', type: 5, required: false },
      { name: 'hide_id', description: 'Hide Account ID', type: 5, required: false },
      { name: 'hide_vbucks', description: 'Hide V-Bucks balance', type: 5, required: false },
    ],
  },
];

function readProjectRTomlClientId(): string {
  try {
    const raw = fs.readFileSync(path.resolve('ProjectR.toml'), 'utf8');
    const match = raw.match(/\[discord\][\s\S]*?client_id\s*=\s*"([^"]+)"/);
    return match?.[1] || '1290000000000000000';
  } catch {
    return '1290000000000000000';
  }
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '12mb' }));
app.use(cookieParser());

const PUBLIC_API_PATHS = new Set([
  '/api/bot/config',
  '/api/bot/commands',
  '/api/auth/url',
  '/api/bot/invite-url',
  '/api/auth/status',
  '/api/auth/logout',
]);

function isLoopbackAddress(address: string | undefined): boolean {
  if (!address) return false;
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

interface RateBucket {
  hits: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();

function rateLimit(req: express.Request, res: express.Response, maxHits: number, windowMs: number): boolean {
  const address = req.socket.remoteAddress || req.ip || 'unknown';
  const routeGroup =
    req.path === '/api/auth/url' || req.path === '/api/bot/invite-url'
      ? req.path
      : req.path.startsWith('/auth/callback')
        ? 'oauth-callback'
        : req.path.startsWith('/api/downloads/')
          ? 'downloads'
          : 'api';
  const key = `${address}:${routeGroup}`;
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    rateBuckets.set(key, { hits: 1, resetAt: now + windowMs });
    return true;
  }
  bucket.hits += 1;
  if (bucket.hits > maxHits) {
    res.setHeader('Retry-After', Math.ceil((bucket.resetAt - now) / 1000));
    res.status(429).json({ error: 'Too many requests.' });
    return false;
  }
  return true;
}

function isPublicApiPath(req: express.Request): boolean {
  if (req.method === 'GET' && req.path.startsWith('/api/downloads/')) return true;
  if (req.method === 'GET' && req.path.startsWith('/auth/callback')) return true;
  if (req.path.startsWith('/api/vault')) return true;
  if (req.path.startsWith('/api/launcher')) return true;
  if (req.path.startsWith('/api/locker') || req.path.startsWith('/api/checker') || req.path.startsWith('/api/epic') || req.path.startsWith('/api/catalog/unreleased') || req.path.startsWith('/api/stw/locker') || req.path.startsWith('/api/stw/exclusives')) return true;
  if (req.path.startsWith('/api/projectr') || req.path.startsWith('/api/project/')) return true;
  if (req.path.startsWith('/api/v1/discovery/') || req.path.startsWith('/favorites/api/') || req.path.startsWith('/statsproxy/') || req.path.startsWith('/events/api/') || req.path.startsWith('/fortnite/api/game/v2/leaderboards/')) return true;
  if (req.path.startsWith('/api/voice/')) return true;
  if (req.path.startsWith('/api/dataminer')) return true;
  if (req.path.startsWith('/api/lobby-bots')) return true;
  if (req.path.startsWith('/api/backend')) return true;
  if (req.path.startsWith('/api/social')) return true;
  if (
    req.path.startsWith('/api/v1/discovery/') ||
    req.path.startsWith('/favorites/api/') ||
    req.path.startsWith('/statsproxy/') ||
    req.path.startsWith('/events/api/') ||
    req.path.startsWith('/fortnite/api/game/v2/leaderboards/') ||
    req.path === '/discovery/api/v2/discovery/surface'
  ) return true;
  if (req.method === 'GET' && req.path.startsWith('/api/assets/png/')) return true;
  if (req.path.startsWith('/api/admin/aes')) return true;
  return PUBLIC_API_PATHS.has(req.path);
}

app.use((req, res, next) => {
  if (req.path === '/api/auth/url' || req.path === '/api/bot/invite-url') {
    if (!rateLimit(req, res, 10, 10 * 60 * 1000)) return;
  } else if (req.path.startsWith('/auth/callback') || req.path.startsWith('/api/downloads/')) {
    if (!rateLimit(req, res, 30, 60 * 1000)) return;
  } else if (req.path.startsWith('/api/')) {
    if (!rateLimit(req, res, 120, 60 * 1000)) return;
  }

  if (!req.path.startsWith('/api/') || isPublicApiPath(req)) {
    next();
    return;
  }

  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  if (!getSessionEntry(sid)) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (!isAllowedRequestOrigin(req.headers.origin) && req.method !== 'GET') {
    res.status(403).json({ error: 'Forbidden.' });
    return;
  }
  next();
});

function hasExactJsonKeys(body: unknown, allowedKeys: string[]): body is Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false;
  return Object.keys(body).every((key) => allowedKeys.includes(key));
}

const BASE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  partitioned: true,
  path: '/',
};

const STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  partitioned: true,
  path: '/',
};

interface CommandSyncSummary {
  ok: boolean;
  count: number;
  syncedGuilds: Array<{ name: string; ok: boolean }>;
  syncedAt: string;
  error?: string;
}

let lastCommandSync: CommandSyncSummary | null = null;

setupDataminerRoutes(app);

// Return public setup metadata (never expose secrets)
app.get('/api/bot/config', (_req, res) => {
  const clientId = process.env['DISCORD_CLIENT_ID'] || '';
  const clientSecret = process.env['DISCORD_CLIENT_SECRET'] || '';
  const botToken = process.env['DISCORD_BOT_TOKEN'] || '';
  res.json({
    oauthConfigured: Boolean(clientId && clientSecret),
    hasBotToken: Boolean(botToken.trim()),
    configuredClientId: clientId,
    tomlClientId: readProjectRTomlClientId(),
    redirectUri: getRedirectUri('/auth/callback'),
    commandCount: DISCORD_SLASH_COMMANDS.length,
    lastCommandSync,
    gatewayStatus: getBotGatewayStatus(),
  });
});

// Return canonical Discord slash commands supported by ProjectR-Bot.exe
app.get('/api/bot/commands', (_req, res) => {
  res.json({
    hasBotToken: Boolean((process.env['DISCORD_BOT_TOKEN'] || '').trim()),
    commands: DISCORD_SLASH_COMMANDS,
  });
});

// Direct allowlisted downloads for one-click installer scripts & pre-configured ProjectR.toml
const DOWNLOAD_ALLOWLIST: Record<string, { diskPath: string; contentType: string; downloadName: string }> = {
  'Install-ProjectR.bat': {
    diskPath: 'installers/Install-ProjectR.bat',
    contentType: 'application/octet-stream',
    downloadName: 'Install-ProjectR.bat',
  },
  'Install-ProjectR.command': {
    diskPath: 'installers/Install-ProjectR.command',
    contentType: 'application/octet-stream',
    downloadName: 'Install-ProjectR.command',
  },
  'install-projectr.sh': {
    diskPath: 'installers/install-projectr.sh',
    contentType: 'text/x-shellscript; charset=utf-8',
    downloadName: 'install-projectr.sh',
  },
  'ProjectR-Setup.iss': {
    diskPath: 'installers/ProjectR-Setup.iss',
    contentType: 'text/plain; charset=utf-8',
    downloadName: 'ProjectR-Setup.iss',
  },
  'ProjectR.toml': {
    diskPath: 'ProjectR.toml',
    contentType: 'text/plain; charset=utf-8',
    downloadName: 'ProjectR.toml',
  },
};

app.get('/api/downloads/:file', (req, res) => {
  const fileKey = String(req.params['file'] || '');
  const entry = DOWNLOAD_ALLOWLIST[fileKey];
  if (!entry) {
    res.status(404).json({ error: 'Requested installer file not found.' });
    return;
  }
  const resolved = path.resolve(entry.diskPath);
  if (!fs.existsSync(resolved)) {
    res.status(404).json({ error: 'File unavailable on server.' });
    return;
  }
  let body = fs.readFileSync(resolved, 'utf8');
  if (fileKey === 'ProjectR.toml') {
    const clientId = (process.env['DISCORD_CLIENT_ID'] || '').trim();
    if (isSnowflake(clientId)) {
      body = body.replace(/client_id\s*=\s*"[^"]+"/, `client_id = "${clientId}"`);
    }
  }
  res.setHeader('Content-Type', entry.contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${entry.downloadName}"`);
  res.send(body);
});

function enrichVaultWithIcons(vault: ReturnType<typeof getVault>) {
  return {
    ...vault,
    grantedItems: vault.grantedItems.map((item) => ({
      ...item,
      iconUrl: item.iconUrl?.includes('fortnite.gg/img/items/')
        ? item.iconUrl
        : resolveCosmeticPngUrl(item.templateId, item.name, item.iconUrl || ''),
    })),
    shopOffers: vault.shopOffers.map((offer) => ({
      ...offer,
      iconUrl: offer.iconUrl?.includes('fortnite.gg/img/items/')
        ? offer.iconUrl
        : resolveCosmeticPngUrl(offer.templateId, offer.title, offer.iconUrl || ''),
    })),
  };
}

function buildSpritePayload(vault: ReturnType<typeof getVault>) {
  const sprites = getChapterSpritesCatalog(vault.spriteProgress || {}, vault.progressionMode);
  let collected = 0;
  let fullyMastered = 0;
  for (const s of sprites) {
    if (s.status === 'collected') collected += 1;
    if (s.status === 'fully_mastered') {
      collected += 1;
      fullyMastered += 1;
    }
  }
  return {
    sprites,
    spriteSummary: {
      total: sprites.length,
      collected,
      fullyMastered,
      unlockAllActive: vault.progressionMode === 'unlock_all',
    },
  };
}

// Persistent Cloud/Portal Locker & Stats API (works without launching the game)
app.get('/api/vault', (_req, res) => {
  const vault = getVault();
  const spriteData = buildSpritePayload(vault);
  res.json({
    vault: enrichVaultWithIcons(vault),
    stwMissions: STW_MISSIONS,
    gatewayStatus: getBotGatewayStatus(),
    cacheStats: getCosmeticCacheStats(),
    ...spriteData,
  });
});

const RAIKA_MAX_RAW_JSON_BYTES = 10 * 1024 * 1024;

app.get('/api/vault/raika/export', (_req, res) => {
  const candidates = [
    path.resolve('ProjectR_Data', 'raika-account.json'),
    path.resolve('public', 'devsite', 'raika-account.json'),
  ];
  const filePath = candidates.find((candidate) => fs.existsSync(candidate));
  if (!filePath) {
    res.status(404).json({ error: 'No converted Raika JSON is available yet.' });
    return;
  }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="raika-account.json"');
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(filePath);
});

app.get('/api/vault/raika/status', async (_req, res) => {
  const envConfigured = Boolean((process.env.RAIKA_API_KEY || '').trim());
  const envBaseUrl = (process.env.RAIKA_BASE_URL || '').trim() || 'https://api.raika.gg';
  const upstream = await callAdminBackend(
    '/api/projectr/raika/status',
    'GET',
    undefined,
    undefined,
    4000,
  );
  if (upstream.status === 0) {
    res.json({
      ok: true,
      apiKeyConfigured: envConfigured,
      backendReachable: false,
      baseUrl: envBaseUrl,
      checkEndpoint: '/v1/checks',
      authHeader: 'both',
      message: 'ProjectR-Backend is offline. API sync requires the local backend.',
    });
    return;
  }
  if (!upstream.ok) {
    const upstreamError = String(upstream.body.error || `Backend returned HTTP ${upstream.status}`);
    if (upstream.status === 404 && upstreamError.includes('Admin route not found')) {
      res.json({
        ok: true,
        apiKeyConfigured: envConfigured,
        backendReachable: false,
        baseUrl: envBaseUrl,
        checkEndpoint: '/v1/checks',
        authHeader: 'both',
        message:
          'The portal built-in fallback backend is active. Start ProjectR-Backend to use Raika API sync and imports.',
      });
      return;
    }
    res.status(upstream.status).json({
      ok: false,
      error: upstreamError,
      apiKeyConfigured: envConfigured,
      backendReachable: true,
    });
    return;
  }
  const serverConfigured = upstream.body.configured === true || upstream.body.api_key_configured === true;
  // Never forward an API key; only report whether the server has one configured.
  res.json({
    ok: true,
    apiKeyConfigured: serverConfigured || envConfigured,
    backendReachable: true,
    baseUrl: String(upstream.body.base_url || envBaseUrl),
    checkEndpoint: String(upstream.body.check_endpoint || '/v1/checks'),
    authHeader: String(upstream.body.auth_header || 'both'),
  });
});

app.post('/api/vault/raika/import', async (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  const vault = getVault();
  const accountId = String(vault.accountId || '').trim();
  if (!accountId || !/^[A-Za-z0-9_.-]{1,64}$/.test(accountId)) {
    res.status(400).json({ ok: false, error: 'The portal vault has no valid linked account ID.' });
    return;
  }
  const raw = (req.body || {}) as Record<string, unknown>;
  const sourceRaw = raw.source;
  if (!sourceRaw || typeof sourceRaw !== 'object' || Array.isArray(sourceRaw)) {
    res.status(400).json({ ok: false, error: 'A Raika import source is required.' });
    return;
  }
  const sourceObj = sourceRaw as Record<string, unknown>;
  const sourceType = sourceObj.type;
  let source: Record<string, unknown>;
  if (sourceType === 'api_lookup') {
    const query = typeof sourceObj.query === 'string' ? sourceObj.query.trim() : '';
    const authCode =
      typeof sourceObj.authorization_code === 'string' ? sourceObj.authorization_code.trim() : '';
    if (query.length > 512 || authCode.length > 4096) {
      res.status(400).json({ ok: false, error: 'Raika API lookup input is too long.' });
      return;
    }
    if (query && !query.startsWith('chk_')) {
      res.status(400).json({
        ok: false,
        error:
          'Raika creates one-time Epic OAuth checks. Leave the field blank to start a new check, or paste a check ID starting with chk_.',
      });
      return;
    }
    if (authCode && !authCode.startsWith('chk_')) {
      res.status(400).json({
        ok: false,
        error:
          'Raika no longer accepts a raw Epic authorization code. Leave the field blank to start a new check, or paste a chk_... check ID.',
      });
      return;
    }
    source = { type: 'api_lookup', query, authorization_code: authCode || null };
  } else if (sourceType === 'raw_json') {
    if (!Object.prototype.hasOwnProperty.call(sourceObj, 'payload') || sourceObj.payload === null) {
      res.status(400).json({ ok: false, error: 'A Raika JSON payload is required.' });
      return;
    }
    let payloadBytes = 0;
    try {
      payloadBytes = Buffer.byteLength(JSON.stringify(sourceObj.payload), 'utf8');
    } catch {
      res.status(400).json({ ok: false, error: 'Raika JSON payload is not valid JSON.' });
      return;
    }
    if (payloadBytes > RAIKA_MAX_RAW_JSON_BYTES) {
      res.status(413).json({ ok: false, error: 'Raika JSON payload exceeds the 10 MB limit.' });
      return;
    }
    source = { type: 'raw_json', payload: sourceObj.payload };
  } else {
    res.status(400).json({ ok: false, error: 'Unknown Raika import source type.' });
    return;
  }
  if (raw.overwrite !== undefined && typeof raw.overwrite !== 'boolean') {
    res.status(400).json({ ok: false, error: 'overwrite must be true or false.' });
    return;
  }
  const overwrite = raw.overwrite === true;
  const buildRaw = raw.target_build;
  if (buildRaw !== undefined && buildRaw !== null && typeof buildRaw !== 'string') {
    res.status(400).json({ ok: false, error: 'target_build must be text.' });
    return;
  }
  const targetBuild = typeof buildRaw === 'string' && buildRaw.trim() ? buildRaw.trim() : '14.60';
  if (!isSupportedBuildVersion(targetBuild)) {
    res.status(400).json({ ok: false, error: 'Build version is outside supported range (OT1 - v44.10).' });
    return;
  }
  if (raw.grant_variants !== undefined && typeof raw.grant_variants !== 'boolean') {
    res.status(400).json({ ok: false, error: 'grant_variants must be true or false.' });
    return;
  }
  const grantVariants = raw.grant_variants !== false;
  let raikaImages: Record<string, unknown> | undefined;
  if (raw.images !== undefined && raw.images !== null) {
    if (typeof raw.images !== 'object' || Array.isArray(raw.images)) {
      res.status(400).json({ ok: false, error: 'images must be an object.' });
      return;
    }
    const img = raw.images as Record<string, unknown>;
    const allowedCategories = new Set([
      'outfit', 'mythic', 'all_items', 'pickaxe', 'backpack', 'glider', 'emote',
      'wrap', 'old_skins', 'shoes', 'emoji', 'spray', 'bannertoken', 'vehicle_body',
    ]);
    let categories = ['outfit', 'all_items'];
    if (img.categories !== undefined) {
      if (!Array.isArray(img.categories) || img.categories.some((c) => typeof c !== 'string')) {
        res.status(400).json({ ok: false, error: 'images.categories must be an array of strings.' });
        return;
      }
      const clean: string[] = [];
      for (const c of img.categories as string[]) {
        const low = c.trim().toLowerCase();
        if (!allowedCategories.has(low)) {
          res.status(400).json({ ok: false, error: `Unsupported Raika image category: ${low}` });
          return;
        }
        if (!clean.includes(low)) clean.push(low);
      }
      if (clean.length > 5) {
        res.status(400).json({ ok: false, error: 'Raika image generation supports at most 5 categories.' });
        return;
      }
      if (clean.length) categories = clean;
    }
    const allowedStyles = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 15]);
    const styleRaw = img.style === undefined ? 11 : Number(img.style);
    if (!Number.isInteger(styleRaw) || !allowedStyles.has(styleRaw)) {
      res.status(400).json({ ok: false, error: 'Unsupported Raika image style.' });
      return;
    }
    const formatRaw = img.format === undefined ? 'png' : String(img.format).trim().toLowerCase();
    if (!['png', 'jpeg'].includes(formatRaw)) {
      res.status(400).json({ ok: false, error: 'Raika image format must be png or jpeg.' });
      return;
    }
    const ratioRaw = img.ratio === undefined ? '1:1' : String(img.ratio).trim();
    if (!['1:1', '4:3', '3:4', '16:9', '9:16'].includes(ratioRaw)) {
      res.status(400).json({ ok: false, error: 'Unsupported Raika image ratio.' });
      return;
    }
    raikaImages = {
      categories,
      style: styleRaw,
      format: formatRaw,
      ratio: ratioRaw,
    };
  }
  const upstream = await callAdminBackend(
    `/api/project/accounts/${encodeURIComponent(accountId)}/connectors/raika`,
    'POST',
    {
      source,
      overwrite,
      target_build: targetBuild,
      grant_variants: grantVariants,
      ...(raikaImages ? { images: raikaImages } : {}),
    },
    undefined,
    20000,
  );
  if (upstream.status === 0) {
    res.status(502).json({
      ok: false,
      error: 'Local backend is not running on 127.0.0.1:3551/:3553. Start a session or the backend, then try again.',
    });
    return;
  }
  if (
    upstream.status === 404 &&
    String(upstream.body.error || '').includes('Admin route not found')
  ) {
    res.status(503).json({
      ok: false,
      code: 'rust_backend_required',
      error:
        'Raika import requires the Rust ProjectR-Backend (the portal built-in fallback backend does not call api.raika.gg). Start ProjectR-Backend and try again.',
    });
    return;
  }
  res.status(upstream.status).json(upstream.body);
});


const FNGG_MAX_JSON_BYTES = 5 * 1024 * 1024;

app.post('/api/vault/fngg/import', async (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  const vault = getVault();
  const accountId = String(vault.accountId || '').trim();
  if (!accountId || !/^[A-Za-z0-9_.-]{1,64}$/.test(accountId)) {
    res.status(400).json({ ok: false, error: 'The portal vault has no valid linked account ID.' });
    return;
  }
  const raw = (req.body || {}) as Record<string, unknown>;
  const sourceRaw = raw.source;
  if (!sourceRaw || typeof sourceRaw !== 'object' || Array.isArray(sourceRaw)) {
    res.status(400).json({ ok: false, error: 'A Fortnite.GG import source is required.' });
    return;
  }
  const sourceObj = sourceRaw as Record<string, unknown>;
  const sourceType = String(sourceObj.type || '');
  let source: Record<string, unknown>;
  if (sourceType === 'locker_url') {
    const url = typeof sourceObj.url === 'string' ? sourceObj.url.trim() : '';
    if (!url) {
      res.status(400).json({ ok: false, error: 'Enter a Fortnite.GG locker URL.' });
      return;
    }
    if (url.length > 4096) {
      res.status(400).json({ ok: false, error: 'Fortnite.GG locker URL is too long.' });
      return;
    }
    source = { type: 'locker_url', url };
  } else if (sourceType === 'fngg_json') {
    if (!Object.prototype.hasOwnProperty.call(sourceObj, 'payload') || sourceObj.payload === null) {
      res.status(400).json({ ok: false, error: 'A Fortnite.GG JSON payload is required.' });
      return;
    }
    let payloadBytes = 0;
    try {
      payloadBytes = Buffer.byteLength(JSON.stringify(sourceObj.payload), 'utf8');
    } catch {
      res.status(400).json({ ok: false, error: 'Fortnite.GG JSON payload is not valid JSON.' });
      return;
    }
    if (payloadBytes > FNGG_MAX_JSON_BYTES) {
      res.status(413).json({ ok: false, error: 'Fortnite.GG JSON payload exceeds the 5 MB limit.' });
      return;
    }
    source = { type: 'fngg_json', payload: sourceObj.payload };
  } else if (sourceType === 'cosmetic_ids') {
    const ids = Array.isArray(sourceObj.ids)
      ? sourceObj.ids
          .map((v) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : ''))
          .filter((v) => v.length > 0)
      : [];
    if (ids.length === 0) {
      res.status(400).json({ ok: false, error: 'Provide at least one Fortnite.GG cosmetic ID.' });
      return;
    }
    if (ids.length > 10000) {
      res.status(400).json({ ok: false, error: 'Too many Fortnite.GG cosmetic IDs.' });
      return;
    }
    source = { type: 'cosmetic_ids', ids };
  } else {
    res.status(400).json({ ok: false, error: 'Unknown Fortnite.GG import source type.' });
    return;
  }
  if (raw.overwrite !== undefined && typeof raw.overwrite !== 'boolean') {
    res.status(400).json({ ok: false, error: 'overwrite must be true or false.' });
    return;
  }
  const overwrite = raw.overwrite === true;
  const buildRaw = raw.target_build;
  if (buildRaw !== undefined && buildRaw !== null && typeof buildRaw !== 'string') {
    res.status(400).json({ ok: false, error: 'target_build must be text.' });
    return;
  }
  const targetBuild = typeof buildRaw === 'string' && buildRaw.trim() ? buildRaw.trim() : '14.60';
  if (!isSupportedBuildVersion(targetBuild)) {
    res.status(400).json({ ok: false, error: 'Build version is outside supported range (OT1 - v44.10).' });
    return;
  }
  if (raw.grant_variants !== undefined && typeof raw.grant_variants !== 'boolean') {
    res.status(400).json({ ok: false, error: 'grant_variants must be true or false.' });
    return;
  }
  const grantVariants = raw.grant_variants !== false;
  const upstream = await callAdminBackend(
    `/api/project/accounts/${encodeURIComponent(accountId)}/connectors/fngg/import`,
    'POST',
    {
      source,
      overwrite,
      target_build: targetBuild,
      grant_variants: grantVariants,
    },
    undefined,
    25000,
  );
  if (upstream.status === 0) {
    res.status(502).json({
      ok: false,
      error: 'Local backend is not running on 127.0.0.1:3551/:3553. Start a session or the backend, then try again.',
    });
    return;
  }
  if (
    upstream.status === 404 &&
    String(upstream.body.error || '').includes('Admin route not found')
  ) {
    res.status(503).json({
      ok: false,
      code: 'rust_backend_required',
      error:
        'Fortnite.GG import requires the Rust ProjectR-Backend (the portal built-in fallback backend cannot sync Fortnite.GG). Start ProjectR-Backend and try again.',
    });
    return;
  }
  res.status(upstream.status).json(upstream.body);
});

app.get('/api/vault/fngg/export', async (_req, res) => {
  const vault = getVault();
  const accountId = String(vault.accountId || '').trim();
  if (!accountId || !/^[A-Za-z0-9_.-]{1,64}$/.test(accountId)) {
    res.status(400).json({ ok: false, error: 'The portal vault has no valid linked account ID.' });
    return;
  }
  const upstream = await callAdminBackend(
    `/api/project/accounts/${encodeURIComponent(accountId)}/connectors/fngg/export`,
    'GET',
    undefined,
    undefined,
    20000,
  );
  if (upstream.status === 0) {
    res.status(502).json({
      ok: false,
      error: 'Local backend is not running on 127.0.0.1:3551/:3553. Start a session or the backend, then try again.',
    });
    return;
  }
  if (
    upstream.status === 404 &&
    String(upstream.body.error || '').includes('Admin route not found')
  ) {
    res.status(503).json({
      ok: false,
      code: 'rust_backend_required',
      error:
        'Fortnite.GG export requires the Rust ProjectR-Backend (the portal built-in fallback backend cannot export Fortnite.GG IDs). Start ProjectR-Backend and try again.',
    });
    return;
  }
  res.status(upstream.status).json(upstream.body);
});

app.get('/api/vault/locker-image', async (req, res) => {
  const vault = getVault();
  const accountId = String(vault.accountId || '').trim();
  if (!accountId || !/^[A-Za-z0-9_.-]{1,64}$/.test(accountId)) {
    res.status(400).json({ ok: false, error: 'The portal vault has no valid linked account ID.' });
    return;
  }
  const allowedQueryKeys = [
    'category',
    'sort_by',
    'sort',
    'columns',
    'show_names',
    'show_season_badges',
    'show_variant_counts',
    'exclude_sprays_emojis',
    'target_build',
    'page',
  ];
  const params = new URLSearchParams();
  for (const key of allowedQueryKeys) {
    const value = req.query[key];
    if (typeof value === 'string' && value.trim()) params.set(key, value.trim());
  }
  const qs = params.toString();
  const adminAddr = (process.env.PROJECTR_ADMIN_ADDR || '127.0.0.1:3553')
    .trim()
    .replace(/^https?:\/\//, '')
    .replace(/\/$/, '');
  const secret = (process.env.PROJECTR_ADMIN_SECRET || '').trim();
  const headers: Record<string, string> = {};
  if (secret) headers['X-ProjectR-Admin-Secret'] = secret;
  try {
    const upstream = await fetch(
      `http://${adminAddr}/api/project/accounts/${encodeURIComponent(accountId)}/locker-image${qs ? `?${qs}` : ''}`,
      {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(45000),
      },
    );
    if (upstream.ok) {
      const bytes = Buffer.from(await upstream.arrayBuffer());
      const contentType = upstream.headers.get('content-type') || 'image/png';
      if (!contentType.toLowerCase().includes('image/png')) {
        res.status(502).json({ ok: false, error: 'Backend did not return a PNG locker card.' });
        return;
      }
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'no-store');
      for (const headerName of [
        'x-locker-total-items',
        'x-locker-page',
        'x-locker-page-size',
        'x-locker-total-pages',
      ]) {
        const value = upstream.headers.get(headerName);
        if (value) res.setHeader(headerName, value);
      }
      res.status(200).send(bytes);
      return;
    }
    const text = await upstream.text();
    let body: Record<string, unknown> = {};
    try {
      body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      body = { error: text || `Backend returned HTTP ${upstream.status}` };
    }
    if (
      upstream.status === 404 &&
      (String(body.error || '').includes('Admin route not found') ||
        String(body.error || '').toLowerCase().includes('not found'))
    ) {
      res.status(503).json({
        ok: false,
        code: 'rust_backend_required',
        error:
          'Locker Card Generator requires the Rust ProjectR-Backend (the portal built-in fallback backend cannot render the native locker PNG). Start ProjectR-Backend and try again.',
      });
      return;
    }
    res.status(upstream.status).json(body);
  } catch (err) {
    res.status(503).json({
      ok: false,
      error: `Could not reach ProjectR-Backend for the locker PNG: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
});

app.get('/api/vault/presets', (_req, res) => {
  const vault = getVault();
  res.json({
    presets: Object.values(CURATED_PRESETS),
    customPresets: vault.customPresets || [],
    activePresetId: vault.activePresetId || null,
  });
});

app.post('/api/vault/preset/load', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  if (!hasExactJsonKeys(req.body, ['presetId']) || typeof req.body.presetId !== 'string') {
    res.status(400).json({ error: 'Invalid request payload.' });
    return;
  }
  const result = applyCuratedPreset(req.body.presetId, 'Web Portal');
  if (!result.ok || !result.preset) {
    res.status(400).json({ error: result.error || 'Failed to apply preset.' });
    return;
  }
  void syncVaultAthenaFile().catch(() => {});
  forwardPortalSyncToBackend(result.vault);
  res.json({
    ok: true,
    preset: result.preset,
    vault: enrichVaultWithIcons(result.vault),
    ...buildSpritePayload(result.vault),
  });
});

app.post('/api/vault/cosmetic/favorite', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  if (
    !hasExactJsonKeys(req.body, ['templateId', 'favorite', 'scope']) ||
    typeof req.body.templateId !== 'string'
  ) {
    res.status(400).json({ error: 'Invalid request payload.' });
    return;
  }
  const scope = normalizeSyncScope(req.body.scope);
  const favorite = typeof req.body.favorite === 'boolean' ? req.body.favorite : undefined;
  const result = toggleVaultFavorite(req.body.templateId, {
    favorite,
    scope,
    actor: 'Web Portal',
  });
  if (!result.ok) {
    res.status(400).json({ error: result.error || 'Failed to update favorite state.' });
    return;
  }
  void syncVaultAthenaFile().catch(() => {});
  forwardPortalSyncToBackend({ ...result.vault, syncScope: scope });
  res.json({
    ok: true,
    templateId: result.templateId,
    isFavorite: result.isFavorite,
    scope: result.scope,
    vault: enrichVaultWithIcons(result.vault),
  });
});

app.post('/api/vault/cosmetic/archive', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  if (
    !hasExactJsonKeys(req.body, ['templateId', 'archived', 'scope']) ||
    typeof req.body.templateId !== 'string'
  ) {
    res.status(400).json({ error: 'Invalid request payload.' });
    return;
  }
  const scope = normalizeSyncScope(req.body.scope);
  const archived = typeof req.body.archived === 'boolean' ? req.body.archived : undefined;
  const result = toggleVaultArchive(req.body.templateId, {
    archived,
    scope,
    actor: 'Web Portal',
  });
  if (!result.ok) {
    res.status(400).json({ error: result.error || 'Failed to update archive state.' });
    return;
  }
  void syncVaultAthenaFile().catch(() => {});
  forwardPortalSyncToBackend({ ...result.vault, syncScope: scope });
  res.json({
    ok: true,
    templateId: result.templateId,
    isArchived: result.isArchived,
    scope: result.scope,
    vault: enrichVaultWithIcons(result.vault),
  });
});

app.post('/api/vault/presets/create', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  if (
    !hasExactJsonKeys(req.body, ['name', 'scope', 'loadout', 'emotes', 'isFavorite']) ||
    typeof req.body.name !== 'string'
  ) {
    res.status(400).json({ error: 'Invalid request payload.' });
    return;
  }
  const result = createCustomPreset(
    {
      name: req.body.name,
      scope: normalizeSyncScope(req.body.scope),
      loadout:
        req.body.loadout && typeof req.body.loadout === 'object'
          ? (req.body.loadout as Partial<EquippedLoadout>)
          : undefined,
      emotes: Array.isArray(req.body.emotes) ? req.body.emotes.map(String) : undefined,
      isFavorite: Boolean(req.body.isFavorite),
    },
    'Web Portal',
  );
  if (!result.ok || !result.preset) {
    res.status(400).json({ error: result.error || 'Failed to create preset.' });
    return;
  }
  void syncVaultAthenaFile().catch(() => {});
  forwardPortalSyncToBackend(result.vault);
  res.json({
    ok: true,
    preset: result.preset,
    vault: enrichVaultWithIcons(result.vault),
  });
});

app.post('/api/vault/presets/update', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  if (
    !hasExactJsonKeys(req.body, [
      'id',
      'name',
      'scope',
      'isFavorite',
      'isArchived',
      'useCurrentLoadout',
      'loadout',
    ]) ||
    typeof req.body.id !== 'string'
  ) {
    res.status(400).json({ error: 'Invalid request payload.' });
    return;
  }
  const result = updateCustomPreset(
    {
      id: req.body.id,
      name: typeof req.body.name === 'string' ? req.body.name : undefined,
      scope: req.body.scope !== undefined ? normalizeSyncScope(req.body.scope) : undefined,
      isFavorite: typeof req.body.isFavorite === 'boolean' ? req.body.isFavorite : undefined,
      isArchived: typeof req.body.isArchived === 'boolean' ? req.body.isArchived : undefined,
      useCurrentLoadout: typeof req.body.useCurrentLoadout === 'boolean' ? req.body.useCurrentLoadout : undefined,
      loadout:
        req.body.loadout && typeof req.body.loadout === 'object'
          ? (req.body.loadout as Partial<EquippedLoadout>)
          : undefined,
    },
    'Web Portal',
  );
  if (!result.ok || !result.preset) {
    res.status(400).json({ error: result.error || 'Failed to update preset.' });
    return;
  }
  void syncVaultAthenaFile().catch(() => {});
  forwardPortalSyncToBackend(result.vault);
  res.json({
    ok: true,
    preset: result.preset,
    vault: enrichVaultWithIcons(result.vault),
  });
});

app.post('/api/vault/presets/delete', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  if (!hasExactJsonKeys(req.body, ['id']) || typeof req.body.id !== 'string') {
    res.status(400).json({ error: 'Invalid request payload.' });
    return;
  }
  const result = deleteCustomPreset(req.body.id, 'Web Portal');
  if (!result.ok) {
    res.status(400).json({ error: result.error || 'Failed to delete preset.' });
    return;
  }
  void syncVaultAthenaFile().catch(() => {});
  forwardPortalSyncToBackend(result.vault);
  res.json({
    ok: true,
    vault: enrichVaultWithIcons(result.vault),
  });
});

app.get('/api/vault/launcher-hybrid', (_req, res) => {
  const v = getVault();
  res.json({
    ok: true,
    active: v.secondaryLauncherActive,
    pendingAction: v.secondaryLauncherPendingAction,
    buildVersion: v.buildVersion,
    progressionMode: v.progressionMode,
    sessionMode: v.sessionMode,
    accountId: v.accountId,
    displayName: v.displayName,
    vbucks: v.vbucks,
    equipped: v.equipped,
    targetDevice: v.targetDevice,
    lanHostIp: v.lanHostIp,
  });
});

app.post('/api/vault/launcher-hybrid', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  if (!hasExactJsonKeys(req.body, ['action', 'mode']) || typeof req.body.action !== 'string') {
    res.status(400).json({ error: 'Invalid request payload.' });
    return;
  }
  const action = req.body.action.trim().toLowerCase();
  if (!['status', 'launch', 'stop', 'bypass'].includes(action)) {
    res.status(400).json({ error: 'Action must be status, launch, stop, or bypass.' });
    return;
  }
  const updated = updateVault((v) => {
    v.secondaryLauncherPendingAction = action;
    if (action === 'launch' || action === 'bypass') v.secondaryLauncherActive = true;
    if (action === 'stop') v.secondaryLauncherActive = false;
  }, 'Web Portal');
  res.json({
    ok: true,
    action,
    active: updated.secondaryLauncherActive,
    pendingAction: updated.secondaryLauncherPendingAction,
    vault: enrichVaultWithIcons(updated),
  });
});

app.post('/api/vault/launcher', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  if (!hasExactJsonKeys(req.body, ['action', 'playlist', 'bots', 'buildVersion']) || typeof req.body.action !== 'string') {
    res.status(400).json({ error: 'Invalid request payload.' });
    return;
  }
  const action = req.body.action.trim().toLowerCase();
  if (!['status', 'launch', 'stop'].includes(action)) {
    res.status(400).json({ error: 'Action must be status, launch, or stop.' });
    return;
  }
  const playlist = typeof req.body.playlist === 'string' ? req.body.playlist.trim() : undefined;
  const bots = typeof req.body.bots === 'number' ? req.body.bots : undefined;
  const buildVersion = typeof req.body.buildVersion === 'string' ? req.body.buildVersion.trim() : undefined;

  const updated = updateVault((v) => {
    v.launcherPendingAction = action;
    if (playlist) v.playlistId = playlist;
    if (bots !== undefined) v.botCount = Math.max(0, Math.min(99, Math.trunc(bots)));
    if (buildVersion && isSupportedBuildVersion(buildVersion)) v.buildVersion = buildVersion;
    if (action === 'launch') v.sessionActive = true;
    if (action === 'stop') v.sessionActive = false;
  }, 'Web Portal');
  res.json({
    ok: true,
    action,
    sessionActive: updated.sessionActive,
    pendingAction: updated.launcherPendingAction,
    vault: enrichVaultWithIcons(updated),
  });
});

/**
 * Mirror the portal's `athena.json` locker into the local Rust backend's primary
 * account so the game and Locker Card Generator serve the same 21k locker.
 */
async function syncVaultAthenaToBackend(): Promise<boolean> {
  const adminAddr = (process.env.PROJECTR_ADMIN_ADDR || '127.0.0.1:3553')
    .trim()
    .replace(/^https?:\/\//, '')
    .replace(/\/$/, '');
  const secret = (process.env.PROJECTR_ADMIN_SECRET || '').trim();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (secret) headers['X-ProjectR-Admin-Secret'] = secret;
  try {
    const upstream = await fetch(`http://${adminAddr}/api/projectr/admin/sync-locker`, {
      method: 'POST',
      headers,
      body: JSON.stringify({}),
      signal: AbortSignal.timeout(20000),
    });
    return upstream.ok;
  } catch {
    return false;
  }
}

setOnAthenaFileSynced(() => {
  void syncVaultAthenaToBackend();
});

/**
 * Forward the four creator toggles to the local Rust backend (best effort).
 * The backend stores them in the redb vault and applies them to the athena/common_core
 * profile attributes; the hook and gameserver read the same JSON shape.
 */
function forwardPortalSyncToBackend(v: {
  displayName?: string;
  disableMarks?: boolean;
  classicEmoteWheel?: boolean;
  victoryCrowns?: number;
  rankedRank?: string;
  bannerIcon?: string;
  bannerColor?: string;
  stats?: { wins?: number; eliminations?: number; matchesPlayed?: number; stwMissionsCompleted?: number; creativeMinutes?: number };
  syncScope?: string;
  favoriteTemplateIds?: string[];
  archivedTemplateIds?: string[];
  offlineFavoriteTemplateIds?: string[];
  onlineFavoriteTemplateIds?: string[];
  offlineArchivedTemplateIds?: string[];
  onlineArchivedTemplateIds?: string[];
  customPresets?: unknown[];
}, packGrant?: {
  vbucks?: number;
  grantedTemplateIds?: string[];
  passLevels?: number;
  grantPassPremium?: boolean;
}): void {
  const adminAddr = (process.env.PROJECTR_ADMIN_ADDR || '127.0.0.1:3553').trim();
  const secret = (process.env.PROJECTR_ADMIN_SECRET || '').trim();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (secret) headers['X-ProjectR-Admin-Secret'] = secret;
  const portalDisplayName =
    typeof v.displayName === 'string' ? v.displayName.trim().replace(/^\s*\[EPIC\]\s*/i, '').slice(0, 32) : '';
  const payload = {
    // Fresh portal vaults use generated `Player_XXXX` names; do not overwrite the
    // linked Epic name (mcarmiela) mirrored from athena.json.
    displayName: portalDisplayName && !/^Player_[A-Z0-9]{4,}$/i.test(portalDisplayName) ? portalDisplayName : undefined,
    disableMarks: v.disableMarks === true,
    classicEmoteWheel: v.classicEmoteWheel === true,
    victoryCrowns: typeof v.victoryCrowns === 'number' ? Math.max(0, Math.min(99999, Math.trunc(v.victoryCrowns))) : 2840,
    rankedRank: typeof v.rankedRank === 'string' && v.rankedRank.trim() ? v.rankedRank.trim().slice(0, 32) : 'Unreal #1',
    bannerIcon: typeof v.bannerIcon === 'string' ? v.bannerIcon.trim().slice(0, 96) : undefined,
    bannerColor: typeof v.bannerColor === 'string' ? v.bannerColor.trim().slice(0, 96) : undefined,
    stats: v.stats,
    syncScope: v.syncScope || 'both',
    favoriteTemplateIds: v.favoriteTemplateIds,
    archivedTemplateIds: v.archivedTemplateIds,
    offlineFavoriteTemplateIds: v.offlineFavoriteTemplateIds,
    onlineFavoriteTemplateIds: v.onlineFavoriteTemplateIds,
    offlineArchivedTemplateIds: v.offlineArchivedTemplateIds,
    onlineArchivedTemplateIds: v.onlineArchivedTemplateIds,
    customPresets: v.customPresets,
    ...(packGrant
      ? {
          vbucks: typeof packGrant.vbucks === 'number' && Number.isFinite(packGrant.vbucks)
            ? Math.max(0, Math.min(250_000, Math.trunc(packGrant.vbucks)))
            : undefined,
          grantedTemplateIds: Array.isArray(packGrant.grantedTemplateIds)
            ? packGrant.grantedTemplateIds.filter((id) => typeof id === 'string').slice(0, 32)
            : undefined,
          passLevels: typeof packGrant.passLevels === 'number' && Number.isFinite(packGrant.passLevels)
            ? Math.max(0, Math.min(1000, Math.trunc(packGrant.passLevels)))
            : undefined,
          grantPassPremium: packGrant.grantPassPremium === true ? true : undefined,
        }
      : {}),
  };
  void fetch(`http://${adminAddr}/api/projectr/portal/sync`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(800),
  }).catch(() => {});
}

app.post('/api/vault/hybrid-config', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  if (!hasExactJsonKeys(req.body, ['displayName', 'disableMarks', 'classicEmoteWheel', 'victoryCrowns', 'rankedRank'])) {
    res.status(400).json({ error: 'Invalid request payload.' });
    return;
  }
  const body = req.body as Record<string, unknown>;
  const updated = updateVault((v) => {
    if (typeof body.displayName === 'string') {
      const name = body.displayName.trim();
      if (name.length > 0 && name.length <= 32) v.displayName = name;
    }
    if (typeof body.disableMarks === 'boolean') v.disableMarks = body.disableMarks;
    if (typeof body.classicEmoteWheel === 'boolean') v.classicEmoteWheel = body.classicEmoteWheel;
    if (typeof body.victoryCrowns === 'number') v.victoryCrowns = Math.max(0, Math.min(99999, Math.trunc(body.victoryCrowns)));
    if (typeof body.rankedRank === 'string') v.rankedRank = body.rankedRank.trim().slice(0, 32) || 'Unreal #1';
  }, 'Web Portal');
  void syncVaultAthenaFile().catch(() => {});
  forwardPortalSyncToBackend(updated);
  res.json({ ok: true, vault: enrichVaultWithIcons(updated) });
});

async function performUnlockAllPlusStw(): Promise<{
  vault: ReturnType<typeof getVault>;
  stwCounts: ReturnType<typeof applyStwCrossEraMaxToVault>['counts'];
  lockerItemCount?: number;
  lockerUnreleasedExcluded?: number;
}> {
  const updated = updateVault((v) => {
    applyUnlockAllMax(v);
  }, 'Unlock All + STW');
  const snapshot = applyStwCrossEraMaxToVault({
    accountId: updated.accountId,
    tierMode: 'auto_era_max',
    perkMode: 'standard_godroll',
    includeFounders: true,
    fillBackpack: true,
    fillStorage: true,
    buildVersion: updated.buildVersion || '44.10',
  });
  let lockerItemCount: number | undefined;
  let lockerUnreleasedExcluded: number | undefined;
  try {
    const synced = await syncVaultAthenaFile();
    lockerItemCount = synced.itemCount;
    lockerUnreleasedExcluded = synced.unreleasedExcluded;
  } catch {
    // Non-fatal: vault state is already saved.
  }
  forwardPortalSyncToBackend(updated);
  return {
    vault: getVault(),
    stwCounts: snapshot.counts,
    lockerItemCount,
    lockerUnreleasedExcluded,
  };
}

async function applyUnlockAllPlusStw(res: express.Response): Promise<void> {
  const result = await performUnlockAllPlusStw();
  res.json({
    ok: true,
    vault: enrichVaultWithIcons(result.vault),
    ...buildSpritePayload(result.vault),
    stwCounts: result.stwCounts,
    lockerItemCount: result.lockerItemCount,
    lockerUnreleasedExcluded: result.lockerUnreleasedExcluded,
  });
}

app.post('/api/vault/mode', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  if (!hasExactJsonKeys(req.body, ['progressionMode']) ||
      typeof req.body.progressionMode !== 'string') {
    res.status(400).json({ error: 'Invalid request payload.' });
    return;
  }
  if (req.body.progressionMode !== 'unlock_all') {
    res.status(400).json({ error: 'Progression mode was removed. Use Unlock All + STW.' });
    return;
  }
  void applyUnlockAllPlusStw(res);
});

app.post('/api/vault/unlock-all-stw', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  void applyUnlockAllPlusStw(res);
});

app.get('/api/vault/unlock-all-ids', async (_req, res) => {
  try {
    const index = await getCosmeticIndex(false);
    const ids = getUnlockAllOfficialIds(index);
    res.json({ ok: true, ids, total: ids.length });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to load Unlock All item ids.',
    });
  }
});

app.get('/api/vault/athena', async (req, res) => {
  try {
    const index = await getCosmeticIndex(false);
    const built = buildVaultAthenaProfile(index);
    if (req.query['download'] === '1') {
      res.setHeader('Content-Disposition', 'attachment; filename="athena.json"');
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.send(JSON.stringify(built.profile));
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to build athena.json profile.',
    });
  }
});

app.post('/api/vault/vbucks', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  if (!hasExactJsonKeys(req.body, ['amount']) || typeof req.body.amount !== 'number') {
    res.status(400).json({ error: 'Invalid request payload.' });
    return;
  }
  const raw = Number(req.body?.amount);
  if (Number.isNaN(raw)) {
    res.status(400).json({ error: 'Provide a numeric V-Bucks amount.' });
    return;
  }
  const amount = Math.max(0, Math.min(1_000_000, Math.trunc(raw)));
  const vault = updateVault((v) => {
    v.vbucks = amount;
  }, 'Web Portal');
  res.json({ ok: true, vault });
});

app.post('/api/vault/season', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  if (!hasExactJsonKeys(req.body, ['buildVersion']) ||
      typeof req.body.buildVersion !== 'string') {
    res.status(400).json({ error: 'Invalid request payload.' });
    return;
  }
  const ver = String(req.body?.buildVersion || '').trim().replace(/^v/i, '');
  if (!isSupportedBuildVersion(ver)) {
    res.status(400).json({ error: 'Supported versions are OT1 (Alpha) through 44.10 (Current Season).' });
    return;
  }
  const vault = updateVault((v) => {
    v.buildVersion = ver;
  }, 'Web Portal');
  res.json({ ok: true, vault });
});

app.post('/api/vault/platform', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  if (!hasExactJsonKeys(req.body, ['targetDevice', 'lanHostIp']) ||
      typeof req.body.targetDevice !== 'string' ||
      typeof req.body.lanHostIp !== 'string') {
    res.status(400).json({ error: 'Invalid request payload.' });
    return;
  }
  const device = normalizeDeviceId(String(req.body?.targetDevice || ''));
  if (!device) {
    res.status(400).json({ error: 'Unsupported target device.' });
    return;
  }
  const hostIp = String(req.body?.lanHostIp || '').trim();
  if (hostIp && !isPrivateLanIpv4(hostIp)) {
    res.status(400).json({ error: 'Use a private IPv4 LAN address or 127.0.0.1.' });
    return;
  }
  const vault = updateVault((v) => {
    v.targetDevice = device;
    if (hostIp) v.lanHostIp = hostIp;
  }, 'Web Portal');
  res.json({ ok: true, vault });
});

function resolveFnggRequestAccountId(req: express.Request): string {
  const raw = String(req.params.accountId || req.params.account_id || '').trim();
  if (!raw || raw === 'current' || raw === 'ProjectR_Offline_Account' || raw === 'ProjectR_OfflineUser' || raw === 'ProjectRUser') {
    return getVault().accountId;
  }
  return raw;
}

async function handleFnggLinkRequest(req: express.Request, res: express.Response) {
  try {
    const accountId = resolveFnggRequestAccountId(req);
    const outcome = await buildFnggLinkForAccount(accountId);
    res.status(outcome.status).json(outcome.body);
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
}

app.get('/api/project/accounts/:accountId/fngg-link', (req, res) => {
  void handleFnggLinkRequest(req, res);
});

app.get('/api/projectr/accounts/:accountId/fngg-link', (req, res) => {
  void handleFnggLinkRequest(req, res);
});

async function handleFnggRedirectRequest(req: express.Request, res: express.Response) {
  try {
    const accountId = resolveFnggRequestAccountId(req);
    const outcome = await buildFnggLinkForAccount(accountId);
    if (outcome.status === 200 && outcome.body.ok && outcome.body.url.startsWith('https://fortnite.gg/')) {
      res.redirect(302, outcome.body.url);
      return;
    }
    res.status(outcome.status).json(outcome.body);
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
}

app.get('/api/project/accounts/:accountId/fngg-link/redirect', (req, res) => {
  void handleFnggRedirectRequest(req, res);
});

app.get('/api/projectr/accounts/:accountId/fngg-link/redirect', (req, res) => {
  void handleFnggRedirectRequest(req, res);
});

app.get('/api/projectr/mode', (_req, res) => {
  const vault = getVault();
  const mode = vault.sessionMode;
  res.json({
    ok: true,
    mode,
    activeMode: getPortalMode(),
    isOnline: mode === 'online_multiplayer',
    lanHostIp: vault.lanHostIp,
    targetDevice: vault.targetDevice,
    accountId: vault.accountId,
    displayName: vault.displayName,
    vaultFile: mode === 'online_multiplayer' ? 'portal_vault_online.json' : 'portal_vault.json',
  });
});

app.post('/api/projectr/mode', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  if (!hasExactJsonKeys(req.body, ['mode', 'lanHostIp']) ||
      typeof req.body.mode !== 'string' ||
      typeof req.body.lanHostIp !== 'string') {
    res.status(400).json({ error: 'Invalid request payload.' });
    return;
  }
  const rawMode = req.body.mode.trim();
  if (!['offline_single_player', 'online_multiplayer'].includes(rawMode)) {
    res.status(400).json({ error: 'Invalid mode.' });
    return;
  }
  const mode = normalizePortalMode(rawMode);
  const hostIp = req.body.lanHostIp.trim();
  if (hostIp && !isPrivateLanIpv4(hostIp) && hostIp !== '127.0.0.1') {
    res.status(400).json({ error: 'Invalid private LAN IPv4 address.' });
    return;
  }
  setPortalMode(mode);
  const vault = updateVault((v) => {
    v.lanHostIp = hostIp || (mode === 'online_multiplayer' ? '192.168.1.50' : '127.0.0.1');
  }, 'Web Portal');
  void syncVaultAthenaFile().catch(() => {});
  res.json({
    ok: true,
    mode,
    lanHostIp: vault.lanHostIp,
    accountId: vault.accountId,
    displayName: vault.displayName,
    vault: enrichVaultWithIcons(vault),
  });
});

async function callAdminBackend(
  path: string,
  method: 'GET' | 'POST' = 'POST',
  body?: Record<string, unknown>,
  secretOverride?: string,
  timeoutMs = 2500,
): Promise<{ ok: boolean; status: number; body: Record<string, unknown>; error?: string }> {
  const adminAddr = (process.env.PROJECTR_ADMIN_ADDR || '127.0.0.1:3553')
    .trim()
    .replace(/^https?:\/\//, '')
    .replace(/\/$/, '');
  const override = typeof secretOverride === 'string' ? secretOverride.trim() : '';
  const secret = (override || process.env.PROJECTR_ADMIN_SECRET || '').trim();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (secret) headers['X-ProjectR-Admin-Secret'] = secret;
  try {
    const upstream = await fetch(`http://${adminAddr}${path}`, {
      method,
      headers,
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(Math.max(500, timeoutMs)),
    });
    const text = await upstream.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      parsed = { raw: text };
    }
    return { ok: upstream.ok, status: upstream.status, body: parsed };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      body: {},
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function adminBackendSummary(res: {
  ok: boolean;
  status: number;
  body: Record<string, unknown>;
  error?: string;
}): { forwarded: boolean; result?: Record<string, unknown>; error?: string } {
  if (res.status === 0) {
    return {
      forwarded: false,
      error: 'Local backend is not running on 127.0.0.1:3551/:3553. Start a session or the backend, then try again.',
    };
  }
  if (!res.ok) {
    return {
      forwarded: false,
      error: String(res.body.error || `Backend returned HTTP ${res.status}`),
    };
  }
  return { forwarded: true, result: res.body };
}

const ALLOWED_LAUNCHER_DEVICES = new Set([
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

function validateLocalFolderInput(raw: unknown): { ok: true; value?: string } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true };
  if (typeof raw !== 'string') return { ok: false, error: 'Path must be text.' };
  const clean = raw.trim();
  if (clean.length > 512 || clean.includes('\0')) {
    return { ok: false, error: 'Path is too long or invalid (max 512 characters).' };
  }
  return { ok: true, value: clean };
}

app.post('/api/launcher/settings', async (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  const body = (req.body || {}) as Record<string, unknown>;
  if (body.buildVersion !== undefined && (typeof body.buildVersion !== 'string' || !isSupportedBuildVersion(body.buildVersion.trim()))) {
    res.status(400).json({ error: 'Build version is outside supported range (OT1 - v44.10).' });
    return;
  }
  if (body.targetDevice !== undefined && (typeof body.targetDevice !== 'string' || !ALLOWED_LAUNCHER_DEVICES.has(body.targetDevice.trim()))) {
    res.status(400).json({ error: 'Invalid target device.' });
    return;
  }
  const ip = typeof body.lanHostIp === 'string' ? body.lanHostIp.trim() : undefined;
  if (ip !== undefined && ip !== '127.0.0.1' && !isPrivateLanIpv4(ip)) {
    res.status(400).json({ error: 'Invalid private LAN IPv4 address.' });
    return;
  }
  const buildFolderCheck = validateLocalFolderInput(body.buildFolder);
  if (!buildFolderCheck.ok) {
    res.status(400).json({ error: `Build folder: ${buildFolderCheck.error}` });
    return;
  }
  const pakSourceCheck = validateLocalFolderInput(body.pakSourcePath);
  if (!pakSourceCheck.ok) {
    res.status(400).json({ error: `Paks folder: ${pakSourceCheck.error}` });
    return;
  }
  const updated = updateVault((v) => {
    if (typeof body.buildVersion === 'string') v.buildVersion = body.buildVersion.trim();
    if (typeof body.targetDevice === 'string') v.targetDevice = body.targetDevice.trim();
    if (ip !== undefined) v.lanHostIp = ip;
    if (buildFolderCheck.value !== undefined) v.buildFolder = buildFolderCheck.value;
    if (pakSourceCheck.value !== undefined) v.pakSourcePath = pakSourceCheck.value;
    if (typeof body.playlistId === 'string' && body.playlistId.trim()) v.playlistId = body.playlistId.trim().slice(0, 64);
    if (typeof body.botCount === 'number' && Number.isFinite(body.botCount)) {
      v.botCount = Math.max(0, Math.min(99, Math.trunc(body.botCount)));
    }
    if (typeof body.injectGameserver === 'boolean') v.injectGameserver = body.injectGameserver;
  }, 'Web Portal');
  void syncVaultAthenaFile().catch(() => {});
  const backendRes = await callAdminBackend('/api/projectr/launcher/remote', 'POST', {
    action: 'apply_settings',
    build_version: updated.buildVersion,
    playlist_id: updated.playlistId,
    bot_count: updated.botCount,
    inject_gameserver: updated.injectGameserver !== false,
    build_folder: updated.buildFolder || '',
    pak_source_path: updated.pakSourcePath || '',
    requested_by: 'Web Portal',
  });
  const backend = adminBackendSummary(backendRes);
  res.json({
    ok: true,
    vault: enrichVaultWithIcons(updated),
    backend,
    message: backend.forwarded
      ? 'Launcher settings saved and sent to the Launcher.'
      : `Launcher settings saved to the portal workspace. ${backend.error || 'Launcher/backend is offline.'}`,
  });
});

app.post('/api/launcher/action', async (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  const action = typeof req.body?.action === 'string' ? req.body.action.trim().toLowerCase() : '';
  if (!['prepare', 'launch', 'stop', 'backport', 'scan_creative', 'detect_version', 'export_device'].includes(action)) {
    res.status(400).json({ error: 'Action must be prepare, launch, stop, backport, scan_creative, detect_version, or export_device.' });
    return;
  }
  const updated = updateVault((v) => {
    v.launcherPendingAction = action;
    v.secondaryLauncherPendingAction = action;
    if (action === 'launch') {
      v.sessionActive = true;
      v.secondaryLauncherActive = true;
    }
    if (action === 'stop') {
      v.sessionActive = false;
      v.secondaryLauncherActive = false;
    }
  }, 'Web Portal');
  const backendRes = await callAdminBackend('/api/projectr/launcher/remote', 'POST', {
    action,
    build_version: updated.buildVersion,
    playlist_id: updated.playlistId,
    bot_count: updated.botCount,
    inject_gameserver: updated.injectGameserver !== false,
    build_folder: updated.buildFolder || '',
    pak_source_path: updated.pakSourcePath || '',
    session_active: action === 'launch' ? true : action === 'stop' ? false : undefined,
    requested_by: 'Web Portal',
  });
  const backend = adminBackendSummary(backendRes);
  res.json({
    ok: true,
    action,
    pendingAction: updated.launcherPendingAction,
    sessionActive: updated.sessionActive,
    backend,
    message: backend.forwarded
      ? `Queued ${action} for the Launcher and local backend.`
      : `Queued ${action} for the Launcher poll. ${backend.error}`,
    vault: enrichVaultWithIcons(updated),
  });
});

app.post('/api/launcher/locker', async (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  const action = typeof req.body?.action === 'string' ? req.body.action.trim().toLowerCase() : '';
  if (!['unlock_all', 'set_vbucks', 'set_peely', 'set_8ball', 'reset_refund_tickets', 'grant'].includes(action)) {
    res.status(400).json({ error: 'Unsupported launcher locker action.' });
    return;
  }
  if (action === 'unlock_all') {
    const result = await performUnlockAllPlusStw();
    const backend = adminBackendSummary(
      await callAdminBackend('/api/projectr/admin/mode', 'POST', { progression_mode: 'unlock_all' }),
    );
    res.json({
      ok: true,
      action,
      vault: enrichVaultWithIcons(result.vault),
      ...buildSpritePayload(result.vault),
      stwCounts: result.stwCounts,
      lockerItemCount: result.lockerItemCount,
      lockerUnreleasedExcluded: result.lockerUnreleasedExcluded,
      backend,
      message: backend.forwarded ? 'Unlock All + STW applied in portal and backend.' : 'Unlock All + STW applied in portal only.',
    });
    return;
  }
  if (action === 'set_vbucks') {
    const amountRaw = Number(req.body?.amount);
    if (!Number.isFinite(amountRaw)) {
      res.status(400).json({ error: 'Provide a numeric V-Bucks amount.' });
      return;
    }
    const amount = Math.max(0, Math.min(250_000, Math.trunc(amountRaw)));
    const updated = updateVault((v) => {
      v.vbucks = amount;
    }, 'Web Portal');
    const backend = adminBackendSummary(
      await callAdminBackend('/api/projectr/admin/locker/set_vbucks', 'POST', { amount }),
    );
    res.json({ ok: true, action, vault: enrichVaultWithIcons(updated), backend, message: `V-Bucks set to ${amount}.` });
    return;
  }
  if (action === 'set_peely' || action === 'set_8ball') {
    const percentRaw = Number(req.body?.percent);
    if (!Number.isFinite(percentRaw)) {
      res.status(400).json({ error: 'Provide a numeric percent value.' });
      return;
    }
    const percent = Math.max(0, Math.min(100, Math.trunc(percentRaw)));
    const updated = updateVault((v) => {
      if (action === 'set_peely') v.solidGoldPeelyPercent = percent;
      else v.scratched8BallPercent = percent;
    }, 'Web Portal');
    const templateId = action === 'set_peely'
      ? 'AthenaCharacter:CID_694_Athena_Commando_M_BananaAgent_Gold'
      : 'AthenaCharacter:CID_563_Athena_Commando_M_8Ball';
    const level = action === 'set_peely' ? Math.round((percent * 350) / 100) : percent;
    const backend = adminBackendSummary(
      await callAdminBackend('/api/projectr/admin/locker/progressive_level', 'POST', {
        template_id: templateId,
        level,
      }),
    );
    res.json({ ok: true, action, vault: enrichVaultWithIcons(updated), backend, message: `${action === 'set_peely' ? 'Golden Peely' : 'Scratched 8-Ball'} set to ${percent}%.` });
    return;
  }
  if (action === 'reset_refund_tickets') {
    const updated = updateVault((v) => {
      v.returnTickets = 3;
    }, 'Web Portal');
    const backend = adminBackendSummary(
      await callAdminBackend('/api/projectr/admin/locker/reset_refund_tickets', 'POST', { tickets: 3 }),
    );
    res.json({ ok: true, action, vault: enrichVaultWithIcons(updated), backend, message: 'Refund tickets reset to 3.' });
    return;
  }
  const templateId = typeof req.body?.templateId === 'string' ? req.body.templateId.trim() : '';
  if (!templateId || templateId.length > 160) {
    res.status(400).json({ error: 'Provide a valid Template ID (1 - 160 chars).' });
    return;
  }
  const result = grantVaultItem(templateId, 'Web Portal', {
    name: typeof req.body?.name === 'string' ? req.body.name : undefined,
  });
  if (!result.ok) {
    res.status(400).json({ error: result.error || 'Grant failed.', vault: result.vault });
    return;
  }
  void syncVaultAthenaFile().catch(() => {});
  const backend = adminBackendSummary(
    await callAdminBackend('/api/projectr/admin/locker/grant', 'POST', { template_id: templateId, quantity: 1 }),
  );
  res.json({
    ok: true,
    action,
    alreadyOwned: Boolean(result.alreadyOwned),
    vault: enrichVaultWithIcons(result.vault),
    backend,
    message: `Granted ${templateId} in portal.`,
  });
});

app.post('/api/launcher/shop/rotate', async (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  const body = (req.body || {}) as Record<string, unknown>;
  const mode = body.mode === 'live' ? 'live' : 'curated';
  if (body.mode !== undefined && body.mode !== 'live' && body.mode !== 'curated') {
    res.status(400).json({ error: 'Mode must be live or curated.' });
    return;
  }
  const refresh = body.refresh === true;
  const vault = mode === 'curated'
    ? rotateVaultShop('Web Portal')
    : await rotateVaultShopLive('Web Portal', { forceRefresh: refresh });
  const backend = adminBackendSummary(
    await callAdminBackend('/api/projectr/shop/rotate', 'POST', {}),
  );
  res.json({
    ok: true,
    mode,
    vault: enrichVaultWithIcons(vault),
    backend,
    message: mode === 'curated' ? 'ShopAI 24h rotation applied.' : 'Live shop catalog refreshed.',
  });
});

async function respondShieldStatus(res: express.Response, secretOverride?: string): Promise<void> {
  const upstream = await callAdminBackend('/api/projectr/shield/status', 'GET', undefined, secretOverride);
  const backend = adminBackendSummary(upstream);
  if (!upstream.ok) {
    res.status(upstream.status === 0 ? 503 : upstream.status).json({ ok: false, error: backend.error || 'Shield status unavailable.', backend });
    return;
  }
  res.json({ ok: true, shield: upstream.body, backend });
}

app.get('/api/launcher/shield/status', async (_req, res) => {
  await respondShieldStatus(res);
});

app.post('/api/launcher/shield/status', async (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  const secret = typeof req.body?.secret === 'string' ? req.body.secret.trim() : '';
  if (secret.length > 256) {
    res.status(400).json({ error: 'Admin secret is too long.' });
    return;
  }
  await respondShieldStatus(res, secret || undefined);
});

app.post('/api/launcher/shield/apply', async (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  const secret = typeof req.body?.secret === 'string' ? req.body.secret.trim() : '';
  if (!secret || secret.length > 256) {
    res.status(400).json({ error: 'Enter a valid PROJECTR_ADMIN_SECRET (1 - 256 chars).' });
    return;
  }
  const upstream = await callAdminBackend(
    '/api/projectr/shield/telemetry',
    'POST',
    {
      event_id: 'portal_secret_check',
      timestamp: new Date().toISOString(),
      process_name: 'Web Portal',
      loopback_verified: true,
      hook_integrity_ok: true,
      gameserver_tick_rate: 60,
      status: 'nominal',
      message: 'Admin secret submitted via Web Portal',
    },
    secret,
  );
  const backend = adminBackendSummary(upstream);
  if (!upstream.ok) {
    res.status(upstream.status === 0 ? 503 : upstream.status).json({ ok: false, error: backend.error || 'Admin secret was rejected.', backend });
    return;
  }
  res.json({ ok: true, applied: true, backend, message: 'Admin secret accepted. It is used for this session only and is not stored.' });
});

app.get('/api/launcher/discord/check', async (_req, res) => {
  const botAddr = (process.env.PROJECTR_BOT_IPC_ADDR || '127.0.0.1:3554')
    .trim()
    .replace(/^https?:\/\//, '')
    .replace(/\/$/, '');
  try {
    const upstream = await fetch(`http://${botAddr}/`, { signal: AbortSignal.timeout(1500) });
    const reply = (await upstream.text()).slice(0, 2000);
    res.json({ ok: true, online: upstream.ok, reply });
  } catch (err) {
    res.json({
      ok: true,
      online: false,
      error: `Discord bot IPC is offline on ${botAddr}: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
});

app.post('/api/vault/grant', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  if (!hasExactJsonKeys(req.body, ['templateId', 'name']) ||
      typeof req.body.templateId !== 'string' ||
      (req.body.name !== undefined && typeof req.body.name !== 'string')) {
    res.status(400).json({ error: 'Invalid request payload.' });
    return;
  }
  const templateId = String(req.body.templateId || '').trim();
  if (!templateId || templateId.length > 160) {
    res.status(400).json({ error: 'Provide a valid Template ID (1 - 160 chars).' });
    return;
  }
  const result = grantVaultItem(templateId, 'Web Portal', {
    name: typeof req.body?.name === 'string' ? req.body.name : undefined,
  });
  if (!result.ok) {
    res.status(result.alreadyOwned ? 409 : 400).json({
      ok: false,
      alreadyOwned: Boolean(result.alreadyOwned),
      error: result.error || 'Duplicate cosmetic cannot be granted.',
      vault: result.vault,
    });
    return;
  }
  res.json({ ok: true, item: result.item, vault: result.vault });
});

app.post('/api/vault/revoke', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  if (!hasExactJsonKeys(req.body, ['templateId']) ||
      typeof req.body.templateId !== 'string') {
    res.status(400).json({ error: 'Invalid request payload.' });
    return;
  }
  const templateId = String(req.body.templateId || '').trim();
  if (!templateId) {
    res.status(400).json({ error: 'Missing templateId.' });
    return;
  }
  const vault = revokeVaultItem(templateId, 'Web Portal');
  res.json({ ok: true, vault });
});

app.post('/api/vault/equip', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  if (!hasExactJsonKeys(req.body, ['slot', 'templateId']) ||
      typeof req.body.slot !== 'string' ||
      typeof req.body.templateId !== 'string') {
    res.status(400).json({ error: 'Invalid request payload.' });
    return;
  }
  const slot = String(req.body.slot || '') as keyof EquippedLoadout;
  const templateId = String(req.body.templateId || '').trim();
  const validSlots: string[] = [
    'character',
    'backpack',
    'pickaxe',
    'glider',
    'emote',
    'wrap',
    'shoes',
    'vehicle',
    'companion',
    'instrument',
    'jamTrack',
    'sprite',
    'bannerIcon',
    'bannerColor',
  ];
  if (!validSlots.includes(slot) || !templateId) {
    res.status(400).json({ error: 'Invalid loadout slot or templateId.' });
    return;
  }
  if (slot === 'emote' && isBuiltInEmoteId(templateId)) {
    res.status(400).json({ error: 'Built-in emotes stay bound to their outfit and cannot be equipped as a separate emote.' });
    return;
  }
  const vault = equipVaultItem(slot as keyof EquippedLoadout, templateId, 'Web Portal');
  res.json({ ok: true, vault });
});

app.post('/api/vault/sprites', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  if (!hasExactJsonKeys(req.body, ['spriteId', 'all', 'status'])) {
    res.status(400).json({ error: 'Invalid request payload.' });
    return;
  }
  const statusRaw = typeof req.body.status === 'string' ? req.body.status : '';
  if (!['uncollected', 'collected', 'fully_mastered'].includes(statusRaw)) {
    res.status(400).json({ error: 'Invalid sprite status.' });
    return;
  }
  const status = statusRaw as SpriteMasteryStatus;
  const current = getVault();
  if (current.progressionMode === 'unlock_all' && status !== 'fully_mastered') {
    res.status(400).json({
      error:
        'Unlock All is active — all Chapter 6–8 Sprites are automatically Fully Mastered. Switch to Progression mode to customize individual Sprites.',
      vault: current,
    });
    return;
  }

  let targetIds: string[] = [];
  if (req.body.all === true) {
    targetIds = CH6_8_SPRITES_ROSTER.map((s) => s.id);
  } else if (typeof req.body.spriteId === 'string') {
    const found = CH6_8_SPRITES_ROSTER.find((s) => s.id === req.body.spriteId);
    if (!found) {
      res.status(404).json({ error: 'Sprite not found in Chapter 6–8 roster.' });
      return;
    }
    targetIds = [found.id];
  } else {
    res.status(400).json({ error: 'Specify spriteId or all: true.' });
    return;
  }

  const vault = setVaultSpriteProgress(targetIds, status, 'Web Portal');
  const spriteData = buildSpritePayload(vault);
  res.json({ ok: true, vault: enrichVaultWithIcons(vault), ...spriteData });
});

app.get('/api/checker/profile', (req, res) => {
  try {
    const rawView = typeof req.query['view'] === 'string' ? req.query['view'] : 'summary';
    const viewMode: CheckerViewMode = ['summary', 'full', 'exclusives', 'stw'].includes(rawView)
      ? (rawView as CheckerViewMode)
      : 'summary';
    const accountId = typeof req.query['accountId'] === 'string' ? req.query['accountId'] : undefined;
    const search = typeof req.query['search'] === 'string' ? req.query['search'] : undefined;
    const category = typeof req.query['category'] === 'string' ? req.query['category'] : undefined;
    const tier = typeof req.query['tier'] === 'string' ? Number(req.query['tier']) : undefined;
    const limit = typeof req.query['limit'] === 'string' ? Number(req.query['limit']) : 180;
    const privacyParam = typeof req.query['privacy'] === 'string' ? req.query['privacy'] : undefined;
    const privacyOverride =
      privacyParam === '1' || privacyParam === 'true'
        ? { hideName: true, hideAccountId: true, hideVbucks: true }
        : privacyParam === '0' || privacyParam === 'false'
          ? { hideName: false, hideAccountId: false, hideVbucks: false }
          : undefined;
    const report = buildFullCheckerReport({ viewMode, accountId, privacyOverride, search, category, tier, limit });
    res.json({ ok: true, report });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Checker failed.' });
  }
});

app.get('/api/checker/render.png', async (req, res) => {
  try {
    const rawView = typeof req.query['view'] === 'string' ? req.query['view'] : 'summary';
    const viewMode: CheckerViewMode = ['summary', 'full', 'exclusives', 'stw'].includes(rawView)
      ? (rawView as CheckerViewMode)
      : 'summary';
    const accountId = typeof req.query['accountId'] === 'string' ? req.query['accountId'] : undefined;
    const privacyParam = typeof req.query['privacy'] === 'string' ? req.query['privacy'] : undefined;
    const privacyOverride =
      privacyParam === '1' || privacyParam === 'true'
        ? { hideName: true, hideAccountId: true, hideVbucks: true }
        : privacyParam === '0' || privacyParam === 'false'
          ? { hideName: false, hideAccountId: false, hideVbucks: false }
          : undefined;
    const { buffer } = await renderCheckerCompositePng({ viewMode, accountId, privacyOverride });
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Disposition', `inline; filename="projectr_checker_${viewMode}.png"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(buffer);
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'PNG render failed.' });
  }
});

app.get('/api/checker/accounts', (_req, res) => {
  res.json({ ok: true, ...listPublicAccounts() });
});

app.post('/api/checker/accounts', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ ok: false, error: 'Forbidden origin.' });
    return;
  }
  try {
    const body = (req.body || {}) as {
      label?: string;
      accountId?: string;
      displayName?: string;
      deviceId?: string;
      secret?: string;
      platform?: 'PC' | 'PlayStation' | 'Xbox' | 'Switch' | 'Mobile';
      bindToBackend?: boolean;
    };
    const result = saveDeviceAuthAccount({
      label: body.label || body.displayName || 'Saved Account',
      accountId: body.accountId || '',
      displayName: body.displayName || body.accountId || '',
      deviceId: body.deviceId,
      secret: body.secret,
      platform: body.platform,
      bindToBackend: body.bindToBackend,
    });
    void syncVaultAthenaFile().catch(() => {});
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Could not save account.' });
  }
});

app.post('/api/checker/accounts/active', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ ok: false, error: 'Forbidden origin.' });
    return;
  }
  try {
    const body = (req.body || {}) as { accountId?: string };
    const result = setActiveCheckerAccount(body.accountId || '');
    void syncVaultAthenaFile().catch(() => {});
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(404).json({ ok: false, error: err instanceof Error ? err.message : 'Account not found.' });
  }
});

app.delete('/api/checker/accounts/:id', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ ok: false, error: 'Forbidden origin.' });
    return;
  }
  try {
    const result = deleteCheckerAccount(req.params.id);
    void syncVaultAthenaFile().catch(() => {});
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Could not remove account.' });
  }
});

app.post('/api/checker/privacy', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ ok: false, error: 'Forbidden origin.' });
    return;
  }
  const body = (req.body || {}) as { hideName?: boolean; hideAccountId?: boolean; hideVbucks?: boolean };
  res.json({ ok: true, privacy: updateCheckerPrivacy(body) });
});

app.get('/api/epic/bridge-status', (_req, res) => {
  try {
    res.json({ ok: true, status: getEpicBridgeStatus() });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Bridge status failed.' });
  }
});

app.post('/api/epic/connect', async (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ ok: false, error: 'Forbidden origin.' });
    return;
  }
  try {
    const result = await connectEpicAccount((req.body || {}) as Parameters<typeof connectEpicAccount>[0]);
    res.json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Epic connect failed.' });
  }
});

app.post('/api/epic/sync', async (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ ok: false, error: 'Forbidden origin.' });
    return;
  }
  try {
    const accountId = typeof req.body?.accountId === 'string' ? req.body.accountId : undefined;
    const result = await syncConnectedEpicAccount(accountId);
    res.json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Epic sync failed.' });
  }
});

app.get('/api/epic/export-athena', async (req, res) => {
  try {
    const accountId = typeof req.query['accountId'] === 'string' ? req.query['accountId'] : undefined;
    const exported = await exportAthenaJsonForAccount(accountId);
    const safeName = exported.accountId.replace(/[^a-zA-Z0-9_-]/g, '_');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="athena_${safeName}.json"`);
    res.setHeader('Cache-Control', 'no-store');
    res.json(exported.profile);
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Export failed.' });
  }
});

app.get('/api/epic/hosts-config', (_req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.send(buildHostsAndProxyGuide());
});

app.get('/api/checker/purge-audit', (_req, res) => {
  const audit = purgeCachedCosmeticsMetadataIndex();
  res.json({ ok: true, updated: audit.updated, purgedCount: audit.purgedIds.length, report: audit.report });
});

app.get('/api/checker/:accountId/render.png', async (req, res) => {
  try {
    const rawScope = typeof req.query['scope'] === 'string' ? req.query['scope'] : 'all';
    const scope: 'all' | 'locker' | 'stw' = rawScope === 'locker' || rawScope === 'stw' ? rawScope : 'all';
    const category = typeof req.query['category'] === 'string' ? req.query['category'] : undefined;
    const rawOwn = typeof req.query['ownership'] === 'string' ? req.query['ownership'] : 'all';
    const ownership: OwnershipFilter = [
      'all',
      'owned',
      'slotted',
      'missing',
      'exclusives',
      'favorites',
      'archived',
    ].includes(rawOwn)
      ? (rawOwn as OwnershipFilter)
      : 'all';
    const page = typeof req.query['page'] === 'string' ? Number(req.query['page']) : 1;
    const theme: 'dark' | 'light' = req.query['theme'] === 'light' ? 'light' : 'dark';
    const { buffer } = await renderAppleCheckerPng({
      accountId: req.params.accountId,
      scope,
      category,
      ownership,
      page: Number.isFinite(page) ? page : 1,
      theme,
    });
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Disposition', `inline; filename="projectr_check_${scope}.png"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(buffer);
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Render failed.' });
  }
});

app.get('/api/checker/:accountId/export', (req, res) => {
  try {
    const format = req.query['format'] === 'csv' ? 'csv' : 'json';
    const data = queryLosslessChecker({
      accountId: req.params.accountId,
      category: typeof req.query['category'] === 'string' ? req.query['category'] : 'all',
      ownership: typeof req.query['ownership'] === 'string' && ['all', 'owned', 'slotted', 'missing', 'exclusives'].includes(req.query['ownership'])
        ? (req.query['ownership'] as OwnershipFilter)
        : 'all',
      page: 1,
      pageSize: 200,
    });
    if (format === 'csv') {
      const escCsv = (v: string | number | boolean | null) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const lines = [
        'name,category,group,ownership_state,rarity,power_level,season_introduced,template_id',
        ...data.items.map((it) =>
          [
            escCsv(it.name),
            escCsv(it.category),
            escCsv(it.group),
            escCsv(it.ownership_state),
            escCsv(it.rarity),
            escCsv(it.power_level ?? ''),
            escCsv(it.season_introduced),
            escCsv(it.template_id),
          ].join(','),
        ),
      ];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="projectr_locker_${req.params.accountId}.csv"`);
      res.send(lines.join('\n'));
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="projectr_locker_${req.params.accountId}.json"`);
    res.json(data);
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Export failed.' });
  }
});

app.get('/api/checker/:accountId', (req, res) => {
  try {
    const rawOwn = typeof req.query['ownership'] === 'string' ? req.query['ownership'] : 'all';
    const ownership: OwnershipFilter = ['all', 'owned', 'slotted', 'missing', 'exclusives'].includes(rawOwn)
      ? (rawOwn as OwnershipFilter)
      : 'all';
    const page = typeof req.query['page'] === 'string' ? Number(req.query['page']) : 1;
    const pageSize = typeof req.query['page_size'] === 'string' ? Number(req.query['page_size']) : 60;
    const data = queryLosslessChecker({
      accountId: req.params.accountId,
      category: typeof req.query['category'] === 'string' ? req.query['category'] : 'summary',
      ownership,
      rarity: typeof req.query['rarity'] === 'string' ? req.query['rarity'] : undefined,
      search: typeof req.query['search'] === 'string' ? req.query['search'] : undefined,
      sort: typeof req.query['sort'] === 'string' ? req.query['sort'] : undefined,
      page: Number.isFinite(page) ? page : 1,
      pageSize: Number.isFinite(pageSize) ? pageSize : 60,
    });
    res.json({ ok: true, ...data });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Checker query failed.' });
  }
});

// ---------------------------------------------------------------------------
// Unreleased Cosmetics Disabled — Strictly Released Cosmetics Only
// ---------------------------------------------------------------------------

app.get('/api/catalog/unreleased/summary', (_req, res) => {
  res.json({
    ok: true,
    disabled: true,
    totalRawItems: 0,
    latestPatchAdditions: 0,
    latestBuildVersion: '44.10',
    statusCounts: {
      UNRELEASED_ENCRYPTED: 0,
      UNRELEASED_DECRYPTED: 0,
      TBD_PLACEHOLDER: 0,
      DEV_NPC_BOSS_ONLY: 0,
      SCRAPPED_REMOVED: 0,
    },
    categoryCounts: {},
    eraCounts: {},
    withIconCount: 0,
    withVariantsCount: 0,
    sandbox: {
      lockerMode: 'clean',
      isolatedFromCleanAll: true,
      profileRevision: 0,
      equippedCount: 0,
      recentXmppEvents: [],
      lastSyncedAt: null,
      lastSyncSources: [],
    },
  });
});

app.get('/api/catalog/unreleased/diff', (req, res) => {
  res.json({
    ok: true,
    disabled: true,
    oldBuild: typeof req.query['old_build'] === 'string' ? req.query['old_build'] : '28.00',
    newBuild: typeof req.query['new_build'] === 'string' ? req.query['new_build'] : '44.10',
    added: [],
    removed: [],
  });
});

app.post('/api/catalog/unreleased/sync', (_req, res) => {
  setUnreleasedSandboxMode('clean');
  res.json({
    ok: true,
    disabled: true,
    totalRawItems: 0,
    latestPatchAdditions: 0,
    statusCounts: {
      UNRELEASED_ENCRYPTED: 0,
      UNRELEASED_DECRYPTED: 0,
      TBD_PLACEHOLDER: 0,
      DEV_NPC_BOSS_ONLY: 0,
      SCRAPPED_REMOVED: 0,
    },
    categoryCounts: {},
    eraCounts: {},
    withIconCount: 0,
    withVariantsCount: 0,
    sandbox: { lockerMode: 'clean', isolatedFromCleanAll: true, equippedCount: 0, recentXmppEvents: [] },
  });
});

app.post('/api/catalog/unreleased/sandbox-mode', (req, res) => {
  const raw = typeof req.body?.mode === 'string' ? req.body.mode : 'clean';
  const state = setUnreleasedSandboxMode('clean');
  if (raw === 'unreleased_all') {
    res.status(403).json({
      ok: false,
      disabled: true,
      lockerMode: 'clean',
      isolatedFromCleanAll: true,
      error: 'Unreleased cosmetics are disabled across all APIs.',
    });
    return;
  }
  res.json({
    ok: true,
    lockerMode: state.lockerMode,
    isolatedFromCleanAll: true,
    profileRevision: state.profileRevision,
  });
});

app.post('/api/catalog/unreleased/equip', (_req, res) => {
  res.status(403).json({
    ok: false,
    disabled: true,
    error: 'Unreleased cosmetics are disabled across all APIs.',
  });
});

app.get('/api/catalog/unreleased', (req, res) => {
  const limit = typeof req.query['limit'] === 'string' ? Number(req.query['limit']) || 48 : 48;
  res.json({
    ok: true,
    disabled: true,
    items: [],
    total: 0,
    page: 1,
    limit,
    totalPages: 0,
  });
});

app.get('/api/catalog/unreleased/:template_id', (_req, res) => {
  res.status(404).json({ ok: false, disabled: true, error: 'Unreleased cosmetics are disabled.' });
});

app.get('/api/locker/catalog', async (req, res) => {
  try {
    const rawCat = typeof req.query['category'] === 'string' ? req.query['category'] : 'all';
    const rawSeason = typeof req.query['season'] === 'string' ? req.query['season'] : 'all';
    const rawSearch = typeof req.query['search'] === 'string' ? req.query['search'] : '';
    const exclusivesOnly = req.query['exclusivesOnly'] === 'true' || req.query['exclusivesOnly'] === '1';
    const favoritesOnly = req.query['favoritesOnly'] === 'true' || req.query['favoritesOnly'] === '1';
    const rawArchiveMode = typeof req.query['archivedMode'] === 'string' ? req.query['archivedMode'] : 'all';
    const archivedMode: 'all' | 'exclude' | 'only' =
      rawArchiveMode === 'exclude' || rawArchiveMode === 'only' ? rawArchiveMode : 'all';
    const rawSort = typeof req.query['sort'] === 'string' ? req.query['sort'] : 'rarity';
    const page = Number(req.query['page'] || 1);
    const limit = Number(req.query['limit'] || 48);

    const allowedCats = new Set<LockerCategoryFilter>([
      'all',
      'exclusives',
      'outfits',
      'back_blings',
      'pickaxes',
      'gliders',
      'contrails',
      'emotes',
      'sprays',
      'emoticons',
      'toys',
      'wraps',
      'kicks',
      'sidekicks',
      'vehicles',
      'instruments',
      'auras',
      'jam_tracks',
      'lego',
      'fall_guys',
      'sprites',
      'music_packs',
      'loading_screens',
      'banners',
      'extras',
    ]);
    const allowedSorts = new Set<LockerSortMode>(['rarity', 'price', 'season', 'alphabetical']);

    const result = await queryCosmeticCatalog({
      category: allowedCats.has(rawCat as LockerCategoryFilter)
        ? (rawCat as LockerCategoryFilter)
        : 'all',
      season: rawSeason,
      search: rawSearch,
      exclusivesOnly,
      favoritesOnly,
      archivedMode,
      sort: allowedSorts.has(rawSort as LockerSortMode) ? (rawSort as LockerSortMode) : 'rarity',
      page,
      limit,
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to query cosmetic catalog.',
    });
  }
});

app.get('/api/locker/cache-status', (_req, res) => {
  res.json({ ok: true, cache: getCosmeticCacheStats() });
});

app.post('/api/locker/cache-warm', async (_req, res) => {
  if (_req.body !== undefined && !hasExactJsonKeys(_req.body, [])) {
    res.status(400).json({ error: 'Invalid request payload.' });
    return;
  }
  try {
    await getCosmeticIndex(true);
    res.json({ ok: true, cache: getCosmeticCacheStats() });
  } catch (err) {
    res.status(502).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to refresh cosmetic index.',
    });
  }
});

app.get('/api/catalog/official-sync', (_req, res) => {
  res.json({ ok: true, sync: getOfficialReleaseSyncState() });
});

app.post('/api/catalog/official-sync', async (req, res) => {
  if (req.body !== undefined && !hasExactJsonKeys(req.body, ['forceCatalogRefresh'])) {
    res.status(400).json({ ok: false, error: 'Invalid request payload.' });
    return;
  }
  const body = (req.body || {}) as { forceCatalogRefresh?: unknown };
  if (body.forceCatalogRefresh !== undefined && typeof body.forceCatalogRefresh !== 'boolean') {
    res.status(400).json({ ok: false, error: 'forceCatalogRefresh must be a boolean.' });
    return;
  }
  try {
    const sync = await runOfficialReleaseSync({
      forceCatalogRefresh: Boolean(body.forceCatalogRefresh),
      reason: 'manual',
      onSynced: () => forwardPortalSyncToBackend({ ...getVault(), syncScope: 'both' }),
    });
    res.json({ ok: true, sync });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to run official release sync.',
    });
  }
});

app.post('/api/locker/render', async (req, res) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    if (!hasExactJsonKeys(body, [
      'source',
      'target',
      'athenaJson',
      'theme',
      'category',
      'season',
      'sort',
      'exclusivesOnly',
      'displayName',
    ])) {
      res.status(400).json({ error: 'Invalid request payload.' });
      return;
    }
    const sources = ['account', 'equipped', 'fortnite_gg', 'athena_json', 'athena'];
    const themes = ['ak47', 'ak47_square', 'fortnite_gg'];
    const categories = [
      'all',
      'exclusives',
      'outfits',
      'back_blings',
      'pickaxes',
      'gliders',
      'contrails',
      'emotes',
      'sprays',
      'emoticons',
      'toys',
      'wraps',
      'kicks',
      'sidekicks',
      'vehicles',
      'instruments',
      'auras',
      'jam_tracks',
      'lego',
      'fall_guys',
      'sprites',
      'music_packs',
      'loading_screens',
      'banners',
      'extras',
    ];
    const sorts = ['rarity', 'price', 'season', 'alphabetical'];
    if (
      (body['source'] !== undefined &&
        (typeof body['source'] !== 'string' || !sources.includes(body['source']))) ||
      (body['target'] !== undefined &&
        (typeof body['target'] !== 'string' || body['target'].length > 4096)) ||
      (body['athenaJson'] !== undefined && typeof body['athenaJson'] !== 'string') ||
      (body['theme'] !== undefined &&
        (typeof body['theme'] !== 'string' || !themes.includes(body['theme']))) ||
      (body['category'] !== undefined &&
        (typeof body['category'] !== 'string' || !categories.includes(body['category']))) ||
      (body['season'] !== undefined &&
        (typeof body['season'] !== 'string' || body['season'].length > 24)) ||
      (body['sort'] !== undefined &&
        (typeof body['sort'] !== 'string' || !sorts.includes(body['sort']))) ||
      (body['exclusivesOnly'] !== undefined && typeof body['exclusivesOnly'] !== 'boolean') ||
      (body['displayName'] !== undefined &&
        (typeof body['displayName'] !== 'string' || body['displayName'].length > 80))
    ) {
      res.status(400).json({ error: 'Invalid request payload.' });
      return;
    }
    const rawSource = String(body['source'] || 'account').toLowerCase();
    const source: LockerSource =
      rawSource === 'fortnite_gg'
        ? 'fortnite_gg'
        : rawSource === 'equipped'
          ? 'equipped'
          : rawSource === 'athena_json' || rawSource === 'athena'
            ? 'athena_json'
            : 'account';
    const rawTheme = String(body['theme'] || 'ak47').toLowerCase();
    const theme: LockerTheme =
      rawTheme === 'fortnite_gg'
        ? 'fortnite_gg'
        : rawTheme === 'ak47_square'
          ? 'ak47_square'
          : 'ak47';
    const allowedCats = new Set<LockerCategoryFilter>([
      'all',
      'exclusives',
      'outfits',
      'back_blings',
      'pickaxes',
      'gliders',
      'contrails',
      'emotes',
      'sprays',
      'emoticons',
      'toys',
      'wraps',
      'kicks',
      'sidekicks',
      'vehicles',
      'instruments',
      'auras',
      'jam_tracks',
      'lego',
      'fall_guys',
      'sprites',
      'music_packs',
      'loading_screens',
      'banners',
      'extras',
    ]);
    const rawCat = String(body['category'] || 'all') as LockerCategoryFilter;
    const category: LockerCategoryFilter = allowedCats.has(rawCat) ? rawCat : 'all';
    const allowedSorts = new Set<LockerSortMode>(['rarity', 'price', 'season', 'alphabetical']);
    const rawSort = String(body['sort'] || 'rarity') as LockerSortMode;
    const sort: LockerSortMode = allowedSorts.has(rawSort) ? rawSort : 'rarity';

    const result = await renderLockerCollage({
      source,
      target: typeof body['target'] === 'string' ? body['target'] : undefined,
      athenaJson: body['athenaJson'],
      theme,
      category,
      season: typeof body['season'] === 'string' ? body['season'] : 'all',
      sort,
      exclusivesOnly: Boolean(body['exclusivesOnly']),
      preserveFullResolution: true,
      displayNameOverride:
        typeof body['displayName'] === 'string' && body['displayName'].trim()
          ? body['displayName'].trim()
          : undefined,
    });

    const isVaultBacked =
      source === 'account' ||
      (source === 'athena_json' &&
        !(typeof body['athenaJson'] === 'string' && body['athenaJson'].trim()) &&
        !(typeof body['target'] === 'string' && body['target'].trim()));
    const v = isVaultBacked ? getVault() : null;

    res.json({
      ok: true,
      summary: result.summary,
      accountStats: v
        ? {
            buildVersion: v.buildVersion,
            progressionMode: v.progressionMode,
            vbucks: v.vbucks,
            returnTickets: v.returnTickets,
            battlePassLevel: v.battlePassLevel,
            xp: v.xp,
            wins: v.stats.wins,
            eliminations: v.stats.eliminations,
            matchesPlayed: v.stats.matchesPlayed,
            stwPowerLevel: v.stwPowerLevel,
            victoryCrowns: v.victoryCrowns ?? 0,
            rankedRank: v.rankedRank || 'Unranked',
            solidGoldPeelyPercent: v.solidGoldPeelyPercent,
            scratched8BallPercent: v.scratched8BallPercent,
          }
        : undefined,
      imageDataUrl: `data:${result.summary.mimeType};base64,${result.buffer.toString('base64')}`,
    });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to generate locker image.',
    });
  }
});

app.get('/api/stw/locker/cache-status', (_req, res) => {
  res.json({ ok: true, cache: getStwCacheStats() });
});

app.post('/api/stw/locker/cache-warm', async (req, res) => {
  if (req.body !== undefined && !hasExactJsonKeys(req.body, [])) {
    res.status(400).json({ error: 'Invalid request payload.' });
    return;
  }
  try {
    await getStwIndex(true);
    res.json({ ok: true, cache: getStwCacheStats() });
  } catch (err) {
    res.status(502).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to refresh STW catalog.',
    });
  }
});

app.post('/api/stw/locker/render', async (req, res) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    if (!hasExactJsonKeys(body, ['category', 'sort', 'theme', 'foundersOnly', 'displayName'])) {
      res.status(400).json({ error: 'Invalid request payload.' });
      return;
    }
    const allowedCats = new Set<StwCategoryFilter>([
      'all',
      'founders',
      'heroes',
      'ranged',
      'melee',
      'traps',
      'survivors',
      'defenders',
      'team_perks',
      'gadgets',
      'ingredients',
      'resources',
      'ammo',
      'llamas',
    ]);
    const allowedSorts = new Set<StwSortMode>(['rarity', 'tier', 'alphabetical', 'subtype']);
    const allowedThemes = new Set<StwTheme>(['ak47', 'fortnite_gg']);

    const category =
      typeof body['category'] === 'string' && allowedCats.has(body['category'] as StwCategoryFilter)
        ? (body['category'] as StwCategoryFilter)
        : 'all';
    const sort =
      typeof body['sort'] === 'string' && allowedSorts.has(body['sort'] as StwSortMode)
        ? (body['sort'] as StwSortMode)
        : 'rarity';
    const theme =
      typeof body['theme'] === 'string' && allowedThemes.has(body['theme'] as StwTheme)
        ? (body['theme'] as StwTheme)
        : 'ak47';

    const result = await renderStwCollage({
      category,
      sort,
      theme,
      foundersOnly: Boolean(body['foundersOnly']),
      displayNameOverride:
        typeof body['displayName'] === 'string' && body['displayName'].trim()
          ? body['displayName'].trim().slice(0, 80)
          : undefined,
    });
    const v = getVault();
    res.json({
      ok: true,
      summary: result.summary,
      stwStats: {
        stwPowerLevel: v.stwPowerLevel,
        stwTwinePeaksUnlocked: v.stwTwinePeaksUnlocked,
        stwMissionsCompleted: v.stats.stwMissionsCompleted,
        vbucks: v.vbucks,
        buildVersion: v.buildVersion,
      },
      imageDataUrl: `data:${result.summary.mimeType};base64,${result.buffer.toString('base64')}`,
    });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to generate STW armory image.',
    });
  }
});

app.get('/api/stw/exclusives/list', (req, res) => {
  const catRaw = typeof req.query['category'] === 'string' ? req.query['category'].trim() : undefined;
  const allowed: Set<StwExclusiveCategory> = new Set([
    'founders',
    'platform_promo',
    'starter_packs',
    'event_mythics',
    'cross_mode_br',
  ]);
  const category = catRaw && allowed.has(catRaw as StwExclusiveCategory) ? (catRaw as StwExclusiveCategory) : undefined;
  const items = listFilteredStwExclusives(category);
  res.json({ ok: true, count: items.length, items, evolutionPaths: STW_EVOLUTION_PATH });
});

app.get('/api/stw/exclusives/inspect/:itemId', (req, res) => {
  const found = inspectStwExclusiveItem(req.params.itemId || '');
  if (!found) {
    res.status(404).json({ ok: false, error: 'Verified retail STW item not found or excluded by filter.' });
    return;
  }
  res.json({ ok: true, item: found, evolutionPaths: STW_EVOLUTION_PATH });
});

app.post('/api/stw/exclusives/grant', async (req, res) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const bundleRaw = String(body['bundle'] || 'founders_ultimate').trim() as StwBundleId;
    const validBundles: Set<StwBundleId> = new Set([
      'founders_ultimate',
      'founders_limited',
      'platform_ps_xbox',
      'starter_packs_all',
      'battle_breakers',
      'birthday_heroes',
      'storm_king_mythics',
    ]);
    if (!validBundles.has(bundleRaw)) {
      res.status(400).json({ ok: false, error: `Unknown bundle key: ${bundleRaw}` });
      return;
    }
    const vault = getVault();
    if (vault.progressionMode === 'progression') {
      const configuredSecret = (process.env.PROJECTR_ADMIN_SECRET || '').trim();
      const sentSecret = String(req.headers['x-projectr-admin-secret'] || '').trim();
      const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
      const session = getSessionEntry(sid);
      const allowedOAuth = session?.discordUserId ? isOwnerDiscordUser(session.discordUserId) : false;
      const secretOk = Boolean(configuredSecret && sentSecret && sentSecret === configuredSecret);
      if (!allowedOAuth && !secretOk) {
        res.status(403).json({
          ok: false,
          error: 'Online Progression grants require admin authorization or OAuth owner role.',
        });
        return;
      }
    }

    const customPerks = Array.isArray(body['perks'])
      ? body['perks'].filter((v): v is string => typeof v === 'string')
      : undefined;
    const powerLevel = typeof body['powerLevel'] === 'number' ? Math.trunc(body['powerLevel']) : undefined;
    const result = grantStwBundleToVault(bundleRaw, { customPerks, powerLevel, actor: 'Web Portal / API' });
    res.json({ ...result, vault: getVault() });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Grant failed.' });
  }
});

app.post('/api/stw/exclusives/max-sandbox', async (req, res) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const vault = getVault();
    const includeModdedSandbox = body['includeModdedSandbox'] !== false;
    if (vault.progressionMode === 'progression' && includeModdedSandbox) {
      res.status(403).json({
        ok: false,
        error: 'Modded STW items are strictly blocked in Online Progression mode. Switch to Unlock All / Sandbox first.',
      });
      return;
    }
    const summary = applyStwSandboxMax({
      includeModdedSandbox,
      actor: 'STW Max Sandbox',
    });
    res.json({ ...summary, vault: getVault() });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to max STW sandbox.' });
  }
});

app.post('/api/stw/exclusives/render', async (req, res) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const bundle = typeof body['bundle'] === 'string' ? (body['bundle'] as StwBundleId) : undefined;
    const category = typeof body['category'] === 'string' ? (body['category'] as StwExclusiveCategory) : undefined;
    const items = bundle ? getItemsForStwBundle(bundle) : listFilteredStwExclusives(category);
    const rendered = await renderStwExclusivesShowcaseCard({
      title: bundle ? `STW Exclusives — ${bundle}` : 'Save the World Exclusive Catalog',
      subtitle: `${items.length} verified retail items • Copper T1 -> PL 144 evolution path`,
      items,
    });
    res.json({
      ok: true,
      filename: rendered.filename,
      width: rendered.width,
      height: rendered.height,
      count: items.length,
      imageDataUrl: `data:image/png;base64,${rendered.buffer.toString('base64')}`,
    });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to render STW showcase card.' });
  }
});

// ---------------------------------------------------------------------------
// Cross-Era All-in-One Save the World Max Inventory & Isolation API
// ---------------------------------------------------------------------------

app.get('/api/projectr/stw/status', (_req, res) => {
  const v = getVault();
  const snap = v.stwCrossEraSnapshot;
  res.json({
    ok: true,
    accountId: v.accountId,
    displayName: v.displayName,
    buildVersion: v.buildVersion,
    progressionMode: v.progressionMode,
    stwMaxApplied: Boolean(v.stwMaxApplied),
    onlineProgressionBlocked: isOnlineProgressionBlocked(v),
    stwTierMode: v.stwTierMode || 'auto_era_max',
    stwPerkMode: v.stwPerkMode || 'standard_godroll',
    stwIncludeFounders: v.stwIncludeFounders !== false,
    powerLevel: snap?.powerLevel ?? v.stwPowerLevel,
    itemPowerLevel: snap?.itemPowerLevel ?? (v.stwMaxApplied ? 144 : 1),
    counts: snap?.counts ?? null,
    stats: snap?.stats ?? null,
    updatedAt: snap?.updatedAt ?? v.updatedAt,
  });
});

const handleApplyStwMaxInventory = (req: express.Request, res: express.Response) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const v = getVault();
    const tierRaw = String(body['tierMode'] || 'auto_era_max').trim();
    const validTiers = new Set<StwTierMode>(['auto_era_max', 'pl_130', 'pl_144']);
    const tierMode: StwTierMode = validTiers.has(tierRaw as StwTierMode) ? (tierRaw as StwTierMode) : 'auto_era_max';

    const perkRaw = String(body['perkMode'] || 'standard_godroll').trim();
    const validPerks = new Set<StwPerkMode>(['standard_godroll', 'legacy_double_element', 'modded_6x_godroll']);
    const perkMode: StwPerkMode = validPerks.has(perkRaw as StwPerkMode) ? (perkRaw as StwPerkMode) : 'standard_godroll';

    if (v.progressionMode === 'progression' && perkMode !== 'standard_godroll') {
      res.status(403).json({
        ok: false,
        error: 'Legacy dual-element and modded 6x perks are strictly restricted to Offline / Sandbox mode.',
      });
      return;
    }

    const includeFounders = body['includeFounders'] !== false;
    const fillBackpack = body['fillBackpack'] !== false;
    const fillStorage = body['fillStorage'] !== false;
    const buildVersion =
      typeof body['buildVersion'] === 'string' && body['buildVersion'].trim()
        ? body['buildVersion'].trim().slice(0, 48)
        : v.buildVersion;
    const accountId =
      typeof body['accountId'] === 'string' && body['accountId'].trim()
        ? body['accountId'].trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64)
        : v.accountId;

    const snapshot = applyStwCrossEraMaxToVault({
      accountId,
      buildVersion,
      tierMode,
      perkMode,
      includeFounders,
      fillBackpack,
      fillStorage,
    });
    const latest = getVault();

    res.json({
      ok: true,
      sandboxLocked: true,
      onlineProgressionBlocked: true,
      vault: enrichVaultWithIcons(latest),
      ...buildSpritePayload(latest),
      accountId: snapshot.accountId,
      buildVersion: snapshot.buildVersion,
      clientCl: snapshot.clientCl,
      tierMode: snapshot.tierMode,
      perkMode: snapshot.perkMode,
      includeFounders: snapshot.includeFounders,
      powerLevel: snapshot.powerLevel,
      itemPowerLevel: snapshot.itemPowerLevel,
      counts: snapshot.counts,
      stats: snapshot.stats,
      summaryCardUrl: `/api/projectr/stw/summary-card/${encodeURIComponent(snapshot.accountId)}.png`,
      updatedAt: snapshot.updatedAt,
    });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to apply STW max inventory.' });
  }
};

app.post('/api/projectr/stw/max-inventory', handleApplyStwMaxInventory);
app.post('/api/stw/max-inventory/apply', handleApplyStwMaxInventory);

app.post('/api/projectr/stw/reset-inventory', (_req, res) => {
  try {
    const result = resetStwCrossEraInventoryInVault();
    res.json({
      ...result,
      onlineProgressionBlocked: false,
    });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to reset STW inventory.' });
  }
});

app.post('/api/projectr/stw/drop-pack', (req, res) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const presetRaw = String(body['preset'] || 'all').trim().toLowerCase();
    const allowedPresets = new Set(['all', 'msk', 'mythics', 'founders', 'traps']);
    const preset = allowedPresets.has(presetRaw) ? presetRaw : 'all';
    const result = applyStwDropPackInVault(preset);
    res.json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to apply STW drop pack.' });
  }
});

app.get('/api/projectr/stw/summary-card/:accountId', async (req, res) => {
  try {
    const rawParam = String(req.params.accountId || '').trim();
    const safeAccountId = rawParam.replace(/\.png$/i, '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || undefined;
    const pngBuffer = await renderStwSummaryCardPng(safeAccountId);
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `inline; filename="stw_summary_${safeAccountId || 'player'}.png"`);
    res.status(200).send(pngBuffer);
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to render STW summary card PNG.' });
  }
});

app.post('/api/projectr/online-progression/commit', (_req, res) => {
  const v = getVault();
  if (isOnlineProgressionBlocked(v)) {
    res.status(403).json({
      ok: false,
      error: 'Sandbox-maxed STW profile cannot commit Online Progression rewards or match stats. Reset STW inventory first.',
    });
    return;
  }
  res.json({ ok: true, allowed: true });
});

app.post('/api/vault/progressive', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  if (!hasExactJsonKeys(req.body, ['solidGoldPeelyPercent', 'scratched8BallPercent']) ||
      (req.body.solidGoldPeelyPercent === undefined && req.body.scratched8BallPercent === undefined) ||
      (req.body.solidGoldPeelyPercent !== undefined && typeof req.body.solidGoldPeelyPercent !== 'number') ||
      (req.body.scratched8BallPercent !== undefined && typeof req.body.scratched8BallPercent !== 'number')) {
    res.status(400).json({ error: 'Invalid request payload.' });
    return;
  }
  const peely = req.body.solidGoldPeelyPercent;
  const eightBall = req.body.scratched8BallPercent;
  const vault = updateVault((v) => {
    if (typeof peely === 'number' && !Number.isNaN(peely)) {
      v.solidGoldPeelyPercent = Math.max(0, Math.min(100, Math.trunc(peely)));
    }
    if (typeof eightBall === 'number' && !Number.isNaN(eightBall)) {
      v.scratched8BallPercent = Math.max(0, Math.min(100, Math.trunc(eightBall)));
    }
  }, 'Web Portal');
  void syncVaultAthenaFile().catch(() => {});
  res.json({ ok: true, vault });
});

app.post('/api/vault/stats', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  if (!hasExactJsonKeys(req.body, [
    'wins',
    'eliminations',
    'matchesPlayed',
    'battlePassLevel',
    'stwPowerLevel',
  ])) {
    res.status(400).json({ error: 'Invalid request payload.' });
    return;
  }
  if (
    Object.keys(req.body).length === 0 ||
    Object.values(req.body).some((value) => typeof value !== 'number' || !Number.isFinite(value))
  ) {
    res.status(400).json({ error: 'Invalid request payload.' });
    return;
  }
  const body = req.body as {
    wins?: number;
    eliminations?: number;
    matchesPlayed?: number;
    battlePassLevel?: number;
    stwPowerLevel?: number;
  };
  const vault = updateVault((v) => {
    if (typeof body.wins === 'number' && !Number.isNaN(body.wins)) {
      v.stats.wins = Math.max(0, Math.min(100000, Math.trunc(body.wins)));
    }
    if (typeof body.eliminations === 'number' && !Number.isNaN(body.eliminations)) {
      v.stats.eliminations = Math.max(0, Math.min(1000000, Math.trunc(body.eliminations)));
    }
    if (typeof body.matchesPlayed === 'number' && !Number.isNaN(body.matchesPlayed)) {
      v.stats.matchesPlayed = Math.max(0, Math.min(1000000, Math.trunc(body.matchesPlayed)));
    }
    if (typeof body.battlePassLevel === 'number' && !Number.isNaN(body.battlePassLevel)) {
      v.battlePassLevel = Math.max(1, Math.min(1000, Math.trunc(body.battlePassLevel)));
      v.xp = v.battlePassLevel * 80000;
    }
    if (typeof body.stwPowerLevel === 'number' && !Number.isNaN(body.stwPowerLevel)) {
      v.stwPowerLevel = Math.max(1, Math.min(145, Math.trunc(body.stwPowerLevel)));
    }
  }, 'Web Portal');
  void syncVaultAthenaFile().catch(() => {});
  res.json({ ok: true, vault });
});

app.post('/api/vault/shop/rotate', async (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  const body = (req.body || {}) as Record<string, unknown>;
  if (req.body !== undefined && !hasExactJsonKeys(body, ['mode', 'refresh'])) {
    res.status(400).json({ error: 'Invalid request payload.' });
    return;
  }
  const mode = body['mode'] === 'curated' ? 'curated' : 'live';
  const refresh = Boolean(body['refresh']);
  const vault =
    mode === 'curated'
      ? rotateVaultShop('Web Portal')
      : await rotateVaultShopLive('Web Portal', { forceRefresh: refresh });
  res.json({ ok: true, vault: enrichVaultWithIcons(vault) });
});

app.post('/api/vault/shop/buy', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  if (!hasExactJsonKeys(req.body, ['offerId']) || typeof req.body.offerId !== 'string') {
    res.status(400).json({ error: 'Invalid request payload.' });
    return;
  }
  const offerId = String(req.body.offerId || '').trim();
  const result = buyVaultShopOffer(offerId, 'Web Portal');
  if (!result.ok) {
    res.status(result.alreadyOwned ? 409 : 400).json({
      ok: false,
      alreadyOwned: Boolean(result.alreadyOwned),
      error: result.error || 'Purchase failed.',
      vault: result.vault,
    });
    return;
  }
  res.json({ ok: true, boughtTitle: result.boughtTitle, vault: result.vault });
});

app.post('/api/vault/packs/buy', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  if (!hasExactJsonKeys(req.body, ['packId']) || typeof req.body.packId !== 'string') {
    res.status(400).json({ error: 'Invalid request payload.' });
    return;
  }
  const packId = String(req.body.packId || '').trim();
  const result = buyVaultPack(packId, 'Web Portal');
  if (!result.ok || !result.pack) {
    res.status(400).json({
      ok: false,
      error: result.error || 'Pack purchase failed.',
      vault: enrichVaultWithIcons(result.vault),
    });
    return;
  }
  const pack = result.pack;
  void syncVaultAthenaFile().catch(() => {});
  forwardPortalSyncToBackend(result.vault, {
    vbucks: result.vault.vbucks,
    grantedTemplateIds: pack.items.map((item) => item.templateId),
    passLevels: pack.passLevels,
    grantPassPremium: pack.grantPremium,
  });
  res.json({
    ok: true,
    boughtTitle: result.boughtTitle,
    pack,
    vault: enrichVaultWithIcons(result.vault),
  });
});

// Start Discord OAuth 2.0 user + guild linking flow
app.get('/api/auth/url', (_req, res) => {
  const clientId = process.env['DISCORD_CLIENT_ID'];
  const clientSecret = process.env['DISCORD_CLIENT_SECRET'];
  if (!clientId || !clientSecret) {
    res.status(500).json({
      error:
        'DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET are not configured in the local environment.',
    });
    return;
  }

  res.setHeader('Cache-Control', 'no-store');
  const { state, nonce } = createOAuthState();
  res.cookie(STATE_COOKIE_NAME, nonce, {
    ...STATE_COOKIE_BASE,
    maxAge: 10 * 60 * 1000,
  });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getRedirectUri('/auth/callback'),
    response_type: 'code',
    scope: DISCORD_SCOPES,
    state,
    prompt: 'consent',
  });
  res.json({ url: `${DISCORD_AUTHORIZE_URL}?${params.toString()}` });
});

// Start Discord OAuth 2.0 Code Grant flow that BOTH links user account AND adds the bot to a server
app.get('/api/bot/invite-url', (req, res) => {
  const clientId = process.env['DISCORD_CLIENT_ID'];
  const clientSecret = process.env['DISCORD_CLIENT_SECRET'];
  if (!clientId || !clientSecret) {
    res.status(500).json({
      error:
        'DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET are not configured in the local environment.',
    });
    return;
  }

  const rawPerms = typeof req.query['permissions'] === 'string' ? req.query['permissions'] : '274877975552';
  const permissions = /^\d+$/.test(rawPerms) ? rawPerms : '274877975552';
  const guildId = typeof req.query['guild_id'] === 'string' ? req.query['guild_id'].trim() : '';

  res.setHeader('Cache-Control', 'no-store');
  const { state, nonce } = createOAuthState();
  res.cookie(STATE_COOKIE_NAME, nonce, {
    ...STATE_COOKIE_BASE,
    maxAge: 10 * 60 * 1000,
  });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getRedirectUri('/auth/callback'),
    response_type: 'code',
    scope: 'identify guilds bot applications.commands',
    permissions,
    integration_type: '0',
    state,
  });
  if (isSnowflake(guildId)) {
    params.set('guild_id', guildId);
    params.set('disable_guild_select', 'false');
  }
  res.json({ url: `${DISCORD_AUTHORIZE_URL}?${params.toString()}` });
});

// Discord OAuth callback (both with and without trailing slash)
app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
  const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  let stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;
  if (!stateNonce && typeof req.headers.cookie === 'string') {
    const match = req.headers.cookie
      .split(';')
      .map((p) => p.trim())
      .find((p) => p.startsWith(`${STATE_COOKIE_NAME}=`));
    if (match) {
      stateNonce = decodeURIComponent(match.slice(STATE_COOKIE_NAME.length + 1));
    }
  }

  res.setHeader('Cache-Control', 'no-store');
  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);

  if (error || !code) {
    res
      .status(400)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'OAuth authorization could not be completed.'));
    return;
  }

  const stateCheck = consumeOAuthStateDetailed(state, stateNonce);
  if (stateCheck !== 'ok') {
    res
      .status(400)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'OAuth authorization could not be completed.'));
    return;
  }

  try {
    const tokenResp = await fetch(DISCORD_TOKEN_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: process.env['DISCORD_CLIENT_ID'] || '',
        client_secret: process.env['DISCORD_CLIENT_SECRET'] || '',
        code,
        redirect_uri: getRedirectUri('/auth/callback'),
      }),
    });

    const tokenData = (await tokenResp.json()) as {
      access_token?: string;
      error?: string;
      error_description?: string;
      guild?: { id?: string; name?: string };
    };

    if (!tokenResp.ok || !tokenData.access_token) {
      throw new Error(tokenData.error_description || tokenData.error || 'Token exchange failed');
    }

    const sessionId = crypto.randomBytes(32).toString('hex');
    saveSessionToken(sessionId, tokenData.access_token);
    try {
      const meResp = await fetch(`${DISCORD_API_BASE}/users/@me`, {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      if (meResp.ok) {
        const me = (await meResp.json()) as DiscordUserResponse;
        const discordName = me.global_name || me.username;
        setSessionIdentity(sessionId, me.id, discordName);
        updateVault((v) => {
          v.linkedDiscord = {
            ...(v.linkedDiscord || {}),
            userId: me.id,
            username: discordName,
            linkedAt: new Date().toISOString(),
          };
        }, 'Discord Link');
      }
    } catch {
      // Identity will also be refreshed on /api/auth/status
    }
    if (tokenData.guild?.id && tokenData.guild?.name) {
      const permissionsMask =
        typeof req.query['permissions'] === 'string' && /^\d+$/.test(req.query['permissions'])
          ? req.query['permissions']
          : '274877975552';
      setSessionBinding(sessionId, {
        guildId: tokenData.guild.id,
        guildName: tokenData.guild.name,
        botClientId: process.env['DISCORD_CLIENT_ID'] || '',
        permissionsMask,
        linkedAt: new Date().toISOString(),
      });
    }
    res.cookie(SESSION_COOKIE_NAME, sessionId, {
      ...BASE_COOKIE_OPTIONS,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    res.type('html').send(renderOAuthCallbackHtml(true));
  } catch (err) {
    console.error('Discord OAuth callback error:', err);
    res
      .status(500)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'Discord token exchange failed'));
  }
});

// Return connection state, linked Discord account profile, and manageable Discord servers
app.get('/api/auth/status', async (req, res) => {
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const session = getSessionEntry(sid);
  const accessToken = session?.accessToken ?? null;
  const clientId = process.env['DISCORD_CLIENT_ID'] || '';
  const clientSecret = process.env['DISCORD_CLIENT_SECRET'] || '';

  const hasBotToken = Boolean((process.env['DISCORD_BOT_TOKEN'] || '').trim());

  if (!accessToken) {
    res.json({
      connected: false,
      oauthConfigured: Boolean(clientId && clientSecret),
      hasBotToken,
      configuredClientId: clientId,
      redirectUri: getRedirectUri('/auth/callback'),
      user: null,
      guilds: [],
      linkedBinding: null,
      isOwner: false,
      ownerConfigured: isOwnerDiscordUser(null).ownerConfigured,
      devRole: 'guest',
    });
    return;
  }

  try {
    const [userResp, guildsResp] = await Promise.all([
      fetch(`${DISCORD_API_BASE}/users/@me`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      }),
      fetch(`${DISCORD_API_BASE}/users/@me/guilds`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      }),
    ]);

    if (userResp.status === 401 || guildsResp.status === 401) {
      deleteSessionToken(sid);
      res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
      res.json({
        connected: false,
        oauthConfigured: Boolean(clientId && clientSecret),
        hasBotToken,
        configuredClientId: clientId,
        redirectUri: getRedirectUri('/auth/callback'),
        user: null,
        guilds: [],
        linkedBinding: null,
      });
      return;
    }

    if (!userResp.ok) {
      throw new Error(`Discord /users/@me returned ${userResp.status}`);
    }

    const user = (await userResp.json()) as DiscordUserResponse;
    const rawGuilds = guildsResp.ok
      ? ((await guildsResp.json()) as DiscordGuildResponse[])
      : [];

    const guilds = rawGuilds
      .map((g) => ({
        id: g.id,
        name: g.name,
        iconUrl: g.icon
          ? `https://cdn.discordapp.com/icons/${g.id}/${g.icon}.png?size=64`
          : null,
        owner: Boolean(g.owner),
        canManage: canManageGuild(g),
      }))
      .sort((a, b) => Number(b.canManage) - Number(a.canManage) || a.name.localeCompare(b.name));

    const discordDisplayName = user.global_name || user.username;
    setSessionIdentity(sid, user.id, discordDisplayName);
    const existingLink = getVault().linkedDiscord;
    if (!existingLink || existingLink.userId !== user.id || existingLink.username !== discordDisplayName) {
      updateVault((v) => {
        v.linkedDiscord = {
          ...(v.linkedDiscord || {}),
          userId: user.id,
          username: discordDisplayName,
          linkedAt: new Date().toISOString(),
        };
      }, 'Discord Link');
    }
    const ownerCheck = isOwnerDiscordUser(user.id);

    const avatarUrl = user.avatar
      ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128`
      : null;

    res.json({
      connected: true,
      oauthConfigured: Boolean(clientId && clientSecret),
      hasBotToken,
      configuredClientId: clientId,
      redirectUri: getRedirectUri('/auth/callback'),
      user: {
        id: user.id,
        username: user.username,
        displayName: user.global_name || user.username,
        avatarUrl,
      },
      guilds,
      linkedBinding: session?.linkedBinding ?? null,
      isOwner: ownerCheck.authorized,
      ownerConfigured: ownerCheck.ownerConfigured,
      devRole: ownerCheck.role,
    });
  } catch (err) {
    console.error('Discord status fetch error:', err);
    res.status(500).json({ error: 'Failed to load Discord account details.' });
  }
});

// Link the user's selected Discord server to their ProjectR-Bot configuration
app.post('/api/discord/link', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  if (!getSessionToken(sid)) {
    res.status(401).json({ error: 'Connect your Discord account first.' });
    return;
  }

  if (!hasExactJsonKeys(req.body, ['guildId', 'guildName', 'botClientId', 'permissionsMask'])) {
    res.status(400).json({ error: 'Invalid request payload.' });
    return;
  }
  const body = req.body as {
    guildId?: unknown;
    guildName?: unknown;
    botClientId?: unknown;
    permissionsMask?: unknown;
  };

  if (!isSnowflake(body.guildId) || typeof body.guildName !== 'string' || !body.guildName.trim()) {
    res.status(400).json({ error: 'Select a valid Discord server.' });
    return;
  }
  if (!isSnowflake(body.botClientId)) {
    res.status(400).json({ error: 'Provide a valid numeric Discord Application Client ID.' });
    return;
  }
  if (
    body.permissionsMask !== undefined &&
    (typeof body.permissionsMask !== 'string' || !/^\d+$/.test(body.permissionsMask))
  ) {
    res.status(400).json({ error: 'Provide a valid permissions value.' });
    return;
  }
  const permissionsMask =
    typeof body.permissionsMask === 'string' && /^\d+$/.test(body.permissionsMask)
      ? body.permissionsMask
      : '274877975552';

  const binding = {
    guildId: body.guildId.trim(),
    guildName: body.guildName.trim(),
    botClientId: body.botClientId.trim(),
    permissionsMask,
    linkedAt: new Date().toISOString(),
  };

  setSessionBinding(sid, binding);
  const currentSession = getSessionEntry(sid);
  updateVault((v) => {
    v.linkedDiscord = {
      userId: currentSession?.discordUserId || v.linkedDiscord?.userId || '',
      username: currentSession?.discordUsername || v.linkedDiscord?.username || '',
      linkedAt: binding.linkedAt,
      guildId: binding.guildId,
      guildName: binding.guildName,
      botClientId: binding.botClientId,
    };
  }, 'Discord Link');
  res.json({ ok: true, linkedBinding: binding });
});

// List Discord servers the bot application itself has already joined
app.get('/api/bot/guilds', async (req, res) => {
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  if (!getSessionToken(sid)) {
    res.status(401).json({ error: 'Connect your Discord account first.' });
    return;
  }
  const botToken = (process.env['DISCORD_BOT_TOKEN'] || '').trim();
  if (!botToken) {
    res.json({ guilds: [] });
    return;
  }
  try {
    const resp = await fetch(`${DISCORD_API_BASE}/users/@me/guilds`, {
      headers: {
        Authorization: `Bot ${botToken}`,
        'User-Agent': 'DiscordBot (ProjectR, 0.31.40)',
      },
    });
    if (!resp.ok) {
      res.json({ guilds: [] });
      return;
    }
    const guilds = (await resp.json()) as Array<{ id: string; name: string; icon?: string | null }>;
    res.json({
      guilds: guilds.map((g) => ({
        id: g.id,
        name: g.name,
        iconUrl: g.icon ? `https://cdn.discordapp.com/icons/${g.id}/${g.icon}.png?size=64` : null,
      })),
    });
  } catch {
    res.json({ guilds: [] });
  }
});

async function syncDiscordCommands(
  clientId: string,
  botToken: string,
  options: { guildId?: string; syncAll?: boolean } = {},
) {
  const payload = DISCORD_SLASH_COMMANDS.map((cmd) => ({
    name: cmd.name,
    description: cmd.description,
    type: cmd.type,
    ...(cmd.options ? { options: cmd.options } : {}),
  }));

  const headers = {
    Authorization: `Bot ${botToken}`,
    'Content-Type': 'application/json',
    'User-Agent': 'DiscordBot (ProjectR, 0.31.40)',
  };

  const rawGuildId = options.guildId?.trim() || '';
  const syncAll = options.syncAll === true || rawGuildId === 'all';

  if (syncAll) {
    // Register canonical commands ONCE globally and clear any duplicate per-guild overrides
    // so Discord never displays the same slash commands twice inside a server.
    const globalResp = await fetch(`${DISCORD_API_BASE}/applications/${clientId}/commands`, {
      method: 'PUT',
      headers,
      body: JSON.stringify(payload),
    });
    if (!globalResp.ok) {
      const errText = await globalResp.text();
      return {
        ok: false as const,
        status: globalResp.status,
        error: `Discord API rejected global command sync (${globalResp.status}): ${errText.slice(0, 240)}`,
      };
    }

    const guildsResp = await fetch(`${DISCORD_API_BASE}/users/@me/guilds`, { headers });
    const guildResults: Array<{ id: string; name: string; ok: boolean }> = [];
    if (guildsResp.ok) {
      const botGuilds = (await guildsResp.json()) as Array<{ id: string; name: string }>;
      for (const g of botGuilds) {
        if (!isSnowflake(g.id)) continue;
        // Send empty [] to clear duplicate guild-scoped commands; Global commands handle all servers cleanly.
        const gResp = await fetch(
          `${DISCORD_API_BASE}/applications/${clientId}/guilds/${g.id}/commands`,
          { method: 'PUT', headers, body: '[]' },
        );
        guildResults.push({ id: g.id, name: g.name, ok: gResp.ok });
      }
    }

    return {
      ok: true as const,
      count: payload.length,
      scope: 'all' as const,
      syncedGuilds: guildResults,
    };
  }

  // Single-target sync: clear global commands when registering guild-only to avoid duplicates
  if (rawGuildId) {
    await fetch(`${DISCORD_API_BASE}/applications/${clientId}/commands`, {
      method: 'PUT',
      headers,
      body: '[]',
    }).catch(() => {});
  }

  const targetUrl = rawGuildId
    ? `${DISCORD_API_BASE}/applications/${clientId}/guilds/${rawGuildId}/commands`
    : `${DISCORD_API_BASE}/applications/${clientId}/commands`;

  const discordResp = await fetch(targetUrl, {
    method: 'PUT',
    headers,
    body: JSON.stringify(payload),
  });

  if (!discordResp.ok) {
    const errText = await discordResp.text();
    return {
      ok: false as const,
      status: discordResp.status,
      error: `Discord API rejected command sync (${discordResp.status}): ${errText.slice(0, 240)}`,
    };
  }

  const synced = (await discordResp.json()) as unknown[];
  return {
    ok: true as const,
    count: Array.isArray(synced) ? synced.length : payload.length,
    scope: (rawGuildId ? 'guild' : 'global') as 'guild' | 'global',
    guildId: rawGuildId || null,
  };
}

// Register slash commands directly via Discord REST API (target guild, all joined guilds + global)
app.post('/api/bot/register-commands', async (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  if (!getSessionToken(sid)) {
    res.status(401).json({ error: 'Connect your Discord account first.' });
    return;
  }

  const clientId = (process.env['DISCORD_CLIENT_ID'] || '').trim();
  const botToken = (process.env['DISCORD_BOT_TOKEN'] || '').trim();
  if (!isSnowflake(clientId)) {
    res.status(400).json({ error: 'DISCORD_CLIENT_ID must be a valid Discord Application Snowflake.' });
    return;
  }
  if (!botToken) {
    res.status(400).json({
      error:
        'DISCORD_BOT_TOKEN is not configured locally. Set $env:DISCORD_BOT_TOKEN on Windows or export DISCORD_BOT_TOKEN on Linux/macOS before running ProjectR-Bot.',
    });
    return;
  }

  if (!hasExactJsonKeys(req.body, ['guildId', 'syncAll'])) {
    res.status(400).json({ error: 'Invalid request payload.' });
    return;
  }
  const body = req.body as { guildId?: unknown; syncAll?: unknown };
  if (
    (body.guildId !== undefined && typeof body.guildId !== 'string') ||
    (body.syncAll !== undefined && typeof body.syncAll !== 'boolean')
  ) {
    res.status(400).json({ error: 'Invalid request payload.' });
    return;
  }
  const rawGuildId = typeof body.guildId === 'string' ? body.guildId.trim() : '';
  const syncAll = body.syncAll === true || rawGuildId === 'all';

  if (rawGuildId && rawGuildId !== 'all' && !isSnowflake(rawGuildId)) {
    res.status(400).json({ error: 'Provide a valid numeric Discord Server ID or use all/global.' });
    return;
  }

  try {
    const result = await syncDiscordCommands(clientId, botToken, { guildId: rawGuildId, syncAll });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  } catch (err) {
    console.error('Discord slash command sync error:', err);
    res.status(502).json({ error: 'Failed connecting to Discord REST API.' });
  }
});

app.post('/api/auth/logout', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  deleteSessionToken(sid);
  res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
  res.json({ ok: true });
});

function backendHttpAddr(): string {
  return (process.env.PROJECTR_BACKEND_HTTP || process.env.PROJECTR_HTTP_ADDR || '127.0.0.1:3551')
    .trim()
    .replace(/^https?:\/\//, '')
    .replace(/\/$/, '');
}

async function proxyToBackend(req: express.Request, res: express.Response, targetPath: string): Promise<void> {
  const queryIndex = req.originalUrl.indexOf('?');
  const query = queryIndex >= 0 ? req.originalUrl.slice(queryIndex) : '';
  try {
    const upstream = await fetch(`http://${backendHttpAddr()}${targetPath}${query}`, {
      method: req.method,
      headers: { 'Content-Type': 'application/json' },
      body: req.method === 'GET' || req.method === 'HEAD' || req.method === 'DELETE' ? undefined : JSON.stringify(req.body ?? {}),
      signal: AbortSignal.timeout(4000),
    });
    const text = await upstream.text();
    res.status(upstream.status).type('application/json').send(text || '{}');
  } catch {
    res.status(503).json({ ok: false, error: 'The local Project R backend is not running. Start Project R to use this feature.' });
  }
}

app.all('/api/social/*', async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'POST' && req.method !== 'DELETE') {
    res.status(405).json({ ok: false, error: 'Method not allowed.' });
    return;
  }
  const rawRest = req.path.slice('/api/social/'.length);
  const first = rawRest.split('/')[0] || '';
  const targetPath = first === 'friends' ? '/api/projectr/friends' : `/api/projectr/social/${rawRest}`;
  await proxyToBackend(req, res, targetPath);
});

// v44.10 lobby tabs, discovery, favorites and social endpoints live in the Rust backend.
app.all(
  [
    '/api/projectr/lobby',
    '/api/projectr/lobby/*',
    '/api/projectr/passes',
    '/api/projectr/passes/*',
    '/api/projectr/spritedeck',
    '/api/projectr/spritedeck/*',
    '/api/projectr/quests',
    '/api/projectr/quests/*',
    '/api/projectr/compete',
    '/api/projectr/compete/*',
    '/api/projectr/career',
    '/api/projectr/career/*',
    '/api/projectr/ranked',
    '/api/projectr/ranked/*',
    '/api/projectr/lego/world',
    '/api/projectr/lego/world/*',
    '/api/projectr/festival',
    '/api/projectr/festival/*',
    '/api/projectr/arena/settings',
    '/api/projectr/arena/progress',
    '/api/projectr/arena/progress/*',
    '/api/projectr/arena/hype',
    '/api/projectr/arena/hype/*',
    '/api/projectr/friends',
    '/api/projectr/social/*',
    '/api/v1/discovery/surface/*',
    '/favorites/api/v1/*',
    '/statsproxy/api/statsv2/account/*',
    '/events/api/v1/events/Fortnite/data/*',
    '/fortnite/api/game/v2/leaderboards/*',
    '/discovery/api/v2/discovery/surface',
  ],
  async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'POST' && req.method !== 'DELETE') {
      res.status(405).json({ ok: false, error: 'Method not allowed.' });
      return;
    }
    await proxyToBackend(req, res, req.path);
  },
);

app.get('/api/backend/status', (_req, res) => {
  res.json({
    ok: true,
    ...getLocalBackendStatus(),
    lobbyBotsApi: '/api/lobby-bots',
    wsPath: '/ws/lobby-bots',
  });
});

app.post('/api/backend/start', async (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  const status = await startLocalBackendRuntime();
  res.json({
    ok: status.running,
    ...status,
    lobbyBotsApi: '/api/lobby-bots',
    wsPath: '/ws/lobby-bots',
  });
});

app.post('/api/backend/stop', async (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    res.status(403).json({ error: 'Forbidden origin' });
    return;
  }
  const status = await stopLocalBackendRuntime();
  res.json({
    ok: true,
    ...status,
    lobbyBotsApi: '/api/lobby-bots',
    wsPath: '/ws/lobby-bots',
  });
});

localVoiceRelay.registerHttpRoutes(app);
registerLobbyBotRoutes(app);
setupDevRoutes(app);

async function startServer() {
  const port = Number(process.env['PORT'] || 3000);
  const devsiteDir = path.resolve('public', 'devsite');
  if (fs.existsSync(devsiteDir)) {
    app.get(/^\/devsite$/, (_req, res) => {
      res.redirect(302, '/devsite/');
    });
    app.use(
      '/devsite',
      express.static(devsiteDir, {
        setHeaders: (res, filePath) => {
          if (path.basename(filePath) === 'raika-account.json') {
            res.setHeader('Content-Disposition', 'attachment; filename="raika-account.json"');
          }
        },
      }),
    );
  }
  if (process.env['NODE_ENV'] !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });

    // Serve a WebSocket-free Vite client runtime in local offline/preview mode so CSS
    // style injection and module helpers work cleanly without failing WS connections.
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript; charset=utf-8').send(`
const sheetsMap = new Map();
if (typeof document !== 'undefined') {
  document.querySelectorAll('style[data-vite-dev-id]').forEach((el) => {
    const id = el.getAttribute('data-vite-dev-id');
    if (id) sheetsMap.set(id, el);
  });
}
export function updateStyle(id, content) {
  if (typeof document === 'undefined') return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style && style.parentNode) {
    style.parentNode.removeChild(style);
  }
  sheetsMap.delete(id);
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const { search, hash } = new URL(url, 'http://vite.dev');
  return pathname + '?' + queryToInject + (search ? '&' + search.slice(1) : '') + (hash || '');
}
export class ErrorOverlay extends HTMLElement {}
`);
    });

    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve('dist');
    app.use(express.static(distPath));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // HOST lets a preview/dev proxy reach the portal (default stays loopback).
  const bindHost = (process.env['HOST'] || '127.0.0.1').trim() || '127.0.0.1';
  const httpServer = app.listen(port, bindHost, () => {
    console.log(`Project R Discord Portal listening on http://${bindHost}:${port}`);
    const initialAthenaSync = syncVaultAthenaFile().catch(() => {});
    startOfficialReleaseWatcher({
      onSynced: () => forwardPortalSyncToBackend({ ...getVault(), syncScope: 'both' }),
    });
    void startLocalBackendRuntime()
      .then(async (status) => {
        console.log(
          `Project R local backend ON (HTTP :${status.ports.http}, XMPP :${status.ports.xmpp}, Admin/Bots :${status.ports.admin})`,
        );
        await initialAthenaSync;
        await syncVaultAthenaToBackend();
      })
      .catch((err) => {
        console.warn('Could not auto-start local backend:', err instanceof Error ? err.message : err);
      });

    const clientId = (process.env['DISCORD_CLIENT_ID'] || '').trim();
    const botToken = (process.env['DISCORD_BOT_TOKEN'] || '').trim();
    if (botToken) {
      startDiscordBotGateway(botToken);
    }
    if (isSnowflake(clientId) && botToken) {
      const syncStateFile = path.resolve('ProjectR_Data', 'discord_sync_state.json');
      const commandHash = crypto
        .createHash('sha256')
        .update(`${clientId}:${JSON.stringify(DISCORD_SLASH_COMMANDS)}`)
        .digest('hex');

      let alreadySynced: CommandSyncSummary | null = null;
      try {
        if (fs.existsSync(syncStateFile)) {
          const parsed = JSON.parse(fs.readFileSync(syncStateFile, 'utf8')) as {
            hash?: string;
            summary?: CommandSyncSummary;
          };
          if (parsed.hash === commandHash && parsed.summary?.ok) {
            alreadySynced = parsed.summary;
          }
        }
      } catch {
        // Re-sync cleanly if cache file is unreadable
      }

      if (alreadySynced) {
        lastCommandSync = alreadySynced;
        console.log(
          `Discord slash commands (${alreadySynced.count}) already up to date; skipping redundant sync.`,
        );
      } else {
        void syncDiscordCommands(clientId, botToken, { syncAll: true })
          .then((result) => {
            if (result.ok) {
              const syncedGuilds = (result.syncedGuilds || []).map((g) => ({
                name: g.name,
                ok: g.ok,
              }));
              lastCommandSync = {
                ok: true,
                count: result.count,
                syncedGuilds,
                syncedAt: new Date().toISOString(),
              };
              try {
                fs.mkdirSync(path.dirname(syncStateFile), { recursive: true });
                fs.writeFileSync(
                  syncStateFile,
                  JSON.stringify({ hash: commandHash, summary: lastCommandSync }, null, 2),
                  'utf8',
                );
              } catch {
                // Non-fatal cache write error
              }
              const guildNames = syncedGuilds
                .filter((g) => g.ok)
                .map((g) => g.name)
                .join(', ');
              console.log(
                `Synced ${result.count} Discord slash commands globally${guildNames ? ` and to servers: ${guildNames}` : ''}.`,
              );
            } else {
              lastCommandSync = {
                ok: false,
                count: 0,
                syncedGuilds: [],
                syncedAt: new Date().toISOString(),
                error: result.error,
              };
              console.warn(`Startup Discord command sync failed: ${result.error}`);
            }
          })
          .catch((err) => {
            lastCommandSync = {
              ok: false,
              count: 0,
              syncedGuilds: [],
              syncedAt: new Date().toISOString(),
              error: err instanceof Error ? err.message : String(err),
            };
            console.warn('Startup Discord command sync error:', err instanceof Error ? err.message : err);
          });
      }
    }
  });
  localVoiceRelay.attachToServer(httpServer);
  registerLocalLobbyBotsWs(httpServer);
}

startServer();
