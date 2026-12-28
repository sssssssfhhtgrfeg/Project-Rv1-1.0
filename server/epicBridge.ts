import fs from 'node:fs';
import path from 'node:path';
import {
  canonicalizeTemplateId,
  getVault,
  inferCategoryFromTemplateId,
  prettifyTemplateName,
  updateVault,
  type LockerItem,
} from './vaultStore.ts';
import { evaluatePurgeCandidate } from './releasePurge.ts';
import { isPhPlaceholderEntry } from './phIconDetector.ts';
import {
  buildVaultAthenaProfile,
  getCosmeticIndex,
  syncVaultAthenaFile,
} from './lockerChecker.ts';
import {
  decryptDeviceAuthSecret,
  loadAccountsVault,
  saveDeviceAuthAccount,
  setActiveCheckerAccount,
  updateAccountSyncMetadata,
  type StoredDeviceAuthAccount,
} from './lockerCheckerV2.ts';
import { isFnggUnreleasedItemId } from './fnggLink.ts';

const EPIC_OAUTH_TOKEN_URL = 'https://account-public-service-prod.ol.epicgames.com/account/api/oauth/token';
const EPIC_ACCOUNT_PUBLIC_URL = 'https://account-public-service-prod.ol.epicgames.com/account/api/public/account';
const EPIC_MCP_BASE_URL = 'https://fngw-mcp-gc-livefn.ol.epicgames.com/fortnite/api/game/v2/profile';

const VALID_ACCOUNT_ID_RX = /^[a-zA-Z0-9_-]{3,64}$/;
const SUPPORTED_EPIC_PREFIX_RX =
  /^(AthenaCharacter|AthenaBackpack|AthenaPickaxe|AthenaGlider|AthenaDance|AthenaItemWrap|AthenaSpray|AthenaLoadingScreen|AthenaEmoji|AthenaSkyDiveContrail|AthenaMusicPack|AthenaToy|AthenaPetCarrier|AthenaPet|CosmeticShoes|CosmeticCompanion|VehicleCosmetics|Sparks|BannerToken|JunoBuildingSet|JunoBuildingProp|JunoOutfitStyle|BeanOutfit):/i;

export interface ResolvedBackendAccount {
  accountId: string;
  displayName: string;
  sourceType: 'local_projectr' | 'device_auth';
  isEpicLinked: boolean;
  epicSyncedTemplateIds: string[];
  epicOwnedCount: number;
  epicVbucks?: number;
  platform: StoredDeviceAuthAccount['platform'];
}

export interface EpicConnectInput {
  mode?: 'quick_bind' | 'device_auth' | 'auth_code' | 'exchange_code' | 'device_auth_json' | 'athena_json';
  accountId?: string;
  displayName?: string;
  label?: string;
  deviceId?: string;
  secret?: string;
  code?: string;
  jsonText?: string;
  platform?: StoredDeviceAuthAccount['platform'];
  bindToBackend?: boolean;
  bindAsPrimary?: boolean;
  epicClientId?: string;
  epicClientSecret?: string;
}

export interface EpicConnectResult {
  ok: true;
  mode: string;
  accountId: string;
  displayName: string;
  boundToBackend: boolean;
  epicAuthenticated: boolean;
  epicOwnedCount: number;
  epicVbucks?: number;
  totalProjectRItems: number;
  message: string;
}

export interface EpicBridgeStatus {
  activeAccount: ResolvedBackendAccount;
  vaultAccountId: string;
  vaultDisplayName: string;
  progressionMode: 'unlock_all' | 'progression';
  vbucks: number;
  crowns: number;
  rankedRank: string;
  epicOAuthClientConfigured: boolean;
  linkedAccountsCount: number;
  linkedEpicAccountsCount: number;
  endpoints: {
    localHttp: string;
    localAdmin: string;
    localXmpp: string;
    exportAthenaUrl: string;
    fnggLinkUrl: string;
    ak47RenderUrl: string;
    hostsConfigUrl: string;
  };
  externalBotNote: string;
}

