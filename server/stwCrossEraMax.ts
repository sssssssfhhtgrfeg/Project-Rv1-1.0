import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { getVault, updateVault, type PortalVaultState } from './vaultStore.ts';
import { hasPhMarker, isPhPlaceholderEntry, isPlaceholderIconUrl } from './phIconDetector.ts';
import { evaluatePurgeCandidate, sanitizeStwAlterations } from './releasePurge.ts';

export type StwTierMode = 'auto_era_max' | 'pl_130' | 'pl_144';
export type StwPerkMode = 'standard_godroll' | 'legacy_double_element' | 'modded_6x_godroll';
export type StwCatalogItemType =
  | 'ranged_weapon'
  | 'melee_weapon'
  | 'trap'
  | 'hero'
  | 'lead_survivor'
  | 'survivor'
  | 'defender'
  | 'gadget'
  | 'team_perk'
  | 'ingredient'
  | 'resource'
  | 'ammo'
  | 'llama';

export interface StwMaxEntry {
  itemType: StwCatalogItemType;
  baseArchetypeId: string;
  schematicTemplateId: string;
  worldTemplateId?: string;
  displayName: string;
  assetPath: string;
  iconUrl?: string;
  subType?: string;
  description?: string;
  rarity: 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary' | 'mythic';
  tier: 5;
  evolutionPath: 'none' | 'ore' | 'crystal';
  supportsCrystalOreSplit: boolean;
  supportsLegacyDoubleElement: boolean;
  isFounder: boolean;
  isMythic: boolean;
  retailReleased: boolean;
  introducedCl: number;
  squadHint?: string;
  personalityHint?: string;
  perkHint: string[];
}

export interface StwMcpItemRecord {
  guid: string;
  templateId: string;
  quantity: number;
  attributes: Record<string, unknown>;
}

export interface StwCrossEraProfileSnapshot {
  accountId: string;
  buildVersion: string;
  clientCl: number;
  tierMode: StwTierMode;
  perkMode: StwPerkMode;
  includeFounders: boolean;
  powerLevel: number;
  itemPowerLevel: number;
  sandboxLocked: boolean;
  campaign: Record<string, StwMcpItemRecord>;
  theater0: Record<string, StwMcpItemRecord>;
  outpost0: Record<string, StwMcpItemRecord>;
  collectionBookSchematics0: Record<string, StwMcpItemRecord>;
  collectionBookPeople0: Record<string, StwMcpItemRecord>;
  stats: {
    commanderLevel: number;
    venturesLevel: number;
    backpackCap: number;
    storageCap: number;
    pickaxeLevel: number;
    heroLoadouts: number;
    research: { fortitude: number; offense: number; resistance: number; tech: number };
    ssdCompleted: { stonewood: number; plankerton: number; cannyValley: number; twinePeaks: number };
  };
  counts: {
    schematics: number;
    heroes: number;
    survivors: number;
    defenders: number;
    gadgets: number;
    backpackSlots: number;
    backpackCap: number;
    storageSlots: number;
    storageCap: number;
    collectionBookSchematics: number;
    collectionBookPeople: number;
  };
  updatedAt: string;
}

export const MAX_BACKPACK_SLOTS = 240;
export const MAX_STORAGE_SLOTS = 160;
const NAMESPACE_STW = Buffer.from('7256315354574d41584954454d475549', 'hex');

const FORBIDDEN_TOKEN_REGEX =
  /(^|[/:_.\-\s])(tbd|placeholder|t_placeholder|t-placeholder|placeholder_item|placeholder_icon|missing_icon|missingicon|t_icon_ph|ph|do_not_use|do_not_ship|donotship|dev|test|qa|prototype|wip|cheat|debug|admin|npc|boss|ai|miniboss|mutant|husk|mistmonster|eventflag_internal|deprecated|unfinished|cutcontent|unreleased|scrapped|removed|encrypted|staging|devonly|testitem|rainbow_crystal|spectrolite|moonglow|vindertech_mechanical|tier_06|t06)([/:_.\-\s]|$)/i;

const FORBIDDEN_EXACT_SUBSTRINGS = [
  'stw.unobtainable',
  'test god gun',
  'test_god',
  'pickaxe_dev',
  'debug_blaster',
  't_placeholder',
  't-placeholder',
  'placeholder_item',
  'placeholder_icon',
  'missing_icon',
  'missingicon',
  't_icon_ph',
  '_ph_',
  'do_not_use',
  'do_not_ship',
  'rainbow_crystal',
  'spectrolite',
  'moonglow',
  'vindertech_mechanical',
  'tier_06',
  '_t06',
  'mistmonster_',
  'husk_',
  'miniboss_',
  'dev_',
  'test_',
  'npc_',
  'boss_',
];

export function isValidReleasedStwItem(
  templateId: string,
  assetPath: string,
  displayName: string,
  description: string,
  retailReleased: boolean,
): boolean {
  if (!retailReleased || !templateId.trim() || !displayName.trim()) return false;
  if (
    isPlaceholderIconUrl(templateId) ||
    isPlaceholderIconUrl(assetPath) ||
    isPhPlaceholderEntry({ templateId, assetPath, name: displayName, description }) ||
    hasPhMarker(displayName)
  ) {
    return false;
  }
  const checkFields = [templateId, assetPath, displayName].map((s) => s.toLowerCase());
  for (const field of checkFields) {
    if (FORBIDDEN_EXACT_SUBSTRINGS.some((sub) => field.includes(sub))) return false;
    if (FORBIDDEN_TOKEN_REGEX.test(field)) return false;
  }
  const descLower = (description || '').toLowerCase();
  if (
    descLower.includes('do not ship') ||
    descLower.includes('do not use') ||
    descLower.includes('placeholder item') ||
    descLower.includes('dev only') ||
    descLower.includes('unreleased')
  ) {
    return false;
  }
  return !evaluatePurgeCandidate({
    id: templateId,
    templateId,
    name: displayName,
    description,
    assetPath,
    hasRetailRelease: retailReleased,
    categoryHint: 'stw',
  }).purged;
}

