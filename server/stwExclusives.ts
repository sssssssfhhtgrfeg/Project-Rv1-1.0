import fs from 'node:fs';
import path from 'node:path';
import { evaluatePurgeCandidate } from './releasePurge.ts';
import sharp, { type OverlayOptions } from 'sharp';
import { getVault, updateVault, type LockerItem } from './vaultStore.ts';

export type StwExclusiveCategory =
  | 'founders'
  | 'platform_promo'
  | 'starter_packs'
  | 'event_mythics'
  | 'cross_mode_br';

export type StwBundleId =
  | 'founders_ultimate'
  | 'founders_limited'
  | 'platform_ps_xbox'
  | 'starter_packs_all'
  | 'battle_breakers'
  | 'birthday_heroes'
  | 'storm_king_mythics';

export interface StwEvolutionStage {
  tier: number;
  material: string;
  crystalBranch: string | null;
  oreBranch: string | null;
  maxLevel: number;
  maxPowerLevel: number;
}

export const STW_EVOLUTION_PATH: StwEvolutionStage[] = [
  { tier: 1, material: 'Copper', crystalBranch: null, oreBranch: 'Copper', maxLevel: 10, maxPowerLevel: 34 },
  { tier: 2, material: 'Silver', crystalBranch: null, oreBranch: 'Silver', maxLevel: 20, maxPowerLevel: 58 },
  { tier: 3, material: 'Malachite', crystalBranch: null, oreBranch: 'Malachite', maxLevel: 30, maxPowerLevel: 82 },
  { tier: 4, material: 'Obsidian / Shadowshard', crystalBranch: 'Shadowshard', oreBranch: 'Obsidian', maxLevel: 40, maxPowerLevel: 106 },
  { tier: 5, material: 'Brightcore / Sunbeam', crystalBranch: 'Sunbeam', oreBranch: 'Brightcore', maxLevel: 50, maxPowerLevel: 130 },
  { tier: 6, material: 'Supercharged T5', crystalBranch: 'Sunbeam', oreBranch: 'Brightcore', maxLevel: 60, maxPowerLevel: 144 },
];

export interface StwExclusiveItem {
  templateId: string;
  weaponId?: string;
  name: string;
  category: StwExclusiveCategory;
  targetProfile: 'campaign' | 'athena' | 'common_core';
  rarity: 'uncommon' | 'rare' | 'epic' | 'legendary' | 'mythic';
  editionOrSource: string;
  isSchematic: boolean;
  hasRetailRelease: boolean;
  tags: string[];
  defaultPerks: string[];
  vfxProfile?: string;
  pngUrl: string;
}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const STW_CACHE_ROOT = path.resolve(process.cwd(), 'assets', 'cache', 'stw');

const DISALLOWED_TOKENS = [
  'stw.unobtainable',
  'devonly',
  'dev_only',
  'testitem',
  'test_item',
  'test_god',
  'test god gun',
  'pickaxe_dev',
  'debug_blaster',
  'prototype',
  'unreleased',
  'scrapped',
  'removed',
  'encrypted',
  'staging',
  'donotship',
  'do_not_ship',
  'do_not_use',
  'cutcontent',
  'unfinished',
  'deprecated',
  'tbd',
  'placeholder',
  't_icon_ph',
  '_ph_',
  'missing_icon',
  'qa_only',
  'internal_test',
  'rainbow_crystal',
  'rainbow crystal',
  'spectrolite',
  'moonglow',
  'vindertech_mechanical',
  'vindertech mechanical',
];

export function isStwUnreleasedOrDevItem(item: {
  templateId: string;
  name: string;
  tags: string[];
  hasRetailRelease: boolean;
}): boolean {
  if (!item.hasRetailRelease || !item.templateId.trim() || !item.name.trim()) return true;
  const idL = item.templateId.toLowerCase();
  const nameL = item.name.toLowerCase();
  for (const tok of DISALLOWED_TOKENS) {
    if (idL.includes(tok) || nameL.includes(tok)) return true;
  }
  if (item.tags.some((t) => {
    const tl = t.toLowerCase();
    return DISALLOWED_TOKENS.some((tok) => tl.includes(tok));
  })) {
    return true;
  }
  const decision = evaluatePurgeCandidate({
    id: item.templateId,
    templateId: item.templateId,
    name: item.name,
    tags: item.tags,
    hasRetailRelease: item.hasRetailRelease,
    categoryHint: 'stw',
  });
  return decision.purged;
}

function isElementalPerk(perkId: string): boolean {
  const p = perkId.toLowerCase();
  return (
    p.includes('_element_') ||
    p.includes('elemental_') ||
    p.includes('alteration_element') ||
    p.endsWith('_fire') ||
    p.endsWith('_water') ||
    p.endsWith('_nature') ||
    p.endsWith('_energy') ||
    p.endsWith('_physical')
  );
}

function isLegacyPreRecombobulatorPerk(perkId: string): boolean {
  const p = perkId.toLowerCase();
  return p.includes('legacy_') || p.includes('prerecombobulator') || p.includes('double_element');
}

export function validateStwSchematicPerks(
  perks: string[],
  powerLevel: number,
  isOnlineProgression: boolean,
): { ok: true } | { ok: false; code: string; message: string } {
  if (!isOnlineProgression) {
    return { ok: true };
  }
  if (powerLevel > 144) {
    return {
      ok: false,
      code: 'STW_MODDED_PL_BLOCKED',
      message: `Power Level ${powerLevel} exceeds authentic Online Progression cap (144).`,
    };
  }
  if (perks.length > 6) {
    return {
      ok: false,
      code: 'STW_MODDED_PERK_COUNT_BLOCKED',
      message: `Schematic has ${perks.length} perk slots; Online Progression permits at most 5 normal perks + 1 core 6th perk.`,
    };
  }
  const elemCount = perks.filter((p) => isElementalPerk(p)).length;
  if (elemCount > 1) {
    return {
      ok: false,
      code: 'STW_DOUBLE_ELEMENT_BLOCKED',
      message: 'Double/multi-element schematics are restricted to Offline / Sandbox profiles.',
    };
  }
  if (perks.some((p) => isLegacyPreRecombobulatorPerk(p))) {
    return {
      ok: false,
      code: 'STW_LEGACY_PERK_BLOCKED',
      message: 'Legacy pre-Recombobulator perk layouts are restricted to Offline / Sandbox profiles.',
    };
  }
  const counts = new Map<string, number>();
  for (const perk of perks) {
    const key = perk.trim().toLowerCase();
    const next = (counts.get(key) || 0) + 1;
    counts.set(key, next);
    if (next >= 6) {
      return {
        ok: false,
        code: 'STW_MODDED_6X_PERK_BLOCKED',
        message: 'Hacked 6x stacked perks are blocked in Online Progression.',
      };
    }
  }
  return { ok: true };
}

