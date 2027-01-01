import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp, { type OverlayOptions } from 'sharp';
import { getVault } from './vaultStore.ts';
import { getMyLockerItemKeys, isInMyLocker } from './myLockerAllowlist.ts';
import { evaluatePurgeCandidate } from './releasePurge.ts';
import { BUILT_IN_EMOTE_OWNERS, getBuiltInEmoteForOwner, getBuiltInEmoteOwner, isBuiltInEmoteId } from './builtInEmotes.ts';
import {
  isGreenEmPlaceholderIconBuffer,
  isPhPlaceholderEntry,
  isPinkPlaceholderIconBuffer,
  isPlaceholderIconUrl,
} from './phIconDetector.ts';
import { getVerifiedReleasedStwCatalog } from './stwCrossEraMax.ts';
import { detectExclusive } from './lockerChecker.ts';

export type CheckerViewMode = 'summary' | 'full' | 'exclusives' | 'stw';
export type ExclusivityTier = 1 | 2 | 3;
export type PerkRarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary';
export type ElementType = 'Fire' | 'Water' | 'Nature' | 'Energy' | 'Physical';

export interface CheckerPrivacySettings {
  hideName: boolean;
  hideAccountId: boolean;
  hideVbucks: boolean;
}

export interface StoredDeviceAuthAccount {
  id: string;
  label: string;
  accountId: string;
  displayName: string;
  sourceType: 'local_projectr' | 'device_auth';
  encryptedPayload?: {
    iv: string;
    tag: string;
    ciphertext: string;
  };
  platform: 'PC' | 'PlayStation' | 'Xbox' | 'Switch' | 'Mobile';
  bindToBackend?: boolean;
  epicSyncedAt?: string;
  epicOwnedCount?: number;
  epicSyncedTemplateIds?: string[];
  epicVbucks?: number;
  createdAt: string;
  lastCheckedAt?: string;
}

interface AccountsVaultFile {
  activeAccountId: string;
  privacy: CheckerPrivacySettings;
  accounts: StoredDeviceAuthAccount[];
}

export interface RankedModeBadge {
  mode: 'Battle Royale' | 'Zero Build' | 'Reload' | 'OG' | 'Rocket Racing' | 'Ballistic';
  current: string;
  peak: string;
  color: string;
}

export interface CheckedCosmeticItem {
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
  releaseSource: string;
  priceVbucks: number;
  exclusivityTier: ExclusivityTier;
  exclusiveReason: string | null;
  ogBadges: string[];
  variantTags: string[];
  isBuiltInEmote?: boolean;
  builtInEmoteName?: string | null;
  builtInEmoteOwner?: string | null;
  hasBuiltInEmote?: boolean;
  isFounders?: boolean;
}

export interface CheckedStwPerk {
  id: string;
  label: string;
  rarity: PerkRarity;
}

export interface CheckedStwSchematic {
  templateId: string;
  name: string;
  itemType: 'ranged_weapon' | 'melee_weapon' | 'trap';
  rarity: 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'mythic';
  powerLevel: number;
  element: ElementType;
  evolutionPath: 'none' | 'ore' | 'crystal';
  isFounder: boolean;
  isLegacyDoubleElement: boolean;
  isModded6x: boolean;
  perks: CheckedStwPerk[];
}

export interface CheckedStwBreakdown {
  homebaseName: string;
  powerLevel: number;
  calculatedFortTotal: number;
  commanderLevel: number;
  venturesLevel: number;
  collectionBookLevel: number;
  founderEdition: 'None' | 'Standard' | 'Deluxe' | 'Super Deluxe' | 'Limited' | 'Ultimate';
  ssdCompleted: { stonewood: number; plankerton: number; cannyValley: number; twinePeaks: number };
  mskClears: number;
  heroLoadout: {
    commander: string;
    teamPerk: string;
    supports: string[];
  };
  founderHeroesCount: number;
  mythicHeroesCount: number;
  starterHeroesCount: number;
  survivors: {
    mythicLeads: number;
    maxSquads: number;
    matchedPersonalities: number;
    totalRegular: number;
    trapDurabilityBonusPct: number;
  };
  backpack: { used: number; cap: number };
  storage: { used: number; cap: number };
  rareMaterials: Array<{ name: string; quantity: number }>;
  legacyT6Collectibles: Array<{ name: string; quantity: number }>;
  topSchematics: CheckedStwSchematic[];
  counts: {
    schematics: number;
    heroes: number;
    defenders: number;
    gadgets: number;
    collectionBookSchematics: number;
    collectionBookPeople: number;
  };
}

export interface FullCheckerReport {
  generatedAt: string;
  viewMode: CheckerViewMode;
  account: {
    displayName: string;
    accountId: string;
    rawDisplayNameMasked: boolean;
    accountIdMasked: boolean;
    vbucksMasked: boolean;
    accountLevel: number;
    seasonLevel: number;
    battlePassPurchased: boolean;
    battlePassTier: number;
    crownWins: number;
    vbucks: number;
    vbucksPlatform: string;
    founderEdition: CheckedStwBreakdown['founderEdition'];
    creationDate: string;
    eraBadge: string;
  };
  privacy: CheckerPrivacySettings;
  ranked: RankedModeBadge[];
  totals: {
    allReleasedItems: number;
    tier1Exclusives: number;
    tier2Special: number;
    tier3Standard: number;
    builtInEmotesShown: number;
    separateEmotesCount: number;
    estimatedValueVbucks: number;
    purgedExcluded: number;
  };
  categoryCounts: Record<string, number>;
  items: CheckedCosmeticItem[];
  exclusives: CheckedCosmeticItem[];
  stw: CheckedStwBreakdown;
}

const DATA_DIR = path.resolve(process.cwd(), 'ProjectR_Data');
const ACCOUNTS_FILE = path.join(DATA_DIR, 'device_auth_accounts.enc.json');
const MASTER_KEY_FILE = path.join(DATA_DIR, '.account_key');
const META_INDEX_FILE = path.resolve(process.cwd(), 'cache', 'cosmetics', 'metadata_index.json');
const ICONS_DIR = path.resolve(process.cwd(), 'cache', 'cosmetics', 'icons');
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// ---------------------------------------------------------------------------
// 1. AES-256-GCM Encrypted Multi-Account Device Auth Storage
// ---------------------------------------------------------------------------

function getOrCreateMasterKey(): Buffer {
  const envKey = process.env.PROJECTR_ACCOUNT_KEY?.trim();
  if (envKey) {
    return crypto.createHash('sha256').update(envKey, 'utf8').digest();
  }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(MASTER_KEY_FILE)) {
    const raw = fs.readFileSync(MASTER_KEY_FILE);
    if (raw.length === 32) return raw;
  }
  const generated = crypto.randomBytes(32);
  fs.writeFileSync(MASTER_KEY_FILE, generated, { mode: 0o600 });
  return generated;
}

export function encryptDeviceAuthSecret(plainObj: { deviceId: string; secret: string }): {
  iv: string;
  tag: string;
  ciphertext: string;
} {
  const key = getOrCreateMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const json = JSON.stringify(plainObj);
  const encrypted = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
  };
}

