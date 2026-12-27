import { lobbyBotApi } from './lobbyBotsProxy.ts';
import { FORTNITE_PNGS, resolveCosmeticPngUrl } from './fortniteAssets.ts';

/**
 * Discord `/bot` command group and button handlers.
 * All actions talk to the local lobby-bot engine only (portal built-in or the optional Rust
 * backend). No Epic live connection.
 */

export interface BotOption {
  name: string;
  value?: string | number | boolean;
  options?: BotOption[];
}

export interface BotDiscordEmbed {
  title: string;
  description: string;
  color: number;
  thumbnail?: { url: string };
  footer?: { text: string };
}

export interface BotSlashResult {
  embed: BotDiscordEmbed;
  components?: unknown[];
  ephemeral?: boolean;
}

const COLOR_GOLD = 0xf59e0b;
const COLOR_GREEN = 0x16a34a;
const COLOR_RED = 0xdc2626;
const COLOR_BLUE = 0x3b82f6;

interface BotSummary {
  id: string;
  mode: 'virtual' | 'linked';
  accountId: string;
  displayName: string;
  state: string;
  uptimeSeconds: number;
  equipped: Record<string, string>;
  equippedPngs?: Record<string, string | null>;
  settings: {
    mode: string;
    autoAcceptFriends: boolean;
    autoAcceptInvites: boolean;
    autoLeaveOnLaunch: boolean;
    playlist: string;
    botFill: number;
    level: number;
    crowns: number;
    platform: string;
    whitelist: string[];
    partyPin: string;
  };
  partyId?: string | null;
  partyMembers?: Array<{ accountId: string; displayName: string; ready: boolean; leader: boolean }>;
}

interface Snapshot {
  bots: BotSummary[];
  vaultLocked?: boolean;
  activity?: string[];
}

interface VaultEntry {
  id: string;
  label: string;
  accountIdMasked: string;
}

function optStr(options: BotOption[], name: string): string | undefined {
  const found = options.find((o) => o.name === name);
  return typeof found?.value === 'string' ? found.value.trim() : undefined;
}

function optNum(options: BotOption[], name: string): number | undefined {
  const found = options.find((o) => o.name === name);
  return typeof found?.value === 'number' && Number.isFinite(found.value) ? found.value : undefined;
}

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function footer(invoker: string): { text: string } {
  return { text: `Project R Lobby Bots (local only) • @${invoker}` };
}

