import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import http from 'node:http';
import test from 'node:test';
import {
  isAuthorizedDiscordAdmin,
  isMutatingAdminCommand,
  mapChapterToBuildVersion,
} from './discordGateway.ts';
import { isSupportedBuildVersion } from './vaultStore.ts';

test('UDP loopback datagram integration handles PING -> PONG roundtrip', async () => {
  const server = dgram.createSocket('udp4');
  await new Promise<void>((resolve) => server.bind(0, '127.0.0.1', () => resolve()));
  const addr = server.address();

  server.on('message', (msg, rinfo) => {
    if (msg.toString('utf8') === 'PING') {
      server.send('PONG', rinfo.port, rinfo.address);
    }
  });

  const client = dgram.createSocket('udp4');
  try {
    const reply = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('UDP PONG timeout')), 2000);
      client.once('message', (buf) => {
        clearTimeout(timer);
        resolve(buf.toString('utf8'));
      });
      client.send('PING', addr.port, '127.0.0.1');
    });
    assert.equal(reply, 'PONG');
  } finally {
    client.close();
    server.close();
  }
});

test('HTTP loopback integration enforces admin auth boundary on simulated /lockout route', async () => {
  const env = { DISCORD_OWNER_ID: 'owner-1' } as NodeJS.ProcessEnv;
  const server = http.createServer((req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', version: mapChapterToBuildVersion(5) }));
      return;
    }
    if (req.url === '/admin/lockout' && req.method === 'POST') {
      const userId = String(req.headers['x-discord-user-id'] || '');
      const allowed = isMutatingAdminCommand('lockout', [])
        ? isAuthorizedDiscordAdmin({ user: { id: userId } }, env)
        : true;
      res.writeHead(allowed ? 200 : 403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: allowed }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const base = `http://127.0.0.1:${addr.port}`;

  try {
    const healthRes = await fetch(`${base}/health`);
    assert.equal(healthRes.status, 200);
    const healthBody = (await healthRes.json()) as { version: string };
    assert.equal(isSupportedBuildVersion(healthBody.version), true);

    const deniedRes = await fetch(`${base}/admin/lockout`, {
      method: 'POST',
      headers: { 'x-discord-user-id': 'intruder' },
    });
    assert.equal(deniedRes.status, 403);

    const allowedRes = await fetch(`${base}/admin/lockout`, {
      method: 'POST',
      headers: { 'x-discord-user-id': 'owner-1' },
    });
    assert.equal(allowedRes.status, 200);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
