import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateBundleIntegrity,
  evaluatePurgeCandidate,
  getSafeFallbackForSlot,
  sanitizeCosmeticVariants,
  sanitizeStwAlterations,
} from './releasePurge.ts';
import {
  buildFullCheckerReport,
  classifyExclusivityAndStyles,
  decryptDeviceAuthSecret,
  encryptDeviceAuthSecret,
  renderCheckerCompositePng,
} from './lockerCheckerV2.ts';

describe('releasePurge strict hygiene rules', () => {
  it('blocks explicit unreleased, scrapped, removed, encrypted, staging, and dev items', () => {
    for (const bad of [
      { id: 'CID_Test_Unreleased', name: 'Test Skin' },
      { id: 'WID_Harvest_Pickaxe_Dev', name: 'Dev Pickaxe', categoryHint: 'stw' as const },
      { id: 'Schematic:SID_God', name: 'Test God Gun', categoryHint: 'stw' as const },
      { id: 'CID_Scrapped_Hero', name: 'Old Hero' },
      { id: 'CID_DoNotShip_01', name: 'Secret' },
      { id: 'EID_NPC_ByTheFire', name: 'Hey Now! FOR NPCs', backendType: 'AthenaDance' },
      { id: 'EID_HightowerTomato_NPC', name: 'Hover', backendType: 'AthenaDance' },
      { id: 'CID_001_Athena_Commando_F_Default', name: 'Recruit', backendType: 'AthenaCharacter' },
      { id: 'CID_Icon_PH', name: 'Cool', iconUrl: 'https://example.com/T_Icon_PH.png' },
    ]) {
      const dec = evaluatePurgeCandidate(bad);
      assert.equal(dec.purged, true, `Expected ${bad.id} (${bad.name}) to be purged`);
    }
  });

  it('purges unobtainable STW Tier-6 dev materials while keeping Tier 1–5', () => {
    for (const bad of [
      { id: 'Ingredient:Ingredient_Crystal_Rainbow_Crystal', name: 'Rainbow Crystal', categoryHint: 'stw' as const },
      { id: 'Ingredient:Ingredient_Ore_Spectrolite', name: 'Spectrolite Ore', categoryHint: 'stw' as const },
      { id: 'Ingredient:Ingredient_Crystal_Moonglow', name: 'Moonglow Crystal', categoryHint: 'stw' as const },
      { id: 'Ingredient:Ingredient_Vindertech_Mechanical_Parts', name: 'Vindertech Mechanical Parts', categoryHint: 'stw' as const },
      { id: 'Ingredient:Ingredient_Honey', name: 'Honey', categoryHint: 'stw' as const },
    ]) {
      assert.equal(evaluatePurgeCandidate(bad).purged, true, `Expected ${bad.name} to be purged`);
    }

    assert.equal(
      evaluatePurgeCandidate({
        id: 'Ingredient:Ingredient_Crystal_Sunbeam',
        name: 'Sunbeam Crystal',
        categoryHint: 'stw',
        hasRetailRelease: true,
      }).purged,
      false,
    );
  });

  it('causes zero false positives on legitimate released items', () => {
    for (const good of [
      { id: 'sid_placeholder_649', templateId: 'SparksSong:sid_placeholder_649', name: 'Scary Monsters and Nice Sprites — Skrillex', backendType: 'SparksSong', hasShopHistory: true, iconUrl: 'https://fortnite.gg/img/items/19510/icon.png', requireIcon: true, requireProvenance: true },
      { id: 'sprite_honey', name: 'Honey Sprite', backendType: 'AthenaCharacter', hasIntroduction: true, requireProvenance: true },
      { id: 'CID_692_Athena_Commando_M_HenchmanTough', name: 'Brutus', backendType: 'AthenaCharacter', hasIntroduction: true, requireProvenance: true },
      { id: 'CID_049_Athena_Commando_M_HolidayGingerbread', name: 'Merry Marauder', backendType: 'AthenaCharacter', hasShopHistory: true, requireProvenance: true },
      { id: 'Umbrella_RankedTandem', name: "Fame 'Brella", backendType: 'AthenaGlider', hasIntroduction: true, requireProvenance: true },
      { id: 'CID_A_102_Athena_Commando_M_AssembleL', name: 'Lok-Bot', backendType: 'AthenaCharacter', hasIntroduction: true, requireProvenance: true },
    ]) {
      assert.equal(evaluatePurgeCandidate(good).purged, false, `Unexpected false positive on ${good.id}`);
    }
  });

  it('strips unpublished CosmeticVariantToken options and dev Alteration perks', () => {
    const vRes = sanitizeCosmeticVariants([
      {
        channel: 'Progressive',
        options: [
          { tag: 'Stage1', name: 'Default' },
          { tag: 'Stage2_Unreleased', name: 'TBD Style', isReleased: false },
          { tag: 'Stage3_Encrypted', name: 'Encrypted Style' },
        ],
      },
    ]);
    assert.equal(vRes.strippedCount, 2);
    assert.equal(vRes.kept[0]?.options?.length, 1);

    const aRes = sanitizeStwAlterations([
      'Alteration:AID_Att_CriticalChance_T05',
      'Alteration:AID_Dev_God_Mode_T05',
      'Alteration:AID_Legacy_Double_Element_Fire',
    ], { isOnlineProgression: true });
    assert.equal(aRes.strippedCount, 2);
    assert.deepEqual(aRes.kept, ['Alteration:AID_Att_CriticalChance_T05']);
  });

  it('rejects bundles containing a purged item and provides safe slot fallbacks', () => {
    const res = evaluateBundleIntegrity([
      { id: 'CID_028_Athena_Commando_F', name: 'Renegade Raider', hasShopHistory: true },
      { id: 'CID_Unreleased_TBD', name: 'TBD', hasShopHistory: false },
    ]);
    assert.equal(res.ok, false);
    assert.equal(res.purgedChildren.length, 1);
    assert.ok(getSafeFallbackForSlot('character').startsWith('AthenaCharacter:'));
  });
});

