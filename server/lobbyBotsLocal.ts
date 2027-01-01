import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { FORTNITE_PNGS, resolveCosmeticPngUrl } from './fortniteAssets.ts';
import { hasPhMarker, isPhPlaceholderEntry } from './phIconDetector.ts';
import { evaluatePurgeCandidate } from './releasePurge.ts';

/**
 * Built-in Project R lobby bots that run inside the portal (no Rust backend needed).
 *
 * The portal serves the same /api/lobby-bots API as ProjectR-Backend, so the
 * "Lobby Bots" tab and the Discord /bot commands work with only the portal running.
 * Bots exist in the portal, the local party engine and the dashboard only.
 * They never connect to Epic's live services.
 */

export interface LocalLobbyBotResult {
  ok: boolean;
  status: number;
  data: Record<string, unknown>;
}

export const VAULT_KEY_ENV = 'LOBBY_BOT_VAULT_KEY';
const VAULT_KEY_HINT =
  'The portal unlocks its lobby-bot vault with LOBBY_BOT_VAULT_KEY when set, or with the local key file ProjectR_Data/portal_lobby_bots.key.';
const EPIC_TOKEN_URL = 'https://account-public-service-prod.ol.epicgames.com/account/api/oauth/token';
const PLATFORMS = ['WIN', 'PS5', 'XSX', 'SWT', 'IOS', 'AND'];
const PLAYLISTS = [
  'Playlist_DefaultSolo',
  'Playlist_DefaultDuo',
  'Playlist_DefaultTrio',
  'Playlist_DefaultSquad',
  'Playlist_NoBuildBR_Solo',
  'Playlist_NoBuildBR_Duo',
  'Playlist_NoBuildBR_Squad',
  'Playlist_Reload_Duo',
  'Playlist_PlaygroundV2',
  'Playlist_Papaya',
];
const AUTOMATION_MODES = ['bot_lobby', 'stay_in_match', 'afkhub'];
const CHAT_HELP =
  'Lobby bot commands: !skin, !backpack, !pickaxe, !emote, !stopemote, !kicks, !wrap, !level, !crowns, !platform, !ready, !unready, !leave, !promote, !kick, !playlist, !preset save|load, !help';
const MAX_ACTIVITY = 80;

const DATA_DIR = path.resolve('ProjectR_Data');
const STORE_FILE = path.join(DATA_DIR, 'portal_lobby_bots.json');
const LOCAL_KEY_FILE = path.join(DATA_DIR, 'portal_lobby_bots.key');
const META_INDEX_FILE = path.resolve('cache', 'cosmetics', 'metadata_index.json');

type BotMode = 'virtual' | 'linked';
type BotState = 'Offline' | 'Authenticating' | 'IdleInLobby' | 'InParty' | 'Ready' | 'InMatch' | 'Error';
type SlotKey = 'outfit' | 'backBling' | 'pickaxe' | 'emote' | 'kicks' | 'wrap' | 'banner';

interface EquippedCosmetics {
  outfit: string;
  backBling: string;
  pickaxe: string;
  emote: string;
  kicks: string;
  wrap: string;
  banner: string;
}

interface BotSettings {
  mode: string;
  autoAcceptFriends: boolean;
  autoAcceptInvites: boolean;
  autoLeaveOnLaunch: boolean;
  playlist: string;
  botFill: number;
  level: number;
  crowns: number;
  platform: string;
  whitelist: string[];
  partyPin: string;
}

interface LobbyBotRecord {
  id: string;
  mode: BotMode;
  accountId: string;
  displayName: string;
  xmppJid: string;
  ownerUserId: string | null;
  vaultId: string | null;
  state: BotState;
  lastError: string | null;
  equipped: EquippedCosmetics;
  settings: BotSettings;
  createdAt: string;
  partyId: string | null;
  uptimeStartedAt: number | null;
}

interface LocalParty {
  id: string;
  leader: string;
  members: string[];
  ready: string[];
  playlist: string;
  botFill: number;
  inMatch: boolean;
}

interface VaultRecord {
  id: string;
  label: string;
  accountId: string;
  ownerUserId: string | null;
  createdAt: string;
  deviceIdNonce: string;
  deviceIdCipher: string;
  secretNonce: string;
  secretCipher: string;
}

interface BotPreset {
  id: string;
  name: string;
  cosmetics: EquippedCosmetics;
  settings: BotSettings | null;
  createdAt: string;
}

interface StoreFile {
  version: 1;
  bots: LobbyBotRecord[];
  parties: LocalParty[];
  friends: Record<string, string[]>;
  vault: VaultRecord[];
  presets: BotPreset[];
  activity: string[];
}

interface CosmeticHit {
  templateId: string;
  bareId: string;
  category: string;
  name: string;
  pngUrl: string | null;
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function badRequest(message: string): HttpError {
  return new HttpError(400, message);
}

function notFound(message: string): HttpError {
  return new HttpError(404, message);
}

// ---------------------------------------------------------------------------
// Store (JSON file in ProjectR_Data, gitignored)
// ---------------------------------------------------------------------------

let store: StoreFile | null = null;

function emptyStore(): StoreFile {
  return { version: 1, bots: [], parties: [], friends: {}, vault: [], presets: [], activity: [] };
}

function defaultSettings(): BotSettings {
  return {
    mode: 'bot_lobby',
    autoAcceptFriends: true,
    autoAcceptInvites: true,
    autoLeaveOnLaunch: true,
    playlist: 'Playlist_DefaultSolo',
    botFill: 99,
    level: 100,
    crowns: 99,
    platform: 'WIN',
    whitelist: [],
    partyPin: '',
  };
}

function emptyCosmetics(): EquippedCosmetics {
  return { outfit: '', backBling: '', pickaxe: '', emote: '', kicks: '', wrap: '', banner: '' };
}

function normalizeCosmetics(raw: unknown): EquippedCosmetics {
  const out = emptyCosmetics();
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    for (const key of Object.keys(out) as SlotKey[]) {
      if (typeof obj[key] === 'string') out[key] = obj[key] as string;
    }
  }
  return out;
}

function normalizeSettings(raw: unknown): BotSettings {
  const base = defaultSettings();
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.mode === 'string' && AUTOMATION_MODES.includes(obj.mode)) base.mode = obj.mode;
    for (const key of ['autoAcceptFriends', 'autoAcceptInvites', 'autoLeaveOnLaunch'] as const) {
      if (typeof obj[key] === 'boolean') base[key] = obj[key] as boolean;
    }
    if (typeof obj.playlist === 'string' && PLAYLISTS.includes(obj.playlist)) base.playlist = obj.playlist;
    if (typeof obj.botFill === 'number') base.botFill = obj.botFill;
    if (typeof obj.level === 'number') base.level = obj.level;
    if (typeof obj.crowns === 'number') base.crowns = obj.crowns;
    if (typeof obj.platform === 'string' && PLATFORMS.includes(obj.platform)) base.platform = obj.platform;
    if (Array.isArray(obj.whitelist)) base.whitelist = obj.whitelist.filter((n): n is string => typeof n === 'string');
    if (typeof obj.partyPin === 'string') base.partyPin = obj.partyPin;
  }
  return base;
}

function loadStore(): StoreFile {
  if (store) return store;
  try {
    if (fs.existsSync(STORE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8')) as Partial<StoreFile>;
      store = {
        version: 1,
        bots: Array.isArray(parsed.bots) ? parsed.bots : [],
        parties: Array.isArray(parsed.parties) ? parsed.parties : [],
        friends: parsed.friends && typeof parsed.friends === 'object' ? parsed.friends : {},
        vault: Array.isArray(parsed.vault) ? parsed.vault : [],
        presets: Array.isArray(parsed.presets) ? parsed.presets : [],
        activity: Array.isArray(parsed.activity) ? parsed.activity.filter((a): a is string => typeof a === 'string') : [],
      };
      for (const bot of store.bots) {
        bot.equipped = normalizeCosmetics(bot.equipped);
        bot.settings = normalizeSettings(bot.settings);
        bot.partyId = bot.partyId ?? null;
        bot.uptimeStartedAt = typeof bot.uptimeStartedAt === 'number' ? bot.uptimeStartedAt : null;
        if (bot.state !== 'Offline' && bot.state !== 'Error') bot.state = 'IdleInLobby';
      }
      return store;
    }
  } catch {
    // Corrupt or unreadable store: start clean instead of blocking the portal.
  }
  store = emptyStore();
  return store;
}

function saveStore(): void {
  const data = loadStore();
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${STORE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, STORE_FILE);
  } catch (err) {
    console.warn('Could not save portal lobby-bot store:', err instanceof Error ? err.message : err);
  }
}

function nowIso(): string {
  return new Date().toISOString();
}

function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

function shortId(): string {
  return crypto.randomBytes(4).toString('hex');
}

function pushActivity(text: string): void {
  const data = loadStore();
  data.activity.unshift(text);
  if (data.activity.length > MAX_ACTIVITY) data.activity.length = MAX_ACTIVITY;
}

