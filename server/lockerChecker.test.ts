import assert from 'node:assert/strict';
import test from 'node:test';
import {
  detectExclusive,
  formatSeasonFilterLabel,
  getChapterSpritesCatalog,
  isInternalEmoteSubAsset,
  isInternalIconlessAsset,
  isUnreleasedBlacklisted,
  matchesSeasonFilter,
  normalizeSeasonFilter,
  queryCosmeticCatalog,
  type CosmeticMetadata,
} from './lockerChecker.ts';
import { getFortniteGgPngForId, resolveCosmeticPngUrl } from './fortniteAssets.ts';
import { classifyExclusivityAndStyles } from './lockerCheckerV2.ts';
import { buildShopRotation } from './vaultStore.ts';

function fakeMeta(seasonNum: number): CosmeticMetadata {
  return {
    id: 'CID_Test',
    templateId: 'AthenaCharacter:CID_Test',
    name: 'Test',
    backendType: 'AthenaCharacter',
    category: 'Outfits',
    rarity: 'epic',
    series: null,
    iconUrl: 'https://fortnite.gg/img/items/899/icon.png',
    fallbackIconUrl: null,
    seasonNum,
    introductionText: `Season ${seasonNum}`,
    priceVbucks: 1500,
    styleCount: 0,
    exclusive: false,
    ogReason: null,
    isReleased: true,
  };
}

test('detectExclusive accepts verified intrinsic exclusives across all categories', () => {
  const realIds = [
    'CID_175_Athena_Commando_M_Celestial',
    'BID_138_Celestial',
    'Pickaxe_ID_116_Celestial',
    'CID_313_Athena_Commando_M_KpopFashion',
    'CID_479_Athena_Commando_F_Davinci',
    'CID_085_Athena_Commando_M_Twitch',
    'CID_089_Athena_Commando_M_RetroGrey',
    'CID_114_Athena_Commando_F_TacticalWoodland',
    'CID_095_Athena_Commando_M_Founder',
    'CID_096_Athena_Commando_F_Founder',
    'FounderUmbrella',
    'Umbrella_Season36',
    'Umbrella_CloudPuff',
    'Umbrella_BlazePuff',
    'Umbrella_BubblePuff',
    'EID_Floss',
    'EID_TakeTheL',
    'EID_KPopDance03',
    'Wrap_102_WorldCup2019',
  ];
  for (const id of realIds) {
    assert.equal(detectExclusive(id).exclusive, true, `Expected exclusive for ${id}`);
  }
});

test('detectExclusive includes cosmetics with rare/OG non-returning edit styles even without variant tags', () => {
  assert.deepEqual(detectExclusive('CID_030_Athena_Commando_M_Halloween'), {
    exclusive: true,
    reason: 'PURPLE GLOW STYLE',
  });
  assert.equal(
    detectExclusive('CID_030_Athena_Commando_M_Halloween', 'Skull Trooper', ['ClothingColor.Mat1']).reason,
    'PURPLE GLOW (OG 2017)',
  );
  assert.deepEqual(detectExclusive('CID_029_Athena_Commando_F_Halloween'), {
    exclusive: true,
    reason: 'PINK GHOUL STYLE',
  });
  assert.equal(
    detectExclusive('CID_029_Athena_Commando_F_Halloween', 'Ghoul Trooper', ['Material.Mat3']).reason,
    'PINK GHOUL (OG 2017)',
  );
  assert.deepEqual(detectExclusive('CID_028_Athena_Commando_F'), {
    exclusive: true,
    reason: 'OG BLACK & GOLD STYLE',
  });
  assert.equal(
    detectExclusive('CID_028_Athena_Commando_F', 'Renegade Raider', ['Material.Mat3']).reason,
    'BLACK & GOLD (OG S1)',
  );
  assert.deepEqual(detectExclusive('CID_017_Athena_Commando_M'), {
    exclusive: true,
    reason: 'OG BLACK & GOLD STYLE',
  });
  assert.equal(
    detectExclusive('CID_017_Athena_Commando_M', 'Aerial Assault Trooper', ['Parts.Stage2']).reason,
    'BLACK & GOLD (OG S1)',
  );
  assert.equal(
    detectExclusive('Pickaxe_Lockjaw', "Raider's Revenge", ['Particle.Particle2']).reason,
    'BLACK & GOLD (OG S1)',
  );
  assert.equal(
    detectExclusive('CID_547_Athena_Commando_F_Meteorwoman', 'The Paradigm', ['Material.Mat3']).reason,
    'REALITY WARRIOR (OG SX)',
  );
  assert.deepEqual(detectExclusive('CID_315_Athena_Commando_M_TeriyakiFish'), {
    exclusive: true,
    reason: 'WORLD CUP 2019 STYLE',
  });
  assert.equal(
    detectExclusive('CID_315_Athena_Commando_M_TeriyakiFish', 'Fishstick', ['Parts.Stage3']).reason,
    'WORLD CUP 2019 STYLE',
  );
  assert.equal(
    detectExclusive('CID_701_Athena_Commando_M_BananaAgent', 'Agent Peely', ['Progressive.Stage4']).reason,
    'GOLDEN PEELY LV350',
  );
  assert.equal(
    detectExclusive('CID_971_Athena_Commando_M_Jupiter_S0Z6M', 'Master Chief', ['Material.Mat2']).reason,
    'MATTE BLACK (XBOX SERIES)',
  );
});

