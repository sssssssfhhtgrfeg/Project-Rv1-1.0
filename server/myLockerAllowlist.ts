import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { LEGACY_ID_ALIASES } from './fortniteAssets.ts';

/**
 * "My Locker" allow-list for Unlock All + STW.
 *
 * The owner's Fortnite.gg locker link (public/devsite/fngg-locker.json) is the
 * single source of truth for which cosmetics Unlock All + STW may grant. Items
 * are only unlocked when they are present in that locker AND are official
 * Epic / Fortnite releases (released flag, not placeholder, not TBD, not in the
 * swept unreleased list).
 */

const LOCKER_LINK_FILE = path.resolve('public', 'devsite', 'fngg-locker.json');
const FNGG_ITEMS_CACHE_FILE = path.resolve('data', 'cache', 'fngg_items.json');
const FNGG_UNRELEASED_FILE = path.resolve('data', 'fngg_unreleased.json');

let extraFnggAliases: Record<string, string> | null = null;

// Lazily built: fortniteAssets.ts can be part of the same import cycle at boot.
function getExtraFnggAliases(): Record<string, string> {
  if (!extraFnggAliases) {
    extraFnggAliases = {
      ...LEGACY_ID_ALIASES,
      cid_017_athena_commando_m_aerialassault: 'cid_017_athena_commando_m',
      glider_founder_umbrella: 'founderumbrella',
      umbrella_founders: 'founderumbrella',
    };
  }
  return extraFnggAliases;
}

let cachedLockerIds: { signature: string; ids: Set<number> | null } | null = null;
let cachedLockerKeys: { signature: string; keys: Set<string> | null } | null = null;
let cachedUnreleased: { signature: string; ids: Set<string> } | null = null;

function fileSignature(...files: string[]): string {
  return files
    .map((file) => {
      try {
        const st = fs.statSync(file);
        return `${st.mtimeMs}:${st.size}`;
      } catch {
        return 'missing';
      }
    })
    .join('|');
}

/** Decode the `items=` payload of a Fortnite.gg "My Locker" link into numeric item IDs. */
export function decodeFortniteGgLockerIds(link: string): Set<number> {
  const ids = new Set<number>();
  let encoded = '';
  try {
    encoded = new URL(link).searchParams.get('items') || '';
  } catch {
    return ids;
  }
  if (!encoded) return ids;
  let payload = '';
  try {
    payload = zlib.inflateRawSync(Buffer.from(encoded.trim(), 'base64url')).toString('utf8');
  } catch {
    return ids;
  }
  // Payload: `{created},vb=,al=,lw=,bl=,nm=,{delta ids}` — skip the 6 header tokens.
  const tokens = payload.split(',').map((t) => t.trim());
  let cursor = 0;
  while (cursor < tokens.length && !/^\d+$/.test(tokens[cursor])) cursor += 1;
  let current = 0;
  for (; cursor < tokens.length; cursor += 1) {
    const delta = Number(tokens[cursor]);
    if (!Number.isFinite(delta) || delta < 0) continue;
    current += delta;
    if (current > 0) ids.add(current);
  }
  return ids;
}

/** Numeric Fortnite.gg item IDs in the owner's My Locker link. Null when no link exists. */
export function getMyLockerGgIds(): Set<number> | null {
  const signature = fileSignature(LOCKER_LINK_FILE);
  if (cachedLockerIds && cachedLockerIds.signature === signature) return cachedLockerIds.ids;
  let ids: Set<number> | null = null;
  try {
    const parsed = JSON.parse(fs.readFileSync(LOCKER_LINK_FILE, 'utf8')) as { url?: unknown };
    if (typeof parsed.url === 'string' && parsed.url.trim()) {
      const decoded = decodeFortniteGgLockerIds(parsed.url);
      if (decoded.size > 0) ids = decoded;
    }
  } catch {
    ids = null;
  }
  cachedLockerIds = { signature, ids };
  return ids;
}

/**
 * Lowercase cosmetic keys (with LEGO style aliases) for every item in the
 * owner's My Locker. Returns null when the locker link or item map is missing.
 */
export function getMyLockerItemKeys(): Set<string> | null {
  const signature = fileSignature(LOCKER_LINK_FILE, FNGG_ITEMS_CACHE_FILE);
  if (cachedLockerKeys && cachedLockerKeys.signature === signature) return cachedLockerKeys.keys;
  const ggIds = getMyLockerGgIds();
  let keys: Set<string> | null = null;
  if (ggIds && ggIds.size > 0) {
    try {
      const map = JSON.parse(fs.readFileSync(FNGG_ITEMS_CACHE_FILE, 'utf8')) as Record<string, unknown>;
      const direct = new Set<string>();
      for (const [key, value] of Object.entries(map)) {
        const numeric = Number(String(value ?? '').trim());
        if (!Number.isFinite(numeric) || !ggIds.has(numeric)) continue;
        const cleanKey = key.trim().toLowerCase();
        if (cleanKey) direct.add(cleanKey);
      }
      if (direct.size > 0) {
        keys = new Set(direct);
        for (const key of direct) {
          keys.add(`jido_${key}`);
          keys.add(`jid_${key}`);
        }
        for (const [alias, target] of Object.entries(getExtraFnggAliases())) {
          if (direct.has(target.toLowerCase())) keys.add(alias.toLowerCase());
        }
      }
    } catch {
      keys = null;
    }
  }
  cachedLockerKeys = { signature, keys };
  return keys;
}

function bareCosmeticId(templateIdOrBare: string): string {
  const clean = templateIdOrBare.trim().toLowerCase();
  const idx = clean.indexOf(':');
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}

/** True when the cosmetic (template id or bare id) is in the owner's locker. */
export function isInMyLocker(lockerKeys: Set<string> | null, templateIdOrBare: string): boolean {
  if (!lockerKeys) return false;
  const bare = bareCosmeticId(templateIdOrBare);
  if (!bare) return false;
  if (lockerKeys.has(bare)) return true;
  for (const prefix of ['jido_', 'jid_']) {
    if (bare.startsWith(prefix) && lockerKeys.has(bare.slice(prefix.length))) return true;
  }
  return false;
}

/** Swept Fortnite.gg unreleased item ids (always excluded from grants). */
export function getUnreleasedItemIds(): Set<string> {
  const signature = fileSignature(FNGG_UNRELEASED_FILE);
  if (cachedUnreleased && cachedUnreleased.signature === signature) return cachedUnreleased.ids;
  const ids = new Set<string>();
  try {
    const raw = JSON.parse(fs.readFileSync(FNGG_UNRELEASED_FILE, 'utf8')) as { itemIds?: unknown[] };
    for (const id of raw.itemIds || []) {
      const clean = String(id ?? '').trim().toLowerCase();
      if (clean) ids.add(clean);
    }
  } catch {
    // Missing list: rely on metadata release flags and placeholder detection.
  }
  cachedUnreleased = { signature, ids };
  return ids;
}
