import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isAuthorizedDiscordAdmin,
  isMutatingAdminCommand,
  isOwnerOnlyCommand,
  isStrictOwnerDiscordUser,
  mapChapterToBuildVersion,
  runCommandAgainstVault,
} from './discordGateway.ts';
import {
  isPrivateLanIpv4,
  isSupportedBuildVersion,
  normalizeDeviceId,
} from './vaultStore.ts';

test('isAuthorizedDiscordAdmin allows configured DISCORD_OWNER_ID', () => {
  const env = { DISCORD_OWNER_ID: '123456789012345678' } as NodeJS.ProcessEnv;
  assert.equal(
    isAuthorizedDiscordAdmin(
      { member: { permissions: '0', user: { id: '123456789012345678' } } },
      env,
    ),
    true,
  );
  assert.equal(
    isAuthorizedDiscordAdmin(
      { member: { permissions: '0', user: { id: '999999999999999999' } } },
      env,
    ),
    false,
  );
});

test('isAuthorizedDiscordAdmin allows PROJECTR_DEV_DISCORD_IDS list members', () => {
  const env = {
    PROJECTR_DEV_DISCORD_IDS: '111, 222 ,333',
  } as NodeJS.ProcessEnv;
  assert.equal(
    isAuthorizedDiscordAdmin({ user: { id: '222' } }, env),
    true,
  );
  assert.equal(
    isAuthorizedDiscordAdmin({ user: { id: '444' } }, env),
    false,
  );
});

test('isAuthorizedDiscordAdmin checks guild ADMINISTRATOR bit (0x8) safely', () => {
  const emptyEnv = {} as NodeJS.ProcessEnv;
  // 0x8 = 8 (ADMINISTRATOR)
  assert.equal(
    isAuthorizedDiscordAdmin({ member: { permissions: '8', user: { id: '5' } } }, emptyEnv),
    true,
  );
  // Combined BigInt permissions including 0x8
  assert.equal(
    isAuthorizedDiscordAdmin(
      { member: { permissions: '1099511627784', user: { id: '5' } } },
      emptyEnv,
    ),
    true,
  );
  // Missing 0x8 bit (e.g. SEND_MESSAGES = 2048)
  assert.equal(
    isAuthorizedDiscordAdmin({ member: { permissions: '2048', user: { id: '5' } } }, emptyEnv),
    false,
  );
  // Malformed permissions string fails closed
  assert.equal(
    isAuthorizedDiscordAdmin({ member: { permissions: 'not-a-number', user: { id: '5' } } }, emptyEnv),
    false,
  );
});

test('isAuthorizedDiscordAdmin allows non-guild fallback only when no allowlist env is set', () => {
  assert.equal(isAuthorizedDiscordAdmin({ user: { id: '1' } }, {} as NodeJS.ProcessEnv), true);
  assert.equal(
    isAuthorizedDiscordAdmin(
      { user: { id: '1' } },
      { DISCORD_OWNER_ID: '2' } as NodeJS.ProcessEnv,
    ),
    false,
  );
});

test('isMutatingAdminCommand flags mutating commands and locker mode toggles only', () => {
  assert.equal(isMutatingAdminCommand('chapter', []), true);
  assert.equal(isMutatingAdminCommand('season', []), true);
  assert.equal(isMutatingAdminCommand('lockout', []), true);
  assert.equal(isMutatingAdminCommand('grant', []), true);
  assert.equal(isMutatingAdminCommand('vbucks', []), true);
  assert.equal(isMutatingAdminCommand('peely', []), true);
  assert.equal(isMutatingAdminCommand('launcher', []), true);
  assert.equal(isMutatingAdminCommand('platform', []), true);
  assert.equal(isMutatingAdminCommand('locker', [{ name: 'mode', value: 'unlock_all' }]), true);
  assert.equal(isMutatingAdminCommand('locker', [{ name: 'theme', value: 'ak47' }]), false);
  assert.equal(isMutatingAdminCommand('revoke', []), true);
  assert.equal(isMutatingAdminCommand('shop-rotate', []), true);
  assert.equal(isMutatingAdminCommand('event', []), true);
  assert.equal(isMutatingAdminCommand('playlist', []), true);
  assert.equal(isMutatingAdminCommand('owner', []), true);
  assert.equal(isMutatingAdminCommand('status', []), false);
  assert.equal(isMutatingAdminCommand('shop', []), false);
  assert.equal(isMutatingAdminCommand('presets', []), false);
  assert.equal(isMutatingAdminCommand('backpack', []), false);
  assert.equal(isMutatingAdminCommand('claim', []), false);
  assert.equal(isMutatingAdminCommand('stwshop', []), false);
  assert.equal(isMutatingAdminCommand('stw-quests', []), false);
  assert.equal(isMutatingAdminCommand('sites', []), false);
  assert.equal(isMutatingAdminCommand('dataminer', []), false);
});

