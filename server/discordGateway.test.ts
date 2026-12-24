import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isAuthorizedDiscordAdmin,
  isMutatingAdminCommand,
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
  assert.equal(isMutatingAdminCommand('status', []), false);
  assert.equal(isMutatingAdminCommand('shop', []), false);
  assert.equal(isMutatingAdminCommand('presets', []), false);
  assert.equal(isMutatingAdminCommand('backpack', []), false);
  assert.equal(isMutatingAdminCommand('claim', []), false);
  assert.equal(isMutatingAdminCommand('stwshop', []), false);
  assert.equal(isMutatingAdminCommand('stw-quests', []), false);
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
  assert.equal(normalizeDeviceId('unknown_toaster'), null);
});
