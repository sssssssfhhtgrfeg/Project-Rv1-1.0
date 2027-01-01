import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GITHUB_REPO_URL,
  MULTIPLAYER_SITE_URL,
  OFFLINE_SITE_URL,
  ONLINE_SITE_URL,
  PROJECT_SITES,
  RELEASE_HIGHLIGHTS,
  RELEASE_VERSION,
  getDisplayHost,
  isLocalEndpoint,
  resolveSiteHref,
} from './releaseInfo';

test('PROJECT_SITES includes clean static Multiplayer Site, Offline Site, and GitHub URLs', () => {
  assert.equal(PROJECT_SITES.length, 3);
  const ids = PROJECT_SITES.map((s) => s.id);
  assert.deepEqual(ids, ['online_site', 'offline_site', 'github_repo']);

  assert.equal(ONLINE_SITE_URL, 'https://sssssssfhhtgrfeg.github.io/Project-Rv1-1.0/');
  assert.equal(MULTIPLAYER_SITE_URL, 'https://sssssssfhhtgrfeg.github.io/Project-Rv1-1.0/multiplayer/');
  assert.equal(OFFLINE_SITE_URL, 'https://sssssssfhhtgrfeg.github.io/Project-Rv1-1.0/offline/');
  assert.equal(GITHUB_REPO_URL, 'https://github.com/sssssssfhhtgrfeg/Project-Rv1-1.0');

  for (const site of PROJECT_SITES) {
    assert.ok(site.shortLabel.length > 0 && site.shortLabel.length <= 16);
    assert.ok(site.url.startsWith('https://'));
    assert.doesNotMatch(site.url, /ais-pre-|ais-dev-|127\.0\.0\.1:3000/);
    assert.ok(getDisplayHost(site.url).length > 0);
  }

  assert.equal(resolveSiteHref(PROJECT_SITES[0]), './multiplayer/');
  assert.equal(resolveSiteHref(PROJECT_SITES[1]), './offline/');
  assert.equal(resolveSiteHref(PROJECT_SITES[2]), GITHUB_REPO_URL);
});

test('isLocalEndpoint distinguishes local/file URLs from hosted HTTPS portals', () => {
  assert.equal(isLocalEndpoint('http://127.0.0.1:3000'), true);
  assert.equal(isLocalEndpoint('http://localhost:3000'), true);
  assert.equal(isLocalEndpoint('file:///ProjectR/offline/index.html'), true);
  assert.equal(isLocalEndpoint(ONLINE_SITE_URL), false);
  assert.equal(isLocalEndpoint(OFFLINE_SITE_URL), false);
});

test('getDisplayHost preserves meaningful static site paths', () => {
  assert.equal(getDisplayHost(ONLINE_SITE_URL), 'sssssssfhhtgrfeg.github.io/Project-Rv1-1.0');
  assert.equal(getDisplayHost(OFFLINE_SITE_URL), 'sssssssfhhtgrfeg.github.io/Project-Rv1-1.0/offline');
});

test('RELEASE_HIGHLIGHTS documents the V4 massive overhaul (v44.10 parity, banners, Infinite Royale, STW)', () => {
  assert.equal(RELEASE_VERSION, 'V4.0.0');
  assert.equal(RELEASE_HIGHLIGHTS.length, 3);
  const combined = RELEASE_HIGHLIGHTS.map((h) => `${h.title} ${h.summary}`).join(' ');
  assert.match(combined, /v44\.10/);
  assert.match(combined, /Creative 1\.0/);
  assert.match(combined, /banner catalog/i);
  assert.match(combined, /Infinite Royale/);
  assert.match(combined, /survivors/i);
  assert.match(combined, /Unlock All \+ STW/);
});
