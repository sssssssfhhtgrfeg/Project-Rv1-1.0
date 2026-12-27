import {
  getFortniteGgItemsMap,
  resolveCosmeticPngUrl,
  FORTNITE_PNGS,
} from './fortniteAssets.ts';
import {
  canonicalizeTemplateId,
  getVault,
  rotateVaultShop,
  setVaultShopRotation,
  type LockerItem,
  type PortalVaultState,
  type ShopCatalogOffer,
} from './vaultStore.ts';
import { evaluateBundleIntegrity, evaluatePurgeCandidate } from './releasePurge.ts';

interface LiveShopBrItem {
  id?: string;
  name?: string;
  description?: string;
  type?: { value?: string; displayValue?: string; backendValue?: string };
  rarity?: { value?: string; displayValue?: string };
  series?: { value?: string };
  images?: { icon?: string; smallIcon?: string; featured?: string };
}

interface LiveShopEntry {
  offerId?: string;
  finalPrice?: number;
  regularPrice?: number;
  layout?: { name?: string };
  bundle?: { name?: string; info?: string; image?: string };
  brItems?: LiveShopBrItem[];
}

interface LiveShopCache {
  date: string;
  fetchedAt: number;
  offers: Omit<ShopCatalogOffer, 'offerId'>[];
}

const LIVE_SHOP_TTL_MS = 60 * 60 * 1000;
let liveShopCache: LiveShopCache | null = null;

function mapRarity(rawRarity?: string, rawSeries?: string): LockerItem['rarity'] {
  const s = (rawSeries || rawRarity || '').toLowerCase();
  if (s.includes('marvel')) return 'Marvel';
  if (s.includes('gaming')) return 'Gaming';
  if (s.includes('icon')) return 'Icon';
  if (s.includes('legendary')) return 'Legendary';
  if (s.includes('epic')) return 'Epic';
  if (s.includes('rare')) return 'Rare';
  if (s.includes('uncommon')) return 'Uncommon';
  return 'Rare';
}

function mapCategory(backendType?: string): LockerItem['category'] {
  const t = (backendType || '').toLowerCase();
  if (t.includes('character')) return 'Outfit';
  if (t.includes('backpack') || t.includes('petcarrier')) return 'Back Bling';
  if (t.includes('pickaxe')) return 'Pickaxe';
  if (t.includes('glider')) return 'Glider';
  if (t.includes('dance')) return 'Emote';
  if (t.includes('wrap')) return 'Wrap';
  if (t.includes('shoes')) return 'Kicks';
  if (t.includes('vehicle')) return 'Vehicle';
  if (t.includes('sparks')) return 'Instrument';
  return 'Other';
}

function mapSection(entry: LiveShopEntry, cat: LockerItem['category']): ShopCatalogOffer['section'] {
  if (entry.bundle?.name) return 'Curated Bundles';
  if (cat === 'Outfit') return 'Featured';
  return 'Daily';
}