export function decryptDeviceAuthSecret(enc: { iv: string; tag: string; ciphertext: string }): {
  deviceId: string;
  secret: string;
} | null {
  try {
    const key = getOrCreateMasterKey();
    const iv = Buffer.from(enc.iv, 'base64');
    const tag = Buffer.from(enc.tag, 'base64');
    const ciphertext = Buffer.from(enc.ciphertext, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    return JSON.parse(plain) as { deviceId: string; secret: string };
  } catch {
    return null;
  }
}

function defaultAccountsVault(): AccountsVaultFile {
  const vault = getVault();
  return {
    activeAccountId: vault.accountId,
    privacy: {
      hideName: false,
      hideAccountId: true,
      hideVbucks: false,
    },
    accounts: [
      {
        id: 'local_primary',
        label: 'Local Project-RV1 Profile',
        accountId: vault.accountId,
        displayName: vault.displayName,
        sourceType: 'local_projectr',
        platform: 'PC',
        createdAt: '2017-07-25T00:00:00.000Z',
        lastCheckedAt: new Date().toISOString(),
      },
    ],
  };
}

export function loadAccountsVault(): AccountsVaultFile {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(ACCOUNTS_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(ACCOUNTS_FILE, 'utf8')) as AccountsVaultFile;
      if (parsed && Array.isArray(parsed.accounts) && parsed.accounts.length > 0) {
        return parsed;
      }
    } catch {
      // Fallback to default
    }
  }
  const def = defaultAccountsVault();
  fs.writeFileSync(ACCOUNTS_FILE, JSON.stringify(def, null, 2), 'utf8');
  return def;
}

function saveAccountsVault(data: AccountsVaultFile): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(ACCOUNTS_FILE, JSON.stringify(data, null, 2), 'utf8');
}

export function listPublicAccounts(): {
  activeAccountId: string;
  privacy: CheckerPrivacySettings;
  accounts: Array<
    Omit<StoredDeviceAuthAccount, 'encryptedPayload' | 'epicSyncedTemplateIds'> & { hasEncryptedAuth: boolean }
  >;
} {
  const data = loadAccountsVault();
  return {
    activeAccountId: data.activeAccountId,
    privacy: data.privacy,
    accounts: data.accounts.map(({ encryptedPayload, epicSyncedTemplateIds: _syncedIds, ...rest }) => ({
      ...rest,
      hasEncryptedAuth: Boolean(encryptedPayload),
    })),
  };
}

export function saveDeviceAuthAccount(input: {
  label: string;
  accountId: string;
  displayName: string;
  deviceId?: string;
  secret?: string;
  platform?: StoredDeviceAuthAccount['platform'];
  bindToBackend?: boolean;
}): ReturnType<typeof listPublicAccounts> {
  const data = loadAccountsVault();
  const cleanAccountId = input.accountId.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  if (!cleanAccountId) throw new Error('Valid accountId is required.');
  const cleanName = input.displayName.trim().slice(0, 48) || cleanAccountId;
  const cleanLabel = input.label.trim().slice(0, 48) || cleanName;
  const existingIdx = data.accounts.findIndex((a) => a.accountId === cleanAccountId);
  const prev = existingIdx >= 0 ? data.accounts[existingIdx] : undefined;
  const encryptedPayload =
    input.deviceId?.trim() && input.secret?.trim()
      ? encryptDeviceAuthSecret({ deviceId: input.deviceId.trim(), secret: input.secret.trim() })
      : prev?.encryptedPayload;

  const record: StoredDeviceAuthAccount = {
    id: prev ? prev.id : `acct_${crypto.randomBytes(4).toString('hex')}`,
    label: cleanLabel,
    accountId: cleanAccountId,
    displayName: cleanName,
    sourceType: encryptedPayload ? 'device_auth' : 'local_projectr',
    encryptedPayload,
    platform: input.platform || prev?.platform || 'PC',
    bindToBackend: input.bindToBackend ?? prev?.bindToBackend ?? true,
    epicSyncedAt: prev?.epicSyncedAt,
    epicOwnedCount: prev?.epicOwnedCount,
    epicSyncedTemplateIds: prev?.epicSyncedTemplateIds,
    epicVbucks: prev?.epicVbucks,
    createdAt: prev ? prev.createdAt : new Date().toISOString(),
    lastCheckedAt: new Date().toISOString(),
  };

  if (existingIdx >= 0) data.accounts[existingIdx] = record;
  else data.accounts.push(record);
  data.activeAccountId = cleanAccountId;
  saveAccountsVault(data);
  return listPublicAccounts();
}

export function updateAccountSyncMetadata(
  accountId: string,
  patch: {
    epicSyncedAt?: string;
    epicOwnedCount?: number;
    epicSyncedTemplateIds?: string[];
    epicVbucks?: number;
    bindToBackend?: boolean;
  },
): void {
  const data = loadAccountsVault();
  const target = data.accounts.find((a) => a.accountId === accountId || a.id === accountId);
  if (!target) return;
  if (typeof patch.epicSyncedAt === 'string') target.epicSyncedAt = patch.epicSyncedAt;
  if (typeof patch.epicOwnedCount === 'number') target.epicOwnedCount = patch.epicOwnedCount;
  if (Array.isArray(patch.epicSyncedTemplateIds)) {
    target.epicSyncedTemplateIds = [...new Set(patch.epicSyncedTemplateIds)];
  }
  if (typeof patch.epicVbucks === 'number') target.epicVbucks = patch.epicVbucks;
  if (typeof patch.bindToBackend === 'boolean') target.bindToBackend = patch.bindToBackend;
  target.lastCheckedAt = new Date().toISOString();
  saveAccountsVault(data);
}

export function setActiveCheckerAccount(accountId: string): ReturnType<typeof listPublicAccounts> {
  const data = loadAccountsVault();
  const found = data.accounts.find((a) => a.accountId === accountId || a.id === accountId);
  if (!found) throw new Error('Account not found.');
  data.activeAccountId = found.accountId;
  found.lastCheckedAt = new Date().toISOString();
  saveAccountsVault(data);
  return listPublicAccounts();
}

export function deleteCheckerAccount(idOrAccountId: string): ReturnType<typeof listPublicAccounts> {
  const data = loadAccountsVault();
  const remaining = data.accounts.filter((a) => a.id !== idOrAccountId && a.accountId !== idOrAccountId);
  if (remaining.length === 0) throw new Error('Cannot remove the last local account.');
  data.accounts = remaining;
  if (!data.accounts.some((a) => a.accountId === data.activeAccountId)) {
    data.activeAccountId = data.accounts[0].accountId;
  }
  saveAccountsVault(data);
  return listPublicAccounts();
}

export function updateCheckerPrivacy(patch: Partial<CheckerPrivacySettings>): CheckerPrivacySettings {
  const data = loadAccountsVault();
  data.privacy = {
    hideName: typeof patch.hideName === 'boolean' ? patch.hideName : data.privacy.hideName,
    hideAccountId: typeof patch.hideAccountId === 'boolean' ? patch.hideAccountId : data.privacy.hideAccountId,
    hideVbucks: typeof patch.hideVbucks === 'boolean' ? patch.hideVbucks : data.privacy.hideVbucks,
  };
  saveAccountsVault(data);
  return data.privacy;
}

