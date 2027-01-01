import crypto from 'node:crypto';
import http, { type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import {
  applyCuratedPreset,
  createCustomPreset,
  deleteCustomPreset,
  equipVaultItem,
  getVault,
  normalizeSyncScope,
  setVaultItemsArchivedBatch,
  setVaultItemsFavoriteBatch,
  toggleVaultFavorite,
  updateCustomPreset,
  updateVault,
  type EquippedLoadout,
} from './vaultStore.ts';
import {
  buildVaultAthenaProfile,
  getCommonCoreBannerItems,
  getCosmeticIndex,
  syncVaultAthenaFile,
} from './lockerChecker.ts';
import {
  localCosmeticIconUrl,
  localLobbyBotApi,
  registerLocalLobbyBotsWs,
} from './lobbyBotsLocal.ts';
import { buildFnggLinkForAccount } from './fnggLink.ts';
import { resolveBackendAccount } from './epicBridge.ts';

export interface BackendServicePortStatus {
  name: 'http' | 'xmpp' | 'admin';
  host: string;
  port: number;
  listening: boolean;
  external?: boolean;
  error?: string | null;
}

export interface LocalBackendStatus {
  running: boolean;
  startedAt: string | null;
  lastError: string | null;
  services: {
    http: BackendServicePortStatus;
    xmpp: BackendServicePortStatus;
    admin: BackendServicePortStatus;
  };
  ports: {
    portal: number;
    http: number;
    xmpp: number;
    admin: number;
  };
}

let httpServerInstance: Server | null = null;
let xmppServerInstance: Server | null = null;
let adminServerInstance: Server | null = null;
let runtimeStartedAt: string | null = null;
let runtimeLastError: string | null = null;
let startPromise: Promise<LocalBackendStatus> | null = null;

function parseAddr(raw: string | undefined, fallbackHost: string, fallbackPort: number): { host: string; port: number } {
  const clean = (raw || '').trim();
  if (!clean) return { host: fallbackHost, port: fallbackPort };
  const idx = clean.lastIndexOf(':');
  if (idx <= 0) {
    const portOnly = Number.parseInt(clean, 10);
    return Number.isFinite(portOnly) && portOnly > 0
      ? { host: fallbackHost, port: portOnly }
      : { host: fallbackHost, port: fallbackPort };
  }
  const host = clean.slice(0, idx) || fallbackHost;
  const port = Number.parseInt(clean.slice(idx + 1), 10);
  return {
    host,
    port: Number.isFinite(port) && port > 0 ? port : fallbackPort,
  };
}

function getConfiguredAddrs() {
  const portalPort = Number.parseInt(process.env['PORT'] || '3000', 10) || 3000;
  const httpAddr = parseAddr(process.env['PROJECTR_HTTP_ADDR'], '127.0.0.1', 3551);
  const xmppPort = Number.parseInt(process.env['PROJECTR_XMPP_PORT'] || '3552', 10) || 3552;
  const xmppAddr = { host: '127.0.0.1', port: xmppPort };
  const adminAddr = parseAddr(process.env['PROJECTR_ADMIN_ADDR'], '127.0.0.1', 3553);
  return { portalPort, httpAddr, xmppAddr, adminAddr };
}

const serviceStates: Record<'http' | 'xmpp' | 'admin', BackendServicePortStatus> = {
  http: { name: 'http', host: '127.0.0.1', port: 3551, listening: false, error: null },
  xmpp: { name: 'xmpp', host: '127.0.0.1', port: 3552, listening: false, error: null },
  admin: { name: 'admin', host: '127.0.0.1', port: 3553, listening: false, error: null },
};

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-ProjectR-Admin-Secret');
  res.end(body);
}

const issuedLocalOauthTokens = new Map<
  string,
  { accountId: string; displayName: string; expiresAt: number }
>();

function rememberLocalOauthToken(token: string, accountId: string, displayName: string, ttlMs = 28_800_000): void {
  const now = Date.now();
  if (issuedLocalOauthTokens.size >= 2000) {
    for (const [k, entry] of issuedLocalOauthTokens.entries()) {
      if (entry.expiresAt <= now || issuedLocalOauthTokens.size >= 1800) {
        issuedLocalOauthTokens.delete(k);
      }
      if (issuedLocalOauthTokens.size < 1800) break;
    }
  }
  issuedLocalOauthTokens.set(token, {
    accountId,
    displayName,
    expiresAt: now + ttlMs,
  });
}

