import fs from 'node:fs';

export interface LockedVariant {
  channel: string;
  active: string;
  owned: string[];
}

interface CompetitiveVariantDef {
  channel: string;
  active: string;
  owned: string[];
}

interface CompetitiveVariantsFile {
  rankedTemplateIds: string[];
  rankedVariants: Record<string, CompetitiveVariantDef[]>;
  battlePassPermanentLocks: Record<string, CompetitiveVariantDef[]>;
  battlePassPermanentLockTemplateIds?: string[];
  shareTheLoveRemoved: string[];
  shareTheLoveKept: string;
  keptArenaWraps: string[];
  fncsChampionTemplateIds: string[];
  tournamentHoldTemplateIds?: string[];
}

const COMPETITIVE_DATA = JSON.parse(
  fs.readFileSync(new URL('../data/competitive_variants.json', import.meta.url), 'utf8'),
) as CompetitiveVariantsFile;

export const BLACK_RICH_HEX = '0000000000000000000000003F800000';
const BLACK_RICH = `RichColor.${BLACK_RICH_HEX}`;

export const KEPT_STW_BANNERS = new Set(['influencerbanner38', 'otherbanner59']);

export const KEPT_ARENA_WRAP_TEMPLATE_IDS = COMPETITIVE_DATA.keptArenaWraps.slice();
const KEPT_ARENA_WRAPS = new Set(KEPT_ARENA_WRAP_TEMPLATE_IDS.map((id) => bareId(id)));

export const SHARE_THE_LOVE_REMOVED = COMPETITIVE_DATA.shareTheLoveRemoved.slice();
export const SHARE_THE_LOVE_KEPT = COMPETITIVE_DATA.shareTheLoveKept;
const SHARE_THE_LOVE_REMOVED_BARE = new Set(SHARE_THE_LOVE_REMOVED.map((id) => bareId(id)));

export const MODERN_RANKED_BASE_TEMPLATE_IDS = COMPETITIVE_DATA.rankedTemplateIds.slice();
export const FNCS_CHAMPION_TEMPLATE_IDS = COMPETITIVE_DATA.fncsChampionTemplateIds.slice();
export const TOURNAMENT_HOLD_TEMPLATE_IDS = (COMPETITIVE_DATA.tournamentHoldTemplateIds || []).slice();
const TOURNAMENT_HOLD_BARE_IDS = new Set(TOURNAMENT_HOLD_TEMPLATE_IDS.map((id) => bareId(id)));
export const BATTLE_PASS_PERMANENT_LOCK_IDS = Object.keys(
  COMPETITIVE_DATA.battlePassPermanentLocks,
);
export const BATTLE_PASS_PERMANENT_LOCK_TEMPLATE_IDS = (
  COMPETITIVE_DATA.battlePassPermanentLockTemplateIds || BATTLE_PASS_PERMANENT_LOCK_IDS
).slice();
export const FORCED_COMPETITIVE_TEMPLATE_IDS = Array.from(
  new Set([
    ...MODERN_RANKED_BASE_TEMPLATE_IDS,
    ...KEPT_ARENA_WRAP_TEMPLATE_IDS,
    SHARE_THE_LOVE_KEPT,
    ...FNCS_CHAMPION_TEMPLATE_IDS,
    ...BATTLE_PASS_PERMANENT_LOCK_TEMPLATE_IDS,
  ]),
).filter((id) => !TOURNAMENT_HOLD_BARE_IDS.has(bareId(id)));

export const MODERN_RANKED_VARIANTS: Record<string, LockedVariant[]> = {};
for (const [bare, list] of Object.entries(COMPETITIVE_DATA.rankedVariants)) {
  MODERN_RANKED_VARIANTS[bare.toLowerCase()] = list.map(cloneVariant);
}

export const BATTLE_PASS_PERMANENT_LOCKS: Record<string, LockedVariant[]> = {};
for (const [bare, list] of Object.entries(COMPETITIVE_DATA.battlePassPermanentLocks)) {
  BATTLE_PASS_PERMANENT_LOCKS[bare.toLowerCase()] = list.map(cloneVariant);
}

const REMOVED_BARE_IDS = new Set([
  'emoji_s12_ego', // Ghost faction emote (C2S2)
  'emoticon_rivalry2', // Gear Up! (Team Foundation)
]);

function bareId(templateId: string): string {
  const raw = String(templateId || '').trim();
  return (raw.includes(':') ? raw.slice(raw.lastIndexOf(':') + 1) : raw).trim().toLowerCase();
}

function cloneVariant(v: CompetitiveVariantDef | LockedVariant): LockedVariant {
  return { channel: v.channel, active: v.active, owned: [...v.owned] };
}

function lock(channel: string, active: string, owned?: string[]): LockedVariant {
  return { channel, active, owned: owned && owned.length ? owned : [active] };
}

function richBlack(channel: string): LockedVariant {
  return { channel, active: BLACK_RICH, owned: [BLACK_RICH] };
}

function brellaRichBlack(channel: string): LockedVariant {
  // Build-A-Brella colours are token-owned: the bare "RichColor" style unlocks the channel.
  return { channel, active: BLACK_RICH, owned: ['RichColor'] };
}

const MAYA_VARIANTS: LockedVariant[] = [
  lock('Hair', 'Color.016'), // Ponytail
  lock('Emissive', 'Emissive3'), // Ink tattoos
  lock('ClothingColor', 'Color.005'), // Tank top (bare tattooed arms)
  lock('Pattern', 'Color.002'), // Scarf on
  lock('Material', 'Mat24'), // Dark (Full) shirt
  lock('Particle', 'Particle1'), // Black boots
  lock('Parts', 'Stage11'), // Hat - Dark
  lock('JerseyColor', 'Mat16'), // Dark pants
  lock('Mesh', 'Color.010'), // Make up
  lock('Progressive', 'Stage5'), // Black vest
  richBlack('RichColor'), // All-black scarf
];

