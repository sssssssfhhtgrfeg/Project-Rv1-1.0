import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';
import { getVault, toggleVaultArchive, toggleVaultFavorite } from './vaultStore.ts';
import { buildVaultAthenaProfile, getCosmeticIndex } from './lockerChecker.ts';
import { buildFnggExportPayload } from './fnggExporter.ts';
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
  assert.equal(profileObj.profileChanges[0].profile.created, '2017-09-12T00:00:00.000Z');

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
  assert.equal(vault.athenaCreated, '2017-09-12T00:00:00.000Z');
});

test('Fortnite.gg exporter produces valid https://fortnite.gg... link, omits unreleased items, and roundtrips raw DEFLATE', () => {
  const vault = {
    ...getVault(),
    grantedItems: [
      ...getVault().grantedItems,
      {
        templateId: 'AthenaCharacter:CID_DevOnly_Unreleased_Test',
        name: 'Unreleased Test Skin',
        category: 'Outfit' as const,
        rarity: 'Epic' as const,
        seasonAdded: '44.10',
        grantedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
  };
  const mockItemMap: Record<string, number> = {
    'AthenaCharacter:CID_001_Athena_Commando_F_Default': 1,
    'AthenaCharacter:CID_017_Athena_Commando_M_AerialAssault': 17,
    'AthenaCharacter:CID_017_Athena_Commando_M': 17,
    'AthenaCharacter:CID_028_Athena_Commando_F_RenegadeRaider': 28,
    'AthenaCharacter:CID_035_Athena_Commando_M_Medieval': 35,
    'AthenaCharacter:CID_DevOnly_Unreleased_Test': 999999,
    'AthenaPickaxe:DefaultPickaxe': 100,
    'AthenaGlider:DefaultGlider': 200,
    'Token:founderpack_standard': 901,
  };
  if (vault.equipped?.character) {
    mockItemMap[vault.equipped.character] = 17;
  }

  const result = buildFnggExportPayload(vault, mockItemMap);
  assert.equal(result.ok, true);
  assert.ok(result.url.startsWith('https://fortnite.gg'));
  assert.ok(result.exported_count > 0);

  const encoded = result.url.slice('https://fortnite.gg'.length);
  assert.ok(encoded.length > 10);
  assert.equal(encoded.includes('+'), false);
  assert.equal(encoded.includes('/'), false);
  assert.equal(encoded.includes('='), false);

  const compressedBuffer = Buffer.from(encoded, 'base64url');
  const inflatedJson = zlib.inflateRawSync(compressedBuffer).toString('utf8');
  const parsed = JSON.parse(inflatedJson) as {
    v: number;
    items: number[];
    created: string;
    vbucks: number;
    level: number;
  };

  assert.equal(parsed.created, '2017-09-12T00:00:00.000Z');
  assert.equal(parsed.vbucks, vault.vbucks);
  assert.equal(parsed.level, vault.battlePassLevel);
  assert.ok(Array.isArray(parsed.items));
  assert.ok(parsed.items.includes(17));
  assert.ok(parsed.items.includes(901));
  assert.equal(parsed.items.includes(999999), false);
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