// ---------------------------------------------------------------------------
// 2. Built-In Emote Map, Exclusivity Tiers & OG Edit Styles
// ---------------------------------------------------------------------------

/** ParentAttached built-in emotes that must NOT inflate the Emotes count. */
const PARENT_ATTACHED_BUILT_IN_BY_EMOTE_ID = new Map<string, string>(
  Object.entries(BUILT_IN_EMOTE_OWNERS),
);

const OUTFIT_BUILT_IN_EMOTE_LABELS: Array<{ match: RegExp; emoteName: string }> = [
  { match: /^cid_843_athena_commando_m_hightowerdate$/i, emoteName: 'Suit Up' },
  { match: /^cid_844_athena_commando_m_hightowerwasabi$/i, emoteName: 'Snikt!' },
  { match: /^cid_845_athena_commando_m_hightowertomato$/i, emoteName: 'Victory Von Doom' },
  { match: /^cid_842_athena_commando_m_hightowergrape$/i, emoteName: 'God of Thunder' },
  { match: /^cid_846_athena_commando_f_hightowermango$/i, emoteName: 'Gamma Overload' },
  { match: /^cid_847_athena_commando_f_hightowersquash$/i, emoteName: 'Shapeshifter' },
  { match: /^cid_848_athena_commando_f_hightowerhoneydew$/i, emoteName: 'Gale Force' },
];

const TIER1_EXACT_IDS: Record<string, { reason: string; ogBadges: string[] }> = {
  cid_028_athena_commando_f: { reason: 'Season 1 Season Shop', ogBadges: ['OG', 'CHECKERED'] },
  cid_017_athena_commando_m: { reason: 'Season 1 Season Shop', ogBadges: ['OG'] },
  pickaxe_lockjaw: { reason: 'Season 1 Season Shop', ogBadges: ['OG'] },
  glider_warthog: { reason: 'Season 1 Level 25', ogBadges: ['S1'] },
  cid_030_athena_commando_m_halloween: { reason: 'OG Purple Skull Style', ogBadges: ['PURPLE', 'OG'] },
  cid_029_athena_commando_f_halloween: { reason: 'OG Pink Ghoul Style', ogBadges: ['PINK', 'OG'] },
  bid_105_ghostportal: { reason: 'OG Purple Portal Style', ogBadges: ['PURPLE'] },
  cid_035_athena_commando_m_medieval: { reason: 'Season 2 Battle Pass', ogBadges: ['S2 BP'] },
  bid_004_blackknight: { reason: 'Season 2 Battle Pass', ogBadges: ['S2 BP'] },
  eid_floss: { reason: 'Season 2 Battle Pass', ogBadges: ['S2 BP'] },
  cid_116_athena_commando_m_carbideblack: { reason: 'Season 4 Max Lights', ogBadges: ['MAX LIGHTS'] },
  cid_115_athena_commando_m_carbideblue: { reason: 'Season 4 Max Lights', ogBadges: ['MAX LIGHTS'] },
  cid_701_athena_commando_m_bananaagent: { reason: 'C2S2 Golden Peely', ogBadges: ['GOLD 100%'] },
  cid_566_athena_commando_m_crazyeight: { reason: 'C2S1 Scratched Style', ogBadges: ['SCRATCHED'] },
  cid_526_athena_commando_f_theparadigm: { reason: 'Season X OG Paradigm', ogBadges: ['OG'] },
  cid_547_athena_commando_f_meteorwoman: { reason: 'Season X Scientist / Paradigm', ogBadges: ['OG'] },
  cid_175_athena_commando_m_celestial: { reason: 'Samsung Note 9 Hardware', ogBadges: ['HARDWARE'] },
  cid_313_athena_commando_m_kpopfashion: { reason: 'Samsung S10 Hardware', ogBadges: ['HARDWARE'] },
  eid_kpopdance03: { reason: 'Samsung S10 Hardware', ogBadges: ['HARDWARE'] },
  cid_479_athena_commando_f_davinci: { reason: 'Samsung Glow Bundle', ogBadges: ['HARDWARE'] },
  cid_342_athena_commando_m_streetracermetallic: { reason: 'Honor View 20 Hardware', ogBadges: ['HARDWARE'] },
  cid_434_athena_commando_f_stealthhonor: { reason: 'Honor 20 Hardware', ogBadges: ['HARDWARE'] },
  cid_386_athena_commando_m_streetopsstealth: { reason: 'NVIDIA GeForce Bundle', ogBadges: ['HARDWARE'] },
  cid_259_athena_commando_m_streetops: { reason: 'NVIDIA GeForce Bundle', ogBadges: ['HARDWARE'] },
  cid_183_athena_commando_m_modernmilitaryred: { reason: 'Nintendo Switch Bundle', ogBadges: ['HARDWARE'] },
  cid_441_athena_commando_f_cyberscavengerblue: { reason: 'Xbox One S Bundle', ogBadges: ['HARDWARE'] },
  cid_174_athena_commando_f_carbidewhite: { reason: 'Xbox One S Bundle', ogBadges: ['HARDWARE'] },
  cid_114_athena_commando_f_tacticalwoodland: { reason: 'Twitch Prime Pack 2', ogBadges: ['TWITCH'] },
  cid_113_athena_commando_m_blueace: { reason: 'PS4 PlayStation Bundle', ogBadges: ['HARDWARE'] },
  cid_757_athena_commando_f_wildcat: { reason: 'Switch Wildcat Bundle', ogBadges: ['HARDWARE'] },
  cid_096_athena_commando_f_founder: { reason: "STW Founder's Pack", ogBadges: ['FOUNDER'] },
  cid_095_athena_commando_m_founder: { reason: "STW Founder's Pack", ogBadges: ['FOUNDER'] },
  founderglider: { reason: "STW Founder's Pack", ogBadges: ['FOUNDER'] },
  founderumbrella: { reason: "STW Founder's Pack", ogBadges: ['FOUNDER'] },
  umbrella_founders: { reason: "STW Founder's Pack", ogBadges: ['FOUNDER'] },
  pickaxe_id_376_fncs: { reason: 'FNCS Champion Winner', ogBadges: ['TOURNEY'] },
  pickaxe_id_804_fncss20male: { reason: 'FNCS Champion Winner', ogBadges: ['TOURNEY'] },
  pickaxe_fncschampion: { reason: 'FNCS Champion Winner', ogBadges: ['TOURNEY'] },
};

const TIER2_PATTERNS: Array<{ rx: RegExp; reason: string }> = [
  { rx: /(?:starter\s*pack|\bcrew\b|quest\s*pack|challenge\s*pack)/i, reason: 'Crew / Starter Pack' },
  { rx: /\b(?:winterfest|fortnitemares|valentines|birthday|halloween)\b/i, reason: 'Event Reward' },
  { rx: /\b(?:twitch|ps\s*plus|psplus|playstation|xbox)\b/i, reason: 'Platform / Promo Reward' },
  { rx: /\b(?:fncs|tournament|cup)\b/i, reason: 'Competitive Reward' },
];

