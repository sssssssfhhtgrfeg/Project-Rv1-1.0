import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  applyStwSandboxMax,
  fetchAndCacheStwPng,
  getItemsForStwBundle,
  grantStwBundleToVault,
  inspectStwExclusiveItem,
  isStwUnreleasedOrDevItem,
  listFilteredStwExclusives,
  renderStwExclusivesShowcaseCard,
  validateStwSchematicPerks,
} from './stwExclusives.ts';
import { getVault, updateVault } from './vaultStore.ts';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

let priorVaultExists = false;
let priorVaultRaw = '';
const vaultPath = path.resolve(process.cwd(), 'ProjectR_Data', 'portal_vault.json');

before(() => {
  priorVaultExists = fs.existsSync(vaultPath);
  if (priorVaultExists) {
    priorVaultRaw = fs.readFileSync(vaultPath, 'utf8');
  }
});

after(() => {
  if (priorVaultExists) {
    fs.writeFileSync(vaultPath, priorVaultRaw, 'utf8');
  } else if (fs.existsSync(vaultPath)) {
    fs.unlinkSync(vaultPath);
  }
});

describe('STW Rare, Founder & Exclusive Catalog + Filter Audit', () => {
  it('excludes all DevOnly, TestItem, Prototype, STW.Unobtainable, and non-retail entries', () => {
    const filtered = listFilteredStwExclusives();
    assert.ok(filtered.length >= 60, `Expected full retail catalog (>=60 items), got ${filtered.length}`);

    for (const item of filtered) {
      assert.equal(isStwUnreleasedOrDevItem(item), false, `Item leaked through filter: ${item.templateId}`);
      assert.equal(item.hasRetailRelease, true);
      assert.equal(item.pngUrl.toLowerCase().endsWith('.png'), true, `Non-PNG icon URL: ${item.pngUrl}`);
    }

    assert.equal(
      isStwUnreleasedOrDevItem({
        templateId: 'Schematic:SID_TestItem_Prototype_DevOnly',
        name: 'Test Shotgun',
        tags: ['STW.Unobtainable', 'DevOnly'],
        hasRetailRelease: false,
      }),
      true,
    );
    assert.equal(inspectStwExclusiveItem('DevOnly_Prototype_Gun'), null);
  });

  it('grants founders_ultimate (Nocturno, 4 Limited pairs, BR cross-mode cosmetics) without duplicates', () => {
    updateVault((v) => {
      v.progressionMode = 'progression';
      v.grantedItems = [];
    });

    const first = grantStwBundleToVault('founders_ultimate', {
      actor: 'UnitTest',
      isOnlineProgression: true,
    });
    assert.ok(first.grantedCount > 0);
    assert.equal(first.skippedDuplicates, 0);

    const vault = getVault();
    const ids = new Set(vault.grantedItems.map((g) => g.templateId));

    // Nocturno + 4 Limited Weapon Schematics + Cross-mode BR cosmetics
    assert.ok(ids.has('Schematic:SID_Assault_Auto_Founders_SR_Ore_T05'));
    assert.ok(ids.has('Schematic:SID_Assault_FoundersDrumroll_R_Ore_T05'));
    assert.ok(ids.has('Schematic:SID_Shotgun_FoundersDeconstructor_R_Ore_T05'));
    assert.ok(ids.has('Schematic:SID_Pistol_FoundersQuickshot_R_Ore_T05'));
    assert.ok(ids.has('Schematic:SID_Sword_FoundersBlazingMasamune_R_Ore_T05'));
    assert.ok(ids.has('AthenaCharacter:CID_095_Athena_Commando_M_Founder'));
    assert.ok(ids.has('AthenaCharacter:CID_096_Athena_Commando_F_Founder'));
    assert.ok(ids.has('AthenaGlider:Umbrella_Founders'));
    assert.ok(ids.has('AthenaDance:EID_RideThePony_Athena'));

    // Re-grant produces 0 new items and skips duplicates cleanly
    const second = grantStwBundleToVault('founders_ultimate', {
      actor: 'UnitTest',
      isOnlineProgression: true,
    });
    assert.equal(second.grantedCount, 0);
    assert.ok(second.skippedDuplicates >= getItemsForStwBundle('founders_ultimate').length);
  });

  it('blocks modded >PL144, 6x perks, double-element & legacy perks in Online Progression while allowing Offline/Sandbox', () => {
    const doubleElem = ['Aid_Att_Element_Fire_T05', 'Aid_Att_Element_Energy_T05'];
    assert.equal(validateStwSchematicPerks(doubleElem, 130, true).ok, false);
    assert.equal(validateStwSchematicPerks(doubleElem, 130, false).ok, true);

    const modded144Plus = ['Aid_Att_Damage_T05', 'Aid_Att_Element_Energy_T05'];
    assert.equal(validateStwSchematicPerks(modded144Plus, 145, true).ok, false);
    assert.equal(validateStwSchematicPerks(modded144Plus, 144, true).ok, true);

    const sixIdenticalPerks = ['Aid_Att_Damage_T05', 'Aid_Att_Damage_T05', 'Aid_Att_Damage_T05', 'Aid_Att_Damage_T05', 'Aid_Att_Damage_T05', 'Aid_Att_Damage_T05'];
    assert.equal(validateStwSchematicPerks(sixIdenticalPerks, 130, true).ok, false);
    assert.equal(validateStwSchematicPerks(sixIdenticalPerks, 130, false).ok, true);

    const sevenPerkSlots = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'];
    assert.equal(validateStwSchematicPerks(sevenPerkSlots, 130, true).ok, false);
    assert.equal(validateStwSchematicPerks(sevenPerkSlots, 130, false).ok, true);
  });

  it('rejects .webp icon URLs and renders composite showcase PNG with valid magic bytes', async () => {
    const webpResult = await fetchAndCacheStwPng('founders', 'bad_webp_test', 'https://fortnite-api.com/test.webp');
    assert.equal(webpResult, null);

    const nocturno = inspectStwExclusiveItem('Nocturno');
    assert.ok(nocturno);
    const items = getItemsForStwBundle('storm_king_mythics');
    assert.equal(items.length, 5);

    const card = await renderStwExclusivesShowcaseCard({
      title: 'STW Storm King Mythics',
      subtitle: '5 Verified Mythic Schematics',
      items,
      maxTiles: 5,
    });
    assert.ok(card.buffer.length > 1000);
    assert.deepEqual(card.buffer.subarray(0, 8), PNG_MAGIC);
    assert.equal(path.extname(card.filename), '.png');
  });

  it('maxes STW inventory, 5/5 Storm King Mythics, PL 145 Squads & Offline/Sandbox Modded presets cleanly', () => {
    assert.throws(
      () =>
        applyStwSandboxMax({
          includeModdedSandbox: true,
          isOnlineProgression: true,
          actor: 'UnitTest',
        }),
      /blocked in Online Progression/i,
    );

    updateVault((v) => {
      v.progressionMode = 'unlock_all';
    });
    const maxed = applyStwSandboxMax({
      includeModdedSandbox: true,
      isOnlineProgression: false,
      actor: 'UnitTest',
    });
    assert.equal(maxed.ok, true);
    assert.equal(maxed.powerLevel, 145);
    assert.equal(maxed.mythicsCount, 5);
    assert.equal(maxed.squadCount, 8);
    assert.equal(maxed.slottedSurvivors, 64);
    assert.ok(maxed.moddedSandboxCount >= 3);

    const vault = getVault();
    assert.equal(vault.stwPowerLevel, 145);
    assert.equal(vault.stwTwinePeaksUnlocked, true);
    assert.ok(vault.stwMaxProfile);
    assert.equal(vault.stwMaxProfile?.survivorSquads.length, 8);
    assert.equal(vault.stwMaxProfile?.fortStats.total, 3240);
  });
});
