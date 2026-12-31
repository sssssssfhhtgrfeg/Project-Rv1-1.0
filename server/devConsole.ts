import type express from 'express';
import {
  SESSION_COOKIE_NAME,
  getSessionEntry,
} from './oauthHelpers.ts';
import {
  applyUnlockAllMax,
  getVault,
  grantVaultItem,
  isPrivateLanIpv4,
  isSupportedBuildVersion,
  normalizeDeviceId,
  revokeVaultItem,
  rotateVaultShop,
  updateVault,
} from './vaultStore.ts';
import { syncVaultAthenaFile } from './lockerChecker.ts';
import { applyStwCrossEraMaxToVault } from './stwCrossEraMax.ts';
import {
  getHardwareProfile,
  loadKeyring,
  loadTimelineOverrides,
  normalizeAesKey,
  saveKeyring,
  saveTimelineOverrides,
} from './dataminerRoutes.ts';
import { getBotGatewayStatus } from './discordGateway.ts';

export type DevRole = 'owner' | 'dev' | 'member' | 'guest';

export interface OwnerAccessCheck {
  authorized: boolean;
  ownerConfigured: boolean;
  role: DevRole;
}

export interface DevCommandSpec {
  id: string;
  usage: string;
  category: 'Economy & Locker' | 'Shop & Events' | 'Build & Sync' | 'Dataminer';
  description: string;
}

export interface DevAuditEntry {
  id: string;
  timestamp: string;
  actor: string;
  command: string;
  summary: string;
  ok: boolean;
}

export const DEV_COMMAND_SPECS: DevCommandSpec[] = [
  {
    id: 'set_vbucks',
    usage: '/vbucks <amount>',
    category: 'Economy & Locker',
    description: 'Set account V-Bucks balance (0–10,000,000).',
  },
  {
    id: 'grant_item',
    usage: '/grant <templateId>',
    category: 'Economy & Locker',
    description: 'Grant a cosmetic (still blocks duplicates & Unlock All).',
  },
  {
    id: 'revoke_item',
    usage: '/revoke <templateId>',
    category: 'Economy & Locker',
    description: 'Remove a cosmetic from the locker.',
  },
  {
    id: 'set_mode',
    usage: '/mode unlock_all',
    category: 'Economy & Locker',
    description: 'Switch between Unlock All and Progression mode.',
  },
  {
    id: 'set_stats',
    usage: '/stats <wins> <elims> <matches> [bpLevel]',
    category: 'Economy & Locker',
    description: 'Set career stats and optional Battle Pass level.',
  },
  {
    id: 'rotate_shop',
    usage: '/shop rotate',
    category: 'Shop & Events',
    description: 'Force a fresh deduplicated 24h Item Shop rotation.',
  },
  {
    id: 'shop_lockout',
    usage: '/lockout <minutes>',
    category: 'Shop & Events',
    description: 'Lock Item Shop purchases (0 lifts lockout).',
  },
  {
    id: 'toggle_event',
    usage: '/event <EventName> <on|off>',
    category: 'Shop & Events',
    description: 'Set a calendar timeline event active or inactive.',
  },
  {
    id: 'clear_events',
    usage: '/events clear',
    category: 'Shop & Events',
    description: 'Clear all custom calendar event overrides.',
  },
  {
    id: 'set_playlist',
    usage: '/playlist <Playlist_ID|clear>',
    category: 'Shop & Events',
    description: 'Override the active playlist in timeline config.',
  },
  {
    id: 'set_build',
    usage: '/build <version>',
    category: 'Build & Sync',
    description: 'Switch active Fortnite season build (OT1–44.10+).',
  },
  {
    id: 'set_device',
    usage: '/device <deviceId> [lanIp]',
    category: 'Build & Sync',
    description: 'Update target hardware device and optional LAN host IP.',
  },
  {
    id: 'sync_athena',
    usage: '/sync',
    category: 'Build & Sync',
    description: 'Regenerate and save athena_profile.json from the vault.',
  },
  {
    id: 'reload_aes',
    usage: '/aes <64-hex-key>',
    category: 'Dataminer',
    description: 'Validate and hot-reload the main 32-byte AES key.',
  },
];