export function deterministicUuidV5(name: string): string {
  const hash = crypto.createHash('sha1').update(NAMESPACE_STW).update(name, 'utf8').digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x50; // version 5
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant RFC 4122
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function canonicalIdentityKey(entry: StwMaxEntry): string {
  return `${entry.itemType}:${entry.baseArchetypeId}:T${entry.tier}:${entry.evolutionPath}:${entry.rarity}`;
}

export function deterministicStwGuid(
  accountId: string,
  profileId: string,
  canonicalKey: string,
  isCollectionBook = false,
): string {
  const raw = isCollectionBook
    ? `${accountId}:${profileId}:cb:${canonicalKey}`
    : `${accountId}:${profileId}:${canonicalKey}`;
  return deterministicUuidV5(raw);
}

export interface StwEraInfo {
  rawBuild: string;
  clientCl: number;
  major: number;
  minor: number;
  era: 'pre_recombobulator' | 'early_recombobulator' | 'research_labs' | 'hero_loadout' | 'ventures_supercharger';
  maxAccountPl: number;
  maxItemLevel: number;
  maxItemPl: number;
  usesLegacySkillTree: boolean;
  supportsSuperchargers: boolean;
}

export function resolveStwEra(buildVersion: string): StwEraInfo {
  const trimmed = (buildVersion || '44.10').trim();
  const lower = trimmed.toLowerCase();
  let clientCl = 0;
  let major = 44;
  let minor = 10;

  const clMatch = lower.match(/cl-(\d+)/);
  if (clMatch) {
    clientCl = Number.parseInt(clMatch[1], 10);
    if (clientCl <= 3_600_000) { major = 1; minor = 8; }
    else if (clientCl <= 4_100_000) { major = 4; minor = 10; }
    else if (clientCl <= 4_600_000) { major = 6; minor = 30; }
    else if (clientCl <= 6_000_000) { major = 8; minor = 51; }
    else if (clientCl <= 13_800_000) { major = 12; minor = 61; }
    else { major = 14; minor = 60; }
  } else {
    const cleaned = trimmed.replace(/^v/i, '');
    const parts = cleaned.split('.');
    major = Number.parseInt(parts[0] || '44', 10) || 44;
    minor = Number.parseInt((parts[1] || '10').replace(/\D.*/, ''), 10) || 0;
    if (major <= 3) clientCl = 3_532_353 + major * 120_000 + minor * 1_000;
    else if (major === 4 && minor <= 10) clientCl = 4_010_000 + minor * 1_000;
    else if (major <= 5) clientCl = 4_120_000 + (major - 4) * 200_000 + minor * 1_000;
    else if (major === 6 && minor < 30) clientCl = 4_450_000 + minor * 1_000;
    else if (major <= 7) clientCl = 4_550_000 + (major - 6) * 250_000 + minor * 1_000;
    else if (major <= 12) clientCl = 5_200_000 + (major - 8) * 1_200_000 + minor * 5_000;
    else if (major === 13 && minor < 20) clientCl = 13_400_000 + minor * 5_000;
    else clientCl = 13_800_000 + major * 1_000_000 + minor * 5_000;
  }

  let era: StwEraInfo['era'];
  if (major < 4 || (major === 4 && minor <= 10) || clientCl <= 4_050_000) era = 'pre_recombobulator';
  else if (major < 6 || (major === 6 && minor < 30)) era = 'early_recombobulator';
  else if (major < 8) era = 'research_labs';
  else if (major < 13 || (major === 13 && minor < 20)) era = 'hero_loadout';
  else era = 'ventures_supercharger';

  const isVentures = era === 'ventures_supercharger';
  return {
    rawBuild: trimmed,
    clientCl,
    major,
    minor,
    era,
    maxAccountPl: isVentures ? 145 : 131,
    maxItemLevel: isVentures ? 60 : 50,
    maxItemPl: isVentures ? 144 : 130,
    usesLegacySkillTree: era === 'pre_recombobulator' || era === 'early_recombobulator',
    supportsSuperchargers: isVentures,
  };
}

const CL_EARLY_ACCESS = 3_532_353;
const CL_FORTNITEMARES = 3_700_114;
const CL_RECOMBOBULATOR = 4_120_000;
const CL_HERO_LOADOUT = 4_550_000;
const CL_SEASON_8 = 5_200_000;
const CL_MSK = 9_900_000;
const CL_VENTURES = 13_800_000;
const CL_PLASMATIC = 22_000_000;

const GODROLL_RANGED = [
  'Alteration:AID_Att_CriticalChance_T05',
  'Alteration:AID_Att_Element_Energy_T05',
  'Alteration:AID_Att_CriticalDamage_T05',
  'Alteration:AID_Att_CriticalDamage_T05',
  'Alteration:AID_Att_ReloadSpeed_T05',
  'Alteration:AID_Att_Conditional_Affliction_T05',
];
const GODROLL_MELEE = [
  'Alteration:AID_Att_Melee_AttackSpeed_T05',
  'Alteration:AID_Att_Element_Energy_T05',
  'Alteration:AID_Att_Melee_CriticalChance_T05',
  'Alteration:AID_Att_Melee_CriticalDamage_T05',
  'Alteration:AID_Att_Melee_Damage_T05',
  'Alteration:AID_Att_Conditional_Affliction_T05',
];
const GODROLL_TRAP = [
  'Alteration:AID_Att_Trap_CriticalChance_T05',
  'Alteration:AID_Att_Trap_CriticalDamage_T05',
  'Alteration:AID_Att_Trap_Damage_T05',
  'Alteration:AID_Att_Trap_ReloadSpeed_T05',
  'Alteration:AID_Att_Trap_Durability_T05',
  'Alteration:AID_Att_Trap_MaxDurability_T05',
];

function singleWeaponEntry(
  itemType: 'ranged_weapon' | 'melee_weapon',
  arch: string,
  schematicTemplateId: string,
  worldTemplateId: string,
  name: string,
  rarity: 'epic' | 'legendary' | 'mythic',
  legacyDe: boolean,
  isFounder: boolean,
  isMythic: boolean,
  cl: number,
  perks: string[],
  evolutionPath: 'ore' | 'crystal' = 'crystal',
): StwMaxEntry {
  const folder = itemType === 'melee_weapon' ? 'Melee' : 'Ranged';
  return {
    itemType,
    baseArchetypeId: arch,
    schematicTemplateId,
    worldTemplateId,
    displayName: name,
    assetPath: `/Game/Items/Weapons/${folder}/${arch}`,
    rarity,
    tier: 5,
    evolutionPath,
    supportsCrystalOreSplit: false,
    supportsLegacyDoubleElement: legacyDe,
    isFounder,
    isMythic,
    retailReleased: true,
    introducedCl: cl,
    perkHint: perks,
  };
}

const STW_METADATA_FILE = path.resolve(process.cwd(), 'cache', 'stw', 'metadata_index.json');

interface RawStwMetaIndexItem {
  id: string;
  templateId: string;
  name: string;
  itemType: string;
  category: string;
  subType: string;
  rarity: string;
  tier: number;
  isFounder: boolean;
  isMythic: boolean;
  isManager: boolean;
  iconUrl: string;
  fallbackIconUrl: string | null;
  description?: string;
}

let cachedDynamicCatalog: { mtimeMs: number; entries: StwMaxEntry[] } | null = null;

function mapIndexCategoryToItemType(raw: RawStwMetaIndexItem): StwCatalogItemType {
  switch (raw.category) {
    case 'Heroes':
      return 'hero';
    case 'Ranged Weapons':
      return 'ranged_weapon';
    case 'Melee Weapons':
      return 'melee_weapon';
    case 'Traps':
      return 'trap';
    case 'Survivors':
      return raw.isManager ? 'lead_survivor' : 'survivor';
    case 'Defenders':
      return 'defender';
    case 'Team Perks':
      return 'team_perk';
    case 'Gadgets':
      return 'gadget';
    case 'Ingredients':
      return 'ingredient';
    case 'Resources':
      return 'resource';
    case 'Ammo':
      return 'ammo';
    case 'Llamas':
      return 'llama';
    default:
      return 'resource';
  }
}

function normalizeStwArchetype(rawId: string): string {
  return rawId
    .toLowerCase()
    .replace(/_(sr|ur|vr|r|uc|c)_(ore|crystal)_t0?[1-6]$/i, '')
    .replace(/_(ore|crystal)_t0?[1-6]$/i, '')
    .replace(/_(sr|ur|vr|r|uc|c)_t0?[1-6]$/i, '')
    .replace(/_t0?[1-6]$/i, '');
}

function normalizeStwRarity(raw: string, isMythic: boolean): StwMaxEntry['rarity'] {
  if (isMythic) return 'mythic';
  const r = (raw || 'legendary').toLowerCase();
  if (r === 'mythic' || r === 'legendary' || r === 'epic' || r === 'rare' || r === 'uncommon' || r === 'common') {
    return r;
  }
  return 'legendary';
}

function deriveWorldTemplateId(schematicTid: string, itemType: StwCatalogItemType): string | undefined {
  const bare = schematicTid.includes(':') ? schematicTid.split(':')[1] : schematicTid;
  if (itemType === 'ranged_weapon' || itemType === 'melee_weapon') {
    return `Weapon:${bare.replace(/^sid_/i, 'WID_')}`;
  }
  if (itemType === 'trap') {
    return schematicTid;
  }
  return undefined;
}

function inferIntroducedCl(raw: RawStwMetaIndexItem): number {
  const hay = `${raw.id} ${raw.name} ${raw.subType}`.toLowerCase();
  if (raw.isFounder) return CL_EARLY_ACCESS;
  if (hay.includes('stormking')) return CL_MSK;
  if (hay.includes('plasmatic') || hay.includes('discharger') || hay.includes('starter')) return CL_PLASMATIC;
  if (hay.includes('xenon') || hay.includes('vacuum') || hay.includes('potshot') || hay.includes('dino')) return CL_MSK;
  if (hay.includes('ventures') || hay.includes('phoenix') || hay.includes('supercharger')) return CL_VENTURES;
  return CL_EARLY_ACCESS;
}

function buildCuratedFallbackEntries(): StwMaxEntry[] {
  const list: StwMaxEntry[] = [
    // Founders Weapons (strictly one canonical copy each)
    singleWeaponEntry('ranged_weapon', 'assault_nocturno', 'Schematic:SID_Assault_Auto_Founders_SR_Ore_T05', 'Weapon:WID_Assault_Auto_Founders_SR_Ore_T05', 'Nocturno', 'legendary', true, true, false, CL_EARLY_ACCESS, GODROLL_RANGED, 'ore'),
    singleWeaponEntry('ranged_weapon', 'assault_drumroll', 'Schematic:SID_Assault_FoundersDrumroll_R_Ore_T05', 'Weapon:WID_Assault_LMG_Founders_SR_Ore_T05', "Founder's Drumroll", 'legendary', false, true, false, CL_EARLY_ACCESS, GODROLL_RANGED, 'ore'),
    singleWeaponEntry('ranged_weapon', 'shotgun_deconstructor', 'Schematic:SID_Shotgun_FoundersDeconstructor_R_Ore_T05', 'Weapon:WID_Shotgun_Founders_SR_Ore_T05', "Founder's Deconstructor", 'legendary', false, true, false, CL_EARLY_ACCESS, GODROLL_RANGED, 'ore'),
    singleWeaponEntry('ranged_weapon', 'pistol_quickshot', 'Schematic:SID_Pistol_FoundersQuickshot_R_Ore_T05', 'Weapon:WID_Pistol_AutoHeavy_Founders_SR_Ore_T05', "Founder's Quickshot", 'legendary', false, true, false, CL_EARLY_ACCESS, GODROLL_RANGED, 'ore'),
    singleWeaponEntry('ranged_weapon', 'pistol_revolt', 'Schematic:SID_Pistol_FoundersRevolt_R_Ore_T05', 'Weapon:WID_Pistol_SemiAuto_Founders_R_Ore_T05', "Founder's Revolt", 'epic', true, true, false, CL_EARLY_ACCESS, GODROLL_RANGED, 'ore'),
    singleWeaponEntry('melee_weapon', 'sword_masamune', 'Schematic:SID_Sword_FoundersBlazingMasamune_R_Ore_T05', 'Weapon:WID_Edged_Sword_Founders_SR_Ore_T05', "Founder's Blazing Masamune", 'legendary', true, true, false, CL_EARLY_ACCESS, GODROLL_MELEE, 'ore'),

    // Mythic Storm King (5 Mythics, one of each)
    singleWeaponEntry('ranged_weapon', 'msk_scourge', 'Schematic:SID_Assault_StormKing_SCOURGE_Crystal_T05', 'Weapon:WID_Assault_StormKing_SCOURGE_Crystal_T05', "Storm King's Scourge", 'mythic', false, false, true, CL_MSK, GODROLL_RANGED, 'crystal'),
    singleWeaponEntry('ranged_weapon', 'msk_onslaught', 'Schematic:SID_Pistol_StormKing_ONSLAUGHT_Crystal_T05', 'Weapon:WID_Pistol_StormKing_ONSLAUGHT_Crystal_T05', "Storm King's Onslaught", 'mythic', false, false, true, CL_MSK, GODROLL_RANGED, 'crystal'),
    singleWeaponEntry('ranged_weapon', 'msk_wrath', 'Schematic:SID_Launcher_StormKing_WRATH_T05', 'Weapon:WID_Launcher_StormKing_WRATH_Ore_T05', "Storm King's Wrath", 'mythic', false, false, true, CL_MSK, GODROLL_RANGED, 'ore'),
    singleWeaponEntry('melee_weapon', 'msk_ravager', 'Schematic:SID_Sword_StormKing_RAVAGER_T05', 'Weapon:WID_Edged_Sword_StormKing_Crystal_T05', "Storm King's Ravager", 'mythic', false, false, true, CL_MSK, GODROLL_MELEE, 'crystal'),
    singleWeaponEntry('melee_weapon', 'msk_fury', 'Schematic:SID_Hardware_StormKing_FURY_T05', 'Weapon:WID_Blunt_Hammer_StormKing_Crystal_T05', "Storm King's Fury", 'mythic', false, false, true, CL_MSK, GODROLL_MELEE, 'crystal'),

    // Iconic / Legacy Dual-Element / Meta / Starters (one of each)
    singleWeaponEntry('ranged_weapon', 'assault_gravedigger', 'Schematic:SID_Assault_GraveDigger_R_Crystal_T05', 'Weapon:WID_Assault_GraveDigger_R_Crystal_T05', 'Grave Digger', 'legendary', true, false, false, CL_FORTNITEMARES, GODROLL_RANGED, 'crystal'),
    singleWeaponEntry('ranged_weapon', 'launcher_jacko', 'Schematic:SID_Launcher_Pumpkin_R_Ore_T05', 'Weapon:WID_Launcher_Pumpkin_R_Ore_T05', 'Jack-O-Launcher', 'legendary', true, false, false, CL_FORTNITEMARES, GODROLL_RANGED, 'ore'),
    singleWeaponEntry('ranged_weapon', 'assault_siegebreaker', 'Schematic:SID_Assault_Auto_High_SR_Crystal_T05', 'Weapon:WID_Assault_Auto_High_SR_Crystal_T05', 'Siegebreaker', 'legendary', true, false, false, CL_EARLY_ACCESS, GODROLL_RANGED, 'crystal'),
    singleWeaponEntry('ranged_weapon', 'shotgun_shredder', 'Schematic:SID_Shotgun_Break_SR_Crystal_T05', 'Weapon:WID_Shotgun_Break_SR_Crystal_T05', 'Super Shredder', 'legendary', true, false, false, CL_EARLY_ACCESS, GODROLL_RANGED, 'crystal'),
    singleWeaponEntry('ranged_weapon', 'shotgun_roomsweeper', 'Schematic:SID_Shotgun_Auto_SR_Crystal_T05', 'Weapon:WID_Shotgun_Auto_SR_Crystal_T05', 'Room Sweeper', 'legendary', true, false, false, CL_EARLY_ACCESS, GODROLL_RANGED, 'crystal'),
    singleWeaponEntry('ranged_weapon', 'pistol_baldeagle', 'Schematic:SID_Pistol_HandCannon_SR_Crystal_T05', 'Weapon:WID_Pistol_HandCannon_SR_Crystal_T05', 'Bald Eagle', 'legendary', true, false, false, CL_RECOMBOBULATOR, GODROLL_RANGED, 'crystal'),
    singleWeaponEntry('ranged_weapon', 'sniper_xenonbow', 'Schematic:SID_Sniper_XenonBow_Crystal_T05', 'Weapon:WID_Sniper_XenonBow_Crystal_T05', 'Xenon Bow', 'legendary', false, false, false, CL_MSK, GODROLL_RANGED, 'crystal'),
    singleWeaponEntry('ranged_weapon', 'sniper_vacuumtubebow', 'Schematic:SID_Sniper_VacuumTubeBow_Crystal_T05', 'Weapon:WID_Sniper_VacuumTubeBow_Crystal_T05', 'Vacuum Tube Bow', 'legendary', false, false, false, CL_MSK, GODROLL_RANGED, 'crystal'),
    singleWeaponEntry('ranged_weapon', 'launcher_plasmatic', 'Schematic:SID_Shotgun_PlasmaticDischarger_T05', 'Weapon:WID_Launcher_PlasmaticDischarger_Ore_T05', 'Plasmatic Discharger', 'legendary', false, false, false, CL_PLASMATIC, GODROLL_RANGED, 'ore'),
    singleWeaponEntry('ranged_weapon', 'launcher_potshot', 'Schematic:SID_Launcher_Potshot_SR_Ore_T05', 'Weapon:WID_Launcher_Potshot_SR_Ore_T05', 'The Potshot', 'legendary', false, false, false, CL_MSK, GODROLL_RANGED, 'ore'),
    singleWeaponEntry('melee_weapon', 'sword_spectral', 'Schematic:SID_Sword_SpectralBlade_Crystal_T05', 'Weapon:WID_Edged_Sword_Spectral_Crystal_T05', 'Spectral Blade', 'legendary', false, false, false, CL_HERO_LOADOUT, GODROLL_MELEE, 'crystal'),
    singleWeaponEntry('melee_weapon', 'hardware_baron', 'Schematic:SID_Hardware_TheBaron_Crystal_T05', 'Weapon:WID_Hardware_TheBaron_Crystal_T05', 'The Baron', 'legendary', false, false, false, CL_SEASON_8, GODROLL_MELEE, 'crystal'),
  ];

  const traps: Array<[string, string, string, number]> = [
    ['trap_cef', 'Schematic:SID_Trap_Floor_CeilingElectricField_T05', 'Ceiling Electric Field', CL_EARLY_ACCESS],
    ['trap_drop', 'Schematic:SID_Trap_Ceiling_DropTrap_T05', 'Ceiling Drop Trap', CL_EARLY_ACCESS],
    ['trap_gas', 'Schematic:SID_Trap_Ceiling_Gas_SR_T05', 'Ceiling Gas Trap', CL_EARLY_ACCESS],
    ['trap_broadside', 'Schematic:SID_Trap_Wall_Broadside_T05', 'Broadside', CL_SEASON_8],
    ['trap_wall_darts', 'Schematic:SID_Trap_Wall_Darts_SR_T05', 'Wall Darts', CL_EARLY_ACCESS],
    ['trap_wall_dynamo', 'Schematic:SID_Trap_Wall_Dynamo_SR_T05', 'Wall Dynamo', CL_EARLY_ACCESS],
    ['trap_wall_launcher', 'Schematic:SID_Trap_Wall_Launcher_SR_T05', 'Wall Launcher', CL_EARLY_ACCESS],
    ['trap_floor_launcher', 'Schematic:SID_Trap_Floor_Launcher_SR_T05', 'Floor Launcher', CL_EARLY_ACCESS],
    ['trap_tarpit', 'Schematic:SID_Trap_Floor_TarPit_SR_T05', 'Tar Pit', CL_SEASON_8],
    ['trap_freeze', 'Schematic:SID_Trap_Floor_Freeze_SR_T05', 'Floor Freeze Trap', CL_EARLY_ACCESS],
    ['trap_antiair', 'Schematic:SID_Trap_Floor_AntiAir_T05', 'Anti-Air Trap', CL_MSK],
    ['trap_soundwall', 'Schematic:SID_Trap_Wall_SoundWall_SR_T05', 'Sound Wall', CL_SEASON_8],
    ['trap_woodspikes', 'Schematic:SID_Trap_Floor_Spikes_Wood_SR_T05', 'Wooden Floor Spikes', CL_EARLY_ACCESS],
    ['trap_campfire', 'Schematic:SID_Trap_Floor_Campfire_SR_T05', 'Cozy Campfire', CL_FORTNITEMARES],
    ['trap_zapomax', 'Schematic:SID_Trap_Wall_MachinaMina_ZapOMax_T05', 'Zap-O-Max', CL_VENTURES],
  ];
  for (const [arch, sid, name, cl] of traps) {
    list.push({
      itemType: 'trap', baseArchetypeId: arch, schematicTemplateId: sid, displayName: name, assetPath: `/Game/Items/Traps/${arch}`, rarity: 'legendary', tier: 5, evolutionPath: 'none', supportsCrystalOreSplit: false, supportsLegacyDoubleElement: false, isFounder: false, isMythic: false, retailReleased: true, introducedCl: cl, perkHint: GODROLL_TRAP,
    });
  }

  const heroes: Array<[string, string, string, 'legendary' | 'mythic', boolean, boolean, number]> = [
    ['hero_mgr', 'Hero:HID_Commando_013_Mythic_T05', 'Master Grenadier Ramirez', 'mythic', false, true, CL_EARLY_ACCESS],
    ['hero_megabase', 'Hero:HID_Constructor_010_Mythic_T05', 'MEGA B.A.S.E. Kyle', 'mythic', false, true, CL_EARLY_ACCESS],
    ['hero_swordmaster', 'Hero:HID_Ninja_010_Mythic_T05', 'Swordmaster Ken', 'mythic', false, true, CL_EARLY_ACCESS],
    ['hero_phasescout', 'Hero:HID_Outlander_010_Mythic_T05', 'Phase Scout Jess', 'mythic', false, true, CL_EARLY_ACCESS],
    ['hero_lynx', 'Hero:HID_Ninja_LynxKassandra_Mythic_T05', 'Lynx Kassandra', 'mythic', false, true, CL_HERO_LOADOUT],
    ['hero_zenith', 'Hero:HID_Outlander_SubzeroZenith_Mythic_T05', 'Subzero Zenith', 'mythic', false, true, CL_HERO_LOADOUT],
    ['hero_blakebeard', 'Hero:HID_Constructor_Blackbeard_Mythic_T05', 'Blakebeard the Blackhearted', 'mythic', false, true, CL_SEASON_8],
    ['hero_paleoluna', 'Hero:HID_Ninja_Dino_Luna_SR_T05', 'Paleo Luna', 'legendary', false, false, CL_SEASON_8],
    ['hero_stoneheart', 'Hero:HID_Ninja_Cupid_Farrah_SR_T05', 'Stoneheart Farrah', 'legendary', false, false, CL_MSK],
    ['hero_founder_ramirez', 'Hero:HID_Commando_011_Founders_F_SR_T05', 'Rescue Trooper Ramirez (Founder)', 'legendary', true, false, CL_EARLY_ACCESS],
    ['hero_founder_jonesy', 'Hero:HID_Commando_012_Founders_M_SR_T05', 'Special Forces Jonesy (Founder)', 'legendary', true, false, CL_EARLY_ACCESS],
    ['hero_founder_penny', 'Hero:HID_Constructor_011_Founders_F_SR_T05', 'Power B.A.S.E. Penny (Founder)', 'legendary', true, false, CL_EARLY_ACCESS],
    ['hero_founder_knox', 'Hero:HID_Constructor_012_Founders_M_SR_T05', 'Power B.A.S.E. Knox (Founder)', 'legendary', true, false, CL_EARLY_ACCESS],
    ['hero_founder_sarah', 'Hero:HID_Ninja_011_Founders_F_SR_T05', 'Assassin Sarah (Founder)', 'legendary', true, false, CL_EARLY_ACCESS],
    ['hero_founder_ken', 'Hero:HID_Ninja_012_Founders_M_SR_T05', 'Lotus Assassin Ken (Founder)', 'legendary', true, false, CL_EARLY_ACCESS],
    ['hero_founder_jess', 'Hero:HID_Outlander_011_Founders_F_SR_T05', 'Recon Scout Jess (Founder)', 'legendary', true, false, CL_EARLY_ACCESS],
    ['hero_founder_ac', 'Hero:HID_Outlander_012_Founders_M_SR_T05', 'Recon Scout A.C. (Founder)', 'legendary', true, false, CL_EARLY_ACCESS],
    ['hero_ps_ken', 'Hero:HID_Ninja_PSPlus_BlueStreakKen_SR_T05', 'Bluestreak Ken', 'legendary', false, false, CL_EARLY_ACCESS],
    ['hero_starter_mtl', 'Hero:HID_Outlander_StarterPack_MetalTeamLeader_SR_T05', 'Metal Team Leader', 'legendary', false, false, CL_VENTURES],
    ['hero_starter_roboray', 'Hero:HID_Ninja_StarterPack_RoboRay_SR_T05', 'Robo-Ray', 'legendary', false, false, CL_VENTURES],
  ];
  for (const [arch, tid, name, rarity, isFounder, isMythic, cl] of heroes) {
    list.push({
      itemType: 'hero', baseArchetypeId: arch, schematicTemplateId: tid, displayName: name, assetPath: '/Game/Items/Heroes', rarity, tier: 5, evolutionPath: 'none', supportsCrystalOreSplit: false, supportsLegacyDoubleElement: false, isFounder, isMythic, retailReleased: true, introducedCl: cl, perkHint: [],
    });
  }

  const squads: Array<[string, string, string]> = [
    ['emts', 'squad_attribute_medicine_emtsquad', 'Analytical'],
    ['fireteam', 'squad_attribute_armsdeal_fireteamalpha', 'Competitive'],
    ['corps', 'squad_attribute_synthesis_corpsofengineering', 'Analytical'],
    ['scouting', 'squad_attribute_scavenging_scoutingparty', 'Adventurous'],
    ['gadgeteers', 'squad_attribute_synthesis_gadgeteers', 'Curious'],
    ['training', 'squad_attribute_medicine_trainingteam', 'Dependable'],
    ['closeassault', 'squad_attribute_armsdeal_closeassaultsquad', 'Pragmatic'],
    ['thinktank', 'squad_attribute_synthesis_thethinktank', 'Dreamer'],
  ];
  for (const [sqShort, sqId, pers] of squads) {
    for (let i = 1; i <= 3; i++) {
      list.push({
        itemType: 'lead_survivor', baseArchetypeId: `lead_${sqShort}_0${i}`, schematicTemplateId: `Worker:manager_sr_${sqShort}_0${i}`, displayName: `Mythic Lead (${sqShort.toUpperCase()} #${i})`, assetPath: '/Game/Items/Workers/Managers', rarity: 'mythic', tier: 5, evolutionPath: 'none', supportsCrystalOreSplit: false, supportsLegacyDoubleElement: false, isFounder: false, isMythic: true, retailReleased: true, introducedCl: CL_EARLY_ACCESS, squadHint: sqId, personalityHint: pers, perkHint: [],
      });
    }
  }
  list.push(
    { itemType: 'survivor', baseArchetypeId: 'survivor_mythic_joel', schematicTemplateId: 'Worker:worker_halloween_sr_joel', displayName: 'Joel', assetPath: '/Game/Items/Workers/Mythic', rarity: 'mythic', tier: 5, evolutionPath: 'none', supportsCrystalOreSplit: false, supportsLegacyDoubleElement: false, isFounder: false, isMythic: true, retailReleased: true, introducedCl: CL_HERO_LOADOUT, squadHint: 'squad_attribute_armsdeal_fireteamalpha', personalityHint: 'Dreamer', perkHint: ['Bonus:TrapDurability'] },
    { itemType: 'survivor', baseArchetypeId: 'survivor_mythic_karolina', schematicTemplateId: 'Worker:worker_halloween_sr_karolina', displayName: 'Karolina', assetPath: '/Game/Items/Workers/Mythic', rarity: 'mythic', tier: 5, evolutionPath: 'none', supportsCrystalOreSplit: false, supportsLegacyDoubleElement: false, isFounder: false, isMythic: true, retailReleased: true, introducedCl: CL_HERO_LOADOUT, squadHint: 'squad_attribute_armsdeal_fireteamalpha', personalityHint: 'Adventurous', perkHint: ['Bonus:TrapDurability'] },
  );
  for (let i = 1; i <= 54; i++) {
    const [, sqId, pers] = squads[(i - 1) % squads.length];
    list.push({
      itemType: 'survivor', baseArchetypeId: `surv_${String(i).padStart(2, '0')}`, schematicTemplateId: `Worker:worker_sr_leg_${String(i).padStart(2, '0')}`, displayName: `Matched Legendary Survivor #${i}`, assetPath: '/Game/Items/Workers/Legendary', rarity: 'legendary', tier: 5, evolutionPath: 'none', supportsCrystalOreSplit: false, supportsLegacyDoubleElement: false, isFounder: false, isMythic: false, retailReleased: true, introducedCl: CL_EARLY_ACCESS, squadHint: sqId, personalityHint: pers, perkHint: ['Bonus:TrapDurability'],
    });
  }

  const defenders: Array<[string, string, string, 'epic' | 'legendary', boolean]> = [
    ['def_assault', 'Defender:DID_Assault_M_SR_T05', 'Valiant Rifleman (Assault Defender)', 'legendary', false],
    ['def_pistol', 'Defender:DID_Pistol_F_SR_T05', 'Deadeye Gunslinger (Pistol Defender)', 'legendary', false],
    ['def_shotgun', 'Defender:DID_Shotgun_M_SR_T05', 'Breacher Enforcer (Shotgun Defender)', 'legendary', false],
    ['def_sniper', 'Defender:DID_Sniper_F_SR_T05', 'Overwatch Marksman (Sniper Defender)', 'legendary', false],
    ['def_melee', 'Defender:DID_Melee_F_SR_T05', 'Val (Bruiser Defender)', 'legendary', false],
    ['def_founder_jill', 'Defender:DID_Founder_Pistol_F_VR_T04', 'Jill (Founder Pistol Defender)', 'epic', true],
    ['def_founder_idris', 'Defender:DID_Founder_Shotgun_M_SR_T05', 'Idris (Founder Assault Defender)', 'legendary', true],
  ];
  for (const [arch, tid, name, rarity, isFounder] of defenders) {
    list.push({
      itemType: 'defender', baseArchetypeId: arch, schematicTemplateId: tid, displayName: name, assetPath: '/Game/Items/Defenders', rarity, tier: 5, evolutionPath: 'none', supportsCrystalOreSplit: false, supportsLegacyDoubleElement: false, isFounder, isMythic: false, retailReleased: true, introducedCl: CL_EARLY_ACCESS, perkHint: [],
    });
  }

  const gadgets: Array<[string, string, string]> = [
    ['gadget_adrenaline', 'Gadget:G_AdrenalineRush', 'Adrenaline Rush'],
    ['gadget_hoverturret', 'Gadget:G_HoverTurret', 'Hover Turret'],
    ['gadget_banner', 'Gadget:G_Banner', 'Banner'],
    ['gadget_slowfield', 'Gadget:G_SlowField', 'Slow Field'],
    ['gadget_supplydrop', 'Gadget:G_SupplyDrop', 'Supply Drop'],
    ['gadget_airstrike', 'Gadget:G_Airstrike', 'Airstrike'],
    ['gadget_proximity', 'Gadget:G_ProximityMine', 'Proximity Mine'],
    ['gadget_teleporter', 'Gadget:G_Teleporter', 'Teleporter'],
  ];
  for (const [arch, tid, name] of gadgets) {
    list.push({
      itemType: 'gadget', baseArchetypeId: arch, schematicTemplateId: tid, displayName: name, assetPath: '/Game/Items/Gadgets', rarity: 'legendary', tier: 5, evolutionPath: 'none', supportsCrystalOreSplit: false, supportsLegacyDoubleElement: false, isFounder: false, isMythic: false, retailReleased: true, introducedCl: CL_EARLY_ACCESS, perkHint: [],
    });
  }

  return list;
}

export function getVerifiedReleasedStwCatalog(): StwMaxEntry[] {
  const curated = buildCuratedFallbackEntries();
  if (!fs.existsSync(STW_METADATA_FILE)) {
    return curated;
  }

  try {
    const stat = fs.statSync(STW_METADATA_FILE);
    if (cachedDynamicCatalog && cachedDynamicCatalog.mtimeMs === stat.mtimeMs) {
      return cachedDynamicCatalog.entries;
    }

    const parsed = JSON.parse(fs.readFileSync(STW_METADATA_FILE, 'utf8')) as {
      items?: RawStwMetaIndexItem[];
    };
    const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
    if (rawItems.length === 0) {
      return curated;
    }

    const curatedByName = new Map<string, StwMaxEntry>();
    for (const c of curated) {
      const cleanName = c.displayName.toLowerCase().replace(/\s*\([^)]*\)\s*$/g, '').trim();
      curatedByName.set(`${c.itemType}::${c.displayName.toLowerCase()}`, c);
      if (!curatedByName.has(`${c.itemType}::${cleanName}`)) {
        curatedByName.set(`${c.itemType}::${cleanName}`, c);
      }
    }

    const entries: StwMaxEntry[] = [];
    const seenArchetypes = new Set<string>();
    const seenTypeNames = new Set<string>();
    const iconByTypeAndName = new Map<string, string>();
    const sampleIconByType = new Map<StwCatalogItemType, string>();

    for (const raw of rawItems) {
      const itemType = mapIndexCategoryToItemType(raw);
      const tid = raw.templateId;
      const assetPath = `/Game/SaveTheWorld/${raw.category.replace(/\s+/g, '')}/${raw.id}`;
      if (!isValidReleasedStwItem(tid, assetPath, raw.name, raw.description || '', true)) {
        continue;
      }

      const normArch = normalizeStwArchetype(raw.id);
      const baseArchetypeId = `${itemType}:${normArch}`;
      const typeNameKey = `${itemType}::${raw.name.toLowerCase()}`;
      if (seenArchetypes.has(baseArchetypeId) || seenTypeNames.has(typeNameKey)) {
        continue;
      }

      const curMatch = curatedByName.get(typeNameKey);
      const iconUrl = raw.iconUrl || raw.fallbackIconUrl || undefined;
      if (iconUrl) {
        iconByTypeAndName.set(typeNameKey, iconUrl);
        if (!sampleIconByType.has(itemType)) {
          sampleIconByType.set(itemType, iconUrl);
        }
      }

      const isOre = /_ore(_|$)/i.test(tid) || itemType === 'trap';
      const evolutionPath: StwMaxEntry['evolutionPath'] =
        itemType === 'ranged_weapon' || itemType === 'melee_weapon'
          ? isOre
            ? 'ore'
            : 'crystal'
          : 'none';
      const perkHint =
        curMatch?.perkHint && curMatch.perkHint.length > 0
          ? curMatch.perkHint
          : itemType === 'ranged_weapon'
            ? GODROLL_RANGED
            : itemType === 'melee_weapon'
              ? GODROLL_MELEE
              : itemType === 'trap'
                ? GODROLL_TRAP
                : [];

      seenArchetypes.add(baseArchetypeId);
      seenTypeNames.add(typeNameKey);

      entries.push({
        itemType,
        baseArchetypeId,
        schematicTemplateId: tid,
        worldTemplateId: deriveWorldTemplateId(tid, itemType),
        displayName: raw.name,
        assetPath,
        iconUrl,
        subType: raw.subType,
        description: raw.description,
        rarity: normalizeStwRarity(raw.rarity, raw.isMythic),
        tier: 5,
        evolutionPath,
        supportsCrystalOreSplit: false,
        supportsLegacyDoubleElement: Boolean(curMatch?.supportsLegacyDoubleElement),
        isFounder: Boolean(raw.isFounder || curMatch?.isFounder),
        isMythic: Boolean(raw.isMythic || curMatch?.isMythic),
        retailReleased: true,
        introducedCl: curMatch?.introducedCl ?? inferIntroducedCl(raw),
        squadHint: curMatch?.squadHint,
        personalityHint: curMatch?.personalityHint,
        perkHint,
      });
    }

    const squads: Array<[string, string, string]> = [
      ['emts', 'squad_attribute_medicine_emtsquad', 'Analytical'],
      ['fireteam', 'squad_attribute_armsdeal_fireteamalpha', 'Competitive'],
      ['corps', 'squad_attribute_synthesis_corpsofengineering', 'Analytical'],
      ['scouting', 'squad_attribute_scavenging_scoutingparty', 'Adventurous'],
      ['gadgeteers', 'squad_attribute_synthesis_gadgeteers', 'Curious'],
      ['training', 'squad_attribute_medicine_trainingteam', 'Dependable'],
      ['closeassault', 'squad_attribute_armsdeal_closeassaultsquad', 'Pragmatic'],
      ['thinktank', 'squad_attribute_synthesis_thethinktank', 'Dreamer'],
    ];

    const workerIcons = entries
      .filter((e) => (e.itemType === 'survivor' || e.itemType === 'lead_survivor') && e.iconUrl)
      .map((e) => e.iconUrl as string);
    const defaultWorkerIcon =
      iconByTypeAndName.get('survivor::survivor') ||
      workerIcons[0] ||
      'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/GenericWorker.png';

    // Fill matched squad survivors so PL 145 squad slotting stays complete with real PNG portraits
    for (let i = 1; i <= 54; i++) {
      const [, sqId, pers] = squads[(i - 1) % squads.length];
      const baseArchetypeId = `survivor:surv_${String(i).padStart(2, '0')}`;
      if (seenArchetypes.has(baseArchetypeId)) continue;
      seenArchetypes.add(baseArchetypeId);
      entries.push({
        itemType: 'survivor',
        baseArchetypeId,
        schematicTemplateId: `Worker:worker_sr_leg_${String(i).padStart(2, '0')}`,
        displayName: `Matched Legendary Survivor #${i}`,
        assetPath: '/Game/Items/Workers/Legendary',
        iconUrl: workerIcons[i % Math.max(1, workerIcons.length)] || defaultWorkerIcon,
        subType: 'Squad Survivor',
        rarity: 'legendary',
        tier: 5,
        evolutionPath: 'none',
        supportsCrystalOreSplit: false,
        supportsLegacyDoubleElement: false,
        isFounder: false,
        isMythic: false,
        retailReleased: true,
        introducedCl: CL_EARLY_ACCESS,
        squadHint: sqId,
        personalityHint: pers,
        perkHint: ['Bonus:TrapDurability'],
      });
    }

    cachedDynamicCatalog = { mtimeMs: stat.mtimeMs, entries };
    return entries;
  } catch {
    return curated;
  }
}