export const STW_EXCLUSIVES_CATALOG: StwExclusiveItem[] = [
  // Founder Weapons
  {
    templateId: 'Schematic:SID_Assault_Auto_Founders_SR_Ore_T05',
    weaponId: 'WID_Assault_Auto_Founders_SR_Ore_T05',
    name: 'Nocturno',
    category: 'founders',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Ultimate Upgrade Pack',
    isSchematic: true,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'STW.Founder.Ultimate', 'Assault'],
    defaultPerks: [
      'Aid_Att_CriticalChance_T05',
      'Aid_Att_Element_Energy_T05',
      'Aid_Att_CriticalDamage_T05',
      'Aid_Att_CriticalDamage_T05',
      'Aid_Att_ReloadSpeed_T05',
      'Aid_Core_Nocturno_MarkTargetExplosion_T05',
    ],
    vfxProfile: 'FoundersNocturnoVFX',
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Icon-Weapons-SK-SCAR-Rameriez.png',
  },
  {
    templateId: 'Schematic:SID_Assault_FoundersDrumroll_R_Ore_T05',
    weaponId: 'WID_Assault_LMG_Founders_SR_Ore_T05',
    name: "Founder's Drumroll",
    category: 'founders',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Limited / Ultimate Edition (Soldier Pack)',
    isSchematic: true,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'STW.Founder.Limited', 'Soldier', 'Assault'],
    defaultPerks: ['Aid_Att_CriticalChance_T05', 'Aid_Att_Element_Energy_T05', 'Aid_Att_MagazineSize_T05', 'Aid_Att_CriticalDamage_T05', 'Aid_Att_Damage_T05', 'Aid_Att_Conditional_Affliction_T05'],
    vfxProfile: 'FoundersDrumrollVFX',
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Icon-Weapons-SK-Drum-Assault-Rifle.png',
  },
  {
    templateId: 'Schematic:SID_Shotgun_FoundersDeconstructor_R_Ore_T05',
    weaponId: 'WID_Shotgun_Founders_SR_Ore_T05',
    name: "Founder's Deconstructor",
    category: 'founders',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Limited / Ultimate Edition (Constructor Pack)',
    isSchematic: true,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'STW.Founder.Limited', 'Constructor', 'Shotgun'],
    defaultPerks: ['Aid_Att_CriticalChance_T05', 'Aid_Att_Element_Energy_T05', 'Aid_Att_CriticalDamage_T05', 'Aid_Att_ReloadSpeed_T05', 'Aid_Att_Damage_T05', 'Aid_Att_Conditional_Snare_T05'],
    vfxProfile: 'FoundersDeconstructorVFX',
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Icon-Weapons-SK-constructor-pump-shotgun.png',
  },
  {
    templateId: 'Schematic:SID_Pistol_FoundersQuickshot_R_Ore_T05',
    weaponId: 'WID_Pistol_AutoHeavy_Founders_SR_Ore_T05',
    name: "Founder's Quickshot",
    category: 'founders',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Limited / Ultimate Edition (Outlander Pack)',
    isSchematic: true,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'STW.Founder.Limited', 'Outlander', 'Pistol'],
    defaultPerks: ['Aid_Att_CriticalChance_T05', 'Aid_Att_Element_Energy_T05', 'Aid_Att_CriticalDamage_T05', 'Aid_Att_FireRate_T05', 'Aid_Att_ReloadSpeed_T05', 'Aid_Att_Conditional_Affliction_T05'],
    vfxProfile: 'FoundersQuickshotVFX',
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Icon-Weapons-SK-Machine-Pistol.png',
  },
  {
    templateId: 'Schematic:SID_Sword_FoundersBlazingMasamune_R_Ore_T05',
    weaponId: 'WID_Edged_Sword_Founders_SR_Ore_T05',
    name: "Founder's Blazing Masamune",
    category: 'founders',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Limited / Ultimate Edition (Ninja Pack)',
    isSchematic: true,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'STW.Founder.Limited', 'Ninja', 'Sword'],
    defaultPerks: ['Aid_Att_Melee_AttackSpeed_T05', 'Aid_Att_Element_Fire_T05', 'Aid_Att_Melee_AttackSpeed_T05', 'Aid_Att_Melee_AttackSpeed_T05', 'Aid_Att_Melee_Damage_T05', 'Aid_Core_Masamune_SixthHitExplosion_T05'],
    vfxProfile: 'FoundersBlazingMasamuneVFX',
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Icon-Weapons-SK-ninja-sword-katana-01.png',
  },
  {
    templateId: 'Schematic:SID_Pistol_FoundersRevolt_R_Ore_T05',
    weaponId: 'WID_Pistol_SemiAuto_Founders_R_Ore_T04',
    name: "Founder's Revolt",
    category: 'founders',
    targetProfile: 'campaign',
    rarity: 'epic',
    editionOrSource: "Deluxe Founder's Pack",
    isSchematic: true,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'STW.Founder.Deluxe', 'Pistol'],
    defaultPerks: ['Aid_Att_CriticalChance_T05', 'Aid_Att_Element_Energy_T05', 'Aid_Att_CriticalDamage_T05', 'Aid_Att_MagazineSize_T05', 'Aid_Att_ReloadSpeed_T05', 'Aid_Core_Revolt_BulletChain_T04'],
    vfxProfile: 'FoundersRevoltChainVFX',
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Icon-Weapons-SK-Double-D.png',
  },
  // 14 Standard/Deluxe Llama Founder Weapons
  ...[
    ['SID_Pistol_HandCannon_Founders_R_Ore_T04', 'WID_Pistol_HandCannon_Founders_R_Ore_T04', "Founder's Lawbringer", 'T-Icon-Weapons-SK-Magnum'],
    ['SID_Sniper_BoltAction_Founders_R_Ore_T04', 'WID_Sniper_BoltAction_Founders_R_Ore_T04', "Founder's Wasp", 'T-Icon-Weapons-Hunting-Rifle-01'],
    ['SID_Pistol_Auto_Founders_R_Ore_T04', 'WID_Pistol_Auto_Founders_R_Ore_T04', "Founder's Vendetta", 'T-Icon-Weapons-SK-Jackalope'],
    ['SID_Sniper_Auto_Founders_R_Ore_T04', 'WID_Sniper_Auto_Founders_R_Ore_T04', "Founder's Exterminator", 'T-Icon-Weapons-SK-Sniper-Exterminator'],
    ['SID_Assault_SemiAuto_Founders_R_Ore_T04', 'WID_Assault_SemiAuto_Founders_R_Ore_T04', "Founder's Raptor", 'T-Icon-Weapons-Assault-01'],
    ['SID_Shotgun_Auto_Founders_R_Ore_T04', 'WID_Shotgun_Auto_Founders_R_Ore_T04', "Founder's Bearcat", 'T-Icon-Weapons-SK-AutoShotGun'],
    ['SID_Edged_Axe_Founders_R_Ore_T04', 'WID_Edged_Axe_Founders_R_Ore_T04', "Founder's Nightcleave", 'T-Icon-Weapons-SK-MilitaryMachete-MilitaryMachete'],
    ['SID_Edged_Sword_Heavy_Founders_R_Ore_T04', 'WID_Edged_Sword_Heavy_Founders_R_Ore_T04', "Founder's Greatsword", 'T-Icon-Weapons-SK-Sword-03'],
    ['SID_Edged_Axe_Heavy_Founders_R_Ore_T04', 'WID_Edged_Axe_Heavy_Founders_R_Ore_T04', "Founder's Skullcleave", 'T-Icon-Weapons-SK-MilitaryHandAxe'],
    ['SID_Blunt_Hammer_Founders_R_Ore_T04', 'WID_Blunt_Hammer_Founders_R_Ore_T04', "Founder's Warhammer", 'T-Icon-Weapons-SK-MilitaryWarHammer'],
    ['SID_Edged_Scythe_Founders_R_Ore_T04', 'WID_Edged_Scythe_Founders_R_Ore_T04', "Founder's Thresher", 'T-Icon-Weapons-SK-Scythe'],
    ['SID_Sniper_NoScope_Founders_R_Ore_T04', 'WID_Sniper_NoScope_Founders_R_Ore_T04', "Founder's One Shot", 'T-Icon-Weapons-SK-Bolt-Rifle-With-Scope'],
    ['SID_Pistol_Revolver_Founders_R_Ore_T04', 'WID_Pistol_Revolver_Founders_R_Ore_T04', "Founder's Judge", 'T-Icon-Weapons-SK-Magnum'],
    ['SID_Pistol_Auto_Fast_Founders_R_Ore_T04', 'WID_Pistol_Auto_Fast_Founders_R_Ore_T04', "Founder's Viper", 'T-Icon-Weapons-SK-TMP'],
  ].map(([sid, wid, name, icon]) => ({
    templateId: `Schematic:${sid}`,
    weaponId: wid,
    name,
    category: 'founders' as StwExclusiveCategory,
    targetProfile: 'campaign' as const,
    rarity: 'epic' as const,
    editionOrSource: "Founder's Llama",
    isSchematic: true,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'STW.Founder.Llama'],
    defaultPerks: ['Aid_Att_Damage_T04', 'Aid_Att_Element_Energy_T04'],
    pngUrl: `https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/${icon}.png`,
  })),
  // 8 Founder Exclusive Heroes + 2 Defenders
  {
    templateId: 'Hero:HID_Commando_011_Founders_F_SR_T05',
    name: 'Rescue Trooper Ramirez (Founder)',
    category: 'founders',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Limited / Ultimate Edition (Soldier Pack)',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'STW.Founder.Limited', 'Hero', 'Soldier'],
    defaultPerks: [],
    vfxProfile: 'FoundersSoldierHeroFX',
    pngUrl: 'https://fortnite-api.com/images/cosmetics/br/cid_096_athena_commando_f_founder/icon.png',
  },
  {
    templateId: 'Hero:HID_Commando_012_Founders_M_SR_T05',
    name: 'Special Forces Jonesy (Founder)',
    category: 'founders',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Limited / Ultimate Edition (Soldier Pack)',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'STW.Founder.Limited', 'Hero', 'Soldier'],
    defaultPerks: [],
    vfxProfile: 'FoundersSoldierHeroFX',
    pngUrl: 'https://fortnite-api.com/images/cosmetics/br/cid_095_athena_commando_m_founder/icon.png',
  },
  {
    templateId: 'Hero:HID_Constructor_011_Founders_F_SR_T05',
    name: 'Power B.A.S.E. Penny (Founder)',
    category: 'founders',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Limited / Ultimate Edition (Constructor Pack)',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'STW.Founder.Limited', 'Hero', 'Constructor'],
    defaultPerks: [],
    vfxProfile: 'FoundersConstructorHeroFX',
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Constructor-HID-Constructor-008-Founders-SR-T01.png',
  },
  {
    templateId: 'Hero:HID_Constructor_012_Founders_M_SR_T05',
    name: 'Power B.A.S.E. Knox (Founder)',
    category: 'founders',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Limited / Ultimate Edition (Constructor Pack)',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'STW.Founder.Limited', 'Hero', 'Constructor'],
    defaultPerks: [],
    vfxProfile: 'FoundersConstructorHeroFX',
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Constructor-HID-Constructor-008-SR-T01.png',
  },
  {
    templateId: 'Hero:HID_Ninja_011_Founders_F_SR_T05',
    name: 'Assassin Sarah (Founder)',
    category: 'founders',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Limited / Ultimate Edition (Ninja Pack)',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'STW.Founder.Limited', 'Hero', 'Ninja'],
    defaultPerks: [],
    vfxProfile: 'FoundersNinjaHeroFX',
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Ninja-HID-Ninja-SlashBreath-Founders-SR-T01.png',
  },
  {
    templateId: 'Hero:HID_Ninja_012_Founders_M_SR_T05',
    name: 'Lotus Assassin Ken (Founder)',
    category: 'founders',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Limited / Ultimate Edition (Ninja Pack)',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'STW.Founder.Limited', 'Hero', 'Ninja'],
    defaultPerks: [],
    vfxProfile: 'FoundersNinjaHeroFX',
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Ninja-HID-Ninja-StarsAssassin-Founders-SR-T01.png',
  },
  {
    templateId: 'Hero:HID_Outlander_011_Founders_F_SR_T05',
    name: 'Recon Scout Jess (Founder)',
    category: 'founders',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Limited / Ultimate Edition (Outlander Pack)',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'STW.Founder.Limited', 'Hero', 'Outlander'],
    defaultPerks: [],
    vfxProfile: 'FoundersOutlanderHeroFX',
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Outlander-HID-Outlander-009-Founders-SR-T01.png',
  },
  {
    templateId: 'Hero:HID_Outlander_012_Founders_M_SR_T05',
    name: 'Recon Scout A.C. (Founder)',
    category: 'founders',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Limited / Ultimate Edition (Outlander Pack)',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'STW.Founder.Limited', 'Hero', 'Outlander'],
    defaultPerks: [],
    vfxProfile: 'FoundersOutlanderHeroFX',
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Outlander-HID-Outlander-008-Founders-SR-T01.png',
  },
  {
    templateId: 'Defender:DID_Founder_Pistol_F_VR_T04',
    name: "Jill (Founder's Pistol Defender)",
    category: 'founders',
    targetProfile: 'campaign',
    rarity: 'epic',
    editionOrSource: 'Super Deluxe / Limited / Ultimate Pack',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'STW.Founder.SuperDeluxe', 'Defender'],
    defaultPerks: [],
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Defenders-Defenders-Founders-F.png',
  },
  {
    templateId: 'Defender:DID_Founder_Shotgun_M_SR_T05',
    name: "Idris (Founder's Defender)",
    category: 'founders',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Super Deluxe / Limited / Ultimate Pack',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'STW.Founder.SuperDeluxe', 'Defender'],
    defaultPerks: [],
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Defenders-Defenders-Founders-M.png',
  },
  // Cross-mode BR grants
  {
    templateId: 'AthenaCharacter:CID_096_Athena_Commando_F_Founder',
    name: 'Rose Team Leader',
    category: 'cross_mode_br',
    targetProfile: 'athena',
    rarity: 'legendary',
    editionOrSource: "STW Founder's Pack Cross-Mode BR",
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'Cosmetic.BR'],
    defaultPerks: [],
    pngUrl: 'https://fortnite-api.com/images/cosmetics/br/cid_096_athena_commando_f_founder/icon.png',
  },
  {
    templateId: 'AthenaCharacter:CID_095_Athena_Commando_M_Founder',
    name: 'Warpaint',
    category: 'cross_mode_br',
    targetProfile: 'athena',
    rarity: 'legendary',
    editionOrSource: "STW Founder's Pack Cross-Mode BR",
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'Cosmetic.BR'],
    defaultPerks: [],
    pngUrl: 'https://fortnite-api.com/images/cosmetics/br/cid_095_athena_commando_m_founder/icon.png',
  },
  {
    templateId: 'AthenaBackpack:BID_033_FounderFemale',
    name: 'Skirmish',
    category: 'cross_mode_br',
    targetProfile: 'athena',
    rarity: 'legendary',
    editionOrSource: "STW Founder's Pack Cross-Mode BR",
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'Cosmetic.BR'],
    defaultPerks: [],
    pngUrl: 'https://fortnite-api.com/images/cosmetics/br/bid_033_founderfemale/icon.png',
  },
  {
    templateId: 'AthenaBackpack:BID_032_FounderMale',
    name: 'Pursuit',
    category: 'cross_mode_br',
    targetProfile: 'athena',
    rarity: 'legendary',
    editionOrSource: "STW Founder's Pack Cross-Mode BR",
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'Cosmetic.BR'],
    defaultPerks: [],
    pngUrl: 'https://fortnite-api.com/images/cosmetics/br/bid_032_foundermale/icon.png',
  },
  {
    templateId: 'AthenaGlider:Umbrella_Founders',
    name: "Founder's Umbrella",
    category: 'cross_mode_br',
    targetProfile: 'athena',
    rarity: 'rare',
    editionOrSource: "STW Founder's Pack Victory Umbrella",
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'Cosmetic.BR'],
    defaultPerks: [],
    pngUrl: 'https://fortnite.gg/img/items/1324/icon.png',
  },
  {
    templateId: 'AthenaGlider:FounderGlider',
    name: "Founder's Glider",
    category: 'cross_mode_br',
    targetProfile: 'athena',
    rarity: 'rare',
    editionOrSource: "STW Founder's Pack Glider",
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'Cosmetic.BR'],
    defaultPerks: [],
    pngUrl: 'https://fortnite.gg/img/items/1323/icon.png',
  },
  {
    templateId: 'AthenaDance:EID_RideThePony_Athena',
    name: 'Ride the Pony',
    category: 'cross_mode_br',
    targetProfile: 'athena',
    rarity: 'rare',
    editionOrSource: "STW Founder's Pack Legacy Emote",
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'Cosmetic.BR'],
    defaultPerks: [],
    pngUrl: 'https://fortnite-api.com/images/cosmetics/br/eid_ridethepony_athena/icon.png',
  },
  {
    templateId: 'AthenaDance:EID_RideThePonyTwo',
    name: 'Pony Up',
    category: 'cross_mode_br',
    targetProfile: 'athena',
    rarity: 'rare',
    editionOrSource: "STW Founder's Traversal Upgrade Emote",
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'Cosmetic.BR'],
    defaultPerks: [],
    pngUrl: 'https://fortnite-api.com/images/cosmetics/br/eid_ridetheponytwo/icon.png',
  },
  {
    templateId: 'HomebaseBannerIcon:FoundersBannerStandard',
    name: "Founder's Banner (Standard)",
    category: 'cross_mode_br',
    targetProfile: 'common_core',
    rarity: 'uncommon',
    editionOrSource: "Standard Founder's Pack Banner",
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'Banner'],
    defaultPerks: [],
    pngUrl: 'https://fortnite.gg/img/items/7154/icon.png',
  },
  {
    templateId: 'HomebaseBannerIcon:FoundersBannerDeluxe',
    name: "Founder's Banner (Deluxe)",
    category: 'cross_mode_br',
    targetProfile: 'common_core',
    rarity: 'rare',
    editionOrSource: "Deluxe Founder's Pack Banner",
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'Banner'],
    defaultPerks: [],
    pngUrl: 'https://fortnite.gg/img/items/7158/icon.png',
  },
  {
    templateId: 'HomebaseBannerIcon:FoundersBannerSuperDeluxe',
    name: "Founder's Banner (Super Deluxe)",
    category: 'cross_mode_br',
    targetProfile: 'common_core',
    rarity: 'epic',
    editionOrSource: "Super Deluxe Founder's Pack Banner",
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'Banner'],
    defaultPerks: [],
    pngUrl: 'https://fortnite.gg/img/items/7164/icon.png',
  },
  {
    templateId: 'HomebaseBannerIcon:FoundersBannerLimited',
    name: "Founder's Banner (Limited)",
    category: 'cross_mode_br',
    targetProfile: 'common_core',
    rarity: 'legendary',
    editionOrSource: "Limited Founder's Pack Banner",
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'Banner'],
    defaultPerks: [],
    pngUrl: 'https://fortnite.gg/img/items/7169/icon.png',
  },
  {
    templateId: 'HomebaseBannerIcon:FoundersBannerUltimate',
    name: "Founder's Banner (Ultimate)",
    category: 'cross_mode_br',
    targetProfile: 'common_core',
    rarity: 'mythic',
    editionOrSource: "Ultimate Founder's Pack Banner",
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'Banner'],
    defaultPerks: [],
    pngUrl: 'https://fortnite.gg/img/items/7174/icon.png',
  },
  {
    templateId: 'HomebaseBannerColor:DefaultColor22',
    name: 'Founder Gold Banner Color',
    category: 'cross_mode_br',
    targetProfile: 'common_core',
    rarity: 'legendary',
    editionOrSource: "STW Founder's Pack Banner Color",
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Founder', 'BannerColor'],
    defaultPerks: [],
    pngUrl: 'https://fortnite.gg/img/items/7175/icon.png',
  },
  // Platform & Promotional Exclusives (PS+, Xbox, Twitch Prime, NVIDIA, Paragon, Battle Breakers)
  {
    templateId: 'Hero:HID_Ninja_PSPlus_BlueStreakKen_SR_T05',
    name: 'Blue Streak Ken',
    category: 'platform_promo',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'PlayStation Exclusive',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Platform.PS', 'Hero', 'Ninja'],
    defaultPerks: [],
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Ninja-HID-Ninja-Sony-R-T01.png',
  },
  {
    templateId: 'Hero:HID_Commando_PSPlus_Spitfire_SR_T05',
    name: 'Commando Spitfire (PS+ Exclusive)',
    category: 'platform_promo',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'PlayStation Exclusive',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Platform.PS', 'Hero', 'Soldier'],
    defaultPerks: [],
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Soldier-HID-Commando-GCGrenade-SR-T01.png',
  },
  {
    templateId: 'Hero:HID_Constructor_PSPlus_GuardianPenny_SR_T05',
    name: 'Guardian Penny',
    category: 'platform_promo',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'PlayStation Exclusive',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Platform.PS', 'Hero', 'Constructor'],
    defaultPerks: [],
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Constructor-HID-Constructor-Sony-R-T01.png',
  },
  {
    templateId: 'Hero:HID_Outlander_PSPlus_TrailblazerQuinn_SR_T05',
    name: 'Trailblazer Quinn',
    category: 'platform_promo',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'PlayStation Exclusive',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Platform.PS', 'Hero', 'Outlander'],
    defaultPerks: [],
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Outlander-HID-Outlander-SphereFragment-SR-T01.png',
  },
  {
    templateId: 'Hero:HID_Commando_Xbox_Renegade_SR_T05',
    name: 'Commando Renegade (Xbox Exclusive)',
    category: 'platform_promo',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Xbox Exclusive',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Platform.Xbox', 'Hero', 'Soldier'],
    defaultPerks: [],
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Soldier-HID-Commando-XBOX-R-T01.png',
  },
  {
    templateId: 'Hero:HID_Constructor_Xbox_GuardianBull_SR_T05',
    name: 'Guardian Bull',
    category: 'platform_promo',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Xbox Exclusive',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Platform.Xbox', 'Hero', 'Constructor'],
    defaultPerks: [],
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Constructor-HID-Constructor-010-SR-T01.png',
  },
  {
    templateId: 'Hero:HID_Ninja_Xbox_JadeAssassinSarah_SR_T05',
    name: 'Jade Assassin Sarah',
    category: 'platform_promo',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Xbox Exclusive',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Platform.Xbox', 'Hero', 'Ninja'],
    defaultPerks: [],
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Ninja-HID-Ninja-XBOX-R-T01.png',
  },
  {
    templateId: 'Hero:HID_Outlander_Xbox_TrailblazerJess_SR_T05',
    name: 'Trailblazer Jess',
    category: 'platform_promo',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Xbox Exclusive',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Platform.Xbox', 'Hero', 'Outlander'],
    defaultPerks: [],
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Outlander-HID-Outlander-XBOX-R-T01.png',
  },
  {
    templateId: 'Hero:HID_Commando_Twitch_Havoc_SR_T05',
    name: 'Havoc',
    category: 'platform_promo',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Twitch Prime Pack #1',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Promo.TwitchPrime', 'Hero', 'Soldier'],
    defaultPerks: [],
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Soldier-HID-089-Athena-Commando-M-RetroGrey.png',
  },
  {
    templateId: 'Hero:HID_Commando_Twitch_SubCommandoJonesy_SR_T05',
    name: 'Sub Commando Jonesy',
    category: 'platform_promo',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Twitch Prime Pack #1',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Promo.TwitchPrime', 'Hero', 'Soldier'],
    defaultPerks: [],
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Soldier-HID-085-Athena-Commando-M-Twitch.png',
  },
  {
    templateId: 'Hero:HID_Commando_Twitch_RescueTrooperHavoc_SR_T05',
    name: 'Rescue Trooper Havoc',
    category: 'platform_promo',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Twitch Prime Pack',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Promo.TwitchPrime', 'Hero', 'Soldier'],
    defaultPerks: [],
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Soldier-HID-089-Athena-Commando-M-RetroGrey.png',
  },
  {
    templateId: 'HomebaseBannerIcon:TwitchPrimeSTWQuest',
    name: 'Twitch Prime Quest Banner',
    category: 'platform_promo',
    targetProfile: 'common_core',
    rarity: 'rare',
    editionOrSource: 'Twitch Quest Promotional Banner',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Promo.TwitchPrime', 'Banner'],
    defaultPerks: [],
    pngUrl: 'https://fortnite.gg/img/items/6890/icon.png',
  },
  {
    templateId: 'HomebaseBannerIcon:ParagonCollectorBanner',
    name: 'Paragon Promotional Banner',
    category: 'platform_promo',
    targetProfile: 'common_core',
    rarity: 'epic',
    editionOrSource: 'PC / Paragon Promotional',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Promo.Paragon', 'Banner'],
    defaultPerks: [],
    pngUrl: 'https://fortnite.gg/img/items/6892/icon.png',
  },
  {
    templateId: 'HomebaseBannerIcon:GeForceStormMasterBanner',
    name: 'Storm Master / NVIDIA GeForce Promotional Banner',
    category: 'platform_promo',
    targetProfile: 'common_core',
    rarity: 'epic',
    editionOrSource: 'NVIDIA GeForce GTX / Storm Master Pack',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Promo.Nvidia', 'Banner'],
    defaultPerks: [],
    pngUrl: 'https://fortnite.gg/img/items/6893/icon.png',
  },
  {
    templateId: 'Schematic:SID_Assault_StormMaster_R_Ore_T04',
    weaponId: 'WID_Assault_StormMaster_R_Ore_T04',
    name: 'Storm Master Weapon Pack Schematic',
    category: 'platform_promo',
    targetProfile: 'campaign',
    rarity: 'epic',
    editionOrSource: 'Storm Master Weapon Pack (Retail Promo)',
    isSchematic: true,
    hasRetailRelease: true,
    tags: ['STW.Promo.StormMaster', 'Assault'],
    defaultPerks: ['Aid_Att_Damage_T04', 'Aid_Att_Element_Energy_T04'],
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Icon-Weapons-SK-SCAR.png',
  },
  {
    templateId: 'Hero:HID_Ninja_BattleBreakers_Razor_SR_T05',
    name: 'Razor',
    category: 'platform_promo',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Battle Breakers Crossover',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Promo.BattleBreakers', 'Hero', 'Ninja'],
    defaultPerks: [],
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Ninja-HID-Ninja-028-Razor-SR-T01.png',
  },
  {
    templateId: 'Hero:HID_Outlander_BattleBreakers_Kurohomura_SR_T05',
    name: 'Kurohomura',
    category: 'platform_promo',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Battle Breakers Crossover',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Promo.BattleBreakers', 'Hero', 'Outlander'],
    defaultPerks: [],
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Soldier-HID-544-Athena-Commando-M-Kurohomura.png',
  },
  {
    templateId: 'HomebaseBannerIcon:BattleBreakersArcadeBanner',
    name: 'Battle Breakers Arcade Cabinet Banner',
    category: 'platform_promo',
    targetProfile: 'common_core',
    rarity: 'epic',
    editionOrSource: 'Battle Breakers Arcade Cabinet Quest Reward',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Promo.BattleBreakers', 'Banner'],
    defaultPerks: [],
    pngUrl: 'https://fortnite.gg/img/items/3325/icon.png',
  },
  // Starter Packs (Heroes + Weapon/Trap Schematics)
  {
    templateId: 'Hero:HID_Outlander_Starter_MetalTeamLeader_SR_T05',
    name: 'Metal Team Leader',
    category: 'starter_packs',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Metal Team Leader Pack',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.StarterPack', 'Hero'],
    defaultPerks: [],
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Outlander-HID-Outlander-037-Fuzzy-Bear-Teddy-SR-T01.png',
  },
  {
    templateId: 'Schematic:SID_Assault_PapaBear_SR_Ore_T05',
    weaponId: 'WID_Assault_PapaBear_SR_Ore_T05',
    name: 'Papa Bear (SMG)',
    category: 'starter_packs',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Metal Team Leader Pack',
    isSchematic: true,
    hasRetailRelease: true,
    tags: ['STW.StarterPack', 'SMG'],
    defaultPerks: ['Aid_Att_CriticalChance_T05', 'Aid_Att_Element_Energy_T05', 'Aid_Att_CriticalDamage_T05', 'Aid_Att_ReloadSpeed_T05'],
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Icon-Weapons-TEDDYAssaultRifle.png',
  },
  {
    templateId: 'Hero:HID_Constructor_Starter_SamuraiScrapper_SR_T05',
    name: 'Samurai Scrapper',
    category: 'starter_packs',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Samurai Scrapper Pack',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.StarterPack', 'Hero'],
    defaultPerks: [],
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Ninja-HID-Ninja-037-Junk-Samurai-SR-T01.png',
  },
  {
    templateId: 'Schematic:SID_Piercing_Spear_Scrapper_SR_Ore_T05',
    weaponId: 'WID_Piercing_Spear_Scrapper_SR_Ore_T05',
    name: 'Scrapper Spear',
    category: 'starter_packs',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Samurai Scrapper Pack',
    isSchematic: true,
    hasRetailRelease: true,
    tags: ['STW.StarterPack', 'Spear'],
    defaultPerks: ['Aid_Att_Melee_AttackSpeed_T05', 'Aid_Att_Element_Energy_T05'],
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Icon-Weapons-JunkSamuraiSpear.png',
  },
  {
    templateId: 'Hero:HID_Ninja_Starter_Powerhouse_SR_T05',
    name: 'Powerhouse',
    category: 'starter_packs',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Powerhouse Pack',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.StarterPack', 'Hero'],
    defaultPerks: [],
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Soldier-HID-Commando-038-Shock-Wave-SR-T01.png',
  },
  {
    templateId: 'Schematic:SID_Assault_LectroShockRifle_SR_Ore_T05',
    weaponId: 'WID_Assault_LectroShockRifle_SR_Ore_T05',
    name: 'Lectro Shock Rifle',
    category: 'starter_packs',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Powerhouse Pack',
    isSchematic: true,
    hasRetailRelease: true,
    tags: ['STW.StarterPack', 'Assault'],
    defaultPerks: ['Aid_Att_CriticalChance_T05', 'Aid_Att_Element_Energy_T05'],
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Icon-Weapons-ShockWaveAssaultRifle.png',
  },
  {
    templateId: 'Hero:HID_Constructor_Starter_MachinistMina_SR_T05',
    name: 'Machinist Mina',
    category: 'starter_packs',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Machinist Mina Pack',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.StarterPack', 'Hero'],
    defaultPerks: [],
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Constructor-HID-Constructor-034-Mechstructor-SR-T01.png',
  },
  {
    templateId: 'Schematic:TID_Floor_ZapOMax_SR_T05',
    name: 'Zap-O-Max (Ceiling Trap)',
    category: 'starter_packs',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: 'Machinist Mina Pack',
    isSchematic: true,
    hasRetailRelease: true,
    tags: ['STW.StarterPack', 'Trap'],
    defaultPerks: ['Aid_Att_Trap_Damage_T05', 'Aid_Att_Trap_ReloadSpeed_T05'],
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Icon-Weapons-MechstructorTrap.png',
  },
  ...[
    ['Hero:HID_Ninja_Starter_RoboRay_SR_T05', 'Robo-Ray', 'Robo-Ray Pack', 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Soldier-HID-A-046-Athena-Commando-F-AssembleR.png'],
    ['Hero:HID_Constructor_Starter_LokBot_SR_T05', 'Lok-Bot', 'Lok-Bot Pack', 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Soldier-HID-A-102-Athena-Commando-M-AssembleL.png'],
    ['Hero:HID_Outlander_Starter_Lars_SR_T05', 'Lars', 'Lars Pack', 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Soldier-HID-A-186-Athena-Commando-M-Lars.png'],
    ['Hero:HID_Outlander_Starter_RoboKevin_SR_T05', 'Robo-Kevin', 'Robo-Kevin Pack', 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Soldier-HID-A-268-Athena-Commando-M-AssembleK.png'],
    ['Hero:HID_Ninja_Starter_MechaPop_SR_T05', 'Mecha-Pop', 'Mecha-Pop Pack', 'https://fortnite.gg/img/items/6467/icon.png'],
    ['Hero:HID_Outlander_Clip_SR_T05', 'Cassie "Clip" Lipman', 'Homebase Starter', 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Outlander-HID-Outlander-038-Clip.png'],
    ['Hero:HID_Soldier_Starter_Ned_SR_T05', 'Ned (The Eternal Wanderer)', 'Ned the Eternal Pack', 'https://fortnite.gg/img/items/9132/icon.png'],
    ['Hero:HID_Outlander_Starter_UntaskdCourier_SR_T05', "Untask'd Courier", "Untask'd Courier Pack", 'https://fortnite.gg/img/items/10097/icon.png'],
    ['Hero:HID_Outlander_Starter_Vinderman2_SR_T05', 'Vinderman 2.0', 'Vinderman 2.0 Pack', 'https://fortnite.gg/img/items/11446/icon.png'],
    ['Hero:HID_Constructor_Starter_DrVinderbot_SR_T05', 'Dr. Vinderbot', 'Dr. Vinderbot Pack', 'https://fortnite.gg/img/items/11446/icon.png'],
  ].map(([tid, name, src, iconUrl]) => ({
    templateId: tid,
    name,
    category: 'starter_packs' as StwExclusiveCategory,
    targetProfile: 'campaign' as const,
    rarity: 'legendary' as const,
    editionOrSource: src,
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.StarterPack', 'Hero'],
    defaultPerks: [],
    pngUrl: iconUrl,
  })),
  // Storm King Mythics, Birthday Exclusives, Rare Event Schematics
  ...[
    ['Schematic:SID_Assault_StormKingScourge_Mythic_Ore_T05', 'WID_Assault_StormKingScourge_Mythic_Ore_T05', "Storm King's Scourge", 'T-Icon-Weapons-Storm-King-Rifle'],
    ['Schematic:SID_Launcher_StormKingWrath_Mythic_Ore_T05', 'WID_Launcher_StormKingWrath_Mythic_Ore_T05', "Storm King's Wrath", 'T-Icon-Weapons-StormKing-Launcher'],
    ['Schematic:SID_Edged_Sword_StormKingRavager_Mythic_Ore_T05', 'WID_Edged_Sword_StormKingRavager_Mythic_Ore_T05', "Storm King's Ravager", 'T-Icon-Weapons-StormKingSword'],
    ['Schematic:SID_Blunt_Hammer_StormKingFury_Mythic_Ore_T05', 'WID_Blunt_Hammer_StormKingFury_Mythic_Ore_T05', "Storm King's Fury", 'T-Icon-Weapons-StormKingHammer'],
    ['Schematic:SID_Pistol_StormKingOnslaught_Mythic_Ore_T05', 'WID_Pistol_StormKingOnslaught_Mythic_Ore_T05', "Storm King's Onslaught", 'T-Icon-Weapons-StormKingPistol'],
  ].map(([sid, wid, name, icon]) => ({
    templateId: sid,
    weaponId: wid,
    name,
    category: 'event_mythics' as StwExclusiveCategory,
    targetProfile: 'campaign' as const,
    rarity: 'mythic' as const,
    editionOrSource: 'Mythic Storm King (Twine Peaks PL 140)',
    isSchematic: true,
    hasRetailRelease: true,
    tags: ['STW.Mythic', 'STW.MSK'],
    defaultPerks: ['Aid_Att_CriticalChance_T05', 'Aid_Att_Element_Energy_T05', 'Aid_Att_CriticalDamage_T05', 'Aid_Att_CriticalDamage_T05', 'Aid_Att_Damage_T05', 'Aid_Core_StormKing_T05'],
    vfxProfile: 'StormKingMythicVFX',
    pngUrl: `https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/${icon}.png`,
  })),
  {
    templateId: 'Hero:HID_Commando_Birthday_Ramirez_SR_T05',
    name: 'Birthday Brigade Ramirez',
    category: 'event_mythics',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: '1st Birthday Event Quest',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Event.Birthday', 'Hero'],
    defaultPerks: [],
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Soldier-HID-Commando-010-Bday-SR-T01.png',
  },
  {
    templateId: 'Hero:HID_Commando_Birthday_Jonesy_SR_T05',
    name: 'Birthday Brigade Jonesy',
    category: 'event_mythics',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: '2nd Birthday Event Quest',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Event.Birthday', 'Hero'],
    defaultPerks: [],
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Soldier-HID-Commando-GunTough-RS01-SR-T01.png',
  },
  {
    templateId: 'Hero:HID_Constructor_Birthday_Penny_SR_T05',
    name: 'Birthday Brigade Penny',
    category: 'event_mythics',
    targetProfile: 'campaign',
    rarity: 'legendary',
    editionOrSource: '3rd Birthday Event Quest',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Event.Birthday', 'Hero'],
    defaultPerks: [],
    pngUrl: 'https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/T-Constructor-HID-Constructor-035-Birthday-Constructor-SR-T01.png',
  },
  {
    templateId: 'HomebaseBannerIcon:BirthdayCakeSploderCollectible',
    name: 'Cake Sploder Birthday Collectible',
    category: 'event_mythics',
    targetProfile: 'common_core',
    rarity: 'epic',
    editionOrSource: 'Fortnite Birthday Seasonal Event',
    isSchematic: false,
    hasRetailRelease: true,
    tags: ['STW.Event.Birthday', 'Banner'],
    defaultPerks: [],
    pngUrl: 'https://fortnite.gg/img/items/1603/icon.png',
  },
  ...[
    ['Schematic:SID_Launcher_JackOLauncher_SR_Ore_T05', 'WID_Launcher_JackOLauncher_SR_Ore_T05', 'Jack-O-Launcher', 'Fortnitemares Collection Book', 'T-Icon-Weapons-SK-PumpkinLauncher'],
    ['Schematic:SID_Assault_GraveDigger_SR_Ore_T05', 'WID_Assault_GraveDigger_SR_Ore_T05', 'Grave Digger', 'Fortnitemares Event', 'T-Icon-Weapons-SK-MachineGun-Halloween'],
    ['Schematic:SID_Edged_Sword_SpectralBlade_SR_Ore_T05', 'WID_Edged_Sword_SpectralBlade_SR_Ore_T05', 'Spectral Blade', 'Frostnite Event', 'T-Icon-Weapons-Ghost_20Sword'],
    ['Schematic:SID_Assault_PainTrain_SR_Ore_T05', 'WID_Assault_PainTrain_SR_Ore_T05', 'Pain Train', 'Frostnite Event', 'T-Icon-Weapons-SK-Rifle-HolidayTrain-Assault'],
    ['Schematic:SID_Shotgun_Pulsar9000_SR_Ore_T05', 'WID_Shotgun_Pulsar9000_SR_Ore_T05', 'Pulsar 9000', 'Retro Sci-Fi Llama', 'T-Icon-Weapons-RetroSciFiShotgun'],
    ['Schematic:SID_Bow_Xenon_SR_Ore_T05', 'WID_Bow_Xenon_SR_Ore_T05', 'Xenon Bow', 'Neon Expansion Bow', 'T-Icon-Weapons-NeonBow'],
    ['Schematic:SID_Bow_VacuumTube_SR_Ore_T05', 'WID_Bow_VacuumTube_SR_Ore_T05', 'Vacuum Tube Bow', 'Vacuum Tube Event', 'T-Icon-Weapons-VacuumTubeBow'],
  ].map(([sid, wid, name, src, icon]) => ({
    templateId: sid,
    weaponId: wid,
    name,
    category: 'event_mythics' as StwExclusiveCategory,
    targetProfile: 'campaign' as const,
    rarity: 'legendary' as const,
    editionOrSource: src,
    isSchematic: true,
    hasRetailRelease: true,
    tags: ['STW.Event'],
    defaultPerks: ['Aid_Att_CriticalChance_T05', 'Aid_Att_Element_Energy_T05', 'Aid_Att_CriticalDamage_T05', 'Aid_Att_ReloadSpeed_T05'],
    pngUrl: `https://cdn.jsdelivr.net/gh/PegLegFN/PegLegResources@major/GameAssets/ExportedImages/${icon}.png`,
  })),
];

export function listFilteredStwExclusives(category?: StwExclusiveCategory): StwExclusiveItem[] {
  return STW_EXCLUSIVES_CATALOG.filter(
    (item) => !isStwUnreleasedOrDevItem(item) && (!category || item.category === category),
  );
}

export function getItemsForStwBundle(bundleKey: StwBundleId): StwExclusiveItem[] {
  const retail = listFilteredStwExclusives();
  return retail.filter((item) => {
    switch (bundleKey) {
      case 'founders_ultimate':
        return item.category === 'founders' || item.category === 'cross_mode_br';
      case 'founders_limited': {
        const ultimateOnly =
          item.templateId === 'Schematic:SID_Assault_Auto_Founders_SR_Ore_T05' ||
          item.templateId === 'HomebaseBannerIcon:FoundersBannerUltimate';
        return (item.category === 'founders' || item.category === 'cross_mode_br') && !ultimateOnly;
      }
      case 'platform_ps_xbox':
        return item.category === 'platform_promo' && !item.tags.includes('STW.Promo.BattleBreakers');
      case 'starter_packs_all':
        return item.category === 'starter_packs';
      case 'battle_breakers':
        return item.tags.includes('STW.Promo.BattleBreakers');
      case 'birthday_heroes':
        return item.tags.includes('STW.Event.Birthday');
      case 'storm_king_mythics':
        return item.tags.includes('STW.MSK');
    }
  });
}

export function inspectStwExclusiveItem(query: string): StwExclusiveItem | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  return (
    listFilteredStwExclusives().find((item) => {
      const bare = (item.templateId.split(':').pop() || item.templateId).toLowerCase();
      return (
        item.templateId.toLowerCase() === q ||
        bare === q ||
        (item.weaponId && item.weaponId.toLowerCase() === q) ||
        item.name.toLowerCase() === q ||
        item.name.toLowerCase().includes(q)
      );
    }) || null
  );
}

function isAllowedStwPngUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed.startsWith('https://')) return false;
  const lower = trimmed.toLowerCase();
  if (lower.endsWith('.webp') || lower.includes('.webp?') || lower.endsWith('.jpg') || lower.endsWith('.svg')) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    const okHost =
      host === 'fortnite-api.com' ||
      host === 'fortnite.gg' ||
      (host === 'cdn.jsdelivr.net' && parsed.pathname.startsWith('/gh/PegLegFN/PegLegResources/'));
    return okHost && lower.includes('.png');
  } catch {
    return false;
  }
}

