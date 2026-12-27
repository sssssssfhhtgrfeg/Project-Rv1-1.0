import fs from 'node:fs';
import path from 'node:path';
import { hasPhMarker, isPhPlaceholderEntry, isPlaceholderIconUrl } from './phIconDetector.ts';

export type PurgeCategoryKey =
  | 'br_core'
  | 'br_emotes_social'
  | 'br_companions'
  | 'br_account_audio'
  | 'ecosystem_racing'
  | 'ecosystem_festival'
  | 'ecosystem_lego'
  | 'br_containers_variants'
  | 'stw_heroes'
  | 'stw_weapons_melee'
  | 'stw_traps'
  | 'stw_defenders_survivors'
  | 'stw_materials_gadgets';

export type PurgeReason =
  | 'explicit_unreleased_or_dev_flag'
  | 'missing_release_provenance'
  | 'npc_or_ai_only'
  | 'placeholder_or_missing_asset'
  | 'stw_tier6_dev_material'
  | 'stw_dev_weapon'
  | 'bundle_contains_purged_item';

export interface PurgeCandidate {
  id: string;
  templateId?: string;
  name?: string;
  description?: string;
  backendType?: string;
  assetPath?: string;
  iconUrl?: string | null;
  tags?: string[];
  hasRetailRelease?: boolean;
  isEncrypted?: boolean;
  isRemoved?: boolean;
  hasShopHistory?: boolean;
  hasIntroduction?: boolean;
  hasValidAddedDate?: boolean;
  hasPublicProvenanceTag?: boolean;
  isPublicPlayerVariant?: boolean;
  requireIcon?: boolean;
  requireProvenance?: boolean;
  tier?: number;
  categoryHint?: 'br' | 'stw';
}

export interface PurgeDecision {
  purged: boolean;
  reason?: PurgeReason;
  detail?: string;
  category: PurgeCategoryKey;
}

export interface CosmeticVariantOptionLike {
  tag?: string;
  name?: string;
  image?: string;
  variantToken?: string;
  isReleased?: boolean;
  tags?: string[];
}

export interface CosmeticVariantChannelLike {
  channel?: string;
  type?: string;
  options?: CosmeticVariantOptionLike[];
}

export interface PurgeAuditCategorySummary {
  key: PurgeCategoryKey;
  label: string;
  scanned: number;
  kept: number;
  purged: number;
  reasons: Partial<Record<PurgeReason, number>>;
  samplePurged: string[];
}

export interface PurgeAuditReport {
  generatedAt: string;
  totalScanned: number;
  totalKept: number;
  totalPurged: number;
  variantsStripped: number;
  alterationsStripped: number;
  categories: PurgeAuditCategorySummary[];
}

export const PURGE_CATEGORY_LABELS: Record<PurgeCategoryKey, string> = {
  br_core: 'BR Core Locker (Outfits, Back Blings, Pickaxes, Gliders, Contrails, Kicks, Auras)',
  br_emotes_social: 'BR Emote Wheel & Social (Emotes, Emoticons, Sprays, Toys)',
  br_companions: 'Companions (Pets, Sidekicks & Reactions)',
  br_account_audio: 'Account & Audio (Wraps, Music Packs, Loading Screens, Banners)',
  ecosystem_racing: 'Rocket Racing (Bodies, Decals, Wheels, Trails, Boosts)',
  ecosystem_festival: 'Fortnite Festival (Instruments & Jam Tracks)',
  ecosystem_lego: 'LEGO Fortnite (Styles, Builds, Kits, Decor)',
  br_containers_variants: 'Bundles & Edit Style Variants',
  stw_heroes: 'STW Heroes',
  stw_weapons_melee: 'STW Ranged & Melee Weapons',
  stw_traps: 'STW Traps',
  stw_defenders_survivors: 'STW Defenders, Survivors & Mythic Leads',
  stw_materials_gadgets: 'STW Ingredients, Resources, Expeditions & Gadgets',
};

const EXPLICIT_DEV_OR_UNRELEASED_REGEX =
  /(^|[_:\-\s/])(unreleased|scrapped|removed|encrypted|staging|donotship|do_not_ship|do_not_use|cutcontent|cut_content|unfinished|deprecated|devonly|dev_only|testitem|test_item|test_god|qa_only|internal_test|proto|prototype|debug|cheat|wip|admin|obsolete)([_:\-\s/.]|$)/i;