async function fetchLiveShopPool(forceRefresh = false): Promise<{ date: string; offers: Omit<ShopCatalogOffer, 'offerId'>[] } | null> {
  if (!forceRefresh && liveShopCache && Date.now() - liveShopCache.fetchedAt < LIVE_SHOP_TTL_MS && liveShopCache.offers.length >= 12) {
    return { date: liveShopCache.date, offers: liveShopCache.offers };
  }

  try {
    await getFortniteGgItemsMap(false);
    const resp = await fetch('https://fortnite-api.com/v2/shop?language=en', {
      headers: { 'User-Agent': 'ProjectR-ShopSync/1.0' },
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) return null;
    const json = (await resp.json()) as { data?: { date?: string; entries?: LiveShopEntry[] } };
    const entries = json.data?.entries;
    if (!Array.isArray(entries) || entries.length === 0) return null;

    const seen = new Set<string>();
    const offers: Omit<ShopCatalogOffer, 'offerId'>[] = [];
    for (const entry of entries) {
      const items = entry.brItems;
      if (!Array.isArray(items) || items.length === 0) continue;
      const childChecks = items.map((it) => ({
        id: it.id || '',
        templateId: `${it.type?.backendValue || 'AthenaCharacter'}:${it.id || ''}`,
        name: it.name || '',
        description: it.description || '',
        backendType: it.type?.backendValue || 'AthenaCharacter',
        iconUrl: it.images?.icon || it.images?.smallIcon || it.images?.featured || null,
        hasShopHistory: true,
        requireIcon: true,
        categoryHint: 'br' as const,
      }));
      if (entry.bundle?.name) {
        if (!evaluateBundleIntegrity(childChecks).ok) continue;
      } else if (evaluatePurgeCandidate(childChecks[0]).purged) {
        continue;
      }
      const first = items[0];
      if (!first?.id || !first?.name) continue;
      const backendType = first.type?.backendValue || 'AthenaCharacter';
      const templateId = canonicalizeTemplateId(`${backendType}:${first.id}`);
      const key = templateId.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);

      const category = mapCategory(backendType);
      const rarity = mapRarity(first.rarity?.displayValue || first.rarity?.value, first.series?.value);
      const priceVbucks = Math.max(0, Math.trunc(Number(entry.finalPrice ?? entry.regularPrice ?? 800)));
      const apiFallback =
        first.images?.icon ||
        first.images?.featured ||
        first.images?.smallIcon ||
        FORTNITE_PNGS.vbucks;
      // Always prefer Fortnite.gg numeric PNG over anything else
      const iconUrl = resolveCosmeticPngUrl(templateId, first.name, apiFallback);

      const sectionLabel = entry.layout?.name?.trim();
      const desc = entry.bundle?.name
        ? `${entry.bundle.name} (${items.length} items)`
        : sectionLabel
          ? `Live Shop • ${sectionLabel}`
          : (first.description || 'Live daily Item Shop item.');

      offers.push({
        title: entry.bundle?.name || first.name,
        description: desc.slice(0, 140),
        section: mapSection(entry, category),
        templateId,
        category,
        rarity,
        priceVbucks: priceVbucks || 500,
        iconUrl,
      });
    }

    if (offers.length < 4) return null;
    const date = (json.data?.date || new Date().toISOString()).slice(0, 10);
    liveShopCache = { date, fetchedAt: Date.now(), offers };
    return { date, offers };
  } catch (err) {
    console.warn('Live shop fetch failed, using curated pool:', err instanceof Error ? err.message : err);
    return null;
  }
}

function hashRank(seed: string, key: string): number {
  let h = 0x811c9dc5;
  const s = `${seed}:${key}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * Rotates the Item Shop using today's live Fortnite shop (with Fortnite.gg PNG icons).
 * Each call advances the persisted rotation counter so repeated rotations cycle cleanly
 * across the full live shop catalog without repeating the same 8 items.
 * Falls back cleanly to the expanded 24-item verified curated pool if offline.
 */
export async function rotateVaultShopLive(
  actor = 'Web Portal',
  options?: { forceRefresh?: boolean; pageSize?: number },
): Promise<PortalVaultState> {
  const current = getVault();
  const nextCounter = (current.shopRotationCounter ?? 0) + 1;
  const pageSize = Math.max(8, Math.min(16, options?.pageSize ?? 12));
  const live = await fetchLiveShopPool(Boolean(options?.forceRefresh));

  if (!live || live.offers.length < 4) {
    return rotateVaultShop(actor);
  }

  // Shuffle deterministically by UTC date so paging by nextCounter shows fresh non-overlapping slices.
  const ordered = [...live.offers].sort(
    (a, b) => hashRank(live.date, a.templateId) - hashRank(live.date, b.templateId),
  );
  const start = ((nextCounter - 1) * pageSize) % ordered.length;
  const picked: ShopCatalogOffer[] = [];
  for (let i = 0; i < ordered.length && picked.length < pageSize; i++) {
    const item = ordered[(start + i) % ordered.length];
    picked.push({
      ...item,
      offerId: `live_${live.date.replace(/-/g, '')}_${nextCounter}_${picked.length}`,
    });
  }

  return setVaultShopRotation(
    {
      shopRotationId: `live_${live.date.replace(/-/g, '')}_r${nextCounter}`,
      shopRotatedAt: new Date().toISOString(),
      shopRotationCounter: nextCounter,
      shopSource: 'live',
      shopOffers: picked,
    },
    actor,
  );
}