const MAX_AUDIT_ENTRIES = 50;
const auditLog: DevAuditEntry[] = [];

function recordAudit(actor: string, command: string, summary: string, ok: boolean): DevAuditEntry {
  const entry: DevAuditEntry = {
    id: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    actor,
    command,
    summary,
    ok,
  };
  auditLog.unshift(entry);
  if (auditLog.length > MAX_AUDIT_ENTRIES) {
    auditLog.length = MAX_AUDIT_ENTRIES;
  }
  return entry;
}

export function getOwnerAllowlist(env: NodeJS.ProcessEnv = process.env): {
  ownerId: string;
  devIds: string[];
  configured: boolean;
} {
  const ownerId = String(env['DISCORD_OWNER_ID'] || '').trim();
  const devIds = String(env['PROJECTR_DEV_DISCORD_IDS'] || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    ownerId,
    devIds,
    configured: Boolean(ownerId || devIds.length > 0),
  };
}

/**
 * Strictly fail-closed owner check based solely on the server-verified Discord user ID.
 */
export function isOwnerDiscordUser(
  userId: string | undefined | null,
  env: NodeJS.ProcessEnv = process.env,
): OwnerAccessCheck {
  const cleanUserId = String(userId || '').trim();
  const { ownerId, devIds, configured } = getOwnerAllowlist(env);
  if (!cleanUserId) {
    return { authorized: false, ownerConfigured: configured, role: 'guest' };
  }
  if (!configured) {
    return { authorized: false, ownerConfigured: false, role: 'member' };
  }
  if (ownerId && cleanUserId === ownerId) {
    return { authorized: true, ownerConfigured: true, role: 'owner' };
  }
  if (devIds.includes(cleanUserId)) {
    return { authorized: true, ownerConfigured: true, role: 'dev' };
  }
  return { authorized: false, ownerConfigured: true, role: 'member' };
}

export function parseDevCommandLine(raw: string): {
  command: string;
  args: Record<string, unknown>;
} | null {
  const trimmed = raw.trim().replace(/^\/+/, '');
  if (!trimmed) return null;
  const parts = trimmed.split(/\s+/);
  const cmd = parts[0].toLowerCase();
  const rest = parts.slice(1);

  switch (cmd) {
    case 'vbucks':
      return { command: 'set_vbucks', args: { amount: Number(rest[0]) } };
    case 'grant':
      return { command: 'grant_item', args: { templateId: rest.join(' ') } };
    case 'revoke':
      return { command: 'revoke_item', args: { templateId: rest.join(' ') } };
    case 'mode':
      return { command: 'set_mode', args: { mode: (rest[0] || '').toLowerCase() } };
    case 'stats':
      return {
        command: 'set_stats',
        args: {
          wins: Number(rest[0]),
          eliminations: Number(rest[1]),
          matchesPlayed: Number(rest[2]),
          battlePassLevel: rest[3] !== undefined ? Number(rest[3]) : undefined,
        },
      };
    case 'shop':
      if ((rest[0] || '').toLowerCase() === 'rotate') {
        return { command: 'rotate_shop', args: {} };
      }
      return null;
    case 'rotate':
      return { command: 'rotate_shop', args: {} };
    case 'lockout':
      return { command: 'shop_lockout', args: { minutes: Number(rest[0] ?? 0) } };
    case 'event':
      return {
        command: 'toggle_event',
        args: {
          eventName: rest[0] || '',
          active: ['on', 'true', '1', 'active'].includes((rest[1] || 'on').toLowerCase()),
        },
      };
    case 'events':
      if ((rest[0] || '').toLowerCase() === 'clear') {
        return { command: 'clear_events', args: {} };
      }
      return null;
    case 'playlist':
      return {
        command: 'set_playlist',
        args: { playlistId: (rest[0] || '').toLowerCase() === 'clear' ? null : rest[0] || '' },
      };
    case 'build':
    case 'season':
      return { command: 'set_build', args: { buildVersion: rest[0] || '' } };
    case 'device':
      return { command: 'set_device', args: { targetDevice: rest[0] || '', lanHostIp: rest[1] || '' } };
    case 'sync':
      return { command: 'sync_athena', args: {} };
    case 'aes':
      return { command: 'reload_aes', args: { mainKey: rest[0] || '' } };
    default:
      return null;
  }
}