function maskValue(raw: string): string {
  const chars = Array.from(raw);
  if (chars.length <= 8) return '••••';
  return `${chars.slice(0, 4).join('')}…${chars.slice(-4).join('')}`;
}

function isSafeToken(raw: string): boolean {
  return raw.length > 0 && raw.length <= 256 && /^[A-Za-z0-9_.:-]+$/.test(raw);
}

function findBot(id: string): LobbyBotRecord {
  const bot = loadStore().bots.find((b) => b.id === id);
  if (!bot) throw notFound('Unknown bot id.');
  return bot;
}

// ---------------------------------------------------------------------------
// Cosmetic catalog (uses the portal's cached Fortnite asset index)
// ---------------------------------------------------------------------------

const BLOCKED_BARE_PREFIXES = [
  'carbody_',
  'wheel_',
  'sparks_',
  'jamtrack_',
  'boost_',
  'vehicle_',
  'vehiclecosmetics_',
  'sparkssong_',
  'suv_',
  'sedan_',
  'sportscar_',
];

const SLOT_META: Record<SlotKey, { prefix: string; dir: string }> = {
  outfit: { prefix: 'AthenaCharacter', dir: 'outfits' },
  backBling: { prefix: 'AthenaBackpack', dir: 'backblings' },
  pickaxe: { prefix: 'AthenaPickaxe', dir: 'pickaxes' },
  emote: { prefix: 'AthenaDance', dir: 'emotes' },
  kicks: { prefix: 'CosmeticShoes', dir: 'shoes' },
  wrap: { prefix: 'AthenaItemWrap', dir: 'wraps' },
  banner: { prefix: '', dir: '' },
};

const PLURAL_TO_SLOT: Record<string, SlotKey> = {
  outfit: 'outfit',
  outfits: 'outfit',
  skin: 'outfit',
  character: 'outfit',
  backbling: 'backBling',
  backblings: 'backBling',
  back_bling: 'backBling',
  backpack: 'backBling',
  back_blings: 'backBling',
  pickaxe: 'pickaxe',
  pickaxes: 'pickaxe',
  emote: 'emote',
  emotes: 'emote',
  dance: 'emote',
  kicks: 'kicks',
  shoes: 'kicks',
  shoe: 'kicks',
  wrap: 'wrap',
  wraps: 'wrap',
  banner: 'banner',
};

function parseSlot(raw: string): SlotKey | null {
  return PLURAL_TO_SLOT[raw.trim().toLowerCase().replace(/-/g, '_')] || null;
}

function isNonLobbyBare(bare: string): boolean {
  const lower = bare.trim().toLowerCase();
  return BLOCKED_BARE_PREFIXES.some((p) => lower.startsWith(p));
}

const BUILTIN_EXTRAS: Array<[string, string]> = [
  ['AthenaCharacter:CID_017_Athena_Commando_M', 'Aerial Assault Trooper'],
  ['AthenaCharacter:CID_028_Athena_Commando_F', 'Renegade Raider'],
  ['AthenaBackpack:BID_093_Celestial', 'Galactic Disc'],
  ['AthenaBackpack:BID_004_BlackKnight', 'Black Shield'],
  ['AthenaBackpack:BID_141_StreetOpsStealth', 'Stealth Response Unit'],
  ['AthenaPickaxe:Pickaxe_Lockjaw', "Raider's Revenge"],
  ['AthenaPickaxe:Pickaxe_ID_116_Celestial', 'Stellar Axe'],
  ['AthenaDance:EID_Floss', 'Floss'],
  ['AthenaDance:EID_KPopDance03', 'Scenario'],
  ['AthenaDance:EID_Worm', 'The Worm'],
];

interface MetaEntry {
  templateId: string;
  bareId: string;
  category: string;
  name: string;
  iconUrl: string | null;
}

const META_CATEGORY_DIRS: Record<string, string> = {
  outfits: 'outfits',
  'back blings': 'backblings',
  pickaxes: 'pickaxes',
  emotes: 'emotes',
  kicks: 'shoes',
  wraps: 'wraps',
  gliders: 'gliders',
};

let metaEntries: MetaEntry[] | null = null;
let metaByBare: Map<string, MetaEntry> | null = null;

function loadMetaEntries(): MetaEntry[] {
  if (metaEntries) return metaEntries;
  metaEntries = [];
  metaByBare = new Map();
  try {
    if (!fs.existsSync(META_INDEX_FILE)) return metaEntries;
    const parsed = JSON.parse(fs.readFileSync(META_INDEX_FILE, 'utf8')) as {
      itemsById?: Record<string, Record<string, unknown>>;
    };
    for (const item of Object.values(parsed.itemsById || {})) {
      const bareId = typeof item.id === 'string' ? item.id : '';
      const templateId = typeof item.templateId === 'string' ? item.templateId : '';
      const categoryRaw = typeof item.category === 'string' ? item.category.toLowerCase() : '';
      const category = META_CATEGORY_DIRS[categoryRaw];
      if (!bareId || !templateId || !category) continue;
      const entryName = typeof item.name === 'string' && item.name.trim() ? item.name : bareId;
      if (item.isReleased === false) continue;
      const lowerName = entryName.toLowerCase();
      const lowerBare = bareId.toLowerCase();
      if (
        /(^|[^a-z0-9])(tbd|tba|placeholder|unreleased|dev|debug|test|wip|dummy|npc|scrapped)([^a-z0-9]|$)/.test(lowerName) ||
        /(^|[^a-z0-9])(tbd|tba|placeholder|unreleased|dev|debug|test|wip|dummy|npc|scrapped)([^a-z0-9]|$)/.test(lowerBare)
      ) {
        continue;
      }
      if (isNonLobbyBare(bareId)) continue;
      if (isPhPlaceholderEntry({
        id: bareId,
        templateId,
        name: entryName,
        description: typeof item.description === 'string' ? item.description : null,
        iconUrl: typeof item.iconUrl === 'string' ? item.iconUrl : null,
        fallbackIconUrl: typeof item.fallbackIconUrl === 'string' ? item.fallbackIconUrl : null,
      })) continue;
      if (evaluatePurgeCandidate({
        id: bareId,
        templateId,
        name: entryName,
        description: typeof item.description === 'string' ? item.description : undefined,
        backendType: typeof item.backendType === 'string' ? item.backendType : undefined,
        iconUrl: typeof item.iconUrl === 'string' ? item.iconUrl : null,
        hasIntroduction: Boolean(item.introductionText),
        hasShopHistory: item.priceVbucks != null,
        hasPublicProvenanceTag: Boolean(item.exclusive),
        requireIcon: false,
        requireProvenance: false,
        categoryHint: 'br',
      }).purged) continue;
      const entry: MetaEntry = {
        templateId,
        bareId,
        category,
        name: entryName,
        iconUrl:
          (typeof item.iconUrl === 'string' && item.iconUrl) ||
          (typeof item.fallbackIconUrl === 'string' && item.fallbackIconUrl) ||
          null,
      };
      metaEntries.push(entry);
      metaByBare.set(bareId.toLowerCase(), entry);
    }
  } catch {
    metaEntries = [];
  }
  return metaEntries;
}

function metaFor(templateId: string): MetaEntry | null {
  loadMetaEntries();
  const bare = templateId.split(':').pop() || templateId;
  return metaByBare?.get(bare.toLowerCase()) || null;
}

function pngUrlFor(templateId: string): string | null {
  if (!templateId.trim()) return null;
  const meta = metaFor(templateId);
  if (meta?.iconUrl) return meta.iconUrl;
  return resolveCosmeticPngUrl(templateId, meta?.name, FORTNITE_PNGS.midas);
}

/** PNG URL for a cached cosmetic, used when the Rust backend's PNG proxy is offline. */
export function localCosmeticIconUrl(templateId: string): string | null {
  return pngUrlFor(templateId);
}

function normalizeCategoryFilter(raw?: string | null): string | null {
  if (!raw) return null;
  const clean = raw.trim().toLowerCase();
  if (!clean || clean === 'all') return null;
  const slot = PLURAL_TO_SLOT[clean];
  if (slot && SLOT_META[slot].dir) return SLOT_META[slot].dir;
  return clean;
}

function builtinHits(): CosmeticHit[] {
  const out: CosmeticHit[] = [];
  for (const [templateId, name] of BUILTIN_EXTRAS) {
    const prefix = templateId.split(':')[0] || '';
    const bareId = templateId.split(':').pop() || templateId;
    const slot = (Object.keys(SLOT_META) as SlotKey[]).find((s) => SLOT_META[s].prefix === prefix);
    if (!slot) continue;
    out.push({
      templateId,
      bareId,
      category: SLOT_META[slot].dir,
      name,
      pngUrl: pngUrlFor(templateId),
    });
  }
  return out;
}

