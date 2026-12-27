import type { Express, Request, Response } from 'express';
import { localCosmeticIconUrl, localLobbyBotApi } from './lobbyBotsLocal.ts';

/**
 * Same-origin API for the local Project R lobby bots.
 *
 * Preferred engine: the portal's built-in lobby-bot engine (server/lobbyBotsLocal.ts),
 * so bots work with only the portal running. If the optional Rust backend
 * (ProjectR-Backend admin port) is reachable it is used instead, unless
 * PROJECTR_LOBBY_BOT_MODE=local forces the built-in engine.
 * Nothing here talks to Epic's live services.
 */

const LOBBY_BOT_METHODS = new Set(['GET', 'POST', 'PATCH', 'DELETE', 'PUT']);

function adminAddr(): string {
  return (process.env['PROJECTR_ADMIN_ADDR'] || '127.0.0.1:3553').trim() || '127.0.0.1:3553';
}

function adminSecret(): string {
  return (process.env['PROJECTR_ADMIN_SECRET'] || '').trim();
}

function httpAddr(): string {
  return (process.env['PROJECTR_HTTP_ADDR'] || '127.0.0.1:3551').trim() || '127.0.0.1:3551';
}

function engineMode(): 'auto' | 'local' | 'backend' {
  const raw = (process.env['PROJECTR_LOBBY_BOT_MODE'] || 'auto').trim().toLowerCase();
  if (raw === 'local' || raw === 'portal' || raw === 'builtin') return 'local';
  if (raw === 'backend' || raw === 'rust') return 'backend';
  return 'auto';
}

export interface LobbyBotApiResult {
  ok: boolean;
  status: number;
  data: Record<string, unknown>;
}

async function backendLobbyBotApi(
  method: string,
  suffix: string,
  body?: unknown,
): Promise<LobbyBotApiResult | null> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  const secret = adminSecret();
  if (secret) headers['X-ProjectR-Admin-Secret'] = secret;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  try {
    const resp = await fetch(`http://${adminAddr()}/api/lobby-bots${suffix}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000),
    });
    if ([502, 503, 504].includes(resp.status)) return null;
    const text = await resp.text();
    let data: Record<string, unknown>;
    try {
      data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      data = { raw: text };
    }
    return { ok: resp.ok, status: resp.status, data };
  } catch {
    return null;
  }
}

/** Call the lobby-bot API (Rust backend when available, otherwise the portal's built-in engine). */
export async function lobbyBotApi(
  method: string,
  suffix: string,
  body?: unknown,
): Promise<LobbyBotApiResult> {
  const mode = engineMode();
  if (mode === 'local') return localLobbyBotApi(method, suffix, body);
  const backend = await backendLobbyBotApi(method, suffix, body);
  if (backend) return backend;
  if (mode === 'backend') {
    return {
      ok: false,
      status: 502,
      data: {
        error: `Local Project R backend is not reachable at ${adminAddr()}. Start ProjectR-Backend, or unset PROJECTR_LOBBY_BOT_MODE=backend to use the portal's built-in lobby bots.`,
      },
    };
  }
  return localLobbyBotApi(method, suffix, body);
}

export function registerLobbyBotRoutes(app: Express): void {
  app.use('/api/lobby-bots', (req: Request, res: Response) => {
    if (!LOBBY_BOT_METHODS.has(req.method)) {
      res.status(405).json({ error: 'Method not allowed.' });
      return;
    }
    const suffixRaw = (req.url || '/').split('?')[0];
    const suffix = suffixRaw === '/' ? '' : suffixRaw;
    const queryIdx = req.originalUrl.indexOf('?');
    const query = queryIdx >= 0 ? req.originalUrl.slice(queryIdx) : '';
    const body = ['GET', 'HEAD'].includes(req.method) ? undefined : (req.body ?? {});
    void lobbyBotApi(req.method, `${suffix}${query}`, body).then((result) => {
      res.status(result.status).json(result.data);
    });
  });

  // Bot avatar PNGs: optional backend asset cache first, then a redirect to the cached official PNG URL.
  app.get('/api/assets/png/:category/:templateId', async (req: Request, res: Response) => {
    const category = encodeURIComponent(String(req.params.category || ''));
    const templateId = encodeURIComponent(String(req.params.templateId || ''));
    try {
      const upstream = await fetch(`http://${httpAddr()}/api/assets/png/${category}/${templateId}`, {
        signal: AbortSignal.timeout(2500),
      });
      if (upstream.ok) {
        const contentType = upstream.headers.get('content-type') || 'image/png';
        const buffer = Buffer.from(await upstream.arrayBuffer());
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.send(buffer);
        return;
      }
    } catch {
      // Backend not running: fall through to the portal's cached PNG index.
    }
    const iconUrl = localCosmeticIconUrl(decodeURIComponent(String(req.params.templateId || '')));
    if (iconUrl) {
      res.redirect(302, iconUrl);
      return;
    }
    res.status(404).json({ error: 'PNG not available in the local cache.' });
  });
}
