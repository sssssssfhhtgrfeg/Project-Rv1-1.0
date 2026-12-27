import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { isPinkPlaceholderIconBuffer, isPlaceholderIconUrl } from './phIconDetector.ts';
import {
  MAX_BACKPACK_SLOTS,
  MAX_STORAGE_SLOTS,
  adaptSnapshotForBuild,
  applyStwCrossEraMaxToVault,
  buildStwMaxSnapshot,
  filterAndDedupeStwCatalog,
  getVerifiedReleasedStwCatalog,
  isOnlineProgressionBlocked,
  renderStwSummaryCardPng,
  resetStwCrossEraInventoryInVault,
  resolveStwEra,
} from './stwCrossEraMax.ts';
import { getVault } from './vaultStore.ts';

test('isPlaceholderIconUrl rejects known PH / EM placeholder asset tokens', () => {
  assert.equal(isPlaceholderIconUrl('https://fortnite-api.com/images/T_Placeholder_Item.png'), true);
  assert.equal(isPlaceholderIconUrl('T_Icon_PH_Test.png'), true);
  assert.equal(isPlaceholderIconUrl('https://example.com/missing_icon.png'), true);
  assert.equal(isPlaceholderIconUrl('WID_Assault_Auto_PH_01'), true);
  assert.equal(isPlaceholderIconUrl('AthenaEmoji:Emoji_100APlus'), true);
  assert.equal(isPlaceholderIconUrl('https://fortnite-api.com/images/cosmetics/br/emoji_gg/icon.png'), true);
  assert.equal(isPlaceholderIconUrl('https://fortnite-api.com/images/cosmetics/br/cid_028_athena_commando_f/icon.png'), false);
});

test('isPinkPlaceholderIconBuffer detects synthetic hot-pink PH placeholder and ignores normal shaded pink icons', async () => {
  // Synthetic hot-pink (#FF00FF) square with crisp white "PH" lettering
  const phSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128">
    <rect width="128" height="128" fill="#ff00ff"/>
    <text x="64" y="84" text-anchor="middle" fill="#ffffff" font-family="sans-serif" font-size="64" font-weight="900">PH</text>
  </svg>`;
  const phBuf = await sharp(Buffer.from(phSvg)).png().toBuffer();
  assert.equal(await isPinkPlaceholderIconBuffer(phBuf), true);

  // Solid hot-magenta block with no text
  const solidMagenta = await sharp({
    create: { width: 64, height: 64, channels: 4, background: { r: 255, g: 0, b: 220, alpha: 1 } },
  }).png().toBuffer();
  assert.equal(await isPinkPlaceholderIconBuffer(solidMagenta), true);

  // Negative control: shaded, richly detailed pink/blue cosmetic gradient should NOT be flagged
  const shadedSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128">
    <defs>
      <radialGradient id="g" cx="50%" cy="35%" r="65%">
        <stop offset="0%" stop-color="#f472b6"/>
        <stop offset="45%" stop-color="#9333ea"/>
        <stop offset="100%" stop-color="#0f172a"/>
      </radialGradient>
    </defs>
    <rect width="128" height="128" fill="url(#g)"/>
    <circle cx="64" cy="54" r="28" fill="#38bdf8"/>
    <rect x="40" y="86" width="48" height="24" rx="6" fill="#fbbf24"/>
  </svg>`;
  const shadedBuf = await sharp(Buffer.from(shadedSvg)).png().toBuffer();
  assert.equal(await isPinkPlaceholderIconBuffer(shadedBuf), false);
});

