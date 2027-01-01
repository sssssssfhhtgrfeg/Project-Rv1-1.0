import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Bot,
  Check,
  ChevronLeft,
  Coins,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Gamepad2,
  Heart,
  Link2,
  LogOut,
  Menu,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Trash2,
  Trophy,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { isTrustedOAuthOrigin } from './lib/oauthOrigin';
import { LockerCheckerPanel } from './components/LockerCheckerPanel';
import { DataminerStudioPanel } from './components/DataminerStudioPanel';
import { DevCommandCenter } from './components/DevCommandCenter';
import { HybridDevHubPanel } from './components/HybridDevHubPanel';
import { LauncherPanel } from './components/LauncherPanel';
import { LobbyBotManagerPanel } from './components/LobbyBotManagerPanel';
import { FriendsPanel } from './components/FriendsPanel';
import { LobbyTabsPanel } from './components/LobbyTabsPanel';
import { StwHubPanel } from './components/StwHubPanel';
import { DevsiteHeroLanding } from './components/DevsiteHeroLanding';
import { AppleSegmentedControl, AppleSpotlightModal, type SpotlightAction } from './components/AppleUiPrimitives';
import { canonicalizeTemplateId, isCosmeticOwned, isTemplateIdMatch } from './lib/templateId';
import { VAULT_PACKS } from './lib/vaultPacks';
import {
  PROJECT_SITES,
  RELEASE_BUILD_DATE,
  RELEASE_HIGHLIGHTS,
  RELEASE_VERSION,
  getDisplayHost,
  resolveSiteHref,
} from './lib/releaseInfo';

interface DiscordUser {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
}

interface DiscordGuild {
  id: string;
  name: string;
  iconUrl: string | null;
  owner: boolean;
  canManage: boolean;
}

interface LinkedBinding {
  guildId: string;
  guildName: string;
  botClientId: string;
  permissionsMask: string;
  linkedAt: string;
}

interface AuthStatusResponse {
  connected: boolean;
  oauthConfigured: boolean;
  hasBotToken?: boolean;
  configuredClientId: string;
  redirectUri: string;
  user: DiscordUser | null;
  guilds: DiscordGuild[];
  linkedBinding: LinkedBinding | null;
  isOwner?: boolean;
  ownerConfigured?: boolean;
  devRole?: 'owner' | 'dev' | 'member' | 'guest';
}

interface SlashCommandOption {
  name: string;
  description: string;
  required?: boolean;
}

interface SlashCommandSpec {
  name: string;
  description: string;
  category: 'Launcher' | 'Game & Locker' | 'Shop & STW' | 'Diagnostics' | 'Lobby Bots';
  example: string;
  options?: SlashCommandOption[];
}

type SpriteMasteryStatus = 'uncollected' | 'collected' | 'fully_mastered';

interface LockerItem {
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

interface EquippedLoadout {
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

interface ChapterSpriteItem {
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
  status: SpriteMasteryStatus;
}

interface SpriteSummary {
  total: number;
  collected: number;
  fullyMastered: number;
  unlockAllActive: boolean;
}

interface CatalogCosmeticItem {
  id: string;
  templateId: string;
  name: string;
  backendType: string;
  category: string;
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
}

interface VaultCacheStats {
  releasedCount?: number;
  unreleasedExcluded?: number;
  byCategory?: {
    outfits: number;
    backBlings: number;
    pickaxes: number;
    gliders: number;
    emotes: number;
    wraps: number;
    kicks: number;
    sidekicks: number;
    vehicles: number;
    instruments: number;
    jamTracks: number;
    lego: number;
    fallGuys: number;
    sprites: number;
    extras: number;
    exclusives: number;
  };
}

interface ShopCatalogOffer {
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

interface StwMission {
  zone: string;
  missionName: string;
  powerLevel: number;
  vbucksReward: number;
}

type SyncProfileScope = 'both' | 'offline' | 'online';

interface CustomLockerPreset {
  id: string;
  name: string;
  scope: SyncProfileScope;
  loadout: EquippedLoadout;
  emotes?: string[];
  isFavorite?: boolean;
  isArchived?: boolean;
  createdAt: string;
  updatedAt: string;
}

interface PortalVaultState {
  accountId: string;
  displayName: string;
  sessionMode?: 'offline_single_player' | 'online_multiplayer';
  injectGameserver?: boolean;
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
  targetDevice: string;
  lanHostIp: string;
  playlistId: string;
  botCount: number;
  launcherPendingAction: string | null;
  sessionActive: boolean;
  secondaryLauncherPendingAction?: string | null;
  secondaryLauncherActive?: boolean;
  disableMarks?: boolean;
  classicEmoteWheel?: boolean;
  victoryCrowns?: number;
  rankedRank?: string;
  lastModifiedBy: string;
  updatedAt: string;
  stats: {
    wins: number;
    eliminations: number;
    matchesPlayed: number;
    stwMissionsCompleted: number;
    creativeMinutes: number;
  };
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
  shopRotationId: string;
  shopRotatedAt: string;
  shopSource?: 'live' | 'curated';
  shopOffers: ShopCatalogOffer[];
}

interface BotGatewayStatus {
  enabled: boolean;
  connected: boolean;
  botTag: string | null;
  lastError: string | null;
  connectedAt: string | null;
  handledInteractions: number;
}

interface PermissionOption {
  id: string;
  label: string;
  bit: bigint;
  defaultEnabled: boolean;
}

const BOT_PERMISSIONS: PermissionOption[] = [
  { id: 'view_channels', label: 'View Channels', bit: 1n << 10n, defaultEnabled: true },
  { id: 'send_messages', label: 'Send Messages', bit: 1n << 11n, defaultEnabled: true },
  { id: 'embed_links', label: 'Embed Links', bit: 1n << 14n, defaultEnabled: true },
  { id: 'read_history', label: 'Read Message History', bit: 1n << 16n, defaultEnabled: true },
  { id: 'use_slash', label: 'Use Application Commands', bit: 1n << 31n, defaultEnabled: true },
  { id: 'manage_threads', label: 'Manage Threads', bit: 1n << 34n, defaultEnabled: false },
];

const SUITE_MODULES = [
  {
    name: 'project-r-shared',
    output: 'Rust Crate',
    endpoint: 'Shared schemas',
    scope: 'OT1 – v44.10+ presets, Creative 1.0 island/catalog schemas (zstd + XXXX-XXXX-XXXX), MCP profiles, and safety checks',
  },
  {
    name: 'project-r-backend',
    output: 'ProjectR-Backend.exe',
    endpoint: '127.0.0.1:3551 / 3552',
    scope: 'HTTP/EOS, XMPP, Party V2, Creative island/mnemonic routes, and isolated redb 2.1 schema v3 storage',
  },
  {
    name: 'project-r-hook',
    output: 'ProjectR_Hook.dll',
    endpoint: 'In-process Win32 hook',
    scope: 'URL/SSL redirect, Saved_ProjectR_* isolation, opt-in IoStore fallback, env-based secret guard',
  },
  {
    name: 'project-r-launcher',
    output: 'ProjectR-Launcher.exe',
    endpoint: 'GUI + CI --e2e-test',
    scope: 'Build detection, opt-in SHA256SUMS.txt updater, Creative .pak/.utoc scanner, and 9 hardware bridges',
  },
  {
    name: 'project-r-discord',
    output: 'ProjectR-Bot (.exe / macOS / Linux)',
    endpoint: '127.0.0.1:3554 + Discord Gateway',
    scope: 'Discord Gateway v10 bot, slash commands (/stats, /launcher, /platform, /season, /locker, etc.) & Rich Presence',
  },
  {
    name: 'project-r-gameserver',
    output: 'ProjectR_GS.dll',
    endpoint: '127.0.0.1:7777 (60 Hz UDP)',
    scope: 'C++20 /MT static DLL: reflection bridge, Creative 1.0 (Hub, Phone, 25 devices, AFortMinigame), Boss/Vendor BT AI & bots',
  },
  {
    name: 'project-r-backporter',
    output: 'project-r-backporter.exe',
    endpoint: '.NET 10 CLI (~mods/)',
    scope: 'UE4/UE5 cosmetic/Kicks staging, manifest exporter, and scan-creative .pak/.utoc catalog CLI',
  },
];

interface DevicePlatformSpec {
  id: string;
  label: string;
  family: 'Windows & Laptops' | 'Linux & Handhelds' | 'Apple (Mac)' | 'Consoles (LAN Bridge)';
  requiresLanBridge: boolean;
  artifact: string;
  notes: string[];
  tutorialSteps: string[];
  terminalSnippet?: string;
}

const DEVICE_PLATFORMS: DevicePlatformSpec[] = [
  {
    id: 'windows_desktop',
    label: 'Windows Desktop (x64)',
    family: 'Windows & Laptops',
    requiresLanBridge: false,
    artifact: 'ProjectR-Windows-x64.zip',
    notes: [
      'Direct local DX12 / Nanite / Lumen (UE5) or DX11/DX12 (UE4) playback on 127.0.0.1.',
      'Injects ProjectR_Hook.dll + ProjectR_GS.dll side-by-side with isolated Saved_ProjectR_* saves.',
    ],
    tutorialSteps: [
      'Download ProjectR-Windows-x64.zip from GitHub Actions and extract everything into C:\\ProjectR\\.',
      'Keep any archived Fortnite build (OT1 – v44.10) containing FortniteClient-Win64-Shipping.exe.',
      'Right-click ProjectR-Launcher.exe -> Run as Administrator, browse to your Fortnite folder, and click Auto-Detect Version.',
      'Click Prepare & Clone Client once, pick your Playlist + AI Bots (0–99), and click Play Offline Session.',
    ],
    terminalSnippet:
      '.\\ProjectR-Launcher.exe --e2e-test --mock-verify\n# Or launch ProjectR-Bot alongside:\n$env:DISCORD_BOT_TOKEN = "YOUR_BOT_TOKEN"; .\\ProjectR-Bot.exe',
  },
  {
    id: 'gaming_laptop',
    label: 'Gaming Laptop (144Hz–240Hz DX12)',
    family: 'Windows & Laptops',
    requiresLanBridge: false,
    artifact: 'ProjectR-Windows-x64.zip',
    notes: [
      'Pre-tuned 1080p Borderless 144Hz+ DX12 profile with VSync disabled for low-latency laptop panels.',
      'Supports full Locker V4, ShopAI, STW PL 145, and 0–99 AI Bot Fill.',
    ],
    tutorialSteps: [
      'Plug in AC power, switch your laptop to Performance/Turbo mode, and enable Discrete GPU / MUX if supported.',
      'Extract ProjectR-Windows-x64.zip to C:\\ProjectR\\ and run ProjectR-Launcher.exe as Administrator.',
      'Select Gaming Laptop (144Hz–240Hz DX12) in Play & Setup and click Prepare & Clone Client.',
      'Optional: under Windows Settings -> Display -> Graphics, set ProjectRClient-Win64-Shipping.exe to High Performance GPU.',
    ],
  },
  {
    id: 'handheld_windows',
    label: 'Windows Handheld (ROG Ally / Legion Go / MSI Claw)',
    family: 'Linux & Handhelds',
    requiresLanBridge: false,
    artifact: 'ProjectR-Windows-x64.zip',
    notes: [
      'Auto-generates 720p DX11 ES3.1 Performance Mode GameUserSettings.ini tailored for Z1 Extreme / Intel Arc handheld APUs.',
      'Built-in gamepad compatibility with VRR uncapped pacing.',
    ],
    tutorialSteps: [
      'Set your handheld TDP to 15W–25W and switch Control Mode to Gamepad.',
      'Extract ProjectR-Windows-x64.zip, open ProjectR-Launcher.exe, and choose Windows Handheld.',
      'Click Prepare & Clone Client to apply the 720p DX11 ES3.1 preset + VRR uncapped sync.',
      'Click Play Offline Session and play anywhere offline on 127.0.0.1.',
    ],
  },
  {
    id: 'linux_desktop',
    label: 'Linux Desktop (Ubuntu / Fedora / Arch / Proton)',
    family: 'Linux & Handhelds',
    requiresLanBridge: false,
    artifact: 'ProjectR-Linux-x64.tar.gz',
    notes: [
      'Native Linux x64 binaries (ProjectR-Backend, ProjectR-Launcher, ProjectR-Bot) run directly on Ubuntu, Fedora, Arch, Mint, Pop!_OS, and Bazzite.',
      'Launches your Win64 Fortnite folder through Proton Experimental / GE-Proton or Lutris/Heroic on 127.0.0.1:3551.',
    ],
    tutorialSteps: [
      'Download ProjectR-Linux-x64.tar.gz from GitHub Actions, extract into ~/Applications/ProjectR/, and run chmod +x ProjectR-Launcher ProjectR-Backend ProjectR-Bot.',
      'Start ./ProjectR-Backend (or ./ProjectR-Launcher -> Play Offline Session) so HTTP :3551 and XMPP :3552 listen on 127.0.0.1.',
      'Copy the generated DefaultEngine.ini into your Fortnite build at FortniteGame/Config/DefaultEngine.ini.',
      'Add FortniteClient-Win64-Shipping.exe in Steam (Proton Experimental / GE-Proton) or Lutris with the offline launch flags below and press Play.',
    ],
    terminalSnippet:
      'chmod +x ProjectR-Launcher ProjectR-Backend ProjectR-Bot\n./ProjectR-Backend &\n# Steam / Lutris Launch Options for FortniteClient-Win64-Shipping.exe:\n-AUTH_LOGIN=ProjectRUser@projectr.local -AUTH_PASSWORD=projectr_offline -AUTH_TYPE=epic -epicapp=Fortnite -epicenv=Prod -epicportal -skippatchcheck -nossl -NOSSLPINNING',
  },
  {
    id: 'handheld_linux',
    label: 'Steam Deck / Linux Handheld (SteamOS / Bazzite)',
    family: 'Linux & Handhelds',
    requiresLanBridge: false,
    artifact: 'ProjectR-Linux-x64.tar.gz',
    notes: [
      'Native x86_64 Linux binaries (ProjectR-Backend, ProjectR-Launcher, ProjectR-Bot) on 127.0.0.1.',
      'Pre-tuned 1280x720 60 FPS DX11 ES3.1 preset + native SteamOS controller support via Proton.',
    ],
    tutorialSteps: [
      'Switch Steam Deck to Desktop Mode, extract ProjectR-Linux-x64.tar.gz to ~/ProjectR/, and run chmod +x on the binaries.',
      'Open ./ProjectR-Launcher, pick Steam Deck / Linux Handheld, and click Export Device Config (creates 720p GameUserSettings.ini + DefaultEngine.ini).',
      'Copy DefaultEngine.ini into FortniteGame/Config/DefaultEngine.ini inside your Fortnite build folder.',
      'Add FortniteClient-Win64-Shipping.exe as a Non-Steam Game with Proton Experimental + offline launch flags, start ./ProjectR-Backend, and launch from Gaming Mode.',
    ],
    terminalSnippet:
      'chmod +x ~/ProjectR/ProjectR-*\n~/ProjectR/ProjectR-Backend &\n# Non-Steam Game Launch Options:\n-AUTH_LOGIN=ProjectRUser@projectr.local -AUTH_PASSWORD=projectr_offline -AUTH_TYPE=epic -epicapp=Fortnite -epicenv=Prod -epicportal -skippatchcheck -nossl -NOSSLPINNING',
  },
  {
    id: 'chromebook',
    label: 'Chromebook (ChromeOS Linux / Crostini / Android)',
    family: 'Linux & Handhelds',
    requiresLanBridge: false,
    artifact: 'ProjectR-Linux-x64.tar.gz',
    notes: [
      'Runs ProjectR-Backend and ProjectR-Launcher natively inside ChromeOS Linux (Crostini Debian container) on 127.0.0.1:3551.',
      'Hardware GPU acceleration supported via chrome://flags/#crostini-gpu-support.',
      'Supports x86_64 and ARM64 Chromebooks running local Fortnite builds via Wine/Box64 or Android APK with local loopback redirection.',
    ],
    tutorialSteps: [
      'In ChromeOS Settings -> Advanced -> Developers, turn on "Linux development environment" (Crostini).',
      'Download ProjectR-Linux-x64.tar.gz from GitHub Actions, move it to "Linux files", and extract with tar -xvf ProjectR-Linux-x64.tar.gz.',
      'Enable GPU acceleration by navigating to chrome://flags/#crostini-gpu-support, setting to Enabled, and restarting your Chromebook.',
      'In the Terminal, run chmod +x ProjectR-* and start ./ProjectR-Backend & so the local loopback server runs on 127.0.0.1:3551.',
      'Launch your local Fortnite build through Wine/Proton or side-by-side Android build pointing to local loopback.',
    ],
    terminalSnippet:
      'sudo apt update && sudo apt install -y libssl-dev wine\nchmod +x ~/ProjectR/ProjectR-*\n~/ProjectR/ProjectR-Backend &\n~/ProjectR/ProjectR-Launcher',
  },
  {
    id: 'mac_apple',
    label: 'Mac (Apple Silicon M1–M6+ & Intel macOS)',
    family: 'Apple (Mac)',
    requiresLanBridge: false,
    artifact: 'ProjectR-macOS-Universal.tar.gz',
    notes: [
      'Native Universal macOS binary (arm64 Apple M1–M6+ & x86_64 Intel) packaged via lipo.',
      'Launch Fortnite macOS builds natively or Win64 builds via Metal / CrossOver / Whisky / Game Porting Toolkit.',
    ],
    tutorialSteps: [
      'Extract ProjectR-macOS-Universal.tar.gz to ~/Applications/ProjectR/ and run xattr -cr ~/Applications/ProjectR to clear macOS Gatekeeper quarantine.',
      'Run ./ProjectR-Launcher, select Mac (Apple M1–M6+ & Intel macOS), click Export Device Config, and click Play Offline Session.',
      'Copy DefaultEngine.ini into your Fortnite build at FortniteGame/Config/DefaultEngine.ini.',
      'Run a macOS native Fortnite build directly, OR open FortniteClient-Win64-Shipping.exe in CrossOver / Whisky / GPTK (D3DMetal + MSync enabled) with the offline launch flags.',
    ],
    terminalSnippet:
      'xattr -cr ~/Applications/ProjectR\nchmod +x ~/Applications/ProjectR/ProjectR-*\n~/Applications/ProjectR/ProjectR-Launcher',
  },
  {
    id: 'xbox_dev_mode',
    label: 'Xbox Dev Mode (Series X|S / Xbox One UWP)',
    family: 'Consoles (LAN Bridge)',
    requiresLanBridge: true,
    artifact: 'LAN Bridge + DefaultEngine.ini',
    notes: [
      'Upload UWP/GDK build + DefaultEngine.ini through Xbox Device Portal (https://<xbox-ip>:11443).',
      'Enable lan_bridge_enabled = true in ProjectR.toml so your Xbox reaches ProjectR-Backend on your private LAN IP.',
    ],
    tutorialSteps: [
      'Switch your Xbox to Developer Mode and open its Remote Access portal in a browser (https://<XBOX_IP>:11443).',
      'On your host PC/Mac/Linux machine, enter your Host LAN IP above, select Xbox Dev Mode in ProjectR-Launcher, and click Export Device Config.',
      'Place the generated DefaultEngine.ini into your UWP/GDK build FortniteGame/Config/ and install it via Xbox Device Portal.',
      'Start Play Offline Session on your host machine so the LAN Bridge listens on :3551/:3552, then launch Fortnite on Xbox.',
    ],
  },
  {
    id: 'ps5_jailbroken',
    label: 'Jailbroken PS5 (etaHEN / kstuff + Itemzflow)',
    family: 'Consoles (LAN Bridge)',
    requiresLanBridge: true,
    artifact: 'Loose Folder + Itemzflow (No .pkg)',
    notes: [
      'Skip .pkg building on native PS5 dumps (repacked .pkg fails with CE-100028-1 / license errors).',
      'Use etaHEN + kstuff + Itemzflow with your unpacked game folder over FTP (/data/games/ProjectR/) or exFAT USB (/mnt/usb0/ProjectR/).',
    ],
    tutorialSteps: [
      'On your PS5, verify both etaHEN and kstuff are enabled in etaHEN Toolbox so decrypted eboot.bin runs cleanly.',
      'On your host PC/Mac/Linux machine, select Jailbroken PS5, enter your Host LAN IP, click Export Device Config, and start Play Offline Session.',
      'Copy the unpacked decrypted game folder (no .pkg) over FTP (:1337/:2121) to /data/games/ProjectR/ or exFAT USB /mnt/usb0/ProjectR/.',
      'Copy DefaultEngine.ini into FortniteGame/Saved/Config/PS5/ (and FortniteGame/Config/), then open Itemzflow -> Scan Path -> Change App Type (PS5 App) -> Launch.',
    ],
  },
];

const SEASON_OPTIONS = [
  { version: '44.10', label: 'v44.10 — Current Season (Fortnite Infinite S1 / Winterfest)' },
  { version: '44.00', label: 'v44.00 — Fortnite Infinite Season 1 Launch (Chapter 8)' },
  { version: '40.00', label: 'v40.00 — Chapter 7 Era' },
  { version: '35.00', label: 'v35.00 — Chapter 6 Season 2' },
  { version: '33.00', label: 'v33.00 — Chapter 6 Season 1' },
  { version: '32.00', label: 'v32.00 — Chapter 2 Remix' },
  { version: '31.40', label: 'v31.40 — Chapter 5 Season 4 (Absolute Doom)' },
  { version: '29.40', label: 'v29.40 — Chapter 5 Season 2 (Myths & Mortals)' },
  { version: '27.00', label: 'v27.00 — Fortnite OG (Chapter 4 Season OG)' },
  { version: '24.40', label: 'v24.40 — Chapter 4 Season 2 (MEGA)' },
  { version: '20.40', label: 'v20.40 — Chapter 3 Season 2' },
  { version: '17.50', label: 'v17.50 — Chapter 2 Season 7 (Invasion)' },
  { version: '14.60', label: 'v14.60 — Chapter 2 Season 4 (Marvel)' },
  { version: '12.61', label: 'v12.61 — Chapter 2 Season 2 (Golden Peely)' },
  { version: '10.40', label: 'v10.40 — Season X' },
  { version: '8.51', label: 'v8.51 — Chapter 1 Season 8' },
  { version: '7.40', label: 'v7.40 — Chapter 1 Season 7' },
  { version: '5.41', label: 'v5.41 — Chapter 1 Season 5' },
  { version: '3.50', label: 'v3.50 — Chapter 1 Season 3' },
  { version: '1.8.0', label: 'v1.8.0 — Chapter 1 Season 1' },
  { version: 'OT11', label: 'OT11 — Online Test 11 (Pre-Release Alpha)' },
  { version: 'OT10', label: 'OT10 — Online Test 10 (Alpha)' },
  { version: 'OT6.5', label: 'OT6.5 — Online Test 6.5 (Alpha)' },
  { version: 'OT1', label: 'OT1 — Online Test 1 (Earliest Alpha)' },
];

const QUICK_GRANT_PRESETS = [
  { label: 'Renegade Raider', templateId: 'AthenaCharacter:CID_028_Athena_Commando_F_RenegadeRaider' },
  { label: 'Black Knight', templateId: 'AthenaCharacter:CID_035_Athena_Commando_M_Medieval' },
  { label: 'Travis Scott', templateId: 'AthenaCharacter:CID_703_Athena_Commando_M_Cyclone' },
  { label: 'Star Wand', templateId: 'AthenaPickaxe:Pickaxe_ID_178_StarWand' },
  { label: 'Griddy', templateId: 'AthenaDance:EID_Griddy' },
  { label: 'Air Jordan 1 Kicks', templateId: 'CosmeticShoes:Shoes_AirJordan1_Chicago' },
];

const CATEGORY_TO_SLOT: Partial<Record<string, keyof EquippedLoadout>> = {
  Outfit: 'character',
  Outfits: 'character',
  'Back Bling': 'backpack',
  'Back Blings': 'backpack',
  Pickaxe: 'pickaxe',
  Pickaxes: 'pickaxe',
  Glider: 'glider',
  Gliders: 'glider',
  Emote: 'emote',
  Emotes: 'emote',
  Wrap: 'wrap',
  Wraps: 'wrap',
  Kicks: 'shoes',
  Sidekick: 'companion',
  Sidekicks: 'companion',
  Vehicle: 'vehicle',
  Vehicles: 'vehicle',
  Instrument: 'instrument',
  Instruments: 'instrument',
  'Jam Track': 'jamTrack',
  'Jam Tracks': 'jamTrack',
  Sprite: 'sprite',
};

type ActiveView = 'home' | 'download' | 'launcher' | 'hybrid-dev' | 'friends' | 'lobby' | 'lobby-bots' | 'locker-stats' | 'stw' | 'bot-linking' | 'slash-commands' | 'devices' | 'suite-map' | 'scope-matrix' | 'dataminer';
type CommandCategoryFilter = 'All' | SlashCommandSpec['category'];
type LockerCategoryFilter =
  | 'All'
  | 'Exclusive / OG'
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
  | 'Extras';

const LOCKER_TAB_TO_API_CATEGORY: Record<LockerCategoryFilter, string> = {
  All: 'all',
  'Exclusive / OG': 'exclusives',
  Outfit: 'outfits',
  'Back Bling': 'back_blings',
  Pickaxe: 'pickaxes',
  Glider: 'gliders',
  Emote: 'emotes',
  Wrap: 'wraps',
  Kicks: 'kicks',
  Sidekick: 'sidekicks',
  Vehicle: 'vehicles',
  Instrument: 'instruments',
  'Jam Track': 'jam_tracks',
  LEGO: 'lego',
  'Fall Guys': 'fall_guys',
  Sprite: 'sprites',
  Extras: 'extras',
};

export default function App() {
  const [activeView, setActiveView] = useState<ActiveView>(() => {
    if (typeof window !== 'undefined' && window.location.pathname.startsWith('/checker')) {
      return 'locker-stats';
    }
    if (typeof window !== 'undefined') {
      const hashView = window.location.hash.replace(/^#\/?/, '');
      const validViews: ActiveView[] = [
        'home', 'download', 'launcher', 'hybrid-dev', 'friends', 'lobby', 'lobby-bots',
        'locker-stats', 'stw', 'bot-linking', 'slash-commands', 'devices', 'suite-map',
        'scope-matrix', 'dataminer',
      ];
      if (validViews.includes(hashView as ActiveView)) {
        return hashView as ActiveView;
      }
    }
    return 'home';
  });
  const [menuOpen, setMenuOpen] = useState(false);
  const [spotlightOpen, setSpotlightOpen] = useState(false);
  const [lockerSubTab, setLockerSubTab] = useState<'checker' | 'vault' | 'vbucks' | 'shop' | 'sprites'>('checker');
  const [githubRepo, setGithubRepo] = useState<string>(() => {
    try {
      return window.localStorage.getItem('projectr_github_repo') || '';
    } catch {
      return '';
    }
  });
  const [status, setStatus] = useState<AuthStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const [botClientId, setBotClientId] = useState('');
  const [selectedGuildId, setSelectedGuildId] = useState('');
  const [guildSearch, setGuildSearch] = useState('');
  const [selectedPermIds, setSelectedPermIds] = useState<string[]>(() =>
    BOT_PERMISSIONS.filter((p) => p.defaultEnabled).map((p) => p.id),
  );
  const [linkingGuild, setLinkingGuild] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [slashCommands, setSlashCommands] = useState<SlashCommandSpec[]>([]);
  const [commandCategory, setCommandCategory] = useState<CommandCategoryFilter>('All');
  const [syncingCommands, setSyncingCommands] = useState(false);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('mac_apple');
  const [lanHostIp, setLanHostIp] = useState<string>('192.168.1.50');

  const [vault, setVault] = useState<PortalVaultState | null>(null);
  const [unlockAllOwnedIds, setUnlockAllOwnedIds] = useState<string[]>([]);
  const [vaultCacheStats, setVaultCacheStats] = useState<VaultCacheStats | null>(null);
  const [sprites, setSprites] = useState<ChapterSpriteItem[]>([]);
  const [spriteSummary, setSpriteSummary] = useState<SpriteSummary>({
    total: 0,
    collected: 0,
    fullyMastered: 0,
    unlockAllActive: true,
  });
  const [spriteChapterFilter, setSpriteChapterFilter] = useState<'all' | 'Ch6' | 'Ch7' | 'Ch8'>('all');
  const [spriteStatusFilter, setSpriteStatusFilter] = useState<'all' | SpriteMasteryStatus>('all');
  const [spriteSearch, setSpriteSearch] = useState('');
  const [lockerSeasonFilter, setLockerSeasonFilter] = useState<string>('all');
  const [lockerCatalogItems, setLockerCatalogItems] = useState<CatalogCosmeticItem[]>([]);
  const [lockerCatalogTotal, setLockerCatalogTotal] = useState(0);
  const [lockerCatalogPage, setLockerCatalogPage] = useState(1);
  const [lockerCatalogTotalPages, setLockerCatalogTotalPages] = useState(1);
  const [lockerCatalogLoading, setLockerCatalogLoading] = useState(false);
  const [showGrantedOnly, setShowGrantedOnly] = useState(false);
  const [stwMissions, setStwMissions] = useState<StwMission[]>([]);
  const [gatewayStatus, setGatewayStatus] = useState<BotGatewayStatus | null>(null);
  const [vaultBusy, setVaultBusy] = useState(false);
  const [fnggExportBusy, setFnggExportBusy] = useState(false);
  const [vbucksInput, setVbucksInput] = useState('13500');
  const [winsInput, setWinsInput] = useState('42');
  const [elimsInput, setElimsInput] = useState('618');
  const [matchesInput, setMatchesInput] = useState('114');
  const [bpLevelInput, setBpLevelInput] = useState('200');
  const [stwPlInput, setStwPlInput] = useState('145');
  const [grantTemplateInput, setGrantTemplateInput] = useState('');
  const [lockerCategory, setLockerCategory] = useState<LockerCategoryFilter>('All');
  const [lockerSearch, setLockerSearch] = useState('');
  const [syncScope, setSyncScope] = useState<SyncProfileScope>('both');
  const [lockerFavOnly, setLockerFavOnly] = useState(false);
  const [lockerArchiveMode, setLockerArchiveMode] = useState<'all' | 'exclude' | 'only'>('all');
  const [newPresetName, setNewPresetName] = useState('');
  const [newPresetFavorite, setNewPresetFavorite] = useState(false);
  const [presetFilter, setPresetFilter] = useState<'all' | 'favorites' | 'archived'>('all');
  const [renamingPresetId, setRenamingPresetId] = useState<string | null>(null);
  const [renamingPresetText, setRenamingPresetText] = useState('');

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const syncVaultForm = useCallback((next: PortalVaultState) => {
    setVbucksInput(String(next.vbucks));
    setWinsInput(String(next.stats.wins));
    setElimsInput(String(next.stats.eliminations));
    setMatchesInput(String(next.stats.matchesPlayed));
    setBpLevelInput(String(next.battlePassLevel));
    setStwPlInput(String(next.stwPowerLevel));
  }, []);

  const loadVault = useCallback(async () => {
    try {
      const resp = await fetch('/api/vault');
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        vault?: PortalVaultState;
        stwMissions?: StwMission[];
        gatewayStatus?: BotGatewayStatus;
        cacheStats?: VaultCacheStats;
        sprites?: ChapterSpriteItem[];
        spriteSummary?: SpriteSummary;
      };
      if (data.vault) {
        setVault(data.vault);
        syncVaultForm(data.vault);
      }
      if (data.cacheStats) {
        setVaultCacheStats(data.cacheStats);
      }
      if (Array.isArray(data.sprites)) {
        setSprites(data.sprites);
      }
      if (data.spriteSummary) {
        setSpriteSummary(data.spriteSummary);
      }
      if (Array.isArray(data.stwMissions)) {
        setStwMissions(data.stwMissions);
      }
      if (data.gatewayStatus) {
        setGatewayStatus(data.gatewayStatus);
      }
    } catch {
      // Non-blocking initial vault fetch
    }
  }, [syncVaultForm]);

  const handleExportToFortniteGg = useCallback(async () => {
    if (fnggExportBusy) return;
    const accountId = (vault?.accountId || '').trim();
    setFnggExportBusy(true);
    setErrorMsg(null);
    try {
      const resp = await fetch(`/api/project/accounts/${encodeURIComponent(accountId)}/fngg-link`);
      const data = (await resp.json()) as {
        ok?: boolean;
        error?: string;
        url?: string;
        exportedCount?: number;
        bundleCount?: number;
        unmappedCount?: number;
      };
      if (!resp.ok || !data.url) {
        throw new Error(data.error || `Could not build the Fortnite.gg link (HTTP ${resp.status}).`);
      }
      if (!data.url.startsWith('https://fortnite.gg/')) {
        throw new Error('The backend returned an unexpected Fortnite.gg link.');
      }
      window.open(data.url, '_blank', 'noopener,noreferrer');
      setNoticeMsg(
        `Opened Fortnite.gg with ${data.exportedCount ?? 0} exported items + ${data.bundleCount ?? 0} bundles (${data.unmappedCount ?? 0} custom/unmapped).`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not export to Fortnite.gg.');
    } finally {
      setFnggExportBusy(false);
    }
  }, [fnggExportBusy, vault?.accountId]);

  const loadLockerCatalog = useCallback(async () => {
    setLockerCatalogLoading(true);
    try {
      const apiCat = LOCKER_TAB_TO_API_CATEGORY[lockerCategory] || 'all';
      const params = new URLSearchParams({
        category: apiCat,
        season: lockerSeasonFilter,
        search: lockerSearch.trim(),
        page: String(lockerCatalogPage),
        limit: '48',
        sort: 'rarity',
      });
      if (lockerFavOnly) params.set('favoritesOnly', 'true');
      if (lockerArchiveMode !== 'all') params.set('archivedMode', lockerArchiveMode);
      const resp = await fetch(`/api/locker/catalog?${params.toString()}`);
      if (!resp.ok) return;
      const json = (await resp.json()) as {
        ok?: boolean;
        items?: CatalogCosmeticItem[];
        totalFiltered?: number;
        page?: number;
        totalPages?: number;
        cacheStats?: VaultCacheStats;
      };
      if (json.ok && Array.isArray(json.items)) {
        setLockerCatalogItems(json.items);
        setLockerCatalogTotal(json.totalFiltered ?? json.items.length);
        setLockerCatalogTotalPages(json.totalPages ?? 1);
        if (json.cacheStats) setVaultCacheStats(json.cacheStats);
      }
    } catch {
      // Non-blocking catalog load
    } finally {
      setLockerCatalogLoading(false);
    }
  }, [lockerArchiveMode, lockerCategory, lockerCatalogPage, lockerFavOnly, lockerSearch, lockerSeasonFilter]);

  const loadStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const resp = await fetch('/api/auth/status', { credentials: 'include' });
      if (!resp.ok) {
        throw new Error('Could not query Discord link status');
      }
      const data = (await resp.json()) as AuthStatusResponse;
      setStatus(data);
      if (data.configuredClientId) {
        setBotClientId((prev) => prev || data.configuredClientId);
      }
      if (data.linkedBinding) {
        setSelectedGuildId(data.linkedBinding.guildId);
        if (data.linkedBinding.botClientId) {
          setBotClientId(data.linkedBinding.botClientId);
        }
      } else if (data.guilds.length > 0) {
        const firstManageable = data.guilds.find((g) => g.canManage) || data.guilds[0];
        setSelectedGuildId((prev) => prev || firstManageable.id);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Status check failed');
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
    void loadVault();
    void (async () => {
      try {
        const resp = await fetch('/api/bot/commands');
        if (resp.ok) {
          const data = (await resp.json()) as { commands?: SlashCommandSpec[] };
          if (Array.isArray(data.commands)) {
            setSlashCommands(data.commands);
          }
        }
      } catch {
        // Non-blocking metadata load
      }
    })();
  }, [loadStatus, loadVault]);

  useEffect(() => {
    if (activeView !== 'locker-stats' && activeView !== 'stw' && activeView !== 'dataminer' && activeView !== 'hybrid-dev' && activeView !== 'launcher') return;
    const id = window.setInterval(() => {
      void loadVault();
    }, 10000);
    return () => window.clearInterval(id);
  }, [activeView, loadVault]);

  useEffect(() => {
    if (activeView !== 'locker-stats') return;
    const timer = window.setTimeout(() => {
      void loadLockerCatalog();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [activeView, loadLockerCatalog]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!isTrustedOAuthOrigin(event.origin)) return;
      if (!popupRef.current || event.source !== popupRef.current) return;

      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setErrorMsg(null);
        setNoticeMsg('Discord account connected. Select a server below to link and invite your bot.');
        void loadStatus();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setErrorMsg(event.data.error || 'Discord authentication failed.');
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [loadStatus, stopPolling]);

  const handleConnectDiscord = async (withBotInvite = false) => {
    if (connecting) return;
    setErrorMsg(null);
    setNoticeMsg(null);
    setConnecting(true);
    try {
      const endpoint = withBotInvite
        ? `/api/bot/invite-url?${new URLSearchParams({
            permissions: permissionsMask,
            ...(selectedGuildId ? { guild_id: selectedGuildId } : {}),
          }).toString()}`
        : '/api/auth/url';

      const resp = await fetch(endpoint, { credentials: 'include' });
      const data = (await resp.json()) as { url?: string; error?: string };
      if (!resp.ok || !data.url) {
        throw new Error(data.error || 'Discord OAuth is not configured yet.');
      }

      const popup = window.open(data.url, 'oauth_popup', 'width=620,height=760');
      if (!popup) {
        setConnecting(false);
        setErrorMsg('Popup was blocked by your browser. Allow popups to link your Discord account.');
        return;
      }

      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        try {
          const check = await fetch('/api/auth/status', { credentials: 'include' });
          if (check.ok) {
            const payload = (await check.json()) as AuthStatusResponse;
            if (payload.connected) {
              setStatus(payload);
              void loadStatus();
            }
          }
        } catch {
          // Ignore transient polling error when popup closes manually
        }
      }, 500);
    } catch (err) {
      setConnecting(false);
      setErrorMsg(err instanceof Error ? err.message : 'Unable to start Discord OAuth');
    }
  };

  const handleDisconnect = async () => {
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
      setSelectedGuildId('');
      await loadStatus();
      setNoticeMsg('Discord session disconnected.');
    } catch {
      setErrorMsg('Failed to disconnect Discord session.');
    }
  };

