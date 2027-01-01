export const RELEASE_VERSION = 'V4.0.0';
export const RELEASE_BUILD_DATE = '2027.01.00';

export const ONLINE_SITE_URL = 'https://sssssssfhhtgrfeg.github.io/Project-Rv1-1.0/';
export const MULTIPLAYER_SITE_URL = 'https://sssssssfhhtgrfeg.github.io/Project-Rv1-1.0/multiplayer/';
export const OFFLINE_SITE_URL = 'https://sssssssfhhtgrfeg.github.io/Project-Rv1-1.0/offline/';
export const GITHUB_REPO_URL = 'https://github.com/sssssssfhhtgrfeg/Project-Rv1-1.0';

export interface ProjectSiteLink {
  id: 'online_site' | 'offline_site' | 'github_repo';
  shortLabel: string;
  label: string;
  description: string;
  url: string;
  relativeHref?: string;
  external: boolean;
}

export interface ReleaseHighlight {
  id: string;
  kicker: string;
  title: string;
  summary: string;
}

export const PROJECT_SITES: ProjectSiteLink[] = [
  {
    id: 'online_site',
    shortLabel: 'Multiplayer',
    label: 'Multiplayer Site (Private LAN)',
    description: 'Online players hub: host or join a private LAN session, session builder, ports, console LAN bridge, lobby bots and Discord (statically hosted — game traffic connects to your host PC on :3551/:3552).',
    url: ONLINE_SITE_URL,
    relativeHref: './multiplayer/',
    external: false,
  },
  {
    id: 'offline_site',
    shortLabel: 'Offline',
    label: 'Offline Site (Single-Player)',
    description: 'Offline players hub: solo play on 127.0.0.1, offline_vault.redb, setup builder, platform guides, lobby bots and console commands — zero server needed.',
    url: OFFLINE_SITE_URL,
    relativeHref: './offline/',
    external: false,
  },
  {
    id: 'github_repo',
    shortLabel: 'GitHub',
    label: 'GitHub Repository & Releases',
    description: 'Source code, CI builds, SHA256SUMS.txt manifests, and platform installers.',
    url: GITHUB_REPO_URL,
    external: true,
  },
];

export const RELEASE_HIGHLIGHTS: ReleaseHighlight[] = [
  {
    id: 'v44-parity',
    kicker: 'v44.10 · Live News · Playlists · Mode Follow',
    title: '1:1 v44.10 Live Parity',
    summary:
      'Live v44.10 news feed and playlists in content pages, the in-game mode follows the selected playlist, and the gameserver follows live playlist changes. The Creative 1.0 stack stays intact.',
  },
  {
    id: 'banners-infinite',
    kicker: 'Locker · Banner Catalog · Infinite Royale',
    title: 'Banner Support & Infinite Royale Handoff',
    summary:
      'Official banner catalog (1043 icons, 44 colors) with validation in the locker, portal sync and gameserver. Every Battle Royale win levels up Infinite Royale through an HMAC-signed backend handoff.',
  },
  {
    id: 'stw-survivors-cleanup',
    kicker: 'Save the World · Backend Sweep · Green CI',
    title: 'STW Survivors & Loot, Clean Vault, Green CI',
    summary:
      'Rescue survivors and collect loot in Save the World missions with BluGlo and XP rewards. Unlock All + STW stays the only unlock mode, the legacy projectr_vault.redb is removed, and offline data is bundled for CI.',
  },
];

export function resolveSiteHref(site: ProjectSiteLink): string {
  if (!site.external && site.relativeHref) {
    return site.relativeHref;
  }
  return site.url;
}

export function isLocalEndpoint(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.protocol === 'file:';
  } catch {
    return false;
  }
}

export function getDisplayHost(url: string): string {
  try {
    const parsed = new URL(url);
    const pathPart = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname.replace(/\/$/, '') : '';
    const hostPart = parsed.port ? `${parsed.hostname}:${parsed.port}` : parsed.hostname;
    return `${hostPart}${pathPart}`;
  } catch {
    return url;
  }
}