test('runCommandAgainstVault handles presets, backpack, claim, stwshop, and stw-quests', () => {
  const presets = runCommandAgainstVault('presets', [], 'tester');
  assert.match(presets.title, /BR Locker Presets/);
  assert.match(presets.description, /\*\*Outfit:\*\*/);

  const backpack = runCommandAgainstVault('backpack', [], 'tester');
  assert.match(backpack.title, /STW Backpack & Storage/);

  const claim = runCommandAgainstVault('claim', [{ name: 'type', value: 'alerts' }], 'tester');
  assert.match(claim.title, /Save the World Claim \(alerts\)/);

  const stwshop = runCommandAgainstVault('stwshop', [{ name: 'action', value: 'view' }], 'tester');
  assert.match(stwshop.title, /Save the World Shop \(view\)/);

  const quests = runCommandAgainstVault('stw-quests', [{ name: 'mode', value: 'detail' }], 'tester');
  assert.match(quests.title, /Save the World Quest Log/);
  assert.match(quests.description, /Twine Peaks/);
});

test('mapChapterToBuildVersion maps Chapters 1–8 and rejects out-of-range values', () => {
  assert.equal(mapChapterToBuildVersion(1), '10.40');
  assert.equal(mapChapterToBuildVersion(2), '12.61');
  assert.equal(mapChapterToBuildVersion(5), '31.40');
  assert.equal(mapChapterToBuildVersion(8), '44.10');
  assert.equal(mapChapterToBuildVersion(0), null);
  assert.equal(mapChapterToBuildVersion(9), null);
});

test('vaultStore validation helpers accept valid builds, LAN IPs, and device aliases', () => {
  assert.equal(isSupportedBuildVersion('OT6.5'), true);
  assert.equal(isSupportedBuildVersion('31.40'), true);
  assert.equal(isSupportedBuildVersion('44.10'), true);
  assert.equal(isSupportedBuildVersion('99.00'), false);

  assert.equal(isPrivateLanIpv4('127.0.0.1'), true);
  assert.equal(isPrivateLanIpv4('192.168.1.42'), true);
  assert.equal(isPrivateLanIpv4('10.0.0.5'), true);
  assert.equal(isPrivateLanIpv4('172.16.4.9'), true);
  assert.equal(isPrivateLanIpv4('8.8.8.8'), false);
  assert.equal(isPrivateLanIpv4('172.32.0.1'), false);

  assert.equal(normalizeDeviceId('steamdeck'), 'handheld_linux');
  assert.equal(normalizeDeviceId('ps5'), 'ps5_jailbroken');
  assert.equal(normalizeDeviceId('crostini'), 'chromebook');
  assert.equal(normalizeDeviceId('switch2'), 'switch2_party_bridge');
  assert.equal(normalizeDeviceId('unknown_toaster'), null);
});

