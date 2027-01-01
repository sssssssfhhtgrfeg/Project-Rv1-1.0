export interface LockedVariant {
  channel: string;
  active: string;
  owned: string[];
}

export const BLACK_RICH_HEX = '0000000000000000000000003F800000';
const BLACK_RICH = `RichColor.${BLACK_RICH_HEX}`;

export const KEPT_STW_BANNERS = new Set(['influencerbanner38', 'otherbanner59']);

const KEPT_ARENA_WRAPS = new Set([
  'wrap_489_comp20c',
  'wrap_521_comp21f',
  'wrap_comp22f',
  'wrap_comp23f',
]);

const REMOVED_BARE_IDS = new Set([
  'emoji_s12_ego', // Ghost faction emote (C2S2)
  'emoticon_rivalry2', // Gear Up! (Team Foundation)
]);

function bareId(templateId: string): string {
  const raw = String(templateId || '').trim();
  return (raw.includes(':') ? raw.slice(raw.lastIndexOf(':') + 1) : raw).trim().toLowerCase();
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

const SHADOW_AGENTS = [
  'cid_692_athena_commando_m_henchmantough',
  'cid_691_athena_commando_f_tntina',
  'cid_693_athena_commando_m_buffcat',
  'cid_690_athena_commando_f_photographer',
  'cid_694_athena_commando_m_catburglar',
];

const SHADOW_BACKPACKS = [
  'bid_478_henchmantough',
  'bid_437_tntina',
  'bid_477_buffcat',
  'bid_473_photographer',
  'bid_479_catburglar',
];

const SHADOW_LOCKED: Record<string, LockedVariant[]> = {};
for (const id of [...SHADOW_AGENTS, ...SHADOW_BACKPACKS]) {
  SHADOW_LOCKED[id] = [lock('Progressive', 'Stage3')]; // Shadow only
}
SHADOW_LOCKED['pickaxe_id_336_tntinafemale'] = [lock('Mesh', 'Stage3')]; // Shadow
SHADOW_LOCKED['pickaxe_id_364_photographerfemale1h'] = [lock('Particle', 'Particle3')]; // Shadow
for (const id of ['glider_id_197_henchmanmale', 'glider_id_200_photographerfemale', 'glider_id_201_tntinafemale']) {
  SHADOW_LOCKED[id] = [lock('Particle', 'Particle3')]; // Shadow
}

const RANKED_LOCKED: Record<string, LockedVariant[]> = {
  character_rankedphantom: [lock('Material', 'Mat4')],
  backpack_rankedphantom: [lock('Material', 'Mat4')],
  pickaxe_rankedphantom: [lock('Particle', 'Particle4')],
  character_rankedshade: [lock('Material', 'Mat3')], // LCP Exo
  backpack_rankedshade: [lock('Particle', 'Particle3')],
  pickaxe_rankedshade: [lock('Particle', 'Particle3')],
  umbrella_rankedaurum: [lock('Particle', 'Particle8')],
  umbrella_rankedfaction: [lock('Particle', 'Particle8')],
  umbrella_rankedpantheon: [lock('Particle', 'Particle8')],
};

const LOCKED_VARIANTS: Record<string, LockedVariant[]> = {
  cid_695_athena_commando_f_desertopscamo: MAYA_VARIANTS,
  umbrella_buildabrella: BRELLA_VARIANTS,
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
  ...RANKED_LOCKED,
};

export function isExclusivityRemovedTemplate(templateId: string): boolean {
  const bare = bareId(templateId);
  if (!bare) return false;
  if (REMOVED_BARE_IDS.has(bare)) return true;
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
  if (direct) return direct.map((v) => ({ ...v, owned: [...v.owned] }));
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
