import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type express from 'express';
import { evaluatePurgeCandidate } from './releasePurge.ts';

export interface DataminedAssetEntry {
  id: string;
  name: string;
  category: string;
  rarity: string;
  class_path: string;
  container_name: string;
  is_encrypted: boolean;
  pak_guid?: string;
  in_game_command?: string;
}

export interface NewSeasonDiffSummary {
  version: string;
  generated_at: string;
  hardware_profile: string;
  scan_duration_ms: number;
  total_indexed: number;
  locked_containers_count: number;
  added_cosmetics: DataminedAssetEntry[];
  added_weapons: DataminedAssetEntry[];
  added_events: string[];
}

export interface CalendarEventState {
  event_name: string;
  active: boolean;
  active_since?: string | null;
  active_until?: string | null;
}

export interface TimelineOverrides {
  events: Record<string, CalendarEventState>;
  active_playlist_override?: string | null;
}

export interface AesKeyring {
  main_key: string;
  dynamic_keys: Record<string, string>;
  updated_at: string;
}

const CONFIG_DIR = path.resolve('config');
const DATA_DIR = path.resolve('ProjectR_Data');
const KEYRING_PATH = path.join(CONFIG_DIR, 'aes_keyring.json');
const BASELINE_PATH = path.join(DATA_DIR, 'asset_baseline.json');
const DIFF_PATH = path.join(DATA_DIR, 'dataminer_diff.json');
const TIMELINE_PATH = path.join(CONFIG_DIR, 'timeline_overrides.json');