const BRELLA_VARIANTS: LockedVariant[] = [
  lock('Mesh', 'Stage9'), // Dark canopy
  lock('Progressive', 'Stage17'), // Dark shaft
  lock('Parts', 'Mat8'), // Dark topper
  lock('Material', 'Mat19'), // Dark bottom cap
  brellaRichBlack('RichColor'),
  brellaRichBlack('RichColor2'),
  brellaRichBlack('RichColor3'),
  brellaRichBlack('RichColor4'),
  brellaRichBlack('RichColor5'),
  brellaRichBlack('RichColor6'),
];

const GOLDEN_AGENT_STAGES: Record<string, number> = {
  cid_692_athena_commando_m_henchmantough: 4,
  cid_691_athena_commando_f_tntina: 7,
  cid_693_athena_commando_m_buffcat: 4,
  cid_690_athena_commando_f_photographer: 4,
  cid_694_athena_commando_m_catburglar: 4,
  cid_701_athena_commando_m_bananaagent: 4,
  cid_566_athena_commando_m_crazyeight: 4,
  bid_478_henchmantough: 4,
  bid_437_tntina: 7,
  bid_477_buffcat: 4,
  bid_473_photographer: 4,
  bid_479_catburglar: 4,
};

const SHADOW_LOCKED: Record<string, LockedVariant[]> = {};
const GOLDEN_AGENTS: Record<string, LockedVariant[]> = {};
for (const [id, stageCount] of Object.entries(GOLDEN_AGENT_STAGES)) {
  const stages = Array.from({ length: stageCount }, (_, i) => `Stage${i + 1}`);
  GOLDEN_AGENTS[id] = [
    { channel: 'Progressive', active: stages[stages.length - 1], owned: stages },
  ];
}
SHADOW_LOCKED['pickaxe_id_336_tntinafemale'] = [lock('Mesh', 'Stage3')]; // Shadow
SHADOW_LOCKED['pickaxe_id_364_photographerfemale1h'] = [lock('Particle', 'Particle3')]; // Shadow
for (const id of ['glider_id_197_henchmanmale', 'glider_id_200_photographerfemale', 'glider_id_201_tntinafemale']) {
  SHADOW_LOCKED[id] = [lock('Particle', 'Particle3')]; // Shadow
}

const LOCKED_VARIANTS: Record<string, LockedVariant[]> = {
  cid_695_athena_commando_f_desertopscamo: MAYA_VARIANTS,
  umbrella_buildabrella: BRELLA_VARIANTS,
  ...GOLDEN_AGENTS,
  ...SHADOW_LOCKED,
  // Showdown C7S2: keep Team Ice King, remove Team Foundation path.
  character_briskreign: [lock('Progressive', 'Stage4')], // Exalted Frost Ice King
  character_foundkelp_bolt: [
    {
      channel: 'Progressive',
      active: 'Stage1',
      owned: ['Stage1', 'Stage2', 'Stage4', 'Stage5', 'Stage6', 'Stage7'],
    },
  ],
  // Modern cumulative Ranked rewards and permanent Chapter 2/3 Battle Pass styles.
  ...MODERN_RANKED_VARIANTS,
  ...BATTLE_PASS_PERMANENT_LOCKS,
};

export function isModernRankedBaseTemplate(templateId: string): boolean {
  const bare = bareId(templateId);
  return MODERN_RANKED_BASE_TEMPLATE_IDS.some((id) => bareId(id) === bare);
}

export function isTournamentHeldTemplate(templateId: string): boolean {
  const bare = bareId(templateId);
  return Boolean(bare) && TOURNAMENT_HOLD_BARE_IDS.has(bare);
}

export function isExclusivityRemovedTemplate(templateId: string): boolean {
  const bare = bareId(templateId);
  if (!bare) return false;
  if (TOURNAMENT_HOLD_BARE_IDS.has(bare)) return true;
  if (REMOVED_BARE_IDS.has(bare)) return true;
  if (SHARE_THE_LOVE_REMOVED_BARE.has(bare)) return true;
  if (/^spid_08[5-8]_sharethelove/i.test(bare)) return true;
  if (/^wrap_(?:\d+_)?comp/i.test(bare) && !KEPT_ARENA_WRAPS.has(bare)) return true;
  if (/^influencerbanner\d+$/.test(bare)) return !KEPT_STW_BANNERS.has(bare);
  return false;
}

/**
 * Returns locked variants for a template. An empty array means the item is
 * allowed but must stay on its default style (for ranked/cup items that have
 * no Unreal edit style). `null` means no exclusivity lock applies.
 */
export function getExclusivityLockedVariants(templateId: string): LockedVariant[] | null {
  const bare = bareId(templateId);
  if (!bare) return null;
  const direct = LOCKED_VARIANTS[bare];
  if (direct) return direct.map(cloneVariant);
  if (bare.includes('ranked')) return [];
  return null;
}

export function applyExclusivityToVariants(
  templateId: string,
  variants: LockedVariant[],
): LockedVariant[] {
  const locked = getExclusivityLockedVariants(templateId);
  return locked ? locked : variants;
}

export function getBattlePassPermanentLock(templateId: string): LockedVariant[] | null {
  const bare = bareId(templateId);
  const found = BATTLE_PASS_PERMANENT_LOCKS[bare];
  return found ? found.map(cloneVariant) : null;
}