function searchCatalog(query: string, category?: string | null, limit = 40): CosmeticHit[] {
  const max = Math.max(1, Math.min(100, Math.trunc(limit) || 40));
  const q = query.trim();
  const qLower = q.toLowerCase();
  const dir = normalizeCategoryFilter(category);
  const hits: CosmeticHit[] = [];
  const seen = new Set<string>();

  const add = (hit: CosmeticHit) => {
    const key = hit.templateId.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    hits.push(hit);
  };

  const matchesQuery = (name: string, bareId: string, templateId: string) =>
    !qLower ||
    name.toLowerCase().includes(qLower) ||
    bareId.toLowerCase().includes(qLower) ||
    templateId.toLowerCase().includes(qLower);

  const metaMatches: MetaEntry[] = [];
  for (const entry of loadMetaEntries()) {
    if (dir && entry.category !== dir) continue;
    if (!matchesQuery(entry.name, entry.bareId, entry.templateId)) continue;
    metaMatches.push(entry);
  }
  metaMatches.sort((a, b) => {
    const aExact = a.bareId.toLowerCase() === qLower || a.name.toLowerCase() === qLower;
    const bExact = b.bareId.toLowerCase() === qLower || b.name.toLowerCase() === qLower;
    if (aExact !== bExact) return aExact ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  for (const entry of metaMatches) {
    if (hits.length >= max) break;
    add({
      templateId: entry.templateId,
      bareId: entry.bareId,
      category: entry.category,
      name: entry.name,
      pngUrl: entry.iconUrl || resolveCosmeticPngUrl(entry.templateId, entry.name, FORTNITE_PNGS.midas),
    });
  }

  for (const hit of builtinHits()) {
    if (hits.length >= max) break;
    if (dir && hit.category !== dir) continue;
    if (!matchesQuery(hit.name, hit.bareId, hit.templateId)) continue;
    add(hit);
  }
  return hits;
}

function resolveCosmeticQuery(slot: SlotKey, raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw badRequest('Cosmetic value is empty.');
  if (trimmed.length > 96 || !/^[A-Za-z0-9 _.:'-]+$/.test(trimmed)) {
    throw badRequest('Cosmetic value has invalid characters.');
  }
  const hasSpace = trimmed.includes(' ');
  if (slot === 'banner') {
    if (trimmed.length > 64) throw badRequest('Banner id is too long.');
    return trimmed;
  }
  const bareCheck = trimmed.split(':').pop() || trimmed;
  if (
    isNonLobbyBare(bareCheck) ||
    hasPhMarker(trimmed) ||
    evaluatePurgeCandidate({ id: bareCheck, templateId: trimmed, name: trimmed, categoryHint: 'br' }).purged
  ) {
    throw badRequest(`'${trimmed}' is not an eligible released item for ${slot}.`);
  }
  const expectedPrefix = SLOT_META[slot].prefix;
  if (!hasSpace && trimmed.includes(':')) {
    const prefix = (trimmed.split(':')[0] || '').toLowerCase();
    let allowed = false;
    switch (slot) {
      case 'outfit':
        allowed = prefix === 'athenacharacter' || prefix === 'athenacommando';
        break;
      case 'backBling':
        allowed = prefix.includes('backpack') || prefix.includes('backbling');
        break;
      case 'pickaxe':
        allowed = prefix.includes('pickaxe');
        break;
      case 'emote':
        allowed = prefix.includes('dance') || prefix.includes('emote');
        break;
      case 'kicks':
        allowed = prefix.includes('shoes') || prefix.includes('kicks');
        break;
      case 'wrap':
        allowed = prefix.includes('wrap');
        break;
      default:
        allowed = true;
    }
    if (!allowed) throw badRequest(`'${trimmed}' is not an item for ${slot}.`);
    return trimmed;
  }
  if (!hasSpace && trimmed.includes('_') && /\d/.test(trimmed)) {
    return `${expectedPrefix}:${trimmed}`;
  }
  const hits = searchCatalog(trimmed, SLOT_META[slot].dir, 8);
  const exact = hits.find(
    (h) =>
      h.name.toLowerCase() === trimmed.toLowerCase() ||
      h.bareId.toLowerCase() === trimmed.toLowerCase() ||
      h.templateId.toLowerCase() === trimmed.toLowerCase(),
  );
  if (exact) return exact.templateId;
  if (hits[0]) return hits[0].templateId;
  throw badRequest(
    `No ${slot} cosmetic matched '${trimmed}'. Use a template id such as ${expectedPrefix}:CID_... or paste a bare id.`,
  );
}

// ---------------------------------------------------------------------------
// Bot JSON + snapshot
// ---------------------------------------------------------------------------

function botJson(bot: LobbyBotRecord): Record<string, unknown> {
  const data = loadStore();
  const now = nowSec();
  const uptime = bot.uptimeStartedAt ? Math.max(0, now - bot.uptimeStartedAt) : 0;
  const party = bot.partyId ? data.parties.find((p) => p.id === bot.partyId) : null;
  const partyMembers = party
    ? party.members.map((member) => {
        const botMember = data.bots.find((b) => b.accountId === member);
        return {
          accountId: member,
          displayName: botMember ? botMember.displayName : member,
          isBot: Boolean(botMember),
          ready: party.ready.includes(member),
          leader: party.leader === member,
        };
      })
    : [];
  return {
    id: bot.id,
    mode: bot.mode,
    accountId: bot.accountId,
    displayName: bot.displayName,
    xmppJid: bot.xmppJid,
    ownerUserId: bot.ownerUserId,
    vaultId: bot.vaultId,
    state: bot.state,
    lastError: bot.lastError,
    equipped: bot.equipped,
    equippedPngs: {
      outfit: bot.equipped.outfit,
      outfitUrl: pngUrlFor(bot.equipped.outfit),
      backBlingUrl: pngUrlFor(bot.equipped.backBling),
      pickaxeUrl: pngUrlFor(bot.equipped.pickaxe),
      emoteUrl: pngUrlFor(bot.equipped.emote),
      kicksUrl: pngUrlFor(bot.equipped.kicks),
      wrapUrl: pngUrlFor(bot.equipped.wrap),
    },
    settings: bot.settings,
    createdAt: bot.createdAt,
    partyId: bot.partyId,
    partyMembers,
    friends: data.friends[bot.id] || [],
    uptimeSeconds: uptime,
    liveConnected: false,
    localOnly: true,
  };
}

function vaultLockedState(): { locked: boolean; error: string | null } {
  const key = getVaultKey();
  return key ? { locked: false, error: null } : { locked: true, error: vaultKeyError };
}

function snapshotJson(): Record<string, unknown> {
  const data = loadStore();
  const bots = [...data.bots].sort((a, b) =>
    a.createdAt === b.createdAt ? a.id.localeCompare(b.id) : a.createdAt.localeCompare(b.createdAt),
  );
  const parties = [...data.parties].sort((a, b) => a.id.localeCompare(b.id));
  const vaultState = vaultLockedState();
  return {
    type: 'snapshot',
    source: 'portal',
    localOnly: true,
    liveConnected: false,
    vaultLocked: vaultState.locked,
    vaultKeyError: vaultState.error,
    vaultKeyEnv: VAULT_KEY_ENV,
    vaultKeyHint: VAULT_KEY_HINT,
    platforms: PLATFORMS,
    playlists: PLAYLISTS,
    automationModes: AUTOMATION_MODES,
    chatCommands: CHAT_HELP,
    bots: bots.map((b) => botJson(b)),
    parties: parties.map((p) => ({
      id: p.id,
      leader: p.leader,
      members: p.members,
      ready: p.ready,
      playlist: p.playlist,
      botFill: p.botFill,
      inMatch: p.inMatch,
    })),
    activity: [...data.activity],
  };
}

// ---------------------------------------------------------------------------
// Encrypted device-auth vault (AES-256-GCM)
// ---------------------------------------------------------------------------

let vaultKey: Buffer | null | undefined;
let vaultKeyError: string | null = null;

function parseKey(raw: string): Buffer | null {
  const trimmed = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) return Buffer.from(trimmed, 'hex');
  try {
    const b = Buffer.from(trimmed, 'base64');
    if (b.length === 32) return b;
  } catch {
    // not base64
  }
  return null;
}

function getVaultKey(): Buffer | null {
  if (vaultKey !== undefined) return vaultKey;
  vaultKeyError = null;
  const fromEnv = (process.env[VAULT_KEY_ENV] || '').trim();
  if (fromEnv) {
    const parsed = parseKey(fromEnv);
    if (parsed) {
      vaultKey = parsed;
      return vaultKey;
    }
  }
  try {
    if (fs.existsSync(LOCAL_KEY_FILE)) {
      const parsed = parseKey(fs.readFileSync(LOCAL_KEY_FILE, 'utf8'));
      if (parsed) {
        vaultKey = parsed;
        return vaultKey;
      }
    }
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const fresh = crypto.randomBytes(32);
    fs.writeFileSync(LOCAL_KEY_FILE, fresh.toString('hex'), { encoding: 'utf8', mode: 0o600 });
    vaultKey = fresh;
    return vaultKey;
  } catch (err) {
    vaultKey = null;
    vaultKeyError = `Could not create ${LOCAL_KEY_FILE}: ${err instanceof Error ? err.message : String(err)}`;
    return null;
  }
}

function vaultAad(id: string, label: string, accountId: string): Buffer {
  return Buffer.from(`${id}:${label}:${accountId}`, 'utf8');
}

function encryptField(key: Buffer, plaintext: string, aad: Buffer): { nonce: string; cipher: string } {
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(aad);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { nonce: nonce.toString('base64'), cipher: Buffer.concat([encrypted, tag]).toString('base64') };
}

function decryptField(key: Buffer, nonceB64: string, cipherB64: string, aad: Buffer): string {
  const nonce = Buffer.from(nonceB64, 'base64');
  const raw = Buffer.from(cipherB64, 'base64');
  if (nonce.length !== 12 || raw.length < 16) throw badRequest('Stored vault entry is invalid.');
  const body = raw.subarray(0, raw.length - 16);
  const tag = raw.subarray(raw.length - 16);
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce);
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
  } catch {
    throw badRequest('Vault decryption failed: wrong key or corrupted entry.');
  }
}