test('detectExclusive rejects false positives, ranked tier umbrellas, and standard returning shop skins', () => {
  const nonExclusives: Array<[string, string]> = [
    ['Backpack_AquaPeony', 'Peony'],
    ['Backpack_BoneMarrow', 'Bone Marrow'],
    ['EID_NeonDream', 'Neon Dream'],
    ['EID_GlowstickDance', 'Glowsticks'],
    ['EID_OneArmFloss', 'No Sweat'],
    ['EID_WindmillFloss', 'Windmill Floss'],
    ['Character_FlossYawn', 'Snow Miku'],
    ['Character_CanineCronutDig', 'CHROMAKOPIAN'],
    ['Emoji_Skulltrooper', 'Skull Trooper Emoji'],
    ['CID_509_Athena_Commando_F_Aura', 'Aura'],
    ['Umbrella_Bronze', 'Ranker Bronze Umbrella'],
    ['Umbrella_Gold', 'Ranker Gold Umbrella'],
  ];
  for (const [id, name] of nonExclusives) {
    assert.equal(detectExclusive(id, name).exclusive, false, `Unexpected exclusive for ${id} (${name})`);
  }
});

test('internal iconless emote sub-assets and placeholders are filtered out', () => {
  assert.equal(isInternalEmoteSubAsset('EID_Clamor_Follower_Offset', 'AthenaDance', false), true);
  assert.equal(isInternalEmoteSubAsset('EID_GrizzlyDemise_Joiner', 'AthenaDance', false), true);
  assert.equal(isInternalEmoteSubAsset('EID_Clamor_Follower_Offset', 'AthenaDance', true), false);
  assert.equal(isInternalEmoteSubAsset('EID_Floss', 'AthenaDance', false), false);
  assert.equal(isInternalIconlessAsset('CID_NPC_Athena_Commando_M_Kyle', 'Marauder Heavy', 'AthenaCharacter', false), true);
  assert.equal(isInternalIconlessAsset('CarSkin_HicT1Frosted', 'Blank', 'VehicleCosmetics_Skin', false), true);
  assert.equal(isInternalIconlessAsset('CID_028_Athena_Commando_F', 'Renegade Raider', 'AthenaCharacter', true), false);
});

test('season filter normalizes chapters, OG, Remix, and Season X accurately', () => {
  assert.equal(normalizeSeasonFilter('all'), 'all');
  assert.equal(normalizeSeasonFilter('OG'), '27');
  assert.equal(normalizeSeasonFilter('remix'), '32');
  assert.equal(normalizeSeasonFilter('sx'), '10');
  assert.equal(normalizeSeasonFilter('s12'), '12');
  assert.equal(normalizeSeasonFilter('ch1'), 'ch1');
  assert.equal(normalizeSeasonFilter('44'), '44');
  assert.equal(formatSeasonFilterLabel('27'), 'Ch4 Season OG (S27)');
  assert.equal(formatSeasonFilterLabel('ch2'), 'Chapter 2');
  assert.equal(matchesSeasonFilter(fakeMeta(1), 'ch1'), true);
  assert.equal(matchesSeasonFilter(fakeMeta(12), 'ch1'), false);
  assert.equal(matchesSeasonFilter(fakeMeta(27), 'og'), true);
  assert.equal(matchesSeasonFilter(fakeMeta(32), 'remix'), true);
  assert.equal(matchesSeasonFilter(fakeMeta(44), 'ch8'), true);
});