  const permissionsMask = useMemo(() => {
    let mask = 0n;
    for (const perm of BOT_PERMISSIONS) {
      if (selectedPermIds.includes(perm.id)) {
        mask |= perm.bit;
      }
    }
    return mask.toString();
  }, [selectedPermIds]);

  const validClientId = /^\d{17,22}$/.test(botClientId.trim());

  const inviteUrl = useMemo(() => {
    if (!validClientId) return '';
    const params = new URLSearchParams({
      client_id: botClientId.trim(),
      permissions: permissionsMask,
      integration_type: '0',
      scope: 'bot applications.commands',
    });
    if (selectedGuildId && /^\d{17,22}$/.test(selectedGuildId)) {
      params.set('guild_id', selectedGuildId);
      params.set('disable_guild_select', 'false');
    }
    return `https://discord.com/oauth2/authorize?${params.toString()}`;
  }, [botClientId, permissionsMask, selectedGuildId, validClientId]);

  const filteredGuilds = useMemo(() => {
    if (!status?.guilds) return [];
    const q = guildSearch.trim().toLowerCase();
    if (!q) return status.guilds;
    return status.guilds.filter(
      (g) => g.name.toLowerCase().includes(q) || g.id.includes(q),
    );
  }, [guildSearch, status?.guilds]);

  const selectedGuild = useMemo(
    () => status?.guilds.find((g) => g.id === selectedGuildId) ?? null,
    [selectedGuildId, status?.guilds],
  );