const EXPLICIT_DEV_TEXT_REGEX =
  /\b(unreleased|scrapped|do\s+not\s+ship|do\s+not\s+use|dev\s*only|internal\s+test|qa\s*only|staging\s+only|encrypted\s+asset|cut\s+content|placeholder\s+item|test\s+god\s+gun|debug\s+blaster)\b/i;

const EXPLICIT_DEV_PREFIX_REGEX =
  /^(dev_|test_|qa_|debug_|staging_|internal_|wip_|proto_|npc_|bot_|ioguard_|ai_|husk_|mistmonster_|miniboss_|mutant_|boss_)/i;

const STW_DEV_WEAPON_REGEX =
  /(test\s*god\s*gun|wid_harvest_pickaxe_dev|pickaxe_dev|debug[_-]?blaster|dev[_-]?blaster|dev[_-]?gun|qa[_-]?weapon|test[_-]?weapon)/i;

const STW_TIER6_MAT_ID_REGEX =
  /(rainbow[_-]?crystal|spectrolite|moonglow[_-]?crystal|vindertech[_-]?mechanical|tier[_-]?0?6\b|_t0?6\b|\bt6_|^ingredient:.*honey$|\bhoney[_-]?t0?[1-6])/i;

const STW_TIER6_MAT_NAME_REGEX =
  /\b(rainbow\s+crystal|spectrolite\s+ore|moonglow\s+crystal|vindertech\s+mechanical\s+parts|sunbeam\s+t6|brightcore\s+t6)\b/i;

const STRICT_NPC_NAME_REGEX =
  /^(npc|henchman|io\s*guard|ioguard|marauder|tandem|boss|miniboss|husk|mist\s*monster)$/i;

const STRICT_NPC_PHRASE_REGEX = /\b(for\s+npcs?|npc\s+only|ai\s+only|boss\s+only|husk\s+attack)\b/i;

const PUBLIC_PROVENANCE_TAG_REGEX =
  /(cosmetics\.source\.(itemshop|season\d+\.battlepass|crew|event|quest|starter|promo|hardware|tournament|ogpass|musicpass|legopass|racingpass)|stw\.(founder|starter|event|llama|shop|quest|collectionbook|platform))/i;

const CERT_OT_DEFAULT_MESH_REGEX =
  /^cid_00[1-8]_athena_commando_[mf]_default$/i;

const PINK_PH_TOKEN_REGEX =
  /(t_icon_ph|_ph_|missing_icon|missingicon|placeholder_icon|placeholder_item|t_placeholder|t-placeholder)/i;

const VARIANT_DEV_REGEX =
  /(unreleased|tbd|scrapped|removed|encrypted|staging|donotship|do_not_ship|do_not_use|placeholder|debug|devonly|dev_only|test_only|qa_only|internal_only|missing_icon|t_icon_ph|_ph_)/i;

const ALTERATION_DEV_REGEX =
  /(unreleased|tbd|scrapped|removed|encrypted|staging|donotship|do_not_ship|do_not_use|placeholder|debug|devonly|dev_only|test_|qa_|internal_|cheat|admin|god_mode|hacked_)/i;