test('isOwnerOnlyCommand and isStrictOwnerDiscordUser enforce strict owner allowlist', () => {
  assert.equal(isOwnerOnlyCommand('owner'), true);
  assert.equal(isOwnerOnlyCommand('sites'), false);
  assert.equal(isOwnerOnlyCommand('shop-rotate'), false);

  const emptyEnv = {} as NodeJS.ProcessEnv;
  assert.equal(
    isStrictOwnerDiscordUser({ member: { permissions: '8', user: { id: '555' } } }, emptyEnv),
    false,
  );

  const ownerEnv = { DISCORD_OWNER_ID: '123456789' } as NodeJS.ProcessEnv;
  assert.equal(
    isStrictOwnerDiscordUser({ member: { permissions: '0', user: { id: '123456789' } } }, ownerEnv),
    true,
  );
  // Even guild ADMINISTRATOR cannot run /owner if their ID does not match allowlist.
  assert.equal(
    isStrictOwnerDiscordUser({ member: { permissions: '8', user: { id: '999999999' } } }, ownerEnv),
    false,
  );

  const devListEnv = { PROJECTR_DEV_DISCORD_IDS: '111, 222' } as NodeJS.ProcessEnv;
  assert.equal(isStrictOwnerDiscordUser({ user: { id: '222' } }, devListEnv), true);
  assert.equal(
    isStrictOwnerDiscordUser({ member: { permissions: '8', user: { id: '333' } } }, devListEnv),
    false,
  );
});

