import assert from 'node:assert/strict';
import test from 'node:test';
import { isFortniteGgExportableCosmetic, type CosmeticMetadata } from './lockerChecker.ts';
import {
  ATHENA_CREATED_MILESTONE_ISO,
  buildFnggLinkForAccount,
  decodeFnggPayload,
  encodeFnggPayload,
  FORTNITE_GG_LOCKER_URL_PREFIX,
  isExcludedFnggTemplate,
  isFnggUnreleasedBundleKey,
  isFnggUnreleasedItemId,
  isFortniteGgBundleKey,
  lookupFnggItemId,
} from './fnggLink.ts';

test('fngg payload uses raw DEFLATE + Base64URL and round-trips metadata', () => {
  const payload = '2017-09-12T00:00:00.000Z,vb=1000000,al=1000,lw=42,bl=1000,nm=Tester,253,8,119';
  const encoded = encodeFnggPayload(payload);
  assert.match(encoded, /^[A-Za-z0-9_-]+$/);
  const bytes = Buffer.from(encoded, 'base64url');
  const looksLikeZlib =
    bytes.length >= 2 &&
    (bytes[0] & 0x0f) === 8 &&
    (((bytes[0] << 8) | bytes[1]) % 31) === 0;
  assert.equal(looksLikeZlib, false);
  assert.equal(decodeFnggPayload(encoded), payload);
});

test('built-in fngg exporter builds a Fortnite.gg link for the local portal locker', async () => {
  const result = await buildFnggLinkForAccount('ProjectR_OfflineUser');
  if (result.status !== 200) {
    throw new Error(`expected 200, got ${result.status}: ${result.body.error}`);
  }
  assert.equal(result.body.ok, true);
  assert.ok(result.body.url.startsWith(FORTNITE_GG_LOCKER_URL_PREFIX));
  assert.equal(result.body.created, ATHENA_CREATED_MILESTONE_ISO);
  assert.ok(result.body.exportedCount > 5000);
  assert.ok(result.body.exportedCount < result.body.totalOwned);
  assert.ok(result.body.bundleCount > 0);
  const decoded = decodeFnggPayload(result.body.url.slice(FORTNITE_GG_LOCKER_URL_PREFIX.length));
  const [created, vb, al, lw, bl] = decoded.split(',');
  assert.equal(created, ATHENA_CREATED_MILESTONE_ISO);
  assert.match(vb, /^vb=\d+$/);
  assert.match(al, /^al=\d+$/);
  assert.match(lw, /^lw=\d+$/);
  assert.match(bl, /^bl=\d+$/);
  assert.ok(decoded.includes('nm='));
  const flattened = decoded
    .split(',')
    .slice(6)
    .map((token) => Number(token));
  assert.equal(flattened.length, result.body.exportedCount + result.body.bundleCount);
  // Swept unreleased items and bundles stay out of the link.
  const ids = new Set<number>();
  let running = 0;
  for (const token of flattened) {
    running += token;
    ids.add(running);
  }
  for (const excluded of [25375, 25502, 25685, 20048, 23552]) {
    assert.equal(ids.has(excluded), false, `${excluded} is unreleased and must not be exported`);
  }
  // Released items that share an id with an old unreleased alias stay in.
  assert.equal(ids.has(9902), true);

  const unknown = await buildFnggLinkForAccount('SomeUnknownAccount');
  assert.equal(unknown.status, 404);
});

test('fngg item lookup covers JIDO LEGO styles and every cosmetic category', () => {
  const map = new Map<string, string>([
    ['character_accentwall', '5003'],
    ['id_skin_octane', '5001'],
    ['sid_flake', '5002'],
    ['brs12_braziltoucan', '5004'],
    ['companion_louis', '5005'],
  ]);
  assert.equal(lookupFnggItemId(map, 'JunoOutfitStyle:JIDO_Character_AccentWall'), 5003);
  assert.equal(lookupFnggItemId(map, 'VehicleCosmetics_Skin:ID_Skin_Octane'), 5001);
  assert.equal(lookupFnggItemId(map, 'SparksSong:SID_Flake'), 5002);
  assert.equal(lookupFnggItemId(map, 'BannerToken:BRS12_BrazilToucan'), 5004);
  assert.equal(lookupFnggItemId(map, 'CosmeticCompanion:Companion_Louis'), 5005);
  assert.equal(lookupFnggItemId(map, 'BeanOutfit:Bean_60sHippieA'), null);
});

test('fngg export drops the four Ranker umbrella variants and keeps the default umbrella', () => {
  for (const name of ['Bronze', 'Silver', 'Gold', 'Platinum']) {
    assert.equal(isExcludedFnggTemplate(`AthenaGlider:Umbrella_${name}`), true);
  }
  assert.equal(isExcludedFnggTemplate('AthenaGlider:Solo_Umbrella'), false);
  assert.equal(isExcludedFnggTemplate('AthenaGlider:DefaultGlider'), false);
  assert.equal(isExcludedFnggTemplate('AthenaGlider:FounderUmbrella'), false);
});