export function classifyPurgeCategory(candidate: PurgeCandidate): PurgeCategoryKey {
  const tid = (candidate.templateId || candidate.id || '').toLowerCase();
  const bt = (candidate.backendType || '').toLowerCase();
  const prefix = tid.includes(':') ? tid.split(':')[0] : '';

  const isStw =
    candidate.categoryHint === 'stw' ||
    ['hero', 'schematic', 'weapon', 'trap', 'defender', 'worker', 'manager', 'gadget', 'ingredient', 'accountresource', 'expedition'].includes(prefix) ||
    /^(hid_|sid_|wid_|tid_|did_|worker_|manager_|g_)/i.test(tid) ||
    bt.startsWith('fort');

  if (isStw) {
    if (prefix === 'hero' || bt.includes('hero') || tid.startsWith('hid_')) return 'stw_heroes';
    if (prefix === 'trap' || bt.includes('trap') || tid.includes('tid_') || tid.includes('_trap_')) return 'stw_traps';
    if (
      prefix === 'defender' ||
      prefix === 'worker' ||
      prefix === 'manager' ||
      bt.includes('defender') ||
      bt.includes('worker') ||
      tid.startsWith('did_') ||
      tid.startsWith('worker_') ||
      tid.startsWith('manager_')
    ) {
      return 'stw_defenders_survivors';
    }
    if (
      prefix === 'ingredient' ||
      prefix === 'accountresource' ||
      prefix === 'gadget' ||
      prefix === 'expedition' ||
      bt.includes('ingredient') ||
      bt.includes('resource') ||
      bt.includes('gadget') ||
      bt.includes('expedition') ||
      tid.startsWith('g_')
    ) {
      return 'stw_materials_gadgets';
    }
    return 'stw_weapons_melee';
  }

  if (bt.includes('bundle') || prefix === 'athenabundle' || tid.startsWith('bundle_') || bt.includes('varianttoken') || prefix === 'cosmeticvarianttoken') {
    return 'br_containers_variants';
  }
  if (bt.includes('vehicle') || bt.includes('delmar') || prefix.startsWith('vehiclecosmetics') || tid.startsWith('delmar_')) {
    return 'ecosystem_racing';
  }
  if (bt.includes('sparks') && !bt.includes('aura') || prefix.startsWith('sparks') && prefix !== 'sparksaura') {
    return 'ecosystem_festival';
  }
  if (bt.includes('juno') || bt.includes('buildingset') || bt.includes('decorbundle') || tid.startsWith('jido_') || tid.startsWith('juno_')) {
    return 'ecosystem_lego';
  }
  if (bt.includes('petcarrier') || bt.includes('companion') || bt.includes('sidekick') || bt.includes('mimic') || tid.startsWith('petcarrier_') || tid.startsWith('companion_') || tid.startsWith('sidekick_') || tid.startsWith('mim_')) {
    return 'br_companions';
  }
  if (bt.includes('dance') || bt.includes('emoji') || bt.includes('spray') || bt.includes('toy') || tid.startsWith('eid_') || tid.startsWith('emoji_') || tid.startsWith('spid_') || tid.startsWith('toy_')) {
    return 'br_emotes_social';
  }
  if (bt.includes('wrap') || bt.includes('musicpack') || bt.includes('loadingscreen') || bt.includes('banner') || tid.startsWith('wrap_') || tid.startsWith('musicpack_') || tid.startsWith('lsid_') || tid.startsWith('homebasebanner')) {
    return 'br_account_audio';
  }
  return 'br_core';
}

export function isLegitimateJamTrackPlaceholderId(candidate: PurgeCandidate): boolean {
  const bt = (candidate.backendType || '').toLowerCase();
  const tid = (candidate.templateId || '').toLowerCase();
  const bare = (candidate.id || (tid.includes(':') ? tid.split(':')[1] : tid)).toLowerCase();
  return (bt === 'sparkssong' || tid.startsWith('sparkssong:')) && bare.startsWith('sid_placeholder_');
}

