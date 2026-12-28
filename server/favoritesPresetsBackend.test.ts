import assert from 'node:assert/strict';
import test from 'node:test';
import { hasPhMarker, isPhPlaceholderEntry } from './phIconDetector.ts';
import { evaluatePurgeCandidate } from './releasePurge.ts';
import { queryUnreleasedCatalog } from './unreleasedCatalog.ts';
import { localLobbyBotApi } from './lobbyBotsLocal.ts';
import { queryLosslessChecker } from './appleChecker.ts';
import {
  applyCuratedPreset,
  createCustomPreset,
  deleteCustomPreset,
  getVault,
  getVaultArchivedSet,
  getVaultFavoriteSet,
  isVaultItemArchived,
  isVaultItemFavorite,
  toggleVaultArchive,
  toggleVaultFavorite,
  updateCustomPreset,
} from './vaultStore.ts';
import { buildVaultAthenaProfile, getCosmeticIndex } from './lockerChecker.ts';
import { startLocalBackendRuntime, stopLocalBackendRuntime } from './localBackendRuntime.ts';

test('PH and [PH] entries are filtered across detectors, purge, unreleased catalog, checker, and lobby bots', async () => {
  assert.equal(hasPhMarker('[PH] Join Squad'), true);
  assert.equal(hasPhMarker('T_Icon_PH_01'), true);
  assert.equal(hasPhMarker('Phantom Renegade'), false);
  assert.equal(hasPhMarker('Phoenix Force'), false);

  assert.equal(
    isPhPlaceholderEntry({
      id: 'EID_HiFive_JoinAdHocSquads',
      templateId: 'AthenaDance:EID_HiFive_JoinAdHocSquads',
      name: '[PH] Join Squad',
    }),
    true,
  );

  const purgeRes = evaluatePurgeCandidate({
    id: 'CID_Test_PH_001',
    templateId: 'AthenaCharacter:CID_Test_PH_001',
    name: '[PH] Test Outfit',
  });
  assert.equal(purgeRes.purged, true);

  const unreleasedPh = queryUnreleasedCatalog({ q: '[PH]', limit: 50 });
  assert.equal(unreleasedPh.items.length, 0);

  const botCatalogPh = await localLobbyBotApi('GET', '/catalog?category=all&q=[PH]&limit=20');
  assert.equal(botCatalogPh.ok, true);
  const botItems = (botCatalogPh.data['items'] as Array<{ name?: string; templateId?: string }>) || [];
  assert.equal(
    botItems.some((it) => hasPhMarker(it.name || '') || hasPhMarker(it.templateId || '')),
    false,
  );

  const checkerPh = queryLosslessChecker({ search: '[PH]', pageSize: 50 });
  assert.equal(checkerPh.items.length, 0);
});

test('Favorites & Archiving work across Offline, Online, Both scopes and emit into MCP athena profile', async () => {
  const testFavId = 'AthenaCharacter:CID_028_Athena_Commando_F';
  const testArchId = 'AthenaPickaxe:Pickaxe_ID_179_StarWand';

  const prevFavBoth = isVaultItemFavorite(getVault(), testFavId, 'both');
  const prevFavOffline = isVaultItemFavorite(getVault(), testFavId, 'offline');
  const prevFavOnline = isVaultItemFavorite(getVault(), testFavId, 'online');
  const prevArchOffline = isVaultItemArchived(getVault(), testArchId, 'offline');
  const prevArchOnline = isVaultItemArchived(getVault(), testArchId, 'online');

  try {
    const resFav = toggleVaultFavorite(testFavId, { favorite: true, scope: 'both', actor: 'UnitTest' });
    assert.equal(resFav.ok, true);
    assert.equal(isVaultItemFavorite(resFav.vault, testFavId, 'offline'), true);
    assert.equal(isVaultItemFavorite(resFav.vault, testFavId, 'online'), true);
    assert.equal(isVaultItemFavorite(resFav.vault, testFavId, 'both'), true);

    const offOnlyId = 'AthenaGlider:Glider_Warthog';
    const prevOffOnlyOffline = isVaultItemFavorite(getVault(), offOnlyId, 'offline');
    const prevOffOnlyOnline = isVaultItemFavorite(getVault(), offOnlyId, 'online');
    toggleVaultFavorite(offOnlyId, { favorite: false, scope: 'online', actor: 'UnitTest' });
    toggleVaultFavorite(offOnlyId, { favorite: true, scope: 'offline', actor: 'UnitTest' });
    assert.equal(getVaultFavoriteSet(getVault(), 'offline').has(offOnlyId.toLowerCase()), true);
    assert.equal(getVaultFavoriteSet(getVault(), 'online').has(offOnlyId.toLowerCase()), false);
    toggleVaultFavorite(offOnlyId, { favorite: prevOffOnlyOffline, scope: 'offline', actor: 'UnitTest' });
    toggleVaultFavorite(offOnlyId, { favorite: prevOffOnlyOnline, scope: 'online', actor: 'UnitTest' });

    const resArch = toggleVaultArchive(testArchId, { archived: true, scope: 'both', actor: 'UnitTest' });
    assert.equal(resArch.ok, true);
    assert.equal(getVaultArchivedSet(resArch.vault, 'offline').has(testArchId.toLowerCase()), true);
    assert.equal(getVaultArchivedSet(resArch.vault, 'online').has(testArchId.toLowerCase()), true);

    const idx = await getCosmeticIndex(false);
    const { profile } = buildVaultAthenaProfile(idx);
    const items = ((profile['profileChanges'] as Array<Record<string, unknown>>)[0]['profile'] as Record<string, unknown>)[
      'items'
    ] as Record<string, { attributes: Record<string, unknown> }>;

    assert.equal(items[testFavId]?.attributes['favorite'], true);
    assert.equal(items[testArchId]?.attributes['archived'], true);

    const favChecker = queryLosslessChecker({ category: 'all', ownership: 'favorites', search: 'Renegade Raider', pageSize: 100 });
    assert.equal(favChecker.lossless_check.verified, true);
    assert.equal(favChecker.items.some((i) => i.template_id.toLowerCase() === testFavId.toLowerCase()), true);

    const archChecker = queryLosslessChecker({ category: 'all', ownership: 'archived', pageSize: 100 });
    assert.equal(archChecker.lossless_check.verified, true);
    assert.equal(archChecker.items.some((i) => i.template_id.toLowerCase() === testArchId.toLowerCase()), true);
  } finally {
    toggleVaultFavorite(testFavId, { favorite: prevFavOffline, scope: 'offline', actor: 'UnitTestCleanup' });
    toggleVaultFavorite(testFavId, { favorite: prevFavOnline, scope: 'online', actor: 'UnitTestCleanup' });
    if (!prevFavBoth) {
      toggleVaultFavorite(testFavId, { favorite: false, scope: 'both', actor: 'UnitTestCleanup' });
    }
    toggleVaultArchive(testArchId, { archived: prevArchOffline, scope: 'offline', actor: 'UnitTestCleanup' });
    toggleVaultArchive(testArchId, { archived: prevArchOnline, scope: 'online', actor: 'UnitTestCleanup' });
  }
});

