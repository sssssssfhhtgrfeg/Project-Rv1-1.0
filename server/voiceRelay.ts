import crypto from 'node:crypto';
import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import type { Express, Request, Response } from 'express';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_ROOM_PARTICIPANTS = 16;
const MAX_WS_FRAME_BYTES = 64 * 1024;
const TOKEN_TTL_MS = 60 * 60 * 1000;

export interface VoiceParticipant {
  accountId: string;
  displayName: string;
  muted: boolean;
  deafened: boolean;
  speaking: boolean;
  joinedAt: string;
}

interface ConnectedVoicePeer extends VoiceParticipant {
  socket: Duplex;
}

interface VoiceRoom {
  roomId: string;
  createdAt: string;
  participants: Map<string, VoiceParticipant>;
  sockets: Map<string, ConnectedVoicePeer>;
}

const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

function getVoiceSigningSecret(): string {
  const envSecret = process.env['PROJECTR_VOICE_SECRET']?.trim();
  return envSecret && envSecret.length >= 16 ? envSecret : EPHEMERAL_FALLBACK_SECRET;
}

export function sanitizeVoiceId(raw: string): string | null {
  const cleaned = String(raw || '').trim();
  if (!/^[a-zA-Z0-9._-]{1,64}$/.test(cleaned)) {
    return null;
  }
  return cleaned;
}

export function issueVoiceRoomToken(
  roomId: string,
  accountId: string,
  nowMs = Date.now(),
): string {
  const expiresAt = nowMs + TOKEN_TTL_MS;
  const payload = Buffer.from(JSON.stringify({ roomId, accountId, expiresAt }), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getVoiceSigningSecret())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyVoiceRoomToken(
  token: string,
  expectedRoomId: string,
  nowMs = Date.now(),
): { ok: true; accountId: string } | { ok: false } {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return { ok: false };
  const [payload, sig] = parts;
  if (!payload || !sig) return { ok: false };

  const expectedSig = crypto
    .createHmac('sha256', getVoiceSigningSecret())
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return { ok: false };
  }

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      roomId?: string;
      accountId?: string;
      expiresAt?: number;
    };
    if (
      parsed.roomId !== expectedRoomId ||
      typeof parsed.accountId !== 'string' ||
      !parsed.accountId ||
      typeof parsed.expiresAt !== 'number' ||
      parsed.expiresAt < nowMs
    ) {
      return { ok: false };
    }
    return { ok: true, accountId: parsed.accountId };
  } catch {
    return { ok: false };
  }
}

export function encodeWsFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function tryDecodeWsFrame(
  buf: Buffer,
): { opcode: number; payload: Buffer; bytesConsumed: number } | { needMore: true } | { error: string } {
  if (buf.length < 2) return { needMore: true };
  const byte0 = buf[0] ?? 0;
  const byte1 = buf[1] ?? 0;
  const opcode = byte0 & 0x0f;
  const masked = (byte1 & 0x80) !== 0;
  let payloadLen = byte1 & 0x7f;
  let offset = 2;

  if (payloadLen === 126) {
    if (buf.length < 4) return { needMore: true };
    payloadLen = buf.readUInt16BE(2);
    offset = 4;
  } else if (payloadLen === 127) {
    if (buf.length < 10) return { needMore: true };
    const big = buf.readBigUInt64BE(2);
    if (big > BigInt(MAX_WS_FRAME_BYTES)) return { error: 'frame_too_large' };
    payloadLen = Number(big);
    offset = 10;
  }

  if (payloadLen > MAX_WS_FRAME_BYTES) return { error: 'frame_too_large' };
  const maskLen = masked ? 4 : 0;
  const totalLen = offset + maskLen + payloadLen;
  if (buf.length < totalLen) return { needMore: true };

  const out = Buffer.allocUnsafe(payloadLen);
  if (masked) {
    const mask = buf.subarray(offset, offset + 4);
    const body = buf.subarray(offset + 4, totalLen);
    for (let i = 0; i < payloadLen; i += 1) {
      out[i] = (body[i] ?? 0) ^ (mask[i % 4] ?? 0);
    }
  } else {
    buf.copy(out, 0, offset, totalLen);
  }
  return { opcode, payload: out, bytesConsumed: totalLen };
}

export class LocalVoiceRelay {
  private readonly rooms = new Map<string, VoiceRoom>();

  private getOrCreateRoom(roomId: string): VoiceRoom {
    let room = this.rooms.get(roomId);
    if (!room) {
      room = {
        roomId,
        createdAt: new Date().toISOString(),
        participants: new Map(),
        sockets: new Map(),
      };
      this.rooms.set(roomId, room);
    }
    return room;
  }