function readBearerAccount(req: IncomingMessage): { accountId: string; displayName: string } | null {
  const authHeader = String(req.headers.authorization || '').trim();
  const match = /^bearer\s+(.+)$/i.exec(authHeader);
  if (!match) return null;
  const tok = match[1].trim();
  const hit = issuedLocalOauthTokens.get(tok);
  if (hit && hit.expiresAt > Date.now()) {
    return { accountId: hit.accountId, displayName: hit.displayName };
  }
  if (tok.startsWith('projectr_local_')) {
    const id = tok.slice('projectr_local_'.length).trim();
    if (id) {
      const resolved = resolveBackendAccount(id);
      return { accountId: resolved.accountId, displayName: resolved.displayName };
    }
  }
  return null;
}

async function readRequestBodyParams(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 2 * 1024 * 1024) {
      throw new Error('Request payload exceeds 2MB limit.');
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  const ctype = String(req.headers['content-type'] || '').toLowerCase();
  if (ctype.includes('application/x-www-form-urlencoded') || (!raw.startsWith('{') && raw.includes('='))) {
    const params = new URLSearchParams(raw);
    const out: Record<string, unknown> = {};
    for (const [k, v] of params.entries()) out[k] = v;
    return out;
  }
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return readRequestBodyParams(req);
}

function mapMcpSlotToVaultSlot(slotNameRaw: string): keyof EquippedLoadout | null {
  const clean = slotNameRaw.trim().toLowerCase();
  if (clean === 'character') return 'character';
  if (clean === 'backpack') return 'backpack';
  if (clean === 'pickaxe') return 'pickaxe';
  if (clean === 'glider') return 'glider';
  if (clean === 'dance' || clean === 'emote') return 'emote';
  if (clean === 'itemwrap' || clean === 'wrap') return 'wrap';
  if (clean === 'shoes' || clean === 'kicks') return 'shoes';
  if (clean === 'companion' || clean === 'sidekick') return 'companion';
  if (clean.startsWith('vehicle')) return 'vehicle';
  if (clean.startsWith('sparks')) return 'instrument';
  return null;
}

export function buildCommonCoreProfile(accountOverride?: {
  accountId?: string;
  displayName?: string;
  bannerItems?: Record<string, { templateId: string; attributes: Record<string, unknown>; quantity: number }>;
}) {
  const vault = getVault();
  const resolved = resolveBackendAccount(accountOverride?.accountId);
  const targetAccountId = accountOverride?.accountId || resolved.accountId;
  const now = new Date().toISOString();
  const bannerItems = accountOverride?.bannerItems || getCommonCoreBannerItems();
  return {
    profileRevision: 1,
    profileId: 'common_core',
    profileChangesBaseRevision: 1,
    profileChanges: [
      {
        changeType: 'fullProfileUpdate',
        profile: {
          created: vault.commonCoreCreated || '2017-07-25T00:00:00.000Z',
          updated: now,
          rvn: 1,
          wipeNumber: 1,
          accountId: targetAccountId,
          profileId: 'common_core',
          version: vault.buildVersion,
          items: {
            'Currency:MtxPurchased': {
              templateId: 'Currency:MtxPurchased',
              attributes: { platform: resolved.platform === 'PlayStation' ? 'PSN' : 'EpicPC' },
              quantity: vault.vbucks,
            },
            'Currency:MtxGiveaway': {
              templateId: 'Currency:MtxGiveaway',
              attributes: { platform: 'EpicPC' },
              quantity: 0,
            },
            'Currency:MtxComplimentary': {
              templateId: 'Currency:MtxComplimentary',
              attributes: { platform: 'EpicPC' },
              quantity: 0,
            },
            ...bannerItems,
          },
          stats: {
            attributes: {
              mtx_affiliate: 'ProjectR',
              current_mtx_platform: 'EpicPC',
              allowed_to_receive_gifts: true,
              allowed_to_send_gifts: true,
              mfa_enabled: true,
              refund_credits: vault.returnTickets,
              banner_icon: vault.selectedBannerIcon || 'BRS1Level10',
              banner_color: vault.selectedBannerColor || 'DefaultColor17',
              banner_count: Object.keys(bannerItems).length,
            },
          },
          commandRevision: 1,
        },
      },
    ],
    responseVersion: 1,
    serverTime: now,
  };
}

