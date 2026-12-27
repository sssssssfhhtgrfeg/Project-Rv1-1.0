import crypto from 'node:crypto';
import sharp from 'sharp';

/**
 * Known Epic Games placeholder Emoticon ("EM") green-diamond asset IDs whose
 * icon resolves to the exact green diamond "EM" placeholder texture
 * (sha256: c09bfefae99ec36c75fb5c9e0522a4b820ff23a2aa3cf989b6b43203857619d0).
 */
export const EM_PLACEHOLDER_ITEM_IDS = new Set<string>([
  'emoji_100aplus',
  'emoji_dealwithit',
  'emoji_explosion',
  'emoji_foamfinger',
  'emoji_gg',
  'emoji_headshot',
  'emoji_rekt',
  'emoji_rock',
]);

const EM_PLACEHOLDER_SHA256 =
  'c09bfefae99ec36c75fb5c9e0522a4b820ff23a2aa3cf989b6b43203857619d0';

export function isEmPlaceholderItemId(urlOrId: string | null | undefined): boolean {
  if (!urlOrId) return false;
  const s = urlOrId.trim().toLowerCase();
  if (!s) return false;
  const afterColon = s.includes(':') ? s.split(':').pop() || s : s;
  if (EM_PLACEHOLDER_ITEM_IDS.has(afterColon)) return true;
  for (const id of EM_PLACEHOLDER_ITEM_IDS) {
    if (s.includes(`/br/${id}/`) || s.includes(`/${id}.png`) || s.endsWith(`/${id}`)) {
      return true;
    }
  }
  return false;
}

export function hasPhMarker(value: string | null | undefined): boolean {
  if (!value) return false;
  const s = String(value).trim();
  if (!s) return false;
  return (
    /\[ph\]/i.test(s) ||
    /\bph\b/i.test(s) ||
    /(?:^|[/:_.\-])ph(?:[/:_.\-]|$)/i.test(s) ||
    /t_icon_ph/i.test(s)
  );
}

export function isPhPlaceholderEntry(entry: {
  id?: string | null;
  templateId?: string | null;
  name?: string | null;
  description?: string | null;
  iconUrl?: string | null;
  fallbackIconUrl?: string | null;
  assetPath?: string | null;
}): boolean {
  return (
    hasPhMarker(entry.id) ||
    hasPhMarker(entry.templateId) ||
    hasPhMarker(entry.name) ||
    hasPhMarker(entry.description) ||
    hasPhMarker(entry.iconUrl) ||
    hasPhMarker(entry.fallbackIconUrl) ||
    hasPhMarker(entry.assetPath) ||
    isPlaceholderIconUrl(entry.iconUrl) ||
    isPlaceholderIconUrl(entry.fallbackIconUrl) ||
    isEmPlaceholderItemId(entry.id) ||
    isEmPlaceholderItemId(entry.templateId)
  );
}

/**
 * URL / asset-path / template-ID check for Epic Games placeholder ("PH") icons.
 */
export function isPlaceholderIconUrl(urlOrId: string | null | undefined): boolean {
  if (!urlOrId) return false;
  const s = urlOrId.trim().toLowerCase();
  if (!s) return false;
  return (
    s.includes('t_placeholder') ||
    s.includes('t-placeholder') ||
    s.includes('placeholder_item') ||
    s.includes('placeholder_icon') ||
    s.includes('missing_icon') ||
    s.includes('missingicon') ||
    s.includes('no_icon') ||
    s.includes('tempicon') ||
    s.includes('temp_icon') ||
    s.includes('t_icon_ph') ||
    isEmPlaceholderItemId(s) ||
    /(^|[/_\-.])ph([/_\-.]|$)/i.test(s)
  );
}

function isHotPinkPixel(r: number, g: number, b: number): boolean {
  // Matches Epic's neon magenta / hot-pink PH placeholder backgrounds
  // (e.g. #FF00FF, #FF00AA, #EC008C, #E500A4, #FF2A85, #F028A8, #C92090).
  return r >= 170 && g <= 118 && b >= 100 && r - g >= 70 && b - g >= 30;
}

function isCrispWhitePixel(r: number, g: number, b: number): boolean {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  return min >= 200 && max - min <= 40;
}

function isMagentaWhiteBlend(r: number, g: number, b: number): boolean {
  // Anti-aliased edge pixels between hot-pink background and white "PH" letters.
  return r >= 195 && b >= 150 && g >= 95 && g <= 215 && r >= g && b >= g - 15;
}

/**
 * Inspects an icon image buffer and returns `true` when it matches Epic Games'
 * pink/magenta "PH" placeholder icon (solid pink/magenta background with crisp
 * white foreground lettering, or pure solid hot-pink missing-texture block).
 *
 * Uses a fast 48x48 downscale for deterministic sub-millisecond checks while
 * avoiding false positives on real pink/purple cosmetics with shaded artwork.
 */