export function evaluatePurgeCandidate(candidate: PurgeCandidate): PurgeDecision {
  const category = classifyPurgeCategory(candidate);
  const rawId = (candidate.id || '').trim();
  const tid = (candidate.templateId || rawId).trim();
  const bareId = (tid.includes(':') ? tid.split(':')[1] : rawId).trim();
  const bareLower = bareId.toLowerCase();
  const tidLower = tid.toLowerCase();
  const name = (candidate.name || '').trim();
  const nameLower = name.toLowerCase();
  const desc = (candidate.description || '').trim();
  const descLower = desc.toLowerCase();
  const assetPath = (candidate.assetPath || '').trim();
  const tags = (candidate.tags || []).map((t) => t.trim().toLowerCase());
  const isStw = category.startsWith('stw_');
  const isJamTrackPlaceholder = isLegitimateJamTrackPlaceholderId(candidate);

  // Rule 4a: Missing/empty localization or TBD/placeholder name
  if (
    !bareLower ||
    !name ||
    nameLower === 'tbd' ||
    nameLower === 'null' ||
    nameLower === 'none' ||
    nameLower === 'blank' ||
    nameLower === 'placeholder' ||
    nameLower === 'unused' ||
    nameLower === 'test' ||
    nameLower === 'temp' ||
    nameLower === 'debug' ||
    nameLower === 'default decal' ||
    /^[!?.\s\-_]+$/.test(nameLower) ||
    /^set_\d+_[a-z]{2}$/i.test(nameLower)
  ) {
    return { purged: true, reason: 'placeholder_or_missing_asset', detail: `Invalid or missing display name: "${name}"`, category };
  }

  // Rule 4b: Pink "PH", [PH], standalone PH, or missing icon placeholder URL/tokens
  if (
    PINK_PH_TOKEN_REGEX.test(tidLower) ||
    PINK_PH_TOKEN_REGEX.test(assetPath.toLowerCase()) ||
    hasPhMarker(name) ||
    hasPhMarker(desc) ||
    isPhPlaceholderEntry({
      id: rawId,
      templateId: tid,
      name,
      description: desc,
      iconUrl: candidate.iconUrl,
      assetPath,
    })
  ) {
    return { purged: true, reason: 'placeholder_or_missing_asset', detail: 'Placeholder / PH / pink PH icon token detected', category };
  }
  if (candidate.requireIcon && !candidate.iconUrl?.trim()) {
    return { purged: true, reason: 'placeholder_or_missing_asset', detail: 'Missing required icon asset', category };
  }

  // Rule 4c: Cert OT CID_001–CID_008 default fallback meshes in catalog grants
  if (!isStw && CERT_OT_DEFAULT_MESH_REGEX.test(bareLower)) {
    return { purged: true, reason: 'placeholder_or_missing_asset', detail: `Cert OT default fallback mesh (${bareId})`, category };
  }

  // Rule 4d: Non-Jam-Track placeholder/TBD IDs (real Festival Jam Tracks legitimately use sid_placeholder_*)
  if (!isJamTrackPlaceholder && (/(^|[_:\-])(tbd|placeholder)([_:\-]|$)/i.test(bareLower) || /placeholder/i.test(bareLower))) {
    return { purged: true, reason: 'placeholder_or_missing_asset', detail: `Placeholder/TBD identifier (${bareId})`, category };
  }

  // Rule 1: Explicit unreleased / scrapped / removed / encrypted / staging / dev / internal flags
  if (candidate.isEncrypted || candidate.isRemoved) {
    return { purged: true, reason: 'explicit_unreleased_or_dev_flag', detail: 'Marked encrypted or removed', category };
  }
  if (candidate.hasRetailRelease === false) {
    return { purged: true, reason: 'explicit_unreleased_or_dev_flag', detail: 'Missing retail release flag', category };
  }
  const combinedText = `${name} ${desc}`;
  if (
    EXPLICIT_DEV_OR_UNRELEASED_REGEX.test(tidLower) ||
    EXPLICIT_DEV_OR_UNRELEASED_REGEX.test(assetPath.toLowerCase()) ||
    EXPLICIT_DEV_PREFIX_REGEX.test(bareLower) ||
    EXPLICIT_DEV_TEXT_REGEX.test(combinedText) ||
    tags.some((t) => EXPLICIT_DEV_OR_UNRELEASED_REGEX.test(t) || t.includes('unobtainable'))
  ) {
    // Prevent false positive on real released player outfit "Lok-Bot"
    if (bareLower !== 'cid_a_102_athena_commando_m_assemblel' && !candidate.isPublicPlayerVariant) {
      return { purged: true, reason: 'explicit_unreleased_or_dev_flag', detail: `Matched dev/unreleased token (${bareId})`, category };
    }
  }

  // STW-specific checks: dev weapons & Tier 6 dev crafting materials
  if (isStw) {
    if (STW_DEV_WEAPON_REGEX.test(tidLower) || STW_DEV_WEAPON_REGEX.test(nameLower)) {
      return { purged: true, reason: 'stw_dev_weapon', detail: `STW dev/test weapon (${name})`, category };
    }
    const isMaterial = category === 'stw_materials_gadgets';
    if (
      (isMaterial && (candidate.tier === 6 || STW_TIER6_MAT_ID_REGEX.test(tidLower) || STW_TIER6_MAT_NAME_REGEX.test(nameLower) || nameLower === 'honey')) ||
      (!isMaterial && /rainbow[_-]?crystal|spectrolite|moonglow[_-]?crystal|vindertech[_-]?mechanical/i.test(tidLower))
    ) {
      return { purged: true, reason: 'stw_tier6_dev_material', detail: `Unobtainable STW Tier-6/dev material (${name})`, category };
    }
  }

  // Rule 3: Strict AI / NPC-only isolation (preserves player skins like Brutus, Merry Marauder, Fame 'Brella, Lok-Bot)
  if (!candidate.isPublicPlayerVariant) {
    const isExplicitNpcId =
      /^(cid|bid|character|eid|pickaxe|glider|wrap|hid|sid|wid|did)_npc/i.test(bareLower) ||
      /(^|[_-])npc([_-]|$)/i.test(bareLower) ||
      bareLower.endsWith('_npc') ||
      (category === 'br_core' && (candidate.backendType || '').toLowerCase() === 'athenacharacter' && bareLower.endsWith('_boss')) ||
      /(^|[_-])(ioguard|husk|mistmonster|miniboss|mutant)([_-]|$)/i.test(bareLower) ||
      (isStw && /(_boss\b|^boss_)/i.test(bareLower));
    const isExplicitNpcText = STRICT_NPC_NAME_REGEX.test(nameLower) || STRICT_NPC_PHRASE_REGEX.test(combinedText);
    if (isExplicitNpcId || isExplicitNpcText) {
      return { purged: true, reason: 'npc_or_ai_only', detail: `AI/NPC-only definition (${bareId})`, category };
    }
  }

  // Rule 2: Release provenance check (never rely solely on shopHistory!)
  if (candidate.requireProvenance) {
    const hasTagProvenance = tags.some((t) => PUBLIC_PROVENANCE_TAG_REGEX.test(t));
    const hasAnyProvenance = isStw
      ? Boolean(candidate.hasRetailRelease || hasTagProvenance)
      : Boolean(
          candidate.hasShopHistory ||
          candidate.hasIntroduction ||
          candidate.hasValidAddedDate ||
          candidate.hasPublicProvenanceTag ||
          hasTagProvenance,
        );
    if (!hasAnyProvenance) {
      return { purged: true, reason: 'missing_release_provenance', detail: 'No verified public acquisition path', category };
    }
  }

  return { purged: false, category };
}