function validateDeviceAuthFormat(accountId: string, deviceId: string, secret: string): void {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(accountId)) {
    throw badRequest("account_id must be letters, numbers, '_' or '-' (max 128 characters).");
  }
  if (!deviceId || deviceId.length > 256 || !/^[\x21-\x7e]+$/.test(deviceId)) {
    throw badRequest('device_id is empty or has invalid characters.');
  }
  if (!secret || secret.length > 256 || !/^[\x21-\x7e]+$/.test(secret)) {
    throw badRequest('secret is empty or has invalid characters.');
  }
}

async function validateDeviceAuthWithEpic(accountId: string, deviceId: string, secret: string): Promise<void> {
  const clientId = (process.env['LOBBY_BOT_EPIC_CLIENT_ID'] || '').trim();
  const clientSecret = (process.env['LOBBY_BOT_EPIC_CLIENT_SECRET'] || '').trim();
  if (!clientId || !clientSecret) return; // Portal-only mode stores the entry encrypted after a format check.
  let resp: Response;
  try {
    resp = await fetch(EPIC_TOKEN_URL, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: new URLSearchParams({
        grant_type: 'device_auth',
        account_id: accountId,
        device_id: deviceId,
        secret,
      }).toString(),
      signal: AbortSignal.timeout(12000),
    });
  } catch (err) {
    throw badRequest(`Could not reach Epic's OAuth endpoint: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (resp.ok) return;
  let body: Record<string, unknown> = {};
  try {
    body = (await resp.json()) as Record<string, unknown>;
  } catch {
    // ignore
  }
  const code = String(body['errorCode'] || body['error'] || 'unknown_error');
  const message = String(body['errorMessage'] || body['message'] || 'Epic rejected the device auth credentials.');
  throw badRequest(`Epic rejected the device auth credentials (HTTP ${resp.status}, ${code}): ${message}`);
}

function vaultSummary(record: VaultRecord) {
  return {
    id: record.id,
    label: record.label,
    accountIdMasked: maskValue(record.accountId),
    ownerUserId: record.ownerUserId,
    createdAt: record.createdAt,
    hasDeviceId: true,
    hasSecret: true,
  };
}

function vaultRecord(id: string): VaultRecord {
  const record = loadStore().vault.find((v) => v.id === id);
  if (!record) throw badRequest('Unknown vault id.');
  return record;
}

function decryptVaultRecord(record: VaultRecord): { accountId: string; deviceId: string; secret: string } {
  const key = getVaultKey();
  if (!key) throw badRequest(`Credential vault is locked. ${vaultKeyError || VAULT_KEY_HINT}`);
  const aad = vaultAad(record.id, record.label, record.accountId);
  return {
    accountId: record.accountId,
    deviceId: decryptField(key, record.deviceIdNonce, record.deviceIdCipher, aad),
    secret: decryptField(key, record.secretNonce, record.secretCipher, aad),
  };
}

async function vaultLink(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  const key = getVaultKey();
  if (!key) throw badRequest(`Credential vault is locked. ${vaultKeyError || VAULT_KEY_HINT}`);
  const label = String(payload['label'] ?? '').trim();
  const accountId = String(payload['account_id'] ?? payload['accountId'] ?? '').trim();
  const deviceId = String(payload['device_id'] ?? payload['deviceId'] ?? '').trim();
  const secret = String(payload['secret'] ?? '').trim();
  if (label.length < 1 || label.length > 32) throw badRequest('Label must be 1 to 32 characters.');
  if (!/^[A-Za-z0-9 _.-]+$/.test(label)) {
    throw badRequest("Label can use letters, numbers, spaces, '.', '_' and '-' only.");
  }
  validateDeviceAuthFormat(accountId, deviceId, secret);
  await validateDeviceAuthWithEpic(accountId, deviceId, secret);
  const vaultId = `vault_${shortId()}`;
  const aad = vaultAad(vaultId, label, accountId);
  const encDevice = encryptField(key, deviceId, aad);
  const encSecret = encryptField(key, secret, aad);
  const ownerRaw = payload['owner_user_id'] ?? payload['ownerUserId'] ?? payload['owner'];
  const owner = typeof ownerRaw === 'string' && ownerRaw.trim() ? ownerRaw.trim() : null;
  const record: VaultRecord = {
    id: vaultId,
    label,
    accountId,
    ownerUserId: owner,
    createdAt: nowIso(),
    deviceIdNonce: encDevice.nonce,
    deviceIdCipher: encDevice.cipher,
    secretNonce: encSecret.nonce,
    secretCipher: encSecret.cipher,
  };
  const data = loadStore();
  data.vault.push(record);
  pushActivity(`Device auth linked for '${label}' as ${maskValue(accountId)} (encrypted with AES-256-GCM).`);
  return { ok: true, entry: vaultSummary(record), vault: data.vault.map(vaultSummary), localOnly: true };
}

function vaultDelete(id: string) {
  const data = loadStore();
  const idx = data.vault.findIndex((v) => v.id === id);
  if (idx < 0) throw notFound('Unknown vault id.');
  data.vault.splice(idx, 1);
  for (const bot of data.bots) {
    if (bot.vaultId === id) bot.vaultId = null;
  }
  pushActivity(`Vault entry ${id} unlinked and wiped.`);
  return { ok: true, vault: data.vault.map(vaultSummary) };
}

// ---------------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------------

function presetSave(payload: Record<string, unknown>): BotPreset {
  const name = String(payload['name'] ?? '').trim();
  if (name.length < 1 || name.length > 40) throw badRequest('Preset name must be 1 to 40 characters.');
  if (!/^[A-Za-z0-9 _.-]+$/.test(name)) {
    throw badRequest("Preset name can use letters, numbers, spaces, '.', '_' and '-' only.");
  }
  const cosmetics = normalizeCosmetics(payload['cosmetics']);
  const settingsRaw = payload['settings'];
  const settings = settingsRaw && typeof settingsRaw === 'object' ? normalizeSettings(settingsRaw) : null;
  const preset: BotPreset = {
    id: `preset_${shortId()}`,
    name,
    cosmetics,
    settings,
    createdAt: nowIso(),
  };
  const data = loadStore();
  data.presets.push(preset);
  pushActivity(`Preset '${name}' saved (${preset.id}).`);
  return preset;
}

function presetLookup(idOrName: string): BotPreset {
  const needle = idOrName.trim();
  if (!needle) throw badRequest('Preset id or name is empty.');
  const found = loadStore().presets.find(
    (p) => p.id.toLowerCase() === needle.toLowerCase() || p.name.toLowerCase() === needle.toLowerCase(),
  );
  if (!found) throw badRequest(`Preset '${needle}' was not found.`);
  return found;
}

// ---------------------------------------------------------------------------
// Spawn / stop / resume / delete
// ---------------------------------------------------------------------------

function sanitizeDisplayName(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > 32) throw badRequest('Display name must be 1 to 32 characters.');
  if (!/^[A-Za-z0-9 _.-]+$/.test(trimmed)) {
    throw badRequest("Display name can use letters, numbers, spaces, '.', '_' and '-' only.");
  }
  return trimmed;
}

function fieldOf(payload: Record<string, unknown>, names: string[]): string | undefined {
  for (const name of names) {
    const value = payload[name];
    if (typeof value === 'string') return value;
  }
  return undefined;
}

function spawnBot(payload: Record<string, unknown>) {
  const modeRaw = String(fieldOf(payload, ['mode']) ?? 'virtual').trim().toLowerCase();
  if (modeRaw !== 'virtual' && modeRaw !== 'linked') {
    throw badRequest(`Unknown mode '${modeRaw}'. Use 'virtual' or 'linked'.`);
  }
  const mode: BotMode = modeRaw;
  const short = shortId();
  let accountId = `bot_${short}`;
  let vaultId: string | null = null;
  let defaultName = `ProjectR Bot ${short.slice(0, 4).toUpperCase()}`;
  if (mode === 'linked') {
    const vid = (fieldOf(payload, ['vault_id', 'vaultId']) || '').trim();
    if (!vid) throw badRequest('vaultId is required for linked mode.');
    const record = vaultRecord(vid);
    try {
      decryptVaultRecord(record);
    } catch (err) {
      throw badRequest(`Cannot use vault entry '${record.label}': ${err instanceof Error ? err.message : String(err)}`);
    }
    accountId = record.accountId;
    vaultId = vid;
    defaultName = `Linked ${record.label.slice(0, 24)}`;
  }
  const requestedName = (fieldOf(payload, ['display_name', 'displayName', 'name']) || '').trim();
  const displayName = sanitizeDisplayName(requestedName || defaultName);

  let equipped = emptyCosmetics();
  let settings = defaultSettings();
  const presetId = (fieldOf(payload, ['preset_id', 'presetId', 'preset']) || '').trim();
  if (presetId) {
    const preset = presetLookup(presetId);
    equipped = normalizeCosmetics(preset.cosmetics);
    if (preset.settings) settings = normalizeSettings(preset.settings);
  }
  const now = nowSec();
  const bot: LobbyBotRecord = {
    id: `lb_${shortId()}`,
    mode,
    accountId,
    displayName,
    xmppJid: `${accountId}@projectr.local`,
    ownerUserId: (fieldOf(payload, ['owner_user_id', 'ownerUserId', 'owner']) || '').trim() || null,
    vaultId,
    state: 'IdleInLobby',
    lastError: null,
    equipped,
    settings,
    createdAt: nowIso(),
    partyId: null,
    uptimeStartedAt: now,
  };
  loadStore().bots.push(bot);
  pushActivity(`${bot.displayName} spawned in ${bot.mode} mode (portal built-in, no backend needed).`);
  return {
    ok: true,
    bot: botJson(bot),
    localOnly: true,
    liveConnected: false,
    snapshot: snapshotJson(),
  };
}

function stopBot(botId: string) {
  const bot = findBot(botId);
  if (bot.partyId) leaveParty(bot, bot.partyId);
  bot.state = 'Offline';
  bot.uptimeStartedAt = null;
  pushActivity(`${bot.displayName} stopped.`);
  return { ok: true, bot: botJson(bot), snapshot: snapshotJson() };
}

function resumeBot(botId: string) {
  const bot = findBot(botId);
  if (bot.state === 'Offline') {
    bot.state = 'IdleInLobby';
    bot.lastError = null;
    bot.uptimeStartedAt = nowSec();
    pushActivity(`${bot.displayName} restarted on the portal's built-in lobby bot engine (no backend needed).`);
  }
  return { ok: true, bot: botJson(bot), snapshot: snapshotJson() };
}