function safeCacheSegment(raw: string): string {
  const clean = (raw.split(':').pop() || raw).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return clean || 'item';
}

export async function fetchAndCacheStwPng(
  category: StwExclusiveCategory,
  templateId: string,
  pngUrl: string,
): Promise<Buffer | null> {
  if (!isAllowedStwPngUrl(pngUrl)) return null;
  const dirPath = path.resolve(STW_CACHE_ROOT, safeCacheSegment(category));
  if (!dirPath.startsWith(STW_CACHE_ROOT + path.sep)) return null;
  fs.mkdirSync(dirPath, { recursive: true });
  const filePath = path.join(dirPath, `${safeCacheSegment(templateId)}.png`);

  if (fs.existsSync(filePath)) {
    try {
      const cached = fs.readFileSync(filePath);
      if (cached.length >= 8 && cached.subarray(0, 8).equals(PNG_MAGIC)) {
        return cached;
      }
      fs.unlinkSync(filePath);
    } catch {
      // re-fetch
    }
  }

  try {
    const resp = await fetch(pngUrl, { signal: AbortSignal.timeout(4500) });
    if (!resp.ok) return null;
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('image/png')) return null;
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_MAGIC)) return null;
    fs.writeFileSync(filePath, buf);
    return buf;
  } catch {
    return null;
  }
}

