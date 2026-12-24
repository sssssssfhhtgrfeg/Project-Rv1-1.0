export const RELEASE_VERSION = 'V.01.20';
export const RELEASE_BUILD_DATE = '2026.01.20';

export interface ProjectSiteLink {
  id: 'shared_portal' | 'dev_portal' | 'local_portal' | 'github_repo';
  shortLabel: string;
  label: string;
  description: string;
  url: string;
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
    id: 'shared_portal',
    shortLabel: 'Shared Site',
    label: 'Online Multiplayer Portal',
    description: 'Hosted online portal for squad parties, LAN rooms, online_vault.redb sync, and Discord OAuth.',
    url: 'https://ais-pre-qny4v62g3xo37anylnsgqy-447113671978.us-west2.run.app',
    external: true,
  },
  {
    id: 'dev_portal',
    shortLabel: 'Dev Preview',
    label: 'Development Preview',
    description: 'Live development preview build of upcoming Project R web portal features.',
    url: 'https://ais-dev-qny4v62g3xo37anylnsgqy-447113671978.us-west2.run.app',
    external: true,
  },
  {
    id: 'local_portal',
    shortLabel: 'Local :3000',
    label: 'Offline Single-Player Portal',
    description: 'Self-hosted local portal on 127.0.0.1:3000 (Backend :3551, XMPP :3552, Match/Creative :7777).',
    url: 'http://127.0.0.1:3000',
    external: true,
  },
  {
    id: 'github_repo',
    shortLabel: 'GitHub',
    label: 'GitHub Repository & Releases',
    description: 'Source code, CI builds, SHA256SUMS.txt manifests, and platform installers.',
    url: 'https://github.com/sssssssfhhtgrfeg/Project-RV1',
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

export function isLocalEndpoint(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
  } catch {
    return false;
  }
}

export function getDisplayHost(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.port ? `${parsed.hostname}:${parsed.port}` : parsed.hostname;
  } catch {
    return url;
  }
}