describe('lockerCheckerV2 high-precision engine', () => {
  it('classifies OG edit styles and hardware exclusives as Tier 1', () => {
    const skull = classifyExclusivityAndStyles('CID_030_Athena_Commando_M_Halloween', 'Skull Trooper', 1, 2, true, null);
    assert.equal(skull.tier, 1);
    assert.ok(skull.ogBadges.includes('PURPLE'));

    const galaxy = classifyExclusivityAndStyles('CID_175_Athena_Commando_M_Celestial', 'Galaxy', 5, 0, true, null);
    assert.equal(galaxy.tier, 1);
    assert.ok(galaxy.ogBadges.includes('HARDWARE'));
  });

  it('encrypts and decrypts Device Auth secrets with AES-256-GCM', () => {
    const enc = encryptDeviceAuthSecret({ deviceId: 'dev_12345', secret: 'super_secret_token' });
    assert.ok(enc.iv && enc.tag && enc.ciphertext);
    const dec = decryptDeviceAuthSecret(enc);
    assert.deepEqual(dec, { deviceId: 'dev_12345', secret: 'super_secret_token' });
  });

  it('builds masked reports and renders crisp 2K composite PNGs for summary and stw views', async () => {
    const report = buildFullCheckerReport({
      viewMode: 'summary',
      privacyOverride: { hideName: true, hideAccountId: true, hideVbucks: true },
    });
    assert.equal(report.account.displayName, 'Hidden Player');
    assert.ok(report.account.accountId.includes('••••'));
    assert.equal(report.account.vbucks, 0);

    const png = await renderCheckerCompositePng({ viewMode: 'summary' });
    assert.equal(png.width, 2048);
    assert.ok(png.buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])));

    const stwPng = await renderCheckerCompositePng({ viewMode: 'stw' });
    assert.equal(stwPng.width, 2048);
    assert.ok(stwPng.buffer.length > 10_000);
  });
});