  joinRoom(
    roomId: string,
    accountId: string,
    displayName?: string,
  ): { ok: true; token: string; participant: VoiceParticipant; participantCount: number } | { ok: false; error: string } {
    const room = this.getOrCreateRoom(roomId);
    if (!room.participants.has(accountId) && room.participants.size >= MAX_ROOM_PARTICIPANTS) {
      return { ok: false, error: 'Room is full (max 16 participants).' };
    }
    const existing = room.participants.get(accountId);
    const participant: VoiceParticipant = existing ?? {
      accountId,
      displayName: (displayName || accountId).slice(0, 48),
      muted: false,
      deafened: false,
      speaking: false,
      joinedAt: new Date().toISOString(),
    };
    room.participants.set(accountId, participant);
    const token = issueVoiceRoomToken(roomId, accountId);
    return { ok: true, token, participant, participantCount: room.participants.size };
  }

  setMuteState(
    roomId: string,
    accountId: string,
    muted?: boolean,
    deafened?: boolean,
  ): VoiceParticipant | null {
    const room = this.rooms.get(roomId);
    const p = room?.participants.get(accountId);
    if (!room || !p) return null;
    if (typeof muted === 'boolean') {
      p.muted = muted;
      if (muted) p.speaking = false;
    }
    if (typeof deafened === 'boolean') {
      p.deafened = deafened;
    }
    const sockPeer = room.sockets.get(accountId);
    if (sockPeer) {
      sockPeer.muted = p.muted;
      sockPeer.deafened = p.deafened;
      sockPeer.speaking = p.speaking;
    }
    return { ...p };
  }

  leaveRoom(roomId: string, accountId: string): boolean {
    const room = this.rooms.get(roomId);
    if (!room) return false;
    const sockPeer = room.sockets.get(accountId);
    if (sockPeer) {
      room.sockets.delete(accountId);
      try {
        sockPeer.socket.end(encodeWsFrame(0x8, Buffer.alloc(0)));
      } catch {
        sockPeer.socket.destroy();
      }
    }
    const removed = room.participants.delete(accountId);
    if (room.participants.size === 0 && room.sockets.size === 0) {
      this.rooms.delete(roomId);
    }
    return removed;
  }

  getRoomSnapshot(roomId: string) {
    const room = this.rooms.get(roomId);
    if (!room) return null;
    return {
      roomId: room.roomId,
      createdAt: room.createdAt,
      participantCount: room.participants.size,
      connectedSockets: room.sockets.size,
      participants: Array.from(room.participants.values()).map((p) => ({ ...p })),
      relayPath: `/ws/voice?room=${encodeURIComponent(room.roomId)}`,
    };
  }

  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (url.pathname !== '/ws/voice') return false;

    const roomId = sanitizeVoiceId(url.searchParams.get('room') || '');
    const token = url.searchParams.get('token') || '';
    const wsKey = req.headers['sec-websocket-key'];