function formatUptime(totalSeconds: number): string {
  const seconds = Math.max(0, Math.trunc(totalSeconds || 0));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function actionRow(botId: string): unknown[] {
  return [
    {
      type: 1,
      components: [
        { type: 2, style: 1, label: 'Ready Up', custom_id: `bot:ready:${botId}` },
        { type: 2, style: 2, label: 'Stop Emote', custom_id: `bot:stopemote:${botId}` },
        { type: 2, style: 1, label: 'Randomize Flex', custom_id: `bot:randomize:${botId}` },
        { type: 2, style: 4, label: 'Leave Party', custom_id: `bot:leave:${botId}` },
      ],
    },
  ];
}

async function getSnapshot(): Promise<Snapshot> {
  const res = await lobbyBotApi('GET', '');
  if (!res.ok) throw new Error(String(res.data['error'] || `Lobby bot engine returned HTTP ${res.status}.`));
  return res.data as unknown as Snapshot;
}

async function getVaultEntries(): Promise<VaultEntry[]> {
  const res = await lobbyBotApi('GET', '/vault');
  if (!res.ok) throw new Error(String(res.data['error'] || `Lobby bot engine returned HTTP ${res.status}.`));
  const entries = res.data['entries'];
  return Array.isArray(entries) ? (entries as VaultEntry[]) : [];
}

async function resolveBot(ref?: string): Promise<BotSummary> {
  const snap = await getSnapshot();
  const bots = snap.bots || [];
  if (bots.length === 0) throw new Error('No lobby bots exist yet. Use `/bot spawn` first.');
  const needle = (ref || '').trim().toLowerCase();
  if (!needle) return bots[0];
  const found = bots.find(
    (b) =>
      b.id.toLowerCase() === needle ||
      b.displayName.toLowerCase() === needle ||
      b.accountId.toLowerCase() === needle,
  );
  if (!found) throw new Error(`Bot '${ref}' was not found.`);
  return found;
}

function botLine(bot: BotSummary): string {
  const party = bot.partyMembers && bot.partyMembers.length > 0 ? bot.partyMembers.length : 0;
  return [
    `**${bot.displayName}** — \`${bot.mode.toUpperCase()}\` · \`${bot.state}\` · up ${formatUptime(bot.uptimeSeconds)}${party ? ` · party ${party}` : ''}`,
    `\`${bot.id}\` · account \`${bot.accountId}\``,
    `Outfit: \`${bot.equipped.outfit || 'none'}\` · Lv ${bot.settings.level} · Crowns ${bot.settings.crowns} · ${bot.settings.platform}`,
  ].join('\n');
}

function cosmeticSlot(sub: string): { slot: string; label: string } | null {
  switch (sub) {
    case 'skin':
      return { slot: 'outfit', label: 'Outfit' };
    case 'backbling':
      return { slot: 'backBling', label: 'Back Bling' };
    case 'pickaxe':
      return { slot: 'pickaxe', label: 'Pickaxe' };
    case 'emote':
      return { slot: 'emote', label: 'Emote' };
    case 'kicks':
      return { slot: 'kicks', label: 'Kicks' };
    default:
      return null;
  }
}

export async function runBotSlashCommand(
  sub: string,
  options: BotOption[],
  invoker: string,
): Promise<BotSlashResult> {
  const subName = sub.toLowerCase();

  if (subName === 'status') {
    const snap = await getSnapshot();
    const bots = snap.bots || [];
    if (bots.length === 0) {
      return {
        embed: {
          title: 'Lobby Bot Fleet (Local)',
          description:
            'No lobby bots yet. Spawn one with `/bot spawn mode:virtual` — no account login needed.\n\nBots run in your local portal (built-in) or the optional Project R backend only. They do not connect to Epic live servers or live parties.',
          color: COLOR_BLUE,
          footer: footer(invoker),
        },
      };
    }
    const lines = bots.slice(0, 8).map(botLine).join('\n\n');
    const extra = bots.length > 8 ? `\n\n...and ${bots.length - 8} more.` : '';
    return {
      embed: {
        title: `Lobby Bot Fleet (${bots.length})`,
        description: `${lines}${extra}\n\n*Local only — no Epic live connection.*`,
        color: COLOR_GOLD,
        thumbnail: { url: FORTNITE_PNGS.midas },
        footer: footer(invoker),
      },
      components: actionRow(bots[0].id),
    };
  }

  if (subName === 'spawn') {
    const mode = (optStr(options, 'mode') || 'virtual').toLowerCase() === 'linked' ? 'linked' : 'virtual';
    const payload: Record<string, string> = { mode };
    const name = optStr(options, 'name');
    if (name) payload['display_name'] = name;
    const preset = optStr(options, 'preset');
    if (preset) payload['preset_id'] = preset;
    if (mode === 'linked') {
      const vaultRef = optStr(options, 'vault_label');
      if (!vaultRef) throw new Error('Linked mode needs `vault_label` (see `/bot link`).');
      const entries = await getVaultEntries();
      const entry = entries.find(
        (e) => e.id.toLowerCase() === vaultRef.toLowerCase() || e.label.toLowerCase() === vaultRef.toLowerCase(),
      );
      if (!entry) throw new Error(`No vault entry matches '${vaultRef}'.`);
      payload['vault_id'] = entry.id;
    }
    const res = await lobbyBotApi('POST', '/spawn', payload);
    if (!res.ok) throw new Error(String(res.data['error'] || `Lobby bot engine returned HTTP ${res.status}.`));
    const bot = res.data['bot'] as unknown as BotSummary;
    return {
      embed: {
        title: 'Lobby Bot Spawned',
        description: [
          `**${bot.displayName}** is online on the local lobby-bot engine.`,
          `**Mode:** \`${bot.mode.toUpperCase()}\``,
          `**Bot ID:** \`${bot.id}\``,
          `**Account:** \`${bot.accountId}\``,
          `**State:** \`${bot.state}\``,
          '',
          '*Local only (portal built-in or optional backend) — no Epic live connection.*',
        ].join('\n'),
        color: COLOR_GREEN,
        thumbnail: { url: FORTNITE_PNGS.midas },
        footer: footer(invoker),
      },
      components: actionRow(bot.id),
    };
  }

  if (subName === 'link') {
    const label = optStr(options, 'label');
    const accountId = optStr(options, 'account_id');
    const deviceId = optStr(options, 'device_id');
    const secret = optStr(options, 'secret');
    if (!label || !accountId || !deviceId || !secret) {
      throw new Error('label, account_id, device_id and secret are all required. Re-run `/bot link` with every field.');
    }
    const res = await lobbyBotApi('POST', '/vault/link', {
      label,
      account_id: accountId,
      device_id: deviceId,
      secret,
    });
    if (!res.ok) throw new Error(String(res.data['error'] || `Lobby bot engine returned HTTP ${res.status}.`));
    const entry = res.data['entry'] as unknown as VaultEntry;
    return {
      ephemeral: true,
      embed: {
        title: 'Device Auth Linked',
        description: [
          `**Label:** \`${entry.label}\``,
          `**Account:** \`${entry.accountIdMasked}\``,
          `**Vault ID:** \`${entry.id}\``,
          'device_id and secret are now stored encrypted with AES-256-GCM. They are never shown again or logged.',
          '',
          '*Linked bots still run locally only — no Epic live connection.*',
        ].join('\n'),
        color: COLOR_GREEN,
        footer: footer(invoker),
      },
    };
  }

  if (subName === 'unlink') {
    const ref = optStr(options, 'label');
    if (!ref) throw new Error('label (or vault id) is required.');
    const entries = await getVaultEntries();
    const entry = entries.find(
      (e) => e.id.toLowerCase() === ref.toLowerCase() || e.label.toLowerCase() === ref.toLowerCase(),
    );
    if (!entry) throw new Error(`No vault entry matches '${ref}'.`);
    const res = await lobbyBotApi('DELETE', `/vault/${encodeURIComponent(entry.id)}`);
    if (!res.ok) throw new Error(String(res.data['error'] || `Lobby bot engine returned HTTP ${res.status}.`));
    return {
      ephemeral: true,
      embed: {
        title: 'Device Auth Unlinked & Wiped',
        description: `Vault entry **${entry.label}** (\`${entry.id}\`) was deleted. The encrypted device_id and secret are gone from SQLite.`,
        color: COLOR_GREEN,
        footer: footer(invoker),
      },
    };
  }

  if (subName === 'stop') {
    const bot = await resolveBot(optStr(options, 'bot_id'));
    const res = await lobbyBotApi('POST', `/${encodeURIComponent(bot.id)}/stop`, {});
    if (!res.ok) throw new Error(String(res.data['error'] || `Lobby bot engine returned HTTP ${res.status}.`));
    return {
      embed: {
        title: 'Lobby Bot Stopped',
        description: `**${bot.displayName}** (\`${bot.id}\`) is now \`Offline\`.`,
        color: COLOR_BLUE,
        footer: footer(invoker),
      },
    };
  }

  const slot = cosmeticSlot(subName);
  if (slot) {
    const query = optStr(options, 'query');
    if (!query) throw new Error('query (cosmetic name or id) is required.');
    const bot = await resolveBot(optStr(options, 'bot_id'));
    const res = await lobbyBotApi('PATCH', `/${encodeURIComponent(bot.id)}/cosmetics`, { [slot.slot]: query });
    if (!res.ok) throw new Error(String(res.data['error'] || `Lobby bot engine returned HTTP ${res.status}.`));
    const updated = res.data['bot'] as unknown as BotSummary;
    const value = updated.equipped[slot.slot] || '';
    return {
      embed: {
        title: `${slot.label} Updated`,
        description: [
          `**${updated.displayName}** equipped a new ${slot.label.toLowerCase()}.`,
          `**Template:** \`${value}\``,
          `**Bot ID:** \`${updated.id}\``,
          '',
          '*Applied in the local bot profile and local XMPP presence only.*',
        ].join('\n'),
        color: COLOR_GREEN,
        thumbnail: { url: resolveCosmeticPngUrl(value, undefined, FORTNITE_PNGS.midas) },
        footer: footer(invoker),
      },
    };
  }

  if (subName === 'style') {
    const payload: Record<string, unknown> = {};
    const level = optNum(options, 'level');
    const crowns = optNum(options, 'crowns');
    const platform = optStr(options, 'platform');
    if (level !== undefined) payload['level'] = Math.trunc(level);
    if (crowns !== undefined) payload['crowns'] = Math.trunc(crowns);
    if (platform) payload['platform'] = platform.toUpperCase();
    if (Object.keys(payload).length === 0) throw new Error('Provide at least one of level, crowns or platform.');
    const bot = await resolveBot(optStr(options, 'bot_id'));
    const res = await lobbyBotApi('PATCH', `/${encodeURIComponent(bot.id)}/settings`, payload);
    if (!res.ok) throw new Error(String(res.data['error'] || `Lobby bot engine returned HTTP ${res.status}.`));
    const updated = res.data['bot'] as unknown as BotSummary;
    return {
      embed: {
        title: 'Bot Style Updated',
        description: [
          `**${updated.displayName}** style saved for the local bot profile.`,
          `**Level:** ${updated.settings.level} · **Crown Wins:** ${updated.settings.crowns} · **Platform:** ${updated.settings.platform}`,
          '',
          '*Displayed in the local dashboard and local XMPP presence only.*',
        ].join('\n'),
        color: COLOR_GREEN,
        footer: footer(invoker),
      },
    };
  }

  if (subName === 'party') {
    const action = (optStr(options, 'action') || '').toLowerCase();
    if (!['ready', 'unready', 'leave', 'promote', 'kick', 'join'].includes(action)) {
      throw new Error('action must be ready, unready, leave, promote, kick or join.');
    }
    const bot = await resolveBot(optStr(options, 'bot_id'));
    const target = optStr(options, 'target');
    const res = await lobbyBotApi('POST', `/${encodeURIComponent(bot.id)}/party/action`, {
      action,
      ...(target ? { target } : {}),
      actor: invoker,
    });
    if (!res.ok) throw new Error(String(res.data['error'] || `Lobby bot engine returned HTTP ${res.status}.`));
    const snap = res.data as unknown as Snapshot;
    const updated = (snap.bots || []).find((b) => b.id === bot.id) || bot;
    const roster =
      updated.partyMembers && updated.partyMembers.length > 0
        ? updated.partyMembers
            .map((m) => `${m.leader ? '★ ' : ''}${m.displayName}${m.ready ? ' (ready)' : ''}`)
            .join(', ')
        : 'none';
    return {
      embed: {
        title: `Party Action: ${action}`,
        description: [
          `**${updated.displayName}** — party action \`${action}\` done on the local party engine.`,
          `**State:** \`${updated.state}\` · **Party:** ${updated.partyId ? `\`${updated.partyId}\`` : 'none'}`,
          `**Roster:** ${roster}`,
          updated.partyId ? `**Private-server playlist:** \`${updated.settings.playlist}\` · AI fill ${updated.settings.botFill}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
        color: COLOR_GREEN,
        footer: footer(invoker),
      },
    };
  }

  if (subName === 'mode') {
    const mode = (optStr(options, 'mode') || '').toLowerCase();
    if (!['bot_lobby', 'stay_in_match', 'afkhub'].includes(mode)) {
      throw new Error('mode must be bot_lobby, stay_in_match or afkhub.');
    }
    const bot = await resolveBot(optStr(options, 'bot_id'));
    const res = await lobbyBotApi('PATCH', `/${encodeURIComponent(bot.id)}/settings`, { mode });
    if (!res.ok) throw new Error(String(res.data['error'] || `Lobby bot engine returned HTTP ${res.status}.`));
    const updated = res.data['bot'] as unknown as BotSummary;
    return {
      embed: {
        title: 'Bot Automation Mode Updated',
        description: [
          `**${updated.displayName}** now uses \`${updated.settings.mode}\`.`,
          `Leave party on launch: \`${updated.settings.autoLeaveOnLaunch ? 'on' : 'off'}\``,
        ].join('\n'),
        color: COLOR_GREEN,
        footer: footer(invoker),
      },
    };
  }

  if (subName === 'whitelist') {
    const action = (optStr(options, 'action') || 'list').toLowerCase();
    if (!['add', 'remove', 'list'].includes(action)) throw new Error('action must be add, remove or list.');
    const bot = await resolveBot(optStr(options, 'bot_id'));
    const current = bot.settings.whitelist || [];
    if (action === 'list') {
      return {
        embed: {
          title: `Whitelist: ${bot.displayName}`,
          description: current.length === 0 ? 'The whitelist is empty (all local accounts allowed).' : current.map((n) => `• \`${n}\``).join('\n'),
          color: COLOR_BLUE,
          footer: footer(invoker),
        },
      };
    }
    const username = optStr(options, 'username');
    if (!username) throw new Error('username is required for add/remove.');
    const next =
      action === 'add'
        ? current.some((n) => n.toLowerCase() === username.toLowerCase())
          ? current
          : [...current, username]
        : current.filter((n) => n.toLowerCase() !== username.toLowerCase());
    const res = await lobbyBotApi('PATCH', `/${encodeURIComponent(bot.id)}/settings`, { whitelist: next });
    if (!res.ok) throw new Error(String(res.data['error'] || `Lobby bot engine returned HTTP ${res.status}.`));
    return {
      embed: {
        title: `Whitelist Updated (${action})`,
        description: next.length === 0 ? 'The whitelist is now empty.' : next.map((n) => `• \`${n}\``).join('\n'),
        color: COLOR_GREEN,
        footer: footer(invoker),
      },
    };
  }

  if (subName === 'chat') {
    const message = optStr(options, 'message');
    if (!message) throw new Error('message is required.');
    const bot = await resolveBot(optStr(options, 'bot_id'));
    const res = await lobbyBotApi('POST', `/${encodeURIComponent(bot.id)}/chat`, { message, from: invoker });
    if (!res.ok) throw new Error(String(res.data['error'] || `Lobby bot engine returned HTTP ${res.status}.`));
    const reply = typeof res.data['reply'] === 'string' ? (res.data['reply'] as string) : '';
    return {
      embed: {
        title: `Party Chat → ${bot.displayName}`,
        description: `**You:** ${message.slice(0, 200)}\n**Bot:** ${reply ? reply.slice(0, 1200) : 'Message added to the local party feed.'}`,
        color: COLOR_GREEN,
        footer: footer(invoker),
      },
    };
  }

  throw new Error(`Unknown /bot subcommand '${sub}'.`);
}

