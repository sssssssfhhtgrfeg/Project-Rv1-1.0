import fs from 'node:fs';
import path from 'node:path';
import { isEmPlaceholderItemId, isPhPlaceholderEntry, isPlaceholderIconUrl } from './phIconDetector.ts';
import { evaluatePurgeCandidate } from './releasePurge.ts';

export type ReleaseStatus =
  | 'UNRELEASED_ENCRYPTED'
  | 'UNRELEASED_DECRYPTED'
  | 'TBD_PLACEHOLDER'
  | 'DEV_NPC_BOSS_ONLY'
  | 'SCRAPPED_REMOVED';

export type UnreleasedSource =
  | 'metadata_index'
  | 'fortnite_api'
  | 'fnbr_co'
  | 'fndb_gg'
  | 'weirdgloop_wiki'
  | 'tcrf_unused'
  | 'pak_scanner';

export type ChapterEraFilter =
  | 'all'
  | 'OT_CERT'
  | 'CH1'
  | 'CH2'
  | 'CH3'
  | 'CH4'
  | 'CH5'
  | 'CH6'
  | 'CH7'
  | 'CH8_INF';

export interface UnreleasedVariantOption {
  channel: string;
  tag: string;
  name: string;
  imageUrl?: string | null;
}

export interface UnreleasedCatalogItem {
  templateId: string;
  id: string;
  backendType: string;
  category: string;
  name: string;
  hasDisplayName: boolean;
  description: string;
  rarity: string;
  series: string | null;
  releaseStatus: ReleaseStatus;
  classificationReason: string;
  source: UnreleasedSource;
  iconUrl: string | null;
  fallbackIconUrl: string | null;
  hasIcon: boolean;
  seasonNum: number;
  chapterEra: Exclude<ChapterEraFilter, 'all'>;
  chapterEraLabel: string;
  firstSeenBuild: string;
  lastSeenBuild: string;
  addedDate: string | null;
  introductionText: string;
  styleCount: number;
  hasVariants: boolean;
  variants: UnreleasedVariantOption[];
  gameplayTags: string[];
  rawMetadata: Record<string, unknown>;
}

export interface XmppProfileChangeEvent {
  type: 'com.epicgames.fortnite.core.game.profile_change';
  profileId: 'athena' | 'common_core';
  profileRevision: number;
  profileChangesBaseRevision: number;
  templateId: string;
  slot: string;
  variantTag: string | null;
  accountId: string;
  timestamp: string;
}

export interface UnreleasedSandboxState {
  lockerMode: 'clean' | 'unreleased_all';
  profileRevision: number;
  equippedByAccount: Record<string, Record<string, { templateId: string; variantTag: string | null; updatedAt: string }>>;
  grantedByAccount: Record<string, string[]>;
  recentXmppEvents: XmppProfileChangeEvent[];
  lastSyncedAt: string;
  lastSyncSources: string[];
}

export interface UnreleasedSummaryResponse {
  totalRawItems: number;
  latestPatchAdditions: number;
  latestBuildVersion: string;
  statusCounts: Record<ReleaseStatus, number>;
  categoryCounts: Record<string, number>;
  eraCounts: Record<string, number>;
  withIconCount: number;
  withVariantsCount: number;
  sandbox: {
    lockerMode: 'clean' | 'unreleased_all';
    isolatedFromCleanAll: true;
    profileRevision: number;
    equippedCount: number;
    recentXmppEvents: XmppProfileChangeEvent[];
    lastSyncedAt: string;
    lastSyncSources: string[];
  };
}

export interface UnreleasedQueryOptions {
  status?: string;
  category?: string;
  chapterEra?: string;
  buildVersion?: string;
  hasIcon?: boolean;
  hasVariants?: boolean;
  q?: string;
  page?: number;
  limit?: number;
}

export interface UnreleasedQueryResult {
  items: UnreleasedCatalogItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  filtersApplied: {
    status: string;
    category: string;
    chapterEra: string;
    buildVersion: string | null;
    hasIcon: boolean | null;
    hasVariants: boolean | null;
    q: string;
  };
}

export interface UnreleasedDiffResult {
  oldBuild: string;
  newBuild: string;
  addedCount: number;
  removedCount: number;
  retainedCount: number;
  added: UnreleasedCatalogItem[];
  removed: UnreleasedCatalogItem[];
}

