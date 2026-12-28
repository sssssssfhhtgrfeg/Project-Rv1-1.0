import fs from 'node:fs';
import {
  CURATED_PRESETS,
  STW_MISSIONS,
  applyCuratedPreset,
  applyUnlockAllMax,
  equipVaultItem,
  getVault,
  grantVaultItem,
  isPrivateLanIpv4,
  isSupportedBuildVersion,
  normalizeDeviceId,
  resolveVaultPath,
  revokeVaultItem,
  rotateVaultShop,
  updateVault,
  type EquippedLoadout,
} from './vaultStore.ts';
import {
  getCosmeticCacheStats,
  renderLockerCollage,
  syncVaultAthenaFile,
  type LockerCategoryFilter,
  type LockerSortMode,
  type LockerSource,
  type LockerTheme,
} from './lockerChecker.ts';
import { rotateVaultShopLive } from './shopSync.ts';
import {
  getHardwareProfile,
  loadKeyring,
  loadTimelineOverrides,
  saveTimelineOverrides,
} from './dataminerRoutes.ts';
import { isOwnerDiscordUser } from './devConsole.ts';
import { runBotButtonAction, runBotSlashCommand } from './lobbyBotDiscord.ts';
import {
  FORTNITE_PNGS,
  getChapterPngUrl,
  getEventPngUrl,
  getPlatformPngUrl,
  getSeasonPngUrl,
  resolveCosmeticPngUrl,
} from './fortniteAssets.ts';
import {
  applyStwSandboxMax,
  grantStwBundleToVault,
  inspectStwExclusiveItem,
  listFilteredStwExclusives,
  renderStwExclusivesShowcaseCard,
  type StwBundleId,
  type StwExclusiveCategory,
} from './stwExclusives.ts';
import {
  applyStwCrossEraMaxToVault,
  applyStwDropPackInVault,
  renderStwSummaryCardPng,
  type StwPerkMode,
  type StwTierMode,
} from './stwCrossEraMax.ts';
import {
  buildFullCheckerReport,
  listPublicAccounts,
  setActiveCheckerAccount,
  updateCheckerPrivacy,
  type CheckerViewMode,
} from './lockerCheckerV2.ts';
import {
  ALL_28_CATEGORIES,
  queryLosslessChecker,
} from './appleChecker.ts';
import {
  diffUnreleasedBuilds,
  grantUnreleasedItemToSandbox,
  queryUnreleasedCatalog,
} from './unreleasedCatalog.ts';
import { buildFnggLinkForAccount } from './fnggLink.ts';
import { connectEpicAccount, getEpicBridgeStatus, resolveBackendAccount } from './epicBridge.ts';

const DISCORD_GATEWAY_URL = 'wss://gateway.discord.gg/?v=10&encoding=json';
const DISCORD_API_BASE = 'https://discord.com/api/v10';

export interface BotGatewayStatus {
  enabled: boolean;
  connected: boolean;
  botTag: string | null;
  lastError: string | null;
  connectedAt: string | null;
  handledInteractions: number;
}

const gatewayStatus: BotGatewayStatus = {
  enabled: false,
  connected: false,
  botTag: null,
  lastError: null,
  connectedAt: null,
  handledInteractions: 0,
};

export function getBotGatewayStatus(): BotGatewayStatus {
  return { ...gatewayStatus };
}

interface InteractionOption {
  name: string;
  value?: string | number | boolean;
  options?: InteractionOption[];
}

function optStr(options: InteractionOption[], name: string): string | undefined {
  const found = options.find((o) => o.name === name);
  return typeof found?.value === 'string' ? found.value : undefined;
}

function optNum(options: InteractionOption[], name: string): number | undefined {
  const found = options.find((o) => o.name === name);
  return typeof found?.value === 'number' ? found.value : undefined;
}

function optBool(options: InteractionOption[], name: string): boolean | undefined {
  const found = options.find((o) => o.name === name);
  return typeof found?.value === 'boolean' ? found.value : undefined;
}

function formatBuildLabel(version: string): string {
  const clean = version.trim();
  return /^ot/i.test(clean) ? clean.toUpperCase() : `v${clean}`;
}

function formatLockerCountLabel(v: ReturnType<typeof getVault>): string {
  if (v.progressionMode === 'unlock_all') {
    const cache = getCosmeticCacheStats();
    if (cache.releasedCount > 100) {
      return `${cache.releasedCount.toLocaleString()} Released Cosmetics (${cache.unreleasedExcluded.toLocaleString()} unreleased excluded)`;
    }
    return 'All Released OT1–v44.10 Cosmetics (syncing index…)';
  }
  return `${v.grantedItems.length.toLocaleString()} Locker Items`;
}

export interface DiscordInteractionAuthShape {
  member?: {
    permissions?: string;
    user?: { id?: string };
  };
  user?: { id?: string };
}

export function mapChapterToBuildVersion(chapter: number): string | null {
  switch (Math.trunc(chapter)) {
    case 1:
      return '10.40';
    case 2:
      return '12.61';
    case 3:
      return '20.40';
    case 4:
      return '27.00';
    case 5:
      return '31.40';
    case 6:
      return '33.00';
    case 7:
      return '40.00';
    case 8:
      return '44.10';
    default:
      return null;
  }
}

export function isOwnerOnlyCommand(commandName: string): boolean {
  return commandName === 'owner';
}

export function isStrictOwnerDiscordUser(
  interaction: DiscordInteractionAuthShape,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const userId = String(interaction.member?.user?.id || interaction.user?.id || '').trim();
  return isOwnerDiscordUser(userId, env).authorized;
}

export function isMutatingAdminCommand(
  commandName: string,
  options: InteractionOption[],
): boolean {
  if (
    commandName === 'season' ||
    commandName === 'chapter' ||
    commandName === 'grant' ||
    commandName === 'revoke' ||
    commandName === 'shop-rotate' ||
    commandName === 'event' ||
    commandName === 'playlist' ||
    commandName === 'lockout' ||
    commandName === 'vbucks' ||
    commandName === 'peely' ||
    commandName === 'launcher' ||
    commandName === 'launcher-hybrid' ||
    commandName === 'platform' ||
    commandName === 'owner' ||
    commandName === 'preset' ||
    commandName === 'equip' ||
    commandName === 'grant-all-clean' ||
    commandName === 'stw-grant' ||
    commandName === 'stw-founder' ||
    commandName === 'stw-pickaxes' ||
    commandName === 'stw-banners' ||
    commandName === 'stw-autosquad' ||
    commandName === 'stw-claim-daily'
  ) {
    return true;
  }
  if (commandName === 'locker' && optStr(options, 'mode')) {
    return true;
  }
  if (commandName === 'unreleased' && options.some((o) => o.name === 'grant')) {
    return true;
  }
  return false;
}

export function isAuthorizedDiscordAdmin(
  interaction: DiscordInteractionAuthShape,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const PERM_ADMINISTRATOR = 0x8n;
  const userId = String(interaction.member?.user?.id || interaction.user?.id || '').trim();
  const ownerId = String(env['DISCORD_OWNER_ID'] || '').trim();
  if (ownerId && userId && ownerId === userId) {
    return true;
  }

  const devIdsRaw = String(env['PROJECTR_DEV_DISCORD_IDS'] || '').trim();
  if (devIdsRaw && userId) {
    const devIds = devIdsRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (devIds.includes(userId)) {
      return true;
    }
  }

  const permsRaw = interaction.member?.permissions;
  if (typeof permsRaw === 'string') {
    if (!/^\d+$/.test(permsRaw.trim())) {
      return false;
    }
    try {
      return (BigInt(permsRaw.trim()) & PERM_ADMINISTRATOR) !== 0n;
    } catch {
      return false;
    }
  }

  // Allow non-guild local invocations only when no explicit owner/dev allowlist is set.
  return !ownerId && !devIdsRaw;
}

export interface DiscordEmbedPayload {
  title: string;
  description: string;
  color: number;
  thumbnail?: { url: string };
  image?: { url: string };
  footer?: { text: string };
}

export interface CommandReplyResult extends DiscordEmbedPayload {
  ephemeral?: boolean;
  extraEmbeds?: DiscordEmbedPayload[];
}

