import assert from 'node:assert/strict';
import test from 'node:test';
import {
  bareTemplateId,
  canonicalizeTemplateId,
  isCosmeticOwned,
  isTemplateIdMatch,
} from './templateId.ts';

test('canonicalizeTemplateId adds standard prefixes and preserves prefixed IDs', () => {
  assert.equal(
    canonicalizeTemplateId('CID_028_Athena_Commando_F_RenegadeRaider'),
    'AthenaCharacter:CID_028_Athena_Commando_F_RenegadeRaider',
  );
  assert.equal(canonicalizeTemplateId('BID_004_BlackKnight'), 'AthenaBackpack:BID_004_BlackKnight');
  assert.equal(canonicalizeTemplateId('Pickaxe_Lockjaw'), 'AthenaPickaxe:Pickaxe_Lockjaw');
  assert.equal(canonicalizeTemplateId('Glider_ID_001_Shark'), 'AthenaGlider:Glider_ID_001_Shark');
  assert.equal(canonicalizeTemplateId('EID_Floss'), 'AthenaDance:EID_Floss');
  assert.equal(canonicalizeTemplateId('Wrap_042_Gold'), 'AthenaItemWrap:Wrap_042_Gold');
  assert.equal(canonicalizeTemplateId('Shoes_AirJordan1_Chicago'), 'CosmeticShoes:Shoes_AirJordan1_Chicago');
  assert.equal(canonicalizeTemplateId('CarBody_Octane_Classic'), 'VehicleCosmetics_Body:CarBody_Octane_Classic');
  assert.equal(canonicalizeTemplateId('Wheel_OEM_Gold'), 'VehicleCosmetics_Wheel:Wheel_OEM_Gold');
  assert.equal(canonicalizeTemplateId('Sparks_Guitar_Classic'), 'SparksGuitar:Sparks_Guitar_Classic');
  assert.equal(canonicalizeTemplateId('JamTrack_Anthem'), 'SparksSong:JamTrack_Anthem');
  assert.equal(
    canonicalizeTemplateId('  AthenaCharacter:CID_Custom_01  '),
    'AthenaCharacter:CID_Custom_01',
  );
  assert.equal(canonicalizeTemplateId('   '), '');
});

test('bareTemplateId and isTemplateIdMatch handle bare, prefixed, and mismatched IDs', () => {
  assert.equal(bareTemplateId('AthenaDance:EID_TakeTheL'), 'eid_takethel');
  assert.equal(bareTemplateId('EID_TakeTheL'), 'eid_takethel');

  assert.equal(
    isTemplateIdMatch('AthenaCharacter:CID_028_Athena_Commando_F_RenegadeRaider', 'cid_028_athena_commando_f_renegaderaider'),
    true,
  );
  assert.equal(isTemplateIdMatch('AthenaDance:EID_Floss', 'EID_Floss'), true);
  assert.equal(isTemplateIdMatch('AthenaCharacter:Foo', 'Foo'), true);
  assert.equal(isTemplateIdMatch('AthenaCharacter:Foo', 'AthenaBackpack:Foo'), false);
  assert.equal(isTemplateIdMatch('', 'EID_Floss'), false);
});

test('isCosmeticOwned respects direct ownership and Unlock All mode', () => {
  const owned = [
    'AthenaCharacter:CID_690_Athena_Commando_M_Midas_Gold',
    'AthenaDance:EID_TakeTheL',
  ];

  assert.equal(isCosmeticOwned(owned, 'CID_690_Athena_Commando_M_Midas_Gold'), true);
  assert.equal(isCosmeticOwned(owned, 'eid_takethel'), true);
  assert.equal(isCosmeticOwned(owned, 'AthenaDance:EID_Floss'), false);
  assert.equal(isCosmeticOwned(owned, 'AthenaDance:EID_Floss', true), true);
  assert.equal(isCosmeticOwned(owned, '   ', true), false);
});