interface MetadataIndexItem {
  id: string;
  templateId?: string;
  name?: string;
  backendType?: string;
  category?: string;
  rarity?: string;
  series?: string | null;
  iconUrl?: string | null;
  fallbackIconUrl?: string | null;
  seasonNum?: number;
  introductionText?: string;
  priceVbucks?: number;
  styleCount?: number;
  exclusive?: boolean;
  ogReason?: string | null;
  isReleased?: boolean;
  description?: string;
  tags?: string[];
  added?: string;
  variants?: Array<{ channel?: string; options?: Array<{ tag?: string; name?: string; image?: string }> }>;
}

const DATA_DIR = path.resolve('data');
const SANDBOX_FILE = path.join(DATA_DIR, 'unreleased_sandbox.json');
const METADATA_INDEX_FILE = path.resolve('cache/cosmetics/metadata_index.json');
const LATEST_BUILD_VERSION = '44.10';

const DEFAULT_SANDBOX_STATE: UnreleasedSandboxState = {
  lockerMode: 'clean',
  profileRevision: 1,
  equippedByAccount: {},
  grantedByAccount: {},
  recentXmppEvents: [],
  lastSyncedAt: new Date(0).toISOString(),
  lastSyncSources: ['metadata_index'],
};

const ENCRYPTED_REGEX = /(^|[_:\-\s/])(encrypted|aes[_-]?locked|pakchunk\d+_s\d+|dynamic_aes)([_:\-\s/]|$)/i;
const SCRAPPED_REGEX =
  /(^|[_:\-\s/])(scrapped|removed|deprecated|cutcontent|cut_content|obsolete|retired|deleted|tcrf)([_:\-\s/]|$)/i;
const DEV_NPC_BOSS_REGEX =
  /(^|[_:\-/])(cid_npc|bid_npc|character_npc|eid_npc|ioguard|henchman|ai_only|bot_only|cine|cinematic|cutscene|husk|mistmonster|mutant|devonly|dev_only|qa_only|debug|test_god|pickaxe_dev|boss_npc|miniboss)([_:\-/]|$)|(_npc|_boss|_cine|_dev|_debug|_qa)$/i;
const TBD_PLACEHOLDER_REGEX =
  /(^|[_:\-/])(tbd|placeholder|proto|prototype|wip|temp|dummy|staging|do_not_ship|donotship|do_not_use|default_?test|proxytest|000_test)([_:\-/]|$)|(_test|_proto|_tbd)$/i;

export const RELEASE_STATUS_LIST: ReleaseStatus[] = [
  'UNRELEASED_ENCRYPTED',
  'UNRELEASED_DECRYPTED',
  'TBD_PLACEHOLDER',
  'DEV_NPC_BOSS_ONLY',
  'SCRAPPED_REMOVED',
];

export const RELEASE_STATUS_LABELS: Record<ReleaseStatus, string> = {
  UNRELEASED_ENCRYPTED: 'Encrypted Pak',
  UNRELEASED_DECRYPTED: 'Decrypted Leak',
  TBD_PLACEHOLDER: 'TBD & Test',
  DEV_NPC_BOSS_ONLY: 'NPC / Boss / Cine',
  SCRAPPED_REMOVED: 'Scrapped',
};

export function mapSeasonToChapterEra(seasonNum: number): {
  era: Exclude<ChapterEraFilter, 'all'>;
  label: string;
  approxBuild: string;
} {
  const s = Number.isFinite(seasonNum) ? Math.max(0, Math.trunc(seasonNum)) : 0;
  if (s <= 0) return { era: 'OT_CERT', label: 'OT / Cert', approxBuild: 'Cert-CL-3532353' };
  if (s <= 10) return { era: 'CH1', label: `Ch1 S${s}`, approxBuild: `${s}.40` };
  if (s <= 18) return { era: 'CH2', label: `Ch2 S${s - 10}`, approxBuild: `${s}.61` };
  if (s <= 22) return { era: 'CH3', label: `Ch3 S${s - 18}`, approxBuild: `${s}.40` };
  if (s <= 27) return { era: 'CH4', label: `Ch4 S${s - 22}`, approxBuild: `${s}.10` };
  if (s <= 32) return { era: 'CH5', label: `Ch5 S${s - 27}`, approxBuild: `${s}.40` };
  if (s <= 37) return { era: 'CH6', label: `Ch6 S${s - 32}`, approxBuild: `${s}.30` };
  if (s <= 41) return { era: 'CH7', label: `Ch7 S${s - 37}`, approxBuild: `${s}.20` };
  return { era: 'CH8_INF', label: `Ch8 S${Math.max(1, s - 41)}`, approxBuild: LATEST_BUILD_VERSION };
}