/** Rule 5a: Strip orphaned / unreleased / dev CosmeticVariantToken entries from released BR items. */
export function sanitizeCosmeticVariants<T extends CosmeticVariantChannelLike>(
  variants: T[] | undefined | null,
): { kept: T[]; strippedCount: number } {
  if (!Array.isArray(variants) || variants.length === 0) {
    return { kept: [], strippedCount: 0 };
  }
  let strippedCount = 0;
  const kept: T[] = [];
  for (const ch of variants) {
    if (!Array.isArray(ch.options) || ch.options.length === 0) {
      kept.push(ch);
      continue;
    }
    const cleanOpts = ch.options.filter((opt) => {
      if (opt.isReleased === false) {
        strippedCount += 1;
        return false;
      }
      const hay = `${opt.tag || ''} ${opt.name || ''} ${opt.variantToken || ''} ${(opt.tags || []).join(' ')}`.toLowerCase();
      if (VARIANT_DEV_REGEX.test(hay) || hasPhMarker(opt.name) || hasPhMarker(opt.tag) || hasPhMarker(opt.variantToken) || isPlaceholderIconUrl(opt.image)) {
        strippedCount += 1;
        return false;
      }
      return true;
    });
    if (cleanOpts.length > 0) {
      kept.push({ ...ch, options: cleanOpts });
    }
  }
  return { kept, strippedCount };
}

/** Rule 5b: Strip dev-only Alteration perks from released STW schematics. */
export function sanitizeStwAlterations(
  alterations: string[] | undefined | null,
  options?: { isOnlineProgression?: boolean },
): { kept: string[]; strippedCount: number } {
  if (!Array.isArray(alterations) || alterations.length === 0) {
    return { kept: [], strippedCount: 0 };
  }
  let strippedCount = 0;
  const kept: string[] = [];
  for (const alt of alterations) {
    const clean = (alt || '').trim();
    if (!clean) {
      strippedCount += 1;
      continue;
    }
    const low = clean.toLowerCase();
    if (ALTERATION_DEV_REGEX.test(low)) {
      strippedCount += 1;
      continue;
    }
    if (options?.isOnlineProgression && (low.includes('legacy_') || low.includes('double_element'))) {
      strippedCount += 1;
      continue;
    }
    kept.push(clean);
  }
  return { kept, strippedCount };
}

/** Rule 5c: Validate a bundle against its constituent items; reject if any child item is purged. */
export function evaluateBundleIntegrity(children: PurgeCandidate[]): {
  ok: boolean;
  purgedChildren: Array<{ id: string; reason: PurgeReason }>;
} {
  const purgedChildren: Array<{ id: string; reason: PurgeReason }> = [];
  for (const child of children) {
    const d = evaluatePurgeCandidate(child);
    if (d.purged && d.reason) {
      purgedChildren.push({ id: child.templateId || child.id, reason: d.reason });
    }
  }
  return { ok: purgedChildren.length === 0, purgedChildren };
}

