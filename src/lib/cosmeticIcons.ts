/**
 * Browser-safe cosmetic PNG resolver for presets and icons.
 * Uses official verified Fortnite.gg items icons.
 */
export function getPresetCharacterIcon(characterId: string): string {
  const clean = characterId.toLowerCase();
  if (clean.includes('cid_017')) return 'https://fortnite.gg/img/items/910/icon.png'; // Aerial Assault Trooper
  if (clean.includes('cid_175') || clean.includes('celestial')) return 'https://fortnite.gg/img/items/752/icon.png'; // Galaxy
  if (clean.includes('cid_028')) return 'https://fortnite.gg/img/items/899/icon.png'; // Renegade Raider
  if (clean.includes('cid_138') || clean.includes('founder') || clean.includes('cid_096')) return 'https://fortnite.gg/img/items/831/icon.png'; // Rose Team Leader
  if (clean.includes('cid_035') || clean.includes('medieval')) return 'https://fortnite.gg/img/items/892/icon.png'; // Black Knight
  if (clean.includes('cid_694') || clean.includes('catburglar')) return 'https://fortnite.gg/img/items/261/icon.png'; // Midas
  return 'https://fortnite.gg/img/items/910/icon.png';
}
