import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ATHENA_CREATED_MILESTONE_ISO,
  buildFnggLinkForAccount,
  decodeFnggPayload,
  encodeFnggPayload,
  FORTNITE_GG_LOCKER_URL_PREFIX,
  isExcludedFnggTemplate,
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
  assert.ok(result.body.exportedCount > 0);
  assert.ok(result.body.bundleCount > 0);
  const decoded = decodeFnggPayload(result.body.url.slice(FORTNITE_GG_LOCKER_URL_PREFIX.length));
  const [created, vb, al, lw, bl] = decoded.split(',');
  assert.equal(created, ATHENA_CREATED_MILESTONE_ISO);
  assert.match(vb, /^vb=\d+$/);
  assert.match(al, /^al=\d+$/);
  assert.match(lw, /^lw=\d+$/);
  assert.match(bl, /^bl=\d+$/);
  assert.ok(decoded.includes('nm='));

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

test('fngg bundle keys cover packs and bundles but not cosmetic items', () => {
  for (const key of [
    'darkminionbundle',
    'bundle_fuzzystripe',
    'pack_ps_blazinwheelspack',
    'galaxypack',
    'galaxyknightleveluppack',
    'haikuheron_bundle',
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
