import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ATHENA_CREATED_MILESTONE_ISO,
  buildFnggLinkForAccount,
  decodeFnggPayload,
  encodeFnggPayload,
  FORTNITE_GG_LOCKER_URL_PREFIX,
} from './fnggLink.ts';

test('fngg payload uses raw DEFLATE + Base64URL and round-trips metadata', () => {
  const payload = '2017-09-12T00:00:00.000Z,vb=1000000,al=1000,lw=42,bl=1000,nm=Tester,253,8,119';
  const encoded = encodeFnggPayload(payload);
  assert.match(encoded, /^[A-Za-z0-9_-]+$/);
  const bytes = Buffer.from(encoded, 'base64url');
  const looksLikeZlib =
    bytes.length >= 2 &&
    (bytes[0] & 0x0f) === 8 &&
    (((bytes[0] << 8) | bytes[1]) % 31) === 0;
  assert.equal(looksLikeZlib, false);
  assert.equal(decodeFnggPayload(encoded), payload);
});

test('built-in fngg exporter builds a Fortnite.gg link for the local portal locker', async () => {
  const result = await buildFnggLinkForAccount('ProjectR_OfflineUser');
  if (result.status !== 200) {
    throw new Error(`expected 200, got ${result.status}: ${result.body.error}`);
  }
  assert.equal(result.body.ok, true);
  assert.ok(result.body.url.startsWith(FORTNITE_GG_LOCKER_URL_PREFIX));
  assert.equal(result.body.created, ATHENA_CREATED_MILESTONE_ISO);
  assert.ok(result.body.exportedCount > 0);
  const decoded = decodeFnggPayload(result.body.url.slice(FORTNITE_GG_LOCKER_URL_PREFIX.length));
  const [created, vb, al, lw, bl] = decoded.split(',');
  assert.equal(created, ATHENA_CREATED_MILESTONE_ISO);
  assert.match(vb, /^vb=\d+$/);
  assert.match(al, /^al=\d+$/);
  assert.match(lw, /^lw=\d+$/);
  assert.match(bl, /^bl=\d+$/);
  assert.ok(decoded.includes('nm='));

  const unknown = await buildFnggLinkForAccount('SomeUnknownAccount');
  assert.equal(unknown.status, 404);
});