test('runCommandAgainstVault handles sites, dataminer, owner overview, and input validation', () => {
  const sites = runCommandAgainstVault('sites', [], 'tester');
  assert.match(sites.title, /Static Sites & Releases/);
  assert.match(sites.description, /sssssssfhhtgrfeg\.github\.io\/Project-Rv1-1\.0\//);
  assert.match(sites.description, /sssssssfhhtgrfeg\.github\.io\/Project-Rv1-1\.0\/offline\//);
  assert.doesNotMatch(sites.description, /\/dev\b|ais-dev|DevCommandCenter/i);

  const dataminer = runCommandAgainstVault('dataminer', [], 'tester');
  assert.match(dataminer.title, /Dataminer & Showcase Studio/);
  assert.match(dataminer.description, /Main AES Key:/);

  const ownerOverview = runCommandAgainstVault('owner', [{ name: 'action', value: 'overview' }], 'owner');
  assert.equal(ownerOverview.ephemeral, true);
  assert.match(ownerOverview.title, /Owner Private Overview/);
  assert.doesNotMatch(ownerOverview.description, /\/dev\b|ais-dev/i);

  const badEvent = runCommandAgainstVault(
    'event',
    [
      { name: 'name', value: '../bad' },
      { name: 'active', value: true },
    ],
    'tester',
  );
  assert.equal(badEvent.title, 'Invalid Event Name');

  const badPlaylist = runCommandAgainstVault(
    'playlist',
    [{ name: 'playlist_id', value: 'bad playlist!' }],
    'tester',
  );
  assert.equal(badPlaylist.title, 'Invalid Playlist ID');
});

test('all Discord commands return real official Fortnite PNG thumbnails with zero /dev leaks', async () => {
  const { FORTNITE_PNGS, resolveCosmeticPngUrl } = await import('./fortniteAssets.ts');

  const commandsToCheck: Array<[string, Array<{ name: string; value?: string | number | boolean }>]> = [
    ['status', []],
    ['stats', []],
    ['season', [{ name: 'version', value: 'invalid' }]],
    ['chapter', [{ name: 'number', value: 99 }]],
    ['launcher', [{ name: 'action', value: 'status' }]],
    ['grant', [{ name: 'template_id', value: '' }]],
    ['revoke', [{ name: 'template_id', value: '' }]],
    ['shop', [{ name: 'rotate', value: false }]],
    ['stw', []],
    ['shield', []],
    ['platform', [{ name: 'device', value: 'invalid_device' }]],
    ['presets', []],
    ['backpack', []],
    ['claim', [{ name: 'type', value: 'all' }]],
    ['stwshop', [{ name: 'action', value: 'view' }]],
    ['stw-quests', [{ name: 'mode', value: 'view' }]],
    ['sites', []],
    ['dataminer', []],
    ['event', [{ name: 'name', value: '../bad' }, { name: 'active', value: true }]],
    ['playlist', [{ name: 'playlist_id', value: 'bad!' }]],
    ['owner', [{ name: 'action', value: 'overview' }]],
  ];

  for (const [name, opts] of commandsToCheck) {
    const reply = runCommandAgainstVault(name, opts, 'tester');
    assert.ok(reply.thumbnail?.url, `Command /${name} must include a thumbnail URL`);
    assert.match(reply.thumbnail.url, /^https:\/\/(fortnite-api\.com|fortnite\.gg)\/.*\.png$/i);
    assert.doesNotMatch(reply.description, /\/dev\b|ais-dev|DevCommandCenter/i);
  }

  const shop = runCommandAgainstVault('shop', [{ name: 'rotate', value: false }], 'tester');
  assert.ok(Array.isArray(shop.extraEmbeds) && shop.extraEmbeds.length > 0);
  for (const e of shop.extraEmbeds) {
    assert.match(e.thumbnail?.url || '', /^https:\/\/(fortnite-api\.com|fortnite\.gg)\/.*\.png$/i);
  }

  const presets = runCommandAgainstVault('presets', [], 'tester');
  assert.equal(presets.extraEmbeds?.length, 6);
  for (const e of presets.extraEmbeds || []) {
    assert.match(e.thumbnail?.url || '', /^https:\/\/(fortnite-api\.com|fortnite\.gg)\/.*\.png$/i);
  }

  const stw = runCommandAgainstVault('stw', [], 'tester');
  assert.ok(Array.isArray(stw.extraEmbeds) && stw.extraEmbeds.length === 2);

  // Legacy vault IDs resolve to real verified Fortnite-API PNG URLs
  assert.equal(resolveCosmeticPngUrl('AthenaCharacter:CID_690_Athena_Commando_M_Midas_Gold'), FORTNITE_PNGS.midas);
  assert.equal(resolveCosmeticPngUrl('AthenaCharacter:CID_028_Athena_Commando_F_RenegadeRaider'), FORTNITE_PNGS.renegadeRaider);
  assert.equal(resolveCosmeticPngUrl('AthenaCharacter:CID_563_Athena_Commando_M_8Ball'), FORTNITE_PNGS.eightBall);
  assert.equal(resolveCosmeticPngUrl('AthenaPickaxe:Pickaxe_ID_178_StarWand'), FORTNITE_PNGS.starWand);
});

test('/fngg returns the Founder embed and an Open in Fortnite.gg link button', async () => {
  const originalFetch = globalThis.fetch;
  const originalAdmin = process.env['PROJECTR_ADMIN_ADDR'];
  const requestedUrls: string[] = [];
  process.env['PROJECTR_ADMIN_ADDR'] = '127.0.0.1:3553';
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    requestedUrls.push(url);
    return new Response(
      JSON.stringify({
        ok: true,
        accountId: 'ProjectR_OfflineUser',
        displayName: 'ProjectRUser',
        created: '2017-09-12T00:00:00.000Z',
        vbucks: 1000000,
        accountLevel: 1000,
        lifetimeWins: 0,
        bookLevel: 1000,
        exportedCount: 16254,
        unmappedCount: 78,
        url: 'https://fortnite.gg/my-locker?items=abc',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;
  try {
    const { runFnggCommand } = await import('./discordGateway.ts');
    const reply = await runFnggCommand([], 'tester');
    assert.match(reply.embed.title, /Fortnite\.gg/);
    assert.match(reply.embed.description, /First Played:\*\* `Sep 12, 2017`/);
    assert.match(reply.embed.description, /Exported Items:\*\* `16254`/);
    assert.match(reply.embed.description, /V-Bucks:\*\* `1000000`/);
    const row = reply.components?.[0];
    assert.equal(row?.type, 1);
    assert.equal(row?.components[0]?.type, 2);
    assert.equal(row?.components[0]?.style, 5);
    assert.equal(row?.components[0]?.label, 'Open in Fortnite.gg');
    assert.equal(row?.components[0]?.url, 'https://fortnite.gg/my-locker?items=abc');
    assert.equal(
      requestedUrls[0],
      'http://127.0.0.1:3553/api/project/accounts/ProjectR_OfflineUser/fngg-link',
    );

    const named = await runFnggCommand([{ name: 'user', value: 'ProjectRUser' }], 'tester');
    assert.match(named.embed.title, /Fortnite\.gg/);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalAdmin === undefined) delete process.env['PROJECTR_ADMIN_ADDR'];
    else process.env['PROJECTR_ADMIN_ADDR'] = originalAdmin;
  }
});
