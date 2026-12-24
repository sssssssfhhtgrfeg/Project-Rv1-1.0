import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import {
  LocalVoiceRelay,
  encodeWsFrame,
  issueVoiceRoomToken,
  sanitizeVoiceId,
  verifyVoiceRoomToken,
} from './voiceRelay.ts';

function startTestServer() {
  const app = express();
  app.use(express.json());
  const relay = new LocalVoiceRelay();
  relay.registerHttpRoutes(app);
  const server = http.createServer(app);
  relay.attachToServer(server);
  return new Promise<{ server: http.Server; baseUrl: string; wsBaseUrl: string; relay: LocalVoiceRelay }>(
    (resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        assert(addr && typeof addr !== 'string');
        resolve({
          server,
          baseUrl: `http://127.0.0.1:${addr.port}`,
          wsBaseUrl: `ws://127.0.0.1:${addr.port}`,
          relay,
        });
      });
    },
  );
}

function waitForOpen(ws: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    const onOpen = () => {
      cleanup();
      resolve();
    };
    const onErr = (err: Event) => {
      cleanup();
      reject(err);
    };
    const cleanup = () => {
      ws.removeEventListener('open', onOpen);
      ws.removeEventListener('error', onErr);
    };
    ws.addEventListener('open', onOpen);
    ws.addEventListener('error', onErr);
  });
}

function expectBinaryMessage(ws: WebSocket, timeoutMs = 1500): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.removeEventListener('message', onMsg);
      reject(new Error('Timed out waiting for binary audio frame'));
    }, timeoutMs);
    const onMsg = async (ev: MessageEvent) => {
      clearTimeout(timer);
      ws.removeEventListener('message', onMsg);
      if (ev.data instanceof ArrayBuffer) {
        resolve(new Uint8Array(ev.data));
      } else if (ev.data instanceof Blob) {
        resolve(new Uint8Array(await ev.data.arrayBuffer()));
      } else if (ArrayBuffer.isView(ev.data)) {
        resolve(new Uint8Array(ev.data.buffer, ev.data.byteOffset, ev.data.byteLength));
      } else {
        reject(new Error(`Unexpected message type: ${typeof ev.data}`));
      }
    };
    ws.addEventListener('message', onMsg);
  });
}

function expectNoMessage(ws: WebSocket, waitMs = 200): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.removeEventListener('message', onMsg);
      resolve();
    }, waitMs);
    const onMsg = () => {
      clearTimeout(timer);
      ws.removeEventListener('message', onMsg);
      reject(new Error('Expected no audio frame to be relayed'));
    };
    ws.addEventListener('message', onMsg);
  });
}

test('sanitizeVoiceId, token issuing/verification, and WS frame encoder', () => {
  assert.equal(sanitizeVoiceId('squad_alpha-01.test'), 'squad_alpha-01.test');
  assert.equal(sanitizeVoiceId('bad room/id'), null);
  assert.equal(sanitizeVoiceId(''), null);

  const now = 1_700_000_000_000;
  const tok = issueVoiceRoomToken('room_1', 'peer_a', now);
  assert.deepEqual(verifyVoiceRoomToken(tok, 'room_1', now + 1000), { ok: true, accountId: 'peer_a' });
  assert.deepEqual(verifyVoiceRoomToken(tok, 'room_other', now + 1000), { ok: false });
  assert.deepEqual(verifyVoiceRoomToken(`${tok}x`, 'room_1', now + 1000), { ok: false });
  assert.deepEqual(verifyVoiceRoomToken(tok, 'room_1', now + 2 * 60 * 60 * 1000), { ok: false });

  const frame = encodeWsFrame(0x2, Buffer.from([1, 2, 3, 4]));
  assert.equal(frame[0], 0x82);
  assert.equal(frame[1], 4);
  assert.deepEqual([...frame.subarray(2)], [1, 2, 3, 4]);
});

