export const RELEASE_VERSION = 'V3.0.0';
export const RELEASE_BUILD_DATE = '2026.03.00';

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
    id: 'creative-v1',
    kicker: 'v7.00 – v44.10+ · Self-Hosted',
    title: 'Creative 1.0 Hub, Phone & 25 Devices',
    summary:
      'Hub activation with 16 player portals, Creative Phone (WID_CreativeTool), Flight & Phase, Prefab/Gallery spawning, AFortMinigame Start/End/Reset loop, and dual Channels (1–300) + Direct Event Binding.',
  },
  {
    id: 'scanner-persistence',
    kicker: 'Launcher · Backporter · redb 2.1',
    title: 'Pak/Utoc Scanner & 12-Digit Island Codes',
    summary:
      'Build-aware .pak/.utoc Creative asset scanner across Launcher and Backporter, XXXX-XXXX-XXXX island publishing, and isolated offline_vault.redb / online_vault.redb schema v3 saves.',
  },
  {
    id: 'updater-ai-voice',
    kicker: 'Updater · Merged C++20 AI · Voice Relay',
    title: 'Verified Updates, Merged BT AI & Squad Voice',
    summary:
      'Opt-in Check for Updates with SHA256SUMS.txt verification; launching Fortnite merges our C++20 BT AI with Epic native .uasset controllers and NavMesh; and zero-dependency /ws/voice squad audio.',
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