export function classifyUnreleasedStatus(input: {
  id: string;
  templateId?: string;
  name?: string;
  description?: string;
  tags?: string[];
  hasIcon?: boolean;
  isEncrypted?: boolean;
  isRemoved?: boolean;
}): { status: ReleaseStatus; reason: string } {
  const idStr = `${input.templateId || ''} ${input.id || ''}`;
  const nameStr = (input.name || '').trim();
  const descStr = (input.description || '').trim();
  const tagStr = (input.tags || []).join(' ');
  const combined = `${idStr} ${descStr} ${tagStr}`;

  if (input.isEncrypted || ENCRYPTED_REGEX.test(combined)) {
    return { status: 'UNRELEASED_ENCRYPTED', reason: 'AES-encrypted staging manifest reference' };
  }
  if (input.isRemoved || SCRAPPED_REGEX.test(idStr) || SCRAPPED_REGEX.test(tagStr)) {
    return { status: 'SCRAPPED_REMOVED', reason: 'Marked scrapped, deprecated, or removed from retail manifests' };
  }
  if (
    DEV_NPC_BOSS_REGEX.test(idStr) ||
    DEV_NPC_BOSS_REGEX.test(tagStr) ||
    /\b(npc only|dev only|ai only|io guard|cinematic mesh)\b/i.test(`${nameStr} ${descStr}`)
  ) {
    return { status: 'DEV_NPC_BOSS_ONLY', reason: 'NPC, boss, cinematic (_CINE), or dev-only definition' };
  }
  if (
    !nameStr ||
    nameStr.toLowerCase() === 'null' ||
    nameStr.toLowerCase() === 'tbd' ||
    nameStr.toLowerCase() === 'unnamed' ||
    TBD_PLACEHOLDER_REGEX.test(idStr) ||
    /^tbd$/i.test(nameStr)
  ) {
    return { status: 'TBD_PLACEHOLDER', reason: 'TBD, placeholder, prototype, or test asset identifier' };
  }
  if (input.hasIcon === false && /banner|test|proxy|default|temp/i.test(idStr)) {
    return { status: 'TBD_PLACEHOLDER', reason: 'Missing retail icon with placeholder identifier' };
  }
  return { status: 'UNRELEASED_DECRYPTED', reason: 'Present in decrypted manifests without retail release provenance' };
}