export function filterAndDedupeStwCatalog(
  candidates: StwMaxEntry[],
  clientCl: number,
  includeFounders: boolean,
): StwMaxEntry[] {
  const seenCanonical = new Set<string>();
  const seenBranch = new Set<string>();
  const out: StwMaxEntry[] = [];
  for (const entry of candidates) {
    if (!includeFounders && entry.isFounder) continue;
    if (entry.introducedCl > clientCl) continue;
    if (!isValidReleasedStwItem(entry.schematicTemplateId, entry.assetPath, entry.displayName, '', entry.retailReleased)) continue;
    const branchKey = entry.baseArchetypeId;
    if (seenBranch.has(branchKey)) continue;
    const cKey = canonicalIdentityKey(entry);
    if (seenCanonical.has(cKey)) continue;
    seenBranch.add(branchKey);
    seenCanonical.add(cKey);
    out.push(entry);
  }
  return out;
}

const MAX_MATS: Array<[string, string, number]> = [
  ['Ingredient:Ingredient_Crystal_Sunbeam', 'Sunbeam Crystal', 999],
  ['Ingredient:Ingredient_Ore_Brightcore', 'Brightcore Ore', 999],
  ['Ingredient:Ingredient_Crystal_Shadowshard', 'Shadowshard Crystal', 999],
  ['Ingredient:Ingredient_Ore_Obsidian', 'Obsidian Ore', 999],
  ['Ingredient:Ingredient_Ore_Malachite', 'Malachite Ore', 999],
  ['Ingredient:Ingredient_Ore_Silver', 'Silver Ore', 999],
  ['Ingredient:Ingredient_Ore_Copper', 'Copper Ore', 999],
  ['Ingredient:Ingredient_Mechanical_Parts_T05', 'Efficient Mechanical Parts', 999],
  ['Ingredient:Ingredient_Mechanical_Parts_T04', 'Sleek Mechanical Parts', 999],
  ['Ingredient:Ingredient_Mechanical_Parts_T03', 'Sturdy Mechanical Parts', 999],
  ['Ingredient:Ingredient_Mineral_Powder_T05', 'Oxidized Mineral Powder', 999],
  ['Ingredient:Ingredient_Twine_T05', 'Carved Twine', 999],
  ['Ingredient:Ingredient_Active_Powercell', 'Active Powercell', 999],
  ['Ingredient:Ingredient_Battery', 'Batteries', 999],
  ['Ingredient:Ingredient_Quartz', 'Quartz Crystal', 999],
  ['Ingredient:Ingredient_Coal', 'Coal', 999],
  ['Ingredient:Ingredient_Planks', 'Planks', 999],
  ['Ingredient:Ingredient_Rough_Ore', 'Rough Ore', 999],
  ['Ingredient:Ingredient_Fibrous_Herbs', 'Fibrous Herbs', 999],
  ['Ingredient:Ingredient_Nuts_And_Bolts', "Nuts 'n' Bolts", 999],
  ['WorldItem:WoodItemData', 'Wood', 5000],
  ['WorldItem:StoneItemData', 'Stone', 5000],
  ['WorldItem:MetalItemData', 'Metal', 5000],
];