function removeBot(botId: string) {
  const data = loadStore();
  const bot = findBot(botId);
  if (bot.partyId) leaveParty(bot, bot.partyId);
  data.bots = data.bots.filter((b) => b.id !== botId);
  delete data.friends[botId];
  pushActivity(`${bot.displayName} deleted.`);
  return { ok: true, snapshot: snapshotJson() };
}

// ---------------------------------------------------------------------------
// Cosmetics + settings updates
// ---------------------------------------------------------------------------

function setCosmetic(botId: string, slot: SlotKey, raw: string): LobbyBotRecord {
  const bot = findBot(botId);
  const value = raw.trim() ? resolveCosmeticQuery(slot, raw) : '';
  bot.equipped[slot] = value;
  pushActivity(`${bot.displayName} changed ${slot} -> ${value || '(none)'}.`);
  return bot;
}

function patchCosmetics(botId: string, payload: Record<string, unknown>) {
  const keys = Object.keys(payload || {});
  if (keys.length === 0) throw badRequest('No cosmetic fields were sent.');
  const bot = findBot(botId);
  const parsed: Array<[SlotKey, string]> = [];
  for (const key of keys) {
    const slot = parseSlot(key);
    if (!slot) throw badRequest(`Unknown cosmetic field '${key}'.`);
    const value = payload[key];
    if (typeof value !== 'string') throw badRequest(`Cosmetic field '${key}' must be a string.`);
    const resolved = value.trim() ? resolveCosmeticQuery(slot, value) : '';
    parsed.push([slot, resolved]);
  }
  for (const [slot, value] of parsed) bot.equipped[slot] = value;
  const summary = parsed.map(([s, v]) => `${s}=${v || '(none)'}`).join(', ');
  pushActivity(`${bot.displayName} updated cosmetics: ${summary}.`);
  return { ok: true, bot: botJson(bot), snapshot: snapshotJson() };
}

function patchSettings(botId: string, payload: Record<string, unknown>) {
  if (!payload || typeof payload !== 'object') throw badRequest('Settings payload must be a JSON object.');
  if (Object.keys(payload).length === 0) throw badRequest('No settings were sent.');
  const bot = findBot(botId);
  const next: BotSettings = { ...bot.settings, whitelist: [...bot.settings.whitelist] };
  for (const [key, value] of Object.entries(payload)) {
    switch (key) {
      case 'mode': {
        if (typeof value !== 'string') throw badRequest('mode must be a string.');
        const raw = value.trim().toLowerCase();
        if (!AUTOMATION_MODES.includes(raw)) {
          throw badRequest(`Unknown mode '${raw}'. Use bot_lobby, stay_in_match or afkhub.`);
        }
        next.autoLeaveOnLaunch = raw === 'bot_lobby';
        next.mode = raw;
        break;
      }
      case 'autoAcceptFriends':
        if (typeof value !== 'boolean') throw badRequest('autoAcceptFriends must be true or false.');
        next.autoAcceptFriends = value;
        break;
      case 'autoAcceptInvites':
        if (typeof value !== 'boolean') throw badRequest('autoAcceptInvites must be true or false.');
        next.autoAcceptInvites = value;
        break;
      case 'autoLeaveOnLaunch':
        if (typeof value !== 'boolean') throw badRequest('autoLeaveOnLaunch must be true or false.');
        next.autoLeaveOnLaunch = value;
        next.mode = value ? 'bot_lobby' : next.mode === 'bot_lobby' ? 'stay_in_match' : next.mode;
        break;
      case 'playlist': {
        if (typeof value !== 'string') throw badRequest('playlist must be a string.');
        const raw = value.trim();
        if (!PLAYLISTS.includes(raw)) throw badRequest(`Unknown playlist '${raw}'. Allowed: ${PLAYLISTS.join(', ')}.`);
        next.playlist = raw;
        break;
      }
      case 'botFill': {
        if (typeof value !== 'number' || !Number.isFinite(value)) throw badRequest('botFill must be a number.');
        const n = Math.trunc(value);
        if (n < 0 || n > 99) throw badRequest('botFill must be between 0 and 99.');
        next.botFill = n;
        break;
      }
      case 'level': {
        if (typeof value !== 'number' || !Number.isFinite(value)) throw badRequest('level must be a number.');
        const n = Math.trunc(value);
        if (n < 1 || n > 1000) throw badRequest('level must be between 1 and 1000.');
        next.level = n;
        break;
      }
      case 'crowns': {
        if (typeof value !== 'number' || !Number.isFinite(value)) throw badRequest('crowns must be a number.');
        const n = Math.trunc(value);
        if (n < 0 || n > 9999) throw badRequest('crowns must be between 0 and 9999.');
        next.crowns = n;
        break;
      }
      case 'platform': {
        if (typeof value !== 'string') throw badRequest('platform must be a string.');
        const raw = value.trim().toUpperCase();
        if (!PLATFORMS.includes(raw)) throw badRequest(`Unknown platform '${raw}'. Allowed: ${PLATFORMS.join(', ')}.`);
        next.platform = raw;
        break;
      }
      case 'whitelist': {
        if (!Array.isArray(value)) throw badRequest('whitelist must be an array of names.');
        if (value.length > 64) throw badRequest('whitelist can hold at most 64 names.');
        const names: string[] = [];
        for (const item of value) {
          if (typeof item !== 'string') throw badRequest('whitelist entries must be strings.');
          const raw = item.trim();
          if (!raw || raw.length > 32 || !/^[A-Za-z0-9_.-]+$/.test(raw)) {
            throw badRequest(`Invalid whitelist entry '${raw}'.`);
          }
          if (!names.some((n) => n.toLowerCase() === raw.toLowerCase())) names.push(raw);
        }
        next.whitelist = names;
        break;
      }
      case 'partyPin': {
        if (typeof value !== 'string') throw badRequest('partyPin must be a string.');
        const raw = value.trim();
        if (raw && (raw.length < 4 || raw.length > 8 || !/^\d+$/.test(raw))) {
          throw badRequest('partyPin must be empty or 4 to 8 digits.');
        }
        next.partyPin = raw;
        break;
      }
      default:
        throw badRequest(
          `Unknown setting '${key}'. Allowed: mode, autoAcceptFriends, autoAcceptInvites, autoLeaveOnLaunch, playlist, botFill, level, crowns, platform, whitelist, partyPin.`,
        );
    }
  }
  bot.settings = next;
  if (bot.partyId) {
    const party = loadStore().parties.find((p) => p.id === bot.partyId);
    if (party) {
      party.playlist = next.playlist;
      party.botFill = next.botFill;
    }
  }
  pushActivity(
    `${bot.displayName} settings updated (mode=${next.mode}, level=${next.level}, crowns=${next.crowns}, platform=${next.platform}).`,
  );
  return { ok: true, bot: botJson(bot), snapshot: snapshotJson() };
}