export function grantStwBundleToVault(
  bundleKey: StwBundleId,
  options?: {
    customPerks?: string[];
    powerLevel?: number;
    actor?: string;
    isOnlineProgression?: boolean;
  },
): {
  ok: true;
  bundle: StwBundleId;
  grantedCount: number;
  skippedDuplicates: number;
  items: StwExclusiveItem[];
} {
  const vault = getVault();
  const onlineProg = options?.isOnlineProgression ?? vault.progressionMode === 'progression';
  const items = getItemsForStwBundle(bundleKey);

  if (options?.customPerks) {
    const check = validateStwSchematicPerks(options.customPerks, options.powerLevel ?? 130, onlineProg);
    if (!check.ok) {
      throw new Error(check.message);
    }
  }

  const existingIds = new Set(vault.grantedItems.map((g) => g.templateId.toLowerCase()));
  const newlyAdded: LockerItem[] = [];
  let skippedDuplicates = 0;

  for (const item of items) {
    if (isStwUnreleasedOrDevItem(item)) continue;
    if (existingIds.has(item.templateId.toLowerCase())) {
      skippedDuplicates += 1;
      continue;
    }
    if (item.isSchematic) {
      const perks = options?.customPerks || item.defaultPerks;
      const check = validateStwSchematicPerks(perks, options?.powerLevel ?? 34, onlineProg);
      if (!check.ok) {
        throw new Error(check.message);
      }
    }
    existingIds.add(item.templateId.toLowerCase());
    newlyAdded.push({
      templateId: item.templateId,
      name: item.name,
      category: item.targetProfile === 'athena' ? 'Outfit' : 'Other',
      rarity: item.rarity === 'mythic' ? 'Gaming' : item.rarity === 'legendary' ? 'Legendary' : item.rarity === 'epic' ? 'Epic' : 'Rare',
      seasonAdded: item.editionOrSource,
      grantedAt: new Date().toISOString(),
      iconUrl: item.pngUrl,
    });
  }

  if (newlyAdded.length > 0) {
    updateVault(
      (draft) => {
        draft.grantedItems = [...newlyAdded, ...draft.grantedItems];
      },
      options?.actor || `stw-exclusives:${bundleKey}`,
    );
  }

  return {
    ok: true,
    bundle: bundleKey,
    grantedCount: newlyAdded.length,
    skippedDuplicates,
    items,
  };
}