function buildAlterations(entry: StwMaxEntry, perkMode: StwPerkMode): string[] {
  if (entry.perkHint.length === 0) return [];
  let raw: string[];
  if (entry.itemType === 'ranged_weapon' || entry.itemType === 'melee_weapon') {
    if (perkMode === 'legacy_double_element' && entry.supportsLegacyDoubleElement) {
      raw = [
        'Alteration:AID_Att_Element_Fire_T05',
        'Alteration:AID_Att_Element_Energy_T05',
        'Alteration:AID_Att_CriticalChance_T05',
        'Alteration:AID_Att_CriticalDamage_T05',
        'Alteration:AID_Att_CriticalDamage_T05',
        'Alteration:AID_Att_Conditional_Affliction_T05',
      ];
    } else if (perkMode === 'modded_6x_godroll') {
      const p = entry.itemType === 'melee_weapon' ? 'Alteration:AID_Att_Melee_AttackSpeed_T05' : 'Alteration:AID_Att_CriticalDamage_T05';
      raw = [p, p, p, p, p, p];
    } else {
      raw = [...entry.perkHint];
    }
  } else {
    raw = [...entry.perkHint];
  }
  return sanitizeStwAlterations(raw, { isOnlineProgression: false }).kept;
}

function fillWorldCapped(
  target: Record<string, StwMcpItemRecord>,
  accountId: string,
  profileId: string,
  cap: number,
  entries: StwMaxEntry[],
  itemLevel: number,
  itemPl: number,
  perkMode: StwPerkMode,
): void {
  const count = () => Object.keys(target).length;
  for (const [tid, label, qty] of MAX_MATS) {
    const guid = deterministicStwGuid(accountId, profileId, tid, false);
    if (!(guid in target) && count() >= cap) break;
    target[guid] = {
      guid,
      templateId: tid,
      quantity: qty,
      attributes: { displayName: label, stackMax: true, introducedCl: CL_EARLY_ACCESS },
    };
  }
  for (const entry of entries) {
    const worldTid = entry.worldTemplateId || (entry.itemType === 'trap' ? entry.schematicTemplateId : undefined);
    if (!worldTid) continue;
    const key = `crafted:${canonicalIdentityKey(entry)}`;
    const guid = deterministicStwGuid(accountId, profileId, key, false);
    if (!(guid in target) && count() >= cap) break;
    target[guid] = {
      guid,
      templateId: worldTid,
      quantity: entry.itemType === 'trap' ? 200 : 1,
      attributes: {
        displayName: entry.displayName,
        level: itemLevel,
        powerLevel: itemPl,
        durability: 1.0,
        alterations: buildAlterations(entry, perkMode),
        perkMode,
        introducedCl: entry.introducedCl,
      },
    };
  }
}