test('fngg export drops the STW Search for Survivors creator banners and keeps the Unreal Engine banner', () => {
  for (const n of [1, 2, 11, 13, 35, 36, 37, 39, 57, 58]) {
    assert.equal(isExcludedFnggTemplate(`BannerToken:InfluencerBanner${n}`), true, `creator banner ${n} must not be exported`);
  }
  assert.equal(isExcludedFnggTemplate('BannerToken:InfluencerBanner38'), false);
  assert.equal(isExcludedFnggTemplate('BannerToken:BRS18_ScienceDungeonSTW'), false);
  assert.equal(isExcludedFnggTemplate('BannerToken:OtherBanner59'), false);
});

test('fngg bundle keys cover packs and bundles but not cosmetic items', () => {
  for (const key of [
    'darkminionbundle',
    'bundle_fuzzystripe',
    'pack_ps_blazinwheelspack',
    'galaxypack',
    'galaxyknightleveluppack',
    'haikuheron_bundle',
    'lateral',
    'OrbitTeal',
    'drifttrail_standard_aurora',
    'sid_placeholder_x',
    'b_cid_424_athena_commando_m_vigilante',
  ]) {
    assert.equal(isFortniteGgBundleKey(key), true, `${key} should be a bundle`);
  }
  for (const key of [
    'character_pinetrimpack',
    'pickaxe_surgeraven_pack',
    'backpack_zoneolive_pack',
    'spray_sparkspack',
    'jbpid_vesr_partsbundle_14',
    'jbpid_htdm_starterpack',
    'cid_694_athena_commando_m_catburglar',
    'solo_umbrella',
  ]) {
    assert.equal(isFortniteGgBundleKey(key), false, `${key} should not be a bundle`);
  }
});

test('swept unreleased list drops unreleased items and bundles but keeps aliases', () => {
  assert.equal(isFnggUnreleasedItemId('Backpack_BlankSlate'), true);
  assert.equal(isFnggUnreleasedItemId('CarBody_Grain'), true);
  assert.equal(isFnggUnreleasedItemId('JBPID_WiRS_Decor_Floor_M_Chessboard_01'), true);
  assert.equal(isFnggUnreleasedItemId('JBPID_AA_Brown'), false);
  assert.equal(isFnggUnreleasedItemId('Backpack_HawtChamp'), false);
  assert.equal(isFnggUnreleasedItemId('CID_694_Athena_Commando_M_CatBurglar'), false);
  assert.equal(isFnggUnreleasedBundleKey('bananasplit_bundle'), true);
  assert.equal(isFnggUnreleasedBundleKey('darkminionbundle'), false);
});

test('fortnite.gg export keeps released items and drops placeholders', () => {
  const base: CosmeticMetadata = {
    id: 'cid_028_athena_commando_f',
    templateId: 'AthenaCharacter:CID_028_Athena_Commando_F',
    name: 'Renegade Raider',
    backendType: 'AthenaCharacter',
    category: 'Outfits',
    rarity: 'legendary',
    series: null,
    iconUrl: null,
    fallbackIconUrl: null,
    seasonNum: 1,
    introductionText: 'Season 1',
    priceVbucks: 1200,
    styleCount: 0,
    exclusive: true,
    ogReason: null,
    isReleased: true,
    shopDays: 84,
    lastShopDate: '2026-12-01T00:00:00Z',
  };
  const make = (patch: Partial<CosmeticMetadata>) => ({ ...base, ...patch });
  assert.equal(isFortniteGgExportableCosmetic(base), true);
  assert.equal(isFortniteGgExportableCosmetic(make({ shopDays: 0, name: 'Drift', id: 'cid_161_athena_commando_m_drift' })), true);
  assert.equal(isFortniteGgExportableCosmetic(make({ shopDays: undefined, id: 'jido_character_accentwall' })), true);
  assert.equal(isFortniteGgExportableCosmetic(make({ isReleased: false })), false);
  assert.equal(isFortniteGgExportableCosmetic(make({ name: 'Recruit', id: 'cid_556_athena_commando_f_rebirthdefaulta' })), false);
  assert.equal(isFortniteGgExportableCosmetic(make({ name: 'Blank', id: 'carskin_mapledefaulta', backendType: 'VehicleCosmetics_Skin', shopDays: 10 })), false);
  assert.equal(isFortniteGgExportableCosmetic(make({ name: 'Banner', id: 'bannertoken_075_s20_journeymmentor', backendType: 'BannerToken', shopDays: 4 })), false);
  assert.equal(isFortniteGgExportableCosmetic(make({ name: 'Set_01_OA', id: 'cid_636_athena_commando_m_galileogondola_78mfz' })), false);
  assert.equal(isFortniteGgExportableCosmetic(make({ name: 'Recon Raider', id: 'cid_a_272_athena_commando_f_prime' })), false);
  assert.equal(isFortniteGgExportableCosmetic(make({ name: 'TBD', shopDays: 5 })), false);
  assert.equal(isFortniteGgExportableCosmetic(make({ name: 'Heavy Elite Legionnaire', id: 'character_echonyx', shopDays: 10 })), true);
  assert.equal(isFortniteGgExportableCosmetic(make({ name: "Let's Go Back", id: 'eid_mannequin', backendType: 'AthenaDance', shopDays: 3 })), true);
  assert.equal(isFortniteGgExportableCosmetic(make({ name: 'Test of Will', shopDays: 3 })), true);
});