function parseBuildNumeric(raw: string): number {
  const clean = String(raw || '').trim().toLowerCase();
  if (!clean) return 0;
  if (clean.includes('ot') || clean.includes('cert') || clean.includes('3532353')) return 0.5;
  const m = clean.match(/(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : 0;
}

function inferSlotFromBackendType(backendType: string): string {
  const bt = backendType.toLowerCase();
  if (bt.includes('character')) return 'Character';
  if (bt.includes('backpack')) return 'Backpack';
  if (bt.includes('pickaxe')) return 'Pickaxe';
  if (bt.includes('glider')) return 'Glider';
  if (bt.includes('skydivecontrail')) return 'SkyDiveContrail';
  if (bt.includes('dance') || bt.includes('emoji') || bt.includes('spray') || bt.includes('toy')) return 'Dance';
  if (bt.includes('wrap')) return 'ItemWrap';
  if (bt.includes('musicpack')) return 'MusicPack';
  if (bt.includes('loadingscreen')) return 'LoadingScreen';
  if (bt.includes('shoes')) return 'Shoes';
  if (bt.includes('companion') || bt.includes('pet')) return 'Sidekick';
  if (bt.includes('sparks') && bt.includes('song')) return 'JamTrack';
  if (bt.includes('sparks') && bt.includes('aura')) return 'SparksAura';
  if (bt.includes('sparks')) return 'Instrument';
  if (bt.includes('vehicle')) return 'Vehicle';
  if (bt.includes('banner')) return 'BannerIcon';
  return 'Character';
}

function deriveVariants(item: MetadataIndexItem): UnreleasedVariantOption[] {
  if (Array.isArray(item.variants) && item.variants.length > 0) {
    const out: UnreleasedVariantOption[] = [];
    for (const v of item.variants) {
      const channel = v.channel || 'Material';
      for (const opt of v.options || []) {
        if (!opt.tag && !opt.name) continue;
        out.push({
          channel,
          tag: String(opt.tag || opt.name || 'Default'),
          name: String(opt.name || opt.tag || 'Default'),
          imageUrl: opt.image || null,
        });
      }
    }
    if (out.length > 0) return out;
  }
  const count = Math.max(1, Number(item.styleCount || 1));
  if (count <= 1) return [];
  const out: UnreleasedVariantOption[] = [
    { channel: 'Material', tag: 'Mat0', name: 'Default', imageUrl: item.iconUrl || null },
  ];
  for (let i = 1; i < Math.min(count, 8); i++) {
    out.push({
      channel: 'Material',
      tag: `Mat${i}`,
      name: `Style ${i + 1}`,
      imageUrl: item.iconUrl || null,
    });
  }
  return out;
}

function readSandboxStateFromDisk(): UnreleasedSandboxState {
  try {
    if (!fs.existsSync(SANDBOX_FILE)) return { ...DEFAULT_SANDBOX_STATE };
    const raw = JSON.parse(fs.readFileSync(SANDBOX_FILE, 'utf8')) as Partial<UnreleasedSandboxState>;
    return {
      lockerMode: raw.lockerMode === 'unreleased_all' ? 'unreleased_all' : 'clean',
      profileRevision: Number.isFinite(raw.profileRevision) ? Number(raw.profileRevision) : 1,
      equippedByAccount: raw.equippedByAccount && typeof raw.equippedByAccount === 'object' ? raw.equippedByAccount : {},
      grantedByAccount: raw.grantedByAccount && typeof raw.grantedByAccount === 'object' ? raw.grantedByAccount : {},
      recentXmppEvents: Array.isArray(raw.recentXmppEvents) ? raw.recentXmppEvents.slice(0, 50) : [],
      lastSyncedAt: typeof raw.lastSyncedAt === 'string' ? raw.lastSyncedAt : DEFAULT_SANDBOX_STATE.lastSyncedAt,
      lastSyncSources: Array.isArray(raw.lastSyncSources) ? raw.lastSyncSources : ['metadata_index'],
    };
  } catch {
    return { ...DEFAULT_SANDBOX_STATE };
  }
}

function writeSandboxStateToDisk(state: UnreleasedSandboxState): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(SANDBOX_FILE, JSON.stringify(state, null, 2), 'utf8');
}

function buildEntryFromMetadata(item: MetadataIndexItem, source: UnreleasedSource): UnreleasedCatalogItem | null {
  const id = String(item.id || '').trim();
  if (!id || isEmPlaceholderItemId(id) || isPhPlaceholderEntry(item)) return null;
  const backendType = String(item.backendType || 'AthenaCharacter');
  const templateId = String(item.templateId || `${backendType}:${id}`);
  const rawName = typeof item.name === 'string' ? item.name.trim() : '';
  const hasDisplayName = Boolean(rawName && rawName.toLowerCase() !== 'null' && rawName.toLowerCase() !== 'undefined');
  const cleanIcon =
    item.iconUrl && !isPlaceholderIconUrl(item.iconUrl) ? item.iconUrl : null;
  const cleanFallback =
    item.fallbackIconUrl && !isPlaceholderIconUrl(item.fallbackIconUrl) ? item.fallbackIconUrl : null;
  const hasIcon = Boolean(cleanIcon || cleanFallback);

  const seasonNum = Number.isFinite(item.seasonNum) ? Number(item.seasonNum) : 0;
  const eraInfo = mapSeasonToChapterEra(seasonNum);
  const classification = classifyUnreleasedStatus({
    id,
    templateId,
    name: rawName,
    description: item.description,
    tags: item.tags,
    hasIcon,
  });

  const variants = deriveVariants(item);
  const firstSeenBuild =
    seasonNum > 0
      ? eraInfo.approxBuild
      : 'Cert-CL-3532353';
  const lastSeenBuild =
    classification.status === 'SCRAPPED_REMOVED'
      ? firstSeenBuild
      : seasonNum >= 40
        ? LATEST_BUILD_VERSION
        : eraInfo.approxBuild;

  const gameplayTags = Array.isArray(item.tags) ? item.tags.slice(0, 12) : [];
  if (classification.status === 'DEV_NPC_BOSS_ONLY' && !gameplayTags.includes('Source.NPCOrDev')) {
    gameplayTags.push('Source.NPCOrDev');
  }
  if (classification.status === 'TBD_PLACEHOLDER' && !gameplayTags.includes('Cosmetics.Status.TBD')) {
    gameplayTags.push('Cosmetics.Status.TBD');
  }
  if (classification.status === 'SCRAPPED_REMOVED' && !gameplayTags.includes('Cosmetics.Status.Scrapped')) {
    gameplayTags.push('Cosmetics.Status.Scrapped');
  }

  return {
    templateId,
    id,
    backendType,
    category: String(item.category || 'Outfits'),
    name: hasDisplayName ? rawName : id,
    hasDisplayName,
    description:
      typeof item.description === 'string' && item.description.trim()
        ? item.description.trim()
        : classification.reason,
    rarity: String(item.rarity || 'common').toLowerCase(),
    series: item.series || null,
    releaseStatus: classification.status,
    classificationReason: classification.reason,
    source,
    iconUrl: cleanIcon,
    fallbackIconUrl: cleanFallback,
    hasIcon,
    seasonNum,
    chapterEra: eraInfo.era,
    chapterEraLabel: eraInfo.label,
    firstSeenBuild,
    lastSeenBuild,
    addedDate: typeof item.added === 'string' ? item.added : null,
    introductionText: String(item.introductionText || eraInfo.label),
    styleCount: Math.max(1, Number(item.styleCount || variants.length || 1)),
    hasVariants: variants.length > 0 || Number(item.styleCount || 0) > 1,
    variants,
    gameplayTags,
    rawMetadata: {
      templateId,
      backendType,
      category: item.category || 'Outfits',
      isReleased: false,
      seasonNum,
      releaseStatus: classification.status,
      source,
      hasIcon,
      styleCount: Math.max(1, Number(item.styleCount || 1)),
    },
  };
}

let cachedCatalog: UnreleasedCatalogItem[] | null = null;
let cachedCatalogMtime = 0;

function loadCatalogFromDisk(): UnreleasedCatalogItem[] {
  if (!fs.existsSync(METADATA_INDEX_FILE)) {
    return [];
  }
  const stat = fs.statSync(METADATA_INDEX_FILE);
  if (cachedCatalog && stat.mtimeMs === cachedCatalogMtime) {
    return cachedCatalog;
  }

  const parsed = JSON.parse(fs.readFileSync(METADATA_INDEX_FILE, 'utf8')) as {
    itemsById?: Record<string, MetadataIndexItem>;
  };
  const byTemplate = new Map<string, UnreleasedCatalogItem>();
  const rawItems = Object.values(parsed.itemsById || {});

  for (const item of rawItems) {
    if (!item || !item.id || isEmPlaceholderItemId(item.id) || isPhPlaceholderEntry(item)) continue;
    const isLegitJamTrackPlaceholderId =
      String(item.backendType || '').toLowerCase() === 'sparkssong' &&
      /^sid_placeholder_/i.test(String(item.id));

    // Strict source of truth: include items explicitly marked unreleased,
    // or entries whose internal ID matches dev/NPC/TBD/scrapped heuristics.
    let include = item.isReleased === false;
    if (!include) {
      if (isLegitJamTrackPlaceholderId) continue;
      const idOrName = String(item.id || '');
      const hasExplicitFlag =
        DEV_NPC_BOSS_REGEX.test(idOrName) ||
        TBD_PLACEHOLDER_REGEX.test(idOrName) ||
        SCRAPPED_REGEX.test(idOrName) ||
        ENCRYPTED_REGEX.test(idOrName) ||
        /^tbd$/i.test(String(item.name || '').trim()) ||
        String(item.name || '').trim().toLowerCase() === 'null';
      if (hasExplicitFlag) {
        include = true;
      } else {
        const decision = evaluatePurgeCandidate({
          id: item.id,
          templateId: item.templateId,
          name: item.name,
          backendType: item.backendType,
          iconUrl: item.iconUrl,
          hasIntroduction: Boolean(item.introductionText),
          hasRetailRelease: true,
          requireIcon: false,
          requireProvenance: false,
        });
        if (
          decision.purged &&
          (decision.reason === 'explicit_unreleased_or_dev_flag' || decision.reason === 'npc_or_ai_only')
        ) {
          include = true;
        }
      }
    }
    if (!include) continue;

    const entry = buildEntryFromMetadata(item, 'metadata_index');
    if (!entry) continue;
    byTemplate.set(entry.templateId.toLowerCase(), entry);
  }

  const items = Array.from(byTemplate.values()).sort((a, b) => {
    const iconDiff = Number(b.hasIcon) - Number(a.hasIcon);
    if (iconDiff !== 0) return iconDiff;
    const seasonDiff = b.seasonNum - a.seasonNum;
    if (seasonDiff !== 0) return seasonDiff;
    return a.name.localeCompare(b.name);
  });

  cachedCatalog = items;
  cachedCatalogMtime = stat.mtimeMs;
  return items;
}

export function getAllUnreleasedItems(): UnreleasedCatalogItem[] {
  return loadCatalogFromDisk();
}

export function getUnreleasedItemByTemplateId(rawTemplateId: string): UnreleasedCatalogItem | null {
  const target = decodeURIComponent(String(rawTemplateId || '')).trim().toLowerCase();
  if (!target) return null;
  const items = loadCatalogFromDisk();
  return (
    items.find(
      (i) => i.templateId.toLowerCase() === target || i.id.toLowerCase() === target,
    ) || null
  );
}

export function queryUnreleasedCatalog(opts: UnreleasedQueryOptions = {}): UnreleasedQueryResult {
  const all = loadCatalogFromDisk();
  const status = String(opts.status || 'all').trim().toUpperCase();
  const category = String(opts.category || 'all').trim();
  const chapterEra = String(opts.chapterEra || 'all').trim().toUpperCase();
  const buildVersion = opts.buildVersion ? String(opts.buildVersion).trim() : null;
  const targetBuildNum = buildVersion ? parseBuildNumeric(buildVersion) : null;
  const hasIcon = typeof opts.hasIcon === 'boolean' ? opts.hasIcon : null;
  const hasVariants = typeof opts.hasVariants === 'boolean' ? opts.hasVariants : null;
  const q = String(opts.q || '').trim().toLowerCase();
  const page = Math.max(1, Math.trunc(Number(opts.page) || 1));
  const limit = Math.max(1, Math.min(200, Math.trunc(Number(opts.limit) || 48)));

  const filtered = all.filter((item) => {
    if (status && status !== 'ALL' && item.releaseStatus !== status) return false;
    if (category && category.toLowerCase() !== 'all' && item.category.toLowerCase() !== category.toLowerCase()) {
      return false;
    }
    if (chapterEra && chapterEra !== 'ALL' && item.chapterEra !== chapterEra) return false;
    if (targetBuildNum !== null && targetBuildNum > 0) {
      const firstNum = parseBuildNumeric(item.firstSeenBuild);
      const lastNum = parseBuildNumeric(item.lastSeenBuild);
      if (targetBuildNum < firstNum || targetBuildNum > lastNum + 0.01) return false;
    }
    if (hasIcon !== null && item.hasIcon !== hasIcon) return false;
    if (hasVariants !== null && item.hasVariants !== hasVariants) return false;
    if (q) {
      const hay = `${item.name} ${item.templateId} ${item.id} ${item.category} ${item.description} ${item.firstSeenBuild} ${item.chapterEraLabel}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * limit;

  return {
    items: filtered.slice(start, start + limit),
    total,
    page: safePage,
    limit,
    totalPages,
    filtersApplied: {
      status: status || 'ALL',
      category: category || 'all',
      chapterEra: chapterEra || 'ALL',
      buildVersion,
      hasIcon,
      hasVariants,
      q,
    },
  };
}

export function getUnreleasedSummary(accountId = 'ProjectR_OfflineUser'): UnreleasedSummaryResponse {
  const items = loadCatalogFromDisk();
  const sandbox = readSandboxStateFromDisk();
  const statusCounts: Record<ReleaseStatus, number> = {
    UNRELEASED_ENCRYPTED: 0,
    UNRELEASED_DECRYPTED: 0,
    TBD_PLACEHOLDER: 0,
    DEV_NPC_BOSS_ONLY: 0,
    SCRAPPED_REMOVED: 0,
  };
  const categoryCounts: Record<string, number> = {};
  const eraCounts: Record<string, number> = {};
  let withIconCount = 0;
  let withVariantsCount = 0;
  let latestPatchAdditions = 0;

  for (const item of items) {
    statusCounts[item.releaseStatus] += 1;
    categoryCounts[item.category] = (categoryCounts[item.category] || 0) + 1;
    eraCounts[item.chapterEra] = (eraCounts[item.chapterEra] || 0) + 1;
    if (item.hasIcon) withIconCount += 1;
    if (item.hasVariants) withVariantsCount += 1;
    if (item.lastSeenBuild === LATEST_BUILD_VERSION || item.seasonNum >= 36) {
      latestPatchAdditions += 1;
    }
  }

  const equippedMap = sandbox.equippedByAccount[accountId] || {};

  return {
    totalRawItems: items.length,
    latestPatchAdditions,
    latestBuildVersion: LATEST_BUILD_VERSION,
    statusCounts,
    categoryCounts,
    eraCounts,
    withIconCount,
    withVariantsCount,
    sandbox: {
      lockerMode: sandbox.lockerMode,
      isolatedFromCleanAll: true,
      profileRevision: sandbox.profileRevision,
      equippedCount: Object.keys(equippedMap).length,
      recentXmppEvents: sandbox.recentXmppEvents.slice(0, 12),
      lastSyncedAt: sandbox.lastSyncedAt,
      lastSyncSources: sandbox.lastSyncSources,
    },
  };
}

export function setUnreleasedSandboxMode(mode: 'clean' | 'unreleased_all'): UnreleasedSandboxState {
  const state = readSandboxStateFromDisk();
  state.lockerMode = mode === 'unreleased_all' ? 'unreleased_all' : 'clean';
  state.profileRevision += 1;
  writeSandboxStateToDisk(state);
  return state;
}

export function grantUnreleasedItemToSandbox(
  accountId: string,
  target: string,
): { grantedCount: number; grantedSample: string[]; lockerMode: 'clean' | 'unreleased_all'; xmppEvent: XmppProfileChangeEvent } {
  const acct = String(accountId || 'ProjectR_OfflineUser').trim() || 'ProjectR_OfflineUser';
  const cleanTarget = String(target || '').trim();
  const state = readSandboxStateFromDisk();
  const current = new Set<string>(state.grantedByAccount[acct] || []);
  const added: string[] = [];

  if (cleanTarget.toLowerCase() === 'all') {
    const all = loadCatalogFromDisk();
    for (const item of all) {
      if (!current.has(item.templateId)) {
        current.add(item.templateId);
        if (added.length < 12) added.push(item.templateId);
      }
    }
    state.lockerMode = 'unreleased_all';
  } else {
    const found = getUnreleasedItemByTemplateId(cleanTarget);
    if (!found) {
      throw new Error(`Unreleased template '${cleanTarget}' was not found in the archive.`);
    }
    current.add(found.templateId);
    added.push(found.templateId);
  }

  state.grantedByAccount[acct] = Array.from(current);
  state.profileRevision += 1;
  const xmppEvent: XmppProfileChangeEvent = {
    type: 'com.epicgames.fortnite.core.game.profile_change',
    profileId: 'athena',
    profileRevision: state.profileRevision,
    profileChangesBaseRevision: state.profileRevision - 1,
    templateId: added[0] || 'all',
    slot: 'SandboxGrant',
    variantTag: null,
    accountId: acct,
    timestamp: new Date().toISOString(),
  };
  state.recentXmppEvents = [xmppEvent, ...state.recentXmppEvents].slice(0, 50);
  writeSandboxStateToDisk(state);
  return {
    grantedCount: cleanTarget.toLowerCase() === 'all' ? current.size : added.length,
    grantedSample: added,
    lockerMode: state.lockerMode,
    xmppEvent,
  };
}

export function equipUnreleasedSandboxItem(input: {
  accountId?: string;
  templateId: string;
  variantTag?: string | null;
}): {
  ok: true;
  slot: string;
  templateId: string;
  variantTag: string | null;
  lockerMode: 'unreleased_all';
  isolatedFromCleanAll: true;
  xmppEvent: XmppProfileChangeEvent;
} {
  const acct = String(input.accountId || 'ProjectR_OfflineUser').trim() || 'ProjectR_OfflineUser';
  const item = getUnreleasedItemByTemplateId(input.templateId);
  if (!item) {
    throw new Error(`Unreleased item '${input.templateId}' not found.`);
  }

  const slot = inferSlotFromBackendType(item.backendType);
  const state = readSandboxStateFromDisk();
  state.lockerMode = 'unreleased_all';
  state.profileRevision += 1;

  const acctMap = state.equippedByAccount[acct] || {};
  acctMap[slot] = {
    templateId: item.templateId,
    variantTag: input.variantTag || null,
    updatedAt: new Date().toISOString(),
  };
  state.equippedByAccount[acct] = acctMap;

  const granted = new Set<string>(state.grantedByAccount[acct] || []);
  granted.add(item.templateId);
  state.grantedByAccount[acct] = Array.from(granted);

  const xmppEvent: XmppProfileChangeEvent = {
    type: 'com.epicgames.fortnite.core.game.profile_change',
    profileId: item.backendType === 'BannerToken' ? 'common_core' : 'athena',
    profileRevision: state.profileRevision,
    profileChangesBaseRevision: state.profileRevision - 1,
    templateId: item.templateId,
    slot,
    variantTag: input.variantTag || null,
    accountId: acct,
    timestamp: new Date().toISOString(),
  };
  state.recentXmppEvents = [xmppEvent, ...state.recentXmppEvents].slice(0, 50);
  writeSandboxStateToDisk(state);

  return {
    ok: true,
    slot,
    templateId: item.templateId,
    variantTag: input.variantTag || null,
    lockerMode: 'unreleased_all',
    isolatedFromCleanAll: true,
    xmppEvent,
  };
}

export function diffUnreleasedBuilds(oldBuildRaw: string, newBuildRaw: string): UnreleasedDiffResult {
  const oldBuild = String(oldBuildRaw || '28.00').trim();
  const newBuild = String(newBuildRaw || LATEST_BUILD_VERSION).trim();
  const oldNum = parseBuildNumeric(oldBuild);
  const newNum = parseBuildNumeric(newBuild);
  const all = loadCatalogFromDisk();

  const added: UnreleasedCatalogItem[] = [];
  const removed: UnreleasedCatalogItem[] = [];
  let retainedCount = 0;

  for (const item of all) {
    const firstNum = parseBuildNumeric(item.firstSeenBuild);
    const lastNum = parseBuildNumeric(item.lastSeenBuild);
    const inOld = firstNum <= oldNum && lastNum >= oldNum;
    const inNew = firstNum <= newNum && lastNum >= newNum;
    if (!inOld && inNew) {
      added.push(item);
    } else if (inOld && !inNew) {
      removed.push(item);
    } else if (inOld && inNew) {
      retainedCount += 1;
    } else if (firstNum > oldNum && firstNum <= newNum) {
      added.push(item);
    }
  }

  return {
    oldBuild,
    newBuild,
    addedCount: added.length,
    removedCount: removed.length,
    retainedCount,
    added: added.slice(0, 40),
    removed: removed.slice(0, 40),
  };
}

export function buildMcpSandboxProfileItems(
  lockerMode: 'clean' | 'unreleased_all',
  baseCleanItems: Record<string, { templateId: string; attributes: Record<string, unknown>; quantity: number }>,
): Record<string, { templateId: string; attributes: Record<string, unknown>; quantity: number }> {
  // Strict isolation: CleanAll / clean mode never includes unreleased items.
  if (lockerMode !== 'unreleased_all') {
    return { ...baseCleanItems };
  }
  const merged = { ...baseCleanItems };
  const unreleased = loadCatalogFromDisk();
  for (const item of unreleased) {
    merged[item.templateId] = {
      templateId: item.templateId,
      attributes: {
        item_seen: true,
        favorite: false,
        release_status: item.releaseStatus,
        sandbox_only: true,
        variants: item.variants.slice(0, 4).map((v) => ({
          channel: v.channel,
          active: v.tag,
          owned: [v.tag],
        })),
      },
      quantity: 1,
    };
  }
  return merged;
}

export function triggerUnreleasedCatalogSync(): UnreleasedSummaryResponse {
  cachedCatalog = null;
  cachedCatalogMtime = 0;
  loadCatalogFromDisk();
  const state = readSandboxStateFromDisk();
  state.lastSyncedAt = new Date().toISOString();
  state.lastSyncSources = [
    'metadata_index',
    'release_purge_audit',
  ];
  writeSandboxStateToDisk(state);
  return getUnreleasedSummary();
}
