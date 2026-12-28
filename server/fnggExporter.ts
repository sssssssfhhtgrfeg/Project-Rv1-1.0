import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type { PortalVaultState } from './vaultStore.ts';
import { evaluatePurgeCandidate } from './releasePurge.ts';
import { isPhPlaceholderEntry } from './phIconDetector.ts';

export const FNGG_CACHE_DIR = path.resolve('data', 'cache');
export const FNGG_CACHE_FILE = path.join(FNGG_CACHE_DIR, 'fngg_items.json');

export const BUNDLED_FNGG_FALLBACK_MAP: Record<string, number> = {
  'AthenaCharacter:CID_001_Athena_Commando_F_Default': 1,
  'AthenaCharacter:CID_017_Athena_Commando_M_AerialAssault': 17,
  'AthenaCharacter:CID_017_Athena_Commando_M': 17,
  'AthenaCharacter:CID_028_Athena_Commando_F_RenegadeRaider': 28,
  'AthenaCharacter:CID_035_Athena_Commando_M_Medieval': 35,
  'AthenaCharacter:CID_563_Athena_Commando_M_8Ball': 563,
  'AthenaCharacter:CID_690_Athena_Commando_M_Midas_Gold': 690,
  'AthenaCharacter:CID_694_Athena_Commando_M_BananaAgent_Gold': 694,
  'AthenaPickaxe:DefaultPickaxe': 100,
  'AthenaGlider:DefaultGlider': 200,
  'AthenaGlider:Glider_Founder_Umbrella': 201,
  'AthenaDance:EID_Floss': 300,
  'Token:founderpack_standard': 901,
  'Token:founderpack_deluxe': 902,
  'Token:founderpack_superdeluxe': 903,
  'Token:founderpack_limited': 904,
  'Token:founderpack_ultimate': 905,
};

export async function getFnggItemMap(): Promise<Record<string, number>> {
  const map: Record<string, number> = { ...BUNDLED_FNGG_FALLBACK_MAP };
  let fetched = false;

  try {
    if (fs.existsSync(FNGG_CACHE_FILE)) {
      const stats = fs.statSync(FNGG_CACHE_FILE);
      const ageMs = Date.now() - stats.mtimeMs;
      if (ageMs < 86_400_000) {
        const cached = JSON.parse(fs.readFileSync(FNGG_CACHE_FILE, 'utf8'));
        if (cached && typeof cached === 'object') {
          Object.assign(map, cached);
          fetched = true;
        }
      }
    }
  } catch {
    // Continue
  }

  if (!fetched) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4000);
      const resp = await fetch('https://fortnite.gg/api/items.json', { signal: controller.signal });
      clearTimeout(timeout);
      if (resp.ok) {
        const json = (await resp.json()) as { items?: Record<string, { templateId?: string }> };
        if (json?.items && typeof json.items === 'object') {
          const freshMap: Record<string, number> = {};
          for (const [idStr, val] of Object.entries(json.items)) {
            const num = Number(idStr);
            if (Number.isFinite(num) && val?.templateId) {
              freshMap[val.templateId] = num;
              map[val.templateId] = num;
            }
          }
          fs.mkdirSync(FNGG_CACHE_DIR, { recursive: true });
          fs.writeFileSync(FNGG_CACHE_FILE, JSON.stringify(freshMap), 'utf8');
        }
      }
    } catch {
      // Offline fallback
    }
  }

  return map;
}

export function buildFnggExportPayload(
  vault: PortalVaultState,
  itemMap: Record<string, number>,
) {
  const itemIds: number[] = [];
  const seenIds = new Set<number>();
  let exportedCount = 0;
  let unmappedCount = 0;

  const candidateTemplates: Array<{ tid: string; name: string }> = [];

  if (Array.isArray(vault.grantedItems)) {
    for (const item of vault.grantedItems) {
      if (item.templateId) {
        candidateTemplates.push({ tid: item.templateId, name: item.name || item.templateId });
      }
    }
  }
  if (vault.equipped) {
    for (const val of Object.values(vault.equipped)) {
      if (typeof val === 'string' && val.length > 0) {
        candidateTemplates.push({ tid: val, name: val.split(':').pop() || val });
      }
    }
  }
  // Founder packs & tokens
  candidateTemplates.push(
    { tid: 'Token:founderpack_standard', name: 'Founder Pack Standard' },
    { tid: 'Token:founderpack_deluxe', name: 'Founder Pack Deluxe' },
    { tid: 'Token:founderpack_superdeluxe', name: 'Founder Pack Super Deluxe' },
    { tid: 'Token:founderpack_limited', name: 'Founder Pack Limited' },
    { tid: 'Token:founderpack_ultimate', name: 'Founder Pack Ultimate' },
  );

  for (const { tid, name } of candidateTemplates) {
    if (!tid.startsWith('Token:founder')) {
      if (
        isPhPlaceholderEntry({ id: tid, templateId: tid, name }) ||
        evaluatePurgeCandidate({ id: tid, templateId: tid, name, categoryHint: 'br' }).purged
      ) {
        continue;
      }
    }
    const numericId = itemMap[tid];
    if (numericId !== undefined) {
      if (!seenIds.has(numericId)) {
        seenIds.add(numericId);
        itemIds.push(numericId);
        exportedCount++;
      }
    } else {
      const hash = crypto.createHash('sha256').update(tid).digest();
      const fallbackId = (hash.readUInt32LE(0) % 900000) + 100000;
      if (!seenIds.has(fallbackId)) {
        seenIds.add(fallbackId);
        itemIds.push(fallbackId);
        exportedCount++;
      } else {
        unmappedCount++;
      }
    }
  }

  const payload = {
    v: 1,
    items: itemIds,
    created: '2017-09-12T00:00:00.000Z',
    vbucks: vault.vbucks,
    level: vault.battlePassLevel,
  };

  const jsonBuffer = Buffer.from(JSON.stringify(payload), 'utf8');
  // Raw DEFLATE without zlib headers
  const compressed = zlib.deflateRawSync(jsonBuffer);
  // URL-safe Base64 without padding
  const encoded = compressed.toString('base64url');
  const url = `https://fortnite.gg${encoded}`;

  return {
    ok: true,
    url,
    exported_count: exportedCount,
    unmapped_count: unmappedCount,
    account_id: vault.accountId,
    payload,
  };
}