  const handleBindServer = async (guild: DiscordGuild) => {
    setSelectedGuildId(guild.id);
    if (!validClientId) {
      setErrorMsg('Enter your numeric Discord Application Client ID before binding a server.');
      return;
    }
    setErrorMsg(null);
    setLinkingGuild(true);
    try {
      const resp = await fetch('/api/discord/link', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          guildId: guild.id,
          guildName: guild.name,
          botClientId: botClientId.trim(),
          permissionsMask,
        }),
      });
      const data = (await resp.json()) as { ok?: boolean; error?: string };
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || 'Failed to save server link');
      }
      setNoticeMsg(`Linked "${guild.name}" to Application ID ${botClientId.trim()}.`);
      await loadStatus();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to link server');
    } finally {
      setLinkingGuild(false);
    }
  };

  const togglePermission = (id: string) => {
    setSelectedPermIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      setErrorMsg('Clipboard write was denied by the browser.');
    }
  };

  const handleRegisterCommands = async (syncAll = true) => {
    setErrorMsg(null);
    setNoticeMsg(null);
    setSyncingCommands(true);
    try {
      const resp = await fetch('/api/bot/register-commands', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          syncAll
            ? { syncAll: true, guildId: 'all' }
            : { guildId: /^\d{17,22}$/.test(selectedGuildId) ? selectedGuildId : '' },
        ),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        count?: number;
        scope?: string;
        syncedGuilds?: Array<{ id: string; name: string; ok: boolean }>;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || 'Failed registering Discord slash commands.');
      }
      const guildCount = data.syncedGuilds?.filter((g) => g.ok).length ?? 0;
      setNoticeMsg(
        data.scope === 'all'
          ? `Synced ${data.count ?? 12} unique global slash commands and cleared duplicate server overrides across ${guildCount} server(s).`
          : `Synced ${data.count ?? 12} slash commands to Discord (${
              data.scope === 'guild' && selectedGuild ? selectedGuild.name : 'Global Application Scope'
            }).`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to register Discord commands');
    } finally {
      setSyncingCommands(false);
    }
  };

  const mutateVault = async (
    endpoint: string,
    payload: Record<string, unknown>,
    successText?: string,
  ): Promise<boolean> => {
    setErrorMsg(null);
    setVaultBusy(true);
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        error?: string;
        alreadyOwned?: boolean;
        vault?: PortalVaultState;
        sprites?: ChapterSpriteItem[];
        spriteSummary?: SpriteSummary;
        boughtTitle?: string;
      };
      if (data.vault) {
        setVault(data.vault);
        syncVaultForm(data.vault);
      }
      if (Array.isArray(data.sprites)) {
        setSprites(data.sprites);
      }
      if (data.spriteSummary) {
        setSpriteSummary(data.spriteSummary);
      }
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || 'Vault update failed');
      }
      if (successText) {
        setNoticeMsg(successText);
      } else if (data.boughtTitle) {
        setNoticeMsg(`Purchased ${data.boughtTitle} and added it to your Locker.`);
      }
      return true;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update Locker & Stats');
      return false;
    } finally {
      setVaultBusy(false);
    }
  };

  const unlockAllActive = vault?.progressionMode === 'unlock_all';
  const ownedTemplateIds = useMemo(() => {
    const base = (vault?.grantedItems || []).map((i) => i.templateId);
    return unlockAllActive && unlockAllOwnedIds.length > 0 ? [...base, ...unlockAllOwnedIds] : base;
  }, [vault, unlockAllActive, unlockAllOwnedIds]);

  useEffect(() => {
    if (!unlockAllActive) {
      setUnlockAllOwnedIds([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/vault/unlock-all-ids');
        if (!res.ok) return;
        const data = (await res.json()) as { ok?: boolean; ids?: string[] };
        if (!cancelled && data.ok && Array.isArray(data.ids)) {
          setUnlockAllOwnedIds(data.ids);
        }
      } catch {
        // Keep previous list on transient error
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [unlockAllActive]);

  const uniqueShopOffers = useMemo(() => {
    const seen = new Set<string>();
    const out: ShopCatalogOffer[] = [];
    for (const offer of vault?.shopOffers || []) {
      const key = canonicalizeTemplateId(offer.templateId).toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(offer);
    }
    return out;
  }, [vault]);

  const activeFavoriteSet = useMemo(() => {
    const out = new Set<string>();
    if (!vault) return out;
    const lists =
      syncScope === 'offline'
        ? [vault.offlineFavoriteTemplateIds]
        : syncScope === 'online'
          ? [vault.onlineFavoriteTemplateIds]
          : [vault.favoriteTemplateIds, vault.offlineFavoriteTemplateIds, vault.onlineFavoriteTemplateIds];
    for (const arr of lists) {
      for (const id of arr || []) {
        const canon = canonicalizeTemplateId(id).toLowerCase();
        if (canon) out.add(canon);
      }
    }
    return out;
  }, [syncScope, vault]);

  const activeArchivedSet = useMemo(() => {
    const out = new Set<string>();
    if (!vault) return out;
    const lists =
      syncScope === 'offline'
        ? [vault.offlineArchivedTemplateIds]
        : syncScope === 'online'
          ? [vault.onlineArchivedTemplateIds]
          : [vault.archivedTemplateIds, vault.offlineArchivedTemplateIds, vault.onlineArchivedTemplateIds];
    for (const arr of lists) {
      for (const id of arr || []) {
        const canon = canonicalizeTemplateId(id).toLowerCase();
        if (canon) out.add(canon);
      }
    }
    return out;
  }, [syncScope, vault]);

  const filteredCustomPresets = useMemo(() => {
    const list = vault?.customPresets || [];
    return list.filter((p) => {
      if (syncScope !== 'both' && p.scope !== 'both' && p.scope !== syncScope) return false;
      if (presetFilter === 'favorites') return Boolean(p.isFavorite) && !p.isArchived;
      if (presetFilter === 'archived') return Boolean(p.isArchived);
      return !p.isArchived;
    });
  }, [presetFilter, syncScope, vault?.customPresets]);

  const filteredLockerItems = useMemo(() => {
    if (!vault) return [];
    const q = lockerSearch.trim().toLowerCase();
    const rawItems =
      vault.progressionMode === 'unlock_all' && vault.grantedItems.length < 50
        ? [
            ...vault.grantedItems,
            { templateId: 'AthenaCharacter:CID_028_Athena_Commando_F_RenegadeRaider', name: 'Renegade Raider', category: 'Outfit' as const, rarity: 'Epic' as const, seasonAdded: '1.8.0', grantedAt: '' },
            { templateId: 'AthenaCharacter:CID_030_Athena_Commando_M_Halloween', name: 'Skull Trooper (Purple)', category: 'Outfit' as const, rarity: 'Epic' as const, seasonAdded: '1.8.0', grantedAt: '' },
            { templateId: 'AthenaCharacter:CID_029_Athena_Commando_F_Halloween', name: 'Ghoul Trooper (Pink)', category: 'Outfit' as const, rarity: 'Epic' as const, seasonAdded: '1.8.0', grantedAt: '' },
            { templateId: 'AthenaCharacter:CID_035_Athena_Commando_M_Medieval', name: 'Black Knight', category: 'Outfit' as const, rarity: 'Legendary' as const, seasonAdded: '2.00', grantedAt: '' },
            { templateId: 'AthenaCharacter:CID_175_Athena_Commando_M_Celestial', name: 'Galaxy', category: 'Outfit' as const, rarity: 'Epic' as const, seasonAdded: '5.00', grantedAt: '' },
            { templateId: 'AthenaCharacter:CID_313_Athena_Commando_M_KpopFashion', name: 'IKONIK', category: 'Outfit' as const, rarity: 'Epic' as const, seasonAdded: '8.00', grantedAt: '' },
            { templateId: 'AthenaCharacter:CID_434_Athena_Commando_F_Stealth', name: 'Wonder', category: 'Outfit' as const, rarity: 'Epic' as const, seasonAdded: '8.20', grantedAt: '' },
            { templateId: 'AthenaCharacter:CID_703_Athena_Commando_M_Cyclone', name: 'Travis Scott', category: 'Outfit' as const, rarity: 'Icon' as const, seasonAdded: '12.40', grantedAt: '' },
            { templateId: 'AthenaPickaxe:Pickaxe_Lockjaw', name: "Raider's Revenge", category: 'Pickaxe' as const, rarity: 'Epic' as const, seasonAdded: '1.8.0', grantedAt: '' },
            { templateId: 'AthenaGlider:Glider_ID_001_Shark', name: 'Mako', category: 'Glider' as const, rarity: 'Rare' as const, seasonAdded: '1.8.0', grantedAt: '' },
          ]
        : vault.grantedItems;

    const seen = new Set<string>();
    const baseItems = rawItems.filter((item) => {
      const key = canonicalizeTemplateId(item.templateId || '').toLowerCase();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    return baseItems.filter((item) => {
      const canonLower = canonicalizeTemplateId(item.templateId).toLowerCase();
      const isFav = activeFavoriteSet.has(canonLower);
      const isArch = activeArchivedSet.has(canonLower);
      if (lockerFavOnly && !isFav) return false;
      if (lockerArchiveMode === 'only' && !isArch) return false;
      if (lockerArchiveMode === 'exclude' && isArch) return false;
      if (lockerCategory !== 'All') {
        if (lockerCategory === 'Extras') {
          if (item.category !== 'Other') return false;
        } else if (lockerCategory === 'Exclusive / OG') {
          // Match known OG/exclusive keywords in granted items
          const hay = `${item.templateId} ${item.name}`.toLowerCase();
          if (
            !/(renegade|aerial|skull|ghoul|blackknight|medieval|celestial|kpop|wonder|wildcat|cyclone|lockjaw|shark|floss|takel|founder|paradigm|omega|carbide|peely)/.test(
              hay,
            )
          ) {
            return false;
          }
        } else if (item.category !== lockerCategory) {
          return false;
        }
      }
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.templateId.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [activeArchivedSet, activeFavoriteSet, lockerArchiveMode, lockerCategory, lockerFavOnly, lockerSearch, vault]);

  const filteredSprites = useMemo(() => {
    const q = spriteSearch.trim().toLowerCase();
    return sprites.filter((s) => {
      if (spriteChapterFilter !== 'all' && s.chapter !== spriteChapterFilter) return false;
      if (spriteStatusFilter !== 'all' && s.status !== spriteStatusFilter) return false;
      if (q) {
        const hay = `${s.name} ${s.seasonLabel} ${s.ability} ${s.variants.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [spriteChapterFilter, spriteSearch, spriteStatusFilter, sprites]);

  const equippedSlotSummary = useMemo(() => {
    if (!vault) return [];
    const labelMap: Array<{ slot: keyof EquippedLoadout; label: string }> = [
      { slot: 'character', label: 'Outfit' },
      { slot: 'backpack', label: 'Back Bling' },
      { slot: 'pickaxe', label: 'Pickaxe' },
      { slot: 'glider', label: 'Glider' },
      { slot: 'emote', label: 'Emote' },
      { slot: 'wrap', label: 'Wrap' },
      { slot: 'shoes', label: 'Kicks' },
      { slot: 'vehicle', label: 'Vehicle' },
      { slot: 'companion', label: 'Sidekick' },
      { slot: 'instrument', label: 'Instrument' },
      { slot: 'jamTrack', label: 'Jam Track' },
      { slot: 'sprite', label: 'Ch6–8 Sprite' },
    ];
    return labelMap.map(({ slot, label }) => {
      const tid = vault.equipped[slot] || '';
      const spriteMatch = slot === 'sprite' ? sprites.find((s) => s.id === tid) : undefined;
      const match = vault.grantedItems.find((i) => i.templateId.toLowerCase() === tid.toLowerCase());
      return {
        slot,
        label,
        templateId: tid || 'None',
        displayName: spriteMatch?.name || (match ? match.name : tid ? tid.split(':')[1] || tid : 'None'),
      };
    });
  }, [sprites, vault]);

  const filteredCommands = useMemo(() => {
    if (commandCategory === 'All') return slashCommands;
    return slashCommands.filter((cmd) => cmd.category === commandCategory);
  }, [commandCategory, slashCommands]);

  const activeDevice = useMemo(
    () => DEVICE_PLATFORMS.find((d) => d.id === selectedDeviceId) ?? DEVICE_PLATFORMS[0],
    [selectedDeviceId],
  );

  const effectiveLanIp = useMemo(() => {
    const clean = lanHostIp.trim();
    return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.0\.0\.1)/.test(clean)
      ? clean
      : '127.0.0.1';
  }, [lanHostIp]);

  const deviceEngineIni = useMemo(() => {
    const host = activeDevice.requiresLanBridge ? effectiveLanIp : '127.0.0.1';
    return `[OnlineSubsystemMcp]\nMcpUrl="http://${host}:3551"\nXmppServerUrl="ws://${host}:3552"\n\n[OnlineSubsystemMcp.OnlineIdentityMcp]\nDomain="projectr.local"\n\n[/Script/Engine.NetworkSettings]\nn.VerifyPeer=False`;
  }, [activeDevice.requiresLanBridge, effectiveLanIp]);

  const devicePlatformToml = useMemo(() => {
    const lanEnabled = activeDevice.requiresLanBridge;
    const host = lanEnabled ? effectiveLanIp : '127.0.0.1';
    return `[platform]\ntarget_device = "${activeDevice.id}"\nlan_bridge_enabled = ${lanEnabled}\nlan_host_ip = "${host}"\ndisplay_preset = "auto"`;
  }, [activeDevice, effectiveLanIp]);

  const tomlSnippet = useMemo(() => {
    const idVal = validClientId ? botClientId.trim() : 'YOUR_DISCORD_APPLICATION_CLIENT_ID';
    const guildVal = /^\d{17,22}$/.test(selectedGuildId) ? selectedGuildId : '';
    return `[discord]\nenabled = true\nclient_id = "${idVal}"\nguild_id = "${guildVal}"\nbot_token_env = "DISCORD_BOT_TOKEN"\nipc_port = 3554\npresence_update_secs = 15`;
  }, [botClientId, selectedGuildId, validClientId]);

  const powershellRunSnippet = useMemo(
    () =>
      `# Windows PowerShell:\n$env:DISCORD_BOT_TOKEN = "PASTE_BOT_TOKEN_HERE"\n.\\ProjectR-Bot.exe\n\n# macOS (M1–M6+ / Intel) & SteamOS Linux:\nexport DISCORD_BOT_TOKEN="PASTE_BOT_TOKEN_HERE"\n./ProjectR-Bot`,
    [],
  );

  const isPrivateDevRoute =
    import.meta.env.VITE_PUBLIC_STATIC_BUILD !== 'true' &&
    typeof window !== 'undefined' &&
    (window.location.pathname === '/dev' || window.location.pathname === '/dev/');

  if (isPrivateDevRoute) {
    return (
      <DevCommandCenter
        status={status}
        connecting={connecting}
        onConnectDiscord={() => void handleConnectDiscord(false)}
        onDisconnect={() => void handleDisconnect()}
        onRefreshAuth={() => void loadStatus()}
      />
    );
  }

  const navigateTo = (view: ActiveView) => {
    setActiveView(view);
    setMenuOpen(false);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const navDrawerItems: Array<{
    id: ActiveView;
    label: string;
    sub: string;
    accent?: string;
    Icon: typeof Download;
  }> = [
    { id: 'home', label: 'Home & Showcase', sub: 'Intro video, highlights & quick jumps', Icon: Sparkles },
    { id: 'download', label: 'Download & Install', sub: 'Offline / LAN setup & packages', Icon: Download },
    { id: 'launcher', label: 'Launcher Control', sub: 'Play, setup, offline/online, locker, shop & shield', accent: 'text-[#0A84FF]', Icon: Gamepad2 },
    { id: 'hybrid-dev', label: 'Portal Sync & Launcher', sub: 'vault toggles, season & LAN IPv4', accent: 'text-[#ff9f0a]', Icon: Zap },
    { id: 'friends', label: 'Friends & Party', sub: 'Add friends, stats, equipped icons & presence', accent: 'text-[#0A84FF]', Icon: Users },
    { id: 'lobby', label: 'Lobby Tabs', sub: 'Passes, SpriteDeck, quests, Compete, Career, LEGO, Festival & arena', accent: 'text-[#ffd60a]', Icon: Gamepad2 },
    { id: 'lobby-bots', label: 'Lobby Bots (Local)', sub: 'Virtual bots, presets & party chat', accent: 'text-[#30d158]', Icon: Bot },
    { id: 'locker-stats', label: 'Locker & Stats', sub: 'BR collage checker, shop & loadout', Icon: Trophy },
    { id: 'stw', label: 'Save the World', sub: 'PL 145 max, exclusives & armory', accent: 'text-[#f5c451]', Icon: ShieldCheck },
    { id: 'dataminer', label: 'Dataminer Studio (V4)', sub: 'AES keyring, .pak/.utoc diffs & events', accent: 'text-[#64d2ff]', Icon: Sparkles },
    { id: 'bot-linking', label: 'Discord Bot & Servers', sub: 'OAuth link, guild invite & sync', Icon: Link2 },
    { id: 'slash-commands', label: 'Slash Commands', sub: `${slashCommands.length || 19} Discord commands`, Icon: Terminal },
    { id: 'devices', label: 'Hardware & Tutorials', sub: 'Win, Linux, Mac, Xbox & PS5', Icon: Gamepad2 },
    { id: 'suite-map', label: 'Suite Architecture', sub: 'Binaries & loopback ports', Icon: Server },
    { id: 'scope-matrix', label: 'Scope & Exclusions', sub: 'Local features vs. live limits', Icon: FileText },
  ];

  const currentSectionTitle =
    activeView === 'home'
      ? 'Project R'
      : activeView === 'locker-stats'
        ? 'Locker'
        : activeView === 'stw'
          ? 'Save the World'
          : activeView === 'friends'
            ? 'Friends'
            : activeView === 'lobby'
              ? 'Lobby Tabs'
              : activeView === 'lobby-bots'
            ? 'Lobby Bots'
            : activeView === 'dataminer'
              ? 'Dataminer'
              : activeView === 'download'
                ? 'Download'
                : activeView === 'launcher'
                  ? 'Launcher'
                  : activeView === 'hybrid-dev'
                  ? 'Portal Sync'
                  : activeView === 'bot-linking'
                    ? 'Discord Bot'
                    : activeView === 'slash-commands'
                      ? 'Commands'
                      : activeView === 'devices'
                        ? 'Devices'
                        : activeView === 'suite-map'
                          ? 'Architecture'
                          : 'Overview';

  const spotlightActions: SpotlightAction[] = navDrawerItems.map((it) => ({
    id: it.id,
    label: it.label,
    group: 'Section',
    subtitle: it.sub,
    onSelect: () => navigateTo(it.id),
  }));

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSpotlightOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div className="min-h-screen bg-[#0B0B0D] text-[#F5F5F7] flex flex-col">
      {/* Sticky Frosted-Glass Top Navigation Bar */}
      <header className="pr-topbar sticky top-0 z-50 h-[52px]">
        <div className="max-w-[1180px] h-full mx-auto px-4 sm:px-6 grid grid-cols-[1fr_auto_1fr] md:flex items-center justify-between gap-4">
          {/* Left Zone: Back button when inside section, Brand Wordmark on Home */}
          <div className="flex items-center gap-3 min-w-0">
            {activeView !== 'home' ? (
              <button
                type="button"
                onClick={() => navigateTo('home')}
                className="inline-flex items-center gap-0.5 text-[14px] font-medium text-[#0A84FF] hover:text-[#409CFF] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ChevronLeft className="w-5 h-5 -ml-1.5" />
                <span className="hidden sm:inline">Home</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => navigateTo('home')}
                className="text-[17px] font-semibold tracking-[-0.02em] text-[#F5F5F7] whitespace-nowrap shrink-0 cursor-pointer"
              >
                Project <span className="text-[#0A84FF]">R</span>
              </button>
            )}
          </div>

          {/* Center Zone: Centered section title on mobile / clean nav on desktop */}
          <div className="md:hidden text-[15px] font-semibold tracking-[-0.015em] text-[#F5F5F7] truncate text-center">
            {currentSectionTitle}
          </div>

          {/* Zone 2: Clean single-line navigation links */}
          <nav aria-label="Primary" className="hidden md:flex items-center gap-6 text-[13px] font-medium text-[#a1a1a6]">
            {([
              ['home', 'Home'],
              ['locker-stats', 'Locker'],
              ['stw', 'Save the World'],
              ['lobby-bots', 'Lobby Bots'],
              ['dataminer', 'Dataminer'],
            ] as Array<[ActiveView, string]>).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => navigateTo(id)}
                className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer hover:text-white ${
                  activeView === id ? 'text-white' : 'text-[#a1a1a6]'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          {/* Right Zone: Search (Cmd+K) + All-tabs menu */}
          <div className="flex items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSpotlightOpen(true)}
              aria-label="Search (⌘K)"
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[10px] bg-[#2C2C2E]/80 hover:bg-[#3A3A3C] border border-white/[0.08] text-[#F5F5F7] transition-colors cursor-pointer"
            >
              <Search className="w-4 h-4 text-[#8E8E93]" />
              <span className="hidden sm:inline text-[11px] font-medium text-[#8E8E93]">⌘K</span>
            </button>

            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-label="Open menu"
              aria-expanded={menuOpen}
              className="inline-flex items-center justify-center w-8 h-8 rounded-[10px] bg-[#2C2C2E]/80 hover:bg-[#3A3A3C] border border-white/[0.08] text-[#F5F5F7] transition-colors cursor-pointer"
            >
              {menuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      <AppleSpotlightModal
        open={spotlightOpen}
        onClose={() => setSpotlightOpen(false)}
        actions={spotlightActions}
      />

      {/* Slide-over All-Tabs Drawer */}
      {menuOpen ? (
        <>
          <div
            className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm"
            onClick={() => setMenuOpen(false)}
            aria-hidden="true"
          />
          <aside
            role="dialog"
            aria-label="Project R Navigation"
            className="pr-drawer fixed top-0 right-0 bottom-0 z-[60] w-[min(390px,92vw)] flex flex-col p-5 overflow-y-auto"
          >
            <div className="flex items-center justify-between pb-4 border-b border-white/[0.08]">
              <div className="text-[16px] font-bold tracking-[-0.02em] text-[#f5f5f7]">
                Project <span className="text-[#2997ff]">R</span>
              </div>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                aria-label="Close menu"
                className="w-8 h-8 rounded-full bg-[#2C2C2E] border border-white/[0.08] flex items-center justify-center text-[#f5f5f7] hover:bg-white/15 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="mt-4 space-y-1 flex-1">
              {navDrawerItems.map((item) => {
                const Icon = item.Icon;
                const isActive = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigateTo(item.id)}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-[14px] text-left transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[#2997ff]/15 border border-[#2997ff]/40 text-white'
                        : 'border border-transparent hover:bg-white/5 text-[#f5f5f7]'
                    }`}
                  >
                    <span className="w-8 h-8 shrink-0 rounded-[9px] bg-[#2997ff]/15 flex items-center justify-center">
                      <Icon className={`w-4 h-4 ${item.accent || 'text-[#64d2ff]'}`} />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[14px] font-semibold truncate">{item.label}</span>
                      <span className="block text-[11.5px] text-[#a1a1a6] truncate">{item.sub}</span>
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="mt-5 pt-4 border-t border-white/[0.08] space-y-2.5 text-xs text-[#a1a1a6]">
              <div className="flex items-center justify-between">
                <span>Discord Bot</span>
                <span className={gatewayStatus?.connected ? 'text-[#30d158] font-medium' : 'text-[#6e6e73]'}>
                  {gatewayStatus?.connected ? `Online (${gatewayStatus.botTag || 'Bot'})` : 'Standby'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>Account Link</span>
                <span className={status?.connected ? 'text-white font-medium' : 'text-[#6e6e73]'}>
                  {loadingStatus ? 'Checking' : status?.connected ? 'Connected' : 'Not Linked'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>Active Season</span>
                <span className="font-mono text-[#f5f5f7]">
                  {(vault?.buildVersion || '44.10').toUpperCase().startsWith('OT')
                    ? vault?.buildVersion
                    : `v${vault?.buildVersion || '44.10'}`}
                </span>
              </div>
              <div className="flex flex-wrap gap-2 pt-2">
                {status?.connected && status.user ? (
                  <button
                    type="button"
                    onClick={handleDisconnect}
                    className="flex-1 rounded-full bg-white/10 hover:bg-white/20 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                  >
                    Disconnect
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleConnectDiscord(false)}
                    disabled={connecting}
                    className="flex-1 rounded-full bg-[#2997ff] hover:bg-[#3aa3ff] disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                  >
                    {connecting ? 'Connecting...' : 'Connect Discord'}
                  </button>
                )}
                {validClientId ? (
                  <a
                    href={inviteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex-1 text-center rounded-full bg-white/10 hover:bg-white/20 px-4 py-2 text-xs font-semibold text-white"
                  >
                    Add Bot
                  </a>
                ) : null}
              </div>
              <div className="pt-2 flex flex-wrap gap-3 text-[11px] text-[#6e6e73]">
                {PROJECT_SITES.map((site) => (
                  <a
                    key={site.id}
                    href={resolveSiteHref(site)}
                    target={site.external ? '_blank' : undefined}
                    rel={site.external ? 'noopener noreferrer' : undefined}
                    className="hover:text-[#f5f5f7]"
                  >
                    {site.shortLabel}
                  </a>
                ))}
              </div>
            </div>
          </aside>
        </>
      ) : null}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        {errorMsg || noticeMsg ? (
          <div className="max-w-[1180px] w-full mx-auto px-6 pt-5 space-y-3">
            {errorMsg && (
              <div
                role="alert"
                className="border border-red-900/80 bg-red-950/40 text-red-200 px-4 py-3 rounded-xl text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <span>{errorMsg}</span>
                {/cookie|oauth|iframe|state/i.test(errorMsg) && (
                  <a
                    href={window.location.origin}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-full bg-white hover:bg-zinc-200 text-xs font-semibold text-black whitespace-nowrap shrink-0"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Open in New Tab to Connect
                  </a>
                )}
              </div>
            )}
            {noticeMsg && (
              <div className="border border-white/[0.08] bg-[#1C1C1E] text-[#f5f5f7] px-4 py-3 rounded-xl text-sm">
                {noticeMsg}
              </div>
            )}
          </div>
        ) : null}

        <main className={activeView === 'home' ? 'flex-1 w-full' : 'flex-1 px-4 sm:px-6 py-5 sm:py-7 max-w-[1180px] w-full mx-auto space-y-5'}>
          {activeView === 'home' ? (
            <DevsiteHeroLanding
              onNavigate={(view) => navigateTo(view)}
              buildVersion={vault?.buildVersion || '44.10'}
              stwPowerLevel={vault?.stwPowerLevel ?? 145}
            />
          ) : activeView === 'download' ? (
            <section className="space-y-6">
              {/* Top Sites Directory & New Update Summary */}
              <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl overflow-hidden">
                <div className="p-6 space-y-4">
                  <div className="flex flex-col lg:flex-row lg:items-baseline justify-between gap-2">
                    <div className="space-y-1">
                      <div className="text-xs font-mono text-[#8E8E93]">
                        {RELEASE_VERSION} · Build {RELEASE_BUILD_DATE} · V4 Massive Overhaul
                      </div>
                      <h1 className="text-xl font-semibold text-white text-balance">
                        Project R Sites &amp; What&apos;s New in This Update
                      </h1>
                    </div>
                    <div className="text-xs text-[#8E8E93]">
                      OT1 through v44.10+ · Offline Single-Player &amp; Online Multiplayer
                    </div>
                  </div>

                  {/* Direct Top Links to All Sites */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 border border-white/[0.08] rounded-xl divide-y sm:divide-y-0 sm:divide-x divide-white/[0.07] bg-[#2C2C2E]/55">
                    {PROJECT_SITES.map((site) => (
                      <a
                        key={site.id}
                        href={resolveSiteHref(site)}
                        target={site.external ? '_blank' : undefined}
                        rel={site.external ? 'noopener noreferrer' : undefined}
                        className="group p-3.5 hover:bg-[#2C2C2E]/70 transition-colors flex flex-col justify-between gap-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-white group-hover:underline underline-offset-4 whitespace-nowrap truncate">
                            {site.label}
                          </span>
                          <ExternalLink className="w-3.5 h-3.5 text-[#8E8E93] group-hover:text-white shrink-0" />
                        </div>
                        <div className="text-[11px] font-mono text-[#8E8E93] truncate">
                          {getDisplayHost(site.url)}
                        </div>
                        <div className="text-[11px] text-[#636366] leading-snug">
                          {site.description}
                        </div>
                      </a>
                    ))}
                  </div>
                </div>

                {/* New Update Highlights */}
                <div className="border-t border-white/[0.08] grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-white/[0.07]">
                  {RELEASE_HIGHLIGHTS.map((item) => (
                    <div key={item.id} className="p-5 space-y-1.5">
                      <div className="text-xs font-mono text-[#8E8E93]">{item.kicker}</div>
                      <h2 className="text-sm font-semibold text-white">{item.title}</h2>
                      <p className="text-xs text-[#8E8E93] leading-relaxed">{item.summary}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Simple 3-Step Hero */}
              <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-6 space-y-4">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-1.5">
                    <h2 className="text-lg font-semibold text-white text-balance">
                      Install Project R in 3 Simple Steps
                    </h2>
                    <p className="text-sm text-[#8E8E93] max-w-2xl">
                      No terminal commands, no editing config files, and no complicated setup. Just download the installer for your device, run it, and click Play.
                    </p>
                  </div>
                  <div className="w-full lg:w-72 space-y-1 shrink-0">
                    <label htmlFor="gh-repo-slug" className="block text-[11px] font-medium text-[#8E8E93]">
                      GitHub Repo for EXE Releases (Optional)
                    </label>
                    <input
                      id="gh-repo-slug"
                      type="text"
                      value={githubRepo}
                      onChange={(e) => {
                        const val = e.target.value.trim();
                        setGithubRepo(val);
                        try {
                          window.localStorage.setItem('projectr_github_repo', val);
                        } catch {
                          // Ignore storage restrictions
                        }
                      }}
                      placeholder="username/project-r"
                      className="w-full px-3 py-1.5 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 text-xs font-mono text-white placeholder:text-zinc-600 focus:outline-none focus:border-white"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
                  <div className="border border-white/[0.08] bg-[#2C2C2E]/55 rounded-xl p-4 space-y-1">
                    <div className="text-xs font-mono text-white">STEP 1</div>
                    <div className="text-sm font-semibold text-white">Download your file</div>
                    <div className="text-xs text-[#8E8E93]">Pick Windows, Mac, or Linux below.</div>
                  </div>
                  <div className="border border-white/[0.08] bg-[#2C2C2E]/55 rounded-xl p-4 space-y-1">
                    <div className="text-xs font-mono text-white">STEP 2</div>
                    <div className="text-sm font-semibold text-white">Double-click to install</div>
                    <div className="text-xs text-[#8E8E93]">Sets up shortcuts, settings, and bot ID automatically.</div>
                  </div>
                  <div className="border border-white/[0.08] bg-[#2C2C2E]/55 rounded-xl p-4 space-y-1">
                    <div className="text-xs font-mono text-white">STEP 3</div>
                    <div className="text-sm font-semibold text-white">Pick Fortnite folder &amp; Play</div>
                    <div className="text-xs text-[#8E8E93]">Select any build (OT1 – v44.10+) and press Play.</div>
                  </div>
                </div>
              </div>

              {/* Clean Platform Download Cards */}
              {(() => {
                const cleanSlug = githubRepo.replace(/^https?:\/\/github\.com\//i, '').replace(/\/+$/, '');
                const validSlug = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(cleanSlug);
                const releaseUrl = (file: string) =>
                  validSlug ? `https://github.com/${cleanSlug}/releases/latest/download/${file}` : '';

                return (
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                    {/* Windows EXE Card */}
                    <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 flex flex-col justify-between gap-4">
                      <div className="space-y-2">
                        <div className="text-xs font-mono uppercase tracking-wider text-[#F5F5F7]">
                          Recommended • Windows
                        </div>
                        <h2 className="text-lg font-semibold text-white">Windows Installer (.exe)</h2>
                        <p className="text-xs text-[#8E8E93] leading-relaxed">
                          For Windows Desktop, Gaming Laptops, ROG Ally, Legion Go, and MSI Claw. Installs like any normal app with a Desktop shortcut.
                        </p>
                      </div>
                      <div className="space-y-2">
                        {validSlug ? (
                          <a
                            href={releaseUrl('ProjectR-Setup-Windows-x64.exe')}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-zinc-200 text-xs font-semibold text-black"
                          >
                            <Download className="w-4 h-4" />
                            Download ProjectR-Setup.exe
                          </a>
                        ) : (
                          <div className="px-3 py-2 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 text-[11px] text-[#E5E5EA]">
                            Sync to GitHub once to auto-build <span className="font-mono text-[#F5F5F7]">ProjectR-Setup-Windows-x64.exe</span> on your Releases tab, then enter <span className="font-mono text-white">username/repo</span> above.
                          </div>
                        )}
                        <div className="flex items-center gap-2">
                          <a
                            href="/api/downloads/Install-ProjectR.bat"
                            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-xs font-medium text-[#F5F5F7]"
                          >
                            <Download className="w-3.5 h-3.5" />
                            1-Click Installer (.bat)
                          </a>
                          <a
                            href="/api/downloads/ProjectR.toml"
                            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-xs font-medium text-[#F5F5F7]"
                          >
                            Config
                          </a>
                        </div>
                      </div>
                    </div>

                    {/* Mac Card */}
                    <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 flex flex-col justify-between gap-4">
                      <div className="space-y-2">
                        <div className="text-xs font-mono uppercase tracking-wider text-[#8E8E93]">
                          Apple M1–M6+ &amp; Intel
                        </div>
                        <h2 className="text-lg font-semibold text-white">macOS Universal</h2>
                        <p className="text-xs text-[#8E8E93] leading-relaxed">
                          Extract the download and double-click <span className="font-mono text-[#F5F5F7]">Install-ProjectR.command</span>. It unlocks the app automatically and puts Project R in Applications.
                        </p>
                      </div>
                      <div className="space-y-2">
                        {validSlug ? (
                          <a
                            href={releaseUrl('ProjectR-macOS-Universal.tar.gz')}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-zinc-200 text-xs font-semibold text-black"
                          >
                            <Download className="w-4 h-4" />
                            Download for Mac
                          </a>
                        ) : (
                          <div className="px-3 py-2 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 text-[11px] text-[#E5E5EA]">
                            Auto-built as <span className="font-mono text-[#F5F5F7]">ProjectR-macOS-Universal.tar.gz</span> on GitHub Releases.
                          </div>
                        )}
                        <a
                          href="/api/downloads/Install-ProjectR.command"
                          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-xs font-medium text-[#F5F5F7]"
                        >
                          <Download className="w-3.5 h-3.5" />
                          1-Click Mac Installer (.command)
                        </a>
                      </div>
                    </div>

                    {/* Linux & Steam Deck Card */}
                    <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 flex flex-col justify-between gap-4">
                      <div className="space-y-2">
                        <div className="text-xs font-mono uppercase tracking-wider text-[#8E8E93]">
                          Linux &amp; SteamOS
                        </div>
                        <h2 className="text-lg font-semibold text-white">Linux &amp; Steam Deck</h2>
                        <p className="text-xs text-[#8E8E93] leading-relaxed">
                          For Ubuntu, Fedora, Arch, Bazzite, and Steam Deck. Run <span className="font-mono text-[#F5F5F7]">install-projectr.sh</span> once to add Project R to your app menu and launch it.
                        </p>
                      </div>
                      <div className="space-y-2">
                        {validSlug ? (
                          <a
                            href={releaseUrl('ProjectR-Linux-x64.tar.gz')}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-zinc-200 text-xs font-semibold text-black"
                          >
                            <Download className="w-4 h-4" />
                            Download for Linux / Steam Deck
                          </a>
                        ) : (
                          <div className="px-3 py-2 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 text-[11px] text-[#E5E5EA]">
                            Auto-built as <span className="font-mono text-[#F5F5F7]">ProjectR-Linux-x64.tar.gz</span> on GitHub Releases.
                          </div>
                        )}
                        <a
                          href="/api/downloads/install-projectr.sh"
                          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-xs font-medium text-[#F5F5F7]"
                        >
                          <Download className="w-3.5 h-3.5" />
                          1-Click Linux Installer (.sh)
                        </a>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Quick Info Strip for Consoles & No-Launch Locker */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 flex items-start justify-between gap-4">
                  <div className="space-y-1">
                    <h3 className="text-sm font-semibold text-white">Xbox Dev Mode &amp; Jailbroken PS5</h3>
                    <p className="text-xs text-[#8E8E93]">
                      Install Project R on your PC/Mac/Linux first, then open Hardware &amp; Tutorials for the copy-paste config and PS5 Itemzflow loose-folder fix (no <span className="font-mono text-[#F5F5F7]">.pkg</span> needed).
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveView('devices')}
                    className="shrink-0 px-3 py-1.5 rounded-xl border border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-xs font-medium text-[#F5F5F7] whitespace-nowrap"
                  >
                    Open Guide
                  </button>
                </div>

                <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 flex items-start justify-between gap-4">
                  <div className="space-y-1">
                    <h3 className="text-sm font-semibold text-white">Edit Locker &amp; Stats Without Installing</h3>
                    <p className="text-xs text-[#8E8E93]">
                      Customize skins, V-Bucks, career stats, seasons, and the Item Shop right inside this site or using Discord commands while the game is closed.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveView('locker-stats')}
                    className="shrink-0 px-3 py-1.5 rounded-xl bg-white hover:bg-zinc-200 text-xs font-semibold text-black whitespace-nowrap"
                  >
                    Open Locker
                  </button>
                </div>
              </div>
            </section>
          ) : activeView === 'locker-stats' ? (
            <section className="space-y-4 apple-fade-enter">
              <div className="rounded-2xl bg-[#1C1C1E] border border-white/[0.08] p-4 sm:p-5 space-y-3.5 shadow-[0_2px_12px_rgba(0,0,0,0.24)]">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="min-w-0">
                    <h1 className="text-[22px] sm:text-[26px] font-bold tracking-[-0.025em] text-[#F5F5F7] truncate">
                      {vault?.displayName || 'ProjectRPlayer'}
                    </h1>
                    <p className="mt-0.5 text-[13px] text-[#8E8E93] tabular-nums">
                      Locker · Level {vault?.battlePassLevel ?? 200} · STW PL {vault?.stwPowerLevel ?? 145} · {(vault?.vbucks ?? 13500).toLocaleString()} V-Bucks
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadVault()}
                    className="h-9 px-3.5 rounded-xl bg-[#2C2C2E] hover:bg-[#3A3A3C] text-[13px] font-medium text-[#F5F5F7] inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Sync
                  </button>
                </div>

                {/* Quick Actions Bar — Unlock All + STW is the only unlock option */}
                <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-white/[0.07]">
                  <button
                    type="button"
                    disabled={vaultBusy}
                    onClick={() =>
                      void mutateVault(
                        '/api/vault/unlock-all-stw',
                        {},
                        'Unlock All + STW applied: official released Fortnite items from your locker + STW maxed (PL 145, strictly 1 of each item).',
                      )
                    }
                    className="h-8 px-3.5 rounded-xl bg-[#0A84FF] hover:bg-[#2E96FF] disabled:opacity-50 text-[12px] font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Zap className="w-3.5 h-3.5" />
                    Unlock All + STW
                  </button>
                </div>
              </div>

              <AppleSegmentedControl<'checker' | 'vault' | 'vbucks' | 'shop' | 'sprites'>
                value={lockerSubTab}
                onChange={setLockerSubTab}
                options={[
                  { id: 'checker', label: 'Checker' },
                  { id: 'vault', label: 'Vault' },
                  { id: 'vbucks', label: 'V-Bucks' },
                  { id: 'shop', label: 'Shop' },
                  { id: 'sprites', label: 'Sprites' },
                ]}
              />

              {lockerSubTab === 'checker' ? (
                <LockerCheckerPanel
                  refreshKey={`${vault?.progressionMode}-${vault?.stwPowerLevel}-${vault?.battlePassLevel}-${vault?.vbucks}-${vault?.grantedItems?.length ?? 0}`}
                />
              ) : null}

              {lockerSubTab === 'vbucks' ? (
              <div className="space-y-5 apple-fade-enter">
                <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-4">
                  <div>
                    <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                      <Coins className="w-4 h-4 text-white" />
                      V-Bucks Tab — Free V-Bucks, Money Packs &amp; Crew
                    </h3>
                    <p className="text-xs text-[#8E8E93] mt-1">
                      Every pack is free. Original prices are shown for reference only. Buying adds V-Bucks, cosmetics and Battle Pass levels so you can get items and pass tiers right away.
                    </p>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    <div className="rounded-xl border border-white/[0.08] bg-[#2C2C2E]/55 p-3">
                      <div className="text-[11px] text-[#8E8E93]">V-Bucks Balance</div>
                      <div className="text-xl font-semibold font-mono tabular-nums text-[#F5F5F7]">
                        {(vault?.vbucks ?? 0).toLocaleString()}
                      </div>
                    </div>
                    <div className="rounded-xl border border-white/[0.08] bg-[#2C2C2E]/55 p-3">
                      <div className="text-[11px] text-[#8E8E93]">Battle Pass Level</div>
                      <div className="text-xl font-semibold font-mono tabular-nums text-[#F5F5F7]">
                        {vault?.battlePassLevel ?? 1}
                      </div>
                    </div>
                    <div className="rounded-xl border border-white/[0.08] bg-[#2C2C2E]/55 p-3">
                      <div className="text-[11px] text-[#8E8E93]">Battle Pass Premium</div>
                      <div className="text-lg font-semibold text-[#F5F5F7]">Crew unlocks all</div>
                    </div>
                  </div>
                  <p className="text-[11px] text-[#8E8E93]">
                    Use Battle Pass tier skips in Lobby Tabs to spend V-Bucks on levels.
                  </p>
                </div>

                {(['V-Bucks', 'Packs', 'Crew'] as const).map((section) => (
                  <div key={section} className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-4">
                    <div>
                      <h3 className="text-sm font-semibold text-white">
                        {section === 'V-Bucks' ? 'V-Bucks Packs' : section === 'Packs' ? 'Money Packs' : 'Fortnite Crew'}
                      </h3>
                      <p className="text-xs text-[#8E8E93] mt-0.5">
                        {section === 'V-Bucks'
                          ? 'Free V-Bucks packs. Original store price is kept, but buying costs nothing.'
                          : section === 'Packs'
                            ? 'Starter, Level Up and Quest packs. Original price stays visible; buying is free.'
                            : 'Free Fortnite Crew: V-Bucks, Crew Pack items and every Battle Pass premium.'}
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                      {VAULT_PACKS.filter((pack) => pack.section === section).map((pack) => (
                        <div
                          key={pack.id}
                          className="p-3 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/55 flex flex-col justify-between gap-2.5"
                        >
                          <div>
                            <div className="flex items-center justify-between gap-2">
                              <div className="text-[11px] font-medium text-[#8E8E93]">{section}</div>
                              <span className="rounded-lg px-2 py-0.5 text-[10px] font-semibold bg-[#30D158]/15 text-[#30D158]">
                                FREE
                              </span>
                            </div>
                            <div className="text-sm font-semibold text-[#F5F5F7] mt-0.5">{pack.title}</div>
                            <div className="text-xs text-[#8E8E93] mt-0.5">{pack.description}</div>
                          </div>
                          <div className="flex items-center justify-between gap-2 pt-1">
                            <span className="text-xs font-mono tabular-nums text-[#8E8E93] line-through">
                              {pack.priceLabel}
                            </span>
                            <button
                              type="button"
                              disabled={vaultBusy}
                              onClick={() =>
                                void mutateVault(
                                  '/api/vault/packs/buy',
                                  { packId: pack.id },
                                  `Claimed ${pack.title} for free.`,
                                )
                              }
                              className="px-2.5 py-1 rounded text-xs font-semibold bg-white hover:bg-zinc-200 disabled:opacity-50 text-black"
                            >
                              Buy Free
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              ) : null}

              {lockerSubTab === 'vault' ? (
              <div className="space-y-5 apple-fade-enter">
              {/* Account Header & Mode Bar */}
              <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="text-[17px] font-semibold text-[#F5F5F7]">
                      Vault &amp; Career Stats
                    </h2>
                    <span className="text-xs font-mono text-white">
                      {gatewayStatus?.connected
                        ? `Bot Online (@${gatewayStatus.botTag || 'ProjectR-Bot'})`
                        : 'Portal Vault Ready'}
                    </span>
                  </div>
                  <p className="text-xs text-[#8E8E93]">
                    Modify Cosmetics, V-Bucks, Career Stats, Seasons, and Item Shop directly here or with Discord slash commands without launching Fortnite.
                    {vault?.lastModifiedBy ? (
                      <span className="text-[#E5E5EA]"> Last synced by {vault.lastModifiedBy}.</span>
                    ) : null}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  <select
                    aria-label="Active Season Version"
                    value={vault?.buildVersion || '44.10'}
                    disabled={vaultBusy}
                    onChange={(e) =>
                      void mutateVault(
                        '/api/vault/season',
                        { buildVersion: e.target.value },
                        `Switched active season to ${e.target.value.toUpperCase().startsWith('OT') ? e.target.value : `v${e.target.value}`}.`,
                      )
                    }
                    className="px-2.5 py-1.5 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 text-xs font-mono text-white focus:outline-none focus:border-white"
                  >
                    {SEASON_OPTIONS.map((s) => (
                      <option key={s.version} value={s.version}>
                        {s.label}
                      </option>
                    ))}
                  </select>

                  <span className="px-3 py-1.5 rounded-xl bg-[#0A84FF]/15 border border-[#0A84FF]/30 text-xs font-medium text-[#64D2FF]">
                    Unlock All + STW
                  </span>

                  <button
                    type="button"
                    onClick={() => void loadVault()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-xs font-medium text-[#F5F5F7]"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Sync with Bot
                  </button>

                  <button
                    type="button"
                    disabled={fnggExportBusy}
                    onClick={() => void handleExportToFortniteGg()}
                    title="Open a shareable Fortnite.gg locker link with your Founder milestone stats"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-emerald-500/50 bg-emerald-500/10 hover:bg-emerald-500/20 disabled:opacity-50 text-xs font-medium text-emerald-200"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    {fnggExportBusy ? 'Building Link…' : 'Export to Fortnite.gg'}
                  </button>
                </div>
              </div>

              {/* V-Bucks, Career Stats & Progressive Skins */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                {/* V-Bucks & Economy */}
                <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                      <Coins className="w-4 h-4 text-white" />
                      V-Bucks &amp; Economy
                    </h3>
                    <span className="text-xs font-mono text-[#8E8E93]">
                      Refunds: {vault?.returnTickets ?? 3}/3
                    </span>
                  </div>

                  <div>
                    <div className="text-2xl font-semibold font-mono tabular-nums text-[#F5F5F7]">
                      {(vault?.vbucks ?? 1_000_000).toLocaleString()} V-Bucks
                    </div>
                    <div className="text-xs text-[#8E8E93] mt-1">
                      Target Device: <span className="font-mono text-[#F5F5F7]">{vault?.targetDevice || 'windows_desktop'}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      max={1000000}
                      value={vbucksInput}
                      onChange={(e) => setVbucksInput(e.target.value)}
                      aria-label="V-Bucks Amount"
                      className="flex-1 min-w-0 px-2.5 py-1.5 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 text-xs font-mono tabular-nums text-white focus:outline-none focus:border-white"
                    />
                    <button
                      type="button"
                      disabled={vaultBusy}
                      onClick={() =>
                        void mutateVault(
                          '/api/vault/vbucks',
                          { amount: Number(vbucksInput) },
                          `Set V-Bucks balance to ${Number(vbucksInput || 0).toLocaleString()}.`,
                        )
                      }
                      className="px-3 py-1.5 rounded-xl bg-white hover:bg-zinc-200 text-xs font-semibold text-black"
                    >
                      Set
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={vaultBusy}
                      onClick={() => {
                        const next = Math.min(1_000_000, (vault?.vbucks ?? 0) + 5000);
                        void mutateVault('/api/vault/vbucks', { amount: next }, `Added 5,000 V-Bucks.`);
                      }}
                      className="px-2.5 py-1 rounded border border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-xs text-[#F5F5F7]"
                    >
                      +5,000
                    </button>
                    <button
                      type="button"
                      disabled={vaultBusy}
                      onClick={() =>
                        void mutateVault('/api/vault/vbucks', { amount: 100000 }, 'Set V-Bucks balance to 100,000.')
                      }
                      className="px-2.5 py-1 rounded border border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-xs text-[#F5F5F7]"
                    >
                      100,000
                    </button>
                    <button
                      type="button"
                      disabled={vaultBusy}
                      onClick={() =>
                        void mutateVault('/api/vault/vbucks', { amount: 13500 }, 'Reset V-Bucks balance to 13,500.')
                      }
                      className="px-2.5 py-1 rounded border border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-xs text-[#F5F5F7]"
                    >
                      13,500
                    </button>
                  </div>
                </div>

                {/* Career Stats & Battle Pass */}
                <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                      <Trophy className="w-4 h-4 text-white" />
                      Career Stats &amp; Battle Pass
                    </h3>
                    <span className="text-xs font-mono text-[#8E8E93]">
                      {(vault?.xp ?? 80_000_000).toLocaleString()} XP
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <label className="space-y-1">
                      <span className="text-[#8E8E93] block">Victory Royales</span>
                      <input
                        type="number"
                        min={0}
                        max={100000}
                        value={winsInput}
                        onChange={(e) => setWinsInput(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded border border-white/[0.08] bg-[#2C2C2E]/60 font-mono tabular-nums text-white"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[#8E8E93] block">Eliminations</span>
                      <input
                        type="number"
                        min={0}
                        max={1000000}
                        value={elimsInput}
                        onChange={(e) => setElimsInput(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded border border-white/[0.08] bg-[#2C2C2E]/60 font-mono tabular-nums text-white"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[#8E8E93] block">Matches Played</span>
                      <input
                        type="number"
                        min={0}
                        max={1000000}
                        value={matchesInput}
                        onChange={(e) => setMatchesInput(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded border border-white/[0.08] bg-[#2C2C2E]/60 font-mono tabular-nums text-white"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[#8E8E93] block">Battle Pass Level</span>
                      <input
                        type="number"
                        min={1}
                        max={1000}
                        value={bpLevelInput}
                        onChange={(e) => setBpLevelInput(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded border border-white/[0.08] bg-[#2C2C2E]/60 font-mono tabular-nums text-white"
                      />
                    </label>
                  </div>

                  {/* Chapter 6–8 Sprites Stats & API Category Summary */}
                  <div className="rounded-xl border border-white/[0.08] bg-[#2C2C2E]/55 p-3 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[#E5E5EA] font-medium">Ch6–8 Sprites Mastery</span>
                      <span
                        className={`font-mono text-[11px] px-2 py-0.5 rounded border ${
                          spriteSummary.unlockAllActive
                            ? 'border-[#30D158]/25 bg-[#30D158]/15 text-[#30D158]'
                            : 'border-white/[0.12] bg-[#2C2C2E] text-[#F5F5F7]'
                        }`}
                      >
                        {spriteSummary.unlockAllActive
                          ? `ALL FULLY MASTERED (${spriteSummary.fullyMastered}/${spriteSummary.total})`
                          : `${spriteSummary.collected}/${spriteSummary.total} Collected • ${spriteSummary.fullyMastered}/${spriteSummary.total} Mastered`}
                      </span>
                    </div>
                    {vaultCacheStats?.byCategory && (
                      <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 pt-1 border-t border-white/[0.08]/80 text-[10px] font-mono text-[#8E8E93]">
                        <span>Outfits: {vaultCacheStats.byCategory.outfits.toLocaleString()}</span>
                        <span>Back: {vaultCacheStats.byCategory.backBlings.toLocaleString()}</span>
                        <span>Pickaxes: {vaultCacheStats.byCategory.pickaxes.toLocaleString()}</span>
                        <span>Gliders: {vaultCacheStats.byCategory.gliders.toLocaleString()}</span>
                        <span>Emotes: {vaultCacheStats.byCategory.emotes.toLocaleString()}</span>
                        <span>Wraps: {vaultCacheStats.byCategory.wraps.toLocaleString()}</span>
                        <span>Kicks: {vaultCacheStats.byCategory.kicks.toLocaleString()}</span>
                        <span>Sidekicks: {vaultCacheStats.byCategory.sidekicks.toLocaleString()}</span>
                        <span>Vehicles: {vaultCacheStats.byCategory.vehicles.toLocaleString()}</span>
                        <span>Instr: {vaultCacheStats.byCategory.instruments.toLocaleString()}</span>
                        <span>Tracks: {vaultCacheStats.byCategory.jamTracks.toLocaleString()}</span>
                        <span>LEGO: {vaultCacheStats.byCategory.lego.toLocaleString()}</span>
                        <span>FallGuys: {vaultCacheStats.byCategory.fallGuys.toLocaleString()}</span>
                        <span>Sprites: {vaultCacheStats.byCategory.sprites.toLocaleString()}</span>
                        <span>Extras: {vaultCacheStats.byCategory.extras.toLocaleString()}</span>
                        <span className="text-[#F5F5F7]">OG/Excl: {vaultCacheStats.byCategory.exclusives.toLocaleString()}</span>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-2 border-t border-white/[0.08]">
                    <button
                      type="button"
                      disabled={vaultBusy}
                      onClick={() =>
                        void mutateVault(
                          '/api/vault/stats',
                          {
                            wins: Number(winsInput),
                            eliminations: Number(elimsInput),
                            matchesPlayed: Number(matchesInput),
                            battlePassLevel: Number(bpLevelInput),
                            stwPowerLevel: Number(stwPlInput),
                          },
                          'Saved Career Stats & Battle Pass Level.',
                        )
                      }
                      className="flex-1 px-3 py-2 rounded-xl bg-white hover:bg-zinc-200 text-xs font-semibold text-black"
                    >
                      Save Stats
                    </button>
                    <button
                      type="button"
                      disabled={vaultBusy}
                      onClick={() => {
                        const next = Math.min(1000, (vault?.battlePassLevel ?? 1) + 1);
                        setBpLevelInput(String(next));
                        void mutateVault('/api/vault/stats', { battlePassLevel: next }, `Purchased Battle Pass Level +1 (Level ${next}).`);
                      }}
                      className="px-3 py-2 rounded-xl border border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-xs font-semibold text-[#F5F5F7]"
                    >
                      +1 BP Lvl (950 V)
                    </button>
                    <button
                      type="button"
                      disabled={vaultBusy}
                      onClick={() => {
                        const next = Math.min(1000, (vault?.battlePassLevel ?? 1) + 10);
                        setBpLevelInput(String(next));
                        void mutateVault('/api/vault/stats', { battlePassLevel: next }, `Purchased Battle Pass Bundles +10 (Level ${next}).`);
                      }}
                      className="px-3 py-2 rounded-xl border border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-xs font-semibold text-[#F5F5F7]"
                    >
                      +10 Levels
                    </button>
                    <button
                      type="button"
                      disabled={vaultBusy}
                      onClick={() => {
                        setBpLevelInput('1000');
                        void mutateVault('/api/vault/stats', { battlePassLevel: 1000 }, 'Maxed Battle Pass Level to 1000 (80M XP).');
                      }}
                      className="px-3 py-2 rounded-xl bg-white hover:bg-zinc-200 text-xs font-semibold text-black"
                    >
                      Max BP (1000)
                    </button>
                  </div>
                </div>

                {/* Progressive Styles */}
                <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-white">Progressive Skin Levels</h3>
                    <span className="text-xs font-mono text-[#8E8E93]">
                      {unlockAllActive && unlockAllOwnedIds.length > 0
                        ? `${unlockAllOwnedIds.length.toLocaleString()} Locker Items Unlocked`
                        : `${vault?.grantedItems.length ?? 0} Featured Items`}
                    </span>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#F5F5F7] font-medium">Solid Gold Peely</span>
                      <span className="font-mono tabular-nums text-[#F5F5F7]">
                        {vault?.solidGoldPeelyPercent ?? 100}% (Lvl{' '}
                        {Math.trunc(((vault?.solidGoldPeelyPercent ?? 100) * 350) / 100)}/350)
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={vault?.solidGoldPeelyPercent ?? 100}
                      onChange={(e) => {
                        const pct = Number(e.target.value);
                        setVault((prev) => (prev ? { ...prev, solidGoldPeelyPercent: pct } : prev));
                      }}
                      onMouseUp={(e) =>
                        void mutateVault('/api/vault/progressive', {
                          solidGoldPeelyPercent: Number((e.target as HTMLInputElement).value),
                        })
                      }
                      onTouchEnd={(e) =>
                        void mutateVault('/api/vault/progressive', {
                          solidGoldPeelyPercent: Number((e.target as HTMLInputElement).value),
                        })
                      }
                      onKeyUp={(e) =>
                        void mutateVault('/api/vault/progressive', {
                          solidGoldPeelyPercent: Number((e.target as HTMLInputElement).value),
                        })
                      }
                      className="w-full accent-white"
                    />
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#F5F5F7] font-medium">Scratched 8-Ball Corruption</span>
                      <span className="font-mono tabular-nums text-[#F5F5F7]">
                        {vault?.scratched8BallPercent ?? 100}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={vault?.scratched8BallPercent ?? 100}
                      onChange={(e) => {
                        const pct = Number(e.target.value);
                        setVault((prev) => (prev ? { ...prev, scratched8BallPercent: pct } : prev));
                      }}
                      onMouseUp={(e) =>
                        void mutateVault('/api/vault/progressive', {
                          scratched8BallPercent: Number((e.target as HTMLInputElement).value),
                        })
                      }
                      onTouchEnd={(e) =>
                        void mutateVault('/api/vault/progressive', {
                          scratched8BallPercent: Number((e.target as HTMLInputElement).value),
                        })
                      }
                      onKeyUp={(e) =>
                        void mutateVault('/api/vault/progressive', {
                          scratched8BallPercent: Number((e.target as HTMLInputElement).value),
                        })
                      }
                      className="w-full accent-white"
                    />
                  </div>

                  <div className="text-[11px] text-[#8E8E93] pt-1">
                    Or run <span className="font-mono text-[#F5F5F7]">/peely</span> or{' '}
                    <span className="font-mono text-[#F5F5F7]">/stats</span> in Discord to adjust live.
                  </div>
                </div>
              </div>
              </div>
              ) : null}

              {lockerSubTab === 'sprites' ? (
              /* Chapter 6–8 Sprites Collection & Mastery Tracker */
              <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl overflow-hidden apple-fade-enter">
                <div className="px-5 py-4 border-b border-white/[0.08] space-y-3">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-white">Chapter 6–8 Sprites Tracker</h3>
                        <span className="px-2 py-0.5 rounded-lg bg-[#30D158]/15 text-[11px] font-medium tabular-nums text-[#30D158]">
                          {spriteSummary.collected}/{spriteSummary.total} Collected • {spriteSummary.fullyMastered}/{spriteSummary.total} Mastered
                        </span>
                      </div>
                      <p className="text-xs text-[#8E8E93] mt-0.5">
                        {spriteSummary.unlockAllActive
                          ? 'Unlock All is enabled — every Chapter 6–8 Sprite is automatically Fully Mastered across your Locker & Stats.'
                          : 'Progression Mode — mark each Chapter 6–8 Sprite as Uncollected, Collected, or Fully Mastered, or equip one directly.'}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {!spriteSummary.unlockAllActive && (
                        <>
                          <button
                            type="button"
                            disabled={vaultBusy}
                            onClick={() =>
                              void mutateVault(
                                '/api/vault/sprites',
                                { all: true, status: 'collected' },
                                'Marked all Chapter 6–8 Sprites as Collected.',
                              )
                            }
                            className="px-2.5 py-1.5 rounded border border-white/[0.12] bg-[#2C2C2E] hover:bg-[#3A3A3C] text-xs font-medium text-[#F5F5F7]"
                          >
                            Collect All
                          </button>
                          <button
                            type="button"
                            disabled={vaultBusy}
                            onClick={() =>
                              void mutateVault(
                                '/api/vault/sprites',
                                { all: true, status: 'fully_mastered' },
                                'Marked all Chapter 6–8 Sprites as Fully Mastered.',
                              )
                            }
                            className="px-3 py-1.5 rounded-xl bg-[#30D158]/15 hover:bg-[#30D158]/25 text-xs font-semibold text-[#30D158]"
                          >
                            Master All
                          </button>
                          <button
                            type="button"
                            disabled={vaultBusy}
                            onClick={() =>
                              void mutateVault(
                                '/api/vault/sprites',
                                { all: true, status: 'uncollected' },
                                'Reset all Chapter 6–8 Sprites to Uncollected.',
                              )
                            }
                            className="px-2.5 py-1.5 rounded border border-white/[0.08] bg-[#2C2C2E]/60 hover:bg-[#2C2C2E] text-xs text-[#8E8E93]"
                          >
                            Reset
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(['all', 'Ch6', 'Ch7', 'Ch8'] as const).map((ch) => (
                        <button
                          key={ch}
                          type="button"
                          onClick={() => setSpriteChapterFilter(ch)}
                          className={`px-2.5 py-1 rounded text-xs font-medium border ${
                            spriteChapterFilter === ch
                              ? 'border-white bg-white text-black font-semibold'
                              : 'border-white/[0.08] bg-[#2C2C2E]/60 text-[#E5E5EA] hover:border-white/[0.12]'
                          }`}
                        >
                          {ch === 'all' ? 'All Ch6–8' : ch}
                        </button>
                      ))}
                      <select
                        value={spriteStatusFilter}
                        onChange={(e) => setSpriteStatusFilter(e.target.value as 'all' | SpriteMasteryStatus)}
                        aria-label="Filter sprites by mastery status"
                        className="px-2.5 py-1 rounded border border-white/[0.08] bg-[#2C2C2E]/60 text-xs text-[#F5F5F7] focus:outline-none focus:border-white"
                      >
                        <option value="all">All Statuses</option>
                        <option value="fully_mastered">Fully Mastered</option>
                        <option value="collected">Collected</option>
                        <option value="uncollected">Uncollected</option>
                      </select>
                    </div>

                    <div className="relative w-full md:w-64">
                      <Search className="w-3.5 h-3.5 text-[#636366] absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={spriteSearch}
                        onChange={(e) => setSpriteSearch(e.target.value)}
                        placeholder="Search Sprites or abilities..."
                        className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 text-xs text-white placeholder:text-[#636366] focus:outline-none focus:border-white"
                      />
                    </div>
                  </div>
                </div>

                <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 max-h-[540px] overflow-y-auto">
                  {filteredSprites.length === 0 ? (
                    <div className="col-span-full py-8 text-center text-xs text-[#8E8E93]">
                      No Chapter 6–8 Sprites match your filter.
                    </div>
                  ) : (
                    filteredSprites.map((sprite) => {
                      const isEquippedSprite = vault?.equipped.sprite === sprite.id;
                      return (
                        <div
                          key={sprite.id}
                          className="rounded-2xl border border-white/[0.08] bg-[#2C2C2E]/55 p-3 flex flex-col justify-between gap-2.5"
                        >
                          <div className="flex items-start gap-3">
                            <div className="w-14 h-14 shrink-0 rounded-xl border border-white/[0.08] bg-gradient-to-br from-zinc-900 to-black flex items-center justify-center overflow-hidden p-1">
                              <img
                                src={sprite.iconUrl}
                                alt={sprite.name}
                                loading="lazy"
                                className="w-full h-full object-contain"
                              />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-xs font-semibold text-white truncate">{sprite.name}</span>
                                {sprite.exclusive && (
                                  <span
                                    title={sprite.ogReason || 'Exclusive / Limited Event Sprite'}
                                    className="px-1.5 py-0.5 rounded bg-[#2C2C2E] border border-white/[0.1] text-[9px] font-mono uppercase text-[#F5F5F7]"
                                  >
                                    {sprite.ogReason || 'Exclusive'}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] font-mono text-[#8E8E93] mt-0.5">
                                {sprite.seasonLabel} • {sprite.rarity}
                              </div>
                              <p className="text-[11px] text-[#E5E5EA] mt-1 line-clamp-2" title={sprite.ability}>
                                {sprite.ability}
                              </p>
                              {sprite.variants.length > 0 && (
                                <div className="flex flex-wrap gap-1 mt-1.5">
                                  {sprite.variants.slice(0, 3).map((v) => (
                                    <span
                                      key={v}
                                      className="px-1.5 py-0.5 rounded bg-[#2C2C2E] border border-white/[0.08] text-[10px] text-[#E5E5EA]"
                                    >
                                      {v}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-1.5 pt-2 border-t border-white/[0.08]/80">
                            <button
                              type="button"
                              disabled={vaultBusy || isEquippedSprite}
                              onClick={() =>
                                void mutateVault(
                                  '/api/vault/equip',
                                  { slot: 'sprite', templateId: sprite.id },
                                  `Equipped ${sprite.name} to Sprite slot.`,
                                )
                              }
                              className={`px-2 py-1 rounded text-[11px] font-medium ${
                                isEquippedSprite
                                  ? 'bg-white/15 border border-white/30 text-white'
                                  : 'border border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-[#F5F5F7]'
                              }`}
                            >
                              {isEquippedSprite ? 'Equipped' : 'Equip'}
                            </button>

                            {spriteSummary.unlockAllActive ? (
                              <span className="px-2 py-1 rounded-lg bg-[#30D158]/15 text-[10px] font-semibold text-[#30D158]">
                                Mastered
                              </span>
                            ) : (
                              <div className="inline-flex rounded border border-white/[0.08] overflow-hidden text-[10px]">
                                {(
                                  [
                                    { key: 'uncollected', label: 'None' },
                                    { key: 'collected', label: 'Collected' },
                                    { key: 'fully_mastered', label: 'Mastered' },
                                  ] as const
                                ).map((opt) => (
                                  <button
                                    key={opt.key}
                                    type="button"
                                    disabled={vaultBusy}
                                    onClick={() =>
                                      void mutateVault(
                                        '/api/vault/sprites',
                                        { spriteId: sprite.id, status: opt.key },
                                        `Updated ${sprite.name} → ${opt.label}.`,
                                      )
                                    }
                                    className={`px-2 py-1 font-medium ${
                                      sprite.status === opt.key
                                        ? opt.key === 'fully_mastered'
                                          ? 'bg-[#30D158] text-black font-semibold'
                                          : opt.key === 'collected'
                                            ? 'bg-[#0A84FF] text-white font-semibold'
                                            : 'bg-[#3A3A3C] text-[#F5F5F7]'
                                        : 'bg-[#2C2C2E]/60 text-[#8E8E93] hover:bg-[#2C2C2E]'
                                    }`}
                                  >
                                    {opt.label}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
              ) : null}

              {lockerSubTab === 'vault' ? (
              /* Active Equipped Loadout + Locker Inventory */
              <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl overflow-hidden apple-fade-enter">
                <div className="px-5 py-4 border-b border-white/[0.08] space-y-4">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div>
                      <h3 className="text-base font-semibold text-white">Active Loadout &amp; Locker Inventory</h3>
                      <p className="text-xs text-[#8E8E93] mt-0.5">
                        {unlockAllActive
                          ? unlockAllOwnedIds.length > 0
                            ? `Unlock All + STW is active: ${unlockAllOwnedIds.length.toLocaleString()} official released items from your locker are unlocked (unreleased/TBD items excluded). You can still grant items that are not in your locker.`
                            : 'Unlock All + STW is active: official released items from your locker are unlocked (unreleased/TBD items excluded).'
                          : 'Grant new cosmetics by Template ID, equip them into your active preset, or revoke items anytime.'}
                      </p>
                    </div>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const trimmed = grantTemplateInput.trim();
                        if (!trimmed) return;
                        if (isCosmeticOwned(ownedTemplateIds, trimmed)) {
                          setErrorMsg(
                            unlockAllActive
                              ? 'Unlock All + STW is active — this item is already unlocked from your locker. Duplicate cosmetics cannot be granted.'
                              : `You already own ${trimmed} — duplicate cosmetics cannot be granted.`,
                          );
                          return;
                        }
                        void mutateVault(
                          '/api/vault/grant',
                          { templateId: trimmed },
                          `Granted ${trimmed} to Locker.`,
                        ).then((ok) => {
                          if (ok) setGrantTemplateInput('');
                        });
                      }}
                      className="flex items-center gap-2 w-full md:w-auto"
                    >
                      <input
                        type="text"
                        value={grantTemplateInput}
                        onChange={(e) => setGrantTemplateInput(e.target.value)}
                        placeholder="AthenaCharacter:CID_028_..."
                        className="flex-1 md:w-72 px-3 py-1.5 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 text-xs font-mono text-white placeholder:text-zinc-600 focus:outline-none focus:border-white"
                      />
                      {(() => {
                        const inputOwned =
                          grantTemplateInput.trim().length > 0 &&
                          isCosmeticOwned(ownedTemplateIds, grantTemplateInput.trim());
                        const disabled =
                          vaultBusy ||
                          !grantTemplateInput.trim() ||
                          inputOwned;
                        return (
                          <button
                            type="submit"
                            disabled={disabled}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap ${
                              inputOwned
                                ? 'bg-[#30D158]/15 text-[#30D158] cursor-not-allowed'
                                : 'bg-[#0A84FF] hover:bg-[#2E96FF] disabled:opacity-50 text-white'
                            }`}
                          >
                            {inputOwned ? (
                              <>
                                <Check className="w-3.5 h-3.5" />
                                Already Owned
                              </>
                            ) : (
                              <>
                                <Plus className="w-3.5 h-3.5" />
                                Grant Item
                              </>
                            )}
                          </button>
                        );
                      })()}
                    </form>
                  </div>

                  {/* Custom & Curated Loadout Presets (Offline + Online Sync) */}
                  <div className="rounded-2xl border border-white/[0.08] bg-[#1C1C1E] p-4 space-y-4 shadow-[0_2px_10px_rgba(0,0,0,0.22)]">
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-[#0A84FF]" />
                        <span className="text-[14px] font-semibold text-[#F5F5F7]">
                          Locker Presets &amp; Sync
                        </span>
                        <span className="text-[12px] text-[#8E8E93]">
                          ({vault?.customPresets?.length || 0} custom · {(vault?.favoriteTemplateIds?.length || 0)} fav · {(vault?.archivedTemplateIds?.length || 0)} archived)
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <div className="inline-flex items-center gap-1 rounded-xl bg-[#2C2C2E]/70 border border-white/[0.08] p-1 text-[11px]">
                          <span className="px-2 text-[#8E8E93] whitespace-nowrap">Sync Scope:</span>
                          {(
                            [
                              { id: 'both', label: 'Offline + Online' },
                              { id: 'offline', label: 'Offline' },
                              { id: 'online', label: 'Online' },
                            ] as Array<{ id: SyncProfileScope; label: string }>
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setSyncScope(opt.id)}
                              className={`px-2 py-1 rounded-lg font-medium transition-colors whitespace-nowrap ${
                                syncScope === opt.id
                                  ? 'bg-[#0A84FF] text-white'
                                  : 'text-[#8E8E93] hover:text-[#F5F5F7]'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Make & Name Custom Preset */}
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const clean = newPresetName.trim();
                        if (!clean) return;
                        void mutateVault(
                          '/api/vault/presets/create',
                          {
                            name: clean,
                            scope: syncScope,
                            loadout: vault?.equipped || {},
                            isFavorite: newPresetFavorite,
                          },
                          `Saved custom preset "${clean}" (${syncScope === 'both' ? 'Offline + Online' : syncScope}).`,
                        ).then((ok) => {
                          if (ok) {
                            setNewPresetName('');
                            setNewPresetFavorite(false);
                          }
                        });
                      }}
                      className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/45 p-2.5"
                    >
                      <input
                        type="text"
                        value={newPresetName}
                        onChange={(e) => setNewPresetName(e.target.value)}
                        maxLength={64}
                        placeholder="Name new preset (saves current Outfit, Pickaxe, Kicks, Sidekick, Wrap…)..."
                        className="flex-1 h-9 px-3 rounded-lg border border-white/[0.08] bg-[#1C1C1E] text-xs text-white placeholder:text-[#636366] focus:outline-none focus:border-[#0A84FF]"
                      />
                      <button
                        type="button"
                        onClick={() => setNewPresetFavorite((v) => !v)}
                        title="Mark preset as favorite"
                        className={`h-9 px-3 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                          newPresetFavorite
                            ? 'bg-[#FF375F]/15 border-[#FF375F]/40 text-[#FF375F]'
                            : 'bg-[#1C1C1E] border-white/[0.08] text-[#8E8E93] hover:text-white'
                        }`}
                      >
                        <Heart className={`w-3.5 h-3.5 ${newPresetFavorite ? 'fill-[#FF375F]' : ''}`} />
                        Fav
                      </button>
                      <button
                        type="submit"
                        disabled={vaultBusy || !newPresetName.trim()}
                        className="h-9 px-4 rounded-lg bg-[#0A84FF] hover:bg-[#2E96FF] disabled:opacity-45 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Save Current Preset
                      </button>
                    </form>

                    {/* My Custom Presets List */}
                    {(vault?.customPresets?.length || 0) > 0 && (
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[12px] font-medium text-[#E5E5EA]">
                            My Custom Presets
                          </span>
                          <div className="inline-flex items-center gap-1 rounded-lg bg-[#2C2C2E]/60 p-0.5 text-[11px]">
                            {(
                              [
                                { id: 'all', label: 'Active' },
                                { id: 'favorites', label: 'Favorites' },
                                { id: 'archived', label: 'Archived' },
                              ] as Array<{ id: 'all' | 'favorites' | 'archived'; label: string }>
                            ).map((tab) => (
                              <button
                                key={tab.id}
                                type="button"
                                onClick={() => setPresetFilter(tab.id)}
                                className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                                  presetFilter === tab.id
                                    ? 'bg-white text-black'
                                    : 'text-[#8E8E93] hover:text-white'
                                }`}
                              >
                                {tab.label}
                              </button>
                            ))}
                          </div>
                        </div>

                        {filteredCustomPresets.length === 0 ? (
                          <div className="rounded-xl border border-dashed border-white/[0.1] px-4 py-4 text-center text-xs text-[#8E8E93]">
                            No custom presets match this filter.
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                            {filteredCustomPresets.map((preset) => {
                              const isActivePreset = vault?.activePresetId === preset.id;
                              const isRenaming = renamingPresetId === preset.id;
                              return (
                                <div
                                  key={preset.id}
                                  className={`p-3 rounded-xl border transition-all space-y-2 ${
                                    isActivePreset
                                      ? 'border-[#0A84FF]/60 bg-[#0A84FF]/10'
                                      : 'border-white/[0.08] bg-[#2C2C2E]/55'
                                  }`}
                                >
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0 flex-1">
                                      {isRenaming ? (
                                        <div className="flex items-center gap-1.5">
                                          <input
                                            type="text"
                                            value={renamingPresetText}
                                            onChange={(e) => setRenamingPresetText(e.target.value)}
                                            maxLength={64}
                                            className="flex-1 h-7 px-2 rounded bg-[#1C1C1E] border border-[#0A84FF] text-xs text-white focus:outline-none"
                                          />
                                          <button
                                            type="button"
                                            disabled={vaultBusy || !renamingPresetText.trim()}
                                            onClick={() => {
                                              const nextName = renamingPresetText.trim();
                                              if (!nextName) return;
                                              void mutateVault(
                                                '/api/vault/presets/update',
                                                { id: preset.id, name: nextName },
                                                `Renamed preset to "${nextName}".`,
                                              ).then((ok) => {
                                                if (ok) setRenamingPresetId(null);
                                              });
                                            }}
                                            className="px-2 h-7 rounded bg-[#0A84FF] text-white text-[11px] font-semibold"
                                          >
                                            Save
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setRenamingPresetId(null)}
                                            className="px-2 h-7 rounded bg-[#1C1C1E] text-[#8E8E93] text-[11px]"
                                          >
                                            Cancel
                                          </button>
                                        </div>
                                      ) : (
                                        <div className="flex items-center gap-2 flex-wrap">
                                          <span className="text-[13px] font-semibold text-[#F5F5F7] truncate">
                                            {preset.name}
                                          </span>
                                          <span className="px-1.5 py-0.5 rounded bg-[#1C1C1E] border border-white/[0.08] text-[10px] text-[#8E8E93]">
                                            {preset.scope === 'both' ? 'Offline + Online' : preset.scope}
                                          </span>
                                        </div>
                                      )}
                                      <div className="mt-1 text-[11px] text-[#8E8E93] truncate font-mono">
                                        {preset.loadout.character.split(':')[1] || preset.loadout.character} ·{' '}
                                        {preset.loadout.pickaxe.split(':')[1] || preset.loadout.pickaxe}
                                      </div>
                                    </div>

                                    <div className="flex items-center gap-1 shrink-0">
                                      <button
                                        type="button"
                                        disabled={vaultBusy}
                                        onClick={() =>
                                          void mutateVault(
                                            '/api/vault/preset/load',
                                            { presetId: preset.id },
                                            `Loaded custom preset "${preset.name}".`,
                                          )
                                        }
                                        className="px-2.5 py-1 rounded-lg bg-[#0A84FF] hover:bg-[#2E96FF] text-white text-[11px] font-semibold"
                                      >
                                        {isActivePreset ? 'Active' : 'Load'}
                                      </button>
                                    </div>
                                  </div>

                                  <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-white/[0.07]">
                                    <button
                                      type="button"
                                      disabled={vaultBusy}
                                      onClick={() => {
                                        setRenamingPresetId(preset.id);
                                        setRenamingPresetText(preset.name);
                                      }}
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#1C1C1E] hover:bg-[#2C2C2E] text-[11px] text-[#E5E5EA]"
                                    >
                                      <Pencil className="w-3 h-3" />
                                      Rename
                                    </button>
                                    <button
                                      type="button"
                                      disabled={vaultBusy}
                                      onClick={() =>
                                        void mutateVault(
                                          '/api/vault/presets/update',
                                          { id: preset.id, isFavorite: !preset.isFavorite },
                                          `${!preset.isFavorite ? 'Favorited' : 'Unfavorited'} preset "${preset.name}".`,
                                        )
                                      }
                                      className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] ${
                                        preset.isFavorite
                                          ? 'bg-[#FF375F]/15 text-[#FF375F]'
                                          : 'bg-[#1C1C1E] hover:bg-[#2C2C2E] text-[#E5E5EA]'
                                      }`}
                                    >
                                      <Heart className={`w-3 h-3 ${preset.isFavorite ? 'fill-[#FF375F]' : ''}`} />
                                      {preset.isFavorite ? 'Favorited' : 'Favorite'}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={vaultBusy}
                                      onClick={() =>
                                        void mutateVault(
                                          '/api/vault/presets/update',
                                          { id: preset.id, isArchived: !preset.isArchived },
                                          `${!preset.isArchived ? 'Archived' : 'Unarchived'} preset "${preset.name}".`,
                                        )
                                      }
                                      className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] ${
                                        preset.isArchived
                                          ? 'bg-[#0A84FF]/15 text-[#0A84FF]'
                                          : 'bg-[#1C1C1E] hover:bg-[#2C2C2E] text-[#E5E5EA]'
                                      }`}
                                    >
                                      <Archive className="w-3 h-3" />
                                      {preset.isArchived ? 'Unarchive' : 'Archive'}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={vaultBusy}
                                      onClick={() =>
                                        void mutateVault(
                                          '/api/vault/presets/update',
                                          { id: preset.id, useCurrentLoadout: true },
                                          `Updated "${preset.name}" with current loadout.`,
                                        )
                                      }
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#1C1C1E] hover:bg-[#2C2C2E] text-[11px] text-[#E5E5EA]"
                                    >
                                      <RefreshCw className="w-3 h-3" />
                                      Overwrite
                                    </button>
                                    <button
                                      type="button"
                                      disabled={vaultBusy}
                                      onClick={() =>
                                        void mutateVault(
                                          '/api/vault/presets/delete',
                                          { id: preset.id },
                                          `Deleted preset "${preset.name}".`,
                                        )
                                      }
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-red-950/30 hover:bg-red-900/40 text-[11px] text-red-200 ml-auto"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                      Delete
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {/* Preset 1 */}
                      <div
                        className={`p-3.5 rounded-xl border transition-all ${
                          vault?.equipped?.character === 'AthenaCharacter:CID_017_Athena_Commando_M'
                            ? 'border-[#0A84FF]/60 bg-[#0A84FF]/10'
                            : 'border-white/[0.07] bg-[#2C2C2E]/60 hover:border-white/[0.14]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-[13px] font-semibold text-[#F5F5F7]">Preset 1</span>
                              <span className="text-[12px] text-[#8E8E93]">
                                Classic Gold &amp; Cosmic
                              </span>
                            </div>
                            <p className="text-[12px] text-[#8E8E93] mt-1 line-clamp-2">
                              Aerial Assault Trooper (OG Black &amp; Gold), Galactic Disc, Raider&apos;s Revenge (OG), Aerial Assault One, Air Jordan 1 &apos;Black Toe&apos;, Afterparty wrap, Louis sidekick, Fin Mythic Sprite.
                            </p>
                          </div>
                          {vault?.equipped?.character === 'AthenaCharacter:CID_017_Athena_Commando_M' ? (
                            <span className="px-2.5 py-1 rounded-2xl bg-[#0A84FF] text-white text-[11px] font-semibold shrink-0 flex items-center gap-1">
                              <Check className="w-3 h-3" /> Active
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={vaultBusy}
                              onClick={() =>
                                void mutateVault(
                                  '/api/vault/preset/load',
                                  { presetId: 'preset_1' },
                                  'Applied Preset 1: #1 Rarest Black, Gold & Cosmic Prestige (Unreal Ranked).',
                                )
                              }
                              className="px-3 py-1.5 rounded-xl bg-[#0A84FF] hover:bg-[#2E96FF] text-white text-[11px] font-semibold shrink-0 disabled:opacity-50 transition-colors"
                            >
                              Load Preset 1
                            </button>
                          )}
                        </div>
                        <div className="mt-2.5 pt-2 border-t border-white/[0.07] flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[#8E8E93]">
                          <span>Rank: <strong className="text-[#F5F5F7]">Unreal #1</strong></span>
                          <span>Sprite: <strong className="text-[#E5E5EA]">Fin</strong></span>
                          <span>Sidekick: <strong className="text-[#F5F5F7]">Louis</strong></span>
                          <span>Shoes: <strong className="text-[#F5F5F7]">AJ1 Black Toe</strong></span>
                        </div>
                      </div>

                      {/* Preset 2 */}
                      <div
                        className={`p-3.5 rounded-xl border transition-all ${
                          vault?.equipped?.character === 'AthenaCharacter:CID_175_Athena_Commando_M_Celestial'
                            ? 'border-[#0A84FF]/60 bg-[#0A84FF]/10'
                            : 'border-white/[0.07] bg-[#2C2C2E]/60 hover:border-white/[0.14]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-[13px] font-semibold text-[#F5F5F7]">Preset 2</span>
                              <span className="text-[12px] text-[#8E8E93]">
                                Galaxy &amp; Midas
                              </span>
                            </div>
                            <p className="text-[12px] text-[#8E8E93] mt-1 line-clamp-2">
                              Galaxy (2018), Stealth Response Unit, Stellar Axe, Discovery glider, Celestial contrail, Radiant Blue wrap, Scenario emote, Air Jordan 1 Chicago, AutoMeow, Zee Mythic Sprite.
                            </p>
                          </div>
                          {vault?.equipped?.character === 'AthenaCharacter:CID_175_Athena_Commando_M_Celestial' ? (
                            <span className="px-2.5 py-1 rounded-2xl bg-[#0A84FF] text-white text-[11px] font-semibold shrink-0 flex items-center gap-1">
                              <Check className="w-3 h-3" /> Active
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={vaultBusy}
                              onClick={() =>
                                void mutateVault(
                                  '/api/vault/preset/load',
                                  { presetId: 'preset_2' },
                                  'Applied Preset 2: OG Galaxy & Midas Prestige (Unreal Ranked).',
                                )
                              }
                              className="px-3 py-1.5 rounded-xl bg-[#0A84FF] hover:bg-[#2E96FF] text-white text-[11px] font-semibold shrink-0 disabled:opacity-50 transition-colors"
                            >
                              Load Preset 2
                            </button>
                          )}
                        </div>
                        <div className="mt-2.5 pt-2 border-t border-white/[0.07] flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-[#8E8E93]">
                          <span>Rank: <strong className="text-[#F5F5F7]">Unreal #1</strong></span>
                          <span>Sprite: <strong className="text-[#E5E5EA]">Zee</strong></span>
                          <span>Sidekick: <strong className="text-[#F5F5F7]">AutoMeow</strong></span>
                          <span>Shoes: <strong className="text-[#F5F5F7]">AJ1 Chicago</strong></span>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <span className="text-[11px] text-[#8E8E93]">More Presets:</span>
                      <button
                        type="button"
                        disabled={vaultBusy}
                        onClick={() =>
                          void mutateVault(
                            '/api/vault/preset/load',
                            { presetId: 'preset_3' },
                            'Applied Preset 3: Renegade Raider & Black Shield (OG S1/S2).',
                          )
                        }
                        className={`px-2 py-0.5 rounded text-[11px] font-medium border transition-colors ${
                          vault?.equipped?.character === 'AthenaCharacter:CID_028_Athena_Commando_F'
                            ? 'border-[#0A84FF] bg-[#2C2C2E] text-[#E5E5EA]'
                            : 'border-white/[0.08] bg-[#2C2C2E] hover:bg-[#3A3A3C] text-[#E5E5EA]'
                        }`}
                      >
                        Preset 3: Renegade Raider &amp; Black Shield (OG)
                      </button>
                      <button
                        type="button"
                        disabled={vaultBusy}
                        onClick={() =>
                          void mutateVault(
                            '/api/vault/preset/load',
                            { presetId: 'preset_4' },
                            'Applied Preset 4: STW Ultimate Founder Prestige.',
                          )
                        }
                        className={`px-2 py-0.5 rounded text-[11px] font-medium border transition-colors ${
                          vault?.equipped?.character === 'AthenaCharacter:CID_095_Athena_Commando_M_Founder'
                            ? 'border-[#0A84FF] bg-[#2C2C2E] text-[#E5E5EA]'
                            : 'border-white/[0.08] bg-[#2C2C2E] hover:bg-[#3A3A3C] text-[#E5E5EA]'
                        }`}
                      >
                        Preset 4: STW Ultimate Founder Prestige
                      </button>
                    </div>
                  </div>

                  {/* Equipped Loadout Slots */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5">
                    {equippedSlotSummary.map((slot) => (
                      <div
                        key={slot.slot}
                        className="p-2.5 rounded border border-white/[0.08] bg-[#2C2C2E]/55 space-y-0.5"
                      >
                        <div className="text-[10px] font-mono uppercase tracking-wider text-[#636366]">
                          {slot.label}
                        </div>
                        <div className="text-xs font-medium text-white truncate" title={slot.templateId}>
                          {slot.displayName}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Quick-Grant Presets + Exclusive Skins Presets + Filters */}
                  <div className="space-y-3 pt-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className="text-[#8E8E93] mr-1">Exclusive Presets:</span>
                      {[
                        { label: 'Renegade Raider', tid: 'AthenaCharacter:CID_028_Athena_Commando_F_RenegadeRaider' },
                        { label: 'Aerial Assault', tid: 'AthenaCharacter:CID_017_Athena_Commando_M' },
                        { label: 'Purple Skull', tid: 'AthenaCharacter:CID_030_Athena_Commando_M_Halloween' },
                        { label: 'Pink Ghoul', tid: 'AthenaCharacter:CID_029_Athena_Commando_F_Halloween' },
                        { label: 'Black Knight', tid: 'AthenaCharacter:CID_035_Athena_Commando_M_Medieval' },
                        { label: 'Galaxy', tid: 'AthenaCharacter:CID_175_Athena_Commando_M_Celestial' },
                        { label: 'IKONIK', tid: 'AthenaCharacter:CID_313_Athena_Commando_M_KpopFashion' },
                        { label: 'Wonder', tid: 'AthenaCharacter:CID_434_Athena_Commando_F_Stealth' },
                        { label: 'Honor Guard', tid: 'AthenaCharacter:CID_342_Athena_Commando_M_StreetRacerMetallic' },
                        { label: 'Wildcat', tid: 'AthenaCharacter:CID_909_Athena_Commando_M_Cat' },
                        { label: 'Travis Scott', tid: 'AthenaCharacter:CID_703_Athena_Commando_M_Cyclone' },
                        { label: 'Raiders Revenge', tid: 'AthenaPickaxe:Pickaxe_Lockjaw' },
                        { label: 'Mako Glider', tid: 'AthenaGlider:Glider_ID_001_Shark' },
                        { label: 'Floss Emote', tid: 'AthenaDance:EID_Floss' },
                      ].map((item) => {
                        const owned = isCosmeticOwned(ownedTemplateIds, item.tid);
                        return (
                          <button
                            key={item.tid}
                            type="button"
                            disabled={vaultBusy || owned}
                            title={owned ? `${item.label} is already owned` : `Grant ${item.label}`}
                            onClick={() =>
                              void mutateVault(
                                '/api/vault/grant',
                                { templateId: item.tid, name: item.label },
                                `Granted ${item.label} to Locker.`,
                              )
                            }
                            className={`px-2 py-1 rounded border text-[11px] inline-flex items-center gap-1 ${
                              owned
                                ? 'bg-[#30D158]/15 text-[#30D158] border-transparent cursor-not-allowed'
                                : 'border-white/[0.12] bg-[#2C2C2E] hover:bg-[#3A3A3C] text-white'
                            }`}
                          >
                            {owned ? (
                              <>
                                <Check className="w-3 h-3" />
                                {item.label}
                              </>
                            ) : (
                              <>★ {item.label}</>
                            )}
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="text-[#8E8E93] mr-1">Quick Grant:</span>
                        {QUICK_GRANT_PRESETS.map((preset) => {
                          const owned = isCosmeticOwned(ownedTemplateIds, preset.templateId);
                          return (
                            <button
                              key={preset.templateId}
                              type="button"
                              disabled={vaultBusy || owned}
                              title={
                                owned
                                  ? `${preset.label} is already owned`
                                  : `Grant ${preset.label}`
                              }
                              onClick={() =>
                                void mutateVault(
                                  '/api/vault/grant',
                                  { templateId: preset.templateId, name: preset.label },
                                  `Granted ${preset.label} to Locker.`,
                                )
                              }
                              className={`px-2 py-1 rounded border text-[11px] inline-flex items-center gap-1 ${
                                owned
                                  ? 'bg-[#30D158]/15 text-[#30D158] border-transparent cursor-not-allowed'
                                  : 'border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-[#F5F5F7]'
                              }`}
                            >
                              {owned ? (
                                <>
                                  <Check className="w-3 h-3" />
                                  {preset.label}
                                </>
                              ) : (
                                <>+ {preset.label}</>
                              )}
                            </button>
                          );
                        })}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <div className="inline-flex rounded-xl border border-white/[0.08] overflow-hidden text-xs">
                          <button
                            type="button"
                            onClick={() => setShowGrantedOnly(false)}
                            className={`px-2.5 py-1.5 font-medium ${
                              !showGrantedOnly ? 'bg-white text-black font-semibold' : 'bg-[#2C2C2E]/60 text-[#E5E5EA] hover:bg-[#2C2C2E]'
                            }`}
                          >
                            All API Catalog ({lockerCatalogTotal.toLocaleString()})
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowGrantedOnly(true)}
                            className={`px-2.5 py-1.5 font-medium ${
                              showGrantedOnly ? 'bg-white text-black font-semibold' : 'bg-[#2C2C2E]/60 text-[#E5E5EA] hover:bg-[#2C2C2E]'
                            }`}
                          >
                            My Granted ({vault?.grantedItems.length ?? 0})
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            setLockerFavOnly((v) => !v);
                            setLockerCatalogPage(1);
                          }}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs font-medium whitespace-nowrap ${
                            lockerFavOnly
                              ? 'bg-[#FF375F]/15 border-[#FF375F]/40 text-[#FF375F]'
                              : 'border-white/[0.08] bg-[#2C2C2E]/60 text-[#E5E5EA] hover:bg-[#2C2C2E]'
                          }`}
                        >
                          <Heart className={`w-3.5 h-3.5 ${lockerFavOnly ? 'fill-[#FF375F]' : ''}`} />
                          Favorites
                        </button>

                        <div className="inline-flex rounded-xl border border-white/[0.08] overflow-hidden text-xs">
                          {(
                            [
                              { id: 'all', label: 'All' },
                              { id: 'exclude', label: 'Unarchived' },
                              { id: 'only', label: 'Archived' },
                            ] as Array<{ id: 'all' | 'exclude' | 'only'; label: string }>
                          ).map((mode) => (
                            <button
                              key={mode.id}
                              type="button"
                              onClick={() => {
                                setLockerArchiveMode(mode.id);
                                setLockerCatalogPage(1);
                              }}
                              className={`px-2.5 py-1.5 font-medium whitespace-nowrap ${
                                lockerArchiveMode === mode.id
                                  ? mode.id === 'only'
                                    ? 'bg-[#0A84FF] text-white'
                                    : 'bg-white text-black font-semibold'
                                  : 'bg-[#2C2C2E]/60 text-[#E5E5EA] hover:bg-[#2C2C2E]'
                              }`}
                            >
                              {mode.label}
                            </button>
                          ))}
                        </div>

                        <select
                          value={lockerSeasonFilter}
                          onChange={(e) => {
                            setLockerSeasonFilter(e.target.value);
                            setLockerCatalogPage(1);
                          }}
                          aria-label="Filter locker cosmetics by chapter or season"
                          className="px-2.5 py-1.5 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 text-xs text-[#F5F5F7] focus:outline-none focus:border-white"
                        >
                          <option value="all">All Chapters / Seasons</option>
                          <option value="ch1">Chapter 1 (S1–SX)</option>
                          <option value="ch2">Chapter 2 (S11–S18)</option>
                          <option value="ch3">Chapter 3 (S19–S22)</option>
                          <option value="ch4">Chapter 4 (S23–OG)</option>
                          <option value="og">Chapter 4 Season OG</option>
                          <option value="ch5">Chapter 5 (S28–Remix)</option>
                          <option value="remix">Chapter 2 Remix</option>
                          <option value="ch6">Chapter 6 (S33–S39)</option>
                          <option value="ch7">Chapter 7 (S40–S43)</option>
                          <option value="ch8">Chapter 8 / Infinite (S44+)</option>
                        </select>

                        <div className="relative w-full sm:w-56">
                          <Search className="w-3.5 h-3.5 text-[#636366] absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={lockerSearch}
                            onChange={(e) => {
                              setLockerSearch(e.target.value);
                              setLockerCatalogPage(1);
                            }}
                            placeholder="Search all cosmetics..."
                            className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 text-xs text-white placeholder:text-[#636366] focus:outline-none focus:border-white"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="px-5 py-2.5 border-b border-white/[0.08] flex flex-wrap items-center gap-3 bg-[#2C2C2E]/40">
                  {(
                    [
                      'All',
                      'Exclusive / OG',
                      'Outfit',
                      'Back Bling',
                      'Pickaxe',
                      'Glider',
                      'Emote',
                      'Wrap',
                      'Kicks',
                      'Sidekick',
                      'Vehicle',
                      'Instrument',
                      'Jam Track',
                      'LEGO',
                      'Fall Guys',
                      'Sprite',
                      'Extras',
                    ] as LockerCategoryFilter[]
                  ).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => {
                        setLockerCategory(cat);
                        setLockerCatalogPage(1);
                      }}
                      className={`pb-1 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                        lockerCategory === cat
                          ? cat === 'Exclusive / OG'
                            ? 'border-[#0A84FF] text-[#F5F5F7]'
                            : 'border-white text-white'
                          : cat === 'Exclusive / OG'
                            ? 'border-transparent text-[#0A84FF]/75 hover:text-[#F5F5F7]'
                            : 'border-transparent text-[#8E8E93] hover:text-[#F5F5F7]'
                      }`}
                    >
                      {cat === 'Exclusive / OG' ? '★ Exclusive / OG' : cat}
                    </button>
                  ))}
                </div>

                {!showGrantedOnly ? (
                  <>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-white/[0.08] text-[11px] uppercase tracking-wider text-[#8E8E93] bg-[#2C2C2E]/30">
                            <th className="py-2.5 px-5 font-medium">Cosmetic (.PNG)</th>
                            <th className="py-2.5 px-4 font-medium">Category</th>
                            <th className="py-2.5 px-4 font-medium">Rarity / Series</th>
                            <th className="py-2.5 px-4 font-medium">Season</th>
                            <th className="py-2.5 px-4 font-medium">Template ID</th>
                            <th className="py-2.5 px-5 font-medium text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.07] text-xs">
                          {lockerCatalogLoading && lockerCatalogItems.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="py-8 text-center text-[#8E8E93]">
                                Loading live Fortnite-API &amp; Fortnite.gg PNG catalog...
                              </td>
                            </tr>
                          ) : lockerCatalogItems.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="py-8 text-center text-[#8E8E93]">
                                No cosmetics match your category, season, or search filter.
                              </td>
                            </tr>
                          ) : (
                            lockerCatalogItems.map((item, idx) => {
                              const targetSlot = CATEGORY_TO_SLOT[item.category];
                              const owned = isCosmeticOwned(ownedTemplateIds, item.templateId);
                              const isEquipped =
                                Boolean(targetSlot) &&
                                vault?.equipped[targetSlot!]?.toLowerCase() === item.templateId.toLowerCase();
                              const canonLower = canonicalizeTemplateId(item.templateId).toLowerCase();
                              const isFav = activeFavoriteSet.has(canonLower);
                              const isArch = activeArchivedSet.has(canonLower);
                              const imgSrc = item.iconUrl || item.fallbackIconUrl || '';
                              return (
                                <tr key={`${item.templateId}-${idx}`} className={`hover:bg-[#2C2C2E]/40 ${isArch ? 'opacity-55' : ''}`}>
                                  <td className="py-2 px-5 font-medium text-white">
                                    <div className="flex items-center gap-3 min-w-[210px]">
                                      <div className="w-10 h-10 shrink-0 rounded border border-white/[0.08] bg-[#2C2C2E]/60 flex items-center justify-center overflow-hidden p-0.5">
                                        {imgSrc ? (
                                          <img
                                            src={imgSrc}
                                            alt={item.name}
                                            loading="lazy"
                                            className="w-full h-full object-contain"
                                          />
                                        ) : (
                                          <span className="text-[10px] font-mono text-zinc-600">PNG</span>
                                        )}
                                      </div>
                                      <div className="min-w-0">
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                          <span className="truncate max-w-[200px]">{item.name}</span>
                                          {item.exclusive && (
                                            <span className="px-1.5 py-0.5 rounded bg-[#2C2C2E] border border-white/[0.1] text-[10px] font-mono text-[#F5F5F7]">
                                              {item.ogReason || 'OG / EXCLUSIVE'}
                                            </span>
                                          )}
                                          {item.styleCount > 0 && (
                                            <span className="px-1.5 py-0.5 rounded bg-[#2C2C2E] border border-white/[0.12] text-[10px] font-mono text-[#E5E5EA]">
                                              {item.styleCount} Styles
                                            </span>
                                          )}
                                        </div>
                                      </div>
                                    </div>
                                  </td>
                                  <td className="py-2 px-4 text-[#E5E5EA] whitespace-nowrap">{item.category}</td>
                                  <td className="py-2 px-4 text-[#F5F5F7] whitespace-nowrap capitalize">
                                    {item.series || item.rarity}
                                  </td>
                                  <td className="py-2 px-4 text-[#8E8E93] whitespace-nowrap">
                                    {item.seasonNum > 0 ? `S${item.seasonNum}` : '—'}
                                  </td>
                                  <td className="py-2 px-4 font-mono text-[11px] text-[#8E8E93] max-w-xs truncate">
                                    {item.templateId}
                                  </td>
                                  <td className="py-2 px-5 text-right whitespace-nowrap space-x-1.5">
                                    <button
                                      type="button"
                                      disabled={vaultBusy}
                                      title={isFav ? 'Remove from Favorites' : 'Add to Favorites (Offline + Online)'}
                                      onClick={() =>
                                        void mutateVault(
                                          '/api/vault/cosmetic/favorite',
                                          { templateId: item.templateId, favorite: !isFav, scope: syncScope },
                                          `${!isFav ? 'Favorited' : 'Unfavorited'} ${item.name} (${syncScope === 'both' ? 'Offline + Online' : syncScope}).`,
                                        ).then(() => {
                                          if (lockerFavOnly) void loadLockerCatalog();
                                        })
                                      }
                                      className={`inline-flex items-center p-1.5 rounded border transition-colors ${
                                        isFav
                                          ? 'border-[#FF375F]/40 bg-[#FF375F]/15 text-[#FF375F]'
                                          : 'border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-[#8E8E93]'
                                      }`}
                                    >
                                      <Heart className={`w-3.5 h-3.5 ${isFav ? 'fill-[#FF375F]' : ''}`} />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={vaultBusy}
                                      title={isArch ? 'Unarchive item' : 'Archive item (Offline + Online)'}
                                      onClick={() =>
                                        void mutateVault(
                                          '/api/vault/cosmetic/archive',
                                          { templateId: item.templateId, archived: !isArch, scope: syncScope },
                                          `${!isArch ? 'Archived' : 'Unarchived'} ${item.name} (${syncScope === 'both' ? 'Offline + Online' : syncScope}).`,
                                        ).then(() => {
                                          if (lockerArchiveMode !== 'all') void loadLockerCatalog();
                                        })
                                      }
                                      className={`inline-flex items-center p-1.5 rounded border transition-colors ${
                                        isArch
                                          ? 'border-[#0A84FF]/40 bg-[#0A84FF]/15 text-[#0A84FF]'
                                          : 'border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-[#8E8E93]'
                                      }`}
                                    >
                                      <Archive className="w-3.5 h-3.5" />
                                    </button>
                                    {targetSlot && (
                                      <button
                                        type="button"
                                        disabled={vaultBusy || isEquipped}
                                        onClick={() =>
                                          void mutateVault(
                                            '/api/vault/equip',
                                            { slot: targetSlot, templateId: item.templateId },
                                            `Equipped ${item.name}.`,
                                          )
                                        }
                                        className={`px-2.5 py-1 rounded text-xs font-medium ${
                                          isEquipped
                                            ? 'bg-white/10 border border-white/30 text-white'
                                            : 'border border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-[#F5F5F7]'
                                        }`}
                                      >
                                        {isEquipped ? 'Equipped' : 'Equip'}
                                      </button>
                                    )}
                                    {owned ? (
                                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#30D158]/15 text-[11px] font-medium text-[#30D158]">
                                        <Check className="w-3 h-3" />
                                        Owned
                                      </span>
                                    ) : (
                                      <button
                                        type="button"
                                        disabled={vaultBusy}
                                        onClick={() =>
                                          void mutateVault(
                                            '/api/vault/grant',
                                            { templateId: item.templateId, name: item.name },
                                            `Granted ${item.name} to Locker.`,
                                          )
                                        }
                                        className="px-3 py-1 rounded-lg bg-[#0A84FF] hover:bg-[#2E96FF] text-white text-xs font-semibold"
                                      >
                                        + Grant
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>

                    <div className="px-5 py-3 border-t border-white/[0.08] flex items-center justify-between text-xs text-[#8E8E93] bg-[#1C1C1E]/60">
                      <span>
                        Showing page <strong className="text-white">{lockerCatalogPage}</strong> of{' '}
                        <strong className="text-white">{lockerCatalogTotalPages}</strong> (
                        {lockerCatalogTotal.toLocaleString()} released items)
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={lockerCatalogPage <= 1 || lockerCatalogLoading}
                          onClick={() => setLockerCatalogPage((p) => Math.max(1, p - 1))}
                          className="px-3 py-1 rounded border border-white/[0.08] bg-[#2C2C2E]/60 hover:bg-[#2C2C2E] disabled:opacity-40 text-[#F5F5F7]"
                        >
                          Prev
                        </button>
                        <button
                          type="button"
                          disabled={lockerCatalogPage >= lockerCatalogTotalPages || lockerCatalogLoading}
                          onClick={() => setLockerCatalogPage((p) => Math.min(lockerCatalogTotalPages, p + 1))}
                          className="px-3 py-1 rounded border border-white/[0.08] bg-[#2C2C2E]/60 hover:bg-[#2C2C2E] disabled:opacity-40 text-[#F5F5F7]"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-white/[0.08] text-[11px] uppercase tracking-wider text-[#8E8E93] bg-[#2C2C2E]/30">
                          <th className="py-2.5 px-5 font-medium">Cosmetic</th>
                          <th className="py-2.5 px-4 font-medium">Category</th>
                          <th className="py-2.5 px-4 font-medium">Rarity</th>
                          <th className="py-2.5 px-4 font-medium">Template ID</th>
                          <th className="py-2.5 px-5 font-medium text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.07] text-xs">
                        {filteredLockerItems.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="py-8 text-center text-[#8E8E93]">
                              No granted Locker items match your current filter.
                            </td>
                          </tr>
                        ) : (
                          filteredLockerItems.map((item, idx) => {
                            const targetSlot = CATEGORY_TO_SLOT[item.category];
                            const isEquipped =
                              Boolean(targetSlot) &&
                              vault?.equipped[targetSlot!]?.toLowerCase() === item.templateId.toLowerCase();
                            const canonLower = canonicalizeTemplateId(item.templateId).toLowerCase();
                            const isFav = activeFavoriteSet.has(canonLower);
                            const isArch = activeArchivedSet.has(canonLower);
                            return (
                              <tr key={`${item.templateId}-${idx}`} className={`hover:bg-[#2C2C2E]/40 ${isArch ? 'opacity-55' : ''}`}>
                                <td className="py-2.5 px-5 font-medium text-white whitespace-nowrap">
                                  <div className="flex items-center gap-2.5">
                                    {item.iconUrl && (
                                      <img
                                        src={item.iconUrl}
                                        alt={item.name}
                                        loading="lazy"
                                        className="w-8 h-8 rounded border border-white/[0.08] bg-[#2C2C2E]/60 object-contain p-0.5"
                                      />
                                    )}
                                    <span>{item.name}</span>
                                  </div>
                                </td>
                                <td className="py-2.5 px-4 text-[#E5E5EA] whitespace-nowrap">{item.category}</td>
                                <td className="py-2.5 px-4 text-[#F5F5F7] whitespace-nowrap">{item.rarity}</td>
                                <td className="py-2.5 px-4 font-mono text-[11px] text-[#8E8E93] max-w-xs truncate">
                                  {item.templateId}
                                </td>
                                <td className="py-2.5 px-5 text-right whitespace-nowrap space-x-1.5">
                                  <button
                                    type="button"
                                    disabled={vaultBusy}
                                    title={isFav ? 'Remove from Favorites' : 'Favorite (Offline + Online)'}
                                    onClick={() =>
                                      void mutateVault(
                                        '/api/vault/cosmetic/favorite',
                                        { templateId: item.templateId, favorite: !isFav, scope: syncScope },
                                        `${!isFav ? 'Favorited' : 'Unfavorited'} ${item.name}.`,
                                      )
                                    }
                                    className={`inline-flex items-center p-1.5 rounded border transition-colors ${
                                      isFav
                                        ? 'border-[#FF375F]/40 bg-[#FF375F]/15 text-[#FF375F]'
                                        : 'border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-[#8E8E93]'
                                    }`}
                                  >
                                    <Heart className={`w-3.5 h-3.5 ${isFav ? 'fill-[#FF375F]' : ''}`} />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={vaultBusy}
                                    title={isArch ? 'Unarchive item' : 'Archive item (Offline + Online)'}
                                    onClick={() =>
                                      void mutateVault(
                                        '/api/vault/cosmetic/archive',
                                        { templateId: item.templateId, archived: !isArch, scope: syncScope },
                                        `${!isArch ? 'Archived' : 'Unarchived'} ${item.name}.`,
                                      )
                                    }
                                    className={`inline-flex items-center p-1.5 rounded border transition-colors ${
                                      isArch
                                        ? 'border-[#0A84FF]/40 bg-[#0A84FF]/15 text-[#0A84FF]'
                                        : 'border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-[#8E8E93]'
                                    }`}
                                  >
                                    <Archive className="w-3.5 h-3.5" />
                                  </button>
                                  {targetSlot && (
                                    <button
                                      type="button"
                                      disabled={vaultBusy || isEquipped}
                                      onClick={() =>
                                        void mutateVault(
                                          '/api/vault/equip',
                                          { slot: targetSlot, templateId: item.templateId },
                                          `Equipped ${item.name}.`,
                                        )
                                      }
                                      className={`px-2.5 py-1 rounded text-xs font-medium ${
                                        isEquipped
                                          ? 'bg-white/10 border border-white/30 text-white'
                                          : 'border border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-[#F5F5F7]'
                                      }`}
                                    >
                                      {isEquipped ? 'Equipped' : 'Equip'}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    disabled={vaultBusy}
                                    onClick={() =>
                                      void mutateVault(
                                        '/api/vault/revoke',
                                        { templateId: item.templateId },
                                        `Removed ${item.name} from Locker.`,
                                      )
                                    }
                                    title="Remove from Locker"
                                    className="inline-flex items-center p-1.5 rounded border border-white/[0.08] hover:border-red-900/70 hover:text-red-300 text-[#8E8E93]"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
              ) : null}

              {lockerSubTab === 'shop' ? (
              /* 24h Item Shop */
              <div className="grid grid-cols-1 gap-5 apple-fade-enter">
                <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                        <ShoppingBag className="w-4 h-4 text-white" />
                        24h Item Shop ({vault?.shopSource === 'live' ? 'Live Daily' : 'Curated'})
                      </h3>
                      <p className="text-xs text-[#8E8E93] mt-0.5">
                        Fortnite.gg PNGs • Purchase directly with your offline V-Bucks balance.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={vaultBusy}
                      onClick={() =>
                        void mutateVault('/api/vault/shop/rotate', {}, 'Rotated live daily Item Shop offers.')
                      }
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-xs text-[#F5F5F7]"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Rotate Shop
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {uniqueShopOffers.map((offer) => {
                      const alreadyOwned = isCosmeticOwned(ownedTemplateIds, offer.templateId);
                      const canAfford = (vault?.vbucks ?? 0) >= offer.priceVbucks;
                      const targetSlot = CATEGORY_TO_SLOT[offer.category];
                      const isEquipped =
                        Boolean(targetSlot) &&
                        Boolean(vault?.equipped[targetSlot!]) &&
                        isTemplateIdMatch(vault?.equipped[targetSlot!] || '', offer.templateId);
                      return (
                        <div
                          key={offer.offerId}
                          className={`p-3 rounded-xl border flex flex-col justify-between gap-2.5 ${
                            alreadyOwned
                              ? 'border-[#30D158]/20 bg-[#30D158]/[0.06]'
                              : 'border-white/[0.08] bg-[#2C2C2E]/55'
                          }`}
                        >
                          <div className="flex items-start gap-3">
                            {offer.iconUrl ? (
                              <img
                                src={offer.iconUrl}
                                alt={offer.title}
                                loading="lazy"
                                className="w-14 h-14 rounded-xl border border-white/[0.08] bg-[#2C2C2E] object-contain shrink-0 p-0.5"
                              />
                            ) : null}
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-2">
                                <div className="text-[11px] font-medium text-[#8E8E93] truncate">
                                  {offer.section} · {offer.rarity}
                                </div>
                                {alreadyOwned && (
                                  <span className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[10px] font-semibold bg-[#30D158]/15 text-[#30D158] shrink-0">
                                    <Check className="w-3 h-3" />
                                    Owned
                                  </span>
                                )}
                              </div>
                              <div className="text-sm font-semibold text-[#F5F5F7] mt-0.5 truncate">{offer.title}</div>
                              <div className="text-xs text-[#8E8E93] mt-0.5 line-clamp-2">{offer.description}</div>
                            </div>
                          </div>
                          <div className="flex items-center justify-between gap-2 pt-1">
                            {alreadyOwned ? (
                              <>
                                <span className="text-xs font-medium text-[#30D158]">
                                  In Your Locker
                                </span>
                                {targetSlot ? (
                                  <button
                                    type="button"
                                    disabled={vaultBusy || isEquipped}
                                    onClick={() =>
                                      void mutateVault(
                                        '/api/vault/equip',
                                        { slot: targetSlot, templateId: offer.templateId },
                                        `Equipped ${offer.title}.`,
                                      )
                                    }
                                    className={`px-3 py-1 rounded-lg text-xs font-semibold ${
                                      isEquipped
                                        ? 'bg-white/10 text-[#F5F5F7] cursor-not-allowed'
                                        : 'bg-[#0A84FF] hover:bg-[#2E96FF] text-white'
                                    }`}
                                  >
                                    {isEquipped ? 'Equipped' : 'Equip'}
                                  </button>
                                ) : (
                                  <span className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-[#30D158]/15 text-[#30D158]">
                                    Owned
                                  </span>
                                )}
                              </>
                            ) : (
                              <>
                                <span className="text-xs font-mono tabular-nums text-[#F5F5F7] font-semibold">
                                  {offer.priceVbucks.toLocaleString()} V-Bucks
                                </span>
                                <button
                                  type="button"
                                  disabled={vaultBusy || !canAfford}
                                  onClick={() =>
                                    void mutateVault('/api/vault/shop/buy', {
                                      offerId: offer.offerId,
                                    })
                                  }
                                  className="px-2.5 py-1 rounded text-xs font-semibold bg-white hover:bg-zinc-200 disabled:opacity-50 disabled:cursor-not-allowed text-black"
                                >
                                  {canAfford ? 'Buy' : 'Need V-Bucks'}
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-4">
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      Save the World Missions (PL {vault?.stwPowerLevel ?? 145} • Twine Peaks Unlocked)
                    </h3>
                    <p className="text-xs text-[#8E8E93] mt-0.5">
                      Stonewood through Twine Peaks PL 145 &amp; 144 Schematics ready for solo or LAN play.
                    </p>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-white/[0.08] text-[11px] uppercase tracking-wider text-[#8E8E93]">
                          <th className="py-2 pr-3 font-medium">Zone</th>
                          <th className="py-2 pr-3 font-medium">Mission</th>
                          <th className="py-2 pr-3 font-medium">Power</th>
                          <th className="py-2 font-medium text-right">Reward</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.07] text-xs">
                        {stwMissions.map((m) => (
                          <tr key={m.missionName}>
                            <td className="py-2.5 pr-3 text-[#E5E5EA] whitespace-nowrap">{m.zone}</td>
                            <td className="py-2.5 pr-3 text-white font-medium">{m.missionName}</td>
                            <td className="py-2.5 pr-3 font-mono tabular-nums text-[#8E8E93]">PL {m.powerLevel}</td>
                            <td className="py-2.5 text-right font-mono tabular-nums text-[#F5F5F7] whitespace-nowrap">
                              +{m.vbucksReward} V-Bucks
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
              ) : null}
            </section>
          ) : activeView === 'bot-linking' ? (
            <>
              {/* Step 1 + Step 2 Flat Grid */}
              <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {/* Account & OAuth Card */}
                <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="text-base font-semibold text-white">1. Link Discord Account</h2>
                      <p className="text-xs text-[#8E8E93] mt-1">
                        Sign in with Discord OAuth to fetch servers where you have Administrator or Manage Server permission.
                      </p>
                    </div>
                  </div>

                  {status?.connected && status.user ? (
                    <div className="flex items-center justify-between gap-3 border border-white/[0.08] bg-[#2C2C2E]/60 rounded-xl p-3">
                      <div className="flex items-center gap-3 min-w-0">
                        {status.user.avatarUrl ? (
                          <img
                            src={status.user.avatarUrl}
                            alt={status.user.displayName}
                            className="w-10 h-10 rounded-xl object-cover border border-white/[0.08] shrink-0"
                          />
                        ) : (
                          <div className="w-10 h-10 rounded-xl bg-[#2C2C2E] border border-white/[0.12] flex items-center justify-center text-sm font-semibold text-white shrink-0">
                            {status.user.displayName.slice(0, 2).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-white truncate">
                            {status.user.displayName}
                          </div>
                          <div className="text-xs font-mono text-[#8E8E93] truncate">
                            @{status.user.username} • ID {status.user.id}
                          </div>
                        </div>
                      </div>
                      <span className="text-xs font-medium text-white shrink-0">Verified</span>
                    </div>
                  ) : (
                    <div className="border border-white/[0.08] bg-[#2C2C2E]/50 rounded-xl p-4 space-y-3">
                      <p className="text-xs text-[#E5E5EA] leading-relaxed">
                        {status && !status.oauthConfigured
                          ? 'Set DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET in the local environment and register the callback URL below in the Discord Developer Portal.'
                          : 'Click Connect Discord Account to authorize read access to your Discord username and server list.'}
                      </p>
                      <button
                        type="button"
                        onClick={() => void handleConnectDiscord(false)}
                        disabled={connecting}
                        className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 text-xs font-semibold text-black"
                      >
                        <Link2 className="w-3.5 h-3.5" />
                        {connecting ? 'Waiting for Discord...' : 'Connect Discord Account'}
                      </button>
                    </div>
                  )}

                  {status?.linkedBinding && (
                    <div className="border border-white/[0.12] bg-[#2C2C2E]/40 rounded-xl p-3 text-xs space-y-1">
                      <div className="font-semibold text-[#F5F5F7]">Active Server Binding</div>
                      <div className="text-[#E5E5EA]">
                        Server: <span className="font-medium text-white">{status.linkedBinding.guildName}</span>{' '}
                        (<span className="font-mono">{status.linkedBinding.guildId}</span>)
                      </div>
                      <div className="text-[#8E8E93] font-mono tabular-nums">
                        App ID {status.linkedBinding.botClientId} • Permissions {status.linkedBinding.permissionsMask}
                      </div>
                    </div>
                  )}
                </div>

                {/* Bot Invite & Permissions Builder */}
                <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-4">
                  <div>
                    <h2 className="text-base font-semibold text-white">2. Bot Application &amp; Invite URL</h2>
                    <p className="text-xs text-[#8E8E93] mt-1">
                      Enter your Discord Application Client ID (Snowflake) and choose bot permissions to invite ProjectR-Bot to your server.
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="bot-client-id" className="block text-xs font-medium text-[#E5E5EA]">
                      Discord Application Client ID
                    </label>
                    <input
                      id="bot-client-id"
                      type="text"
                      inputMode="numeric"
                      value={botClientId}
                      onChange={(e) => setBotClientId(e.target.value)}
                      placeholder="1290000000000000000"
                      className="w-full px-3 py-2 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 text-sm font-mono tabular-nums text-white placeholder:text-zinc-600 focus:outline-none focus:border-white"
                    />
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-[#E5E5EA] flex items-center gap-1.5">
                        <SlidersHorizontal className="w-3.5 h-3.5 text-[#8E8E93]" />
                        Server Permissions
                      </span>
                      <span className="font-mono tabular-nums text-[#8E8E93]">Mask: {permissionsMask}</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {BOT_PERMISSIONS.map((perm) => {
                        const checked = selectedPermIds.includes(perm.id);
                        return (
                          <label
                            key={perm.id}
                            className="flex items-center gap-2 px-2.5 py-1.5 rounded border border-white/[0.08] bg-[#1C1C1E]/60 text-xs text-[#F5F5F7] cursor-pointer hover:border-white/[0.08]"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => togglePermission(perm.id)}
                              className="accent-white"
                            />
                            <span className="truncate">{perm.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <div className="pt-1 space-y-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      {status?.oauthConfigured && (
                        <button
                          type="button"
                          onClick={() => void handleConnectDiscord(true)}
                          disabled={connecting}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-50 text-xs font-semibold text-black"
                        >
                          <Link2 className="w-3.5 h-3.5" />
                          {selectedGuild ? `Authorize & Add Bot to ${selectedGuild.name}` : 'Add Bot via Code Grant'}
                        </button>
                      )}
                      {validClientId && (
                        <>
                          <a
                            href={inviteUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white hover:bg-zinc-200 text-xs font-semibold text-black"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            {selectedGuild ? `Direct Invite (${selectedGuild.name})` : 'Direct Bot Invite'}
                          </a>
                          <button
                            type="button"
                            onClick={() => void copyText('invite', inviteUrl)}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-xs font-medium text-[#F5F5F7]"
                          >
                            {copiedKey === 'invite' ? <Check className="w-3.5 h-3.5 text-white" /> : <Copy className="w-3.5 h-3.5" />}
                            {copiedKey === 'invite' ? 'Copied Invite URL' : 'Copy Invite Link'}
                          </button>
                        </>
                      )}
                    </div>
                    <p className="text-[11px] text-[#8E8E93] leading-relaxed">
                      If Discord says <span className="text-[#F5F5F7] font-medium">&quot;Integration requires code grant&quot;</span>: either use <span className="text-[#F5F5F7] font-medium">Add Bot via Code Grant</span> above, or open the Discord Developer Portal &rarr; <span className="text-[#F5F5F7]">Bot &rarr; Authorization Flow</span> and turn <span className="text-[#F5F5F7] font-medium">Requires OAuth2 Code Grant</span> OFF for Direct Invite links.
                    </p>
                  </div>
                </div>
              </section>

              {/* Server Table */}
              <section className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl overflow-hidden">
                <div className="px-5 py-4 border-b border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-white">3. Choose a Discord Server</h2>
                    <p className="text-xs text-[#8E8E93] mt-0.5">
                      Pick which server you want pre-selected for bot installation and saved to your session binding.
                    </p>
                  </div>
                  <div className="relative w-full sm:w-64">
                    <Search className="w-3.5 h-3.5 text-[#636366] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={guildSearch}
                      onChange={(e) => setGuildSearch(e.target.value)}
                      placeholder="Filter servers..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 text-xs text-white placeholder:text-[#636366] focus:outline-none focus:border-white"
                    />
                  </div>
                </div>

                {!status?.connected ? (
                  <div className="p-8 text-center space-y-2">
                    <Server className="w-6 h-6 text-[#636366] mx-auto" />
                    <div className="text-sm font-medium text-[#F5F5F7]">No Discord account linked</div>
                    <p className="text-xs text-[#8E8E93] max-w-md mx-auto">
                      Connect your Discord account above to load your servers here, or enter your Bot Client ID and click Add Bot to Discord Server to pick a server directly on Discord.
                    </p>
                  </div>
                ) : filteredGuilds.length === 0 ? (
                  <div className="p-8 text-center text-xs text-[#8E8E93]">
                    No matching servers found for this Discord account.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-white/[0.08] text-[11px] uppercase tracking-wider text-[#8E8E93] bg-[#2C2C2E]/40">
                          <th className="py-2.5 px-5 font-medium">Server</th>
                          <th className="py-2.5 px-4 font-medium">Server ID</th>
                          <th className="py-2.5 px-4 font-medium">Access</th>
                          <th className="py-2.5 px-5 font-medium text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.07] text-xs">
                        {filteredGuilds.map((guild) => {
                          const isSelected = selectedGuildId === guild.id;
                          return (
                            <tr key={guild.id} className="hover:bg-[#2C2C2E]/40">
                              <td className="py-2.5 px-5">
                                <div className="flex items-center gap-2.5">
                                  {guild.iconUrl ? (
                                    <img
                                      src={guild.iconUrl}
                                      alt={guild.name}
                                      className="w-7 h-7 rounded border border-white/[0.08] object-cover shrink-0"
                                    />
                                  ) : (
                                    <div className="w-7 h-7 rounded border border-white/[0.08] bg-[#2C2C2E] flex items-center justify-center text-[11px] font-semibold text-[#E5E5EA] shrink-0">
                                      {guild.name.slice(0, 2).toUpperCase()}
                                    </div>
                                  )}
                                  <span className="font-medium text-white truncate max-w-xs">{guild.name}</span>
                                </div>
                              </td>
                              <td className="py-2.5 px-4 font-mono tabular-nums text-[#8E8E93]">{guild.id}</td>
                              <td className="py-2.5 px-4">
                                <span
                                  className={
                                    guild.owner
                                      ? 'text-[#F5F5F7] font-medium'
                                      : guild.canManage
                                        ? 'text-white font-medium'
                                        : 'text-[#636366]'
                                  }
                                >
                                  {guild.owner ? 'Owner' : guild.canManage ? 'Can Add Bot' : 'Member Only'}
                                </span>
                              </td>
                              <td className="py-2.5 px-5 text-right">
                                <button
                                  type="button"
                                  disabled={!guild.canManage || linkingGuild}
                                  onClick={() => void handleBindServer(guild)}
                                  className={`px-3 py-1 rounded text-xs font-medium whitespace-nowrap ${
                                    isSelected
                                      ? 'bg-white/10 border border-white/40 text-white'
                                      : 'border border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-[#F5F5F7] disabled:opacity-40'
                                  }`}
                                >
                                  {isSelected ? 'Selected & Linked' : 'Select & Link'}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* ProjectR.toml Sync, Gateway Launch & OAuth Redirect Reference */}
              <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-white">Local ProjectR.toml [discord] Block</h3>
                    <button
                      type="button"
                      onClick={() => void copyText('toml', tomlSnippet)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-xs text-[#F5F5F7]"
                    >
                      {copiedKey === 'toml' ? <Check className="w-3.5 h-3.5 text-white" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedKey === 'toml' ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <p className="text-xs text-[#8E8E93]">
                    Paste this into <span className="font-mono text-[#F5F5F7]">ProjectR.toml</span> next to <span className="font-mono text-[#F5F5F7]">ProjectR-Bot.exe</span> so Gateway Slash Commands target your linked server immediately.
                  </p>
                  <pre className="p-3 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 text-xs font-mono text-[#F5F5F7] overflow-x-auto">
                    {tomlSnippet}
                  </pre>
                </div>

                <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-white">Bring Bot Online on Windows</h3>
                    <button
                      type="button"
                      onClick={() => void copyText('ps', powershellRunSnippet)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-xs text-[#F5F5F7]"
                    >
                      {copiedKey === 'ps' ? <Check className="w-3.5 h-3.5 text-white" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedKey === 'ps' ? 'Copied' : 'Copy PowerShell'}
                    </button>
                  </div>
                  <p className="text-xs text-[#8E8E93]">
                    Discord bots go online automatically on launch or from this portal. With <span className="font-mono text-[#F5F5F7]">DISCORD_BOT_TOKEN</span> active, all 12 commands run live and update Locker &amp; Stats even without Fortnite launched.
                  </p>
                  <pre className="p-3 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 text-xs font-mono text-[#F5F5F7] overflow-x-auto">
                    {powershellRunSnippet}
                  </pre>
                  <div className="pt-1 flex items-center justify-between gap-2 text-[11px] text-[#8E8E93]">
                    <span className="truncate font-mono text-[#F5F5F7]/90">
                      Callback: {status?.redirectUri || `${window.location.origin}/auth/callback`}
                    </span>
                    {status?.redirectUri && (
                      <button
                        type="button"
                        onClick={() => void copyText('redirect', status.redirectUri)}
                        className="shrink-0 text-[#E5E5EA] hover:text-white underline"
                      >
                        {copiedKey === 'redirect' ? 'Copied' : 'Copy Redirect'}
                      </button>
                    )}
                  </div>
                </div>
              </section>
            </>
          ) : activeView === 'slash-commands' ? (
            <section className="space-y-5">
              <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="space-y-1">
                  <h2 className="text-base font-semibold text-white">
                    Launcher &amp; Game Slash Commands ({slashCommands.length || 12})
                  </h2>
                  <p className="text-xs text-[#8E8E93] max-w-2xl">
                    All commands execute 24/7 against the Project R Locker &amp; Stats vault even when Fortnite is not launched, and automatically clear duplicate per-server command entries.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={!status?.connected || !status?.hasBotToken || syncingCommands}
                    onClick={() => void handleRegisterCommands(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-zinc-200 disabled:opacity-45 text-xs font-semibold text-black whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncingCommands ? 'animate-spin' : ''}`} />
                    {syncingCommands ? 'Syncing Commands...' : 'Sync Commands & Remove Duplicates'}
                  </button>
                </div>
              </div>

              {!status?.hasBotToken && (
                <div className="border border-white/[0.08] bg-[#1C1C1E]/60 rounded-2xl px-4 py-3 text-xs text-[#E5E5EA] leading-relaxed">
                  <span className="font-semibold text-white">Auto-sync on Launch:</span> Whenever you launch <span className="font-mono text-[#F5F5F7]">ProjectR-Bot</span> with <span className="font-mono text-[#F5F5F7]">DISCORD_BOT_TOKEN</span> set, it connects to Discord Gateway (marking the bot online) and registers all 12 commands globally without duplicates.
                </div>
              )}

              <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl overflow-hidden">
                <div className="px-5 py-3 border-b border-white/[0.08] flex flex-wrap items-center gap-4 bg-[#2C2C2E]/40">
                  {(['All', 'Launcher', 'Game & Locker', 'Shop & STW', 'Diagnostics', 'Lobby Bots'] as CommandCategoryFilter[]).map(
                    (cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setCommandCategory(cat)}
                        className={`pb-1 text-xs font-medium border-b-2 transition-colors ${
                          commandCategory === cat
                            ? 'border-white text-white'
                            : 'border-transparent text-[#8E8E93] hover:text-[#F5F5F7]'
                        }`}
                      >
                        {cat}
                      </button>
                    ),
                  )}
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-white/[0.08] text-[11px] uppercase tracking-wider text-[#8E8E93] bg-[#2C2C2E]/30">
                        <th className="py-2.5 px-5 font-medium">Command</th>
                        <th className="py-2.5 px-4 font-medium">Area</th>
                        <th className="py-2.5 px-4 font-medium">Action in Launcher / Fortnite</th>
                        <th className="py-2.5 px-5 font-medium">Example Usage</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.07] text-xs">
                      {filteredCommands.map((cmd) => (
                        <tr key={cmd.name} className="hover:bg-[#2C2C2E]/40 align-top">
                          <td className="py-3 px-5 whitespace-nowrap">
                            <span className="font-mono font-semibold text-[#F5F5F7]">/{cmd.name}</span>
                            {cmd.options && cmd.options.length > 0 && (
                              <div className="text-[11px] font-mono text-[#8E8E93] mt-1">
                                {cmd.options.map((o) => (o.required ? `<${o.name}>` : `[${o.name}]`)).join(' ')}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 text-[#E5E5EA] whitespace-nowrap">{cmd.category}</td>
                          <td className="py-3 px-4 text-[#E5E5EA]">{cmd.description}</td>
                          <td className="py-3 px-5 font-mono text-[11px] text-[#8E8E93]">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate max-w-xs">{cmd.example}</span>
                              <button
                                type="button"
                                onClick={() => void copyText(`cmd-${cmd.name}`, cmd.example)}
                                className="shrink-0 p-1 rounded border border-white/[0.08] hover:border-white/[0.08] text-[#E5E5EA]"
                                title="Copy command example"
                              >
                                {copiedKey === `cmd-${cmd.name}` ? (
                                  <Check className="w-3 h-3 text-white" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          ) : activeView === 'devices' ? (
            <section className="space-y-5">
              <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-4">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div>
                    <h2 className="text-base font-semibold text-white">Supported Hardware &amp; Setup Tutorials</h2>
                    <p className="text-xs text-[#8E8E93] mt-1">
                      Select any device below for its complete step-by-step install tutorial, LAN Bridge settings, and generated <span className="font-mono text-[#F5F5F7]">DefaultEngine.ini</span>.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <label htmlFor="lan-host-ip" className="text-xs text-[#8E8E93] whitespace-nowrap">
                      Host LAN IP
                    </label>
                    <input
                      id="lan-host-ip"
                      type="text"
                      value={lanHostIp}
                      onChange={(e) => setLanHostIp(e.target.value)}
                      placeholder="192.168.1.50"
                      className="w-36 px-2.5 py-1.5 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 text-xs font-mono tabular-nums text-white focus:outline-none focus:border-white"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {DEVICE_PLATFORMS.map((dev) => {
                    const active = dev.id === activeDevice.id;
                    return (
                      <button
                        key={dev.id}
                        type="button"
                        onClick={() => setSelectedDeviceId(dev.id)}
                        className={`text-left p-3.5 rounded-xl border transition-colors ${
                          active
                            ? 'border-white/70 bg-[#2C2C2E]/40'
                            : 'border-white/[0.08] bg-[#2C2C2E]/50 hover:border-white/[0.08]'
                        }`}
                      >
                        <div className="text-[11px] font-mono uppercase tracking-wider text-[#8E8E93]">
                          {dev.family}
                        </div>
                        <div className="text-sm font-semibold text-white mt-0.5">{dev.label}</div>
                        <div className="text-[11px] text-[#F5F5F7] font-mono mt-1">{dev.artifact}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Full Step-by-Step Tutorial Card for Selected Hardware */}
              <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      Step-by-Step Tutorial: {activeDevice.label}
                    </h3>
                    <p className="text-xs text-[#8E8E93] mt-0.5">
                      Required release download: <span className="font-mono text-[#F5F5F7]">{activeDevice.artifact}</span>
                    </p>
                  </div>
                  {activeDevice.terminalSnippet && (
                    <button
                      type="button"
                      onClick={() => void copyText('tutorial-cmd', activeDevice.terminalSnippet || '')}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-xs text-[#F5F5F7] self-start"
                    >
                      {copiedKey === 'tutorial-cmd' ? (
                        <Check className="w-3.5 h-3.5 text-white" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedKey === 'tutorial-cmd' ? 'Copied Commands' : 'Copy Commands / Flags'}
                    </button>
                  )}
                </div>

                <ol className="space-y-2 text-xs text-[#F5F5F7] list-decimal pl-5 leading-relaxed">
                  {activeDevice.tutorialSteps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>

                {activeDevice.terminalSnippet && (
                  <pre className="p-3 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 text-xs font-mono text-[#F5F5F7] overflow-x-auto">
                    {activeDevice.terminalSnippet}
                  </pre>
                )}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-white">
                      {activeDevice.label} — Setup Notes
                    </h3>
                    <button
                      type="button"
                      onClick={() => void copyText('platform-toml', devicePlatformToml)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-xs text-[#F5F5F7]"
                    >
                      {copiedKey === 'platform-toml' ? <Check className="w-3.5 h-3.5 text-white" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedKey === 'platform-toml' ? 'Copied' : 'Copy [platform]'}
                    </button>
                  </div>
                  <ul className="space-y-2 text-xs text-[#E5E5EA] list-disc pl-4">
                    {activeDevice.notes.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                  <pre className="p-3 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 text-xs font-mono text-[#F5F5F7] overflow-x-auto">
                    {devicePlatformToml}
                  </pre>
                </div>

                <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-white">Generated DefaultEngine.ini Override</h3>
                    <button
                      type="button"
                      onClick={() => void copyText('engine-ini', deviceEngineIni)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-xs text-[#F5F5F7]"
                    >
                      {copiedKey === 'engine-ini' ? <Check className="w-3.5 h-3.5 text-white" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedKey === 'engine-ini' ? 'Copied INI' : 'Copy INI'}
                    </button>
                  </div>
                  <p className="text-xs text-[#8E8E93]">
                    {activeDevice.requiresLanBridge
                      ? `Points ${activeDevice.label} directly at your host LAN bridge (${effectiveLanIp}:3551 HTTP & :3552 XMPP).`
                      : `Runs locally on 127.0.0.1 loopback for ${activeDevice.label}. Or run /platform inside Discord to update live.`}
                  </p>
                  <pre className="p-3 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 text-xs font-mono text-[#F5F5F7] overflow-x-auto">
                    {deviceEngineIni}
                  </pre>
                </div>
              </div>

              {activeDevice.id === 'ps5_jailbroken' && (
                <div className="border border-white/[0.12] bg-[#1C1C1E] rounded-2xl p-5 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-[#F5F5F7]">
                        PS5 .pkg Error Fix — Run Unpacked via Itemzflow + etaHEN / kstuff
                      </h3>
                      <p className="text-xs text-[#8E8E93] mt-0.5">
                        Repacking native PS5 Fortnite builds into a retail <span className="font-mono text-[#F5F5F7]">.pkg</span> fails with <span className="font-mono text-red-300">CE-100028-1</span> / keystone / encryption errors. Skip <span className="font-mono text-[#F5F5F7]">.pkg</span> and launch the unpacked decrypted folder directly:
                      </p>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <ol className="text-xs text-[#E5E5EA] space-y-2 list-decimal pl-4">
                      <li>
                        Enable <span className="font-mono text-white">etaHEN</span> + <span className="font-mono text-white">kstuff</span> in PS5 <span className="font-mono text-[#F5F5F7]">etaHEN Toolbox</span> so decrypted <span className="font-mono text-[#F5F5F7]">eboot.bin</span> runs without a retail `.pkg`.
                      </li>
                      <li>
                        Copy the unpacked folder (<span className="font-mono text-[#F5F5F7]">eboot.bin, sce_sys/, FortniteGame/, Engine/</span>) over FTP (port <span className="font-mono text-[#F5F5F7]">1337/2121</span>) to <span className="font-mono text-[#F5F5F7]">/data/games/ProjectR/</span> or exFAT USB <span className="font-mono text-[#F5F5F7]">/mnt/usb0/ProjectR/</span>.
                      </li>
                      <li>
                        Place the generated <span className="font-mono text-[#F5F5F7]">DefaultEngine.ini</span> into <span className="font-mono text-[#F5F5F7]">FortniteGame/Saved/Config/PS5/</span> and <span className="font-mono text-[#F5F5F7]">FortniteGame/Config/</span>.
                      </li>
                      <li>
                        Open <span className="font-mono text-white">Itemzflow</span> &rarr; <span className="font-mono text-[#F5F5F7]">Scan / Add Path</span> &rarr; <span className="font-mono text-[#F5F5F7]">Change App Type: PS5 App</span> (or <span className="font-mono text-[#F5F5F7]">PS4 App</span> for older PS4-compat dumps) &rarr; <span className="font-mono text-[#F5F5F7]">Launch</span>.
                      </li>
                    </ol>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-[#E5E5EA]">
                          Optional <span className="font-mono">sce_sys/param.json</span> (for Itemzflow)
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            void copyText(
                              'ps5-param',
                              `{\n  "applicationCategoryType": 0,\n  "contentId": "UP1477-PPSA01922_00-PROJECTROFFLINE0",\n  "localizedParameters": {\n    "defaultLanguage": "en-US",\n    "en-US": { "titleName": "Project R Offline" }\n  },\n  "titleId": "PPSA01922",\n  "contentVersion": "01.000.000"\n}`,
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-white/[0.08] bg-[#1C1C1E] hover:bg-[#2C2C2E] text-xs text-[#F5F5F7]"
                        >
                          {copiedKey === 'ps5-param' ? (
                            <Check className="w-3.5 h-3.5 text-white" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          {copiedKey === 'ps5-param' ? 'Copied JSON' : 'Copy param.json'}
                        </button>
                      </div>
                      <pre className="p-3 rounded-xl border border-white/[0.08] bg-[#2C2C2E]/60 text-[11px] font-mono text-[#F5F5F7] overflow-x-auto">
{`{
  "applicationCategoryType": 0,
  "contentId": "UP1477-PPSA01922_00-PROJECTROFFLINE0",
  "localizedParameters": {
    "defaultLanguage": "en-US",
    "en-US": { "titleName": "Project R Offline" }
  },
  "titleId": "PPSA01922",
  "contentVersion": "01.000.000"
}`}
                      </pre>
                    </div>
                  </div>
                </div>
              )}
            </section>
          ) : activeView === 'launcher' ? (
            <LauncherPanel vault={vault} onRefreshVault={loadVault} />
          ) : activeView === 'hybrid-dev' ? (
            <HybridDevHubPanel
              vault={vault}
              onRefreshVault={loadVault}
              onMutateVault={mutateVault}
            />
          ) : activeView === 'friends' ? (
            <FriendsPanel />
          ) : activeView === 'lobby' ? (
            <LobbyTabsPanel accountId={(vault?.accountId || '').trim()} />
          ) : activeView === 'lobby-bots' ? (
            <LobbyBotManagerPanel />
          ) : activeView === 'stw' ? (
            <StwHubPanel
              stwPowerLevel={vault?.stwPowerLevel ?? 145}
              stwTwinePeaksUnlocked={vault?.stwTwinePeaksUnlocked ?? true}
              stwMissions={stwMissions}
              onRefreshVault={loadVault}
            />
          ) : activeView === 'dataminer' ? (
            <DataminerStudioPanel
              ownedTemplateIds={ownedTemplateIds}
              unlockAllActive={unlockAllActive}
              onGrantToLocker={(templateId, name) =>
                mutateVault(
                  '/api/vault/grant',
                  { templateId, name },
                  `Granted ${name} to Locker.`,
                )
              }
            />
          ) : activeView === 'scope-matrix' ? (
            <section className="space-y-5">
              <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-3">
                <h2 className="text-base font-semibold text-white">Scope &amp; Exclusions Matrix (Implemented vs. Live-Service Limits)</h2>
                <p className="text-xs text-[#8E8E93] leading-relaxed">
                  Project R is a fully self-hosted preservation suite for Fortnite (<span className="font-mono text-[#F5F5F7]">OT1</span> through <span className="font-mono text-[#F5F5F7]">v44.10+</span>). Below is a clear breakdown of what works in-game when launched, what is intentionally excluded due to proprietary corporate live-service limitations, and why those limitations exist.
                </p>
              </div>

              <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl overflow-hidden">
                <div className="px-5 py-3 border-b border-white/[0.08] bg-[#2C2C2E]/40">
                  <h3 className="text-xs font-semibold text-white uppercase tracking-wider">Feature Support &amp; Technical Limitations</h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-white/[0.08] text-[11px] uppercase tracking-wider text-[#8E8E93] bg-[#2C2C2E]/30">
                        <th className="py-2.5 px-5 font-medium">Feature Area</th>
                        <th className="py-2.5 px-4 font-medium">Status</th>
                        <th className="py-2.5 px-5 font-medium">How Launching Works / Why It Is Excluded</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.07] text-xs">
                      <tr className="hover:bg-[#2C2C2E]/40">
                        <td className="py-3 px-5 font-medium text-white">Multi-Era HTTP/EOS MCP + XMPP</td>
                        <td className="py-3 px-4 text-white font-medium">Implemented</td>
                        <td className="py-3 px-5 text-[#E5E5EA]">Fully operational when launching the game. Local loopback server (:3551 / :3552) handles auth, EOS ticketing, and isolated redb 2.1 vaults without internet.</td>
                      </tr>
                      <tr className="hover:bg-[#2C2C2E]/40">
                        <td className="py-3 px-5 font-medium text-white">Lobby Bots (Local Backend)</td>
                        <td className="py-3 px-4 text-white font-medium">Implemented (local only)</td>
                        <td className="py-3 px-5 text-[#E5E5EA]">Virtual bots, Tokio worker pool, local party engine, presets, AES-256-GCM device-auth vault, portal dashboard, WebSocket <span className="font-mono text-[#F5F5F7]">/ws/lobby-bots</span>, and Discord <span className="font-mono text-[#F5F5F7]">/bot</span> commands. Bots stay on 127.0.0.1, local XMPP and SQLite; no Epic live party connection.</td>
                      </tr>
                      <tr className="hover:bg-[#2C2C2E]/40">
                        <td className="py-3 px-5 font-medium text-white">Creative 1.0 &amp; Playground LTM Fallback</td>
                        <td className="py-3 px-4 text-white font-medium">Implemented</td>
                        <td className="py-3 px-5 text-[#E5E5EA]">Fully operational in-game. Ships with 4 default starter maps (<span className="font-mono text-[#F5F5F7]">1111-1111-1111</span> through <span className="font-mono text-[#F5F5F7]">4444-4444-4444</span>), `.rv1map` ZIP sharing, and auto-save.</td>
                      </tr>
                      <tr className="hover:bg-[#2C2C2E]/40">
                        <td className="py-3 px-5 font-medium text-white">Locker V4 &amp; ShopAI Bundle Pricing</td>
                        <td className="py-3 px-4 text-white font-medium">Implemented</td>
                        <td className="py-3 px-5 text-[#E5E5EA]">Fully operational. Grants cosmetics and calculates partial-ownership bundle math instantly via portal or Discord bot without needing the game open.</td>
                      </tr>
                      <tr className="hover:bg-[#2C2C2E]/40">
                        <td className="py-3 px-5 font-medium text-white">C++20 Gameserver &amp; Bot Lobbies</td>
                        <td className="py-3 px-4 text-white font-medium">Implemented</td>
                        <td className="py-3 px-5 text-[#E5E5EA]">Fully operational at 60 Hz (:7777 UDP). Manages storm circles, bot pathfinding, and weapon stats in solo and LAN squad matches.</td>
                      </tr>
                      <tr className="hover:bg-[#2C2C2E]/40">
                        <td className="py-3 px-5 font-medium text-white">UEFN Live Discovery &amp; CDN Streaming</td>
                        <td className="py-3 px-4 text-red-400 font-medium">[LIVE-SERVICE EXCLUDED]</td>
                        <td className="py-3 px-5 text-[#8E8E93]">
                          <span className="text-white font-medium">Why it wasn't possible:</span> Requires Epic's proprietary cloud discovery APIs and cryptographic signature keys to stream `.utoc`/`.ucas` asset packs over official CDNs. <span className="text-[#E5E5EA] block mt-1">Workaround:</span> Replaced with our zero-CDN self-hosted Creative 1.0 &amp; Playground fallback engine with portable `.rv1map` ZIP blueprints.
                        </td>
                      </tr>
                      <tr className="hover:bg-[#2C2C2E]/40">
                        <td className="py-3 px-5 font-medium text-white">Boss / Vendor Behavior-Tree AI</td>
                        <td className="py-3 px-4 text-white font-medium">Implemented (Merged in Client)</td>
                        <td className="py-3 px-5 text-[#E5E5EA]">
                          <span className="text-white font-semibold">Launching Fortnite merges both systems and makes Epic's system work!</span> In-process <span className="font-mono text-[#F5F5F7]">ProjectR_GS.dll</span> hooks into live <span className="font-mono text-[#F5F5F7]">FortAthenaAIBotController</span> and <span className="font-mono text-[#F5F5F7]">FortAIPawn</span> objects, bridging our C++20 BT evaluator (<span className="font-mono text-[#F5F5F7]">boss_vendor_ai.hpp</span>) directly with the client's native <span className="font-mono text-[#F5F5F7]">.uasset</span> animations, audio, NavMesh pathfinding, gold-bar vendor transactions, and keycard/mythic loot drops in live matches.
                        </td>
                      </tr>
                      <tr className="hover:bg-[#2C2C2E]/40">
                        <td className="py-3 px-5 font-medium text-white">Commercial Vivox / EOS Cloud SFU Voice Servers</td>
                        <td className="py-3 px-4 text-red-400 font-medium">[LIVE-SERVICE EXCLUDED]</td>
                        <td className="py-3 px-5 text-[#8E8E93]">
                          <span className="text-white font-medium">Why it wasn't possible:</span> Proprietary enterprise corporate voice infrastructure. <span className="text-[#E5E5EA] block mt-1">Workaround:</span> Replaced with our zero-dependency self-hosted WebSocket/Opus voice relay (`server/voiceRelay.ts`).
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Online vs Offline Site Comparison Card */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-white">Offline Single-Player Site &amp; State</h3>
                    <span className="text-[11px] font-mono text-[#E5E5EA] px-2 py-0.5 rounded border border-white/[0.08] bg-[#2C2C2E]/60">
                      127.0.0.1:3000
                    </span>
                  </div>
                  <p className="text-xs text-[#8E8E93] leading-relaxed">
                    Designed for pure local solo play with zero internet required. Powered by <span className="font-mono text-[#F5F5F7]">offline_vault.redb</span>.
                  </p>
                  <ul className="text-xs text-[#E5E5EA] space-y-2 list-disc pl-4">
                    <li><strong className="text-white">Launching the game:</strong> Automatically merges Project R&apos;s C++20 engine with Epic&apos;s in-engine <span className="font-mono text-[#F5F5F7]">.uasset</span> controllers, NavMesh, and boss spawns.</li>
                    <li><strong className="text-white">Unlock All + STW:</strong> Unlocks only official released Fortnite items from your locker and modifies local vaults with zero risk to multiplayer saves.</li>
                    <li><strong className="text-white">Creative 1.0:</strong> Hub and 16 portals load and save locally with 12-digit codes and instant auto-save.</li>
                  </ul>
                </div>

                <div className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-white">Online Multiplayer Site &amp; State</h3>
                    <span className="text-[11px] font-mono text-[#E5E5EA] px-2 py-0.5 rounded border border-white/[0.08] bg-[#2C2C2E]/60">
                      Hosted / LAN IP
                    </span>
                  </div>
                  <p className="text-xs text-[#8E8E93] leading-relaxed">
                    Designed for squad play, LAN parties, and voice relay. Powered by <span className="font-mono text-[#F5F5F7]">online_vault.redb</span>.
                  </p>
                  <ul className="text-xs text-[#E5E5EA] space-y-2 list-disc pl-4">
                    <li><strong className="text-white">Strict Isolation:</strong> Offline modifications do not leak into online multiplayer, keeping shared lobbies fair and clean.</li>
                    <li><strong className="text-white">Voice &amp; Squads:</strong> Self-hosted HMAC Opus/PCM voice chat room relay (<span className="font-mono text-[#F5F5F7]">/ws/voice</span>) connects friends directly.</li>
                    <li><strong className="text-white">Shared Creative:</strong> Friends can enter your island codes or shared Hub portals across home LAN or VPN.</li>
                  </ul>
                </div>
              </div>
            </section>
          ) : (
            <section className="border border-white/[0.08] bg-[#1C1C1E] rounded-2xl overflow-hidden">
              <div className="px-5 py-4 border-b border-white/[0.08]">
                <h2 className="text-base font-semibold text-white">Project R Suite Architecture (OT1 – v44.10+)</h2>
                <p className="text-xs text-[#8E8E93] mt-0.5">
                  Strict loopback bindings across Rust, C++20 MSVC, and .NET 10 components supporting Online Test Alpha builds (OT1) through Current Season (v44.10+).
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-[11px] uppercase tracking-wider text-[#8E8E93] bg-[#2C2C2E]/40">
                      <th className="py-2.5 px-5 font-medium">Module</th>
                      <th className="py-2.5 px-4 font-medium">Artifact</th>
                      <th className="py-2.5 px-4 font-medium">Loopback / Host</th>
                      <th className="py-2.5 px-5 font-medium">Capabilities</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.07] text-xs">
                    {SUITE_MODULES.map((mod) => (
                      <tr key={mod.name} className="hover:bg-[#2C2C2E]/40">
                        <td className="py-3 px-5 font-mono font-medium text-white whitespace-nowrap">{mod.name}</td>
                        <td className="py-3 px-4 font-mono text-[#F5F5F7] whitespace-nowrap">{mod.output}</td>
                        <td className="py-3 px-4 font-mono tabular-nums text-[#E5E5EA] whitespace-nowrap">{mod.endpoint}</td>
                        <td className="py-3 px-5 text-[#8E8E93]">{mod.scope}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </main>

        <footer className="border-t border-white/[0.08] py-10 px-6 text-xs text-[#6e6e73]">
          <div className="max-w-[1180px] mx-auto flex flex-wrap items-center justify-between gap-4">
            <div>
              <span className="font-semibold text-[#f5f5f7]">Project R</span> · {RELEASE_VERSION} · Local-only &amp; private LAN sessions
            </div>
            <div className="flex flex-wrap items-center gap-5">
              <button type="button" onClick={() => navigateTo('home')} className="hover:text-[#f5f5f7] cursor-pointer">Home</button>
              <button type="button" onClick={() => navigateTo('locker-stats')} className="hover:text-[#f5f5f7] cursor-pointer">Locker</button>
              <button type="button" onClick={() => navigateTo('stw')} className="hover:text-[#f5f5f7] cursor-pointer">Save the World</button>
              <button type="button" onClick={() => navigateTo('lobby-bots')} className="hover:text-[#f5f5f7] cursor-pointer">Lobby Bots</button>
              <button type="button" onClick={() => navigateTo('dataminer')} className="hover:text-[#f5f5f7] cursor-pointer">Dataminer</button>
              <button type="button" onClick={() => navigateTo('download')} className="hover:text-[#f5f5f7] cursor-pointer">Download</button>
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
}