export async function runBotButtonAction(
  action: string,
  botId: string,
  invoker: string,
): Promise<BotSlashResult> {
  const bot = await resolveBot(botId || undefined);
  const enc = encodeURIComponent(bot.id);

  if (action === 'ready') {
    const res = await lobbyBotApi('POST', `/${enc}/party/action`, { action: 'ready' });
    if (!res.ok) throw new Error(String(res.data['error'] || `Lobby bot engine returned HTTP ${res.status}.`));
    return {
      embed: {
        title: 'Ready Up',
        description: `**${bot.displayName}** is ready in the local party.`,
        color: COLOR_GREEN,
        footer: footer(invoker),
      },
    };
  }

  if (action === 'stopemote') {
    const res = await lobbyBotApi('PATCH', `/${enc}/cosmetics`, { emote: '' });
    if (!res.ok) throw new Error(String(res.data['error'] || `Lobby bot engine returned HTTP ${res.status}.`));
    return {
      embed: {
        title: 'Emote Cleared',
        description: `**${bot.displayName}** cleared the emote slot.`,
        color: COLOR_GREEN,
        footer: footer(invoker),
      },
    };
  }

  if (action === 'randomize') {
    const res = await lobbyBotApi('POST', `/${enc}/events`, { event: 'randomize' });
    if (!res.ok) throw new Error(String(res.data['error'] || `Lobby bot engine returned HTTP ${res.status}.`));
    const updated = res.data['bot'] as unknown as BotSummary;
    return {
      embed: {
        title: 'Flex Randomized',
        description: `**${updated.displayName}** rolled \`${updated.equipped.outfit || 'none'}\`${updated.equipped.emote ? ` + emote \`${updated.equipped.emote}\`` : ''}.`,
        color: COLOR_GOLD,
        thumbnail: { url: resolveCosmeticPngUrl(updated.equipped.outfit, undefined, FORTNITE_PNGS.midas) },
        footer: footer(invoker),
      },
    };
  }

  if (action === 'leave') {
    const res = await lobbyBotApi('POST', `/${enc}/party/action`, { action: 'leave' });
    if (!res.ok) throw new Error(String(res.data['error'] || `Lobby bot engine returned HTTP ${res.status}.`));
    return {
      embed: {
        title: 'Left Party',
        description: `**${bot.displayName}** left the local party and is idle in the lobby.`,
        color: COLOR_BLUE,
        footer: footer(invoker),
      },
    };
  }

  throw new Error(`Unknown bot button action '${action}'.`);
}

export { COLOR_RED };
