import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROJECT_SITES,
  RELEASE_HIGHLIGHTS,
  RELEASE_VERSION,
  getDisplayHost,
  isLocalEndpoint,
} from './releaseInfo';

test('PROJECT_SITES includes Shared Portal, Dev Preview, Local :3000, and GitHub with valid URLs', () => {
  assert.equal(PROJECT_SITES.length, 4);
  const ids = PROJECT_SITES.map((s) => s.id);
  assert.deepEqual(ids, ['shared_portal', 'dev_portal', 'local_portal', 'github_repo']);

  for (const site of PROJECT_SITES) {
    assert.ok(site.shortLabel.length > 0 && site.shortLabel.length <= 16);
    assert.ok(site.url.startsWith('https://') || site.url.startsWith('http://'));
    assert.ok(getDisplayHost(site.url).length > 0);
  }
});

test('isLocalEndpoint distinguishes localhost endpoints from hosted HTTPS portals', () => {
  assert.equal(isLocalEndpoint('http://127.0.0.1:3000'), true);
  assert.equal(isLocalEndpoint('http://localhost:3000'), true);
  assert.equal(
    isLocalEndpoint('https://ais-pre-qny4v62g3xo37anylnsgqy-447113671978.us-west2.run.app'),
    false,
  );
  assert.equal(
    isLocalEndpoint('https://ais-dev-qny4v62g3xo37anylnsgqy-447113671978.us-west2.run.app'),
    false,
  );
});

test('RELEASE_HIGHLIGHTS documents Creative 1.0, asset scanning/vaults, and updater/AI/voice', () => {
  assert.equal(RELEASE_VERSION, 'V.01.20');
  assert.equal(RELEASE_HIGHLIGHTS.length, 3);
  const combined = RELEASE_HIGHLIGHTS.map((h) => `${h.title} ${h.summary}`).join(' ');
  assert.match(combined, /Creative 1\.0/);
  assert.match(combined, /25/);
  assert.match(combined, /XXXX-XXXX-XXXX/);
  assert.match(combined, /SHA256SUMS\.txt/);
});