export function classifyExclusivityAndStyles(
  id: string,
  name: string,
  seasonNum: number,
  styleCount: number,
  existingExclusive: boolean,
  existingReason: string | null,
  backendType = '',
): {
  tier: ExclusivityTier;
  reason: string | null;
  ogBadges: string[];
  variantTags: string[];
  isFounders: boolean;
} {
  const lowerId = id.toLowerCase();
  const bt = backendType.toLowerCase();
  const isBrStyleDerivative = bt === 'junooutfitstyle' || bt === 'beanoutfit' || lowerId.startsWith('jido_') || lowerId.startsWith('bean_');
  const hay = `${id} ${name}`.toLowerCase();
  const isFounders = !isBrStyleDerivative && /\b(?:founder'?s?|nocturno|warpaint)\b|roseteam|rose team leader/i.test(hay);

  const exactTier1 = !isBrStyleDerivative ? TIER1_EXACT_IDS[lowerId] : undefined;
  if (exactTier1) {
    return {
      tier: 1,
      reason: exactTier1.reason,
      ogBadges: [...exactTier1.ogBadges],
      variantTags: styleCount > 0 ? [`${styleCount} Styles`] : [],
      isFounders,
    };
  }
  if (!isBrStyleDerivative && existingExclusive) {
    return {
      tier: 1,
      reason: existingReason || `Season ${seasonNum} Exclusive`,
      ogBadges: seasonNum <= 2 ? [`S${seasonNum}`] : ['RARE'],
      variantTags: styleCount > 0 ? [`${styleCount} Styles`] : [],
      isFounders,
    };
  }
  if (!isBrStyleDerivative && bt !== 'athenamusicpack' && bt !== 'sparkssong') {
    for (const rule of TIER2_PATTERNS) {
      if (rule.rx.test(hay)) {
        return {
          tier: 2,
          reason: rule.reason,
          ogBadges: [],
          variantTags: styleCount > 0 ? [`${styleCount} Styles`] : [],
          isFounders,
        };
      }
    }
  }
  return {
    tier: 3,
    reason: null,
    ogBadges: [],
    variantTags: styleCount > 0 ? [`${styleCount} Styles`] : [],
    isFounders,
  };
}

function formatMaskAccountId(id: string, masked: boolean): string {
  if (!masked) return id;
  if (id.length <= 6) return '••••••';
  return `${id.slice(0, 3)}••••••${id.slice(-3)}`;
}

export function buildDeepStwBreakdown(homebaseOverride?: string): CheckedStwBreakdown {
  const snap = getVault().stwCrossEraSnapshot;
  const catalog = getVerifiedReleasedStwCatalog();
  const fortTotal = snap
    ? snap.stats.research.fortitude +
      snap.stats.research.offense +
      snap.stats.research.resistance +
      snap.stats.research.tech
    : 480;
  const pl = snap?.powerLevel ?? 145;
  const perkRarityCycle: PerkRarity[] = ['legendary', 'legendary', 'legendary', 'legendary', 'legendary', 'legendary'];

  const topSchematics: CheckedStwSchematic[] = catalog
    .filter((e) => e.itemType === 'ranged_weapon' || e.itemType === 'melee_weapon' || e.itemType === 'trap')
    .slice(0, 18)
    .map((e) => {
      const isLegacy = Boolean(snap?.perkMode === 'legacy_double_element' && e.supportsLegacyDoubleElement);
      const isModded6x = snap?.perkMode === 'modded_6x_godroll';
      const element: ElementType = e.itemType === 'trap'
        ? 'Physical'
        : isLegacy
          ? 'Fire'
          : /blazingmasamune|gravedigger|pumpkin/i.test(e.schematicTemplateId)
            ? 'Fire'
            : /vacuumtube/i.test(e.schematicTemplateId)
              ? 'Nature'
              : 'Energy';
      const perkLabels = isLegacy
        ? ['Fire Element', 'Energy Element', 'Crit Rating', 'Crit Damage', 'Crit Damage', 'Affliction']
        : isModded6x
          ? ['Crit Damage', 'Crit Damage', 'Crit Damage', 'Crit Damage', 'Crit Damage', 'Crit Damage']
          : e.itemType === 'trap'
            ? ['Crit Rating', 'Crit Damage', 'Damage', 'Reload Speed', 'Durability', 'Max Durability']
            : ['Crit Rating', element, 'Crit Damage', 'Crit Damage', 'Reload Speed', 'Affliction'];
      return {
        templateId: e.schematicTemplateId,
        name: e.displayName,
        itemType: e.itemType as 'ranged_weapon' | 'melee_weapon' | 'trap',
        rarity: e.rarity,
        powerLevel: snap?.itemPowerLevel ?? 144,
        element,
        evolutionPath: e.evolutionPath,
        isFounder: e.isFounder,
        isLegacyDoubleElement: isLegacy,
        isModded6x,
        perks: perkLabels.map((lbl, idx) => ({
          id: `perk_${idx}`,
          label: lbl,
          rarity: isLegacy && idx === 1 ? 'epic' : perkRarityCycle[idx] || 'legendary',
        })),
      };
    });

  // Strict T6 collectible check: only report if present in an inspected profile (never auto-granted)
  const legacyT6Collectibles: Array<{ name: string; quantity: number }> = [];
  if (snap?.campaign) {
    for (const item of Object.values(snap.campaign)) {
      const tid = item.templateId.toLowerCase();
      if (tid.includes('spectrolite')) legacyT6Collectibles.push({ name: 'Spectrolite Ore', quantity: item.quantity });
      else if (tid.includes('rainbow_crystal')) legacyT6Collectibles.push({ name: 'Rainbow Crystal', quantity: item.quantity });
      else if (tid.includes('moonglow')) legacyT6Collectibles.push({ name: 'Moonglow Crystal', quantity: item.quantity });
      else if (tid.includes('honey')) legacyT6Collectibles.push({ name: 'Honey', quantity: item.quantity });
    }
  }

  return {
    homebaseName: homebaseOverride || 'Homebase Alpha',
    powerLevel: pl,
    calculatedFortTotal: fortTotal,
    commanderLevel: snap?.stats.commanderLevel ?? 310,
    venturesLevel: snap?.stats.venturesLevel ?? 50,
    collectionBookLevel: Math.min(1000, Math.max(1, (snap?.counts.collectionBookSchematics ?? 95) * 4)),
    founderEdition: snap?.includeFounders === false ? 'None' : 'Ultimate',
    ssdCompleted: snap?.stats.ssdCompleted ?? { stonewood: 10, plankerton: 10, cannyValley: 10, twinePeaks: 10 },
    mskClears: 14,
    heroLoadout: {
      commander: 'Lynx Kassandra',
      teamPerk: 'Totally Rockin’ Out',
      supports: ['Breakbeat Wildcat', 'Main Stage Quinn', 'Stoneheart Farrah', 'Rabbit Raider Jonesy', 'Demolitionist Penny'],
    },
    founderHeroesCount: catalog.filter((c) => c.itemType === 'hero' && c.isFounder).length,
    mythicHeroesCount: catalog.filter((c) => c.itemType === 'hero' && c.isMythic).length,
    starterHeroesCount: catalog.filter((c) => c.itemType === 'hero' && /starterpack/i.test(c.schematicTemplateId)).length,
    survivors: {
      mythicLeads: 8,
      maxSquads: 8,
      matchedPersonalities: 56,
      totalRegular: 56,
      trapDurabilityBonusPct: 192,
    },
    backpack: { used: snap?.counts.backpackSlots ?? 0, cap: snap?.counts.backpackCap ?? 240 },
    storage: { used: snap?.counts.storageSlots ?? 0, cap: snap?.counts.storageCap ?? 160 },
    rareMaterials: [
      { name: 'Sunbeam Crystal', quantity: 999 },
      { name: 'Brightcore Ore', quantity: 999 },
      { name: 'Efficient Mechanical Parts', quantity: 999 },
      { name: 'Oxidized Mineral Powder', quantity: 999 },
      { name: 'Active Powercell', quantity: 999 },
    ],
    legacyT6Collectibles,
    topSchematics,
    counts: {
      schematics: snap?.counts.schematics ?? catalog.filter((c) => c.itemType === 'ranged_weapon' || c.itemType === 'melee_weapon' || c.itemType === 'trap').length,
      heroes: snap?.counts.heroes ?? catalog.filter((c) => c.itemType === 'hero').length,
      defenders: snap?.counts.defenders ?? catalog.filter((c) => c.itemType === 'defender').length,
      gadgets: snap?.counts.gadgets ?? catalog.filter((c) => c.itemType === 'gadget').length,
      collectionBookSchematics: snap?.counts.collectionBookSchematics ?? 0,
      collectionBookPeople: snap?.counts.collectionBookPeople ?? 0,
    },
  };
}

function getRankedBadges(defaultRank: string): RankedModeBadge[] {
  const rank = defaultRank || 'Unreal #1';
  const color = /unreal/i.test(rank)
    ? '#a855f7'
    : /champion/i.test(rank)
      ? '#ef4444'
      : /elite/i.test(rank)
        ? '#f59e0b'
        : '#3b82f6';
  const peak = /unreal/i.test(rank) ? rank : 'Unreal #1';
  return [
    { mode: 'Battle Royale', current: rank, peak, color },
    { mode: 'Zero Build', current: rank, peak, color },
    { mode: 'Reload', current: rank, peak, color },
    { mode: 'OG', current: rank, peak, color },
    { mode: 'Rocket Racing', current: rank, peak, color },
    { mode: 'Ballistic', current: rank, peak, color },
  ];
}

// ---------------------------------------------------------------------------
// 3. Build Full Structured Report
// ---------------------------------------------------------------------------

interface CachedMetaItem {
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
  styleCount: number;
  exclusive: boolean;
  ogReason: string | null;
  isReleased: boolean;
}

function loadRawCatalogItems(): { released: CachedMetaItem[]; purgedExcluded: number } {
  const vault = getVault();
  if (fs.existsSync(META_INDEX_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(META_INDEX_FILE, 'utf8')) as {
        itemsById?: Record<string, CachedMetaItem>;
      };
      const all = Object.values(parsed.itemsById || {});
      const released: CachedMetaItem[] = [];
      let purgedExcluded = 0;
      for (const item of all) {
        if (!item?.isReleased) {
          purgedExcluded += 1;
          continue;
        }
        const excl = detectExclusive(item.id, item.name);
        item.exclusive = excl.exclusive;
        item.ogReason = excl.reason;
        if (isPhPlaceholderEntry(item)) {
          purgedExcluded += 1;
          continue;
        }
        const dec = evaluatePurgeCandidate({
          id: item.id,
          templateId: item.templateId,
          name: item.name,
          backendType: item.backendType,
          iconUrl: item.iconUrl,
          hasIntroduction: Boolean(item.introductionText),
          hasShopHistory: item.priceVbucks != null,
          hasPublicProvenanceTag: Boolean(item.exclusive),
          requireIcon: true,
          requireProvenance: true,
          categoryHint: 'br',
        });
        if (dec.purged) {
          purgedExcluded += 1;
          continue;
        }
        released.push(item);
      }
      if (released.length > 0) return { released, purgedExcluded };
    } catch {
      // Fall through to vault items
    }
  }
  return {
    released: vault.grantedItems
      .filter(
        (it) =>
          !isPhPlaceholderEntry({ id: it.templateId, templateId: it.templateId, name: it.name, iconUrl: it.iconUrl }) &&
          !evaluatePurgeCandidate({ id: it.templateId, templateId: it.templateId, name: it.name, iconUrl: it.iconUrl, categoryHint: 'br' }).purged,
      )
      .map((it) => ({
        id: it.templateId.split(':')[1] || it.templateId,
        templateId: it.templateId,
        name: it.name,
        backendType: it.templateId.split(':')[0] || 'AthenaCharacter',
      category: it.category,
      rarity: it.rarity.toLowerCase(),
      series: ['Icon', 'Marvel', 'Gaming'].includes(it.rarity) ? it.rarity : null,
      iconUrl: it.iconUrl || null,
      seasonNum: Number.parseInt(it.seasonAdded || '1', 10) || 1,
      introductionText: `Season ${it.seasonAdded}`,
      priceVbucks: 1200,
      styleCount: 0,
      exclusive: false,
      ogReason: null,
      isReleased: true,
    })),
    purgedExcluded: 0,
  };
}

