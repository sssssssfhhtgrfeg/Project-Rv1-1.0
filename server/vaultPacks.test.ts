import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { VAULT_PACKS, findVaultPack } from '../src/lib/vaultPacks.ts';
import { buyVaultPack, getVault, updateVault } from './vaultStore.ts';

const VAULT_FILE = path.resolve(process.cwd(), 'ProjectR_Data', 'portal_vault.json');

function preserveVaultFile(): () => void {
  const backup = fs.existsSync(VAULT_FILE) ? fs.readFileSync(VAULT_FILE, 'utf8') : null;
  return () => {
    if (backup === null) {
      try { fs.unlinkSync(VAULT_FILE); } catch { /* ignore */ }
    } else {
      fs.mkdirSync(path.dirname(VAULT_FILE), { recursive: true });
      fs.writeFileSync(VAULT_FILE, backup);
    }
  };
}

test('vault packs keep original price but every pack is free', () => {
  assert.ok(VAULT_PACKS.length >= 8);
  for (const pack of VAULT_PACKS) {
    assert.ok(pack.priceCents > 0, `${pack.id} keeps an original price`);
    assert.match(pack.priceLabel, /\$/, `${pack.id} shows an original price label`);
    assert.ok(['V-Bucks', 'Packs', 'Crew'].includes(pack.section));
  }
  assert.ok(findVaultPack('free_vbucks_13500'));
  assert.ok(findVaultPack('free_starter_pack'));
  assert.ok(findVaultPack('free_level_up_pack'));
  assert.ok(findVaultPack('free_crew_pack'));
  assert.equal(findVaultPack('missing_pack'), undefined);
});

test('buying a free V-Bucks pack adds V-Bucks and clamps at the portal cap', () => {
  const restore = preserveVaultFile();
  try {
    updateVault((v) => {
      v.vbucks = 1000;
    }, 'test');
    const result = buyVaultPack('free_vbucks_13500', 'test');
    assert.equal(result.ok, true);
    assert.equal(result.boughtTitle, '13,500 V-Bucks');
    assert.equal(result.vault.vbucks, 14_500);
    // Repeatable.
    const again = buyVaultPack('free_vbucks_13500', 'test');
    assert.equal(again.ok, true);
    assert.equal(again.vault.vbucks, 28_000);
    // Clamp to 1,000,000.
    updateVault((v) => {
      v.vbucks = 995_000;
    }, 'test');
    const capped = buyVaultPack('free_vbucks_13500', 'test');
    assert.equal(capped.ok, true);
    assert.equal(capped.vault.vbucks, 1_000_000);
  } finally {
    restore();
  }
});

test('buying packs, Crew and Level Up grants items once and adds Battle Pass levels', () => {
  const restore = preserveVaultFile();
  try {
    updateVault((v) => {
      v.vbucks = 500;
      v.battlePassLevel = 10;
      v.xp = 0;
      v.grantedItems = [];
    }, 'test');
    const crew = buyVaultPack('free_crew_pack', 'test');
    assert.equal(crew.ok, true);
    assert.equal(crew.vault.vbucks, 1_500);
    assert.ok(crew.vault.grantedItems.some((i) => i.templateId === 'AthenaCharacter:CID_C5S4_Gwenpool_Backport'));
    const countAfterCrew = crew.vault.grantedItems.length;
    const crewAgain = buyVaultPack('free_crew_pack', 'test');
    assert.equal(crewAgain.vault.grantedItems.length, countAfterCrew, 'cosmetics are not duplicated');
    assert.equal(crewAgain.vault.vbucks, 2_500, 'V-Bucks are still added');

    const levelUp = buyVaultPack('free_level_up_pack', 'test');
    assert.equal(levelUp.ok, true);
    assert.equal(levelUp.vault.battlePassLevel, 35);
    assert.ok(levelUp.vault.xp >= 25 * 80_000);

    const starter = buyVaultPack('free_starter_pack', 'test');
    assert.equal(starter.ok, true);
    assert.equal(starter.vault.vbucks, 3_100);
    assert.ok(starter.vault.grantedItems.some((i) => i.name === 'Black Knight'));

    const quest = buyVaultPack('free_quest_pack', 'test');
    assert.equal(quest.ok, true);
    assert.ok(quest.vault.grantedItems.some((i) => i.templateId === 'AthenaItemWrap:Wrap_253_NeonParty'));

    assert.equal(buyVaultPack('missing_pack', 'test').ok, false);
    assert.equal(getVault().vbucks, 5_900);
  } finally {
    restore();
  }
});
