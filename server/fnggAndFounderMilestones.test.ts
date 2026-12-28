import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { getVault, toggleVaultArchive, toggleVaultFavorite } from './vaultStore.ts';
import { buildVaultAthenaProfile, getCosmeticIndex } from './lockerChecker.ts';
import {
  ATHENA_CREATED_MILESTONE_ISO,
  buildFnggLinkForAccount,
  decodeFnggPayload,
  encodeFnggPayload,
  FORTNITE_GG_LOCKER_URL_PREFIX,
  isFnggUnreleasedItemId,
} from './fnggLink.ts';
import { localLobbyBotApi } from './lobbyBotsLocal.ts';

test('athena profile returns earliest founder milestone created: 2017-09-12T00:00:00.000Z and required stats', async () => {
  const index = await getCosmeticIndex(false);
  const built = buildVaultAthenaProfile(index);

  assert.ok(built.profile);
  const profileObj = built.profile as {
    profileId: string;
    profileChanges: Array<{
      profile: {
        created: string;
        stats: {
          attributes: {
            accountLevel?: number;
            level?: number;
            book_level?: number;
            lifetime_wins?: number;
          };
        };
      };
    }>;
  };
  assert.equal(profileObj.profileId, 'athena');
  assert.equal(profileObj.profileChanges[0].profile.created, ATHENA_CREATED_MILESTONE_ISO);

  const attrs = profileObj.profileChanges[0].profile.stats.attributes;
  assert.ok(attrs);
  assert.ok(typeof attrs.accountLevel === 'number' && attrs.accountLevel >= 1);
  assert.ok(typeof attrs.level === 'number' && attrs.level >= 1);
  assert.ok(typeof attrs.book_level === 'number' && attrs.book_level >= 1);
  assert.ok(typeof attrs.lifetime_wins === 'number');
});

test('common_core profile has earliest founder milestone created: 2017-07-25T00:00:00.000Z', () => {
  const vault = getVault();
  assert.equal(vault.commonCoreCreated, '2017-07-25T00:00:00.000Z');
  assert.equal(vault.athenaCreated, ATHENA_CREATED_MILESTONE_ISO);
});

test('Fortnite.gg exporter produces valid https://fortnite.gg/my-locker?items= link and roundtrips raw DEFLATE', async () => {
  const samplePayload = `${ATHENA_CREATED_MILESTONE_ISO},vb=13500,al=100,lw=42,bl=100,nm=Founder,1,16,11`;
  const encoded = encodeFnggPayload(samplePayload);
  assert.match(encoded, /^[A-Za-z0-9_-]+$/);
  assert.equal(decodeFnggPayload(encoded), samplePayload);

  const result = await buildFnggLinkForAccount('ProjectR_OfflineUser');
  assert.equal(result.status, 200);
  if (result.status !== 200) return;

  assert.equal(result.body.ok, true);
  assert.ok(result.body.url.startsWith(FORTNITE_GG_LOCKER_URL_PREFIX));
  assert.equal(result.body.created, ATHENA_CREATED_MILESTONE_ISO);
  assert.ok(typeof result.body.exportedCount === 'number' && result.body.exportedCount > 0);
  assert.ok(typeof result.body.bundleCount === 'number');
  assert.ok(typeof result.body.unmappedCount === 'number');

  const queryPayload = result.body.url.slice(FORTNITE_GG_LOCKER_URL_PREFIX.length);
  assert.equal(queryPayload.includes('+'), false);
  assert.equal(queryPayload.includes('/'), false);
  assert.equal(queryPayload.includes('='), false);

  const decoded = decodeFnggPayload(queryPayload);
  const [created, vb, al, lw, bl, nm] = decoded.split(',');
  assert.equal(created, ATHENA_CREATED_MILESTONE_ISO);
  assert.match(vb, /^vb=\d+$/);
  assert.match(al, /^al=\d+$/);
  assert.match(lw, /^lw=\d+$/);
  assert.match(bl, /^bl=\d+$/);
  assert.match(nm, /^nm=/);
  assert.equal(isFnggUnreleasedItemId('Backpack_BlankSlate'), true);
});

test('vault favorites, archives, and lobby bot catalog reject unreleased cosmetics', async () => {
  const favRes = toggleVaultFavorite('AthenaCharacter:CID_DevOnly_Unreleased_Test', { favorite: true, scope: 'both' });
  assert.equal(favRes.ok, false);
  const archRes = toggleVaultArchive('AthenaCharacter:CID_DevOnly_Unreleased_Test', { archived: true, scope: 'both' });
  assert.equal(archRes.ok, false);

  const botCatalog = await localLobbyBotApi('GET', '/catalog?category=all&q=unreleased&limit=50');
  assert.equal(botCatalog.ok, true);
  const items = (botCatalog.data['items'] as Array<{ name?: string; templateId?: string }>) || [];
  assert.equal(
    items.some((it) => /unreleased|devonly|testitem|do_not_ship/i.test(`${it.name || ''} ${it.templateId || ''}`)),
    false,
  );
});

test('.gitignore includes data/cache/ to avoid committing cached item mappings', () => {
  const gitignore = fs.readFileSync(path.resolve('.gitignore'), 'utf8');
  assert.ok(gitignore.includes('data/cache/'));
});
