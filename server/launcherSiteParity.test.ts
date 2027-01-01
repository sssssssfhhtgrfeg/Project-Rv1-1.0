import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  getPortalMode,
  getVault,
  setPortalMode,
  updateVault,
} from './vaultStore.ts';

const DATA_DIR = path.resolve(process.cwd(), 'ProjectR_Data');
const FILES = [
  path.join(DATA_DIR, 'portal_vault.json'),
  path.join(DATA_DIR, 'portal_vault_online.json'),
  path.join(DATA_DIR, 'portal_mode.json'),
];

function snapshotFiles(): Map<string, string | null> {
  const snap = new Map<string, string | null>();
  for (const file of FILES) {
    snap.set(file, fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
  }
  return snap;
}

function restoreFiles(snap: Map<string, string | null>): void {
  for (const [file, content] of snap.entries()) {
    if (content === null) {
      if (fs.existsSync(file)) fs.rmSync(file, { force: true });
    } else {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content, 'utf8');
    }
  }
}

test('offline and online portal workspaces use separate fresh accounts and vault files', () => {
  const snap = snapshotFiles();
  const originalMode = getPortalMode();
  try {
    for (const file of FILES) {
      if (fs.existsSync(file)) fs.rmSync(file, { force: true });
    }

    const offline = setPortalMode('offline_single_player');
    assert.equal(offline.sessionMode, 'offline_single_player');
    assert.equal(offline.lanHostIp, '127.0.0.1');
    assert.notEqual(offline.accountId, 'ProjectR_Offline_Account');
    assert.notEqual(offline.accountId, 'ProjectR_OfflineUser');
    assert.notEqual(offline.displayName.toLowerCase(), 'mcarmiela');
    assert.ok(offline.accountId.startsWith('ProjectR_Offline_'));

    const online = setPortalMode('online_multiplayer');
    assert.equal(online.sessionMode, 'online_multiplayer');
    assert.ok(online.accountId.startsWith('ProjectR_Online_'));
    assert.notEqual(online.accountId, offline.accountId);
    assert.notEqual(online.displayName, offline.displayName);
    assert.ok(fs.existsSync(path.join(DATA_DIR, 'portal_vault_online.json')));

    updateVault((v) => {
      v.displayName = 'Online Test Name';
      v.vbucks = 4321;
    });
    const offlineAfterOnlineEdit = setPortalMode('offline_single_player');
    assert.equal(offlineAfterOnlineEdit.displayName, offline.displayName);
    assert.notEqual(offlineAfterOnlineEdit.vbucks, 4321);
    assert.equal(offlineAfterOnlineEdit.accountId, offline.accountId);

    updateVault((v) => {
      v.displayName = 'Offline Test Name';
      v.vbucks = 1234;
    });
    const onlineAgain = setPortalMode('online_multiplayer');
    assert.equal(onlineAgain.displayName, 'Online Test Name');
    assert.equal(onlineAgain.vbucks, 4321);
    assert.equal(onlineAgain.accountId, online.accountId);

    const offlineAgain = setPortalMode('offline_single_player');
    assert.equal(offlineAgain.displayName, 'Offline Test Name');
    assert.equal(offlineAgain.vbucks, 1234);
    assert.equal(offlineAgain.accountId, offline.accountId);
    assert.notEqual(offlineAgain.accountId, onlineAgain.accountId);
  } finally {
    restoreFiles(snap);
    setPortalMode(originalMode);
    restoreFiles(snap);
  }
});

test('legacy developer identity in a local portal vault is replaced on load', () => {
  const snap = snapshotFiles();
  const originalMode = getPortalMode();
  try {
    for (const file of FILES) {
      if (fs.existsSync(file)) fs.rmSync(file, { force: true });
    }
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(
      path.join(DATA_DIR, 'portal_vault.json'),
      JSON.stringify({
        accountId: 'ProjectR_Offline_Account',
        displayName: 'mcarmiela',
        buildVersion: '44.10',
        vbucks: 250000,
      }),
      'utf8',
    );
    const migrated = setPortalMode('offline_single_player');
    assert.ok(migrated.accountId.startsWith('ProjectR_Offline_'));
    assert.notEqual(migrated.displayName.toLowerCase(), 'mcarmiela');
    const persisted = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'portal_vault.json'), 'utf8')) as {
      accountId?: string;
      displayName?: string;
      sessionMode?: string;
    };
    assert.equal(persisted.accountId, migrated.accountId);
    assert.equal(persisted.displayName, migrated.displayName);
    assert.equal(persisted.sessionMode, 'offline_single_player');
  } finally {
    restoreFiles(snap);
    setPortalMode(originalMode);
    restoreFiles(snap);
  }
});