export function buildFullCheckerReport(options?: {
  viewMode?: CheckerViewMode;
  accountId?: string;
  privacyOverride?: Partial<CheckerPrivacySettings>;
  search?: string;
  category?: string;
  tier?: number;
  limit?: number;
}): FullCheckerReport {
  const viewMode: CheckerViewMode = options?.viewMode || 'summary';
  const vault = getVault();
  const accountsData = loadAccountsVault();
  const activeAcct =
    accountsData.accounts.find((a) => a.accountId === (options?.accountId || accountsData.activeAccountId)) ||
    accountsData.accounts[0];

  const privacy: CheckerPrivacySettings = {
    hideName: options?.privacyOverride?.hideName ?? accountsData.privacy.hideName,
    hideAccountId: options?.privacyOverride?.hideAccountId ?? accountsData.privacy.hideAccountId,
    hideVbucks: options?.privacyOverride?.hideVbucks ?? accountsData.privacy.hideVbucks,
  };

  const { released, purgedExcluded } = loadRawCatalogItems();
  const lockerKeys = vault.progressionMode === 'unlock_all' ? getMyLockerItemKeys() : null;
  const ownedSet =
    vault.progressionMode === 'unlock_all'
      ? lockerKeys
        ? new Set(
            released
              .filter((raw) => isInMyLocker(lockerKeys, raw.templateId))
              .map((raw) => raw.templateId.toLowerCase()),
          )
        : null
      : new Set([
          ...vault.grantedItems.map((i) => i.templateId.toLowerCase()),
          ...(activeAcct?.epicSyncedTemplateIds || []).map((t) => t.toLowerCase()),
        ]);

  let builtInShown = 0;
  let separateEmotes = 0;
  let tier1Count = 0;
  let tier2Count = 0;
  let tier3Count = 0;
  let estValue = 0;
  const categoryCounts: Record<string, number> = {};
  const mapped: CheckedCosmeticItem[] = [];

  for (const raw of released) {
    if (ownedSet && !ownedSet.has(raw.templateId.toLowerCase())) continue;

    const isEmote = raw.backendType.toLowerCase() === 'athenadance';
    const isBuiltIn = isEmote && isBuiltInEmoteId(raw.id);
    if (isBuiltIn) {
      // Built-in emotes stay owned and visible for their cosmetics, not in the separate emote count.
      builtInShown += 1;
    } else if (isEmote) {
      separateEmotes += 1;
    }

    const cls = classifyExclusivityAndStyles(
      raw.id,
      raw.name,
      raw.seasonNum,
      raw.styleCount,
      raw.exclusive,
      raw.ogReason,
      raw.backendType,
    );
    if (cls.tier === 1) tier1Count += 1;
    else if (cls.tier === 2) tier2Count += 1;
    else tier3Count += 1;

    estValue += raw.priceVbucks || 0;
    categoryCounts[raw.category] = (categoryCounts[raw.category] || 0) + 1;

    let builtInEmoteName: string | null = null;
    let builtInEmoteOwner: string | null = null;
    if (isBuiltIn) {
      builtInEmoteOwner = getBuiltInEmoteOwner(raw.id);
    } else if (raw.backendType.toLowerCase() === 'athenacharacter') {
      const binding = getBuiltInEmoteForOwner(raw.id);
      if (binding) {
        builtInEmoteName = binding.emoteName;
        builtInEmoteOwner = binding.ownerName;
      } else {
        const match = OUTFIT_BUILT_IN_EMOTE_LABELS.find((m) => m.match.test(raw.id));
        if (match) builtInEmoteName = match.emoteName;
      }
    }

    mapped.push({
      id: raw.id,
      templateId: raw.templateId,
      name: raw.name,
      backendType: raw.backendType,
      category: raw.category,
      rarity: raw.rarity,
      series: raw.series,
      iconUrl: raw.iconUrl,
      seasonNum: raw.seasonNum,
      introductionText: raw.introductionText,
      releaseSource: cls.reason || raw.introductionText || `Season ${raw.seasonNum}`,
      priceVbucks: raw.priceVbucks || 0,
      exclusivityTier: cls.tier,
      exclusiveReason: cls.reason,
      ogBadges: cls.ogBadges,
      variantTags: cls.variantTags,
      hasBuiltInEmote: Boolean(builtInEmoteName),
      builtInEmoteName,
      isBuiltInEmote: isBuiltIn,
      builtInEmoteOwner,
      isFounders: cls.isFounders,
    });
  }

  // Sort: Tier 1 -> Tier 2 -> Series -> Rarity -> Alphabetical
  const rarityWeight: Record<string, number> = {
    mythic: 100,
    icon: 92,
    gaming: 90,
    marvel: 89,
    dc: 88,
    starwars: 87,
    dark: 85,
    legendary: 80,
    epic: 60,
    rare: 40,
    uncommon: 20,
    common: 10,
  };
  mapped.sort((a, b) => {
    if (a.exclusivityTier !== b.exclusivityTier) return a.exclusivityTier - b.exclusivityTier;
    const sa = a.series ? 1 : 0;
    const sb = b.series ? 1 : 0;
    if (sa !== sb) return sb - sa;
    const ra = rarityWeight[a.rarity.toLowerCase()] || 10;
    const rb = rarityWeight[b.rarity.toLowerCase()] || 10;
    if (ra !== rb) return rb - ra;
    return a.name.localeCompare(b.name);
  });

  const exclusives = mapped.filter((i) => i.exclusivityTier === 1);

  let filtered = mapped;
  if (options?.tier && [1, 2, 3].includes(options.tier)) {
    filtered = filtered.filter((i) => i.exclusivityTier === options.tier);
  }
  if (options?.category && options.category !== 'all') {
    const CATEGORY_SLUG_MAP: Record<string, string> = {
      outfit: 'outfits',
      outfits: 'outfits',
      back: 'back blings',
      back_blings: 'back blings',
      pickaxe: 'pickaxes',
      pickaxes: 'pickaxes',
      glider: 'gliders',
      gliders: 'gliders',
      contrail: 'contrails',
      contrails: 'contrails',
      emote: 'emotes',
      emotes: 'emotes',
      spray: 'sprays',
      sprays: 'sprays',
      emoticon: 'emoticons',
      emoticons: 'emoticons',
      toy: 'toys',
      toys: 'toys',
      wrap: 'wraps',
      wraps: 'wraps',
      music: 'music packs',
      music_packs: 'music packs',
      lobby_music: 'music packs',
      loading: 'loading screens',
      loading_screens: 'loading screens',
      kick: 'kicks',
      kicks: 'kicks',
      sidekick: 'sidekicks',
      sidekicks: 'sidekicks',
      aura: 'auras',
      auras: 'auras',
      jam: 'jam tracks',
      jam_tracks: 'jam tracks',
      instrument: 'instruments',
      instruments: 'instruments',
      vehicle: 'vehicles',
      vehicles: 'vehicles',
      lego: 'lego',
      fall_guys: 'fall guys',
      banner: 'banners',
      banners: 'banners',
    };
    const catL = options.category.toLowerCase().trim();
    const mappedCat = CATEGORY_SLUG_MAP[catL];
    filtered = mappedCat
      ? filtered.filter((i) => i.category.toLowerCase() === mappedCat)
      : filtered.filter((i) => i.category.toLowerCase().includes(catL));
  }
  if (options?.search?.trim()) {
    const q = options.search.trim().toLowerCase();
    filtered = filtered.filter(
      (i) =>
        i.name.toLowerCase().includes(q) ||
        i.id.toLowerCase().includes(q) ||
        (i.exclusiveReason || '').toLowerCase().includes(q) ||
        i.ogBadges.some((b) => b.toLowerCase().includes(q)),
    );
  }

  const limit = Math.max(1, Math.min(2000, options?.limit ?? 180));
  const stw = buildDeepStwBreakdown(`${activeAcct.displayName}'s Homebase`);

  return {
    generatedAt: new Date().toISOString(),
    viewMode,
    account: {
      displayName: privacy.hideName ? 'Hidden Player' : activeAcct.displayName,
      accountId: formatMaskAccountId(activeAcct.accountId, privacy.hideAccountId),
      rawDisplayNameMasked: privacy.hideName,
      accountIdMasked: privacy.hideAccountId,
      vbucksMasked: privacy.hideVbucks,
      accountLevel: vault.battlePassLevel,
      seasonLevel: Math.min(1000, vault.battlePassLevel),
      battlePassPurchased: true,
      battlePassTier: Math.min(200, vault.battlePassLevel),
      crownWins: vault.victoryCrowns ?? 2840,
      vbucks: privacy.hideVbucks ? 0 : vault.vbucks,
      vbucksPlatform: activeAcct.platform,
      founderEdition: stw.founderEdition,
      creationDate: activeAcct.createdAt.slice(0, 10),
      eraBadge: vault.buildVersion === '44.10' ? 'OT1–v44.10+' : `v${vault.buildVersion}`,
    },
    privacy,
    ranked: getRankedBadges(vault.rankedRank || 'Unreal #1'),
    totals: {
      allReleasedItems: mapped.length,
      tier1Exclusives: tier1Count,
      tier2Special: tier2Count,
      tier3Standard: tier3Count,
      builtInEmotesShown: builtInShown,
      separateEmotesCount: separateEmotes,
      estimatedValueVbucks: estValue,
      purgedExcluded,
    },
    categoryCounts,
    items: filtered.slice(0, limit),
    exclusives: exclusives.slice(0, 120),
    stw,
  };
}