test('Fortnite.gg API PNG resolver maps real numeric IDs and legacy aliases', () => {
  assert.equal(getFortniteGgPngForId('CID_028_Athena_Commando_F'), 'https://fortnite.gg/img/items/899/icon.png');
  assert.equal(getFortniteGgPngForId('AthenaCharacter:CID_028_Athena_Commando_F_RenegadeRaider'), 'https://fortnite.gg/img/items/899/icon.png');
  assert.equal(getFortniteGgPngForId('AthenaCharacter:CID_690_Athena_Commando_M_Midas_Gold'), 'https://fortnite.gg/img/items/261/icon.png');
  assert.equal(resolveCosmeticPngUrl('AthenaDance:EID_Griddy', 'Get Griddy'), 'https://fortnite.gg/img/items/4674/icon.png');
  assert.equal(resolveCosmeticPngUrl('AthenaPickaxe:Pickaxe_ID_178_StarWand', 'Star Wand'), 'https://fortnite.gg/img/items/2642/icon.png');
});

test('curated shop rotation returns 12 unique verified Fortnite.gg PNG offers and rotates', () => {
  const r1 = buildShopRotation(1);
  const r2 = buildShopRotation(2);
  assert.equal(r1.shopOffers.length, 12);
  assert.equal(new Set(r1.shopOffers.map((o) => o.templateId.toLowerCase())).size, 12);
  for (const offer of r1.shopOffers) {
    assert.match(offer.iconUrl || '', /^https:\/\/fortnite\.gg\/img\/items\/\d+\/icon\.png$/);
  }
  const ids1 = r1.shopOffers.map((o) => o.templateId).join(',');
  const ids2 = r2.shopOffers.map((o) => o.templateId).join(',');
  assert.notEqual(ids1, ids2);
});

test('resolveCosmeticPngUrl never returns .webp or .jpg URLs', () => {
  const url = resolveCosmeticPngUrl('AthenaCharacter:CID_035_Athena_Commando_M_Medieval', 'Black Knight');
  assert.match(url, /\.png$/i);
  assert.equal(/\.webp/i.test(url), false);
});