function getConfiguredEpicClient(input?: { epicClientId?: string; epicClientSecret?: string }): {
  clientId: string;
  clientSecret: string;
} | null {
  const clientId = (
    input?.epicClientId ||
    process.env['LOBBY_BOT_EPIC_CLIENT_ID'] ||
    process.env['EPIC_OAUTH_CLIENT_ID'] ||
    ''
  ).trim();
  const clientSecret = (
    input?.epicClientSecret ||
    process.env['LOBBY_BOT_EPIC_CLIENT_SECRET'] ||
    process.env['EPIC_OAUTH_CLIENT_SECRET'] ||
    ''
  ).trim();
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

function normalizeCleanAccountId(raw: string): string {
  return raw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}

export function resolveBackendAccount(requestedIdOrName?: string): ResolvedBackendAccount {
  const vault = getVault();
  const accountsVault = loadAccountsVault();
  const req = (requestedIdOrName || '').trim();
  const reqLower = req.toLowerCase();

  const fromStored = (acct: StoredDeviceAuthAccount): ResolvedBackendAccount => ({
    accountId: acct.accountId,
    displayName: acct.displayName || vault.displayName,
    sourceType: acct.sourceType,
    isEpicLinked:
      acct.sourceType === 'device_auth' ||
      (acct.accountId !== 'ProjectR_Offline_Account' && acct.accountId !== 'ProjectR_OfflineUser'),
    epicSyncedTemplateIds: acct.epicSyncedTemplateIds || [],
    epicOwnedCount: acct.epicOwnedCount || 0,
    epicVbucks: acct.epicVbucks,
    platform: acct.platform || 'PC',
  });

  if (req) {
    const exactMatch = accountsVault.accounts.find(
      (a) =>
        a.accountId.toLowerCase() === reqLower ||
        a.displayName.trim().toLowerCase() === reqLower ||
        a.label.trim().toLowerCase() === reqLower ||
        a.id.toLowerCase() === reqLower,
    );
    if (exactMatch) {
      return fromStored(exactMatch);
    }

    const aliasesLocal =
      req === vault.accountId ||
      req === 'ProjectR_OfflineUser' ||
      req === 'ProjectR_Offline_Account' ||
      reqLower === vault.displayName.trim().toLowerCase() ||
      (vault.linkedDiscord?.userId && req === vault.linkedDiscord.userId);

    if (!aliasesLocal && VALID_ACCOUNT_ID_RX.test(req)) {
      const boundActive = accountsVault.accounts.find((a) => a.accountId === accountsVault.activeAccountId);
      return {
        accountId: req,
        displayName: vault.displayName,
        sourceType: boundActive?.sourceType || 'local_projectr',
        isEpicLinked: req !== 'ProjectR_Offline_Account' && req !== 'ProjectR_OfflineUser',
        epicSyncedTemplateIds: boundActive?.epicSyncedTemplateIds || [],
        epicOwnedCount: boundActive?.epicOwnedCount || 0,
        epicVbucks: boundActive?.epicVbucks,
        platform: boundActive?.platform || 'PC',
      };
    }
  }

  const activeAcct =
    accountsVault.accounts.find((a) => a.accountId === accountsVault.activeAccountId) ||
    accountsVault.accounts[0];

  if (activeAcct) {
    return fromStored(activeAcct);
  }

  return {
    accountId: vault.accountId,
    displayName: vault.displayName,
    sourceType: 'local_projectr',
    isEpicLinked: false,
    epicSyncedTemplateIds: [],
    epicOwnedCount: 0,
    platform: 'PC',
  };
}

async function exchangeEpicToken(
  client: { clientId: string; clientSecret: string },
  params: URLSearchParams,
): Promise<{
  accessToken: string;
  accountId: string;
  displayName: string;
}> {
  const basic = Buffer.from(`${client.clientId}:${client.clientSecret}`).toString('base64');
  const resp = await fetch(EPIC_OAUTH_TOKEN_URL, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: params.toString(),
    signal: AbortSignal.timeout(15000),
  });
  const body = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  if (!resp.ok) {
    const code = String(body['errorCode'] || body['error'] || `http_${resp.status}`);
    const message = String(body['errorMessage'] || body['message'] || 'Epic rejected the OAuth request.');
    throw new Error(`Epic OAuth error (${code}): ${message}`);
  }
  const accessToken = String(body['access_token'] || '');
  const accountId = String(body['account_id'] || body['in_app_id'] || '');
  const displayName = String(body['displayName'] || '');
  if (!accessToken || !accountId) {
    throw new Error('Epic OAuth did not return an access_token and account_id.');
  }
  return { accessToken, accountId, displayName };
}