export function runCommandAgainstVault(
  commandName: string,
  options: InteractionOption[],
  invoker: string,
): CommandReplyResult {
  const COLOR_GOLD = 0xf59e0b;
  const COLOR_GREEN = 0x16a34a;
  const COLOR_RED = 0xdc2626;
  const actor = `Discord (@${invoker})`;
  const footer = { text: 'Project R V3.0.0 • Official Fortnite PNGs (No AI)' };

  switch (commandName) {
    case 'status': {
      const v = getVault();
      const thumb = resolveCosmeticPngUrl(v.equipped.character, undefined, FORTNITE_PNGS.theScientist);
      return {
        title: `Project R V3.0.0 — Cloud & Vault (${formatBuildLabel(v.buildVersion)})`,
        description: [
          `**Mode:** \`${v.progressionMode}\` (${formatLockerCountLabel(v)})`,
          `**V-Bucks:** \`${v.vbucks.toLocaleString()}\` | **BP Level:** \`${v.battlePassLevel.toLocaleString()}\` (\`${v.xp.toLocaleString()} XP\`)`,
          `**Refunds:** \`${v.returnTickets}/3\` | **STW:** \`PL ${v.stwPowerLevel}\` (Twine: \`${v.stwTwinePeaksUnlocked ? 'Unlocked' : 'Locked'}\`)`,
          `**Vault Isolation:** \`offline_vault.redb\` / \`online_vault.redb\` (\`redb 2.1\` schema v3 + \`.redb.bak\`)`,
          `**Target Device:** \`${v.targetDevice}\` (LAN Host: \`${v.lanHostIp}\`)`,
          `**Playlist / Bots:** \`${v.playlistId}\` (\`${v.botCount}\` merged C++20 BT AI bots)`,
          `**Creative 1.0:** \`v7.00–v44.10+\` Hub (16 portals), \`WID_CreativeTool\`, 25 devices & 12-digit codes`,
          `**Voice Relay:** Local HTTP + \`/ws/voice\` (HMAC room tokens)`,
        ].join('\n'),
        color: COLOR_GREEN,
        thumbnail: { url: thumb },
        footer,
      };
    }

    case 'stats': {
      const v = getVault();
      const setWins = optNum(options, 'wins');
      const setElims = optNum(options, 'eliminations');
      const setLevel = optNum(options, 'level');
      const outfitPng = resolveCosmeticPngUrl(v.equipped.character, undefined, FORTNITE_PNGS.midas);
      if (setWins !== undefined || setElims !== undefined || setLevel !== undefined) {
        const updated = updateVault((draft) => {
          if (setWins !== undefined) draft.stats.wins = Math.max(0, Math.min(100000, Math.trunc(setWins)));
          if (setElims !== undefined) draft.stats.eliminations = Math.max(0, Math.min(1000000, Math.trunc(setElims)));
          if (setLevel !== undefined) {
            draft.battlePassLevel = Math.max(1, Math.min(1000, Math.trunc(setLevel)));
            draft.xp = draft.battlePassLevel * 80000;
          }
        }, actor);
        return {
          title: `Updated Locker & Career Stats — ${updated.displayName}`,
          description: [
            `**Battle Pass Level:** \`${updated.battlePassLevel.toLocaleString()}\` (\`${updated.xp.toLocaleString()} XP\`)`,
            `**Wins:** \`${updated.stats.wins.toLocaleString()}\` | **Eliminations:** \`${updated.stats.eliminations.toLocaleString()}\` | **Matches:** \`${updated.stats.matchesPlayed.toLocaleString()}\``,
            `**V-Bucks:** \`${updated.vbucks.toLocaleString()}\` | **Refund Tickets:** \`${updated.returnTickets}/3\``,
            `**Locker:** ${formatLockerCountLabel(updated)} | **STW Power Level:** \`PL ${updated.stwPowerLevel}\``,
          ].join('\n'),
          color: COLOR_GREEN,
          thumbnail: { url: outfitPng },
          footer,
        };
      }
      return {
        title: `Locker & Career Stats — ${v.displayName}`,
        description: [
          `**Active Season:** \`${formatBuildLabel(v.buildVersion)}\` | **Locker Mode:** \`${v.progressionMode}\``,
          `**Locker:** ${formatLockerCountLabel(v)}`,
          `**V-Bucks:** \`${v.vbucks.toLocaleString()}\` | **Refunds:** \`${v.returnTickets}/3\` | **BP Level:** \`${v.battlePassLevel.toLocaleString()}\` (\`${v.xp.toLocaleString()} XP\`)`,
          `**Wins:** \`${v.stats.wins.toLocaleString()}\` | **Eliminations:** \`${v.stats.eliminations.toLocaleString()}\` | **Matches:** \`${v.stats.matchesPlayed.toLocaleString()}\``,
          `**Solid Gold Peely:** \`${v.solidGoldPeelyPercent}%\` | **Scratched 8-Ball:** \`${v.scratched8BallPercent}%\``,
          `**Equipped Outfit:** \`${v.equipped.character}\``,
          `**STW Power Level:** \`PL ${v.stwPowerLevel}\` (Twine Peaks: \`${v.stwTwinePeaksUnlocked ? 'Unlocked' : 'Locked'}\`)`,
          `**Creative Minutes:** \`${v.stats.creativeMinutes.toLocaleString()}\``,
        ].join('\n'),
        color: COLOR_GOLD,
        thumbnail: { url: outfitPng },
        image: { url: outfitPng },
        footer,
      };
    }

    case 'season': {
      const version = (optStr(options, 'version') || '44.10').trim().replace(/^v/i, '');
      if (!isSupportedBuildVersion(version)) {
        return {
          title: 'Unsupported Build Version',
          description: `Version \`${version}\` is outside supported \`eras.toml\` range \`OT1 – 44.10+\`.`,
          color: COLOR_RED,
          thumbnail: { url: FORTNITE_PNGS.jonesy },
          footer,
        };
      }
      const updated = updateVault((v) => {
        v.buildVersion = version;
      }, actor);
      const seasonPng = getSeasonPngUrl(updated.buildVersion);
      return {
        title: `Switched Active Season to ${formatBuildLabel(updated.buildVersion)}`,
        description: `Synced cleanly across \`eras.toml\` (\`OT1–v44.10+\`). Creative 1.0 unlocks on \`v7.00+\`, with \`.pak\`/\`.utoc\` asset scanning ready.`,
        color: COLOR_GREEN,
        thumbnail: { url: seasonPng },
        image: { url: seasonPng },
        footer,
      };
    }

    case 'chapter': {
      const rawChapter = optNum(options, 'number') ?? 5;
      const version = mapChapterToBuildVersion(rawChapter);
      if (!version) {
        return {
          title: 'Unsupported Chapter',
          description: `Chapter \`${rawChapter}\` is outside supported range \`1 – 8\`.`,
          color: COLOR_RED,
          thumbnail: { url: FORTNITE_PNGS.jonesy },
          footer,
        };
      }
      const updated = updateVault((v) => {
        v.buildVersion = version;
      }, actor);
      const chapPng = getChapterPngUrl(rawChapter);
      return {
        title: `Switched to Chapter ${Math.trunc(rawChapter)} (${formatBuildLabel(updated.buildVersion)})`,
        description: `Active era updated in the vault without needing the game launched. Full \`eras.toml\` capability matrix applied.`,
        color: COLOR_GREEN,
        thumbnail: { url: chapPng },
        image: { url: chapPng },
        footer,
      };
    }

    case 'lockout': {
      const rawMinutes = optNum(options, 'minutes') ?? 0;
      const minutes = Math.max(0, Math.min(10080, Math.trunc(rawMinutes)));
      const nowSecs = Math.floor(Date.now() / 1000);
      const lockoutUntil = minutes === 0 ? 0 : nowSecs + minutes * 60;
      updateVault((v) => {
        v.shopLockoutUntil = lockoutUntil;
      }, actor);
      return {
        title: minutes === 0 ? 'Item Shop Lockout Cleared' : `Item Shop Locked for ${minutes}m`,
        description:
          minutes === 0
            ? 'Item Shop purchases are unlocked again in the vault.'
            : `Shop purchases paused until unix \`${lockoutUntil}\`.`,
        color: COLOR_GREEN,
        thumbnail: { url: minutes === 0 ? FORTNITE_PNGS.vbucks : FORTNITE_PNGS.omega },
        footer,
      };
    }

    case 'launcher': {
      const action = optStr(options, 'action') || 'status';
      if (action === 'status') {
        const v = getVault();
        return {
          title: 'ProjectR-Launcher V3.0.0 — Queue & Features',
          description: [
            `**Version:** \`${formatBuildLabel(v.buildVersion)}\` | **Target Device:** \`${v.targetDevice}\``,
            `**Playlist:** \`${v.playlistId}\` | **Merged BT AI Bots:** \`${v.botCount}\``,
            `**Queued Action:** \`${v.launcherPendingAction || 'none'}\``,
            `**Diagnostics:** TCP/UDP preflight (\`3551\`/\`3552\`/\`3553\`/\`7777\`), FNV-1a DLL check & crash bundling`,
            `**Updates:** Opt-in **Check for Updates** verified via \`SHA256SUMS.txt\` (no silent patching)`,
            `**Creative 1.0:** Build-aware \`.pak\`/\`.utoc\` scanner (\`scan-creative\`) & 12-digit island codes`,
          ].join('\n'),
          color: COLOR_GOLD,
          thumbnail: { url: FORTNITE_PNGS.battleBus },
          footer,
        };
      }
      const playlist = optStr(options, 'playlist');
      const bots = optNum(options, 'bots');
      const ver = optStr(options, 'version')?.trim().replace(/^v/i, '');
      if (ver && !isSupportedBuildVersion(ver)) {
        return {
          title: 'Unsupported Build Version',
          description: `Version \`${ver}\` is outside supported range \`OT1 – 44.10+\`.`,
          color: COLOR_RED,
          thumbnail: { url: FORTNITE_PNGS.battleBus },
          footer,
        };
      }
      const updated = updateVault((v) => {
        v.launcherPendingAction = action;
        if (playlist) v.playlistId = playlist;
        if (bots !== undefined) v.botCount = Math.max(0, Math.min(99, Math.trunc(bots)));
        if (ver) v.buildVersion = ver;
        if (action === 'launch') v.sessionActive = true;
        if (action === 'stop') v.sessionActive = false;
      }, actor);
      return {
        title: `Launcher Preset Updated: ${action}`,
        description: `Queued \`${action}\` (Season \`${formatBuildLabel(updated.buildVersion)}\`, Playlist \`${updated.playlistId}\`, AI Bots \`${updated.botCount}\`). Saved cleanly with game closed.`,
        color: COLOR_GREEN,
        thumbnail: { url: FORTNITE_PNGS.battleBus },
        footer,
      };
    }

    case 'launcher-hybrid': {
      const action = optStr(options, 'action') || 'status';
      const mode = optStr(options, 'mode') || 'hybrid';
      if (action === 'status') {
        const v = getVault();
        return {
          title: 'ProjectR-Launcher (Portal Sync & Local Backend)',
          description: [
            `**Mode:** \`${mode.toUpperCase()}\` (Local Portal Sync + Offline Session)`,
            `**Session Active:** \`${v.secondaryLauncherActive ? 'Running' : 'Stopped'}\``,
            `**Pending Action:** \`${v.secondaryLauncherPendingAction || 'none'}\``,
            `**Sync Path:** \`portal_vault.json -> launcher -> POST /api/projectr/portal/sync\``,
            `**Toggles:** \`disableMarks=${v.disableMarks ? 'on' : 'off'}, classicEmoteWheel=${v.classicEmoteWheel ? 'on' : 'off'}, victoryCrowns=${v.victoryCrowns ?? 99}, rankedRank=${v.rankedRank || 'Unreal #1'}\``,
            `**Routing:** \`Loopback only (127.0.0.1:3551 HTTP / :3552 XMPP / :3553 Admin)\``,
          ].join('\n'),
          color: COLOR_GOLD,
          thumbnail: { url: FORTNITE_PNGS.theScientist },
          footer,
        };
      }
      const updated = updateVault((v) => {
        v.secondaryLauncherPendingAction = action;
        if (action === 'launch' || action === 'bypass') v.secondaryLauncherActive = true;
        if (action === 'stop') v.secondaryLauncherActive = false;
      }, actor);
      return {
        title: `Launcher Action Queued: ${action.toUpperCase()}`,
        description: [
          `**Action Queued:** \`${action}\``,
          `**Routing Mode:** \`${mode}\``,
          `**Launcher:** \`ProjectR-Launcher picks up the action on its next poll\``,
          `**Scope:** \`Offline / private loopback sessions only - no live Epic party routing\``,
        ].join('\n'),
        color: COLOR_GREEN,
        thumbnail: { url: FORTNITE_PNGS.theScientist },
        footer,
      };
    }

    case 'locker': {
      const modeRaw = optStr(options, 'mode') === 'progression' ? 'progression' : 'unlock_all';
      const updated = updateVault((v) => {
        if (modeRaw === 'unlock_all') {
          applyUnlockAllMax(v);
        } else {
          v.progressionMode = 'progression';
        }
      }, actor);
      const thumb = resolveCosmeticPngUrl(updated.equipped.character, undefined, FORTNITE_PNGS.blackKnight);
      return {
        title: `Locker Mode Updated: ${updated.progressionMode}`,
        description:
          modeRaw === 'unlock_all'
            ? `**Maxed Everything (OT1–v44.10+, Unreleased Excluded):**\n• **Locker:** ${formatLockerCountLabel(updated)}\n• **Unified Index:** 25k+ (\`br\`, \`tracks\`, \`instruments\`, \`cars\`, \`lego\`, \`legoKits\`, \`beans\`)\n• **V-Bucks:** \`1,000,000\` | **BP Level:** \`1,000\` (\`80M XP\`)\n• **STW:** \`PL 145\` (Twine Peaks + 144s) | **Refunds:** \`3/3\`\n• **Golden Peely & 8-Ball:** \`100%\``
            : `Progression mode saved without launching Fortnite (**${updated.grantedItems.length}** tracked items, duplicate protection active).`,
        color: COLOR_GREEN,
        thumbnail: { url: thumb },
        image: { url: thumb },
        footer,
      };
    }

    case 'grant': {
      const tid = (optStr(options, 'template_id') || '').trim();
      if (!tid || tid.length > 160) {
        return {
          title: 'Invalid Template ID',
          description: 'Provide a valid ID such as `AthenaCharacter:CID_028_Athena_Commando_F`.',
          color: COLOR_RED,
          thumbnail: { url: FORTNITE_PNGS.renegadeRaider },
          footer,
        };
      }
      const result = grantVaultItem(tid, actor);
      const itemPng = resolveCosmeticPngUrl(result.item.templateId, result.item.name, FORTNITE_PNGS.renegadeRaider);
      if (!result.ok) {
        return {
          title: `Already Owned: ${result.item.name}`,
          description: result.error || `You already own \`${result.item.templateId}\` — duplicate cosmetics cannot be granted.`,
          color: COLOR_RED,
          thumbnail: { url: itemPng },
          image: { url: itemPng },
          footer,
        };
      }
      return {
        title: `Granted Cosmetic: ${result.item.name}`,
        description: `Added \`${result.item.templateId}\` (**${result.item.category}**) to your Locker (**${result.vault.grantedItems.length}** items total).`,
        color: COLOR_GREEN,
        thumbnail: { url: itemPng },
        image: { url: itemPng },
        footer,
      };
    }

    case 'revoke': {
      const templateId = (optStr(options, 'template_id') || '').trim();
      if (!templateId) {
        return {
          title: 'Missing Template ID',
          description: 'Provide a cosmetic `template_id` to remove.',
          color: COLOR_RED,
          thumbnail: { url: FORTNITE_PNGS.blackKnight },
          footer,
        };
      }
      const itemPng = resolveCosmeticPngUrl(templateId, undefined, FORTNITE_PNGS.blackKnight);
      revokeVaultItem(templateId, actor);
      return {
        title: 'Cosmetic Revoked',
        description: `Removed \`${templateId}\` from the locker.`,
        color: COLOR_GOLD,
        thumbnail: { url: itemPng },
        footer,
      };
    }

    case 'vbucks': {
      const rawAmount = optNum(options, 'amount') ?? 13500;
      const amount = Math.max(0, Math.min(1000000, Math.trunc(rawAmount)));
      const updated = updateVault((v) => {
        v.vbucks = amount;
      }, actor);
      return {
        title: 'V-Bucks Balance Updated',
        description: `Balance set to **${updated.vbucks.toLocaleString()} V-Bucks** without launching the game.`,
        color: COLOR_GREEN,
        thumbnail: { url: FORTNITE_PNGS.vbucks },
        image: { url: FORTNITE_PNGS.vbucks },
        footer,
      };
    }

    case 'peely': {
      const skin = optStr(options, 'skin') === '8ball' ? '8ball' : 'peely';
      const pct = Math.max(0, Math.min(100, Math.trunc(optNum(options, 'percent') ?? 100)));
      const updated = updateVault((v) => {
        if (skin === '8ball') {
          v.scratched8BallPercent = pct;
        } else {
          v.solidGoldPeelyPercent = pct;
        }
      }, actor);
      const label = skin === '8ball' ? 'Scratched 8-Ball' : 'Solid Gold Peely';
      const levelNote = skin === 'peely' ? ` (Level \`${Math.trunc((pct * 350) / 100)}/350\`)` : '';
      const skinPng = skin === '8ball' ? FORTNITE_PNGS.eightBall : FORTNITE_PNGS.agentPeely;
      return {
        title: `${label} Updated`,
        description: `Set **${label}** to **${pct}%**${levelNote}. Current V-Bucks: \`${updated.vbucks.toLocaleString()}\`.`,
        color: COLOR_GREEN,
        thumbnail: { url: skinPng },
        image: { url: skinPng },
        footer,
      };
    }

    case 'shop':
    case 'shop-rotate': {
      const isRotate = commandName === 'shop-rotate' || (optBool(options, 'rotate') ?? false);
      const v = isRotate ? rotateVaultShop(actor) : getVault();
      const sourceLabel = v.shopSource === 'live' ? 'Live Daily Shop' : 'Curated Rotation';
      const lines = v.shopOffers.map((o) => {
        const owned =
          v.progressionMode === 'unlock_all' ||
          v.grantedItems.some((item) => item.templateId.toLowerCase() === o.templateId.toLowerCase());
        return `• **${o.title}** (${o.section}) — \`${o.priceVbucks} V-Bucks\`${owned ? ' · **Owned**' : ''}`;
      });
      const extraEmbeds: DiscordEmbedPayload[] = v.shopOffers.slice(0, 8).map((o) => {
        const owned =
          v.progressionMode === 'unlock_all' ||
          v.grantedItems.some((item) => item.templateId.toLowerCase() === o.templateId.toLowerCase());
        return {
          title: `${o.title} (${o.rarity})`,
          description: `${o.section} • ${o.category} • **${owned ? 'Owned (Duplicate Blocked)' : `${o.priceVbucks} V-Bucks`}**`,
          color: owned ? COLOR_GREEN : COLOR_GOLD,
          thumbnail: {
            url:
              o.iconUrl && /^https:\/\/fortnite\.gg\/img\/items\/\d+\/icon\.png$/i.test(o.iconUrl)
                ? o.iconUrl
                : resolveCosmeticPngUrl(
                    o.templateId,
                    o.title,
                    o.iconUrl && /\.png(\?|$)/i.test(o.iconUrl) ? o.iconUrl : FORTNITE_PNGS.vbucks,
                  ),
          },
        };
      });
      return {
        title: isRotate ? `Item Shop Rotated (${sourceLabel})` : `Project R Item Shop (${sourceLabel})`,
        description: [
          `**Rotation:** \`${v.shopRotationId}\` • **Offers:** \`${v.shopOffers.length}\` unique items`,
          `**V-Bucks Balance:** \`${v.vbucks.toLocaleString()}\``,
          '',
          ...lines,
        ].join('\n'),
        color: isRotate ? COLOR_GREEN : COLOR_GOLD,
        thumbnail: { url: FORTNITE_PNGS.vbucks },
        footer,
        extraEmbeds,
      };
    }

    case 'stw': {
      const v = getVault();
      const lines = STW_MISSIONS.map(
        (m) => `• **${m.zone}**: ${m.missionName} (\`+${m.vbucksReward} V-Bucks\`)`,
      );
      return {
        title: `Save the World — Power Level ${v.stwPowerLevel}`,
        description: [
          `**Twine Peaks & 144 Schematics:** \`${v.stwTwinePeaksUnlocked ? 'Unlocked' : 'Locked'}\``,
          `**STW Runtime:** Self-hosted \`stw_runtime.cpp\` + UDP match telemetry`,
          '',
          ...lines,
        ].join('\n'),
        color: COLOR_GOLD,
        thumbnail: { url: FORTNITE_PNGS.roseTeamLeader },
        image: { url: FORTNITE_PNGS.roseTeamLeader },
        footer,
        extraEmbeds: [
          {
            title: 'Founder Loadout & Storm Shield',
            description: `Active V-Bucks: **${v.vbucks.toLocaleString()}** • Completed STW Missions: **${v.stats.stwMissionsCompleted}**`,
            color: COLOR_GOLD,
            thumbnail: { url: FORTNITE_PNGS.warpaint },
          },
          {
            title: 'Homebase Support — Robo-Ray & Lok-Bot',
            description: 'Mission Alerts, Storm King, and Daily Quests active via `ProjectR-Backend` (`127.0.0.1:3551`).',
            color: COLOR_GREEN,
            thumbnail: { url: FORTNITE_PNGS.roboRay },
          },
        ],
      };
    }

    case 'shield': {
      const v = getVault();
      return {
        title: 'ProjectR-Shield & Vault Isolation Status',
        description: [
          '**Loopback Isolation:** `true` (Admin API locked to `127.0.0.1:3553`)',
          '**Database Isolation:** `offline_vault.redb` vs `online_vault.redb` (`redb 2.1` v3 + `.redb.bak` backups)',
          '**Voice Relay Security:** Local HTTP + `/ws/voice` with HMAC-SHA256 room tokens & mute/deafen checks',
          '**DLL Hardening:** Static `/MT` runtime, FNV-1a integrity verification & SHA-256 update checks',
          `**Active Device:** \`${v.targetDevice}\` (LAN Host: \`${v.lanHostIp}\`)`,
        ].join('\n'),
        color: COLOR_GREEN,
        thumbnail: { url: FORTNITE_PNGS.blackShield },
        image: { url: FORTNITE_PNGS.blackShield },
        footer,
      };
    }

    case 'platform': {
      const rawDev = optStr(options, 'device') || 'windows_desktop';
      const device = normalizeDeviceId(rawDev);
      if (!device) {
        return {
          title: 'Unsupported Platform',
          description: `Unknown target device \`${rawDev}\`. Supported: Windows, Mac, Linux, Steam Deck, Chromebook (Crostini), Xbox Dev Mode, PS5 (Itemzflow loose-folder).`,
          color: COLOR_RED,
          thumbnail: { url: FORTNITE_PNGS.jonesy },
          footer,
        };
      }
      const hostIp = (optStr(options, 'host_ip') || '').trim();
      if (hostIp && !isPrivateLanIpv4(hostIp)) {
        return {
          title: 'Invalid LAN Host IP',
          description: 'Use a private IPv4 LAN address (`192.168.x.x`, `10.x.x.x`, `172.16–31.x.x`, or `127.0.0.1`).',
          color: COLOR_RED,
          thumbnail: { url: getPlatformPngUrl(device) },
          footer,
        };
      }
      const updated = updateVault((v) => {
        v.targetDevice = device;
        if (hostIp) v.lanHostIp = hostIp;
      }, actor);
      const effectiveIp = updated.lanHostIp || '127.0.0.1';
      const ps5Note =
        device === 'ps5_jailbroken'
          ? '\n**PS5 `CE-100028-1` Fix:** Launch the unpacked decrypted folder via **Itemzflow + etaHEN/kstuff** (no `.pkg`).'
          : device === 'chromebook' || device === 'linux_desktop' || device === 'handheld_linux'
            ? '\n**Linux / Chromebook Note:** Auto-detects `proton`/`wine`/`wine64` with `WINEDLLOVERRIDES="winhttp=n,b"`.'
            : '';
      const platPng = getPlatformPngUrl(updated.targetDevice);
      return {
        title: `Target Hardware Updated: ${updated.targetDevice}`,
        description: [
          `**Bridge Host:** \`${effectiveIp}:3551\` / \`ws://${effectiveIp}:3552\``,
          ps5Note,
          '```ini',
          '[OnlineSubsystemMcp]',
          `McpUrl="http://${effectiveIp}:3551"`,
          `XmppServerUrl="ws://${effectiveIp}:3552"`,
          '```',
        ]
          .filter(Boolean)
          .join('\n'),
        color: COLOR_GREEN,
        thumbnail: { url: platPng },
        image: { url: platPng },
        footer,
      };
    }

    case 'presets': {
      const v = getVault();
      const slots: Array<{ label: string; id: string; fallback: string }> = [
        { label: 'Outfit', id: v.equipped.character, fallback: FORTNITE_PNGS.midas },
        { label: 'Back Bling', id: v.equipped.backpack, fallback: FORTNITE_PNGS.blackShield },
        { label: 'Pickaxe', id: v.equipped.pickaxe, fallback: FORTNITE_PNGS.reaperScythe },
        { label: 'Glider', id: v.equipped.glider, fallback: FORTNITE_PNGS.mako },
        { label: 'Emote', id: v.equipped.emote, fallback: FORTNITE_PNGS.takeTheL },
        { label: 'Wrap', id: v.equipped.wrap, fallback: FORTNITE_PNGS.midasMemory },
      ];
      return {
        title: `BR Locker Presets — ${v.displayName}`,
        description: slots.map((s) => `**${s.label}:** \`${s.id}\``).join('\n'),
        color: COLOR_GOLD,
        thumbnail: { url: resolveCosmeticPngUrl(v.equipped.character, undefined, FORTNITE_PNGS.midas) },
        footer,
        extraEmbeds: slots.map((s) => ({
          title: s.label,
          description: `\`${s.id}\``,
          color: COLOR_GOLD,
          thumbnail: { url: resolveCosmeticPngUrl(s.id, undefined, s.fallback) },
        })),
      };
    }

    case 'backpack': {
      const v = getVault();
      return {
        title: `STW Backpack & Storage — PL ${v.stwPowerLevel}`,
        description: [
          `**Twine Peaks:** \`${v.stwTwinePeaksUnlocked ? 'Unlocked' : 'Locked'}\``,
          `**Completed Missions:** \`${v.stats.stwMissionsCompleted.toLocaleString()}\``,
          `**Tracked Vault Items:** \`${v.grantedItems.length.toLocaleString()}\` | **V-Bucks:** \`${v.vbucks.toLocaleString()}\``,
          `**Active Vault:** \`offline_vault.redb\` / \`online_vault.redb\` (\`redb 2.1\`)`,
        ].join('\n'),
        color: COLOR_GOLD,
        thumbnail: { url: FORTNITE_PNGS.skirmish },
        image: { url: FORTNITE_PNGS.skirmish },
        footer,
      };
    }

    case 'claim': {
      const claimType = optStr(options, 'type') || 'all';
      const v = getVault();
      return {
        title: `Save the World Claim (${claimType})`,
        description: `Checked pending \`${claimType}\` STW rewards at **PL ${v.stwPowerLevel}**. Connect \`ProjectR-Backend\` on port \`3551\` to claim live mission alerts, daily rewards, and caches.`,
        color: COLOR_GOLD,
        thumbnail: { url: FORTNITE_PNGS.vbucks },
        image: { url: FORTNITE_PNGS.vbucks },
        footer,
      };
    }

    case 'stwshop': {
      const action = optStr(options, 'action') || 'view';
      const v = getVault();
      return {
        title: `Save the World Shop (${action})`,
        description: [
          `**V-Bucks Balance:** \`${v.vbucks.toLocaleString()}\` | **Active Catalog Offers:** \`${v.shopOffers.length}\``,
          `**Llama / Event Store:** Backed by \`ProjectR-Backend\` (\`127.0.0.1:3551\`) with duplicate protection.`,
        ].join('\n'),
        color: COLOR_GOLD,
        thumbnail: { url: FORTNITE_PNGS.warpaint },
        image: { url: FORTNITE_PNGS.vbucks },
        footer,
      };
    }

    case 'stw-quests': {
      const mode = optStr(options, 'mode') || 'view';
      const v = getVault();
      const missions = STW_MISSIONS.slice(0, mode === 'detail' ? 5 : 3).map(
        (m) => `• **${m.zone}**: ${m.missionName} (\`+${m.vbucksReward} V-Bucks\`)`,
      );
      return {
        title: `Save the World Quest Log — PL ${v.stwPowerLevel}`,
        description: [
          `**Completed Missions:** \`${v.stats.stwMissionsCompleted}\` | **Twine Peaks:** \`${v.stwTwinePeaksUnlocked ? 'Unlocked' : 'Locked'}\``,
          '',
          ...missions,
        ].join('\n'),
        color: COLOR_GREEN,
        thumbnail: { url: FORTNITE_PNGS.lokBot },
        image: { url: FORTNITE_PNGS.foundersGlider },
        footer,
      };
    }

    case 'sites': {
      return {
        title: 'Project R V3.0.0 — Static Sites & Releases',
        description: [
          '**Multiplayer Site (Online / Private LAN):** https://sssssssfhhtgrfeg.github.io/Project-Rv1-1.0/multiplayer/',
          '**Offline Site (Single-Player):** https://sssssssfhhtgrfeg.github.io/Project-Rv1-1.0/offline/',
          '**GitHub Repository & Releases:** https://github.com/sssssssfhhtgrfeg/Project-Rv1-1.0',
          '',
          '*Both webpages are hosted statically on GitHub Pages; multiplayer gameplay connects directly to your host (`<HOST_IP>:3551` / `ws://<HOST_IP>:3552`).*',
        ].join('\n'),
        color: COLOR_GREEN,
        thumbnail: { url: FORTNITE_PNGS.briteBomber },
        image: { url: FORTNITE_PNGS.battleBus },
        footer,
      };
    }

    case 'dataminer': {
      const kr = loadKeyring();
      const tl = loadTimelineOverrides();
      const hw = getHardwareProfile();
      const mainSet = !/^0+$/.test(kr.main_key);
      const dynCount = Object.keys(kr.dynamic_keys).length;
      const evCount = Object.keys(tl.events).length;
      return {
        title: 'V3.0.0 Dataminer & Showcase Studio',
        description: [
          `**Hardware Tier:** \`${hw.tier}\` (${hw.platform}, ${hw.cpu_cores} cores)`,
          `**Main AES Key:** \`${mainSet ? 'Configured' : 'Unset'}\` | **Dynamic Pak Keys:** \`${dynCount}\``,
          `**Timeline Event Overrides:** \`${evCount}\` | **Playlist Override:** \`${tl.active_playlist_override || 'None'}\``,
          `**In-Game Reflection (C++20 SEH-safe):** \`!give\`, \`!skin\`, \`!emote\`, \`!event\`, \`!freeze\`, \`!freecam\`, \`!god\`, \`!dump\``,
          `**Patch Watcher:** \`python3 scripts/watch_new_season.py --paks-dir "<Paks>"\``,
          `**AES Hot-Reload:** \`POST /api/admin/aes/reload\` (zero restart)`,
        ].join('\n'),
        color: COLOR_GOLD,
        thumbnail: { url: FORTNITE_PNGS.theScientist },
        image: { url: FORTNITE_PNGS.theScientist },
        footer,
      };
    }

    case 'event': {
      const eventName = (optStr(options, 'name') || '').trim();
      const active = optBool(options, 'active') ?? true;
      if (!eventName || !/^[A-Za-z0-9_.-]{2,80}$/.test(eventName)) {
        return {
          title: 'Invalid Event Name',
          description:
            'Event name must be 2–80 characters (letters, digits, `_`, `.`, `-`). Examples: `Event_TheEnd_BlackHole`, `Event_Device_Doomsday`, `Event_Galactus_NexusWar`, `Event_BigBang_Multiverse`, `Event_Winterfest_Blizzard`.',
          color: COLOR_RED,
          thumbnail: { url: FORTNITE_PNGS.theFoundation },
          footer,
        };
      }
      const overrides = loadTimelineOverrides();
      overrides.events[eventName] = {
        event_name: eventName,
        active,
        active_since: active ? new Date().toISOString() : null,
        active_until: active ? new Date(Date.now() + 86400000 * 7).toISOString() : null,
      };
      saveTimelineOverrides(overrides);
      const evPng = getEventPngUrl(eventName);
      return {
        title: `Event ${active ? 'Activated' : 'Deactivated'}`,
        description: `Timeline flag \`${eventName}\` is now **${active ? 'ACTIVE' : 'INACTIVE'}** on \`/fortnite/api/calendar/v1/timeline\`.`,
        color: active ? COLOR_GREEN : COLOR_GOLD,
        thumbnail: { url: evPng },
        image: { url: evPng },
        footer,
      };
    }

    case 'playlist': {
      const raw = (optStr(options, 'playlist_id') || '').trim();
      const clear = raw.toLowerCase() === 'clear';
      if (!clear && (!raw || !/^[A-Za-z0-9_.-]{2,80}$/.test(raw))) {
        return {
          title: 'Invalid Playlist ID',
          description: 'Provide a valid playlist ID (2–80 safe chars) or `clear`. Supports BR Solos/Duos/Trios/Squads, Zero Build, Reload, OG, Blitz, and Creative 1.0.',
          color: COLOR_RED,
          thumbnail: { url: FORTNITE_PNGS.soloUmbrella },
          footer,
        };
      }
      const overrides = loadTimelineOverrides();
      overrides.active_playlist_override = clear ? null : raw;
      saveTimelineOverrides(overrides);
      return {
        title: clear ? 'Playlist Override Cleared' : 'Playlist Override Updated',
        description: clear
          ? 'Active playlist override removed from timeline config.'
          : `Active playlist override set to \`${raw}\`.`,
        color: COLOR_GREEN,
        thumbnail: { url: FORTNITE_PNGS.soloUmbrella },
        image: { url: FORTNITE_PNGS.soloUmbrella },
        footer,
      };
    }

    case 'owner': {
      const action = (optStr(options, 'action') || 'overview').toLowerCase();
      if (action === 'sync') {
        syncVaultAthenaFile();
        return {
          title: 'Owner Sync Complete',
          description: `Regenerated \`athena_profile.json\` from the active vault (${getVault().grantedItems.length} cosmetics).`,
          color: COLOR_GREEN,
          thumbnail: { url: FORTNITE_PNGS.midas },
          footer,
          ephemeral: true,
        };
      }
      if (action === 'clear-events') {
        saveTimelineOverrides({ events: {}, active_playlist_override: null });
        return {
          title: 'Owner Timeline Reset',
          description: 'Cleared all calendar event flags and playlist overrides.',
          color: COLOR_GOLD,
          thumbnail: { url: FORTNITE_PNGS.theFoundation },
          footer,
          ephemeral: true,
        };
      }
      if (action === 'lift-lockout') {
        updateVault((draft) => {
          draft.shopLockoutUntil = 0;
        }, actor);
        return {
          title: 'Shop Lockout Lifted',
          description: 'Item Shop purchases are unlocked.',
          color: COLOR_GREEN,
          thumbnail: { url: FORTNITE_PNGS.vbucks },
          footer,
          ephemeral: true,
        };
      }
      if (action === 'mode-unlock') {
        updateVault((draft) => {
          applyUnlockAllMax(draft);
        }, actor);
        return {
          title: 'Mode Switched: Unlock All',
          description: 'Vault set to Unlock All with max stats, STW PL 145, and 1,000,000 V-Bucks.',
          color: COLOR_GREEN,
          thumbnail: { url: FORTNITE_PNGS.midas },
          footer,
          ephemeral: true,
        };
      }
      if (action === 'mode-progress') {
        updateVault((draft) => {
          draft.progressionMode = 'progression';
        }, actor);
        return {
          title: 'Mode Switched: Progression',
          description: 'Vault set to Progression mode.',
          color: COLOR_GOLD,
          thumbnail: { url: FORTNITE_PNGS.blackKnight },
          footer,
          ephemeral: true,
        };
      }
      const v = getVault();
      const kr = loadKeyring();
      const tl = loadTimelineOverrides();
      const locked = Boolean(v.shopLockoutUntil && v.shopLockoutUntil > Math.floor(Date.now() / 1000));
      return {
        title: 'Owner Private Overview',
        description: [
          `**Build:** \`${formatBuildLabel(v.buildVersion)}\` | **Mode:** \`${v.progressionMode}\``,
          `**V-Bucks:** \`${v.vbucks.toLocaleString()}\` | **Locker:** \`${v.grantedItems.length}\` | **Shop:** \`${locked ? 'LOCKED' : 'Open'}\``,
          `**Main AES:** \`${/^0+$/.test(kr.main_key) ? 'Unset' : 'Configured'}\` | **Dynamic Keys:** \`${Object.keys(kr.dynamic_keys).length}\``,
          `**Timeline Events:** \`${Object.keys(tl.events).length}\` | **Playlist Override:** \`${tl.active_playlist_override || 'None'}\``,
          `**Gateway Handled:** \`${gatewayStatus.handledInteractions}\``,
        ].join('\n'),
        color: COLOR_GREEN,
        thumbnail: { url: FORTNITE_PNGS.midas },
        footer,
        ephemeral: true,
      };
    }

    case 'check': {
      const rawView = (optStr(options, 'view') || 'summary').toLowerCase();
      const viewMode: CheckerViewMode = ['summary', 'full', 'exclusives', 'stw'].includes(rawView)
        ? (rawView as CheckerViewMode)
        : 'summary';
      const report = buildFullCheckerReport({ viewMode });
      const portalBase = process.env.APP_URL || '';
      const renderUrl = `${portalBase}/api/checker/render.png?view=${viewMode}`;
      return {
        title: `${report.account.displayName} — ${viewMode.toUpperCase()} Check`,
        description: [
          `**Account ID:** \`${report.account.accountId}\` · **Level:** \`${report.account.accountLevel}\` · **Crowns:** \`${report.account.crownWins}\``,
          `**Released Items:** \`${report.totals.allReleasedItems.toLocaleString()}\` · **Tier 1 Exclusives:** \`${report.totals.tier1Exclusives}\` · **Built-ins Excluded:** \`${report.totals.builtInEmotesExcludedFromCount}\``,
          `**STW:** \`PL ${report.stw.powerLevel}\` · **Cmdr:** \`${report.stw.commanderLevel}\` · **Mythic Leads:** \`${report.stw.survivors.mythicLeads}/8\` · **Founder:** \`${report.account.founderEdition}\``,
          `**Composite PNG:** \`/api/checker/render.png?view=${viewMode}\`${portalBase ? ` (${renderUrl})` : ''}`,
        ].join('\n'),
        color: COLOR_GOLD,
        footer,
      };
    }

    case 'checkall': {
      const rawScope = (optStr(options, 'scope') || 'all').toLowerCase();
      const scope = rawScope === 'locker' || rawScope === 'stw' ? rawScope : 'all';
      const category = (optStr(options, 'category') || 'summary').toLowerCase();
      const data = queryLosslessChecker({ category, page: 1, pageSize: 25 });
      const rows = data.summary.filter((r) => (scope === 'all' ? true : r.group === scope));
      const lines = rows.slice(0, 19).map((r) => `• **${r.shortLabel}:** \`${r.owned.toLocaleString()} / ${r.total.toLocaleString()}\` (${r.percent}%)`);
      const portalBase = process.env.APP_URL || '';
      const renderUrl = `${portalBase}/api/checker/${encodeURIComponent(data.account_id)}/render.png?scope=${scope}`;
      return {
        title: `${data.display_name} — All Types (${scope.toUpperCase()})`,
        description: [
          `**Account Lv.** \`${data.account_level.toLocaleString()}\` · **PL** \`${data.stw_stats.power_level}\` · **CB** \`${data.stw_stats.collection_book_level}\` · **${data.founder_status}**`,
          `**Total Owned:** \`${data.totals.overall_owned.toLocaleString()} / ${data.totals.overall_total.toLocaleString()}\` (${data.totals.overall_percent}%) · **Categories:** \`${ALL_28_CATEGORIES.length}\``,
          '',
          ...lines,
          '',
          `**2× Retina PNG:** ${portalBase ? renderUrl : `/api/checker/${encodeURIComponent(data.account_id)}/render.png?scope=${scope}`}`,
        ].join('\n'),
        color: COLOR_GOLD,
        footer,
      };
    }

    case 'login': {
      const bridge = getEpicBridgeStatus();
      return {
        title: 'Epic Account & Bot Bridge',
        description: [
          `**Active Bound Account:** \`${bridge.activeAccount.displayName}\` (\`${bridge.activeAccount.accountId}\`)`,
          `**Local Backend (:3551):** Ready · **Progression:** \`${bridge.progressionMode}\` · **V-Bucks:** \`${bridge.vbucks.toLocaleString()}\``,
          '',
          '**Connect right here (ephemeral/private):**',
          '• `/login account_id:<your_epic_id> display_name:[EPIC] mcarmiela`',
          '• Optional: include `device_id` + `secret` (AES-256-GCM) or `auth_code`.',
          '• Once linked, run `/locker theme:ak47`, `/check`, or `/fngg` to view your combined locker!',
        ].join('\n'),
        color: COLOR_GREEN,
        footer,
        ephemeral: true,
      };
    }

    case 'accounts': {
      const switchId = optStr(options, 'switch');
      if (switchId) {
        try {
          const updated = setActiveCheckerAccount(switchId);
          void syncVaultAthenaFile().catch(() => {});
          return {
            title: 'Active Checker & Backend Account Switched',
            description: `Active account is now \`${updated.activeAccountId}\` (${updated.accounts.length} saved). Synced to Project R backend (:3551) & Discord bot.`,
            color: COLOR_GREEN,
            footer,
            ephemeral: true,
          };
        } catch (err) {
          return {
            title: 'Account Switch Failed',
            description: err instanceof Error ? err.message : 'Account not found.',
            color: COLOR_RED,
            footer,
            ephemeral: true,
          };
        }
      }
      const listed = listPublicAccounts();
      return {
        title: `Saved Checker Accounts (${listed.accounts.length})`,
        description: listed.accounts
          .map((a) => `${a.accountId === listed.activeAccountId ? '• **ACTIVE**' : '•'} **${a.displayName}** (\`${a.accountId}\`) · ${a.platform} · ${a.hasEncryptedAuth ? 'AES-256-GCM' : 'Local'}`)
          .join('\n'),
        color: COLOR_GOLD,
        footer,
        ephemeral: true,
      };
    }

    case 'privacy': {
      const hideName = optBool(options, 'hide_name');
      const hideId = optBool(options, 'hide_id');
      const hideVbucks = optBool(options, 'hide_vbucks');
      const updated = updateCheckerPrivacy({
        ...(hideName !== undefined ? { hideName } : {}),
        ...(hideId !== undefined ? { hideAccountId: hideId } : {}),
        ...(hideVbucks !== undefined ? { hideVbucks } : {}),
      });
      return {
        title: 'Checker Privacy Settings Updated',
        description: `**Hide Name:** \`${updated.hideName}\` · **Hide Account ID:** \`${updated.hideAccountId}\` · **Hide V-Bucks:** \`${updated.hideVbucks}\``,
        color: COLOR_GREEN,
        footer,
        ephemeral: true,
      };
    }

    case 'unreleased': {
      const sub = options[0];
      const subName = sub?.name || 'search';
      const subOpts = sub?.options || options;

      if (subName === 'grant') {
        const user = (optStr(subOpts, 'user') || 'ProjectR_OfflineUser').trim();
        const templateId = (optStr(subOpts, 'template_id') || '').trim();
        if (!templateId) {
          return {
            title: 'Missing Template ID',
            description: 'Provide a `template_id` or `all` to grant into the isolated Sandbox locker.',
            color: COLOR_RED,
            footer,
            ephemeral: true,
          };
        }
        try {
          const res = grantUnreleasedItemToSandbox(user, templateId);
          return {
            title: `Sandbox Grant — ${user}`,
            description: [
              `**Granted:** \`${res.grantedCount.toLocaleString()}\` unreleased item(s) (**CleanAll unaffected**)`,
              `**Locker Mode:** \`${res.lockerMode}\` · **XMPP Revision:** \`#${res.xmppEvent.profileRevision}\``,
              `**Sample:** ${res.grantedSample.slice(0, 6).map((id) => `\`${id}\``).join(', ')}`,
            ].join('\n'),
            color: COLOR_GREEN,
            footer,
            ephemeral: true,
          };
        } catch (err) {
          return {
            title: 'Sandbox Grant Failed',
            description: err instanceof Error ? err.message : 'Item not found in unreleased archive.',
            color: COLOR_RED,
            footer,
            ephemeral: true,
          };
        }
      }

      if (subName === 'diff') {
        const oldBuild = (optStr(subOpts, 'old_build') || '28.00').trim();
        const newBuild = (optStr(subOpts, 'new_build') || '44.10').trim();
        const diff = diffUnreleasedBuilds(oldBuild, newBuild);
        const addedLines = diff.added
          .slice(0, 10)
          .map((it) => `• **${it.name}** (\`${it.templateId}\`) — ${it.releaseStatus}`);
        return {
          title: `Unreleased Diff: ${diff.oldBuild} → ${diff.newBuild}`,
          description: [
            `**Added:** \`${diff.addedCount.toLocaleString()}\` · **Removed:** \`${diff.removedCount.toLocaleString()}\` · **Retained:** \`${diff.retainedCount.toLocaleString()}\``,
            '',
            ...(addedLines.length > 0 ? addedLines : ['_No new unreleased entries matched that range._']),
          ].join('\n'),
          color: COLOR_GOLD,
          footer,
        };
      }

      const q = (optStr(subOpts, 'query') || '').trim();
      const status = optStr(subOpts, 'status');
      const category = optStr(subOpts, 'category');
      const result = queryUnreleasedCatalog({ q, status, category, page: 1, limit: 12 });
      const rows = result.items.map(
        (it) => `• **${it.name}** (\`${it.templateId}\`) — \`${it.releaseStatus}\` · ${it.chapterEraLabel}`,
      );
      return {
        title: `Unreleased Archive Search (${result.total.toLocaleString()} matches)`,
        description: [
          `**Query:** \`${q || 'all'}\`${status ? ` · **Status:** \`${status}\`` : ''}${category ? ` · **Category:** \`${category}\`` : ''}`,
          '',
          ...(rows.length > 0 ? rows : ['_No matching unreleased, TBD, or scrapped items._']),
        ].join('\n'),
        color: COLOR_GOLD,
        footer,
      };
    }

    default:
      return {
        title: 'Unknown Command',
        description: `Unrecognized slash command \`/${commandName}\`.`,
        color: COLOR_RED,
        thumbnail: { url: FORTNITE_PNGS.jonesy },
        footer,
      };
  }
}

export interface DiscordActionRow {
  type: number;
  components: Array<{
    type: number;
    style?: number;
    label?: string;
    url?: string;
    custom_id?: string;
  }>;
}

export interface FnggCommandReply {
  embed: DiscordEmbedPayload;
  components?: DiscordActionRow[];
}

function formatFounderFirstPlayed(created: string): string {
  if (created.startsWith('2017-09-12')) return 'Sep 12, 2017';
  const datePart = created.split('T')[0] || '';
  return /^\d{4}-\d{2}-\d{2}$/.test(datePart) ? datePart : 'Sep 12, 2017';
}

/// `/fngg [user]`: ask the backend for the shareable Fortnite.gg locker link
/// and return an embed with the Founder stats plus an "Open in Fortnite.gg" button.
export async function runFnggCommand(
  options: InteractionOption[],
  _invoker: string,
): Promise<FnggCommandReply> {
  const COLOR_GOLD = 0xf59e0b;
  const COLOR_RED = 0xdc2626;
  const requested = (optStr(options, 'user') || '').trim();
  const resolvedAcct = resolveBackendAccount(requested);
  const targetAccount = resolvedAcct.isEpicLinked
    ? resolvedAcct.accountId
    : requested || 'ProjectR_OfflineUser';

  const adminAddr = (process.env['PROJECTR_ADMIN_ADDR'] || '127.0.0.1:3553').trim() || '127.0.0.1:3553';
  const secret = (process.env['PROJECTR_ADMIN_SECRET'] || '').trim();
  const headers: Record<string, string> = {};
  if (secret) headers['X-ProjectR-Admin-Secret'] = secret;

  let body: Record<string, unknown> | null = null;
  try {
    const resp = await fetch(
      `http://${adminAddr}/api/project/accounts/${encodeURIComponent(targetAccount)}/fngg-link`,
      { headers, signal: AbortSignal.timeout(20000) },
    );
    const parsed = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
    if (resp.ok) {
      body = parsed;
    } else if (resp.status === 404 || resp.status === 503) {
      // Backend missing, or the portal's built-in runtime has no route: use the built-in exporter.
      body = null;
    } else {
      const detail = typeof parsed.error === 'string' ? ` (${parsed.error.slice(0, 180)})` : '';
      return {
        embed: {
          title: 'Fortnite.gg Export Failed',
          description: `Backend returned HTTP \`${resp.status}\` for \`/api/project/accounts/${targetAccount}/fngg-link\`${detail}.`,
          color: COLOR_RED,
        },
      };
    }
  } catch {
    // Backend not reachable: use the built-in exporter.
    body = null;
  }

  if (!body) {
    const fallback = await buildFnggLinkForAccount(targetAccount);
    if (fallback.status === 200) {
      body = fallback.body as unknown as Record<string, unknown>;
    } else if (fallback.status === 404) {
      return {
        embed: {
          title: 'Fortnite.gg Export Failed',
          description: String(fallback.body.error || 'Account not found.'),
          color: COLOR_RED,
        },
      };
    } else {
      return {
        embed: {
          title: 'Fortnite.gg Export Failed',
          description: 'Could not build the Fortnite.gg link. Start `ProjectR-Backend` and try again.',
          color: COLOR_GOLD,
        },
      };
    }
  }

  try {
    const link = typeof body.url === 'string' ? body.url.trim() : '';
    if (!link.startsWith('https://fortnite.gg/')) {
      return {
        embed: {
          title: 'Fortnite.gg Export Failed',
          description: 'The backend did not return a valid Fortnite.gg locker link.',
          color: COLOR_RED,
        },
      };
    }
    const displayName =
      typeof body.displayName === 'string' && body.displayName.trim()
        ? body.displayName.trim()
        : 'ProjectRPlayer';
    const created = typeof body.created === 'string' ? body.created : '2017-09-12T00:00:00.000Z';
    const num = (key: string, fallback = 0) =>
      typeof body[key] === 'number' ? (body[key] as number) : fallback;
    const accountLevel = num('accountLevel', 1000);
    const bookLevel = num('bookLevel', accountLevel);
    const vbucks = num('vbucks');
    const wins = num('lifetimeWins');
    const exported = num('exportedCount');
    const bundles = num('bundleCount');
    const unmapped = num('unmappedCount');
    return {
      embed: {
        title: `${displayName} — Fortnite.gg Locker Export`,
        description: [
          `**First Played:** \`${formatFounderFirstPlayed(created)}\``,
          `**Account Level:** \`${accountLevel}\` | **Book Level:** \`${bookLevel}\``,
          `**V-Bucks:** \`${vbucks}\` | **Lifetime Wins:** \`${wins}\``,
          `**Exported Items:** \`${exported}\` | **Bundles:** \`${bundles}\` | **Custom / Unmapped:** \`${unmapped}\``,
        ].join('\n'),
        color: COLOR_GOLD,
        footer: { text: 'Project R V3.0.0 • Fortnite.gg Locker Export' },
      },
      components: [
        {
          type: 1,
          components: [
            {
              type: 2,
              style: 5,
              label: 'Open in Fortnite.gg',
              url: link,
            },
          ],
        },
      ],
    };
  } catch {
    return {
      embed: {
        title: 'Fortnite.gg Export Failed',
        description: 'Could not build the Fortnite.gg locker link. Try again in a moment.',
        color: COLOR_GOLD,
      },
    };
  }
}

export function startDiscordBotGateway(token: string) {
  const trimmed = token.trim();
  if (!trimmed) return;
  gatewayStatus.enabled = true;

  const WsCtor = globalThis.WebSocket;
  if (typeof WsCtor !== 'function') {
    gatewayStatus.lastError = 'Node global WebSocket unavailable.';
    return;
  }

  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let lastSeq: number | null = null;
  let stopped = false;

  const connect = () => {
    if (stopped) return;
    const ws = new WsCtor(DISCORD_GATEWAY_URL);

    const cleanupTimers = () => {
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
    };

    ws.addEventListener('message', (event) => {
      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(String(event.data)) as Record<string, unknown>;
      } catch {
        return;
      }

      if (typeof payload['s'] === 'number') {
        lastSeq = payload['s'];
      }

      const op = payload['op'];
      if (op === 10) {
        const d = (payload['d'] || {}) as { heartbeat_interval?: number };
        const intervalMs = Math.max(5000, d.heartbeat_interval || 41250);
        cleanupTimers();
        heartbeatTimer = setInterval(() => {
          if (ws.readyState === WsCtor.OPEN) {
            ws.send(JSON.stringify({ op: 1, d: lastSeq }));
          }
        }, intervalMs);

        ws.send(
          JSON.stringify({
            op: 2,
            d: {
              token: trimmed,
              intents: 0,
              properties: {
                os: 'linux',
                browser: 'projectr-portal-bot',
                device: 'projectr-portal-bot',
              },
              presence: {
                status: 'online',
                afk: false,
                activities: [
                  {
                    name: `Project R Vault (${formatBuildLabel(getVault().buildVersion)})`,
                    type: 0,
                  },
                ],
              },
            },
          }),
        );
      } else if (op === 1) {
        if (ws.readyState === WsCtor.OPEN) {
          ws.send(JSON.stringify({ op: 1, d: lastSeq }));
        }
      } else if (op === 7 || op === 9) {
        ws.close();
      } else if (op === 0) {
        const eventType = payload['t'];
        const data = (payload['d'] || {}) as Record<string, unknown>;
        if (eventType === 'READY') {
          const userObj = (data['user'] || {}) as { username?: string };
          gatewayStatus.connected = true;
          gatewayStatus.lastError = null;
          gatewayStatus.connectedAt = new Date().toISOString();
          gatewayStatus.botTag = userObj.username || 'ProjectR-Bot';
          console.log(`Discord Gateway connected online as ${gatewayStatus.botTag}.`);
        } else if (eventType === 'INTERACTION_CREATE' && data['type'] === 2) {
          const interactionId = String(data['id'] || '');
          const interactionToken = String(data['token'] || '');
          const rawAppId = String(data['application_id'] || '').trim();
          const applicationId = (rawAppId && !/^0+$/.test(rawAppId)) ? rawAppId : (process.env['DISCORD_CLIENT_ID'] || '').trim();
          const cmdData = (data['data'] || {}) as {
            name?: string;
            options?: InteractionOption[];
          };
          const options = Array.isArray(cmdData.options) ? cmdData.options : [];
          const memberObj = (data['member'] || {}) as {
            permissions?: string;
            user?: { id?: string; username?: string };
          };
          const rootUser = (data['user'] || {}) as { id?: string; username?: string };
          const invoker = memberObj.user?.username || rootUser.username || 'DiscordUser';

          const commandName = cmdData.name || '';

          // `/bot` group: local lobby bots (subcommands arrive as options[0] with their own options).
          if (commandName === 'bot') {
            gatewayStatus.handledInteractions += 1;
            const sub = options[0];
            const subName = String(sub?.name || 'status').toLowerCase();
            const subOptions = Array.isArray(sub?.options) ? sub.options || [] : [];
            const isPublicStatus = subName === 'status';
            const sensitive = subName === 'link' || subName === 'unlink';
            if (!isPublicStatus && !isAuthorizedDiscordAdmin({ member: memberObj, user: rootUser })) {
              void fetch(`${DISCORD_API_BASE}/interactions/${interactionId}/${interactionToken}/callback`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  type: 4,
                  data: {
                    flags: 64,
                    embeds: [
                      {
                        title: 'Permission Denied',
                        description:
                          '`/bot` management commands require Discord Administrator permission, `DISCORD_OWNER_ID`, or membership in `PROJECTR_DEV_DISCORD_IDS`.',
                        color: 0xdc2626,
                      },
                    ],
                  },
                }),
              }).catch(() => {});
              return;
            }
            void (async () => {
              const sendError = async (message: string) => {
                const payload = {
                  embeds: [
                    {
                      title: 'Lobby Bot Error',
                      description: message.slice(0, 1800),
                      color: 0xdc2626,
                    },
                  ],
                };
                if (sensitive) {
                  await fetch(`${DISCORD_API_BASE}/webhooks/${applicationId}/${interactionToken}/messages/@original`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload),
                  }).catch(() => {});
                } else {
                  await fetch(`${DISCORD_API_BASE}/interactions/${interactionId}/${interactionToken}/callback`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ type: 4, data: { flags: 64, ...payload } }),
                  }).catch(() => {});
                }
              };
              try {
                if (sensitive) {
                  // Defer immediately (ephemeral) so the OAuth check in the backend never hits Discord's 3s limit.
                  await fetch(`${DISCORD_API_BASE}/interactions/${interactionId}/${interactionToken}/callback`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ type: 5, data: { flags: 64 } }),
                  });
                }
                const result = await runBotSlashCommand(subName, subOptions, invoker);
                const dataPayload = {
                  ...(sensitive || result.ephemeral ? { flags: 64 } : {}),
                  embeds: [result.embed],
                  ...(result.components ? { components: result.components } : {}),
                };
                if (sensitive) {
                  await fetch(`${DISCORD_API_BASE}/webhooks/${applicationId}/${interactionToken}/messages/@original`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(dataPayload),
                  });
                } else {
                  await fetch(`${DISCORD_API_BASE}/interactions/${interactionId}/${interactionToken}/callback`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ type: 4, data: dataPayload }),
                  });
                }
              } catch (err) {
                await sendError(err instanceof Error ? err.message : String(err));
              }
            })();
            return;
          }

          if (commandName === 'stw-exclusives') {
            gatewayStatus.handledInteractions += 1;
            const sub = options[0];
            const subName = String(sub?.name || 'list').toLowerCase();
            const subOptions = Array.isArray(sub?.options) ? sub.options || [] : [];
            const vault = getVault();
            const isOnlineProgression = vault.progressionMode === 'progression';

            const canAdminOrMod = (() => {
              if (isAuthorizedDiscordAdmin({ member: memberObj, user: rootUser })) return true;
              try {
                const perms = BigInt(memberObj.permissions || '0');
                const MANAGE_GUILD = 0x20n;
                const MODERATE_MEMBERS = 0x10000000000n;
                return (perms & MANAGE_GUILD) !== 0n || (perms & MODERATE_MEMBERS) !== 0n;
              } catch {
                return false;
              }
            })();

            if ((subName === 'grant' || subName === 'max' || subName === 'max-inventory' || subName === 'drop-pack') && isOnlineProgression && !canAdminOrMod) {
              void fetch(`${DISCORD_API_BASE}/interactions/${interactionId}/${interactionToken}/callback`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  type: 4,
                  data: {
                    flags: 64,
                    embeds: [
                      {
                        title: 'Permission Denied (Online Progression)',
                        description:
                          'Granting STW Founder/exclusive bundles or maxing inventory in **Online Progression** mode requires Discord Admin/Moderator permission (`MANAGE_GUILD` / `ADMINISTRATOR`) or `DISCORD_OWNER_ID`. Anyone can test them in Offline / Sandbox mode.',
                        color: 0xdc2626,
                      },
                    ],
                  },
                }),
              }).catch(() => {});
              return;
            }

            void (async () => {
              await fetch(`${DISCORD_API_BASE}/interactions/${interactionId}/${interactionToken}/callback`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ type: 5 }),
              });

              const patchUrl = `${DISCORD_API_BASE}/webhooks/${applicationId}/${interactionToken}/messages/@original`;
              try {
                if (subName === 'inspect') {
                  const itemId = optStr(subOptions, 'item_id') || '';
                  const found = inspectStwExclusiveItem(itemId);
                  if (!found) {
                    await fetch(patchUrl, {
                      method: 'PATCH',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        embeds: [{
                          title: 'STW Item Not Found or Excluded',
                          description: `\`${itemId}\` is either not in the catalog or blocked by the \`DevOnly\` / unreleased STW exclusion filter.`,
                          color: 0xdc2626,
                        }],
                      }),
                    });
                    return;
                  }
                  const card = await renderStwExclusivesShowcaseCard({
                    title: found.name,
                    subtitle: `${found.templateId} • ${found.editionOrSource}`,
                    items: [found],
                    maxTiles: 1,
                  });
                  const form = new FormData();
                  form.append(
                    'payload_json',
                    JSON.stringify({
                      embeds: [{
                        title: `STW Exclusive Inspect — ${found.name}`,
                        color: 0xf5c542,
                        description: [
                          `**Template ID:** \`${found.templateId}\``,
                          found.weaponId ? `**Weapon ID:** \`${found.weaponId}\`` : '',
                          `**Source:** \`${found.editionOrSource}\` | **Profile:** \`${found.targetProfile}\``,
                          `**Rarity:** \`${found.rarity.toUpperCase()}\` | **Evolution:** \`Copper T1 -> Brightcore/Sunbeam PL 130 / Supercharged 144\``,
                          found.defaultPerks.length > 0 ? `**Default Perks:** \`${found.defaultPerks.join(', ')}\`` : '',
                        ].filter(Boolean).join('\n'),
                        image: { url: `attachment://${card.filename}` },
                      }],
                      attachments: [{ id: 0, filename: card.filename }],
                    }),
                  );
                  form.append('files[0]', new Blob([new Uint8Array(card.buffer)], { type: 'image/png' }), card.filename);
                  await fetch(patchUrl, { method: 'PATCH', body: form });
                  return;
                }

                if (subName === 'grant') {
                  const targetUser = optStr(subOptions, 'user') || invoker;
                  const bundle = (optStr(subOptions, 'bundle') || 'founders_ultimate') as StwBundleId;
                  const res = grantStwBundleToVault(bundle, {
                    actor: `Discord:${invoker}->${targetUser}`,
                    isOnlineProgression,
                  });
                  const card = await renderStwExclusivesShowcaseCard({
                    title: `STW Exclusive Bundle Granted — ${bundle}`,
                    subtitle: `Target: ${targetUser} • ${res.items.length} verified retail items • Mode: ${isOnlineProgression ? 'Online Progression' : 'Offline / Sandbox'}`,
                    items: res.items,
                  });
                  const form = new FormData();
                  form.append(
                    'payload_json',
                    JSON.stringify({
                      embeds: [{
                        title: `STW Bundle Granted — ${bundle}`,
                        color: 0x22c55e,
                        description: [
                          `**Target:** \`${targetUser}\` | **Mode:** \`${isOnlineProgression ? 'Online Progression' : 'Offline / Sandbox'}\``,
                          `**Newly Granted:** \`${res.grantedCount}\` | **Duplicates Skipped:** \`${res.skippedDuplicates}\``,
                          '**Evolution Path:** Starts at Tier 1 Copper (PL 34) with full evolution up to Tier 5 Brightcore/Sunbeam (PL 130) & Supercharged PL 144.',
                        ].join('\n'),
                        image: { url: `attachment://${card.filename}` },
                      }],
                      attachments: [{ id: 0, filename: card.filename }],
                    }),
                  );
                  form.append('files[0]', new Blob([new Uint8Array(card.buffer)], { type: 'image/png' }), card.filename);
                  await fetch(patchUrl, { method: 'PATCH', body: form });
                  return;
                }

                if (subName === 'max') {
                  const includeModded = optBool(subOptions, 'include_modded') ?? !isOnlineProgression;
                  const maxed = applyStwSandboxMax({
                    includeModdedSandbox: includeModded,
                    isOnlineProgression,
                    actor: `Discord:${invoker}`,
                  });
                  const card = await renderStwExclusivesShowcaseCard({
                    title: 'STW Maxed — All Mythics, Founders & PL 145 Squads',
                    subtitle: `PL ${maxed.powerLevel} • ${maxed.squadCount} Mythic Squads (${maxed.slottedSurvivors} Survivors) • ${maxed.moddedSandboxCount} Sandbox Modded Presets`,
                    items: maxed.allItems,
                    maxTiles: 24,
                  });
                  const form = new FormData();
                  form.append(
                    'payload_json',
                    JSON.stringify({
                      embeds: [{
                        title: 'Save the World Inventory, Mythics & Squads Maxed',
                        color: 0xfacc15,
                        description: [
                          `**Power Level:** \`${maxed.powerLevel}\` | **F.O.R.T.:** \`3,240\` | **Research:** \`120/120\` | **Twine Peaks:** \`Unlocked\``,
                          `**Storm King Mythics:** \`${maxed.mythicsCount}/5\` | **Survivor Squads:** \`${maxed.squadCount} Squads (${maxed.slottedSurvivors} Mythic/Legendary)\``,
                          `**Sandbox Modded Weapons:** \`${maxed.moddedSandboxCount}\` (Double-Element & PL 144 presets isolated from Online Progression)`,
                          `**New Items Granted:** \`${maxed.totalGranted}\``,
                        ].join('\n'),
                        image: { url: `attachment://${card.filename}` },
                      }],
                      attachments: [{ id: 0, filename: card.filename }],
                    }),
                  );
                  form.append('files[0]', new Blob([new Uint8Array(card.buffer)], { type: 'image/png' }), card.filename);
                  await fetch(patchUrl, { method: 'PATCH', body: form });
                  return;
                }

                if (subName === 'max-inventory') {
                  const tierRaw = optStr(subOptions, 'tier') || 'auto_era_max';
                  const tierMode: StwTierMode =
                    tierRaw === 'pl_130' || tierRaw === 'pl_144' ? tierRaw : 'auto_era_max';
                  const perkRaw = optStr(subOptions, 'perks') || 'standard_godroll';
                  const perkMode: StwPerkMode =
                    perkRaw === 'legacy_double_element' || perkRaw === 'modded_6x_godroll'
                      ? perkRaw
                      : 'standard_godroll';
                  const includeFounders = optBool(subOptions, 'founders') ?? true;
                  const snap = applyStwCrossEraMaxToVault({
                    tierMode,
                    perkMode,
                    includeFounders,
                    fillBackpack: true,
                    fillStorage: true,
                  });
                  const pngBuffer = await renderStwSummaryCardPng(snap.accountId);
                  const filename = `stw_max_${snap.accountId.toLowerCase().replace(/[^a-z0-9_-]/g, '_')}.png`;
                  const form = new FormData();
                  form.append(
                    'payload_json',
                    JSON.stringify({
                      embeds: [{
                        title: `STW Cross-Era Max Applied — PL ${snap.powerLevel} (Item PL ${snap.itemPowerLevel})`,
                        color: 0xf59e0b,
                        description: [
                          `**Build Era:** \`${snap.buildVersion}\` (CL \`${snap.clientCl.toLocaleString()}\`) | **Perks:** \`${snap.perkMode}\``,
                          `**Schematics:** \`${snap.counts.schematics}\` (Sunbeam + Brightcore) | **Heroes:** \`${snap.counts.heroes}\` | **Survivors:** \`${snap.counts.survivors}\``,
                          `**Backpack:** \`${snap.counts.backpackSlots}/${snap.counts.backpackCap}\` | **Storage:** \`${snap.counts.storageSlots}/${snap.counts.storageCap}\``,
                          `**Collection Book:** \`${snap.counts.collectionBookSchematics}\` schematics / \`${snap.counts.collectionBookPeople}\` people (\`cb:\` UUIDv5)`,
                          '**Hygiene & Isolation:** Zero TBD, zero unreleased, zero dupes, zero pink PH icons • **Online Progression 403 locked**.',
                        ].join('\n'),
                        image: { url: `attachment://${filename}` },
                      }],
                      attachments: [{ id: 0, filename }],
                    }),
                  );
                  form.append('files[0]', new Blob([new Uint8Array(pngBuffer)], { type: 'image/png' }), filename);
                  await fetch(patchUrl, { method: 'PATCH', body: form });
                  return;
                }

                if (subName === 'drop-pack') {
                  const preset = (optStr(subOptions, 'preset') || 'all').toLowerCase();
                  const drop = applyStwDropPackInVault(preset);
                  const v = getVault();
                  const pngBuffer = await renderStwSummaryCardPng(v.accountId);
                  const filename = `stw_drop_${preset}.png`;
                  const form = new FormData();
                  form.append(
                    'payload_json',
                    JSON.stringify({
                      embeds: [{
                        title: `STW Drop Pack Filled — ${preset.toUpperCase()}`,
                        color: 0x34d399,
                        description: `**Backpack Slots:** \`${drop.backpackSlots}/${drop.backpackCap}\` (\`theater0\`)\nAll items passed released-only, zero-dupe & zero-pink-PH checks.`,
                        image: { url: `attachment://${filename}` },
                      }],
                      attachments: [{ id: 0, filename }],
                    }),
                  );
                  form.append('files[0]', new Blob([new Uint8Array(pngBuffer)], { type: 'image/png' }), filename);
                  await fetch(patchUrl, { method: 'PATCH', body: form });
                  return;
                }

                // Default subcommand: list [category]
                const cat = optStr(subOptions, 'category') as StwExclusiveCategory | undefined;
                const items = listFilteredStwExclusives(cat);
                const card = await renderStwExclusivesShowcaseCard({
                  title: `STW Verified Exclusives${cat ? ` (${cat})` : ''}`,
                  subtitle: `${items.length} official released items • Zero DevOnly / Unreleased assets`,
                  items,
                  maxTiles: 24,
                });
                const previewNames = items.slice(0, 12).map((i) => `• **${i.name}** (\`${i.templateId}\`)`).join('\n');
                const form = new FormData();
                form.append(
                  'payload_json',
                  JSON.stringify({
                    embeds: [{
                      title: `Save the World Rare & Exclusive Catalog (${items.length} items)`,
                      color: 0x38bdf8,
                      description: `${previewNames}${items.length > 12 ? `\n*...and ${items.length - 12} more items.*` : ''}`,
                      image: { url: `attachment://${card.filename}` },
                    }],
                    attachments: [{ id: 0, filename: card.filename }],
                  }),
                );
                form.append('files[0]', new Blob([new Uint8Array(card.buffer)], { type: 'image/png' }), card.filename);
                await fetch(patchUrl, { method: 'PATCH', body: form });
              } catch (err) {
                await fetch(patchUrl, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    embeds: [{
                      title: 'STW Exclusives Error',
                      description: err instanceof Error ? err.message : 'Failed processing /stw-exclusives.',
                      color: 0xdc2626,
                    }],
                  }),
                }).catch(() => {});
              }
            })();
            return;
          }

          if (commandName === 'fngg') {
            gatewayStatus.handledInteractions += 1;
            void (async () => {
              // Defer publicly; building the full Unlock All link can exceed Discord's 3 second window.
              await fetch(`${DISCORD_API_BASE}/interactions/${interactionId}/${interactionToken}/callback`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ type: 5 }),
              }).catch(() => {});
              const patchUrl = `${DISCORD_API_BASE}/webhooks/${applicationId}/${interactionToken}/messages/@original`;
              try {
                // Flush the current portal locker (Unlock All, presets, grants) to ProjectR_Data/athena.json first.
                await syncVaultAthenaFile().catch(() => {});
                const reply = await runFnggCommand(options, invoker);
                await fetch(patchUrl, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    embeds: [reply.embed],
                    ...(reply.components ? { components: reply.components } : {}),
                  }),
                }).catch(() => {});
              } catch (err) {
                await fetch(patchUrl, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    embeds: [
                      {
                        title: 'Fortnite.gg Export Failed',
                        description: (err instanceof Error
                          ? err.message
                          : 'Failed building the Fortnite.gg link.'
                        ).slice(0, 1800),
                        color: 0xdc2626,
                      },
                    ],
                  }),
                }).catch(() => {});
              }
            })();
            return;
          }

          if (
            commandName === 'login' &&
            (optStr(options, 'account_id') ||
              optStr(options, 'display_name') ||
              optStr(options, 'device_id') ||
              optStr(options, 'secret') ||
              optStr(options, 'auth_code'))
          ) {
            gatewayStatus.handledInteractions += 1;
            void (async () => {
              await fetch(`${DISCORD_API_BASE}/interactions/${interactionId}/${interactionToken}/callback`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ type: 5, data: { flags: 64 } }),
              }).catch(() => {});
              const patchUrl = `${DISCORD_API_BASE}/webhooks/${applicationId}/${interactionToken}/messages/@original`;
              try {
                const accountIdArg = optStr(options, 'account_id');
                const displayNameArg = optStr(options, 'display_name');
                const deviceIdArg = optStr(options, 'device_id');
                const secretArg = optStr(options, 'secret');
                const authCodeArg = optStr(options, 'auth_code');
                const bindToBackendArg = optBool(options, 'bind_to_backend') ?? true;
                const mode = authCodeArg
                  ? 'auth_code'
                  : deviceIdArg && secretArg
                    ? 'device_auth'
                    : 'quick_bind';
                const result = await connectEpicAccount({
                  mode,
                  accountId: accountIdArg,
                  displayName: displayNameArg,
                  deviceId: deviceIdArg,
                  secret: secretArg,
                  code: authCodeArg,
                  bindToBackend: bindToBackendArg,
                });
                await fetch(patchUrl, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    embeds: [
                      {
                        title: `Epic Account Bound — ${result.displayName}`,
                        description: [
                          result.message,
                          `**Account ID:** \`${result.accountId}\``,
                          `**Backend (:3551) Bound:** \`${result.boundToBackend}\` · **Released Locker Items:** \`${result.totalProjectRItems.toLocaleString()}\``,
                          `Run \`/locker theme:ak47\`, \`/check view:exclusives\`, or \`/fngg\` to display this account immediately.`,
                        ].join('\n'),
                        color: 0x16a34a,
                      },
                    ],
                  }),
                }).catch(() => {});
              } catch (err) {
                await fetch(patchUrl, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    embeds: [
                      {
                        title: 'Epic Connect Failed',
                        description: (err instanceof Error ? err.message : 'Could not connect Epic account.').slice(0, 1800),
                        color: 0xdc2626,
                      },
                    ],
                  }),
                }).catch(() => {});
              }
            })();
            return;
          }

          if (
            isOwnerOnlyCommand(commandName) &&
            !isStrictOwnerDiscordUser({ member: memberObj, user: rootUser })
          ) {
            gatewayStatus.handledInteractions += 1;
            void fetch(`${DISCORD_API_BASE}/interactions/${interactionId}/${interactionToken}/callback`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                type: 4,
                data: {
                  flags: 64,
                  embeds: [
                    {
                      title: 'Owner Only',
                      description: `\`/${commandName}\` is restricted to the configured bot owner (\`DISCORD_OWNER_ID\` / \`PROJECTR_DEV_DISCORD_IDS\`).`,
                      color: 0xdc2626,
                    },
                  ],
                },
              }),
            }).catch((err) => {
              console.warn('Owner denial callback error:', err instanceof Error ? err.message : err);
            });
            return;
          }
          if (
            isMutatingAdminCommand(commandName, options) &&
            !isAuthorizedDiscordAdmin({ member: memberObj, user: rootUser })
          ) {
            gatewayStatus.handledInteractions += 1;
            void fetch(`${DISCORD_API_BASE}/interactions/${interactionId}/${interactionToken}/callback`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                type: 4,
                data: {
                  flags: 64,
                  embeds: [
                    {
                      title: 'Permission Denied',
                      description: `\`/${commandName}\` requires Discord Administrator permission, \`DISCORD_OWNER_ID\`, or membership in \`PROJECTR_DEV_DISCORD_IDS\`.`,
                      color: 0xdc2626,
                    },
                  ],
                },
              }),
            }).catch((err) => {
              console.warn('Permission denial callback error:', err instanceof Error ? err.message : err);
            });
            return;
          }

          const isLockerImageCmd =
            commandName === 'locker' &&
            !optStr(options, 'mode');

          if (isLockerImageCmd) {
            gatewayStatus.handledInteractions += 1;
            void (async () => {
              // Defer immediately so Discord's 3-second interaction window never times out
              const deferResp = await fetch(`${DISCORD_API_BASE}/interactions/${interactionId}/${interactionToken}/callback`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ type: 5 }),
              });
              if (!deferResp.ok) {
                console.warn(`Discord /locker defer failed (${deferResp.status})`);
              }

              const rawSource = (optStr(options, 'source') || 'account').toLowerCase();
              const source: LockerSource =
                rawSource === 'fortnite_gg'
                  ? 'fortnite_gg'
                  : rawSource === 'athena_json' || rawSource === 'athena'
                    ? 'athena_json'
                    : 'account';
              const rawTarget = optStr(options, 'target');
              let athenaJson: unknown = undefined;
              if (source === 'athena_json') {
                const resolved = (cmdData as { resolved?: { attachments?: Record<string, { url?: string }> } }).resolved;
                const firstAttachment = resolved?.attachments ? Object.values(resolved.attachments)[0] : undefined;
                if (firstAttachment?.url) {
                  const attResp = await fetch(firstAttachment.url, { signal: AbortSignal.timeout(10000) });
                  if (attResp.ok) {
                    athenaJson = await attResp.text();
                  }
                } else if (rawTarget && rawTarget.trim()) {
                  const trimmed = rawTarget.trim();
                  if (trimmed.startsWith('{')) {
                    athenaJson = trimmed;
                  } else {
                    try {
                      const resolvedTarget = resolveVaultPath(trimmed);
                      if (!fs.existsSync(resolvedTarget)) {
                        throw new Error('File not found');
                      }
                      athenaJson = fs.readFileSync(resolvedTarget, 'utf8');
                    } catch {
                      throw new Error('Target must be a file inside ProjectR_Data.');
                    }
                }
              }
              }

              const theme: LockerTheme = optStr(options, 'theme') === 'fortnite_gg' ? 'fortnite_gg' : 'ak47';
              const category = (optStr(options, 'category') || 'all') as LockerCategoryFilter;
              const season = optStr(options, 'season') || 'all';
              const sort = (optStr(options, 'sort') || 'rarity') as LockerSortMode;
              const exclusivesOnly = Boolean(optBool(options, 'exclusives_only'));

              const { buffer, summary } = await renderLockerCollage({
                source,
                target: rawTarget,
                athenaJson,
                theme,
                category,
                season,
                sort,
                exclusivesOnly,
              });

              const v = getVault();
              const isVaultBacked = source === 'account' || (source === 'athena_json' && !athenaJson);
              const statsLines = isVaultBacked
                ? [
                    `**Season:** \`${formatBuildLabel(v.buildVersion)}\` | **Mode:** \`${v.progressionMode}\` | **V-Bucks Bal:** \`${v.vbucks.toLocaleString()}\` | **Refunds:** \`${v.returnTickets}/3\``,
                    `**BP Level:** \`${v.battlePassLevel.toLocaleString()}\` (\`${v.xp.toLocaleString()} XP\`) | **Wins:** \`${v.stats.wins.toLocaleString()}\` | **Elims:** \`${v.stats.eliminations.toLocaleString()}\` | **Matches:** \`${v.stats.matchesPlayed.toLocaleString()}\``,
                    `**Peely:** \`${v.solidGoldPeelyPercent}%\` | **8-Ball:** \`${v.scratched8BallPercent}%\` | **STW:** \`PL ${v.stwPowerLevel}\``,
                  ]
                : [];

              const form = new FormData();
              form.append(
                'payload_json',
                JSON.stringify({
                  embeds: [
                    {
                      title: `${summary.displayName} — Locker & Stats (${theme === 'ak47' ? 'AK47 1:1' : 'Fortnite.gg'})`,
                      color: 0xf5c542,
                      description: [
                        `**Source:** \`${summary.sourceLabel}\` | **Account Level:** \`${summary.accountLevel.toLocaleString()}\``,
                        summary.seasonFilter && summary.seasonFilter !== 'All Seasons'
                          ? `**Season Filter:** \`${summary.seasonFilter}\` | **Category:** \`${category}\``
                          : '',
                        `**Locker Value:** \`${summary.totalValueVbucks.toLocaleString()} V-Bucks\` | **Battle Stars:** \`${summary.battleStars.toLocaleString()}\``,
                        ...statsLines,
                        `**Counts:** Outfits \`${summary.counts.outfits.toLocaleString()}\` • Back Blings \`${summary.counts.backBlings.toLocaleString()}\` • Pickaxes \`${summary.counts.pickaxes.toLocaleString()}\` • Gliders \`${summary.counts.gliders.toLocaleString()}\` • Emotes \`${summary.counts.emotes.toLocaleString()}\` • Wraps \`${summary.counts.wraps.toLocaleString()}\` • Kicks \`${summary.counts.kicks.toLocaleString()}\` • Vehicles \`${summary.counts.vehicles.toLocaleString()}\` • Jam Tracks \`${summary.counts.jamTracks.toLocaleString()}\` • Extras \`${summary.counts.extras.toLocaleString()}\` • Exclusives \`${summary.counts.exclusives.toLocaleString()}\``,
                        summary.unreleasedExcluded > 0
                          ? `**Released Only:** Showing all \`${summary.displayedItems}\` of \`${summary.totalItems.toLocaleString()}\` owned (\`${summary.unreleasedExcluded.toLocaleString()}\` unreleased excluded).`
                          : `**Total:** Showing all \`${summary.displayedItems}\` of \`${summary.totalItems.toLocaleString()}\` owned.`,
                      ]
                        .filter(Boolean)
                        .join('\n'),
                      thumbnail: {
                        url: resolveCosmeticPngUrl(v.equipped.character, undefined, FORTNITE_PNGS.midas),
                      },
                      image: { url: `attachment://${summary.filename}` },
                      footer: {
                        text: `Project R V3.0.0 • Official Fortnite PNGs (No AI) • ${summary.elapsedMs}ms (${summary.cacheHits} cached)`,
                      },
                    },
                  ],
                  attachments: [{ id: 0, filename: summary.filename }],
                }),
              );
              const blob = new Blob([new Uint8Array(buffer)], { type: summary.mimeType });
              form.append('files[0]', blob, summary.filename);

              const patchResp = await fetch(
                `${DISCORD_API_BASE}/webhooks/${applicationId}/${interactionToken}/messages/@original`,
                {
                  method: 'PATCH',
                  body: form,
                },
              );
              if (!patchResp.ok) {
                const errText = await patchResp.text().catch(() => '');
                console.warn(`Discord /locker PATCH failed (${patchResp.status}): ${errText.slice(0, 300)}`);
                await fetch(
                  `${DISCORD_API_BASE}/webhooks/${applicationId}/${interactionToken}/messages/@original`,
                  {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      embeds: [
                        {
                          title: 'Locker Upload Error',
                          description: `Discord rejected the locker image upload (HTTP ${patchResp.status}). Try filtering a single category (e.g. Outfits or Exclusives).`,
                          color: 0xdc2626,
                        },
                      ],
                    }),
                  },
                ).catch(() => {});
              }
            })().catch(async (err) => {
              const message = err instanceof Error ? err.message : 'Failed to render locker image.';
              await fetch(
                `${DISCORD_API_BASE}/webhooks/${applicationId}/${interactionToken}/messages/@original`,
                {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    embeds: [
                      {
                        title: 'Locker Image Error',
                        description: message,
                        color: 0xdc2626,
                      },
                    ],
                  }),
                },
              ).catch(() => {});
            });
          } else if (commandName === 'shop-rotate' || (commandName === 'shop' && optBool(options, 'rotate'))) {
            gatewayStatus.handledInteractions += 1;
            void (async () => {
              await fetch(`${DISCORD_API_BASE}/interactions/${interactionId}/${interactionToken}/callback`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ type: 5 }),
              });
              await rotateVaultShopLive(invoker, { forceRefresh: false });
              const { ephemeral: _ephemeral, extraEmbeds, ...embed } = runCommandAgainstVault('shop', [], invoker);
              await fetch(`${DISCORD_API_BASE}/webhooks/${applicationId}/${interactionToken}/messages/@original`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  embeds: [embed, ...(extraEmbeds || [])].slice(0, 10),
                }),
              });
            })().catch((err) => {
              console.warn('Discord /shop-rotate error:', err instanceof Error ? err.message : err);
            });
          } else {
            gatewayStatus.handledInteractions += 1;
            const commandName = cmdData.name || '';
            const isEphemeral = isOwnerOnlyCommand(commandName) || commandName === 'owner' || isMutatingAdminCommand(commandName, options);
            void (async () => {
              await fetch(`${DISCORD_API_BASE}/interactions/${interactionId}/${interactionToken}/callback`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ type: 5, data: { ...(isEphemeral ? { flags: 64 } : {}) } }),
              }).catch(() => {});

              const patchUrl = `${DISCORD_API_BASE}/webhooks/${applicationId}/${interactionToken}/messages/@original`;
              try {
                const { ephemeral: _e, extraEmbeds, ...embed } = runCommandAgainstVault(commandName, options, invoker);
                const dataPayload = {
                  ...(isEphemeral || _e ? { flags: 64 } : {}),
                  embeds: [embed, ...(extraEmbeds || [])].slice(0, 10),
                };
                await fetch(patchUrl, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(dataPayload),
                });
              } catch (err) {
                await fetch(patchUrl, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    embeds: [
                      {
                        title: 'Command Execution Error',
                        description: (err instanceof Error ? err.message : String(err)).slice(0, 1800),
                        color: 0xdc2626,
                      },
                    ],
                  }),
                }).catch(() => {});
              }
            })();
            return;
          }
        } else if (eventType === 'INTERACTION_CREATE' && data['type'] === 3) {
          // Message component (button) interactions: lobby bot fleet controls.
          const interactionId = String(data['id'] || '');
          const interactionToken = String(data['token'] || '');
          const applicationId = String(data['application_id'] || '');
          const componentData = (data['data'] || {}) as { custom_id?: string };
          const customId = String(componentData.custom_id || '');
          const memberObj = (data['member'] || {}) as {
            permissions?: string;
            user?: { id?: string; username?: string };
          };
          const rootUser = (data['user'] || {}) as { id?: string; username?: string };
          const invoker = memberObj.user?.username || rootUser.username || 'DiscordUser';
          if (customId.startsWith('bot:')) {
            gatewayStatus.handledInteractions += 1;
            const parts = customId.split(':');
            const action = parts[1] || '';
            const botId = parts[2] || '';
            const allowed = isAuthorizedDiscordAdmin({ member: memberObj, user: rootUser });
            void (async () => {
              await fetch(`${DISCORD_API_BASE}/interactions/${interactionId}/${interactionToken}/callback`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ type: 6 }),
              }).catch(() => {});

              const patchUrl = `${DISCORD_API_BASE}/webhooks/${applicationId}/${interactionToken}/messages/@original`;
              let embed: DiscordEmbedPayload;
              if (!allowed) {
                embed = {
                  title: 'Permission Denied',
                  description:
                    'Lobby bot buttons require Discord Administrator permission, `DISCORD_OWNER_ID`, or membership in `PROJECTR_DEV_DISCORD_IDS`.',
                  color: 0xdc2626,
                };
              } else {
                try {
                  const result = await runBotButtonAction(action, botId, invoker);
                  embed = result.embed;
                } catch (err) {
                  embed = {
                    title: 'Lobby Bot Error',
                    description: (err instanceof Error ? err.message : String(err)).slice(0, 1800),
                    color: 0xdc2626,
                  };
                }
              }
              await fetch(patchUrl, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ flags: 64, embeds: [embed] }),
              }).catch(() => {});
            })();
          }
        }
      }
    });

    ws.addEventListener('close', (ev) => {
      cleanupTimers();
      gatewayStatus.connected = false;
      if (ev.code === 4004) {
        gatewayStatus.lastError = 'Invalid Discord Bot Token (Gateway 4004).';
        stopped = true;
        return;
      }
      gatewayStatus.lastError = `Disconnected (${ev.code}), reconnecting...`;
      setTimeout(connect, 5000);
    });

    ws.addEventListener('error', () => {
      gatewayStatus.lastError = 'Gateway WebSocket error; retrying...';
    });
  };

  connect();
}