export interface StwMaxApplyRequest {
  accountId?: string;
  tierMode?: StwTierMode;
  perkMode?: StwPerkMode;
  includeFounders?: boolean;
  fillBackpack?: boolean;
  fillStorage?: boolean;
  buildVersion?: string;
}

export function buildStwMaxSnapshot(
  accountId: string,
  req: StwMaxApplyRequest,
): StwCrossEraProfileSnapshot {
  const era = resolveStwEra(req.buildVersion || '44.10');
  const tierMode: StwTierMode = req.tierMode === 'pl_130' || req.tierMode === 'pl_144' ? req.tierMode : 'auto_era_max';
  const perkMode: StwPerkMode =
    req.perkMode === 'legacy_double_element' || req.perkMode === 'modded_6x_godroll' ? req.perkMode : 'standard_godroll';
  const includeFounders = req.includeFounders !== false;
  const fillBackpack = req.fillBackpack !== false;
  const fillStorage = req.fillStorage !== false;

  const targetAccountPl = tierMode === 'pl_130' ? 131 : tierMode === 'pl_144' ? 145 : era.maxAccountPl;
  const targetItemLevel = tierMode === 'pl_130' ? 50 : tierMode === 'pl_144' ? 60 : era.maxItemLevel;
  const targetItemPl = tierMode === 'pl_130' ? 130 : tierMode === 'pl_144' ? 144 : era.maxItemPl;

  const filterCl = tierMode === 'pl_144' ? 99_999_999 : tierMode === 'pl_130' ? 13_500_000 : era.clientCl;
  const filtered = filterAndDedupeStwCatalog(getVerifiedReleasedStwCatalog(), filterCl, includeFounders);

  const campaign: Record<string, StwMcpItemRecord> = {};
  const theater0: Record<string, StwMcpItemRecord> = {};
  const outpost0: Record<string, StwMcpItemRecord> = {};
  const collectionBookSchematics0: Record<string, StwMcpItemRecord> = {};
  const collectionBookPeople0: Record<string, StwMcpItemRecord> = {};

  let schematics = 0;
  let heroes = 0;
  let survivors = 0;
  let defenders = 0;
  let gadgets = 0;

  for (const entry of filtered) {
    const key = canonicalIdentityKey(entry);
    const guid = deterministicStwGuid(accountId, 'campaign', key, false);
    const qty =
      entry.itemType === 'ingredient' || entry.itemType === 'resource'
        ? 999
        : entry.itemType === 'ammo'
          ? 9999
          : 1;
    campaign[guid] = {
      guid,
      templateId: entry.schematicTemplateId,
      quantity: qty,
      attributes: {
        displayName: entry.displayName,
        canonicalKey: key,
        level: targetItemLevel,
        powerLevel: targetItemPl,
        tier: targetItemLevel > 50 ? 6 : 5,
        rarity: entry.rarity,
        evolutionPath: entry.evolutionPath,
        isFounder: entry.isFounder,
        isMythic: entry.isMythic,
        alterations: buildAlterations(entry, perkMode),
        perkMode,
        introducedCl: entry.introducedCl,
      },
    };
    if (entry.itemType === 'ranged_weapon' || entry.itemType === 'melee_weapon' || entry.itemType === 'trap') {
      schematics += 1;
      const cbGuid = deterministicStwGuid(accountId, 'collection_book_schematics0', key, true);
      collectionBookSchematics0[cbGuid] = {
        guid: cbGuid,
        templateId: entry.schematicTemplateId,
        quantity: 1,
        attributes: { collectionBookSlotted: true, level: targetItemLevel, powerLevel: targetItemPl, introducedCl: entry.introducedCl },
      };
    } else if (entry.itemType === 'hero' || entry.itemType === 'team_perk') {
      heroes += 1;
      const cbGuid = deterministicStwGuid(accountId, 'collection_book_people0', key, true);
      collectionBookPeople0[cbGuid] = {
        guid: cbGuid,
        templateId: entry.schematicTemplateId,
        quantity: 1,
        attributes: { collectionBookSlotted: true, level: targetItemLevel, powerLevel: targetItemPl, introducedCl: entry.introducedCl },
      };
    } else if (entry.itemType === 'lead_survivor' || entry.itemType === 'survivor') {
      survivors += 1;
      const cbGuid = deterministicStwGuid(accountId, 'collection_book_people0', key, true);
      collectionBookPeople0[cbGuid] = {
        guid: cbGuid,
        templateId: entry.schematicTemplateId,
        quantity: 1,
        attributes: { collectionBookSlotted: true, level: targetItemLevel, powerLevel: targetItemPl, introducedCl: entry.introducedCl },
      };
    } else if (entry.itemType === 'defender') {
      defenders += 1;
      const cbGuid = deterministicStwGuid(accountId, 'collection_book_people0', key, true);
      collectionBookPeople0[cbGuid] = {
        guid: cbGuid,
        templateId: entry.schematicTemplateId,
        quantity: 1,
        attributes: { collectionBookSlotted: true, level: targetItemLevel, powerLevel: targetItemPl, introducedCl: entry.introducedCl },
      };
    } else if (entry.itemType === 'gadget') {
      gadgets += 1;
    }
  }

  if (fillBackpack) {
    fillWorldCapped(theater0, accountId, 'theater0', MAX_BACKPACK_SLOTS, filtered, targetItemLevel, targetItemPl, perkMode);
  }
  if (fillStorage) {
    fillWorldCapped(outpost0, accountId, 'outpost0', MAX_STORAGE_SLOTS, filtered, targetItemLevel, targetItemPl, perkMode);
  }

  return {
    accountId,
    buildVersion: era.rawBuild,
    clientCl: era.clientCl,
    tierMode,
    perkMode,
    includeFounders,
    powerLevel: targetAccountPl,
    itemPowerLevel: targetItemPl,
    sandboxLocked: true,
    campaign,
    theater0,
    outpost0,
    collectionBookSchematics0,
    collectionBookPeople0,
    stats: {
      commanderLevel: 310,
      venturesLevel: era.supportsSuperchargers ? 50 : 0,
      backpackCap: MAX_BACKPACK_SLOTS,
      storageCap: MAX_STORAGE_SLOTS,
      pickaxeLevel: 8,
      heroLoadouts: 9,
      research: { fortitude: 120, offense: 120, resistance: 120, tech: 120 },
      ssdCompleted: { stonewood: 10, plankerton: 10, cannyValley: 10, twinePeaks: 10 },
    },
    counts: {
      schematics,
      heroes,
      survivors,
      defenders,
      gadgets,
      backpackSlots: Object.keys(theater0).length,
      backpackCap: MAX_BACKPACK_SLOTS,
      storageSlots: Object.keys(outpost0).length,
      storageCap: MAX_STORAGE_SLOTS,
      collectionBookSchematics: Object.keys(collectionBookSchematics0).length,
      collectionBookPeople: Object.keys(collectionBookPeople0).length,
    },
    updatedAt: new Date().toISOString(),
  };
}