async function createEpicDeviceAuth(
  accessToken: string,
  accountId: string,
): Promise<{ accountId: string; deviceId: string; secret: string } | null> {
  try {
    const resp = await fetch(`${EPIC_ACCOUNT_PUBLIC_URL}/${encodeURIComponent(accountId)}/deviceAuth`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(12000),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as Record<string, unknown>;
    const deviceId = String(data['deviceId'] || '');
    const secret = String(data['secret'] || '');
    if (!deviceId || !secret) return null;
    return { accountId: String(data['accountId'] || accountId), deviceId, secret };
  } catch {
    return null;
  }
}

async function fetchEpicDisplayName(accessToken: string, accountId: string): Promise<string | null> {
  try {
    const resp = await fetch(`${EPIC_ACCOUNT_PUBLIC_URL}/${encodeURIComponent(accountId)}`, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { displayName?: string };
    return typeof data.displayName === 'string' && data.displayName.trim() ? data.displayName.trim() : null;
  } catch {
    return null;
  }
}

async function queryEpicMcpProfile(
  accessToken: string,
  accountId: string,
  profileId: 'athena' | 'common_core',
): Promise<Record<string, unknown> | null> {
  try {
    const resp = await fetch(
      `${EPIC_MCP_BASE_URL}/${encodeURIComponent(accountId)}/client/QueryProfile?profileId=${profileId}&rvn=-1`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: '{}',
        signal: AbortSignal.timeout(18000),
      },
    );
    if (!resp.ok) return null;
    return (await resp.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function extractReleasedCosmeticsFromMcp(
  mcpPayload: unknown,
  index: Awaited<ReturnType<typeof getCosmeticIndex>>,
): {
  accountId?: string;
  displayName?: string;
  templateIds: string[];
  favorites: string[];
} {
  const root = (mcpPayload || {}) as {
    displayName?: string;
    profileChanges?: Array<{
      profile?: {
        accountId?: string;
        items?: Record<string, { templateId?: string; attributes?: Record<string, unknown> }>;
        stats?: { attributes?: Record<string, unknown> };
      };
    }>;
    items?: Record<string, { templateId?: string; attributes?: Record<string, unknown> }>;
    stats?: { attributes?: Record<string, unknown> };
  };
  const prof = root.profileChanges?.[0]?.profile || root;
  const itemsObj = prof.items || {};
  const statsAttrs = (prof.stats?.attributes || {}) as Record<string, unknown>;
  const accountId = typeof (prof as { accountId?: string }).accountId === 'string'
    ? (prof as { accountId?: string }).accountId
    : undefined;
  const displayName =
    typeof root.displayName === 'string'
      ? root.displayName
      : typeof statsAttrs['displayName'] === 'string'
        ? String(statsAttrs['displayName'])
        : undefined;

  const templateIds: string[] = [];
  const favorites: string[] = [];
  const seen = new Set<string>();

  for (const entry of Object.values(itemsObj)) {
    const rawTid = entry?.templateId;
    if (typeof rawTid !== 'string' || !SUPPORTED_EPIC_PREFIX_RX.test(rawTid)) continue;
    const canon = canonicalizeTemplateId(rawTid);
    const bare = (canon.split(':').pop() || '').toLowerCase();
    const meta = index.itemsById[bare];
    if (isPhPlaceholderEntry({ id: bare, templateId: canon, name: meta?.name || prettifyTemplateName(canon), iconUrl: meta?.iconUrl })) {
      continue;
    }
    if (isFnggUnreleasedItemId(bare)) continue;
    if (
      evaluatePurgeCandidate({
        id: bare,
        templateId: canon,
        name: meta?.name || prettifyTemplateName(canon),
        backendType: meta?.backendType,
        iconUrl: meta?.iconUrl,
        hasIntroduction: Boolean(meta?.introductionText),
        hasShopHistory: meta?.priceVbucks != null,
        hasPublicProvenanceTag: Boolean(meta?.exclusive),
        categoryHint: 'br',
      }).purged
    ) {
      continue;
    }
    const key = canon.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    templateIds.push(canon);
    if (entry?.attributes?.['favorite'] === true) {
      favorites.push(canon);
    }
  }

  return { accountId, displayName, templateIds, favorites };
}

function extractVbucksFromCommonCore(mcpPayload: unknown): number | undefined {
  const root = (mcpPayload || {}) as {
    profileChanges?: Array<{
      profile?: { items?: Record<string, { templateId?: string; quantity?: number }> };
    }>;
  };
  const items = root.profileChanges?.[0]?.profile?.items || {};
  let total = 0;
  let found = false;
  for (const it of Object.values(items)) {
    if (typeof it?.templateId === 'string' && it.templateId.startsWith('Currency:Mtx')) {
      found = true;
      total += Number(it.quantity || 0) || 0;
    }
  }
  return found ? total : undefined;
}

function mergeSyncedEpicItemsIntoVault(
  templateIds: string[],
  favorites: string[],
  index: Awaited<ReturnType<typeof getCosmeticIndex>>,
  options: { accountId?: string; displayName?: string; bindAsPrimary?: boolean },
): void {
  updateVault((v) => {
    if (options.bindAsPrimary) {
      if (options.accountId) v.accountId = options.accountId;
      if (options.displayName) v.displayName = options.displayName;
    }
    const existingKeys = new Set(v.grantedItems.map((i) => canonicalizeTemplateId(i.templateId).toLowerCase()));
    for (const tid of templateIds) {
      const key = canonicalizeTemplateId(tid).toLowerCase();
      if (existingKeys.has(key)) continue;
      existingKeys.add(key);
      const bare = (key.split(':').pop() || '').toLowerCase();
      const meta = index.itemsById[bare];
      const item: LockerItem = {
        templateId: tid,
        name: meta?.name || prettifyTemplateName(tid),
        category: inferCategoryFromTemplateId(tid),
        rarity: 'Epic',
        seasonAdded: meta ? String(meta.seasonNum || v.buildVersion) : v.buildVersion,
        grantedAt: new Date().toISOString(),
        iconUrl: meta?.iconUrl || undefined,
      };
      v.grantedItems.push(item);
    }
    if (favorites.length > 0) {
      const favSet = new Set([...(v.favoriteTemplateIds || []), ...(v.offlineFavoriteTemplateIds || []), ...(v.onlineFavoriteTemplateIds || [])].map((s) => s.toLowerCase()));
      for (const fav of favorites) {
        if (!favSet.has(fav.toLowerCase())) {
          favSet.add(fav.toLowerCase());
          v.favoriteTemplateIds = [...(v.favoriteTemplateIds || []), fav];
          v.offlineFavoriteTemplateIds = [...(v.offlineFavoriteTemplateIds || []), fav];
          v.onlineFavoriteTemplateIds = [...(v.onlineFavoriteTemplateIds || []), fav];
        }
      }
    }
  }, 'Epic Bridge Sync');
}

export async function connectEpicAccount(input: EpicConnectInput): Promise<EpicConnectResult> {
  const mode = input.mode || 'quick_bind';
  const bindToBackend = input.bindToBackend !== false;
  const bindAsPrimary = Boolean(input.bindAsPrimary);
  const platform = input.platform || 'PC';
  const vault = getVault();
  const index = await getCosmeticIndex(false);

  let accountId = normalizeCleanAccountId(input.accountId || '');
  let displayName = (input.displayName || '').trim().slice(0, 48);
  let deviceId = (input.deviceId || '').trim();
  let secret = (input.secret || '').trim();
  let epicAuthenticated = false;
  let syncedTemplates: string[] = [];
  let syncedFavorites: string[] = [];
  let epicVbucks: number | undefined;

  if (mode === 'device_auth_json' || mode === 'athena_json') {
    const rawJson = (input.jsonText || '').trim();
    if (!rawJson) throw new Error('Paste a valid JSON payload from Epic or AK47.');
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawJson) as Record<string, unknown>;
    } catch {
      throw new Error('Invalid JSON syntax.');
    }
    if (typeof parsed['accountId'] === 'string' && typeof parsed['deviceId'] === 'string' && typeof parsed['secret'] === 'string') {
      accountId = normalizeCleanAccountId(String(parsed['accountId']));
      deviceId = String(parsed['deviceId']).trim();
      secret = String(parsed['secret']).trim();
      if (!displayName && typeof parsed['displayName'] === 'string') {
        displayName = String(parsed['displayName']).trim().slice(0, 48);
      }
    } else if (
      typeof parsed['account_id'] === 'string' &&
      typeof parsed['device_id'] === 'string' &&
      typeof parsed['secret'] === 'string'
    ) {
      accountId = normalizeCleanAccountId(String(parsed['account_id']));
      deviceId = String(parsed['device_id']).trim();
      secret = String(parsed['secret']).trim();
    } else {
      const extracted = extractReleasedCosmeticsFromMcp(parsed, index);
      if (extracted.templateIds.length === 0 && !extracted.accountId) {
        throw new Error('JSON must be either Epic device_auth ({ accountId, deviceId, secret }) or an athena.json QueryProfile.');
      }
      if (extracted.accountId) accountId = normalizeCleanAccountId(extracted.accountId);
      if (!displayName && extracted.displayName) displayName = extracted.displayName.slice(0, 48);
      syncedTemplates = extracted.templateIds;
      syncedFavorites = extracted.favorites;
    }
  }

  const client = getConfiguredEpicClient(input);

  if (mode === 'auth_code' || mode === 'exchange_code') {
    const code = (input.code || '').trim();
    if (!code) throw new Error('Authorization code or exchange code is required.');
    if (!client) {
      throw new Error(
        'Epic OAuth client credentials (LOBBY_BOT_EPIC_CLIENT_ID & LOBBY_BOT_EPIC_CLIENT_SECRET) are not configured on this server. Set them in .env or connect using Account ID / Device Auth / athena.json directly.',
      );
    }
    const params = new URLSearchParams(
      mode === 'auth_code'
        ? { grant_type: 'authorization_code', code }
        : { grant_type: 'exchange_code', exchange_code: code },
    );
    const tokenRes = await exchangeEpicToken(client, params);
    epicAuthenticated = true;
    accountId = normalizeCleanAccountId(tokenRes.accountId);
    if (!displayName) {
      displayName =
        (await fetchEpicDisplayName(tokenRes.accessToken, accountId)) ||
        tokenRes.displayName ||
        vault.displayName;
    }
    const createdDev = await createEpicDeviceAuth(tokenRes.accessToken, accountId);
    if (createdDev) {
      deviceId = createdDev.deviceId;
      secret = createdDev.secret;
    }
    const [athenaRes, ccRes] = await Promise.all([
      queryEpicMcpProfile(tokenRes.accessToken, accountId, 'athena'),
      queryEpicMcpProfile(tokenRes.accessToken, accountId, 'common_core'),
    ]);
    if (athenaRes) {
      const ext = extractReleasedCosmeticsFromMcp(athenaRes, index);
      syncedTemplates = ext.templateIds;
      syncedFavorites = ext.favorites;
    }
    if (ccRes) {
      epicVbucks = extractVbucksFromCommonCore(ccRes);
    }
  } else if (deviceId && secret) {
    if (!accountId) throw new Error('Epic Account ID is required with Device Auth.');
    if (client) {
      const params = new URLSearchParams({
        grant_type: 'device_auth',
        account_id: accountId,
        device_id: deviceId,
        secret,
      });
      const tokenRes = await exchangeEpicToken(client, params);
      epicAuthenticated = true;
      if (!displayName) {
        displayName =
          (await fetchEpicDisplayName(tokenRes.accessToken, accountId)) ||
          tokenRes.displayName ||
          vault.displayName;
      }
      const [athenaRes, ccRes] = await Promise.all([
        queryEpicMcpProfile(tokenRes.accessToken, accountId, 'athena'),
        queryEpicMcpProfile(tokenRes.accessToken, accountId, 'common_core'),
      ]);
      if (athenaRes) {
        const ext = extractReleasedCosmeticsFromMcp(athenaRes, index);
        syncedTemplates = ext.templateIds;
        syncedFavorites = ext.favorites;
      }
      if (ccRes) {
        epicVbucks = extractVbucksFromCommonCore(ccRes);
      }
    }
  }

  if (!accountId || !VALID_ACCOUNT_ID_RX.test(accountId)) {
    throw new Error('A valid Epic Account ID (3–64 alphanumeric/_/- characters) is required.');
  }
  const finalDisplayName = displayName || vault.displayName || accountId;
  const label = (input.label || finalDisplayName).trim().slice(0, 48);

  saveDeviceAuthAccount({
    label,
    accountId,
    displayName: finalDisplayName,
    deviceId: deviceId || undefined,
    secret: secret || undefined,
    platform,
    bindToBackend,
  });

  if (syncedTemplates.length > 0 || epicAuthenticated || typeof epicVbucks === 'number') {
    updateAccountSyncMetadata(accountId, {
      epicSyncedAt: new Date().toISOString(),
      epicOwnedCount: syncedTemplates.length,
      epicSyncedTemplateIds: syncedTemplates,
      epicVbucks,
      bindToBackend,
    });
  }

  mergeSyncedEpicItemsIntoVault(syncedTemplates, syncedFavorites, index, {
    accountId,
    displayName: finalDisplayName,
    bindAsPrimary,
  });

  setActiveCheckerAccount(accountId);
  const athenaSync = await syncVaultAthenaFile({ accountId, displayName: finalDisplayName });

  return {
    ok: true,
    mode,
    accountId,
    displayName: finalDisplayName,
    boundToBackend: bindToBackend,
    epicAuthenticated,
    epicOwnedCount: syncedTemplates.length,
    epicVbucks,
    totalProjectRItems: athenaSync.itemCount,
    message: epicAuthenticated
      ? `Connected & verified Epic account ${finalDisplayName} (${accountId}). Synced ${syncedTemplates.length.toLocaleString()} Epic cosmetics + ${athenaSync.itemCount.toLocaleString()} Project R cosmetics to backend & bot.`
      : `Bound Epic account ${finalDisplayName} (${accountId}) to Project R backend (:3551) & AK47 1:1 bot with ${athenaSync.itemCount.toLocaleString()} released cosmetics.`,
  };
}

export async function syncConnectedEpicAccount(accountId?: string): Promise<EpicConnectResult> {
  const resolved = resolveBackendAccount(accountId);
  const accountsVault = loadAccountsVault();
  const stored = accountsVault.accounts.find((a) => a.accountId === resolved.accountId);
  const decrypted = stored?.encryptedPayload ? decryptDeviceAuthSecret(stored.encryptedPayload) : null;
  const client = getConfiguredEpicClient();

  if (decrypted && client) {
    return connectEpicAccount({
      mode: 'device_auth',
      accountId: stored!.accountId,
      displayName: stored!.displayName,
      label: stored!.label,
      deviceId: decrypted.deviceId,
      secret: decrypted.secret,
      platform: stored!.platform,
      bindToBackend: true,
    });
  }

  const athenaSync = await syncVaultAthenaFile({
    accountId: resolved.accountId,
    displayName: resolved.displayName,
  });
  return {
    ok: true,
    mode: 'local_sync',
    accountId: resolved.accountId,
    displayName: resolved.displayName,
    boundToBackend: true,
    epicAuthenticated: false,
    epicOwnedCount: resolved.epicOwnedCount,
    epicVbucks: resolved.epicVbucks,
    totalProjectRItems: athenaSync.itemCount,
    message: `Refreshed ${athenaSync.itemCount.toLocaleString()} released cosmetics for ${resolved.displayName} (${resolved.accountId}) on Project R backend & bot.`,
  };
}

export async function exportAthenaJsonForAccount(accountId?: string): Promise<{
  accountId: string;
  displayName: string;
  itemCount: number;
  unreleasedExcluded: number;
  profile: Record<string, unknown>;
}> {
  const resolved = resolveBackendAccount(accountId);
  const index = await getCosmeticIndex(false);
  const built = buildVaultAthenaProfile(index, {
    accountId: resolved.accountId,
    displayName: resolved.displayName,
    extraTemplateIds: resolved.epicSyncedTemplateIds,
  });
  return {
    accountId: resolved.accountId,
    displayName: resolved.displayName,
    itemCount: built.itemCount,
    unreleasedExcluded: built.unreleasedExcluded,
    profile: built.profile,
  };
}

export function buildHostsAndProxyGuide(): string {
  const resolved = resolveBackendAccount();
  const httpPort = Number.parseInt(process.env['PROJECTR_HTTP_ADDR']?.split(':').pop() || '3551', 10) || 3551;
  return [
    `# Project R <-> Epic Account & Bot Redirect Configuration`,
    `# Active Bound Account: ${resolved.displayName} (${resolved.accountId})`,
    `# Local Project R HTTP/MCP Endpoint: http://127.0.0.1:${httpPort}`,
    ``,
    `# 1) Redirect rules (Fiddler Classic / mitmproxy / ProjectR-Hook / Redirect DLL):`,
    `#    account-public-service-prod.ol.epicgames.com  -> 127.0.0.1:${httpPort}`,
    `#    fngw-mcp-gc-livefn.ol.epicgames.com           -> 127.0.0.1:${httpPort}`,
    `#    fortnite-public-service-prod11.ol.epicgames.com -> 127.0.0.1:${httpPort}`,
    `#    lightswitch-public-service-prod.ol.epicgames.com -> 127.0.0.1:${httpPort}`,
    ``,
    `# 2) Direct MCP / Fortnite.gg endpoints for external bots or checkers:`,
    `#    Download athena.json:  /api/epic/export-athena?accountId=${encodeURIComponent(resolved.accountId)}`,
    `#    Fortnite.gg Link:     /api/project/accounts/${encodeURIComponent(resolved.accountId)}/fngg-link`,
    `#    AK47 1:1 Collage PNG: /api/checker/render.png?view=full&accountId=${encodeURIComponent(resolved.accountId)}`,
    ``,
  ].join('\n');
}

export function getEpicBridgeStatus(): EpicBridgeStatus {
  const activeAccount = resolveBackendAccount();
  const vault = getVault();
  const accountsVault = loadAccountsVault();
  const httpPort = Number.parseInt(process.env['PROJECTR_HTTP_ADDR']?.split(':').pop() || '3551', 10) || 3551;
  const adminPort = Number.parseInt(process.env['PROJECTR_ADMIN_ADDR']?.split(':').pop() || '3553', 10) || 3553;
  const xmppPort = Number.parseInt(process.env['PROJECTR_XMPP_PORT'] || '3552', 10) || 3552;
  const linkedEpicAccountsCount = accountsVault.accounts.filter(
    (a) =>
      a.sourceType === 'device_auth' ||
      (a.accountId !== 'ProjectR_Offline_Account' && a.accountId !== 'ProjectR_OfflineUser'),
  ).length;

  return {
    activeAccount,
    vaultAccountId: vault.accountId,
    vaultDisplayName: vault.displayName,
    progressionMode: vault.progressionMode,
    vbucks: vault.vbucks,
    crowns: vault.victoryCrowns ?? 2840,
    rankedRank: vault.rankedRank || 'Unreal #1',
    epicOAuthClientConfigured: Boolean(getConfiguredEpicClient()),
    linkedAccountsCount: accountsVault.accounts.length,
    linkedEpicAccountsCount,
    endpoints: {
      localHttp: `http://127.0.0.1:${httpPort}`,
      localAdmin: `http://127.0.0.1:${adminPort}`,
      localXmpp: `ws://127.0.0.1:${xmppPort}`,
      exportAthenaUrl: `/api/epic/export-athena?accountId=${encodeURIComponent(activeAccount.accountId)}`,
      fnggLinkUrl: `/api/project/accounts/${encodeURIComponent(activeAccount.accountId)}/fngg-link`,
      ak47RenderUrl: `/api/checker/render.png?view=full&accountId=${encodeURIComponent(activeAccount.accountId)}`,
      hostsConfigUrl: `/api/epic/hosts-config`,
    },
    externalBotNote:
      'External hosted AK47 Discord bots query Epic retail servers directly, which Project R cannot overwrite. Use Project R’s built-in AK47 1:1 bot (/locker theme:ak47), import the exported athena.json / Fortnite.gg link above, or point a local bot/client via Project R proxy (:3551).',
  };
}