// ---------------------------------------------------------------------------
// 4. Composite 2K PNG Renderer (Strict PNG-only Pipeline)
// ---------------------------------------------------------------------------

function escXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function trunc(s: string, max: number): string {
  return s.length <= max ? s : s.slice(0, max - 1).trimEnd() + '…';
}

function rarityFill(rarity: string, isTier1: boolean): [string, string] {
  if (isTier1) return ['#463010', '#0c0d11'];
  const r = rarity.toLowerCase();
  if (r === 'mythic' || r === 'legendary') return ['#3b290f', '#0d0d11'];
  if (r === 'epic' || r === 'dark') return ['#2b1942', '#0d0d11'];
  if (r === 'icon' || r === 'rare' || r === 'gaming' || r === 'slurp' || r === 'frozen') return ['#102a49', '#0d0d11'];
  if (r === 'marvel' || r === 'lava') return ['#421619', '#0d0d11'];
  return ['#1c1c22', '#0c0d10'];
}

function perkColorHex(rarity: PerkRarity): string {
  switch (rarity) {
    case 'legendary': return '#f59e0b';
    case 'epic': return '#a855f7';
    case 'rare': return '#3b82f6';
    case 'uncommon': return '#22c55e';
    default: return '#9ca3af';
  }
}

async function loadStrictPngTileIcon(id: string, tileSize: number): Promise<Buffer | null> {
  const safeName = id.toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 90) + '.png';
  const diskPath = path.join(ICONS_DIR, safeName);
  if (!fs.existsSync(diskPath)) return null;
  try {
    const raw = fs.readFileSync(diskPath);
    // Strict PNG magic bytes check (never feed webp/avif/svg)
    if (raw.length < 24 || !raw.subarray(0, 8).equals(PNG_MAGIC)) return null;
    if ((await isPinkPlaceholderIconBuffer(raw)) || (await isGreenEmPlaceholderIconBuffer(raw))) {
      return null;
    }
    return await sharp(raw).resize(tileSize, tileSize, { fit: 'cover' }).png().toBuffer();
  } catch {
    return null;
  }
}