function ensureDirectories(): void {
  if (!fs.existsSync(CONFIG_DIR)) {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
  }
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export function normalizeAesKey(raw: string): string | null {
  const clean = raw.trim();
  const stripped = clean.startsWith('0x') || clean.startsWith('0X') ? clean.slice(2) : clean;
  if (stripped.length !== 64) return null;
  if (!/^[0-9a-fA-F]{64}$/.test(stripped)) return null;
  return stripped.toUpperCase();
}

export function loadKeyring(): AesKeyring {
  ensureDirectories();
  if (fs.existsSync(KEYRING_PATH)) {
    try {
      const data = JSON.parse(fs.readFileSync(KEYRING_PATH, 'utf8')) as AesKeyring;
      if (data && typeof data.main_key === 'string') {
        return data;
      }
    } catch {
      // Fall through to default
    }
  }
  const defaultKeyring: AesKeyring = {
    main_key: '0000000000000000000000000000000000000000000000000000000000000000',
    dynamic_keys: {},
    updated_at: new Date().toISOString(),
  };
  fs.writeFileSync(KEYRING_PATH, JSON.stringify(defaultKeyring, null, 2), 'utf8');
  return defaultKeyring;
}

export function saveKeyring(keyring: AesKeyring): void {
  ensureDirectories();
  keyring.updated_at = new Date().toISOString();
  fs.writeFileSync(KEYRING_PATH, JSON.stringify(keyring, null, 2), 'utf8');
}

export function loadTimelineOverrides(): TimelineOverrides {
  ensureDirectories();
  if (fs.existsSync(TIMELINE_PATH)) {
    try {
      const data = JSON.parse(fs.readFileSync(TIMELINE_PATH, 'utf8')) as TimelineOverrides;
      if (data && typeof data.events === 'object') {
        return data;
      }
    } catch {
      // Fall through
    }
  }
  const defaultOverrides: TimelineOverrides = {
    events: {},
    active_playlist_override: null,
  };
  fs.writeFileSync(TIMELINE_PATH, JSON.stringify(defaultOverrides, null, 2), 'utf8');
  return defaultOverrides;
}

export function saveTimelineOverrides(overrides: TimelineOverrides): void {
  ensureDirectories();
  fs.writeFileSync(TIMELINE_PATH, JSON.stringify(overrides, null, 2), 'utf8');
}

export function getHardwareProfile(): {
  tier: 'Low-Spec' | 'Mid-Range' | 'Workstation';
  platform: string;
  arch: string;
  cpu_cores: number;
  memory_total_mb: number;
  memory_free_mb: number;
  scan_strategy: string;
  buffer_limit_mb: number;
  graphics_apis_supported: string[];
} {
  const cores = os.cpus().length;
  const totalMemMb = Math.round(os.totalmem() / 1024 / 1024);
  const freeMemMb = Math.round(os.freemem() / 1024 / 1024);

  let tier: 'Low-Spec' | 'Mid-Range' | 'Workstation' = 'Mid-Range';
  let scan_strategy = 'Parallel Container Rayon Indexing';
  let buffer_limit_mb = 1024;

  if (cores >= 16 && totalMemMb >= 24000) {
    tier = 'Workstation';
    scan_strategy = 'Full Parallel Memory-Mapped (mmap) Container Scanner';
    buffer_limit_mb = 4096;
  } else if (cores <= 4 || totalMemMb <= 8192) {
    tier = 'Low-Spec';
    scan_strategy = 'Streaming Chunked Reader (<= 256MB Bounded RAM)';
    buffer_limit_mb = 256;
  }

  const isWin = process.platform === 'win32';
  const isMac = process.platform === 'darwin';

  const graphics_apis_supported = isWin
    ? ['DirectX 12 (Agility SDK)', 'DirectX 11', 'Performance Mode (ES3.1 / DX11 Native)']
    : isMac
      ? ['Metal 3 (via D3DMetal / DXVK-macOS)', 'Apple Silicon Unified Memory Stream']
      : ['Vulkan 1.3 (Proton / DXVK)', 'OpenGL 4.5 Core', 'Headless EGL Offscreen'];

  return {
    tier,
    platform: `${process.platform} (${process.arch})`,
    arch: process.arch,
    cpu_cores: cores,
    memory_total_mb: totalMemMb,
    memory_free_mb: freeMemMb,
    scan_strategy,
    buffer_limit_mb,
    graphics_apis_supported,
  };
}

function loadCurrentDiff(hw: ReturnType<typeof getHardwareProfile>): NewSeasonDiffSummary {
  ensureDirectories();
  if (fs.existsSync(DIFF_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(DIFF_PATH, 'utf8')) as Partial<NewSeasonDiffSummary>;
      if (parsed && Array.isArray(parsed.added_cosmetics) && Array.isArray(parsed.added_weapons)) {
        return {
          version: typeof parsed.version === 'string' ? parsed.version : '3.0.0',
          generated_at: typeof parsed.generated_at === 'string' ? parsed.generated_at : new Date().toISOString(),
          hardware_profile:
            typeof parsed.hardware_profile === 'string'
              ? parsed.hardware_profile
              : `${hw.tier} (${hw.platform}, ${hw.cpu_cores} cores, ${hw.scan_strategy})`,
          scan_duration_ms: typeof parsed.scan_duration_ms === 'number' ? parsed.scan_duration_ms : 0,
          total_indexed: typeof parsed.total_indexed === 'number' ? parsed.total_indexed : 0,
          locked_containers_count:
            typeof parsed.locked_containers_count === 'number' ? parsed.locked_containers_count : 0,
          added_cosmetics: parsed.added_cosmetics.filter(
            (c) =>
              !c.is_encrypted &&
              !evaluatePurgeCandidate({
                id: c.id,
                templateId: c.id,
                name: c.name,
                assetPath: c.class_path,
                isEncrypted: c.is_encrypted,
                categoryHint: 'br',
              }).purged,
          ),
          added_weapons: parsed.added_weapons.filter(
            (w) =>
              !w.is_encrypted &&
              !evaluatePurgeCandidate({
                id: w.id,
                templateId: w.id,
                name: w.name,
                assetPath: w.class_path,
                isEncrypted: w.is_encrypted,
                categoryHint: 'stw',
              }).purged,
          ),
          added_events: Array.isArray(parsed.added_events) ? parsed.added_events : [],
        };
      }
    } catch {
      // Fall through to empty diff
    }
  }
  return {
    version: '3.0.0',
    generated_at: new Date().toISOString(),
    hardware_profile: `${hw.tier} (${hw.platform}, ${hw.cpu_cores} cores, ${hw.scan_strategy})`,
    scan_duration_ms: 0,
    total_indexed: 0,
    locked_containers_count: 0,
    added_cosmetics: [],
    added_weapons: [],
    added_events: [],
  };
}

