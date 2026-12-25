export function canonicalizeTemplateId(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.includes(':')) return trimmed;
  const upper = trimmed.toUpperCase();
  if (upper.startsWith('CID_')) return `AthenaCharacter:${trimmed}`;
  if (upper.startsWith('BID_')) return `AthenaBackpack:${trimmed}`;
  if (upper.startsWith('PICKAXE_')) return `AthenaPickaxe:${trimmed}`;
  if (upper.startsWith('GLIDER_')) return `AthenaGlider:${trimmed}`;
  if (upper.startsWith('EID_')) return `AthenaDance:${trimmed}`;
  if (upper.startsWith('WRAP_')) return `AthenaItemWrap:${trimmed}`;
  if (upper.startsWith('SHOES_')) return `CosmeticShoes:${trimmed}`;
  if (upper.startsWith('CARBODY_')) return `VehicleCosmetics_Body:${trimmed}`;
  if (upper.startsWith('WHEEL_')) return `VehicleCosmetics_Wheel:${trimmed}`;
  if (upper.startsWith('SPARKS_')) return `SparksGuitar:${trimmed}`;
  if (upper.startsWith('JAMTRACK_')) return `SparksSong:${trimmed}`;
  return trimmed;
}

export function bareTemplateId(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  const idx = trimmed.indexOf(':');
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
}

export function isTemplateIdMatch(a: string, b: string): boolean {
  const left = a.trim().toLowerCase();
  const right = b.trim().toLowerCase();
  if (!left || !right) return false;
  if (left === right) return true;
  if (canonicalizeTemplateId(left).toLowerCase() === canonicalizeTemplateId(right).toLowerCase()) {
    return true;
  }
  if (!left.includes(':') || !right.includes(':')) {
    return bareTemplateId(left) === bareTemplateId(right);
  }
  return false;
}

export function isCosmeticOwned(
  ownedTemplateIds: readonly string[],
  templateId: string,
  unlockAllActive = false,
): boolean {
  const clean = templateId.trim();
  if (!clean) return false;
  if (unlockAllActive) return true;
  return ownedTemplateIds.some((owned) => isTemplateIdMatch(owned, clean));
}
