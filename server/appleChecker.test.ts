import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ALL_28_CATEGORIES,
  classifyLockerTemplate,
  classifyStwTemplate,
  normalizeStwAssetId,
  queryLosslessChecker,
  renderAppleCheckerPng,
} from './appleChecker.ts';

test('ALL_28_CATEGORIES contains 22 Locker and 9 STW categories', () => {
  assert.equal(ALL_28_CATEGORIES.length, 31);
  assert.equal(ALL_28_CATEGORIES.filter((c) => c.group === 'locker').length, 22);
  assert.equal(ALL_28_CATEGORIES.filter((c) => c.group === 'stw').length, 9);
});

test('normalizeStwAssetId strips tier and evolution suffixes', () => {
  assert.equal(normalizeStwAssetId('Schematic:SID_Assaultrifle_Nocturno_SR_Ore_T05'), 'SID_Assaultrifle_Nocturno');
  assert.equal(normalizeStwAssetId('Schematic:SID_StormKing_Launcher_VR_Crystal_T04'), 'SID_StormKing_Launcher');
  assert.equal(normalizeStwAssetId('Weapon:WID_Assault_Basic_C_T01'), 'WID_Assault_Basic');
});

test('classifyLockerTemplate and classifyStwTemplate are lossless', () => {
  assert.equal(classifyLockerTemplate('AthenaCharacter:CID_028_Athena_Commando_F_RenegadeRaider'), 'outfits');
  assert.equal(classifyLockerTemplate('AthenaDance:EID_Spray_Test', 'AthenaDance', ['Cosmetics.EmoteType.Spray']), 'sprays');
  assert.equal(classifyLockerTemplate('SparksSong:sid_placeholder_649'), 'jam_tracks');
  assert.equal(classifyLockerTemplate('SparksAura:Sparks_Aura_Lightning', 'SparksAura'), 'auras');
  assert.equal(classifyLockerTemplate('CosmeticCompanion:Sidekick_Test', 'CosmeticCompanion'), 'sidekicks');
  assert.equal(classifyLockerTemplate('BeanOutfit:Bean_StealthHonor', 'BeanOutfit'), 'fall_guys');
  assert.equal(classifyLockerTemplate('BannerToken:BRS14_Banner', 'BannerToken'), 'banners');
  assert.equal(classifyLockerTemplate('MysteryPrefix:Foo'), 'other_locker');

  assert.equal(classifyStwTemplate('Hero:HID_Commando_01'), 'stw_heroes');
  assert.equal(classifyStwTemplate('Worker:ManagerDoctor_SR'), 'stw_lead_survivors');
  assert.equal(classifyStwTemplate('Schematic:TID_Floor_Spike_SR_T05'), 'stw_traps');
  assert.equal(classifyStwTemplate('UnknownStw:Bar'), 'other_stw');
});

test('queryLosslessChecker satisfies lossless sum check across all 31 categories, has zero other items, and populates STW icons', () => {
  const res = queryLosslessChecker({ accountId: 'ProjectR_Offline_Account', category: 'summary', pageSize: 20, forceRefresh: true });
  assert.equal(res.summary.length, 31);
  assert.equal(res.lossless_check.verified, true);
  assert.equal(res.lossless_check.sum_category_owned, res.lossless_check.total_unique_owned);
  const otherLocker = res.summary.find((s) => s.key === 'other_locker');
  assert.equal(otherLocker?.total ?? 0, 0);
  const otherStw = res.summary.find((s) => s.key === 'other_stw');
  assert.equal(otherStw?.total ?? 0, 0);

  const stwPopulated = res.summary.filter((s) => s.group === 'stw' && s.key !== 'other_stw');
  assert.equal(stwPopulated.length, 8);
  for (const row of stwPopulated) {
    assert.ok(row.total > 0, `Expected STW category ${row.key} to be populated`);
    assert.ok(row.thumbnails.length > 0, `Expected STW category ${row.key} summary thumbnails to have real icons`);
    for (const thumb of row.thumbnails) {
      assert.ok(thumb.icon_url && thumb.icon_url.length > 0, `Missing icon_url in STW category ${row.key}`);
    }
  }
});

test('renderAppleCheckerPng outputs crisp 2x Retina PNG for summary, STW, and 5x5 grid', async () => {
  const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const all = await renderAppleCheckerPng({ scope: 'all', theme: 'dark' });
  assert.equal(all.width, 2200);
  assert.ok(all.buffer.subarray(0, 8).equals(pngMagic));

  const stw = await renderAppleCheckerPng({ scope: 'stw', theme: 'light' });
  assert.equal(stw.width, 2200);
  assert.ok(stw.buffer.subarray(0, 8).equals(pngMagic));

  const grid = await renderAppleCheckerPng({ category: 'outfits', page: 1, theme: 'dark' });
  assert.equal(grid.width, 2200);
  assert.ok(grid.buffer.subarray(0, 8).equals(pngMagic));
});