function createHttpGameServer(port: number): Server {
  return http.createServer((req, res) => {
    void (async () => {
      if (req.method === 'OPTIONS') {
        sendJson(res, 204, {});
        return;
      }
      const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${port}`);
      const pathname = reqUrl.pathname;

      if (req.method === 'GET' && (pathname === '/health' || pathname === '/')) {
        sendJson(res, 200, {
          ok: true,
          service: 'project-r-local-http',
          status: 'running',
          port,
          startedAt: runtimeStartedAt,
        });
        return;
      }

      if (pathname === '/account/api/oauth/token' || pathname === '/account/api/oauth/verify') {
        const body = ['POST', 'PUT'].includes(req.method || 'GET')
          ? await readRequestBodyParams(req)
          : {};
        const bearerAcct = readBearerAccount(req);
        const rawRequested = String(
          body['account_id'] ??
            body['username'] ??
            reqUrl.searchParams.get('account_id') ??
            reqUrl.searchParams.get('username') ??
            bearerAcct?.accountId ??
            '',
        ).trim();
        const resolved = resolveBackendAccount(rawRequested);
        const token = `projectr_local_${resolved.accountId}_${crypto.randomBytes(6).toString('hex')}`;
        rememberLocalOauthToken(token, resolved.accountId, resolved.displayName);
        sendJson(res, 200, {
          access_token: token,
          expires_in: 28800,
          expires_at: new Date(Date.now() + 28800 * 1000).toISOString(),
          token_type: 'bearer',
          refresh_token: `projectr_refresh_${resolved.accountId}`,
          refresh_expires: 115200,
          account_id: resolved.accountId,
          client_id: 'projectr_local_client',
          internal_client: true,
          displayName: resolved.displayName,
          app: 'fortnite',
          in_app_id: resolved.accountId,
        });
        return;
      }

      if (pathname === '/account/api/oauth/exchange') {
        const bearerAcct = readBearerAccount(req);
        const resolved = resolveBackendAccount(bearerAcct?.accountId);
        const exCode = `projectr_ex_${resolved.accountId}_${crypto.randomBytes(6).toString('hex')}`;
        sendJson(res, 200, {
          expiresInSeconds: 300,
          code: exCode,
          creatingClientId: 'projectr_local_client',
          accountId: resolved.accountId,
          displayName: resolved.displayName,
        });
        return;
      }

      const displayMatch = pathname.match(/^\/account\/api\/public\/account\/displayName\/([^/]+)$/);
      if (displayMatch) {
        const requestedName = decodeURIComponent(displayMatch[1] || '');
        const resolved = resolveBackendAccount(requestedName);
        sendJson(res, 200, {
          id: resolved.accountId,
          displayName: resolved.displayName,
          externalAuths: {},
        });
        return;
      }

      const extAuthMatch = pathname.match(/^\/account\/api\/public\/account\/([^/]+)\/externalAuths$/);
      if (extAuthMatch) {
        sendJson(res, 200, []);
        return;
      }

      if (pathname.startsWith('/account/api/public/account')) {
        const bearerAcct = readBearerAccount(req);
        const seg = pathname.slice('/account/api/public/account'.length).replace(/^\/+|\/+$/g, '');
        const queryIds = reqUrl.searchParams.getAll('accountId').filter(Boolean);
        const requestedId = decodeURIComponent(seg.split('/')[0] || queryIds[0] || bearerAcct?.accountId || '');
        const resolved = resolveBackendAccount(requestedId);
        const item = {
          id: resolved.accountId,
          displayName: resolved.displayName,
          externalAuths: {},
        };
        if (pathname === '/account/api/public/account') {
          const list = queryIds.length > 0
            ? queryIds.map((qid) => {
                const r = resolveBackendAccount(qid);
                return { id: r.accountId, displayName: r.displayName, externalAuths: {} };
              })
            : [item];
          sendJson(res, 200, list);
          return;
        }
        sendJson(res, 200, item);
        return;
      }

      if (
        pathname === '/lightswitch/api/service/bulk/status' ||
        pathname === '/lightswitch/api/service/Fortnite/status'
      ) {
        sendJson(res, 200, [
          {
            serviceInstanceId: 'fortnite',
            status: 'UP',
            message: 'Project R Local Backend Online',
            maintenanceUri: null,
            overrideCatalogIds: ['a7f138b2e51945ffbfdacc1af7c41cba'],
            allowedActions: ['PLAY', 'DOWNLOAD'],
            banned: false,
          },
        ]);
        return;
      }

      if (pathname === '/fortnite/api/versioncheck' || pathname.startsWith('/fortnite/api/v2/versioncheck/')) {
        sendJson(res, 200, { type: 'NO_UPDATE' });
        return;
      }

      if (pathname === '/datarouter/api/v1/public/data') {
        res.statusCode = 204;
        res.end();
        return;
      }

      if (pathname === '/fortnite/api/game/v2/enabled_features') {
        sendJson(res, 200, []);
        return;
      }

      const assetMatch = pathname.match(/^\/api\/assets\/png\/([^/]+)\/([^/]+)$/);
      if (req.method === 'GET' && assetMatch) {
        const tid = decodeURIComponent(assetMatch[2]);
        const iconUrl = localCosmeticIconUrl(tid);
        if (iconUrl) {
          res.statusCode = 302;
          res.setHeader('Location', iconUrl);
          res.end();
          return;
        }
        sendJson(res, 404, { error: 'PNG not found in local cache.' });
        return;
      }

      const mcpMatch = pathname.match(/^\/fortnite\/api\/game\/v2\/profile\/([^/]+)\/(?:client|dedicated_server)\/([^/]+)$/);
      if (mcpMatch && req.method === 'POST') {
        const reqAccountId = decodeURIComponent(mcpMatch[1] || '');
        const resolvedAccount = resolveBackendAccount(reqAccountId);
        const operation = decodeURIComponent(mcpMatch[2]);
        const profileId = (reqUrl.searchParams.get('profileId') || 'athena').trim().toLowerCase();
        const body = await readJsonBody(req);

        if (operation === 'SetCosmeticLockerSlot' || operation === 'EquipBattleRoyaleCustomization') {
          const slotName = String(body['category'] ?? body['slotName'] ?? '');
          const rawItem = String(body['itemToSlot'] ?? body['itemToEquip'] ?? '');
          const slot = mapMcpSlotToVaultSlot(slotName);
          if (slot && rawItem) {
            equipVaultItem(slot, rawItem, 'MCP');
            void syncVaultAthenaFile({
              accountId: resolvedAccount.accountId,
              displayName: resolvedAccount.displayName,
              extraTemplateIds: resolvedAccount.epicSyncedTemplateIds,
            }).catch(() => {});
          }
        } else if (operation === 'SetItemFavoriteStatus') {
          const targetId = String(body['targetItemId'] ?? '');
          const bFav = Boolean(body['bFavorite']);
          if (targetId) {
            toggleVaultFavorite(targetId, { favorite: bFav, scope: 'both', actor: 'MCP' });
            void syncVaultAthenaFile({
              accountId: resolvedAccount.accountId,
              displayName: resolvedAccount.displayName,
              extraTemplateIds: resolvedAccount.epicSyncedTemplateIds,
            }).catch(() => {});
          }
        } else if (operation === 'SetItemFavoriteStatusBatch') {
          const ids = Array.isArray(body['itemIds']) ? body['itemIds'].map(String) : [];
          const statuses = Array.isArray(body['itemFavStatus']) ? body['itemFavStatus'] : [];
          const favOn: string[] = [];
          const favOff: string[] = [];
          for (let i = 0; i < ids.length; i++) {
            const flag = Boolean(statuses[i] ?? true);
            if (flag) favOn.push(ids[i]);
            else favOff.push(ids[i]);
          }
          if (favOn.length > 0) setVaultItemsFavoriteBatch(favOn, true, 'both', 'MCP');
          if (favOff.length > 0) setVaultItemsFavoriteBatch(favOff, false, 'both', 'MCP');
          void syncVaultAthenaFile({
            accountId: resolvedAccount.accountId,
            displayName: resolvedAccount.displayName,
            extraTemplateIds: resolvedAccount.epicSyncedTemplateIds,
          }).catch(() => {});
        } else if (operation === 'SetItemArchivedStatusBatch') {
          const ids = Array.isArray(body['itemIds']) ? body['itemIds'].map(String) : [];
          const archived = body['archived'] !== false;
          if (ids.length > 0) {
            setVaultItemsArchivedBatch(ids, archived, 'both', 'MCP');
            void syncVaultAthenaFile({
              accountId: resolvedAccount.accountId,
              displayName: resolvedAccount.displayName,
              extraTemplateIds: resolvedAccount.epicSyncedTemplateIds,
            }).catch(() => {});
          }
        } else if (operation === 'CopyCosmeticLoadout' || operation === 'SetCosmeticLockerName') {
          const presetName = String(body['optNewNameForTarget'] ?? body['name'] ?? '').trim();
          const presetId = String(body['lockerItem'] ?? body['id'] ?? '').trim();
          if (operation === 'SetCosmeticLockerName' && presetId && presetName) {
            updateCustomPreset({ id: presetId, name: presetName }, 'MCP');
          } else if (presetName) {
            createCustomPreset({ name: presetName, scope: 'both' }, 'MCP');
          }
          void syncVaultAthenaFile({
            accountId: resolvedAccount.accountId,
            displayName: resolvedAccount.displayName,
            extraTemplateIds: resolvedAccount.epicSyncedTemplateIds,
          }).catch(() => {});
        } else if (operation === 'DeleteCosmeticLoadout') {
          const presetId = String(body['lockerItem'] ?? body['id'] ?? '').trim();
          if (presetId) {
            deleteCustomPreset(presetId, 'MCP');
            void syncVaultAthenaFile({
              accountId: resolvedAccount.accountId,
              displayName: resolvedAccount.displayName,
              extraTemplateIds: resolvedAccount.epicSyncedTemplateIds,
            }).catch(() => {});
          }
        } else if (operation === 'ApplyCuratedPreset' && typeof body['presetId'] === 'string') {
          applyCuratedPreset(body['presetId'], 'MCP');
          void syncVaultAthenaFile({
            accountId: resolvedAccount.accountId,
            displayName: resolvedAccount.displayName,
            extraTemplateIds: resolvedAccount.epicSyncedTemplateIds,
          }).catch(() => {});
        }

        if (profileId === 'common_core') {
          sendJson(res, 200, buildCommonCoreProfile({
            accountId: resolvedAccount.accountId,
            displayName: resolvedAccount.displayName,
          }));
          return;
        }
        if (profileId === 'athena') {
          const index = await getCosmeticIndex(false);
          const built = buildVaultAthenaProfile(index, {
            accountId: resolvedAccount.accountId,
            displayName: resolvedAccount.displayName,
            extraTemplateIds: resolvedAccount.epicSyncedTemplateIds,
          });
          sendJson(res, 200, built.profile);
          return;
        }

        const vault = getVault();
        const now = new Date().toISOString();
        sendJson(res, 200, {
          profileRevision: 1,
          profileId,
          profileChangesBaseRevision: 1,
          profileChanges: [
            {
              changeType: 'fullProfileUpdate',
              profile: {
                created: '2017-07-25T00:00:00.000Z',
                updated: now,
                rvn: 1,
                wipeNumber: 1,
                accountId: resolvedAccount.accountId,
                profileId,
                version: vault.buildVersion,
                items: {},
                stats: { attributes: {} },
                commandRevision: 1,
              },
            },
          ],
          responseVersion: 1,
          serverTime: now,
        });
        return;
      }

      sendJson(res, 404, {
        errorCode: 'errors.com.epicgames.common.not_found',
        errorMessage: `Local HTTP route not found: ${pathname}`,
      });
    })().catch((err) => {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    });
  });
}

function createXmppServer(port: number): Server {
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${port}`);
    if (reqUrl.pathname === '/health' || reqUrl.pathname === '/') {
      sendJson(res, 200, {
        ok: true,
        service: 'project-r-local-xmpp',
        status: 'running',
        port,
        startedAt: runtimeStartedAt,
      });
      return;
    }
    sendJson(res, 200, { ok: true, xmpp: 'ready', port });
  });

  server.on('upgrade', (req: IncomingMessage, socket: Duplex) => {
    const key = req.headers['sec-websocket-key'];
    if (typeof key !== 'string' || !key) {
      socket.destroy();
      return;
    }
    const accept = crypto
      .createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
    const protocol = req.headers['sec-websocket-protocol'];
    const headers = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
    ];
    if (typeof protocol === 'string' && protocol.trim()) {
      headers.push(`Sec-WebSocket-Protocol: ${protocol.split(',')[0].trim()}`);
    }
    headers.push('', '');
    socket.write(headers.join('\r\n'));

    const sendWsText = (text: string) => {
      const payload = Buffer.from(text, 'utf8');
      const header =
        payload.length < 126
          ? Buffer.from([0x81, payload.length])
          : Buffer.from([0x81, 126, (payload.length >> 8) & 0xff, payload.length & 0xff]);
      try {
        socket.write(Buffer.concat([header, payload]));
      } catch {
        // Ignore closed socket
      }
    };

    socket.on('data', (chunk: Buffer) => {
      const opcode = chunk[0] & 0x0f;
      if (opcode === 0x8) {
        try {
          socket.end(Buffer.from([0x88, 0x00]));
        } catch {
          // Ignore
        }
        return;
      }
      if (opcode === 0x9) {
        try {
          socket.write(Buffer.from([0x8a, 0x00]));
        } catch {
          // Ignore
        }
        return;
      }
      const raw = chunk.toString('utf8');
      if (raw.includes('<open')) {
        sendWsText('<open xmlns="urn:ietf:params:xml:ns:xmpp-framing" from="prod.ol.epicgames.com" version="1.0" id="projectr_local_xmpp"/>');
        sendWsText('<stream:features xmlns:stream="http://etherx.jabber.org/streams"><mechanisms xmlns="urn:ietf:params:xml:ns:xmpp-sasl"><mechanism>PLAIN</mechanism></mechanisms></stream:features>');
      } else if (raw.includes('<auth')) {
        sendWsText('<success xmlns="urn:ietf:params:xml:ns:xmpp-sasl"/>');
      } else if (raw.includes('<iq')) {
        sendWsText('<iq type="result" xmlns="jabber:client"/>');
      }
    });
    socket.on('error', () => {
      // Ignore client disconnects
    });
  });

  return server;
}