export function adaptSnapshotForBuild(
  snapshot: StwCrossEraProfileSnapshot,
  buildVersion: string,
): StwCrossEraProfileSnapshot {
  const era = resolveStwEra(buildVersion);
  const filterItems = (items: Record<string, StwMcpItemRecord>) => {
    const out: Record<string, StwMcpItemRecord> = {};
    for (const [guid, rec] of Object.entries(items)) {
      const intro = Number(rec.attributes.introducedCl ?? CL_EARLY_ACCESS);
      if (intro > era.clientCl) continue;
      out[guid] = {
        ...rec,
        attributes: {
          ...rec.attributes,
          level: Math.min(Number(rec.attributes.level ?? era.maxItemLevel), era.maxItemLevel),
          powerLevel: Math.min(Number(rec.attributes.powerLevel ?? era.maxItemPl), era.maxItemPl),
        },
      };
    }
    return out;
  };
  return {
    ...snapshot,
    buildVersion: era.rawBuild,
    clientCl: era.clientCl,
    powerLevel: Math.min(snapshot.powerLevel, era.maxAccountPl),
    itemPowerLevel: Math.min(snapshot.itemPowerLevel, era.maxItemPl),
    campaign: filterItems(snapshot.campaign),
    theater0: filterItems(snapshot.theater0),
    outpost0: filterItems(snapshot.outpost0),
    collectionBookSchematics0: filterItems(snapshot.collectionBookSchematics0),
    collectionBookPeople0: filterItems(snapshot.collectionBookPeople0),
  };
}

