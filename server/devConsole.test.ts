import test from 'node:test';
import assert from 'node:assert/strict';
import {
  executeDevCommand,
  isOwnerDiscordUser,
  parseDevCommandLine,
} from './devConsole.ts';

test('isOwnerDiscordUser strictly fails closed when unset or unauthorized', () => {
  assert.deepEqual(isOwnerDiscordUser('', { DISCORD_OWNER_ID: '123' }), {
    authorized: false,
    ownerConfigured: true,
    role: 'guest',
  });
  assert.deepEqual(isOwnerDiscordUser('123', {}), {
    authorized: false,
    ownerConfigured: false,
    role: 'member',
  });
  assert.deepEqual(isOwnerDiscordUser('999', { DISCORD_OWNER_ID: '123' }), {
    authorized: false,
    ownerConfigured: true,
    role: 'member',
  });
});

test('isOwnerDiscordUser allows exact DISCORD_OWNER_ID and PROJECTR_DEV_DISCORD_IDS', () => {
  const env = {
    DISCORD_OWNER_ID: '111222333444555666',
    PROJECTR_DEV_DISCORD_IDS: '777, 888',
  };
  assert.deepEqual(isOwnerDiscordUser('111222333444555666', env), {
    authorized: true,
    ownerConfigured: true,
    role: 'owner',
  });
  assert.deepEqual(isOwnerDiscordUser('888', env), {
    authorized: true,
    ownerConfigured: true,
    role: 'dev',
  });
});

test('parseDevCommandLine parses supported owner commands safely', () => {
  assert.deepEqual(parseDevCommandLine('/vbucks 25000'), {
    command: 'set_vbucks',
    args: { amount: 25000 },
  });
  assert.deepEqual(parseDevCommandLine('/shop rotate'), {
    command: 'rotate_shop',
    args: {},
  });
  assert.deepEqual(parseDevCommandLine('/lockout 15'), {
    command: 'shop_lockout',
    args: { minutes: 15 },
  });
  assert.deepEqual(parseDevCommandLine('/event Event_Test on'), {
    command: 'toggle_event',
    args: { eventName: 'Event_Test', active: true },
  });
  assert.deepEqual(parseDevCommandLine('/build 44.10'), {
    command: 'set_build',
    args: { buildVersion: '44.10' },
  });
  assert.equal(parseDevCommandLine('/rm -rf /'), null);
});

test('executeDevCommand validates invalid inputs without mutating state', () => {
  const badVbucks = executeDevCommand('set_vbucks', { amount: -5 }, 'Test');
  assert.equal(badVbucks.ok, false);

  const badBuild = executeDevCommand('set_build', { buildVersion: '999.99' }, 'Test');
  assert.equal(badBuild.ok, false);

  const badEvent = executeDevCommand('toggle_event', { eventName: '../bad', active: true }, 'Test');
  assert.equal(badEvent.ok, false);

  const badCmd = executeDevCommand('shell_exec', {}, 'Test');
  assert.equal(badCmd.ok, false);
});