function buildItemTileSvg(item: CheckedCosmeticItem, w: number, h: number): Buffer {
  const [c1, c2] = rarityFill(item.rarity, item.exclusivityTier === 1);
  const badgeText = item.ogBadges[0] || (item.exclusivityTier === 1 ? 'RARE' : item.series ? item.series.toUpperCase() : '');
  const badgeBg = item.ogBadges[0] === 'PURPLE' ? '#7e22ce' : item.ogBadges[0] === 'PINK' ? '#db2777' : '#f5c451';
  const badgeFg = item.ogBadges[0] === 'PURPLE' || item.ogBadges[0] === 'PINK' ? '#ffffff' : '#111114';

  const svg = `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${c1}" />
        <stop offset="100%" stop-color="${c2}" />
      </linearGradient>
    </defs>
    <rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="16" fill="url(#bg)" stroke="${item.exclusivityTier === 1 ? '#f5c451' : '#ffffff'}" stroke-opacity="${item.exclusivityTier === 1 ? '0.45' : '0.12'}" stroke-width="${item.exclusivityTier === 1 ? '2' : '1'}" />
    <rect x="0" y="${h - 46}" width="${w}" height="46" rx="0" fill="#000000" fill-opacity="0.78" />
    <text x="12" y="${h - 24}" fill="#f5f5f7" font-family="Arial, sans-serif" font-size="15" font-weight="700">${escXml(trunc(item.name, 19))}</text>
    <text x="12" y="${h - 9}" fill="#a1a1a6" font-family="Arial, sans-serif" font-size="11">${escXml(trunc(item.releaseSource, 26))}</text>
    ${badgeText ? `<rect x="10" y="10" width="${Math.min(w - 20, Math.max(54, badgeText.length * 8 + 16))}" height="22" rx="11" fill="${badgeBg}" />
    <text x="18" y="25" fill="${badgeFg}" font-family="Arial, sans-serif" font-size="10.5" font-weight="800">${escXml(badgeText)}</text>` : ''}
    ${item.hasBuiltInEmote ? `<rect x="${w - 36}" y="10" width="26" height="22" rx="11" fill="#2997ff" />
    <text x="${w - 29}" y="25" fill="#ffffff" font-family="Arial, sans-serif" font-size="10" font-weight="800">BI</text>` : ''}
  </svg>`;
  return Buffer.from(svg);
}

function buildStwSchematicCardSvg(s: CheckedStwSchematic, w: number, h: number): Buffer {
  const pips = s.perks
    .slice(0, 6)
    .map((p, idx) => `<circle cx="${16 + idx * 18}" cy="${h - 20}" r="6" fill="${perkColorHex(p.rarity)}" stroke="#000000" stroke-width="1" />`)
    .join('');
  const tag = s.isFounder ? 'FOUNDER' : s.isLegacyDoubleElement ? 'LEGACY 2X' : s.isModded6x ? 'MOD 6X' : `${s.powerLevel}`;
  const tagBg = s.isFounder ? '#f5c451' : s.isLegacyDoubleElement ? '#f43f5e' : '#2997ff';
  const tagFg = s.isFounder ? '#111114' : '#ffffff';
  const svg = `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
    <rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="18" fill="#131318" stroke="rgba(255,255,255,0.12)" stroke-width="1.5" />
    <text x="16" y="30" fill="#f5f5f7" font-family="Arial, sans-serif" font-size="17" font-weight="700">${escXml(trunc(s.name, 26))}</text>
    <text x="16" y="54" fill="#a1a1a6" font-family="Arial, sans-serif" font-size="12">PL ${s.powerLevel} · ${escXml(s.element)} · ${escXml(s.evolutionPath.toUpperCase())}</text>
    <rect x="${w - 102}" y="14" width="86" height="24" rx="12" fill="${tagBg}" />
    <text x="${w - 59}" y="30" text-anchor="middle" fill="${tagFg}" font-family="Arial, sans-serif" font-size="10.5" font-weight="800">${escXml(tag)}</text>
    ${pips}
    <text x="${w - 16}" y="${h - 15}" text-anchor="end" fill="#6e6e73" font-family="Arial, sans-serif" font-size="11">${s.perks.length} PERKS</text>
  </svg>`;
  return Buffer.from(svg);
}