test('Custom named presets can be created, renamed, favorited, archived, loaded, and deleted', () => {
  const created = createCustomPreset(
    {
      name: 'OG Sweat Combo',
      scope: 'both',
      loadout: { character: 'AthenaCharacter:CID_028_Athena_Commando_F' },
      isFavorite: true,
    },
    'UnitTest',
  );
  assert.equal(created.ok, true);
  assert.ok(created.preset);
  const presetId = created.preset!.id;

  try {
    const renamed = updateCustomPreset(
      { id: presetId, name: 'Renegade Tournament', isArchived: true },
      'UnitTest',
    );
    assert.equal(renamed.ok, true);
    assert.equal(renamed.preset?.name, 'Renegade Tournament');
    assert.equal(renamed.preset?.isArchived, true);
    assert.equal(renamed.preset?.isFavorite, true);

    const loaded = applyCuratedPreset(presetId, 'UnitTest');
    assert.equal(loaded.ok, true);
    assert.equal(loaded.vault.activePresetId, presetId);
    assert.equal(loaded.vault.equipped.character, 'AthenaCharacter:CID_028_Athena_Commando_F');
  } finally {
    const deleted = deleteCustomPreset(presetId, 'UnitTestCleanup');
    assert.equal(deleted.ok, true);
  }
});

test('Local backend runtime starts, responds to /health, MCP QueryProfile, and Lobby Bot spawn/chat, then stops cleanly', async () => {
  const prevHttp = process.env['PROJECTR_HTTP_ADDR'];
  const prevXmpp = process.env['PROJECTR_XMPP_PORT'];
  const prevAdmin = process.env['PROJECTR_ADMIN_ADDR'];
  process.env['PROJECTR_HTTP_ADDR'] = '127.0.0.1:13551';
  process.env['PROJECTR_XMPP_PORT'] = '13552';
  process.env['PROJECTR_ADMIN_ADDR'] = '127.0.0.1:13553';

  let spawnedBotId: string | null = null;
  try {
    const status = await startLocalBackendRuntime();
    assert.equal(status.running, true);
    assert.equal(status.services.http.listening, true);
    assert.equal(status.services.xmpp.listening, true);
    assert.equal(status.services.admin.listening, true);

    const healthResp = await fetch('http://127.0.0.1:13551/health');
    assert.equal(healthResp.status, 200);
    const healthJson = (await healthResp.json()) as { ok?: boolean; service?: string };
    assert.equal(healthJson.ok, true);

    const mcpResp = await fetch(
      'http://127.0.0.1:13551/fortnite/api/game/v2/profile/ProjectR_Offline_Account/client/QueryProfile?profileId=athena',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
    );
    assert.equal(mcpResp.status, 200);
    const mcpJson = (await mcpResp.json()) as { profileId?: string; itemCount?: number };
    assert.equal(mcpJson.profileId, 'athena');

    const spawnResp = await fetch('http://127.0.0.1:13553/api/lobby-bots/spawn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'virtual', display_name: 'UnitTestLobbyBot' }),
    });
    assert.equal(spawnResp.status, 200);
    const spawnJson = (await spawnResp.json()) as { ok?: boolean; bot?: { id: string } };
    assert.equal(spawnJson.ok, true);
    spawnedBotId = spawnJson.bot?.id || null;
  } finally {
    if (spawnedBotId) {
      await fetch(`http://127.0.0.1:13553/api/lobby-bots/${encodeURIComponent(spawnedBotId)}`, {
        method: 'DELETE',
      }).catch(() => {});
    }
    await stopLocalBackendRuntime();
    if (prevHttp === undefined) delete process.env['PROJECTR_HTTP_ADDR'];
    else process.env['PROJECTR_HTTP_ADDR'] = prevHttp;
    if (prevXmpp === undefined) delete process.env['PROJECTR_XMPP_PORT'];
    else process.env['PROJECTR_XMPP_PORT'] = prevXmpp;
    if (prevAdmin === undefined) delete process.env['PROJECTR_ADMIN_ADDR'];
    else process.env['PROJECTR_ADMIN_ADDR'] = prevAdmin;
  }
});