// ---------------------------------------------------------------------------
// Local party engine + automation events
// ---------------------------------------------------------------------------

function findOrCreateParty(leader: string): LocalParty {
  const data = loadStore();
  const byLeader = data.parties.find((p) => p.leader === leader);
  if (byLeader) {
    if (!byLeader.members.includes(leader)) byLeader.members.push(leader);
    return byLeader;
  }
  const byMember = data.parties.find((p) => p.members.includes(leader));
  if (byMember) return byMember;
  const party: LocalParty = {
    id: `party_${shortId()}`,
    leader,
    members: [leader],
    ready: [],
    playlist: 'Playlist_DefaultSolo',
    botFill: 99,
    inMatch: false,
  };
  data.parties.push(party);
  return party;
}

function leaveParty(bot: LobbyBotRecord, partyId: string): string {
  const data = loadStore();
  const party = data.parties.find((p) => p.id === partyId);
  if (party) {
    party.members = party.members.filter((m) => m !== bot.accountId);
    party.ready = party.ready.filter((m) => m !== bot.accountId);
    if (party.members.length === 0) {
      data.parties = data.parties.filter((p) => p.id !== partyId);
    } else if (party.leader === bot.accountId) {
      party.leader = party.members[0];
    }
  }
  bot.partyId = null;
  if (bot.state !== 'Offline') bot.state = 'IdleInLobby';
  return `${bot.displayName} left party ${partyId}.`;
}

function whitelistAllows(settings: BotSettings, fromAccount: string, fromName?: string | null): boolean {
  if (settings.whitelist.length === 0) return true;
  return settings.whitelist.some(
    (entry) =>
      entry.toLowerCase() === fromAccount.toLowerCase() ||
      (fromName ? entry.toLowerCase() === fromName.toLowerCase() : false),
  );
}

function partyAction(botId: string, actionRaw: string, target?: string | null, actor?: string | null) {
  const data = loadStore();
  const bot = findBot(botId);
  const action = String(actionRaw || '').trim().toLowerCase();
  const actorAcc = (actor || '').trim() || 'local_player';
  if (bot.state === 'Offline') throw badRequest('Bot is offline. Start it first.');

  if (action === 'join') {
    const leader = (target || '').trim() || actorAcc;
    if (bot.partyId) pushActivity(leaveParty(bot, bot.partyId));
    const party = findOrCreateParty(leader);
    for (const other of data.parties) {
      if (other.id !== party.id) {
        other.members = other.members.filter((m) => m !== bot.accountId);
        other.ready = other.ready.filter((m) => m !== bot.accountId);
      }
    }
    if (!party.members.includes(bot.accountId)) party.members.push(bot.accountId);
    party.playlist = bot.settings.playlist;
    party.botFill = bot.settings.botFill;
    party.inMatch = false;
    bot.partyId = party.id;
    bot.state = 'InParty';
    if (!bot.uptimeStartedAt) bot.uptimeStartedAt = nowSec();
    pushActivity(
      `${bot.displayName} joined party ${party.id} (leader ${leader}, playlist ${bot.settings.playlist}, AI fill ${bot.settings.botFill}).`,
    );
    return snapshotJson();
  }

  if (action === 'leave') {
    if (bot.partyId) pushActivity(leaveParty(bot, bot.partyId));
    else pushActivity(`${bot.displayName} is not in a party.`);
    bot.state = 'IdleInLobby';
    return snapshotJson();
  }

  if (action === 'ready' || action === 'unready') {
    const party = data.parties.find((p) => p.id === bot.partyId);
    if (!party) throw badRequest('Bot is not in a party.');
    const isReady = action === 'ready';
    if (isReady) {
      if (!party.ready.includes(bot.accountId)) party.ready.push(bot.accountId);
    } else {
      party.ready = party.ready.filter((m) => m !== bot.accountId);
    }
    bot.state = isReady ? 'Ready' : 'InParty';
    pushActivity(`${bot.displayName} is ${isReady ? 'ready' : 'not ready'}.`);
    return snapshotJson();
  }

  if (action === 'promote') {
    const party = data.parties.find((p) => p.id === bot.partyId);
    if (!party) throw badRequest('Bot is not in a party.');
    const newLeader = (target || '').trim() || bot.accountId;
    if (!party.members.includes(newLeader)) throw badRequest("Target is not in the bot's party.");
    party.leader = newLeader;
    pushActivity(`${bot.displayName} promoted ${newLeader} to party leader.`);
    return snapshotJson();
  }

  if (action === 'kick') {
    const party = data.parties.find((p) => p.id === bot.partyId);
    if (!party) throw badRequest('Bot is not in a party.');
    const targetAcc = (target || '').trim();
    if (!targetAcc) throw badRequest('kick needs a target account id.');
    if (party.leader !== bot.accountId) throw badRequest('Only the party leader can kick members.');
    if (targetAcc === party.leader) throw badRequest('The leader cannot kick themselves.');
    if (!party.members.includes(targetAcc)) throw badRequest("Target is not in the bot's party.");
    party.members = party.members.filter((m) => m !== targetAcc);
    party.ready = party.ready.filter((m) => m !== targetAcc);
    const otherBot = data.bots.find((b) => b.accountId === targetAcc);
    if (otherBot) {
      otherBot.partyId = null;
      if (otherBot.state !== 'Offline') otherBot.state = 'IdleInLobby';
    }
    pushActivity(`${bot.displayName} kicked ${targetAcc} from party ${party.id}.`);
    return snapshotJson();
  }

  throw badRequest(`Unknown party action '${action}'. Use ready, unready, leave, promote, kick or join.`);
}

function friendsAction(botId: string, actionRaw: string, target?: string | null) {
  const data = loadStore();
  const bot = findBot(botId);
  const action = String(actionRaw || '').trim().toLowerCase();
  const targetAcc = (target || '').trim();
  if (!targetAcc) throw badRequest('Target account is required for friend action.');
  const list = data.friends[botId] || [];
  let note: string;
  if (action === 'add' || action === 'accept') {
    if (!list.some((f) => f.toLowerCase() === targetAcc.toLowerCase())) {
      list.push(targetAcc);
    }
    data.friends[botId] = list;
    note = `${bot.displayName} added friend ${targetAcc}.`;
  } else if (action === 'remove' || action === 'decline') {
    data.friends[botId] = list.filter((f) => f.toLowerCase() !== targetAcc.toLowerCase());
    note = `${bot.displayName} removed friend ${targetAcc}.`;
  } else {
    throw badRequest(`Unknown friend action '${action}'. Use add or remove.`);
  }
  pushActivity(note);
  return { ok: true, detail: note, snapshot: snapshotJson() };
}

function onFriendRequest(botId: string, fromAccount: string, fromName?: string | null) {
  const from = fromAccount.trim();
  if (!from || !isSafeToken(from)) throw badRequest('fromAccount is invalid.');
  const bot = findBot(botId);
  const data = loadStore();
  const allowed = whitelistAllows(bot.settings, from, fromName);
  const accepted = bot.settings.autoAcceptFriends && allowed;
  let note: string;
  if (accepted) {
    const list = data.friends[botId] || [];
    if (!list.some((f) => f.toLowerCase() === from.toLowerCase())) list.push(from);
    data.friends[botId] = list;
    note = `${bot.displayName} accepted friend request from ${from}.`;
  } else if (!allowed) {
    note = `${bot.displayName} ignored friend request from non-whitelisted ${from}.`;
  } else {
    note = `${bot.displayName} left friend request from ${from} pending (auto-accept is off).`;
  }
  pushActivity(note);
  return { ok: true, accepted, detail: note, snapshot: snapshotJson() };
}

function onPartyInvite(botId: string, fromAccount: string, fromName?: string | null) {
  const from = fromAccount.trim();
  if (!from || !isSafeToken(from)) throw badRequest('fromAccount is invalid.');
  const bot = findBot(botId);
  if (bot.state === 'Offline') throw badRequest('Bot is offline. Start it first.');
  const allowed = whitelistAllows(bot.settings, from, fromName);
  if (!bot.settings.autoAcceptInvites) {
    const note = `${bot.displayName} left party invite from ${from} pending (auto-accept is off).`;
    pushActivity(note);
    return { ok: true, accepted: false, detail: note, snapshot: snapshotJson() };
  }
  if (!allowed) {
    const note = `${bot.displayName} declined party invite from non-whitelisted ${from}.`;
    pushActivity(note);
    return { ok: true, accepted: false, detail: note, snapshot: snapshotJson() };
  }
  partyAction(botId, 'join', from, from);
  const note = `${bot.displayName} auto-accepted the party invite from ${from}.`;
  pushActivity(note);
  return { ok: true, accepted: true, detail: note, snapshot: snapshotJson() };
}