export async function renderCheckerCompositePng(options?: {
  viewMode?: CheckerViewMode;
  accountId?: string;
  privacyOverride?: Partial<CheckerPrivacySettings>;
}): Promise<{ buffer: Buffer; width: number; height: number; report: FullCheckerReport }> {
  const viewMode: CheckerViewMode = options?.viewMode || 'summary';
  const report = buildFullCheckerReport({
    viewMode,
    accountId: options?.accountId,
    privacyOverride: options?.privacyOverride,
    limit: viewMode === 'full' ? 80 : viewMode === 'exclusives' ? 64 : 40,
  });

  const width = 2048;
  const pad = 40;
  const headerH = 264;
  const isStw = viewMode === 'stw';
  const composites: OverlayOptions[] = [];

  // Header stat boxes (Crowns, Ranked, V-Bucks, Level, Founder / Tier 1 Exclusives)
  const statPills = [
    { label: 'ACCOUNT LEVEL', val: report.account.accountLevel.toLocaleString(), color: '#f5f5f7' },
    { label: 'VICTORY CROWNS', val: report.account.crownWins.toLocaleString(), color: '#f5c451' },
    { label: 'V-BUCKS', val: report.account.vbucksMasked ? 'HIDDEN' : report.account.vbucks.toLocaleString(), color: '#64d2ff' },
    { label: 'RANKED PEAK', val: report.ranked[0]?.peak || 'Unreal #1', color: '#c084fc' },
    { label: 'TIER 1 EXCLUSIVES', val: report.totals.tier1Exclusives.toLocaleString(), color: '#f5c451' },
    { label: 'SAVE THE WORLD', val: `PL ${report.stw.powerLevel} · ${report.stw.survivors.mythicLeads}/8 Leads`, color: '#30d158' },
  ];
  const statGap = 14;
  const statW = Math.floor((width - pad * 2 - statGap * (statPills.length - 1)) / statPills.length);
  const statsSvg = statPills
    .map((s, idx) => {
      const sx = pad + idx * (statW + statGap);
      const sy = 152;
      return `<g>
        <rect x="${sx}" y="${sy}" width="${statW}" height="86" rx="16" fill="#16161d" stroke="rgba(255,255,255,0.09)" stroke-width="1.2" />
        <text x="${sx + 16}" y="${sy + 30}" fill="#8e8e93" font-family="Arial, sans-serif" font-size="12" font-weight="700" letter-spacing="0.8">${escXml(s.label)}</text>
        <text x="${sx + 16}" y="${sy + 64}" fill="${s.color}" font-family="Arial, sans-serif" font-size="22" font-weight="800">${escXml(s.val)}</text>
      </g>`;
    })
    .join('');

  let gridTop = headerH + 28;
  let bodyHeight = 0;

  if (isStw) {
    const cards = report.stw.topSchematics.slice(0, 24);
    const cols = 4;
    const gap = 20;
    const cardW = Math.floor((width - pad * 2 - gap * (cols - 1)) / cols);
    const cardH = 112;
    const rows = Math.max(1, Math.ceil(cards.length / cols));
    bodyHeight = rows * cardH + Math.max(0, rows - 1) * gap;
    cards.forEach((sc, idx) => {
      const c = idx % cols;
      const r = Math.floor(idx / cols);
      composites.push({
        input: buildStwSchematicCardSvg(sc, cardW, cardH),
        left: pad + c * (cardW + gap),
        top: gridTop + r * (cardH + gap),
      });
    });
  } else {
    const drawItems = (viewMode === 'exclusives' ? report.exclusives : report.items).slice(0, 64);
    const cols = 8;
    const gap = 20;
    const tileW = Math.floor((width - pad * 2 - gap * (cols - 1)) / cols);
    const tileH = tileW + 32;
    const rows = Math.max(1, Math.ceil(drawItems.length / cols));
    bodyHeight = rows * tileH + Math.max(0, rows - 1) * gap;

    const iconSize = tileW - 24;
    const icons = await Promise.all(drawItems.map((it) => loadStrictPngTileIcon(it.id, iconSize)));

    drawItems.forEach((it, idx) => {
      const c = idx % cols;
      const r = Math.floor(idx / cols);
      const x = pad + c * (tileW + gap);
      const y = gridTop + r * (tileH + gap);
      composites.push({
        input: buildItemTileSvg(it, tileW, tileH),
        left: x,
        top: y,
      });
      const iconBuf = icons[idx];
      if (iconBuf) {
        composites.push({
          input: iconBuf,
          left: x + Math.floor((tileW - iconSize) / 2),
          top: y + 8,
        });
      }
    });
  }

  const footerH = 64;
  const height = gridTop + bodyHeight + 28 + footerH;
  const titleSub =
    viewMode === 'stw'
      ? `Save the World Deep Check · Cmdr Lv. ${report.stw.commanderLevel} · Collection Book ${report.stw.collectionBookLevel}`
      : viewMode === 'exclusives'
        ? `Exclusives & OG Breakdown · ${report.totals.tier1Exclusives.toLocaleString()} Tier-1 Items · Dark / Neon / Glow`
        : `${report.totals.allReleasedItems.toLocaleString()} Released Cosmetics · ${report.totals.estimatedValueVbucks.toLocaleString()} V-Bucks Est. Value`;

  const baseSvg = `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="v2_hdr" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#14141b" />
        <stop offset="100%" stop-color="#0b0c10" />
      </linearGradient>
    </defs>
    <rect width="${width}" height="${height}" fill="#0b0c10" />
    <rect x="${pad}" y="28" width="${width - pad * 2}" height="108" rx="22" fill="url(#v2_hdr)" stroke="rgba(255,255,255,0.10)" stroke-width="1.5" />
    <rect x="${pad + 20}" y="48" width="8" height="68" rx="4" fill="#f5c451" />
    <text x="${pad + 44}" y="78" fill="#f5f5f7" font-family="Arial, sans-serif" font-size="38" font-weight="800">${escXml(report.account.displayName)}</text>
    <text x="${pad + 44}" y="112" fill="#a1a1a6" font-family="Arial, sans-serif" font-size="18">${escXml(titleSub)}</text>
    <text x="${width - pad - 24}" y="76" text-anchor="end" fill="#f5c451" font-family="Arial, sans-serif" font-size="20" font-weight="800">${escXml(report.account.founderEdition)} · ${escXml(report.account.eraBadge)}</text>
    <text x="${width - pad - 24}" y="108" text-anchor="end" fill="#6e6e73" font-family="Arial, sans-serif" font-size="15">Account ID: ${escXml(report.account.accountId)} · Platform: ${escXml(report.account.vbucksPlatform)}</text>
    ${statsSvg}
    <text x="${pad}" y="${height - 24}" fill="#6e6e73" font-family="Arial, sans-serif" font-size="15">Project R High-Precision Composite 2K Checker · Strict PNG-only · Zero Placeholder Assets</text>
    <text x="${width - pad}" y="${height - 24}" text-anchor="end" fill="#8e8e93" font-family="Arial, sans-serif" font-size="15">${viewMode.toUpperCase()} · ${width}×${height}</text>
  </svg>`;

  const buffer = await sharp(Buffer.from(baseSvg))
    .composite(composites)
    .png({ compressionLevel: 6, palette: false })
    .toBuffer();
  return { buffer, width, height, report };
}