function createAdminServer(port: number): Server {
  const server = http.createServer((req, res) => {
    void (async () => {
      if (req.method === 'OPTIONS') {
        sendJson(res, 204, {});
        return;
      }
      const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${port}`);
      const pathname = reqUrl.pathname;

      if (req.method === 'GET' && (pathname === '/health' || pathname === '/')) {
        sendJson(res, 200, {
          ok: true,
          service: 'project-r-local-admin',
          status: 'running',
          port,
          startedAt: runtimeStartedAt,
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/projectr/portal/sync') {
        const body = await readJsonBody(req);
        const asStringArray = (val: unknown): string[] | undefined =>
          Array.isArray(val)
            ? val.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
            : undefined;
        const mergeUnique = (...lists: Array<string[] | undefined>): string[] => {
          const seen = new Set<string>();
          const out: string[] = [];
          for (const list of lists) {
            if (!list) continue;
            for (const id of list) {
              const key = id.trim().toLowerCase();
              if (!key || seen.has(key)) continue;
              seen.add(key);
              out.push(id.trim());
            }
          }
          return out;
        };
        updateVault((v) => {
          if (typeof body['disableMarks'] === 'boolean') v.disableMarks = body['disableMarks'];
          if (typeof body['classicEmoteWheel'] === 'boolean') v.classicEmoteWheel = body['classicEmoteWheel'];
          if (typeof body['victoryCrowns'] === 'number') {
            v.victoryCrowns = Math.max(0, Math.min(99999, Math.trunc(body['victoryCrowns'])));
          }
          if (typeof body['rankedRank'] === 'string' && body['rankedRank'].trim()) {
            v.rankedRank = body['rankedRank'].trim().slice(0, 32);
          }
          const scope = normalizeSyncScope(body['syncScope']);
          const offFav = asStringArray(body['offlineFavoriteTemplateIds']);
          const onFav = asStringArray(body['onlineFavoriteTemplateIds']);
          const allFav = asStringArray(body['favoriteTemplateIds']);
          if (offFav || onFav || allFav) {
            if (scope === 'both') {
              const combined = mergeUnique(allFav, offFav, onFav);
              v.offlineFavoriteTemplateIds = combined;
              v.onlineFavoriteTemplateIds = combined;
              v.favoriteTemplateIds = combined;
            } else {
              if (offFav) v.offlineFavoriteTemplateIds = offFav;
              if (onFav) v.onlineFavoriteTemplateIds = onFav;
              v.favoriteTemplateIds = mergeUnique(
                v.offlineFavoriteTemplateIds,
                v.onlineFavoriteTemplateIds,
                allFav,
              );
            }
          }
          const offArch = asStringArray(body['offlineArchivedTemplateIds']);
          const onArch = asStringArray(body['onlineArchivedTemplateIds']);
          const allArch = asStringArray(body['archivedTemplateIds']);
          if (offArch || onArch || allArch) {
            if (scope === 'both') {
              const combined = mergeUnique(allArch, offArch, onArch);
              v.offlineArchivedTemplateIds = combined;
              v.onlineArchivedTemplateIds = combined;
              v.archivedTemplateIds = combined;
            } else {
              if (offArch) v.offlineArchivedTemplateIds = offArch;
              if (onArch) v.onlineArchivedTemplateIds = onArch;
              v.archivedTemplateIds = mergeUnique(
                v.offlineArchivedTemplateIds,
                v.onlineArchivedTemplateIds,
                allArch,
              );
            }
          }
          if (Array.isArray(body['customPresets'])) {
            const incomingPresets = body['customPresets'].filter(
              (p): p is Record<string, unknown> =>
                Boolean(p && typeof p === 'object' && typeof (p as Record<string, unknown>)['id'] === 'string' && typeof (p as Record<string, unknown>)['name'] === 'string'),
            );
            if (incomingPresets.length > 0) {
              v.customPresets = incomingPresets as unknown as typeof v.customPresets;
            }
          }
        }, 'Backend Sync');
        sendJson(res, 200, { ok: true, syncedAt: new Date().toISOString() });
        return;
      }

      const fnggMatch =
        req.method === 'GET' ? pathname.match(/^\/api\/project\/accounts\/([^/]+)\/fngg-link$/) : null;
      if (fnggMatch) {
        let rawAccountId = '';
        try {
          rawAccountId = decodeURIComponent(fnggMatch[1] || '').trim();
        } catch {
          rawAccountId = String(fnggMatch[1] || '').trim();
        }
        if (!rawAccountId || rawAccountId === 'current' || rawAccountId === 'ProjectR_Offline_Account' || rawAccountId === 'ProjectR_OfflineUser' || rawAccountId === 'ProjectRUser') {
          rawAccountId = resolveBackendAccount().accountId;
        }
        const result = await buildFnggLinkForAccount(rawAccountId);
        sendJson(res, result.status, result.body);
        return;
      }

      if (pathname === '/api/lobby-bots' || pathname.startsWith('/api/lobby-bots/')) {
        const suffixRaw = pathname.slice('/api/lobby-bots'.length);
        const suffix = suffixRaw === '/' ? '' : suffixRaw;
        const body = ['GET', 'HEAD'].includes(req.method || 'GET')
          ? undefined
          : await readJsonBody(req);
        const result = await localLobbyBotApi(req.method || 'GET', `${suffix}${reqUrl.search}`, body);
        sendJson(res, result.status, result.data);
        return;
      }

      sendJson(res, 404, { error: `Admin route not found: ${pathname}` });
    })().catch((err) => {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    });
  });

  registerLocalLobbyBotsWs(server);
  return server;
}

function listenWithGrace(
  server: Server,
  host: string,
  port: number,
  key: 'http' | 'xmpp' | 'admin',
): Promise<void> {
  return new Promise((resolve) => {
    const onError = (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE') {
        serviceStates[key] = {
          name: key,
          host,
          port,
          listening: true,
          external: true,
          error: null,
        };
      } else {
        serviceStates[key] = {
          name: key,
          host,
          port,
          listening: false,
          external: false,
          error: err.message,
        };
        runtimeLastError = `${key}:${port} -> ${err.message}`;
      }
      resolve();
    };
    server.once('error', onError);
    server.listen(port, host, () => {
      server.removeListener('error', onError);
      serviceStates[key] = {
        name: key,
        host,
        port,
        listening: true,
        external: false,
        error: null,
      };
      resolve();
    });
  });
}

function closeServer(server: Server | null): Promise<void> {
  if (!server) return Promise.resolve();
  return new Promise((resolve) => {
    try {
      server.close(() => resolve());
    } catch {
      resolve();
    }
  });
}

export function getLocalBackendStatus(): LocalBackendStatus {
  const { portalPort, httpAddr, xmppAddr, adminAddr } = getConfiguredAddrs();
  const running =
    serviceStates.http.listening ||
    serviceStates.xmpp.listening ||
    serviceStates.admin.listening;
  return {
    running,
    startedAt: running ? runtimeStartedAt : null,
    lastError: runtimeLastError,
    services: {
      http: { ...serviceStates.http, host: httpAddr.host, port: httpAddr.port },
      xmpp: { ...serviceStates.xmpp, host: xmppAddr.host, port: xmppAddr.port },
      admin: { ...serviceStates.admin, host: adminAddr.host, port: adminAddr.port },
    },
    ports: {
      portal: portalPort,
      http: httpAddr.port,
      xmpp: xmppAddr.port,
      admin: adminAddr.port,
    },
  };
}

export async function startLocalBackendRuntime(): Promise<LocalBackendStatus> {
  if (startPromise) return startPromise;
  startPromise = (async () => {
    runtimeLastError = null;
    const { httpAddr, xmppAddr, adminAddr } = getConfiguredAddrs();

    if (!httpServerInstance && !serviceStates.http.listening) {
      const s = createHttpGameServer(httpAddr.port);
      await listenWithGrace(s, httpAddr.host, httpAddr.port, 'http');
      if (!serviceStates.http.external && serviceStates.http.listening) {
        httpServerInstance = s;
      }
    }
    if (!xmppServerInstance && !serviceStates.xmpp.listening) {
      const s = createXmppServer(xmppAddr.port);
      await listenWithGrace(s, xmppAddr.host, xmppAddr.port, 'xmpp');
      if (!serviceStates.xmpp.external && serviceStates.xmpp.listening) {
        xmppServerInstance = s;
      }
    }
    if (!adminServerInstance && !serviceStates.admin.listening) {
      const s = createAdminServer(adminAddr.port);
      await listenWithGrace(s, adminAddr.host, adminAddr.port, 'admin');
      if (!serviceStates.admin.external && serviceStates.admin.listening) {
        adminServerInstance = s;
      }
    }

    if (!runtimeStartedAt) {
      runtimeStartedAt = new Date().toISOString();
    }
    return getLocalBackendStatus();
  })().finally(() => {
    startPromise = null;
  });

  return startPromise;
}

export async function stopLocalBackendRuntime(): Promise<LocalBackendStatus> {
  await Promise.all([
    closeServer(httpServerInstance),
    closeServer(xmppServerInstance),
    closeServer(adminServerInstance),
  ]);
  httpServerInstance = null;
  xmppServerInstance = null;
  adminServerInstance = null;
  serviceStates.http = { ...serviceStates.http, listening: false, external: false, error: null };
  serviceStates.xmpp = { ...serviceStates.xmpp, listening: false, external: false, error: null };
  serviceStates.admin = { ...serviceStates.admin, listening: false, external: false, error: null };
  runtimeStartedAt = null;
  return getLocalBackendStatus();
}
