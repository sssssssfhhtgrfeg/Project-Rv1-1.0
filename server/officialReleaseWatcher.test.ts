import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeBlocklistGraduations,
  extractLiveShopProofs,
  extractOfficialReleaseProof,
} from './officialReleaseWatcher.ts';

test('extractLiveShopProofs accepts real shop drops and blocks placeholders', () => {
  const proofs = extractLiveShopProofs([
    {
      bundle: { name: 'Legend Pack' },
      brItems: [
        { id: 'Character_NewDrop', name: 'New Drop', description: 'Released in shop.' },
        { id: 'Character_BadTBD', name: 'TBD', description: 'Placeholder' },
        { id: 'Character_BadPH', name: '[PH] Test Skin', description: 'Internal' },
      ],
      tracks: [{ id: 'SparksSong_TestTrack', title: 'Test Anthem' }],
    },
  ]);

  assert.equal(proofs.has('character_newdrop'), true);
  assert.equal(proofs.get('character_newdrop')?.proof, 'live_item_shop');
  assert.equal(proofs.get('character_newdrop')?.detail, 'Live Item Shop (Legend Pack)');
  assert.equal(proofs.has('sparkssong_testtrack'), true);
  assert.equal(proofs.has('character_badtbd'), false);
  assert.equal(proofs.has('character_badph'), false);
});

test('extractOfficialReleaseProof accepts official sources and rejects unreleased/dev/iconless items', () => {
  const shopItem = extractOfficialReleaseProof({
    id: 'CID_ShopItem',
    name: 'Shop Skin',
    shopHistory: ['2026-12-28T00:00:00Z'],
    gameplayTags: ['Cosmetics.Source.ItemShop'],
  });
  assert.equal(shopItem?.proof, 'shop_history');

  const bpItem = extractOfficialReleaseProof({
    id: 'CID_BpItem',
    name: 'Pass Skin',
    gameplayTags: ['Cosmetics.Source.Season44.BattlePass'],
    images: { icon: 'https://fortnite-api.com/images/cosmetics/br/cid_bpitem/icon.png' },
  });
  assert.equal(bpItem?.proof, 'battle_pass');

  const crewItem = extractOfficialReleaseProof({
    id: 'CID_CrewItem',
    name: 'Crew Skin',
    gameplayTags: ['Cosmetics.Source.Crew'],
    images: { icon: 'https://fortnite-api.com/images/cosmetics/br/cid_crewitem/icon.png' },
  });
  assert.equal(crewItem?.proof, 'crew_or_pack');

  const questItem = extractOfficialReleaseProof({
    id: 'Pickaxe_Quest',
    name: 'Quest Blade',
    gameplayTags: ['Cosmetics.Source.Quest'],
    images: { icon: 'https://fortnite-api.com/images/cosmetics/br/pickaxe_quest/icon.png' },
  });
  assert.equal(questItem?.proof, 'quest_or_event');

  const promoItem = extractOfficialReleaseProof({
    id: 'CID_Promo',
    name: 'Promo Outfit',
    gameplayTags: ['Cosmetics.Source.Promo'],
    images: { icon: 'https://fortnite-api.com/images/cosmetics/br/cid_promo/icon.png' },
  });
  assert.equal(promoItem?.proof, 'promo_or_exclusive');

  // Blocked cases
  assert.equal(
    extractOfficialReleaseProof({
      id: 'CID_Unreleased',
      name: 'Leaked Skin',
      gameplayTags: ['Cosmetics.Source.Season44.BattlePass', 'Cosmetics.Unreleased'],
      images: { icon: 'https://fortnite-api.com/images/cosmetics/br/cid_unreleased/icon.png' },
    }),
    null,
  );
  assert.equal(
    extractOfficialReleaseProof({
      id: 'CID_NoIcon',
      name: 'No Icon Skin',
      gameplayTags: ['Cosmetics.Source.Season44.BattlePass'],
    }),
    null,
  );
  assert.equal(
    extractOfficialReleaseProof({
      id: 'CID_Unproven',
      name: 'Leak Without Proof',
      gameplayTags: ['Cosmetics.Filter.Season.44'],
      images: { icon: 'https://fortnite-api.com/images/cosmetics/br/cid_unproven/icon.png' },
    }),
    null,
  );
});

test('computeBlocklistGraduations removes only officially proven items and preserves unreleased ones', () => {
  const proofs = extractLiveShopProofs([
    {
      brItems: [{ id: 'Character_ReleasedToday', name: 'Released Today' }],
    },
  ]);

  const result = computeBlocklistGraduations(
    ['character_releasedtoday', 'character_releasedtoday', 'character_stillleaked', 'pickaxe_stillencrypted'],
    proofs,
    '2026-12-28T16:00:00.000Z',
  );

  assert.deepEqual(result.remainingIds, ['character_stillleaked', 'pickaxe_stillencrypted']);
  assert.equal(result.graduated.length, 1);
  assert.equal(result.graduated[0].id, 'Character_ReleasedToday');
  assert.equal(result.graduated[0].proof, 'live_item_shop');
});
