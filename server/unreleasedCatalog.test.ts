import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildMcpSandboxProfileItems,
  classifyUnreleasedStatus,
  diffUnreleasedBuilds,
  getAllUnreleasedItems,
  getUnreleasedSummary,
  mapSeasonToChapterEra,
  queryUnreleasedCatalog,
} from './unreleasedCatalog.ts';

test('classifyUnreleasedStatus categorizes all 5 release status buckets deterministically', () => {
  assert.equal(
    classifyUnreleasedStatus({ id: 'CID_TBD_999_Encrypted', isEncrypted: true }).status,
    'UNRELEASED_ENCRYPTED',
  );
  assert.equal(
    classifyUnreleasedStatus({ id: 'CID_NPC_AnglePatch_Boss', name: 'Angle Patch' }).status,
    'DEV_NPC_BOSS_ONLY',
  );
  assert.equal(
    classifyUnreleasedStatus({ id: 'Character_Hero_CINE', name: 'Cinematic Hero' }).status,
    'DEV_NPC_BOSS_ONLY',
  );
  assert.equal(
    classifyUnreleasedStatus({ id: 'Pickaxe_ID_TBD_Crystal', name: 'TBD' }).status,
    'TBD_PLACEHOLDER',
  );
  assert.equal(
    classifyUnreleasedStatus({ id: 'EID_TestEmote_Proto', name: 'Test Emote' }).status,
    'TBD_PLACEHOLDER',
  );
  assert.equal(
    classifyUnreleasedStatus({ id: 'Glider_OldScrapped_Cut', name: 'Removed Glider', isRemoved: true }).status,
    'SCRAPPED_REMOVED',
  );
  assert.equal(
    classifyUnreleasedStatus({ id: 'CID_999_Athena_Commando_F_Future', name: 'Future Leak', hasIcon: true }).status,
    'UNRELEASED_DECRYPTED',
  );
});

test('mapSeasonToChapterEra maps OT/Cert and chapters accurately', () => {
  assert.equal(mapSeasonToChapterEra(0).era, 'OT_CERT');
  assert.equal(mapSeasonToChapterEra(5).era, 'CH1');
  assert.equal(mapSeasonToChapterEra(12).era, 'CH2');
  assert.equal(mapSeasonToChapterEra(20).era, 'CH3');
  assert.equal(mapSeasonToChapterEra(26).era, 'CH4');
  assert.equal(mapSeasonToChapterEra(31).era, 'CH5');
  assert.equal(mapSeasonToChapterEra(36).era, 'CH6');
  assert.equal(mapSeasonToChapterEra(40).era, 'CH7');
  assert.equal(mapSeasonToChapterEra(44).era, 'CH8_INF');
});

test('queryUnreleasedCatalog loads real catalog entries and applies pagination + filters', () => {
  const all = getAllUnreleasedItems();
  assert.ok(all.length > 500, `Expected real unreleased entries, got ${all.length}`);
  assert.ok(all.length < 3000, `Archive leaked retail items (${all.length})`);
  assert.equal(
    all.some((i) => i.id === 'EID_CrayonGush'),
    false,
    'Released emote Mr. Boss Dance must not be classified as unreleased NPC',
  );

  const page1 = queryUnreleasedCatalog({ page: 1, limit: 12 });
  assert.equal(page1.items.length, 12);
  assert.equal(page1.page, 1);
  assert.ok(page1.totalPages > 1);

  const npcOnly = queryUnreleasedCatalog({ status: 'DEV_NPC_BOSS_ONLY', limit: 20 });
  assert.ok(npcOnly.total > 0);
  for (const item of npcOnly.items) {
    assert.equal(item.releaseStatus, 'DEV_NPC_BOSS_ONLY');
  }

  const withIcons = queryUnreleasedCatalog({ hasIcon: true, limit: 15 });
  for (const item of withIcons.items) {
    assert.equal(item.hasIcon, true);
  }

  const summary = getUnreleasedSummary();
  const bucketSum = Object.values(summary.statusCounts).reduce((a, b) => a + b, 0);
  assert.equal(bucketSum, summary.totalRawItems);
  assert.equal(summary.sandbox.isolatedFromCleanAll, true);
});

test('buildMcpSandboxProfileItems keeps CleanAll strictly isolated from unreleased items', () => {
  const baseClean = {
    'AthenaCharacter:CID_028_Athena_Commando_F': {
      templateId: 'AthenaCharacter:CID_028_Athena_Commando_F',
      attributes: { item_seen: true },
      quantity: 1,
    },
  };

  const cleanResult = buildMcpSandboxProfileItems('clean', baseClean);
  assert.equal(Object.keys(cleanResult).length, 1);

  const sandboxResult = buildMcpSandboxProfileItems('unreleased_all', baseClean);
  assert.ok(Object.keys(sandboxResult).length > 100);
});

test('diffUnreleasedBuilds compares build snapshots without throwing', () => {
  const diff = diffUnreleasedBuilds('12.00', '36.00');
  assert.equal(diff.oldBuild, '12.00');
  assert.equal(diff.newBuild, '36.00');
  assert.ok(diff.addedCount >= 0);
  assert.ok(diff.added.length <= 40);
});