function escapeXml(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function rarityPalette(rarity: string): { border: string; bg: string; badge: string } {
  switch (rarity) {
    case 'mythic':
      return { border: '#facc15', bg: '#3b2e07', badge: '#eab308' };
    case 'legendary':
      return { border: '#fb923c', bg: '#3d1c08', badge: '#ea580c' };
    case 'epic':
      return { border: '#c084fc', bg: '#2e1065', badge: '#9333ea' };
    case 'rare':
      return { border: '#38bdf8', bg: '#0c2d48', badge: '#0284c7' };
    default:
      return { border: '#4ade80', bg: '#0f2e1d', badge: '#16a34a' };
  }
}

export async function renderStwExclusivesShowcaseCard(opts: {
  title: string;
  subtitle: string;
  items: StwExclusiveItem[];
  maxTiles?: number;
}): Promise<{ buffer: Buffer; filename: string; width: number; height: number }> {
  const maxTiles = opts.maxTiles ?? 24;
  const shown = opts.items.slice(0, maxTiles);
  const cols = Math.min(6, Math.max(1, shown.length));
  const tileW = 196;
  const tileH = 228;
  const gap = 14;
  const pad = 28;
  const headerH = 104;
  const footerH = 44;
  const rows = Math.max(1, Math.ceil(shown.length / cols));
  const width = Math.max(760, pad * 2 + cols * tileW + (cols - 1) * gap);
  const height = headerH + rows * tileH + (rows - 1) * gap + footerH + pad;

  const iconBuffers = await Promise.all(
    shown.map((item) => fetchAndCacheStwPng(item.category, item.templateId, item.pngUrl)),
  );

  const tilesSvg = shown
    .map((item, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = pad + col * (tileW + gap);
      const y = headerH + row * (tileH + gap);
      const pal = rarityPalette(item.rarity);
      const label = item.name.length > 21 ? `${item.name.slice(0, 19)}..` : item.name;
      const sub = item.isSchematic ? 'Tier 1 Copper -> PL 144' : item.editionOrSource.slice(0, 24);
      const kindTag = item.isSchematic ? 'SCHEMATIC' : item.targetProfile === 'athena' ? 'BR GRANT' : 'STW HERO';
      return `
        <g>
          <rect x="${x}" y="${y}" width="${tileW}" height="${tileH}" rx="12" fill="${pal.bg}" stroke="${pal.border}" stroke-width="2.5"/>
          <rect x="${x + 10}" y="${y + 10}" width="${tileW - 20}" height="20" rx="5" fill="${pal.badge}" fill-opacity="0.9"/>
          <text x="${x + tileW / 2}" y="${y + 24}" font-family="DejaVu Sans, Arial, sans-serif" font-size="11" font-weight="700" fill="#0b1120" text-anchor="middle">${escapeXml(kindTag)}</text>
          <text x="${x + tileW / 2}" y="${y + tileH - 30}" font-family="DejaVu Sans, Arial, sans-serif" font-size="13" font-weight="700" fill="#f8fafc" text-anchor="middle">${escapeXml(label)}</text>
          <text x="${x + tileW / 2}" y="${y + tileH - 12}" font-family="DejaVu Sans, Arial, sans-serif" font-size="10" fill="#cbd5e1" text-anchor="middle">${escapeXml(sub)}</text>
        </g>`;
    })
    .join('\n');

  const baseSvg = Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#090d16"/>
          <stop offset="100%" stop-color="#111827"/>
        </linearGradient>
      </defs>
      <rect width="100%" height="100%" fill="url(#bg)"/>
      <rect x="0" y="0" width="${width}" height="6" fill="#f5c542"/>
      <rect x="${pad}" y="22" width="${width - pad * 2}" height="66" rx="10" fill="#0f172a" stroke="#f5c542" stroke-opacity="0.45"/>
      <text x="${pad + 18}" y="50" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" font-weight="800" fill="#f8fafc">${escapeXml(opts.title)}</text>
      <text x="${pad + 18}" y="74" font-family="DejaVu Sans, Arial, sans-serif" font-size="13" fill="#94a3b8">${escapeXml(opts.subtitle)}</text>
      ${tilesSvg}
      <text x="${pad}" y="${height - 16}" font-family="DejaVu Sans, Arial, sans-serif" font-size="12" fill="#94a3b8">Project-RV1 Save the World Verified Exclusives • No DevOnly / Unreleased / .webp Assets (${shown.length}/${opts.items.length} shown)</text>
    </svg>
  `);

  const overlays: OverlayOptions[] = [];
  for (let idx = 0; idx < shown.length; idx += 1) {
    const iconBuf = iconBuffers[idx];
    if (!iconBuf) continue;
    try {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = pad + col * (tileW + gap);
      const y = headerH + row * (tileH + gap);
      const resized = await sharp(iconBuf).resize(124, 124, { fit: 'inside' }).png().toBuffer();
      overlays.push({
        input: resized,
        left: Math.round(x + (tileW - 124) / 2),
        top: y + 40,
      });
    } catch {
      // skip invalid icon
    }
  }

  const buffer = await sharp(baseSvg).composite(overlays).png({ compressionLevel: 9 }).toBuffer();
  return {
    buffer,
    filename: 'projectr_stw_exclusives.png',
    width,
    height,
  };
}

export const ALL_STW_BUNDLES: StwBundleId[] = [
  'founders_ultimate',
  'platform_ps_xbox',
  'starter_packs_all',
  'battle_breakers',
  'birthday_heroes',
  'storm_king_mythics',
];

export const MAX_SURVIVOR_SQUADS = [
  { squadId: 'TrainingTeam', leadTemplateId: 'Worker:Manager_Fortitude_Joel', personality: 'Pragmatic', membersCount: 7, leadLevel: 60 },
  { squadId: 'EMTSquad', leadTemplateId: 'Worker:Manager_Fortitude_Karolina', personality: 'Dreamer', membersCount: 7, leadLevel: 60 },
  { squadId: 'FireTeamAlpha', leadTemplateId: 'Worker:Manager_Offense_Mythic_01', personality: 'Adventurous', membersCount: 7, leadLevel: 60 },
  { squadId: 'CloseAssaultSquad', leadTemplateId: 'Worker:Manager_Offense_Mythic_02', personality: 'Competitive', membersCount: 7, leadLevel: 60 },
  { squadId: 'ScoutingParty', leadTemplateId: 'Worker:Manager_Resistance_Mythic_01', personality: 'Analytical', membersCount: 7, leadLevel: 60 },
  { squadId: 'Gadgeteers', leadTemplateId: 'Worker:Manager_Resistance_Mythic_02', personality: 'Cooperative', membersCount: 7, leadLevel: 60 },
  { squadId: 'CorpsOfEngineering', leadTemplateId: 'Worker:Manager_Tech_Mythic_01', personality: 'Curious', membersCount: 7, leadLevel: 60 },
  { squadId: 'ThinkTank', leadTemplateId: 'Worker:Manager_Tech_Mythic_02', personality: 'Dependable', membersCount: 7, leadLevel: 60 },
];

export function applyStwSandboxMax(options?: {
  includeModdedSandbox?: boolean;
  isOnlineProgression?: boolean;
  actor?: string;
}): {
  ok: true;
  totalGranted: number;
  powerLevel: number;
  squadCount: number;
  slottedSurvivors: number;
  mythicsCount: number;
  moddedSandboxCount: number;
  allItems: StwExclusiveItem[];
} {
  const vault = getVault();
  const onlineProg = options?.isOnlineProgression ?? vault.progressionMode === 'progression';
  const includeModded = Boolean(options?.includeModdedSandbox ?? true);

  if (includeModded && onlineProg) {
    throw new Error(
      'Modded 144+ / Double-Element / Legacy pre-Recombobulator STW weapons are strictly blocked in Online Progression. Switch to Offline / Sandbox mode (unlock_all) to apply sandbox modded weapons.',
    );
  }

  let totalGranted = 0;
  for (const b of ALL_STW_BUNDLES) {
    const res = grantStwBundleToVault(b, {
      isOnlineProgression: onlineProg,
      actor: options?.actor || 'STW-MaxSandbox',
    });
    totalGranted += res.grantedCount;
  }

  // Also ensure any remaining retail event schematics (Grave Digger, Jack-O-Launcher, Spectral Blade, Pain Train, Pulsar 9000, Xenon Bow, Vacuum Tube Bow) are granted
  const existingIds = new Set(getVault().grantedItems.map((g) => g.templateId.toLowerCase()));
  const extraItems: LockerItem[] = [];
  for (const item of listFilteredStwExclusives('event_mythics')) {
    if (existingIds.has(item.templateId.toLowerCase())) continue;
    existingIds.add(item.templateId.toLowerCase());
    extraItems.push({
      templateId: item.templateId,
      name: item.name,
      category: 'Other',
      rarity: item.rarity === 'mythic' ? 'Gaming' : 'Legendary',
      seasonAdded: item.editionOrSource,
      grantedAt: new Date().toISOString(),
      iconUrl: item.pngUrl,
    });
    totalGranted += 1;
  }

  // Offline/Sandbox modded showcase presets (validated through validateStwSchematicPerks(onlineProg=false))
  const moddedSandboxWeapons = includeModded && !onlineProg
    ? [
        {
          templateId: 'Schematic:SID_Assault_Auto_Founders_SR_Ore_T05',
          name: 'Nocturno (Sandbox Double-Element PL 144)',
          powerLevel: 144,
          perks: [
            'Aid_Att_Element_Energy_T05',
            'Aid_Att_Element_Fire_T05',
            'Aid_Att_CriticalChance_T05',
            'Aid_Att_CriticalDamage_T05',
            'Aid_Att_CriticalDamage_T05',
            'Aid_Legacy_PreRecombobulator_CritChance_T05',
          ],
          elementMode: 'Double Element (Fire + Energy)',
          quantity: 10,
        },
        {
          templateId: 'Schematic:SID_Assault_GraveDigger_SR_Ore_T05',
          name: 'Grave Digger (Sandbox Water+Energy Legacy PL 144)',
          powerLevel: 144,
          perks: [
            'Aid_Att_Element_Water_T05',
            'Aid_Att_Element_Energy_T05',
            'Aid_Att_CriticalDamage_T05',
            'Aid_Att_CriticalChance_T05',
            'Aid_Att_Damage_T05',
            'Aid_Legacy_PreRecombobulator_Affliction',
          ],
          elementMode: 'Double Element (Water + Energy)',
          quantity: 10,
        },
        {
          templateId: 'Schematic:SID_Launcher_JackOLauncher_SR_Ore_T05',
          name: 'Jack-O-Launcher (Sandbox Triple-Reload Nature+Fire PL 144)',
          powerLevel: 144,
          perks: [
            'Aid_Att_Element_Fire_T05',
            'Aid_Att_Element_Nature_T05',
            'Aid_Att_ReloadSpeed_T05',
            'Aid_Att_ReloadSpeed_T05',
            'Aid_Att_Damage_T05',
            'Aid_Legacy_PreRecombobulator_Impact',
          ],
          elementMode: 'Double Element (Fire + Nature)',
          quantity: 10,
        },
      ]
    : [];

  for (const w of moddedSandboxWeapons) {
    const chk = validateStwSchematicPerks(w.perks, w.powerLevel, onlineProg);
    if (!chk.ok) throw new Error(chk.message);
  }

  updateVault((v) => {
    v.stwPowerLevel = 145;
    v.stwTwinePeaksUnlocked = true;
    if (extraItems.length > 0) {
      v.grantedItems = [...extraItems, ...v.grantedItems];
    }
    v.stwMaxProfile = {
      founderTier: 'Ultimate',
      powerLevel: 145,
      fortStats: {
        fortitude: 810,
        offense: 810,
        resistance: 810,
        tech: 810,
        total: 3240,
      },
      researchLevel: 120,
      venturesLevel: 50,
      commanderLoadoutHero: 'Hero:HID_Commando_012_Founders_M_SR_T05',
      survivorSquads: MAX_SURVIVOR_SQUADS,
      moddedSandboxWeapons,
      inventoryResources: {
        SunbeamCrystal: 9999,
        BrightcoreOre: 9999,
        EfficientMechanicalParts: 9999,
        OxidizedMineralPowder: 9999,
        CarvedTwine: 9999,
        WeaponSuperchargers: 500,
        HeroSuperchargers: 500,
        SurvivorSuperchargers: 500,
        TrapSuperchargers: 500,
        LegendaryFlux: 50000,
        Gold: 500000,
        PureDropOfRain: 50000,
      },
      updatedAt: new Date().toISOString(),
    };
  }, options?.actor || 'STW-MaxSandbox');

  return {
    ok: true,
    totalGranted,
    powerLevel: 145,
    squadCount: MAX_SURVIVOR_SQUADS.length,
    slottedSurvivors: 64,
    mythicsCount: 5,
    moddedSandboxCount: moddedSandboxWeapons.length,
    allItems: listFilteredStwExclusives(),
  };
}