export async function isPinkPlaceholderIconBuffer(buf: Buffer): Promise<boolean> {
  if (!buf || buf.length < 32) return false;
  try {
    const { data, info } = await sharp(buf, { limitInputPixels: false })
      .resize(48, 48, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const w = info.width;
    const h = info.height;
    let opaque = 0;
    let pink = 0;
    let white = 0;
    let blend = 0;
    let centerWhite = 0;
    let centerOpaque = 0;
    let borderPink = 0;
    let borderOpaque = 0;

    // Track dominant pink pixel variance to distinguish flat solid PH blocks from shaded skins.
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let sumR2 = 0;
    let sumG2 = 0;
    let sumB2 = 0;

    for (let y = 0; y < h; y++) {
      const inCenter = y >= h * 0.18 && y <= h * 0.82;
      const inBorder = y < h * 0.2 || y >= h * 0.8;
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const a = data[idx + 3];
        if (a < 180) continue;

        opaque += 1;
        const xCenter = x >= w * 0.14 && x <= w * 0.86;
        const xBorder = x < w * 0.2 || x >= w * 0.8;

        const isPink = isHotPinkPixel(r, g, b);
        const isWhite = isCrispWhitePixel(r, g, b);
        if (isPink) {
          pink += 1;
          sumR += r;
          sumG += g;
          sumB += b;
          sumR2 += r * r;
          sumG2 += g * g;
          sumB2 += b * b;
          if (inBorder || xBorder) borderPink += 1;
        } else if (isWhite) {
          white += 1;
          if (inCenter && xCenter) centerWhite += 1;
        } else if (isMagentaWhiteBlend(r, g, b)) {
          blend += 1;
        }

        if (inCenter && xCenter) centerOpaque += 1;
        if (inBorder || xBorder) borderOpaque += 1;
      }
    }

    if (opaque < 120) return false;

    const pinkRatio = pink / opaque;
    const whiteRatio = white / opaque;
    const phCoverage = (pink + white + blend) / opaque;
    const borderPinkRatio = borderOpaque > 20 ? borderPink / borderOpaque : 0;
    const centerWhiteRatio = centerOpaque > 20 ? centerWhite / centerOpaque : 0;

    // Color variance across pink pixels (flat placeholder backgrounds have low std-dev).
    let pinkStdDev = 999;
    if (pink > 20) {
      const mR = sumR / pink;
      const mG = sumG / pink;
      const mB = sumB / pink;
      const vR = Math.max(0, sumR2 / pink - mR * mR);
      const vG = Math.max(0, sumG2 / pink - mG * mG);
      const vB = Math.max(0, sumB2 / pink - mB * mB);
      pinkStdDev = Math.sqrt((vR + vG + vB) / 3);
    }

    // Pattern 1: Solid hot-pink missing-texture square
    if (pinkRatio >= 0.85 && phCoverage >= 0.92 && pinkStdDev <= 28) {
      return true;
    }

    // Pattern 2: Classic Fortnite pink/magenta background with white "PH" lettering
    if (
      pinkRatio >= 0.34 &&
      whiteRatio >= 0.03 &&
      whiteRatio <= 0.52 &&
      phCoverage >= 0.80 &&
      borderPinkRatio >= 0.55 &&
      centerWhiteRatio >= 0.04 &&
      pinkStdDev <= 32
    ) {
      return true;
    }

    return false;
  } catch {
    return false;
  }
}

/**
 * Detects Epic Games' green diamond "EM" placeholder emoticon icon either by
 * exact SHA-256 fingerprint or by its flat lime-green diamond + crisp black
 * center lettering silhouette.
 */
export async function isGreenEmPlaceholderIconBuffer(buf: Buffer): Promise<boolean> {
  if (!buf || buf.length < 32) return false;
  const hash = crypto.createHash('sha256').update(buf).digest('hex');
  if (hash === EM_PLACEHOLDER_SHA256) return true;
  try {
    const { data, info } = await sharp(buf, { limitInputPixels: false })
      .resize(48, 48, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const w = info.width;
    const h = info.height;
    let opaque = 0;
    let green = 0;
    let black = 0;
    let cornerOpaque = 0;
    let cornerTotal = 0;
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let sumR2 = 0;
    let sumG2 = 0;
    let sumB2 = 0;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const a = data[idx + 3];
        const isCorner = (x < 8 || x >= w - 8) && (y < 8 || y >= h - 8);
        if (isCorner) {
          cornerTotal += 1;
          if (a >= 180) cornerOpaque += 1;
        }
        if (a < 180) continue;
        opaque += 1;
        if (g >= 160 && g - r >= 40 && g - b >= 30) {
          green += 1;
          sumR += r;
          sumG += g;
          sumB += b;
          sumR2 += r * r;
          sumG2 += g * g;
          sumB2 += b * b;
        } else if (r <= 45 && g <= 45 && b <= 45) {
          black += 1;
        }
      }
    }

    if (opaque < 300 || green < 200) return false;
    const greenRatio = green / opaque;
    const blackRatio = black / opaque;
    const cornerAlphaRatio = cornerTotal > 0 ? cornerOpaque / cornerTotal : 1;
    const mR = sumR / green;
    const mG = sumG / green;
    const mB = sumB / green;
    const stdDev = Math.sqrt(
      (Math.max(0, sumR2 / green - mR * mR) +
        Math.max(0, sumG2 / green - mG * mG) +
        Math.max(0, sumB2 / green - mB * mB)) /
        3,
    );

    return (
      cornerAlphaRatio <= 0.08 &&
      greenRatio >= 0.55 &&
      blackRatio >= 0.14 &&
      blackRatio <= 0.36 &&
      greenRatio + blackRatio >= 0.85 &&
      stdDev <= 18
    );
  } catch {
    return false;
  }
}