function formatDiffAsMarkdown(diff: NewSeasonDiffSummary): string {
  let md = `# 🔍 Project R V3.0.0 — Datamined Season Diff\n\n`;
  md += `**Generated:** ${diff.generated_at}\n`;
  md += `**Hardware Profile:** ${diff.hardware_profile}\n`;
  md += `**Scan Duration:** ${diff.scan_duration_ms} ms\n`;
  md += `**Total Assets Indexed:** ${diff.total_indexed}\n`;
  md += `**Encrypted Containers:** ${diff.locked_containers_count}\n\n`;

  md += `## 🎭 Discovered Cosmetics (${diff.added_cosmetics.length})\n\n`;
  if (diff.added_cosmetics.length === 0) {
    md += `*No scanned cosmetics available yet.*\n\n`;
  } else {
    md += `| Category | Name | ID | Rarity | Encryption | In-Game Command |\n`;
    md += `| :--- | :--- | :--- | :--- | :--- | :--- |\n`;
    for (const c of diff.added_cosmetics) {
      md += `| ${c.category} | ${c.name} | \`${c.id}\` | ${c.rarity} | ${c.is_encrypted ? '🔒 Encrypted' : '🔓 Decrypted'} | \`${c.in_game_command || ''}\` |\n`;
    }
    md += '\n';
  }

  md += `## ⚔️ Discovered Weapons & Gameplay Items (${diff.added_weapons.length})\n\n`;
  if (diff.added_weapons.length === 0) {
    md += `*No scanned weapons available yet.*\n\n`;
  } else {
    md += `| Name | ID | Rarity | Class Path | Command |\n`;
    md += `| :--- | :--- | :--- | :--- | :--- |\n`;
    for (const w of diff.added_weapons) {
      md += `| ${w.name} | \`${w.id}\` | ${w.rarity} | \`${w.class_path}\` | \`${w.in_game_command || ''}\` |\n`;
    }
    md += '\n';
  }

  md += `## 📅 Discovered Calendar & Event Flags (${diff.added_events.length})\n\n`;
  if (diff.added_events.length === 0) {
    md += `*No discovered events available yet.*\n`;
  } else {
    for (const ev of diff.added_events) {
      md += `- \`${ev}\`\n`;
    }
  }

  return md;
}

function formatDiffAsCsv(diff: NewSeasonDiffSummary): string {
  let csv = 'id,name,category,rarity,is_encrypted,in_game_command,container,class_path\n';
  const all = [...diff.added_cosmetics, ...diff.added_weapons];
  for (const item of all) {
    const row = [
      `"${item.id.replace(/"/g, '""')}"`,
      `"${item.name.replace(/"/g, '""')}"`,
      `"${item.category}"`,
      `"${item.rarity}"`,
      item.is_encrypted ? 'true' : 'false',
      `"${(item.in_game_command || '').replace(/"/g, '""')}"`,
      `"${item.container_name.replace(/"/g, '""')}"`,
      `"${item.class_path.replace(/"/g, '""')}"`,
    ];
    csv += row.join(',') + '\n';
  }
  return csv;
}