test('renderLockerCollage renders all >180 items without truncation for category="all" and filters by chapter/season', async () => {
  const { getCosmeticIndex, renderLockerCollage } = await import('./lockerChecker.ts');

  const originalFetch = globalThis.fetch;
  const mockPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
    'base64',
  );
  const brItems = [
    ...Array.from({ length: 110 }, (_, idx) => ({
      id: `CID_TestSkin_${String(idx + 1).padStart(3, '0')}`,
      name: `Test Skin ${idx + 1}`,
      type: { backendValue: 'AthenaCharacter' },
      rarity: { value: 'epic' },
      introduction: {
        chapter: idx < 50 ? '1' : '4',
        season: idx < 50 ? '2' : 'OG',
        backendValue: idx < 50 ? 2 : 27,
        text: idx < 50 ? 'Introduced in Chapter 1, Season 2.' : 'Introduced in Chapter 4, Season OG.',
      },
      images: { icon: 'https://fortnite-api.com/images/cosmetics/br/CID_035_Athena_Commando_M_Medieval/icon.png' },
    })),
    ...Array.from({ length: 45 }, (_, idx) => ({
      id: `BID_TestPack_${String(idx + 1).padStart(3, '0')}`,
      name: `Test Pack ${idx + 1}`,
      type: { backendValue: 'AthenaBackpack' },
      rarity: { value: 'rare' },
      introduction: { chapter: '1', season: '3', backendValue: 3, text: 'Introduced in Chapter 1, Season 3.' },
      images: { icon: 'https://fortnite-api.com/images/cosmetics/br/BID_004_BlackKnight/icon.png' },
    })),
    ...Array.from({ length: 35 }, (_, idx) => ({
      id: `EID_TestEmote_${String(idx + 1).padStart(3, '0')}`,
      name: `Test Emote ${idx + 1}`,
      type: { backendValue: 'AthenaDance' },
      rarity: { value: 'rare' },
      introduction: { chapter: '4', season: 'OG', backendValue: 27, text: 'Introduced in Chapter 4, Season OG.' },
      images: { icon: 'https://fortnite-api.com/images/cosmetics/br/EID_Floss/icon.png' },
    })),
  ];

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('fortnite.gg/api/items.json')) {
      return new Response(JSON.stringify({ '899': { id: 'CID_028_Athena_Commando_F' } }), { status: 200 });
    }
    if (url.includes('fortnite-api.com/v2/cosmetics')) {
      return new Response(JSON.stringify({ data: { br: brItems } }), { status: 200 });
    }
    return new Response(mockPng, { status: 200, headers: { 'Content-Type': 'image/png' } });
  }) as typeof fetch;

  try {
    const idx = await getCosmeticIndex(false);
    const ch1Items = Object.values(idx.itemsById)
      .filter((m) => m.isReleased && m.seasonNum >= 1 && m.seasonNum <= 10)
      .slice(0, 95);
    const ogItems = Object.values(idx.itemsById)
      .filter((m) => m.isReleased && m.seasonNum === 27)
      .slice(0, 60);
    const ch2Items = Object.values(idx.itemsById)
      .filter((m) => m.isReleased && m.seasonNum >= 11 && m.seasonNum <= 18)
      .slice(0, 35);

    const selected = [...ch1Items, ...ogItems, ...ch2Items];
    assert.equal(selected.length, 190);
    const items: Record<string, { templateId: string; attributes: Record<string, unknown> }> = {};
    for (const meta of selected) {
      items[meta.id] = { templateId: meta.templateId, attributes: {} };
    }

    const athenaProfile = {
      displayName: 'FullGridTester',
      accountLevel: 350,
      items,
    };

    const allRes = await renderLockerCollage({
      source: 'athena_json',
      athenaJson: athenaProfile,
      category: 'all',
      theme: 'fortnite_gg',
    });
    assert.equal(allRes.summary.totalItems, 190);
    assert.equal(allRes.summary.displayedItems, 190 + allRes.summary.counts.exclusives);
    assert.equal(allRes.summary.mimeType, 'image/png');
    assert.equal(
      allRes.buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
      true,
    );

    const ch1Res = await renderLockerCollage({
      source: 'athena_json',
      athenaJson: athenaProfile,
      category: 'all',
      season: 'ch1',
      theme: 'fortnite_gg',
    });
    const ch1Exclusives = ch1Items.filter((m) => m.exclusive).length;
    assert.equal(ch1Res.summary.totalItems, 190);
    assert.equal(ch1Res.summary.displayedItems, ch1Items.length + ch1Exclusives);

    const ogRes = await renderLockerCollage({
      source: 'athena_json',
      athenaJson: athenaProfile,
      category: 'all',
      season: 'og',
      theme: 'fortnite_gg',
    });
    const ogExclusives = ogItems.filter((m) => m.exclusive).length;
    assert.equal(ogRes.summary.displayedItems, ogItems.length + ogExclusives);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('isUnreleasedBlacklisted cuts unreleased recruits, random, battalion/ballistic defaults, and Ch6 Heavy boss while preserving released items', () => {
  // 1. Unreleased Recruits (should be blacklisted)
  assert.equal(isUnreleasedBlacklisted('CID_001_Athena_Commando_F_Default', 'Recruit', '', 'AthenaCharacter', 'common'), true);
  assert.equal(isUnreleasedBlacklisted('CID_556_Athena_Commando_F_RebirthDefaultA', 'Recruit', '', 'AthenaCharacter', 'common'), true);
  assert.equal(isUnreleasedBlacklisted('CID_873_Athena_Commando_M_RebirthDefaultE', 'Recruit', '', 'AthenaCharacter', 'common'), true);
  assert.equal(isUnreleasedBlacklisted('CID_DefaultOutfit', 'Default', '', 'AthenaCharacter', 'common'), true);
  assert.equal(isUnreleasedBlacklisted('CID_Creative_Mannequin_M_Default', 'Recruit', '', 'AthenaCharacter', 'common'), true);

  // 2. Unreleased "Random" skin and items (should be blacklisted)
  assert.equal(isUnreleasedBlacklisted('CID_Random', 'Random', '', 'AthenaCharacter', 'common'), true);
  assert.equal(isUnreleasedBlacklisted('Mimosa_Random', 'Random', '', 'CosmeticCompanion', 'uncommon'), true);
  assert.equal(isUnreleasedBlacklisted('Shoes_Random', 'Random', '', 'CosmeticShoes', 'uncommon'), true);
  assert.equal(isUnreleasedBlacklisted('Glider_Random', 'Random', '', 'AthenaGlider', 'common'), true);
  assert.equal(isUnreleasedBlacklisted('Sparks_Keytar_random', 'Random', '', 'SparksKeyboard', 'uncommon'), true);

  // 3. Unreleased default prime skins like Ballistics Tech, Battalion Leader, Battalion Brawler (should be blacklisted)
  assert.equal(isUnreleasedBlacklisted('CID_A_277_Athena_Commando_F_Prime_F', 'Ballistics Tech', '', 'AthenaCharacter', 'common'), true);
  assert.equal(isUnreleasedBlacklisted('CID_A_278_Athena_Commando_F_Prime_G', 'Battalion Leader', '', 'AthenaCharacter', 'common'), true);
  assert.equal(isUnreleasedBlacklisted('CID_A_279_Athena_Commando_M_Prime', 'Battalion Brawler', '', 'AthenaCharacter', 'common'), true);
  assert.equal(isUnreleasedBlacklisted('Character_PrimeRedux', 'Battalion Brawler', '', 'AthenaCharacter', 'common'), true);
  assert.equal(isUnreleasedBlacklisted('JIDO_CID_A_277_Athena_Commando_F_Prime_F', 'Ballistics Tech (LEGO)', '', 'JunoOutfitStyle', 'common'), true);
  assert.equal(isUnreleasedBlacklisted('Bean_PrimeBlkB', 'Battalion Leader (Bean)', '', 'BeanOutfit', 'common'), true);

  // 4. Chapter 6 NPC boss "Heavy" (Heavy Elite Legionnaire, Heavy Grunt Wastelander) (should be blacklisted)
  assert.equal(isUnreleasedBlacklisted('Character_EchoNyx', 'Heavy Elite Legionnaire', '', 'AthenaCharacter', 'common'), true);
  assert.equal(isUnreleasedBlacklisted('Character_FuryNyx', 'Heavy Grunt Wastelander', '', 'AthenaCharacter', 'epic'), true);
  assert.equal(isUnreleasedBlacklisted('JIDO_Character_EchoNyx', 'Heavy Elite Legionnaire (LEGO)', '', 'JunoOutfitStyle', 'common'), true);
  assert.equal(isUnreleasedBlacklisted('CID_NPC_Athena_Commando_M_Apparition_Heavy', 'Doombot Agent', '', 'AthenaCharacter', 'epic'), true);

  // 5. Officially released items (MUST NOT BE BLACKLISTED)
  // Heavy Hitter Hector (released Ch3S2 item shop skin)
  assert.equal(isUnreleasedBlacklisted('CID_A_408_Athena_Commando_M_RebirthFresh_C', 'Heavy Hitter Hector', '', 'AthenaCharacter', 'uncommon'), false);
  // 212th Battalion Trooper (released Star Wars skin)
  assert.equal(isUnreleasedBlacklisted('Character_GrandScheme_Yellow', '212th Battalion Trooper', '', 'AthenaCharacter', 'starwars'), false);
  // Ballistic Back Bling (Season 5)
  assert.equal(isUnreleasedBlacklisted('BID_078_StreetRacerCobraFemale', 'Ballistic', '', 'AthenaBackpack', 'epic'), false);
  // Ballistics Contrail (Season 8)
  assert.equal(isUnreleasedBlacklisted('Trails_ID_047_AmmoBelt', 'Ballistics', '', 'AthenaSkyDiveContrail', 'rare'), false);
  // Origami Battalion Emote
  assert.equal(isUnreleasedBlacklisted('EID_CopiousCranes', 'Origami Battalion', '', 'AthenaDance', 'uncommon'), false);
  // Wolf Pack Battalion Wrap
  assert.equal(isUnreleasedBlacklisted('Wrap_GrandSchemeC', 'Wolf Pack Battalion', '', 'AthenaItemWrap', 'starwars'), false);
  // Heavy Hooks / Heavy Heart / Heavy Hook Pickaxes
  assert.equal(isUnreleasedBlacklisted('Pickaxe_ID_286_FishermanFemale1H', 'Heavy Hooks', '', 'AthenaPickaxe', 'rare'), false);
  assert.equal(isUnreleasedBlacklisted('Pickaxe_ID_358_CuteDuoMale', 'Heavy Heart', '', 'AthenaPickaxe', 'rare'), false);
  // Heavy Metal Omega spray
  assert.equal(isUnreleasedBlacklisted('Spray_CarbideWeld', 'Heavy Metal Omega', '', 'AthenaSpray', 'uncommon'), false);
  // Heavy — The Marías Jam Track
  assert.equal(isUnreleasedBlacklisted('sid_placeholder_561', 'Heavy — The Marías', '', 'SparksSong', 'icon'), false);
  // Standard released uncommon skins (Bullseye, Nog Ops, Scorpion)
  assert.equal(isUnreleasedBlacklisted('CID_259_Athena_Commando_F_StreetOps', 'Bullseye', '', 'AthenaCharacter', 'uncommon'), false);
  assert.equal(isUnreleasedBlacklisted('CID_046_Athena_Commando_F_HolidaySweater', 'Nog Ops', '', 'AthenaCharacter', 'uncommon'), false);
});

test('classifyExclusivityAndStyles strictly isolates Honor 20 Wonder from Wonder Woman, Jam Tracks, Music Packs, and LEGO derivatives', () => {
  // Real Honor 20 Wonder -> Tier 1 Honor 20 Hardware
  const honorWonder = classifyExclusivityAndStyles('CID_434_Athena_Commando_F_StealthHonor', 'Wonder', 9, 0, true, 'EXCLUSIVE', 'AthenaCharacter');
  assert.equal(honorWonder.tier, 1);
  assert.equal(honorWonder.reason, 'Honor 20 Hardware');

  // Wonder Woman (DC Series) -> Tier 3 Standard & Series (never Honor 20!)
  const wonderWoman = classifyExclusivityAndStyles('CID_A_187_Athena_Commando_F_Monarch', 'Wonder Woman', 17, 1, false, null, 'AthenaCharacter');
  assert.equal(wonderWoman.tier, 3);
  assert.equal(wonderWoman.reason, null);

  // Winter Wonder Skye -> Tier 3 (never Honor 20!)
  const winterWonderSkye = classifyExclusivityAndStyles('Character_Photographer_Holiday', 'Winter Wonder Skye', 23, 0, false, null, 'AthenaCharacter');
  assert.equal(winterWonderSkye.tier, 3);
  assert.equal(winterWonderSkye.reason, null);

  // Jam Track Scenario -> Tier 3 (never Samsung S10 Hardware!)
  const scenarioTrack = classifyExclusivityAndStyles('sid_placeholder_162', 'Scenario — A Tribe Called Quest', 29, 0, false, null, 'SparksSong');
  assert.equal(scenarioTrack.tier, 3);
  assert.equal(scenarioTrack.reason, null);

  // Music Pack -> Tier 3 (never Crew / Starter Pack!)
  const musicPack = classifyExclusivityAndStyles('MusicPack_001_Lobby', 'OG (Classic) Music Pack', 10, 0, false, null, 'AthenaMusicPack');
  assert.equal(musicPack.tier, 3);
  assert.equal(musicPack.reason, null);

  // Wonder (LEGO) -> Tier 3 (LEGO style is not BR Honor 20 exclusive)
  const legoWonder = classifyExclusivityAndStyles('JIDO_CID_434_Athena_Commando_F_StealthHonor', 'Wonder (LEGO)', 9, 0, true, 'EXCLUSIVE', 'JunoOutfitStyle');
  assert.equal(legoWonder.tier, 3);
});