export function isOnlineProgressionBlocked(vault: PortalVaultState): boolean {
  return Boolean(vault.stwMaxApplied);
}

export function applyStwCrossEraMaxToVault(req: StwMaxApplyRequest = {}): StwCrossEraProfileSnapshot {
  const current = getVault();
  const accountId = (req.accountId || current.accountId || 'ProjectR_OfflineUser').trim();
  const snapshot = buildStwMaxSnapshot(accountId, {
    ...req,
    buildVersion: req.buildVersion || current.buildVersion || '44.10',
  });
  updateVault((draft) => {
    draft.stwPowerLevel = snapshot.powerLevel;
    draft.stwTwinePeaksUnlocked = true;
    draft.stwMaxApplied = true;
    draft.stwTierMode = snapshot.tierMode;
    draft.stwPerkMode = snapshot.perkMode;
    draft.stwIncludeFounders = snapshot.includeFounders;
    draft.stwCrossEraSnapshot = snapshot;
  }, 'stw-max-inventory');
  return snapshot;
}

export function resetStwCrossEraInventoryInVault(): { ok: true; sandboxLocked: false; accountId: string } {
  const current = getVault();
  updateVault((draft) => {
    draft.stwMaxApplied = false;
    draft.stwPowerLevel = 1;
    draft.stwTierMode = 'auto_era_max';
    draft.stwPerkMode = 'standard_godroll';
    draft.stwCrossEraSnapshot = undefined;
  }, 'stw-reset-inventory');
  return { ok: true, sandboxLocked: false, accountId: current.accountId };
}

export function applyStwDropPackInVault(presetRaw = 'all'): { ok: true; preset: string; backpackSlots: number; backpackCap: number } {
  const preset = presetRaw.trim().toLowerCase();
  const current = getVault();
  const existing = current.stwCrossEraSnapshot || buildStwMaxSnapshot(current.accountId, { buildVersion: current.buildVersion });
  const catalog = filterAndDedupeStwCatalog(getVerifiedReleasedStwCatalog(), 99_999_999, true);
  const picked =
    preset === 'msk' || preset === 'mythics'
      ? catalog.filter((e) => e.isMythic)
      : preset === 'founders'
        ? catalog.filter((e) => e.isFounder)
        : preset === 'traps'
          ? catalog.filter((e) => e.itemType === 'trap')
          : catalog.filter((e) => e.itemType === 'ranged_weapon' || e.itemType === 'melee_weapon');
  const nextTheater: Record<string, StwMcpItemRecord> = { ...existing.theater0 };
  fillWorldCapped(nextTheater, existing.accountId, 'theater0', MAX_BACKPACK_SLOTS, picked, 60, 144, existing.perkMode);
  const backpackSlots = Object.keys(nextTheater).length;
  updateVault((draft) => {
    draft.stwCrossEraSnapshot = {
      ...existing,
      theater0: nextTheater,
      counts: { ...existing.counts, backpackSlots },
      updatedAt: new Date().toISOString(),
    };
  }, 'stw-drop-pack');
  return { ok: true, preset, backpackSlots, backpackCap: MAX_BACKPACK_SLOTS };
}