/** Safe fallback template IDs when a saved/equipped ID was purged. */
export const SAFE_SLOT_FALLBACKS: Record<string, string> = {
  character: 'AthenaCharacter:CID_028_Athena_Commando_F',
  backpack: 'AthenaBackpack:BID_004_BlackKnight',
  pickaxe: 'AthenaPickaxe:Pickaxe_Lockjaw',
  glider: 'AthenaGlider:Glider_Warthog',
  emote: 'AthenaDance:EID_Floss',
  wrap: 'AthenaItemWrap:Wrap_201_CatBurglar',
  shoes: 'CosmeticShoes:Shoes_AtlasBrightAttire',
  vehicle: 'AthenaBackpack:BID_619_Turbo',
  companion: 'CosmeticCompanion:Companion_Louis',
  instrument: 'SparksGuitar:Sparks_AgarBelly_Guitar',
  jamTrack: 'SparksSong:sid_placeholder_649',
  sprite: 'sprite_air',
};

export function getSafeFallbackForSlot(slot: string): string {
  return SAFE_SLOT_FALLBACKS[slot] || SAFE_SLOT_FALLBACKS.character;
}

function createEmptyCategoryMap(): Record<PurgeCategoryKey, PurgeAuditCategorySummary> {
  const map = {} as Record<PurgeCategoryKey, PurgeAuditCategorySummary>;
  for (const key of Object.keys(PURGE_CATEGORY_LABELS) as PurgeCategoryKey[]) {
    map[key] = {
      key,
      label: PURGE_CATEGORY_LABELS[key],
      scanned: 0,
      kept: 0,
      purged: 0,
      reasons: {},
      samplePurged: [],
    };
  }
  return map;
}

/** Run a full structured purge audit over arbitrary BR/Ecosystem + STW candidates. */
export function runCatalogPurgeAudit(
  candidates: PurgeCandidate[],
  extras?: { variantsStripped?: number; alterationsStripped?: number },
): PurgeAuditReport {
  const map = createEmptyCategoryMap();
  let totalKept = 0;
  let totalPurged = 0;

  for (const c of candidates) {
    const decision = evaluatePurgeCandidate(c);
    const bucket = map[decision.category];
    bucket.scanned += 1;
    if (decision.purged && decision.reason) {
      bucket.purged += 1;
      bucket.reasons[decision.reason] = (bucket.reasons[decision.reason] || 0) + 1;
      if (bucket.samplePurged.length < 5) {
        bucket.samplePurged.push(`${c.templateId || c.id}${c.name ? ` (${c.name})` : ''}`);
      }
      totalPurged += 1;
    } else {
      bucket.kept += 1;
      totalKept += 1;
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    totalScanned: candidates.length,
    totalKept,
    totalPurged,
    variantsStripped: extras?.variantsStripped ?? 0,
    alterationsStripped: extras?.alterationsStripped ?? 0,
    categories: (Object.values(map) as PurgeAuditCategorySummary[]).filter((c) => c.scanned > 0),
  };
}

/** Sanitize cached `cache/cosmetics/metadata_index.json` in place, flagging purged entries `isReleased = false`. */
export function purgeCachedCosmeticsMetadataIndex(
  indexPath = path.resolve('cache', 'cosmetics', 'metadata_index.json'),
): { updated: boolean; purgedIds: string[]; report: PurgeAuditReport } {
  if (!fs.existsSync(indexPath)) {
    return { updated: false, purgedIds: [], report: runCatalogPurgeAudit([]) };
  }
  const raw = JSON.parse(fs.readFileSync(indexPath, 'utf8')) as {
    itemsById?: Record<string, {
      id: string;
      templateId: string;
      name: string;
      backendType: string;
      iconUrl?: string | null;
      introductionText?: string | null;
      priceVbucks?: number | null;
      exclusive?: boolean;
      isReleased?: boolean;
    }>;
  };
  const items = raw.itemsById || {};
  const purgedIds: string[] = [];
  const candidates: PurgeCandidate[] = [];

  for (const item of Object.values(items)) {
    if (!item || !item.isReleased) continue;
    const cand: PurgeCandidate = {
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
    };
    candidates.push(cand);
    const dec = evaluatePurgeCandidate(cand);
    if (dec.purged) {
      item.isReleased = false;
      purgedIds.push(item.templateId);
    }
  }

  if (purgedIds.length > 0) {
    fs.writeFileSync(indexPath, JSON.stringify(raw), 'utf8');
  }

  return {
    updated: purgedIds.length > 0,
    purgedIds,
    report: runCatalogPurgeAudit(candidates),
  };
}
