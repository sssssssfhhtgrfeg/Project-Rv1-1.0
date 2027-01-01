export interface VaultPackItem {
  templateId: string;
  name: string;
  category: 'Outfit' | 'Back Bling' | 'Pickaxe' | 'Wrap';
  rarity: 'Rare' | 'Epic' | 'Legendary' | 'Marvel';
}

export interface VaultPackDef {
  id: string;
  kind: 'vbucks' | 'pack' | 'crew';
  section: 'V-Bucks' | 'Packs' | 'Crew';
  title: string;
  description: string;
  /** Original live store price shown for reference only. */
  priceLabel: string;
  priceCents: number;
  vbucks: number;
  passLevels: number;
  grantPremium: boolean;
  items: VaultPackItem[];
}

export const VAULT_PACK_XP_PER_LEVEL = 80_000;

export const VAULT_PACKS: VaultPackDef[] = [
  {
    id: 'free_vbucks_1000',
    kind: 'vbucks',
    section: 'V-Bucks',
    title: '1,000 V-Bucks',
    description: '1,000 V-Bucks added to your wallet. Original price $9.99 — free here.',
    priceLabel: '$9.99',
    priceCents: 999,
    vbucks: 1_000,
    passLevels: 0,
    grantPremium: false,
    items: [],
  },
  {
    id: 'free_vbucks_2800',
    kind: 'vbucks',
    section: 'V-Bucks',
    title: '2,800 V-Bucks',
    description: '2,800 V-Bucks added to your wallet. Original price $24.99 — free here.',
    priceLabel: '$24.99',
    priceCents: 2_499,
    vbucks: 2_800,
    passLevels: 0,
    grantPremium: false,
    items: [],
  },
  {
    id: 'free_vbucks_5000',
    kind: 'vbucks',
    section: 'V-Bucks',
    title: '5,000 V-Bucks',
    description: '5,000 V-Bucks added to your wallet. Original price $39.99 — free here.',
    priceLabel: '$39.99',
    priceCents: 3_999,
    vbucks: 5_000,
    passLevels: 0,
    grantPremium: false,
    items: [],
  },
  {
    id: 'free_vbucks_13500',
    kind: 'vbucks',
    section: 'V-Bucks',
    title: '13,500 V-Bucks',
    description: '13,500 V-Bucks added to your wallet. Original price $99.99 — free here.',
    priceLabel: '$99.99',
    priceCents: 9_999,
    vbucks: 13_500,
    passLevels: 0,
    grantPremium: false,
    items: [],
  },
  {
    id: 'free_starter_pack',
    kind: 'pack',
    section: 'Packs',
    title: 'Starter Pack',
    description: '600 V-Bucks + Black Knight outfit. Original price $4.99 — free here.',
    priceLabel: '$4.99',
    priceCents: 499,
    vbucks: 600,
    passLevels: 0,
    grantPremium: false,
    items: [
      {
        templateId: 'AthenaCharacter:CID_035_Athena_Commando_M_Medieval',
        name: 'Black Knight',
        category: 'Outfit',
        rarity: 'Legendary',
      },
    ],
  },
  {
    id: 'free_level_up_pack',
    kind: 'pack',
    section: 'Packs',
    title: 'Level Up Pack',
    description: '25 Battle Pass levels added to every pass. Original price $9.99 — free here.',
    priceLabel: '$9.99',
    priceCents: 999,
    vbucks: 0,
    passLevels: 25,
    grantPremium: false,
    items: [],
  },
  {
    id: 'free_quest_pack',
    kind: 'pack',
    section: 'Packs',
    title: 'Quest Pack',
    description: '2,800 V-Bucks + Celestial Back Bling + Neon Party Wrap. Original price $19.99 — free here.',
    priceLabel: '$19.99',
    priceCents: 1_999,
    vbucks: 2_800,
    passLevels: 0,
    grantPremium: false,
    items: [
      {
        templateId: 'AthenaBackpack:BID_093_Celestial',
        name: 'Celestial Back Bling',
        category: 'Back Bling',
        rarity: 'Epic',
      },
      {
        templateId: 'AthenaItemWrap:Wrap_253_NeonParty',
        name: 'Neon Party Wrap',
        category: 'Wrap',
        rarity: 'Rare',
      },
    ],
  },
  {
    id: 'free_crew_pack',
    kind: 'crew',
    section: 'Crew',
    title: 'Fortnite Crew',
    description:
      "1,000 V-Bucks + Crew Pack (Gwenpool outfit, Celestial Back Bling, Raider's Revenge) + every Battle Pass premium. Original price $11.99/month — free here.",
    priceLabel: '$11.99/mo',
    priceCents: 1_199,
    vbucks: 1_000,
    passLevels: 0,
    grantPremium: true,
    items: [
      {
        templateId: 'AthenaCharacter:CID_C5S4_Gwenpool_Backport',
        name: 'Gwenpool',
        category: 'Outfit',
        rarity: 'Marvel',
      },
      {
        templateId: 'AthenaBackpack:BID_093_Celestial',
        name: 'Celestial Back Bling',
        category: 'Back Bling',
        rarity: 'Epic',
      },
      {
        templateId: 'AthenaPickaxe:Pickaxe_ID_013_Teslacoil',
        name: "Raider's Revenge",
        category: 'Pickaxe',
        rarity: 'Legendary',
      },
    ],
  },
];

export function findVaultPack(packId: string): VaultPackDef | undefined {
  return VAULT_PACKS.find((pack) => pack.id === packId);
}