function escXml(s: string): string {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Renders a crisp 1920x1080 (Full HD) All-in-One Save the World Command Summary Card PNG.
 */
export async function renderStwSummaryCardPng(accountIdOverride?: string): Promise<Buffer> {
  const vault = getVault();
  const snap = vault.stwCrossEraSnapshot || buildStwMaxSnapshot(accountIdOverride || vault.accountId, {
    tierMode: vault.stwTierMode || 'auto_era_max',
    perkMode: vault.stwPerkMode || 'standard_godroll',
    includeFounders: vault.stwIncludeFounders !== false,
    buildVersion: vault.buildVersion || '44.10',
  });
  const accLabel = escXml(accountIdOverride || vault.displayName || vault.accountId);
  const perkLabel = snap.perkMode.replace(/_/g, ' ').toUpperCase();
  const tierLabel = snap.tierMode.replace(/_/g, ' ').toUpperCase();
  const isoText = snap.sandboxLocked ? 'SANDBOX LOCKED (403 ONLINE GUARD)' : 'STANDARD';

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0a0e1a"/>
      <stop offset="50%" stop-color="#0f172a"/>
      <stop offset="100%" stop-color="#111827"/>
    </linearGradient>
    <linearGradient id="gold" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#f59e0b"/>
      <stop offset="100%" stop-color="#fbbf24"/>
    </linearGradient>
  </defs>
  <rect width="1920" height="1080" fill="url(#bg)"/>
  <rect x="44" y="36" width="1832" height="136" rx="16" fill="#131c31" stroke="#f59e0b" stroke-width="2.5"/>
  <text x="82" y="96" fill="#f8fafc" font-family="sans-serif" font-size="40" font-weight="900" letter-spacing="1.2">SAVE THE WORLD — MAX COMMAND ARMORY</text>
  <text x="82" y="138" fill="#fbbf24" font-family="monospace" font-size="22" font-weight="700">${accLabel}  •  BUILD ${escXml(snap.buildVersion)} (CL ${snap.clientCl.toLocaleString()})  •  TIER: ${escXml(tierLabel)}  •  PERKS: ${escXml(perkLabel)}</text>

  <g>
    <rect x="44" y="204" width="440" height="156" rx="14" fill="#131c31" stroke="#f59e0b" stroke-width="2"/>
    <text x="74" y="250" fill="#94a3b8" font-family="sans-serif" font-size="18" font-weight="700">HOMEBASE POWER LEVEL</text>
    <text x="74" y="324" fill="url(#gold)" font-family="sans-serif" font-size="68" font-weight="900">PL ${snap.powerLevel}</text>

    <rect x="508" y="204" width="440" height="156" rx="14" fill="#131c31" stroke="#38bdf8" stroke-width="2"/>
    <text x="538" y="250" fill="#94a3b8" font-family="sans-serif" font-size="18" font-weight="700">SCHEMATICS (SUNBEAM + BRIGHTCORE)</text>
    <text x="538" y="324" fill="#38bdf8" font-family="sans-serif" font-size="68" font-weight="900">${snap.counts.schematics}</text>

    <rect x="972" y="204" width="440" height="156" rx="14" fill="#131c31" stroke="#34d399" stroke-width="2"/>
    <text x="1002" y="250" fill="#94a3b8" font-family="sans-serif" font-size="18" font-weight="700">BACKPACK SLOTS (THEATER0)</text>
    <text x="1002" y="324" fill="#34d399" font-family="sans-serif" font-size="68" font-weight="900">${snap.counts.backpackSlots}/${snap.counts.backpackCap}</text>

    <rect x="1436" y="204" width="440" height="156" rx="14" fill="#131c31" stroke="#a78bfa" stroke-width="2"/>
    <text x="1466" y="250" fill="#94a3b8" font-family="sans-serif" font-size="18" font-weight="700">STORAGE SLOTS (OUTPOST0)</text>
    <text x="1466" y="324" fill="#a78bfa" font-family="sans-serif" font-size="68" font-weight="900">${snap.counts.storageSlots}/${snap.counts.storageCap}</text>
  </g>

  <rect x="44" y="392" width="904" height="596" rx="16" fill="#111827" stroke="#334155" stroke-width="2"/>
  <text x="80" y="446" fill="#fbbf24" font-family="sans-serif" font-size="26" font-weight="900">MYTHICS, FOUNDERS &amp; VERIFIED CATALOG</text>
  <line x1="80" y1="464" x2="912" y2="464" stroke="#334155" stroke-width="1.5"/>
  <text x="80" y="514" fill="#e2e8f0" font-family="sans-serif" font-size="22" font-weight="700">• Nocturno — Sunbeam + Brightcore (Dual-Element / 6x Safe)</text>
  <text x="80" y="568" fill="#e2e8f0" font-family="sans-serif" font-size="22" font-weight="700">• Storm King Mythics: Scourge, Wrath, Ravager, Fury, Onslaught</text>
  <text x="80" y="622" fill="#e2e8f0" font-family="sans-serif" font-size="22" font-weight="700">• Founders: Drumroll, Deconstructor, Quickshot, Revolt, Masamune</text>
  <text x="80" y="676" fill="#e2e8f0" font-family="sans-serif" font-size="22" font-weight="700">• Legacy / Meta: Grave Digger, Jack-O, Xenon, Plasmatic Discharger</text>
  <text x="80" y="730" fill="#e2e8f0" font-family="sans-serif" font-size="22" font-weight="700">• 15 Canonical T5 Traps (Sound Wall, Tar Pit, Broadside, Drop, CEF)</text>
  <text x="80" y="784" fill="#e2e8f0" font-family="sans-serif" font-size="22" font-weight="700">• ${snap.counts.survivors} Survivors (24 Mythic Leads + Joel &amp; Karolina + 54 Matched)</text>
  <text x="80" y="838" fill="#e2e8f0" font-family="sans-serif" font-size="22" font-weight="700">• ${snap.counts.heroes} Heroes  •  ${snap.counts.defenders} Defenders  •  ${snap.counts.gadgets}/8 Gadgets Maxed</text>
  <text x="80" y="892" fill="#34d399" font-family="sans-serif" font-size="21" font-weight="700">✓ ZERO TBD • ZERO DEV/TEST • ZERO DUPES • ZERO PINK PH ICONS</text>
  <text x="80" y="944" fill="#94a3b8" font-family="monospace" font-size="18">Collection Book: ${snap.counts.collectionBookSchematics} Schematics | ${snap.counts.collectionBookPeople} People (cb: UUIDv5)</text>

  <rect x="972" y="392" width="904" height="596" rx="16" fill="#111827" stroke="#334155" stroke-width="2"/>
  <text x="1008" y="446" fill="#38bdf8" font-family="sans-serif" font-size="26" font-weight="900">PROGRESSION, CROSS-ERA &amp; ISOLATION</text>
  <line x1="1008" y1="464" x2="1840" y2="464" stroke="#334155" stroke-width="1.5"/>
  <text x="1008" y="514" fill="#e2e8f0" font-family="sans-serif" font-size="22" font-weight="700">• Commander Level: 310  |  Ventures Level: ${snap.stats.venturesLevel}</text>
  <text x="1008" y="568" fill="#e2e8f0" font-family="sans-serif" font-size="22" font-weight="700">• Research Labs: FORT 120 / OFF 120 / RES 120 / TECH 120</text>
  <text x="1008" y="622" fill="#e2e8f0" font-family="sans-serif" font-size="22" font-weight="700">• Pickaxe Lv 8  |  ${snap.stats.heroLoadouts} Hero Loadout Presets  |  All SSD 1–10</text>
  <text x="1008" y="676" fill="#e2e8f0" font-family="sans-serif" font-size="22" font-weight="700">• Evo &amp; Perk Mats: 999,999  |  XP: 99,999,999  |  Superchargers: 9,999</text>
  <text x="1008" y="730" fill="#e2e8f0" font-family="sans-serif" font-size="22" font-weight="700">• Materials: 999x T1–T5 Crafting Stacks + 5,000 Wood / Stone / Metal</text>
  <text x="1008" y="784" fill="#e2e8f0" font-family="sans-serif" font-size="22" font-weight="700">• Eras: Cert-CL-3532353 → v4.10 → v10.40 → v14.60 → v44.10+ UE5</text>
  <text x="1008" y="838" fill="#f59e0b" font-family="sans-serif" font-size="22" font-weight="800">• Mode Lock: ${escXml(isoText)}</text>
  <text x="1008" y="892" fill="#94a3b8" font-family="monospace" font-size="18">Deterministic UUIDv5 GUIDs — 100% Idempotent Re-runs</text>
  <text x="1008" y="944" fill="#64748b" font-family="monospace" font-size="18">Generated: ${escXml(snap.updatedAt.slice(0, 19).replace('T', ' '))} UTC</text>

  <text x="44" y="1038" fill="#64748b" font-family="monospace" font-size="18">SAVE THE WORLD COMMAND ARMORY • 1920×1080 COMPOSITE SUMMARY</text>
  <text x="1876" y="1038" text-anchor="end" fill="#64748b" font-family="monospace" font-size="18">VERIFIED RELEASED-ONLY CATALOG</text>
</svg>`;

  return sharp(Buffer.from(svg)).png({ compressionLevel: 6 }).toBuffer();
}