function onMatchLaunch(botId: string) {
  const data = loadStore();
  const bot = findBot(botId);
  if (bot.state === 'Offline') throw badRequest('Bot is offline. Start it first.');
  let note: string;
  if (bot.partyId) {
    const pid = bot.partyId;
    const party = data.parties.find((p) => p.id === pid);
    if (party) {
      party.inMatch = true;
      party.ready = [];
    }
    if (bot.settings.autoLeaveOnLaunch) {
      leaveParty(bot, pid);
      bot.state = 'IdleInLobby';
      note = `${bot.displayName} left party ${pid} when the match launched and returned to IdleInLobby (bot lobby mode).`;
    } else {
      note = `${bot.displayName} stays in party ${pid} for the match (${bot.settings.mode} mode).`;
      bot.state = 'InMatch';
    }
  } else if (bot.settings.autoLeaveOnLaunch) {
    note = `${bot.displayName} saw a match launch with no party; staying idle.`;
  } else {
    note = `${bot.displayName} entered the match (${bot.settings.mode} mode).`;
    bot.state = 'InMatch';
  }
  pushActivity(note);
  return { ok: true, detail: note, snapshot: snapshotJson() };
}

function randomizeFlex(botId: string) {
  const bot = findBot(botId);
  const outfits = searchCatalog('', 'outfits', 40);
  const emotes = searchCatalog('', 'emotes', 20);
  if (outfits.length === 0) throw badRequest('No outfits are available in the catalog yet.');
  const seed = (nowSec() + bot.displayName.length * 31) % 9973;
  const outfit = outfits[seed % outfits.length];
  const emote = emotes.length > 0 ? emotes[seed % emotes.length] : null;
  bot.equipped.outfit = outfit.templateId;
  if (emote) bot.equipped.emote = emote.templateId;
  pushActivity(
    `${bot.displayName} randomized flex: ${outfit.name} (${outfit.templateId})${emote ? `, emote ${emote.name}` : ''}.`,
  );
  return { ok: true, bot: botJson(bot), snapshot: snapshotJson() };
}

// ---------------------------------------------------------------------------
// Party chat commands
// ---------------------------------------------------------------------------

type ChatCommand =
  | { kind: 'skin' | 'backpack' | 'pickaxe' | 'emote' | 'kicks' | 'wrap'; value: string }
  | { kind: 'stopemote' | 'ready' | 'unready' | 'leave' | 'help' }
  | { kind: 'level' | 'crowns'; value: number }
  | { kind: 'platform' | 'kick' | 'playlist'; value: string }
  | { kind: 'promote'; value: string | null }
  | { kind: 'preset'; action: 'save' | 'load'; value: string };

function parseChatCommand(line: string): ChatCommand | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('!')) return null;
  const body = trimmed.slice(1);
  const spaceIdx = body.search(/\s/);
  const head = (spaceIdx < 0 ? body : body.slice(0, spaceIdx)).toLowerCase();
  const rest = (spaceIdx < 0 ? '' : body.slice(spaceIdx + 1)).trim();
  const need = (): string | null => (rest ? rest : null);
  switch (head) {
    case 'skin':
    case 'outfit': {
      const v = need();
      return v ? { kind: 'skin', value: v } : null;
    }
    case 'backpack':
    case 'backbling': {
      const v = need();
      return v ? { kind: 'backpack', value: v } : null;
    }
    case 'pickaxe': {
      const v = need();
      return v ? { kind: 'pickaxe', value: v } : null;
    }
    case 'emote': {
      const v = need();
      return v ? { kind: 'emote', value: v } : null;
    }
    case 'stopemote':
      return { kind: 'stopemote' };
    case 'kicks':
    case 'shoes': {
      const v = need();
      return v ? { kind: 'kicks', value: v } : null;
    }
    case 'wrap': {
      const v = need();
      return v ? { kind: 'wrap', value: v } : null;
    }
    case 'level': {
      const n = Number(rest);
      return rest && Number.isFinite(n) && n >= 0 ? { kind: 'level', value: Math.trunc(n) } : null;
    }
    case 'crowns': {
      const n = Number(rest);
      return rest && Number.isFinite(n) && n >= 0 ? { kind: 'crowns', value: Math.trunc(n) } : null;
    }
    case 'platform': {
      const v = need();
      return v ? { kind: 'platform', value: v } : null;
    }
    case 'ready':
      return { kind: 'ready' };
    case 'unready':
      return { kind: 'unready' };
    case 'leave':
      return { kind: 'leave' };
    case 'promote':
      return { kind: 'promote', value: rest || null };
    case 'kick': {
      const v = need();
      return v ? { kind: 'kick', value: v } : null;
    }
    case 'playlist': {
      const v = need();
      return v ? { kind: 'playlist', value: v } : null;
    }
    case 'preset': {
      const parts = rest.split(/\s+/);
      const action = (parts.shift() || '').toLowerCase();
      const name = parts.join(' ').trim();
      if (!name || (action !== 'save' && action !== 'load')) return null;
      return { kind: 'preset', action, value: name };
    }
    case 'help':
      return { kind: 'help' };
    default:
      return null;
  }
}

function applyChatCommand(botId: string, cmd: ChatCommand): string {
  const bot = findBot(botId);
  if (bot.state === 'Offline') throw badRequest('Bot is offline. Start it first.');
  switch (cmd.kind) {
    case 'skin':
      return `${bot.displayName} equipped outfit ${setCosmetic(botId, 'outfit', cmd.value).equipped.outfit}.`;
    case 'backpack':
      return `${bot.displayName} equipped back bling ${setCosmetic(botId, 'backBling', cmd.value).equipped.backBling}.`;
    case 'pickaxe':
      return `${bot.displayName} equipped pickaxe ${setCosmetic(botId, 'pickaxe', cmd.value).equipped.pickaxe}.`;
    case 'emote':
      return `${bot.displayName} equipped emote ${setCosmetic(botId, 'emote', cmd.value).equipped.emote}.`;
    case 'stopemote':
      setCosmetic(botId, 'emote', '');
      return `${bot.displayName} cleared the emote.`;
    case 'kicks':
      return `${bot.displayName} equipped kicks ${setCosmetic(botId, 'kicks', cmd.value).equipped.kicks}.`;
    case 'wrap':
      return `${bot.displayName} equipped wrap ${setCosmetic(botId, 'wrap', cmd.value).equipped.wrap}.`;
    case 'level':
      patchSettings(botId, { level: cmd.value });
      return `${bot.displayName} level set to ${bot.settings.level}.`;
    case 'crowns':
      patchSettings(botId, { crowns: cmd.value });
      return `${bot.displayName} crown wins set to ${bot.settings.crowns}.`;
    case 'platform':
      patchSettings(botId, { platform: cmd.value });
      return `${bot.displayName} platform set to ${bot.settings.platform}.`;
    case 'ready':
      partyAction(botId, 'ready');
      return `${bot.displayName} is ready.`;
    case 'unready':
      partyAction(botId, 'unready');
      return `${bot.displayName} is not ready.`;
    case 'leave':
      partyAction(botId, 'leave');
      return `${bot.displayName} left the party.`;
    case 'promote':
      partyAction(botId, 'promote', cmd.value);
      return `${bot.displayName} updated the party leader.`;
    case 'kick':
      partyAction(botId, 'kick', cmd.value);
      return `${bot.displayName} kicked ${cmd.value}.`;
    case 'playlist': {
      const aliases: Record<string, string> = {
        solo: 'Playlist_DefaultSolo',
        duo: 'Playlist_DefaultDuo',
        trio: 'Playlist_DefaultTrio',
        squad: 'Playlist_DefaultSquad',
        zerobuild: 'Playlist_NoBuildBR_Duo',
        nobuild: 'Playlist_NoBuildBR_Duo',
        reload: 'Playlist_Reload_Duo',
        og: 'Playlist_PlaygroundV2',
      };
      const playlist = aliases[cmd.value.trim().toLowerCase()];
      if (!playlist) {
        throw badRequest(`Unknown playlist '${cmd.value.trim().toLowerCase()}'. Use solo, duo, trio, squad, zerobuild, reload or og.`);
      }
      patchSettings(botId, { playlist });
      return `${bot.displayName} private-server playlist set to ${bot.settings.playlist}.`;
    }
    case 'preset': {
      if (cmd.action === 'save') {
        const preset = presetSave({
          name: cmd.value,
          cosmetics: bot.equipped,
          settings: bot.settings,
        });
        return `Saved preset '${preset.name}' (${preset.id}).`;
      }
      const preset = presetLookup(cmd.value);
      bot.equipped = normalizeCosmetics(preset.cosmetics);
      if (preset.settings) bot.settings = normalizeSettings(preset.settings);
      pushActivity(`${bot.displayName} loaded preset '${preset.name}'.`);
      return `Loaded preset '${preset.name}'.`;
    }
    case 'help':
      return CHAT_HELP;
  }
}