test('STW catalog hygiene: zero TBD, PH, dev, NPC, unreleased, T6/Honey, or duplicate canonical keys and real icons', () => {
  const raw = getVerifiedReleasedStwCatalog();
  const filtered = filterAndDedupeStwCatalog(raw, 99_999_999, true);
  assert.ok(filtered.length > 1000, `Expected full released STW catalog (>1000 items), got ${filtered.length}`);
  const seenKeys = new Set<string>();
  const seenArchetypes = new Set<string>();
  const forbidden = ['tbd', 'placeholder', 'dev_', 'test_', 'npc_', 'boss_', 'husk_', 'mistmonster_', 't_icon_ph', '_ph_', 'missing_icon', '_t06'];
  for (const item of filtered) {
    assert.equal(item.retailReleased, true);
    assert.ok(item.displayName.trim().length > 0);
    assert.notEqual(item.displayName.trim().toLowerCase(), 'honey');
    assert.ok(item.iconUrl && item.iconUrl.toLowerCase().includes('.png'), `Missing PNG iconUrl for ${item.schematicTemplateId}: ${item.iconUrl}`);
    const haystack = `${item.schematicTemplateId} ${item.assetPath} ${item.displayName}`.toLowerCase();
    for (const bad of forbidden) {
      assert.equal(haystack.includes(bad), false, `Forbidden token "${bad}" leaked in ${item.schematicTemplateId}`);
    }
    assert.equal(seenArchetypes.has(item.baseArchetypeId), false, `Duplicate STW archetype detected (expected 1 of each): ${item.baseArchetypeId}`);
    seenArchetypes.add(item.baseArchetypeId);
    const key = `${item.itemType}:${item.baseArchetypeId}:${item.tier}:${item.evolutionPath}:${item.rarity}`;
    assert.equal(seenKeys.has(key), false, `Duplicate canonical key detected: ${key}`);
    seenKeys.add(key);
  }
});

test('buildStwMaxSnapshot is 100% idempotent with deterministic UUIDv5 GUIDs, isolated CB, and 240/160 slot caps', () => {
  const first = buildStwMaxSnapshot('TestAccount_UUIDv5', { buildVersion: '44.10', perkMode: 'legacy_double_element' });
  const second = buildStwMaxSnapshot('TestAccount_UUIDv5', { buildVersion: '44.10', perkMode: 'legacy_double_element' });
  assert.deepEqual(Object.keys(first.campaign).sort(), Object.keys(second.campaign).sort());
  assert.deepEqual(Object.keys(first.collectionBookSchematics0).sort(), Object.keys(second.collectionBookSchematics0).sort());
  assert.deepEqual(Object.keys(first.collectionBookPeople0).sort(), Object.keys(second.collectionBookPeople0).sort());
  assert.ok(first.counts.backpackSlots <= MAX_BACKPACK_SLOTS);
  assert.ok(first.counts.storageSlots <= MAX_STORAGE_SLOTS);

  // Ensure Collection Book GUIDs never collide with campaign GUIDs
  for (const guid of Object.keys(first.collectionBookSchematics0)) {
    assert.equal(guid in first.campaign, false);
  }
  for (const guid of Object.keys(first.collectionBookPeople0)) {
    assert.equal(guid in first.campaign, false);
  }
});

test('cross-era adapter matrix enforces build caps from Cert-CL-3532353 through v44.10+', () => {
  const base = buildStwMaxSnapshot('EraMatrixUser', { buildVersion: '44.10' });
  assert.equal(resolveStwEra('Cert-CL-3532353').era, 'pre_recombobulator');
  assert.equal(resolveStwEra('4.10').era, 'pre_recombobulator');
  assert.equal(resolveStwEra('10.40').era, 'hero_loadout');
  assert.equal(resolveStwEra('14.60').era, 'ventures_supercharger');
  assert.equal(resolveStwEra('44.10').era, 'ventures_supercharger');

  const early = adaptSnapshotForBuild(base, 'Cert-CL-3532353');
  const mid = adaptSnapshotForBuild(base, '10.40');
  const modern = adaptSnapshotForBuild(base, '44.10');

  assert.ok(early.powerLevel <= 131);
  assert.ok(early.itemPowerLevel <= 130);
  assert.ok(Object.keys(early.campaign).length <= Object.keys(modern.campaign).length);
  assert.ok(mid.powerLevel <= 131);
  assert.ok(mid.itemPowerLevel <= 130);
  assert.equal(modern.powerLevel, 145);
  assert.equal(modern.itemPowerLevel, 144);
});

test('online progression isolation toggles cleanly across apply and reset, and PNG summary card is 1920x1080', async () => {
  const snap = applyStwCrossEraMaxToVault({
    accountId: 'IsolationTestUser',
    buildVersion: '44.10',
    tierMode: 'pl_144',
    perkMode: 'modded_6x_godroll',
    includeFounders: true,
    fillBackpack: true,
    fillStorage: true,
  });
  assert.equal(snap.sandboxLocked, true);
  assert.equal(isOnlineProgressionBlocked(getVault()), true);

  const png = await renderStwSummaryCardPng('IsolationTestUser');
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const meta = await sharp(png).metadata();
  assert.equal(meta.width, 1920);
  assert.equal(meta.height, 1080);

  resetStwCrossEraInventoryInVault();
  assert.equal(isOnlineProgressionBlocked(getVault()), false);
});