export function executeDevCommand(
  command: string,
  args: Record<string, unknown>,
  actor: string,
): { ok: boolean; message?: string; error?: string; auditEntry: DevAuditEntry } {
  const safeArgs = args && typeof args === 'object' ? args : {};

  switch (command) {
    case 'set_vbucks': {
      const amount = Number(safeArgs['amount']);
      if (!Number.isFinite(amount) || amount < 0 || amount > 10_000_000) {
        const error = 'Amount must be a number between 0 and 10,000,000.';
        return { ok: false, error, auditEntry: recordAudit(actor, 'set_vbucks', error, false) };
      }
      const rounded = Math.floor(amount);
      updateVault((draft) => {
        draft.vbucks = rounded;
      }, actor);
      const msg = `Set V-Bucks balance to ${rounded.toLocaleString()}.`;
      return { ok: true, message: msg, auditEntry: recordAudit(actor, 'set_vbucks', msg, true) };
    }

    case 'grant_item': {
      const templateId = String(safeArgs['templateId'] || '').trim();
      if (!templateId || templateId.length > 140) {
        const error = 'Provide a valid cosmetic templateId.';
        return { ok: false, error, auditEntry: recordAudit(actor, 'grant_item', error, false) };
      }
      const res = grantVaultItem(templateId, actor);
      if (!res.ok) {
        const error = res.error || 'Duplicate cosmetic blocked.';
        return { ok: false, error, auditEntry: recordAudit(actor, 'grant_item', error, false) };
      }
      const msg = `Granted ${res.item.name} (${res.item.templateId}).`;
      return { ok: true, message: msg, auditEntry: recordAudit(actor, 'grant_item', msg, true) };
    }

    case 'revoke_item': {
      const templateId = String(safeArgs['templateId'] || '').trim();
      if (!templateId) {
        const error = 'Provide a templateId to revoke.';
        return { ok: false, error, auditEntry: recordAudit(actor, 'revoke_item', error, false) };
      }
      revokeVaultItem(templateId, actor);
      const msg = `Revoked ${templateId} from locker.`;
      return { ok: true, message: msg, auditEntry: recordAudit(actor, 'revoke_item', msg, true) };
    }

    case 'set_mode': {
      const mode = String(safeArgs['mode'] || '').trim().toLowerCase();
      if (mode !== 'unlock_all') {
        const error = 'Progression mode was removed. Only "unlock_all" (Unlock All + STW) is available.';
        return { ok: false, error, auditEntry: recordAudit(actor, 'set_mode', error, false) };
      }
      const updated = updateVault((draft) => {
        applyUnlockAllMax(draft);
      }, actor);
      applyStwCrossEraMaxToVault({
        accountId: updated.accountId,
        tierMode: 'auto_era_max',
        perkMode: 'standard_godroll',
        includeFounders: true,
        fillBackpack: true,
        fillStorage: true,
        buildVersion: updated.buildVersion || '44.10',
      });
      void syncVaultAthenaFile().catch(() => {});
      const msg = 'Applied Unlock All + STW (official released items from My Locker only).';
      return { ok: true, message: msg, auditEntry: recordAudit(actor, 'set_mode', msg, true) };
    }

    case 'set_stats': {
      const wins = Number(safeArgs['wins']);
      const eliminations = Number(safeArgs['eliminations']);
      const matchesPlayed = Number(safeArgs['matchesPlayed']);
      const bpRaw = safeArgs['battlePassLevel'];
      if (
        !Number.isFinite(wins) || wins < 0 || wins > 1_000_000 ||
        !Number.isFinite(eliminations) || eliminations < 0 || eliminations > 10_000_000 ||
        !Number.isFinite(matchesPlayed) || matchesPlayed < 0 || matchesPlayed > 10_000_000
      ) {
        const error = 'Stats must be valid non-negative numbers.';
        return { ok: false, error, auditEntry: recordAudit(actor, 'set_stats', error, false) };
      }
      const bpLevel = bpRaw !== undefined ? Number(bpRaw) : undefined;
      if (bpLevel !== undefined && (!Number.isFinite(bpLevel) || bpLevel < 1 || bpLevel > 1000)) {
        const error = 'Battle Pass level must be between 1 and 1000.';
        return { ok: false, error, auditEntry: recordAudit(actor, 'set_stats', error, false) };
      }
      updateVault((draft) => {
        draft.stats.wins = Math.floor(wins);
        draft.stats.eliminations = Math.floor(eliminations);
        draft.stats.matchesPlayed = Math.floor(matchesPlayed);
        if (bpLevel !== undefined) draft.battlePassLevel = Math.floor(bpLevel);
      }, actor);
      const msg = `Updated career stats (Wins ${Math.floor(wins)}, Elims ${Math.floor(eliminations)}, Matches ${Math.floor(matchesPlayed)}).`;
      return { ok: true, message: msg, auditEntry: recordAudit(actor, 'set_stats', msg, true) };
    }

    case 'rotate_shop': {
      const updated = rotateVaultShop(actor);
      const msg = `Rotated Item Shop (${updated.shopOffers.length} unique offers, ${updated.shopRotationId}).`;
      return { ok: true, message: msg, auditEntry: recordAudit(actor, 'rotate_shop', msg, true) };
    }

    case 'shop_lockout': {
      const minutes = Number(safeArgs['minutes']);
      if (!Number.isFinite(minutes) || minutes < 0 || minutes > 10_080) {
        const error = 'Lockout minutes must be between 0 and 10,080 (7 days).';
        return { ok: false, error, auditEntry: recordAudit(actor, 'shop_lockout', error, false) };
      }
      const rounded = Math.floor(minutes);
      updateVault((draft) => {
        draft.shopLockoutUntil = rounded > 0 ? Date.now() + rounded * 60_000 : undefined;
      }, actor);
      const msg = rounded > 0
        ? `Locked Item Shop purchases for ${rounded} minute(s).`
        : 'Item Shop lockout lifted.';
      return { ok: true, message: msg, auditEntry: recordAudit(actor, 'shop_lockout', msg, true) };
    }

    case 'toggle_event': {
      const eventName = String(safeArgs['eventName'] || '').trim();
      if (!eventName || !/^[A-Za-z0-9_.-]{2,80}$/.test(eventName)) {
        const error = 'Event name must be 2–80 characters (letters, digits, _, ., -).';
        return { ok: false, error, auditEntry: recordAudit(actor, 'toggle_event', error, false) };
      }
      const active = Boolean(safeArgs['active']);
      const overrides = loadTimelineOverrides();
      overrides.events[eventName] = {
        event_name: eventName,
        active,
        active_since: active ? new Date().toISOString() : null,
        active_until: active ? new Date(Date.now() + 86400000 * 7).toISOString() : null,
      };
      saveTimelineOverrides(overrides);
      const msg = `Timeline event "${eventName}" set to ${active ? 'ACTIVE' : 'INACTIVE'}.`;
      return { ok: true, message: msg, auditEntry: recordAudit(actor, 'toggle_event', msg, true) };
    }

    case 'clear_events': {
      saveTimelineOverrides({ events: {}, active_playlist_override: null });
      const msg = 'Cleared all calendar event and playlist overrides.';
      return { ok: true, message: msg, auditEntry: recordAudit(actor, 'clear_events', msg, true) };
    }

    case 'set_playlist': {
      const raw = safeArgs['playlistId'];
      const playlistId = raw === null ? null : String(raw || '').trim();
      if (playlistId !== null && !/^[A-Za-z0-9_.-]{2,80}$/.test(playlistId)) {
        const error = 'Playlist ID must be 2–80 safe characters (or null to clear).';
        return { ok: false, error, auditEntry: recordAudit(actor, 'set_playlist', error, false) };
      }
      const overrides = loadTimelineOverrides();
      overrides.active_playlist_override = playlistId;
      saveTimelineOverrides(overrides);
      const msg = playlistId
        ? `Set active playlist override to "${playlistId}".`
        : 'Cleared active playlist override.';
      return { ok: true, message: msg, auditEntry: recordAudit(actor, 'set_playlist', msg, true) };
    }

    case 'set_build': {
      const buildVersion = String(safeArgs['buildVersion'] || '').trim();
      if (!isSupportedBuildVersion(buildVersion)) {
        const error = 'Unsupported build version (use OT1–OT15 or 0.00–44.99).';
        return { ok: false, error, auditEntry: recordAudit(actor, 'set_build', error, false) };
      }
      updateVault((draft) => {
        draft.buildVersion = buildVersion;
      }, actor);
      const msg = `Switched active build version to ${buildVersion}.`;
      return { ok: true, message: msg, auditEntry: recordAudit(actor, 'set_build', msg, true) };
    }

    case 'set_device': {
      const normalized = normalizeDeviceId(String(safeArgs['targetDevice'] || ''));
      if (!normalized) {
        const error = 'Unrecognized device ID.';
        return { ok: false, error, auditEntry: recordAudit(actor, 'set_device', error, false) };
      }
      const lanHostIp = String(safeArgs['lanHostIp'] || '').trim();
      if (lanHostIp && !isPrivateLanIpv4(lanHostIp)) {
        const error = 'LAN host IP must be a valid private IPv4 address (or 127.0.0.1).';
        return { ok: false, error, auditEntry: recordAudit(actor, 'set_device', error, false) };
      }
      updateVault((draft) => {
        draft.targetDevice = normalized;
        if (lanHostIp) draft.lanHostIp = lanHostIp;
      }, actor);
      const msg = `Updated target device to ${normalized}${lanHostIp ? ` (${lanHostIp})` : ''}.`;
      return { ok: true, message: msg, auditEntry: recordAudit(actor, 'set_device', msg, true) };
    }

    case 'sync_athena': {
      const vault = getVault();
      syncVaultAthenaFile();
      const msg = `Synced athena_profile.json (${vault.grantedItems.length} cosmetics).`;
      return { ok: true, message: msg, auditEntry: recordAudit(actor, 'sync_athena', msg, true) };
    }

    case 'reload_aes': {
      const normalized = normalizeAesKey(String(safeArgs['mainKey'] || ''));
      if (!normalized) {
        const error = 'Main AES key must be 32 bytes (64 hex characters).';
        return { ok: false, error, auditEntry: recordAudit(actor, 'reload_aes', error, false) };
      }
      const keyring = loadKeyring();
      keyring.main_key = normalized;
      saveKeyring(keyring);
      const msg = 'Validated and updated main AES keyring (value hidden).';
      return { ok: true, message: msg, auditEntry: recordAudit(actor, 'reload_aes', msg, true) };
    }

    default: {
      const error = `Unknown dev command: ${command}`;
      return { ok: false, error, auditEntry: recordAudit(actor, command || 'unknown', error, false) };
    }
  }
}