function pickBotForChat(fromAccount: string): LobbyBotRecord | null {
  const data = loadStore();
  const self = data.bots.find((b) => b.accountId === fromAccount);
  if (self) return self;
  const inParty = data.bots
    .filter((b) => {
      const party = b.partyId ? data.parties.find((p) => p.id === b.partyId) : null;
      return party ? party.members.includes(fromAccount) : false;
    })
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  if (inParty[0]) return inParty[0];
  const active = data.bots.filter((b) => b.state !== 'Offline').sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return active[0] || null;
}

function chatWithBot(botId: string, fromAccount: string, message: string) {
  findBot(botId);
  const trimmed = String(message || '').trim();
  if (!trimmed) throw badRequest('Message is empty.');
  const from = fromAccount.trim() || 'local_player';
  const cmd = parseChatCommand(trimmed);
  if (!cmd) {
    if (trimmed.startsWith('!')) {
      return { ok: true, reply: `Unknown command '${trimmed}'. ${CHAT_HELP}`, snapshot: snapshotJson() };
    }
    pushActivity(`${from} -> party: ${trimmed}`);
    return { ok: true, reply: null, snapshot: snapshotJson() };
  }
  try {
    return { ok: true, reply: applyChatCommand(botId, cmd), snapshot: snapshotJson() };
  } catch (err) {
    return {
      ok: true,
      reply: `Bot command failed: ${err instanceof Error ? err.message : String(err)}`,
      snapshot: snapshotJson(),
    };
  }
}

// ---------------------------------------------------------------------------
// HTTP dispatch (same routes and shapes as ProjectR-Backend /api/lobby-bots)
// ---------------------------------------------------------------------------

async function localDispatch(method: string, suffix: string, body: unknown): Promise<Record<string, unknown>> {
  const url = new URL(`/api/lobby-bots${suffix || ''}`, 'http://portal.local');
  const parts = url.pathname
    .split('/')
    .filter(Boolean)
    .slice(2)
    .map((p) => decodeURIComponent(p));
  const payload = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const M = method.toUpperCase();
  const data = loadStore();

  if (parts.length === 0) {
    if (M !== 'GET') throw new HttpError(405, 'Method not allowed.');
    return snapshotJson();
  }

  if (parts[0] === 'catalog' && parts.length === 1) {
    if (M !== 'GET') throw new HttpError(405, 'Method not allowed.');
    const q = url.searchParams.get('q') || '';
    const category = url.searchParams.get('category');
    const limit = Number(url.searchParams.get('limit') || 40) || 40;
    const items = searchCatalog(q, category, limit);
    return { query: q, count: items.length, items };
  }

  if (parts[0] === 'presets' && parts.length === 1) {
    if (M === 'GET') return { presets: data.presets };
    if (M === 'POST') return { ok: true, preset: presetSave(payload) };
    throw new HttpError(405, 'Method not allowed.');
  }

  if (parts[0] === 'vault') {
    if (parts.length === 1) {
      if (M !== 'GET') throw new HttpError(405, 'Method not allowed.');
      const vaultState = vaultLockedState();
      return {
        entries: data.vault.map(vaultSummary),
        vaultLocked: vaultState.locked,
        vaultKeyEnv: VAULT_KEY_ENV,
        vaultKeyHint: VAULT_KEY_HINT,
        vaultKeyError: vaultState.error,
        localOnly: true,
      };
    }
    if (parts[1] === 'link' && parts.length === 2) {
      if (M !== 'POST') throw new HttpError(405, 'Method not allowed.');
      return await vaultLink(payload);
    }
    if (parts.length === 2) {
      if (M !== 'DELETE') throw new HttpError(405, 'Method not allowed.');
      return vaultDelete(parts[1]);
    }
    throw notFound('Unknown lobby-bot route.');
  }

  if (parts[0] === 'spawn' && parts.length === 1) {
    if (M !== 'POST') throw new HttpError(405, 'Method not allowed.');
    return spawnBot(payload);
  }

  const botId = parts[0];
  if (parts.length === 1) {
    if (M === 'DELETE') return removeBot(botId);
    throw new HttpError(405, 'Method not allowed.');
  }
  const action = parts[1];
  if (parts.length === 2) {
    if (action === 'stop' && M === 'POST') return stopBot(botId);
    if (action === 'resume' && M === 'POST') return resumeBot(botId);
    if (action === 'cosmetics' && M === 'PATCH') return patchCosmetics(botId, payload);
    if (action === 'settings' && M === 'PATCH') return patchSettings(botId, payload);
    if (action === 'events' && M === 'POST') {
      const event = String(payload['event'] ?? '').trim().toLowerCase();
      const fromAccount = fieldOf(payload, ['fromAccount', 'from_account', 'account', 'from']) || 'local_player';
      const fromName = fieldOf(payload, ['fromName', 'from_name', 'name']);
      if (event === 'party_invite' || event === 'invite') return onPartyInvite(botId, fromAccount, fromName);
      if (event === 'friend_request' || event === 'friend') return onFriendRequest(botId, fromAccount, fromName);
      if (event === 'match_launch' || event === 'launch') return onMatchLaunch(botId);
      if (event === 'randomize' || event === 'randomize_flex') return randomizeFlex(botId);
      throw badRequest(`Unknown local event '${event}'. Use party_invite, friend_request, match_launch or randomize.`);
    }
    if (action === 'chat' && M === 'POST') {
      const message = String(payload['message'] ?? '');
      const from = fieldOf(payload, ['from', 'fromAccount', 'from_account', 'account']) || 'local_player';
      return chatWithBot(botId, from, message);
    }
    throw notFound('Unknown lobby-bot route.');
  }
  if (parts.length === 3 && M === 'POST' && action === 'party' && parts[2] === 'action') {
    const target = fieldOf(payload, ['target', 'targetAccountId', 'target_account_id']);
    const actor = fieldOf(payload, ['actor', 'actorAccountId', 'actor_account_id', 'from']);
    return partyAction(botId, String(payload['action'] ?? ''), target, actor);
  }
  if (parts.length === 3 && M === 'POST' && action === 'friends' && parts[2] === 'action') {
    const target = fieldOf(payload, ['target', 'targetAccountId', 'target_account_id', 'account', 'friend']);
    return friendsAction(botId, String(payload['action'] ?? ''), target);
  }
  throw notFound('Unknown lobby-bot route.');
}

/** Run one lobby-bot API call against the portal's built-in engine. */
export async function localLobbyBotApi(
  method: string,
  suffix: string,
  body?: unknown,
): Promise<LocalLobbyBotResult> {
  try {
    const data = await localDispatch(method, suffix, body);
    if (method.toUpperCase() !== 'GET') {
      saveStore();
      broadcastSnapshot();
    }
    return { ok: true, status: 200, data };
  } catch (err) {
    if (err instanceof HttpError) return { ok: false, status: err.status, data: { error: err.message } };
    return { ok: false, status: 500, data: { error: err instanceof Error ? err.message : String(err) } };
  }
}

// ---------------------------------------------------------------------------
// Minimal same-origin WebSocket push at /ws/lobby-bots (no extra dependency)
// ---------------------------------------------------------------------------

const wsClients = new Set<Duplex>();

function wsTextFrame(text: string): Buffer {
  const payload = Buffer.from(text, 'utf8');
  let header: Buffer;
  if (payload.length < 126) {
    header = Buffer.from([0x81, payload.length]);
  } else if (payload.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(payload.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(payload.length), 2);
  }
  return Buffer.concat([header, payload]);
}

function sendSnapshot(socket: Duplex): void {
  try {
    socket.write(wsTextFrame(JSON.stringify(snapshotJson())));
  } catch {
    wsClients.delete(socket);
  }
}

function broadcastSnapshot(): void {
  if (wsClients.size === 0) return;
  const frame = wsTextFrame(JSON.stringify(snapshotJson()));
  for (const socket of [...wsClients]) {
    try {
      socket.write(frame);
    } catch {
      wsClients.delete(socket);
    }
  }
}

/** Attach the portal's lobby-bot WebSocket upgrade handler to the HTTP server. */
export function registerLocalLobbyBotsWs(server: HttpServer): void {
  server.on('upgrade', (req: IncomingMessage, socket: Duplex) => {
    let pathname = '/';
    try {
      pathname = new URL(req.url || '/', 'http://portal.local').pathname;
    } catch {
      return;
    }
    if (pathname !== '/ws/lobby-bots') return;
    const key = req.headers['sec-websocket-key'];
    if (typeof key !== 'string' || !key) {
      socket.destroy();
      return;
    }
    const accept = crypto
      .createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '',
        '',
      ].join('\r\n'),
    );
    wsClients.add(socket);
    sendSnapshot(socket);
    const cleanup = () => wsClients.delete(socket);
    socket.on('data', (chunk: Buffer) => {
      const opcode = chunk[0] & 0x0f;
      if (opcode === 0x8) {
        try {
          socket.end(Buffer.from([0x88, 0x00]));
        } catch {
          // ignore
        }
        cleanup();
      } else if (opcode === 0x9) {
        try {
          socket.write(Buffer.from([0x8a, 0x00]));
        } catch {
          // ignore
        }
      }
    });
    socket.on('close', cleanup);
    socket.on('end', cleanup);
    socket.on('error', cleanup);
  });
}
