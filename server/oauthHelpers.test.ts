import test from 'node:test';
import assert from 'node:assert/strict';
import { getAppUrl, getRedirectUri } from './oauthHelpers.ts';

test('getAppUrl unwraps Google redirect wrapper links and strips paths', () => {
  const prev = process.env['APP_URL'];
  try {
    process.env['APP_URL'] =
      'https://www.google.com/url?sa=E&q=https%3A%2F%2Fais-dev-qny4v62g3xo37anylnsgqy-447113671978.us-west2.run.app';
    assert.equal(getAppUrl(), 'https://ais-dev-qny4v62g3xo37anylnsgqy-447113671978.us-west2.run.app');
    assert.equal(
      getRedirectUri('/auth/callback'),
      'https://ais-dev-qny4v62g3xo37anylnsgqy-447113671978.us-west2.run.app/auth/callback',
    );

    process.env['APP_URL'] =
      'https://ais-dev-qny4v62g3xo37anylnsgqy-447113671978.us-west2.run.app/dev/';
    assert.equal(getAppUrl(), 'https://ais-dev-qny4v62g3xo37anylnsgqy-447113671978.us-west2.run.app');
  } finally {
    if (prev === undefined) {
      delete process.env['APP_URL'];
    } else {
      process.env['APP_URL'] = prev;
    }
  }
});