    if (!roomId || typeof wsKey !== 'string' || !wsKey) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return true;
    }

    const verified = verifyVoiceRoomToken(token, roomId);
    if (!verified.ok) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return true;
    }

    const accept = crypto
      .createHash('sha1')
      .update(`${wsKey}${WS_GUID}`)
      .digest('base64');

    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '\r\n',
      ].join('\r\n'),
    );

    const room = this.getOrCreateRoom(roomId);
    const baseParticipant = room.participants.get(verified.accountId) ?? {
      accountId: verified.accountId,
      displayName: verified.accountId,
      muted: false,
      deafened: false,
      speaking: false,
      joinedAt: new Date().toISOString(),
    };
    room.participants.set(verified.accountId, baseParticipant);

    const peer: ConnectedVoicePeer = { ...baseParticipant, socket };
    room.sockets.set(verified.accountId, peer);

    let pending: Buffer = head.length > 0 ? Buffer.from(head) : Buffer.alloc(0);

    const broadcastFrame = (opcode: number, payload: Buffer, senderId: string, isAudio: boolean) => {
      const frame = encodeWsFrame(opcode, payload);
      for (const [peerId, target] of room.sockets) {
        if (peerId === senderId) continue;
        if (isAudio && target.deafened) continue;
        try {
          target.socket.write(frame);
        } catch {
          room.sockets.delete(peerId);
        }
      }
    };

    const onData = (chunk: Buffer) => {
      pending = pending.length > 0 ? Buffer.concat([pending, chunk]) : chunk;
      while (pending.length > 0) {
        const decoded = tryDecodeWsFrame(pending);
        if ('needMore' in decoded) break;
        if ('error' in decoded) {
          socket.end(encodeWsFrame(0x8, Buffer.alloc(0)));
          return;
        }
        pending = pending.subarray(decoded.bytesConsumed);

        if (decoded.opcode === 0x8) {
          socket.end(encodeWsFrame(0x8, Buffer.alloc(0)));
          return;
        }
        if (decoded.opcode === 0x9) {
          socket.write(encodeWsFrame(0xa, decoded.payload));
          continue;
        }
        if (decoded.opcode === 0x2) {
          // Binary audio frame (Opus / PCM): drop when sender is muted.
          if (peer.muted) continue;
          peer.speaking = decoded.payload.length > 0;
          const record = room.participants.get(peer.accountId);
          if (record) record.speaking = peer.speaking;
          broadcastFrame(0x2, decoded.payload, peer.accountId, true);
        } else if (decoded.opcode === 0x1) {
          // Text signaling frame (e.g. mute/speaking toggle JSON)
          try {
            const msg = JSON.parse(decoded.payload.toString('utf8')) as {
              type?: string;
              muted?: boolean;
              deafened?: boolean;
            };
            if (msg.type === 'state') {
              this.setMuteState(roomId, peer.accountId, msg.muted, msg.deafened);
              broadcastFrame(
                0x1,
                Buffer.from(
                  JSON.stringify({
                    type: 'peer_state',
                    accountId: peer.accountId,
                    muted: peer.muted,
                    deafened: peer.deafened,
                  }),
                  'utf8',
                ),
                peer.accountId,
                false,
              );
            }
          } catch {
            // Ignore malformed JSON control messages
          }
        }
      }
    };

    const cleanup = () => {
      const current = room.sockets.get(verified.accountId);
      if (current?.socket === socket) {
        room.sockets.delete(verified.accountId);
      }
      const p = room.participants.get(verified.accountId);
      if (p) p.speaking = false;
    };

    socket.on('data', onData);
    socket.on('close', cleanup);
    socket.on('error', cleanup);
    return true;
  }

  registerHttpRoutes(app: Express): void {
    app.post('/api/voice/rooms/:roomId/join', (req: Request, res: Response) => {
      const roomId = sanitizeVoiceId(String(req.params['roomId'] || ''));
      const accountId = sanitizeVoiceId(String(req.body?.accountId || ''));
      const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName : undefined;
      if (!roomId || !accountId) {
        res.status(400).json({ error: 'Invalid roomId or accountId.' });
        return;
      }
      const joined = this.joinRoom(roomId, accountId, displayName);
      if (!joined.ok) {
        res.status(409).json({ error: joined.error });
        return;
      }
      res.json({
        ok: true,
        roomId,
        token: joined.token,
        participant: joined.participant,
        participantCount: joined.participantCount,
        relayPath: `/ws/voice?room=${encodeURIComponent(roomId)}`,
      });
    });

    app.get('/api/voice/rooms/:roomId', (req: Request, res: Response) => {
      const roomId = sanitizeVoiceId(String(req.params['roomId'] || ''));
      if (!roomId) {
        res.status(400).json({ error: 'Invalid roomId.' });
        return;
      }
      const snap = this.getRoomSnapshot(roomId);
      if (!snap) {
        res.status(404).json({ error: 'Voice room not found.' });
        return;
      }
      res.json(snap);
    });

    app.patch('/api/voice/rooms/:roomId/mute', (req: Request, res: Response) => {
      const roomId = sanitizeVoiceId(String(req.params['roomId'] || ''));
      const accountId = sanitizeVoiceId(String(req.body?.accountId || ''));
      if (!roomId || !accountId) {
        res.status(400).json({ error: 'Invalid roomId or accountId.' });
        return;
      }
      const updated = this.setMuteState(
        roomId,
        accountId,
        typeof req.body?.muted === 'boolean' ? req.body.muted : undefined,
        typeof req.body?.deafened === 'boolean' ? req.body.deafened : undefined,
      );
      if (!updated) {
        res.status(404).json({ error: 'Participant not found in room.' });
        return;
      }
      res.json({ ok: true, participant: updated });
    });

    app.delete('/api/voice/rooms/:roomId/leave', (req: Request, res: Response) => {
      const roomId = sanitizeVoiceId(String(req.params['roomId'] || ''));
      const accountId = sanitizeVoiceId(String(req.body?.accountId || req.query['accountId'] || ''));
      if (!roomId || !accountId) {
        res.status(400).json({ error: 'Invalid roomId or accountId.' });
        return;
      }
      const removed = this.leaveRoom(roomId, accountId);
      res.json({ ok: removed });
    });
  }

  attachToServer(server: HttpServer): void {
    server.on('upgrade', (req, socket, head) => {
      this.handleUpgrade(req, socket, head);
    });
  }
}

export const localVoiceRelay = new LocalVoiceRelay();
