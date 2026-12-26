import type { Express, Request, Response } from 'express';

/**
 * Same-origin proxy for the local Project R lobby-bot API (ProjectR-Backend admin port).
 * Bots run on the local backend only; nothing here talks to Epic's live services.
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

export interface LobbyBotApiResult {
  ok: boolean;
  status: number;
  data: Record<string, unknown>;
}

/** Call the local backend lobby-bot API. Used by the proxy routes and the Discord gateway. */
export async function lobbyBotApi(
  method: string,
  suffix: string,
  body?: unknown,
): Promise<LobbyBotApiResult> {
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
    const text = await resp.text();
    let data: Record<string, unknown>;
    try {
      data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      data = { raw: text };
    }
    return { ok: resp.ok, status: resp.status, data };
  } catch {
    return {
      ok: false,
      status: 502,
      data: {
        error: `Local Project R backend is not reachable at ${adminAddr()}. Start ProjectR-Backend and try again.`,
      },
    };
  }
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

  // Bot avatar PNGs: read-only passthrough to the local backend's asset cache.
  app.get('/api/assets/png/:category/:templateId', async (req: Request, res: Response) => {
    const category = encodeURIComponent(String(req.params.category || ''));
    const templateId = encodeURIComponent(String(req.params.templateId || ''));
    try {
      const upstream = await fetch(`http://${httpAddr()}/api/assets/png/${category}/${templateId}`, {
        signal: AbortSignal.timeout(15000),
      });
      if (!upstream.ok) {
        res.status(upstream.status).json({ error: 'PNG not available in the local backend cache.' });
        return;
      }
      const contentType = upstream.headers.get('content-type') || 'image/png';
      const buffer = Buffer.from(await upstream.arrayBuffer());
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(buffer);
    } catch {
      res.status(502).json({ error: 'Local backend PNG proxy is not reachable.' });
    }
  });
}
