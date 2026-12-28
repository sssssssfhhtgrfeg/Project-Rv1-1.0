import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  connectEpicAccount,
  exportAthenaJsonForAccount,
  getEpicBridgeStatus,
  resolveBackendAccount,
} from './epicBridge.ts';
import { buildFnggLinkForAccount } from './fnggLink.ts';
import { startLocalBackendRuntime, stopLocalBackendRuntime } from './localBackendRuntime.ts';

const DATA_DIR = path.resolve(process.cwd(), 'ProjectR_Data');
const SNAPSHOT_FILES = [
  path.join(DATA_DIR, 'device_auth_accounts.enc.json'),
  path.join(DATA_DIR, 'portal_vault.json'),
  path.join(DATA_DIR, 'athena.json'),
  path.join(DATA_DIR, 'athena_profile.json'),
];

function snapshotFiles(): Map<string, string | null> {
  const snap = new Map<string, string | null>();
  for (const file of SNAPSHOT_FILES) {
    snap.set(file, fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
  }
  return snap;
}

function restoreFiles(snap: Map<string, string | null>): void {
  for (const [file, content] of snap.entries()) {
    if (content === null) {
      if (fs.existsSync(file)) fs.rmSync(file, { force: true });
    } else {
      fs.writeFileSync(file, content, 'utf8');
    }
  }
}

test('epicBridge connects Epic ID, encrypts device auth, filters unreleased JSON items, and serves local backend + fngg', async () => {
  const snap = snapshotFiles();
  const prevHttp = process.env['PROJECTR_HTTP_ADDR'];
  const prevXmpp = process.env['PROJECTR_XMPP_PORT'];
  const prevAdmin = process.env['PROJECTR_ADMIN_ADDR'];

  const sampleEpicId = '99112233aabbccddeeff001122334455';

  try {
    // 1. Quick-bind an Epic Account ID without touching vault primary displayName
    const quick = await connectEpicAccount({
      mode: 'quick_bind',
      accountId: sampleEpicId,
      displayName: '[EPIC] mcarmiela',
      label: 'Main Epic',
      platform: 'PC',
      bindToBackend: true,
    });
    assert.equal(quick.ok, true);
    assert.equal(quick.accountId, sampleEpicId);
    assert.equal(quick.displayName, '[EPIC] mcarmiela');
    assert.ok(quick.totalProjectRItems > 10000);

    const resolved = resolveBackendAccount();
    assert.equal(resolved.accountId, sampleEpicId);
    assert.equal(resolved.displayName, '[EPIC] mcarmiela');
    assert.equal(resolved.isEpicLinked, true);

    const status = getEpicBridgeStatus();
    assert.equal(status.activeAccount.accountId, sampleEpicId);
    assert.equal(status.vbucks, 250000);

    // 2. Import athena.json with mixed released + TBD/PH unreleased entries and device_auth encryption check
    const rawAthena = JSON.stringify({
      profileChanges: [
        {
          profile: {
            accountId: sampleEpicId,
            items: {
              item1: {
                templateId: 'AthenaCharacter:CID_028_Athena_Commando_F',
                attributes: { favorite: true },
              },
              itemBad1: {
                templateId: 'AthenaCharacter:CID_TBD_Unreleased_Test_01',
                attributes: {},
              },
              itemBad2: {
                templateId: 'AthenaCharacter:CID_PH_Placeholder_Dummy',
                attributes: {},
              },
            },
          },
        },
      ],
    });
    const jsonImport = await connectEpicAccount({
      mode: 'athena_json',
      accountId: sampleEpicId,
      displayName: '[EPIC] mcarmiela',
      jsonText: rawAthena,
      bindToBackend: true,
    });
    assert.equal(jsonImport.ok, true);
    assert.equal(jsonImport.epicOwnedCount, 1);

    // Verify encrypted device auth does not store secrets in plaintext
    const devAuthRes = await connectEpicAccount({
      mode: 'device_auth',
      accountId: sampleEpicId,
      displayName: '[EPIC] mcarmiela',
      deviceId: 'dev_test_id_123',
      secret: 'super_secret_device_auth_token',
      bindToBackend: true,
    });
    assert.equal(devAuthRes.ok, true);
    const encDisk = fs.readFileSync(path.join(DATA_DIR, 'device_auth_accounts.enc.json'), 'utf8');
    assert.equal(encDisk.includes('super_secret_device_auth_token'), false);
    assert.equal(encDisk.includes('dev_test_id_123'), false);

    // 3. Export MCP athena.json and Fortnite.gg link for the Epic ID
    const exported = await exportAthenaJsonForAccount(sampleEpicId);
    assert.equal(exported.accountId, sampleEpicId);
    assert.ok(exported.itemCount > 10000);

    const fngg = await buildFnggLinkForAccount(sampleEpicId);
    assert.equal(fngg.status, 200);
    if (fngg.status === 200) {
      assert.equal(fngg.body.accountId, sampleEpicId);
      assert.equal(fngg.body.displayName, '[EPIC] mcarmiela');
      assert.ok(fngg.body.url.startsWith('https://fortnite.gg/my-locker?items='));
    }

    // 4. Verify localBackendRuntime echoes connected Epic Account ID on OAuth + MCP QueryProfile
    process.env['PROJECTR_HTTP_ADDR'] = '127.0.0.1:14551';
    process.env['PROJECTR_XMPP_PORT'] = '14552';
    process.env['PROJECTR_ADMIN_ADDR'] = '127.0.0.1:14553';
    await startLocalBackendRuntime();

    const oauthRes = await fetch('http://127.0.0.1:14551/account/api/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
      }).toString(),
    });
    assert.equal(oauthRes.status, 200);
    const oauthJson = (await oauthRes.json()) as {
      access_token: string;
      account_id: string;
      displayName: string;
    };
    assert.equal(oauthJson.account_id, sampleEpicId);
    assert.equal(oauthJson.displayName, '[EPIC] mcarmiela');

    const verifyRes = await fetch('http://127.0.0.1:14551/account/api/oauth/verify', {
      headers: { Authorization: `Bearer ${oauthJson.access_token}` },
    });
    assert.equal(verifyRes.status, 200);
    const verifyJson = (await verifyRes.json()) as { account_id: string; displayName: string };
    assert.equal(verifyJson.account_id, sampleEpicId);
    assert.equal(verifyJson.displayName, '[EPIC] mcarmiela');

    const mcpAthenaRes = await fetch(
      `http://127.0.0.1:14551/fortnite/api/game/v2/profile/${sampleEpicId}/client/QueryProfile?profileId=athena&rvn=-1`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${oauthJson.access_token}`,
          'Content-Type': 'application/json',
        },
        body: '{}',
      },
    );
    assert.equal(mcpAthenaRes.status, 200);
    const mcpAthenaJson = (await mcpAthenaRes.json()) as {
      profileChanges?: Array<{ profile?: { accountId?: string; items?: Record<string, unknown> } }>;
    };
    const prof = mcpAthenaJson.profileChanges?.[0]?.profile;
    assert.equal(prof?.accountId, sampleEpicId);
    assert.ok(Object.keys(prof?.items || {}).length > 10000);

    const mcpCcRes = await fetch(
      `http://127.0.0.1:14551/fortnite/api/game/v2/profile/${sampleEpicId}/client/QueryProfile?profileId=common_core&rvn=-1`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${oauthJson.access_token}`,
          'Content-Type': 'application/json',
        },
        body: '{}',
      },
    );
    assert.equal(mcpCcRes.status, 200);
    const mcpCcJson = (await mcpCcRes.json()) as {
      profileChanges?: Array<{
        profile?: {
          accountId?: string;
          items?: Record<string, { quantity?: number }>;
        };
      }>;
    };
    const ccProf = mcpCcJson.profileChanges?.[0]?.profile;
    assert.equal(ccProf?.accountId, sampleEpicId);
    assert.equal(ccProf?.items?.['Currency:MtxPurchased']?.quantity, 250000);
  } finally {
    await stopLocalBackendRuntime().catch(() => {});
    if (prevHttp === undefined) delete process.env['PROJECTR_HTTP_ADDR'];
    else process.env['PROJECTR_HTTP_ADDR'] = prevHttp;
    if (prevXmpp === undefined) delete process.env['PROJECTR_XMPP_PORT'];
    else process.env['PROJECTR_XMPP_PORT'] = prevXmpp;
    if (prevAdmin === undefined) delete process.env['PROJECTR_ADMIN_ADDR'];
    else process.env['PROJECTR_ADMIN_ADDR'] = prevAdmin;
    restoreFiles(snap);
  }
});