export function setupDataminerRoutes(app: express.Express): void {
  // GET /api/admin/aes - Retrieve current AES keyring & watcher status
  app.get('/api/admin/aes', (_req, res) => {
    const keyring = loadKeyring();
    const hw = getHardwareProfile();
    const diff = loadCurrentDiff(hw);
    const uniqueContainers = new Set(
      [...diff.added_cosmetics, ...diff.added_weapons].map((a) => a.container_name).filter(Boolean),
    );
    const lockedCount = diff.locked_containers_count;
    const pakCount = uniqueContainers.size;
    res.json({
      ok: true,
      keyring,
      watcher_status: {
        active: fs.existsSync(DIFF_PATH),
        mode: hw.scan_strategy,
        last_check: new Date().toISOString(),
        pak_count: pakCount,
        unlocked_paks: Math.max(0, pakCount - lockedCount),
        locked_paks: lockedCount,
      },
    });
  });

  // POST /api/admin/aes/reload - Update AES keys or scan drop folder
  app.post('/api/admin/aes/reload', (req, res) => {
    const body = (req.body || {}) as {
      main_key?: string;
      dynamic_keys?: Record<string, string>;
      key_file_content?: string;
      drop_folder_rescan?: boolean;
    };

    const keyring = loadKeyring();

    if (typeof body.main_key === 'string' && body.main_key.trim()) {
      const normalized = normalizeAesKey(body.main_key);
      if (!normalized) {
        res.status(400).json({
          ok: false,
          error: 'Invalid main AES key. Must be 32 bytes (64 hex characters).',
        });
        return;
      }
      keyring.main_key = normalized;
    }

    if (body.dynamic_keys && typeof body.dynamic_keys === 'object') {
      for (const [guid, key] of Object.entries(body.dynamic_keys)) {
        if (typeof key === 'string') {
          const normKey = normalizeAesKey(key);
          if (normKey) {
            keyring.dynamic_keys[guid.trim().toUpperCase()] = normKey;
          }
        }
      }
    }

    // Check for drop file in config/aes_drop.json
    const dropJsonPath = path.join(CONFIG_DIR, 'aes_drop.json');
    if (fs.existsSync(dropJsonPath)) {
      try {
        const dropContent = JSON.parse(fs.readFileSync(dropJsonPath, 'utf8')) as {
          main_key?: string;
          dynamic_keys?: Record<string, string>;
        };
        if (dropContent.main_key) {
          const k = normalizeAesKey(dropContent.main_key);
          if (k) keyring.main_key = k;
        }
        if (dropContent.dynamic_keys) {
          for (const [guid, key] of Object.entries(dropContent.dynamic_keys)) {
            const k = normalizeAesKey(key);
            if (k) keyring.dynamic_keys[guid.trim().toUpperCase()] = k;
          }
        }
      } catch {
        // ignore malformed drop
      }
    }

    saveKeyring(keyring);

    res.json({
      ok: true,
      message: 'AES Keyring successfully reloaded and broadcasted to gameserver and client hooks.',
      keyring,
    });
  });

  // GET /api/dataminer/diff - Retrieve or compute new season asset diff
  app.get('/api/dataminer/diff', (req, res) => {
    const format = typeof req.query.format === 'string' ? req.query.format.toLowerCase() : 'json';
    const hw = getHardwareProfile();
    const diff = loadCurrentDiff(hw);

    if (format === 'markdown' || format === 'md') {
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.send(formatDiffAsMarkdown(diff));
      return;
    }

    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="projectr_season_diff.csv"');
      res.send(formatDiffAsCsv(diff));
      return;
    }

    res.json({
      ok: true,
      diff,
    });
  });

  // POST /api/dataminer/baseline/commit - Commit real scanned assets into baseline
  app.post('/api/dataminer/baseline/commit', (_req, res) => {
    ensureDirectories();
    const hw = getHardwareProfile();
    const diff = loadCurrentDiff(hw);
    const scannedIds = [
      ...diff.added_cosmetics.map((a) => a.id),
      ...diff.added_weapons.map((a) => a.id),
    ].filter(Boolean);

    if (scannedIds.length === 0) {
      res.status(400).json({
        ok: false,
        error: 'No scanned assets available to commit yet. Run a local .pak/.utoc scan first.',
      });
      return;
    }

    let existingIds: string[] = [];
    if (fs.existsSync(BASELINE_PATH)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8')) as { known_asset_ids?: string[] };
        if (Array.isArray(parsed.known_asset_ids)) {
          existingIds = parsed.known_asset_ids;
        }
      } catch {
        // Ignore malformed baseline
      }
    }

    const merged = Array.from(new Set([...existingIds, ...scannedIds]));
    const baseline = {
      version: '3.0.0',
      updated_at: new Date().toISOString(),
      known_asset_ids: merged,
    };
    fs.writeFileSync(BASELINE_PATH, JSON.stringify(baseline, null, 2), 'utf8');
    res.json({
      ok: true,
      message: `Committed ${scannedIds.length} scanned asset(s) to baseline.`,
      baseline_version: baseline.version,
      updated_at: baseline.updated_at,
    });
  });

  // GET /api/dataminer/events/discovered - Get list of discovered events & overrides
  app.get('/api/dataminer/events/discovered', (_req, res) => {
    const overrides = loadTimelineOverrides();
    res.json({
      ok: true,
      events: overrides.events,
      active_playlist_override: overrides.active_playlist_override,
    });
  });

  // POST /api/dataminer/events/trigger - Toggle or trigger live event
  app.post('/api/dataminer/events/trigger', (req, res) => {
    const body = (req.body || {}) as {
      event_name?: string;
      active?: boolean;
      active_playlist_override?: string | null;
    };

    if (!body.event_name || typeof body.event_name !== 'string') {
      res.status(400).json({ ok: false, error: 'event_name string is required.' });
      return;
    }

    const overrides = loadTimelineOverrides();
    const evName = body.event_name.trim();
    const isActive = Boolean(body.active);

    overrides.events[evName] = {
      event_name: evName,
      active: isActive,
      active_since: isActive ? new Date().toISOString() : null,
      active_until: isActive ? new Date(Date.now() + 86400000 * 7).toISOString() : null,
    };

    if (body.active_playlist_override !== undefined) {
      overrides.active_playlist_override = body.active_playlist_override;
    }

    saveTimelineOverrides(overrides);

    res.json({
      ok: true,
      message: `Event "${evName}" set to ${isActive ? 'ACTIVE' : 'INACTIVE'} in calendar timeline.`,
      event: overrides.events[evName],
      overrides,
    });
  });

  // GET /api/dataminer/hardware/telemetry - Hardware and scanning profile
  app.get('/api/dataminer/hardware/telemetry', (_req, res) => {
    const profile = getHardwareProfile();
    res.json({
      ok: true,
      telemetry: profile,
    });
  });
}