test('local voice relay enforces HMAC tokens, relays binary audio, honors mute/deafen, and supports leave', async () => {
  const { server, baseUrl, wsBaseUrl } = await startTestServer();
  let wsA: WebSocket | undefined;
  let wsB: WebSocket | undefined;
  try {
    // Join two peers
    const joinARes = await fetch(`${baseUrl}/api/voice/rooms/squad_1/join`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ accountId: 'peer_a', displayName: 'Alpha' }),
    });
    assert.equal(joinARes.status, 200);
    const joinA = (await joinARes.json()) as { ok: boolean; token: string; participantCount: number };
    assert.equal(joinA.ok, true);
    assert.equal(joinA.participantCount, 1);

    const joinBRes = await fetch(`${baseUrl}/api/voice/rooms/squad_1/join`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ accountId: 'peer_b', displayName: 'Bravo' }),
    });
    assert.equal(joinBRes.status, 200);
    const joinB = (await joinBRes.json()) as { ok: boolean; token: string; participantCount: number };
    assert.equal(joinB.participantCount, 2);

    // Invalid token rejected with WebSocket error/close
    const badWs = new WebSocket(`${wsBaseUrl}/ws/voice?room=squad_1&token=invalid.token`);
    await new Promise<void>((resolve) => {
      badWs.addEventListener('error', () => resolve(), { once: true });
      badWs.addEventListener('close', () => resolve(), { once: true });
    });
    assert.notEqual(badWs.readyState, WebSocket.OPEN);

    // Connect both valid peers
    wsA = new WebSocket(`${wsBaseUrl}/ws/voice?room=squad_1&token=${encodeURIComponent(joinA.token)}`);
    wsB = new WebSocket(`${wsBaseUrl}/ws/voice?room=squad_1&token=${encodeURIComponent(joinB.token)}`);
    await Promise.all([waitForOpen(wsA), waitForOpen(wsB)]);

    const snapRes = await fetch(`${baseUrl}/api/voice/rooms/squad_1`);
    assert.equal(snapRes.status, 200);
    const snap = (await snapRes.json()) as { connectedSockets: number; participantCount: number };
    assert.equal(snap.participantCount, 2);
    assert.equal(snap.connectedSockets, 2);

    // Binary audio frame flows peer_a -> peer_b unchanged
    const payload = new Uint8Array([0xde, 0xad, 0xbe, 0xef, 0x01, 0x02, 0x03]);
    const receivedPromise = expectBinaryMessage(wsB);
    wsA.send(payload);
    const received = await receivedPromise;
    assert.deepEqual([...received], [...payload]);

    // Mute peer_a via HTTP -> frames dropped
    const muteRes = await fetch(`${baseUrl}/api/voice/rooms/squad_1/mute`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ accountId: 'peer_a', muted: true }),
    });
    assert.equal(muteRes.status, 200);
    const dropCheck = expectNoMessage(wsB, 200);
    wsA.send(new Uint8Array([0xaa, 0xbb]));
    await dropCheck;

    // Unmute peer_a, deafen peer_b -> frames blocked for peer_b
    await fetch(`${baseUrl}/api/voice/rooms/squad_1/mute`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ accountId: 'peer_a', muted: false }),
    });
    await fetch(`${baseUrl}/api/voice/rooms/squad_1/mute`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ accountId: 'peer_b', deafened: true }),
    });
    const deafCheck = expectNoMessage(wsB, 200);
    wsA.send(new Uint8Array([0xcc, 0xdd]));
    await deafCheck;

    // Undeafen peer_b -> audio flows again
    await fetch(`${baseUrl}/api/voice/rooms/squad_1/mute`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ accountId: 'peer_b', deafened: false }),
    });
    const payload2 = new Uint8Array([0x11, 0x22, 0x33]);
    const received2Promise = expectBinaryMessage(wsB);
    wsA.send(payload2);
    const received2 = await received2Promise;
    assert.deepEqual([...received2], [...payload2]);

    // Leave peer_a and peer_b
    const leaveARes = await fetch(`${baseUrl}/api/voice/rooms/squad_1/leave`, {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ accountId: 'peer_a' }),
    });
    assert.equal(leaveARes.status, 200);
    assert.equal(((await leaveARes.json()) as { ok: boolean }).ok, true);

    const leaveBRes = await fetch(`${baseUrl}/api/voice/rooms/squad_1/leave`, {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ accountId: 'peer_b' }),
    });
    assert.equal(leaveBRes.status, 200);

    const goneRes = await fetch(`${baseUrl}/api/voice/rooms/squad_1`);
    assert.equal(goneRes.status, 404);
  } finally {
    wsA?.close();
    wsB?.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