export function getEnvReadiness(env: NodeJS.ProcessEnv = process.env): Array<{
  key: string;
  label: string;
  configured: boolean;
}> {
  const check = (key: string, label: string) => ({
    key,
    label,
    configured: Boolean(String(env[key] || '').trim()),
  });
  return [
    check('DISCORD_CLIENT_ID', 'Discord OAuth Client ID'),
    check('DISCORD_CLIENT_SECRET', 'Discord OAuth Client Secret'),
    check('DISCORD_BOT_TOKEN', 'Discord Bot Token'),
    check('DISCORD_OWNER_ID', 'Owner Discord User ID'),
    check('PROJECTR_DEV_DISCORD_IDS', 'Extra Dev Discord IDs'),
    check('PROJECTR_ADMIN_SECRET', 'Backend Admin Shared Secret'),
    check('PROJECTR_VOICE_SECRET', 'Voice Relay HMAC Secret'),
  ];
}

export function setupDevRoutes(app: express.Express): void {
  const requireOwner = (
    req: express.Request,
    res: express.Response,
  ): { userId: string; username: string; role: DevRole } | null => {
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const session = getSessionEntry(sid);
    if (!session) {
      res.status(401).json({ ok: false, error: 'Connect your Discord account first.' });
      return null;
    }
    if (!session.discordUserId) {
      res.status(403).json({
        ok: false,
        error: 'Refresh your Discord session so your user ID can be verified.',
      });
      return null;
    }
    const access = isOwnerDiscordUser(session.discordUserId);
    if (!access.authorized) {
      res.status(403).json({
        ok: false,
        ownerConfigured: access.ownerConfigured,
        yourDiscordId: session.discordUserId,
        error: access.ownerConfigured
          ? 'This Discord account is not authorized for Owner Dev tools.'
          : 'Owner allowlist is not configured yet. Set DISCORD_OWNER_ID to your Discord user ID.',
      });
      return null;
    }
    return {
      userId: session.discordUserId,
      username: session.discordUsername || session.discordUserId,
      role: access.role,
    };
  };

  app.get('/api/dev/overview', (req, res) => {
    const owner = requireOwner(req, res);
    if (!owner) return;

    const vault = getVault();
    const keyring = loadKeyring();
    const timeline = loadTimelineOverrides();
    const hw = getHardwareProfile();
    const gateway = getBotGatewayStatus();

    res.json({
      ok: true,
      owner: {
        id: owner.userId,
        username: owner.username,
        role: owner.role,
      },
      vaultSummary: {
        displayName: vault.displayName,
        buildVersion: vault.buildVersion,
        progressionMode: vault.progressionMode,
        vbucks: vault.vbucks,
        battlePassLevel: vault.battlePassLevel,
        grantedCount: vault.grantedItems.length,
        shopOffersCount: vault.shopOffers.length,
        shopRotationId: vault.shopRotationId,
        shopLockoutUntil: vault.shopLockoutUntil || null,
        targetDevice: vault.targetDevice,
        lanHostIp: vault.lanHostIp,
        stats: vault.stats,
      },
      keyringStatus: {
        mainKeyConfigured: !/^0+$/.test(keyring.main_key),
        dynamicKeyCount: Object.keys(keyring.dynamic_keys).length,
        updatedAt: keyring.updated_at,
      },
      timeline,
      hardware: hw,
      gatewayStatus: gateway,
      envReadiness: getEnvReadiness(),
      commands: DEV_COMMAND_SPECS,
      auditLog: auditLog.slice(0, 30),
    });
  });

  app.post('/api/dev/command', (req, res) => {
    const owner = requireOwner(req, res);
    if (!owner) return;

    const body = (req.body || {}) as {
      command?: unknown;
      commandLine?: unknown;
      args?: unknown;
    };

    let command = typeof body.command === 'string' ? body.command.trim() : '';
    let args: Record<string, unknown> =
      body.args && typeof body.args === 'object' && !Array.isArray(body.args)
        ? (body.args as Record<string, unknown>)
        : {};

    if (!command && typeof body.commandLine === 'string') {
      const parsed = parseDevCommandLine(body.commandLine);
      if (!parsed) {
        const entry = recordAudit(
          `Owner (@${owner.username})`,
          'console',
          `Unrecognized command syntax: ${body.commandLine.slice(0, 60)}`,
          false,
        );
        res.status(400).json({
          ok: false,
          error: 'Unrecognized command. Try /vbucks 50000, /shop rotate, /lockout 0, /mode unlock_all, or /sync.',
          auditEntry: entry,
        });
        return;
      }
      command = parsed.command;
      args = parsed.args;
    }

    if (!command) {
      res.status(400).json({ ok: false, error: 'command or commandLine is required.' });
      return;
    }

    const result = executeDevCommand(command, args, `Owner (@${owner.username})`);
    const status = result.ok ? 200 : /already owned|duplicate/i.test(result.error || '') ? 409 : 400;
    res.status(status).json({
      ...result,
      auditLog: auditLog.slice(0, 30),
      vault: getVault(),
      timeline: loadTimelineOverrides(),
    });
  });
}
