import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Check,
  ChevronLeft,
  ChevronRight,
  Lock,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react';
import {
  AppleCategoryPills,
  AppleDetailSheet,
  AppleSegmentedControl,
  rarityDotHex,
  type DetailRow,
} from './AppleUiPrimitives';

type StatusTab =
  | 'ALL'
  | 'UNRELEASED_DECRYPTED'
  | 'TBD_PLACEHOLDER'
  | 'DEV_NPC_BOSS_ONLY'
  | 'SCRAPPED_REMOVED';

interface VariantOption {
  channel: string;
  tag: string;
  name: string;
  imageUrl?: string | null;
}

interface UnreleasedItem {
  templateId: string;
  id: string;
  backendType: string;
  category: string;
  name: string;
  hasDisplayName: boolean;
  description: string;
  rarity: string;
  series: string | null;
  releaseStatus: string;
  classificationReason: string;
  source: string;
  iconUrl: string | null;
  fallbackIconUrl: string | null;
  hasIcon: boolean;
  seasonNum: number;
  chapterEra: string;
  chapterEraLabel: string;
  firstSeenBuild: string;
  lastSeenBuild: string;
  addedDate: string | null;
  introductionText: string;
  styleCount: number;
  hasVariants: boolean;
  variants: VariantOption[];
  gameplayTags: string[];
  rawMetadata: Record<string, unknown>;
}

interface UnreleasedSummary {
  totalRawItems: number;
  latestPatchAdditions: number;
  latestBuildVersion: string;
  statusCounts: Record<string, number>;
  categoryCounts: Record<string, number>;
  eraCounts: Record<string, number>;
  withIconCount: number;
  withVariantsCount: number;
  sandbox: {
    lockerMode: 'clean' | 'unreleased_all';
    isolatedFromCleanAll: boolean;
    profileRevision: number;
    equippedCount: number;
    lastSyncedAt: string;
    lastSyncSources: string[];
  };
}

const STATUS_BADGE_MAP: Record<string, { label: string; dot: string; bg: string; text: string }> = {
  UNRELEASED_ENCRYPTED: {
    label: 'Encrypted',
    dot: '#BF5AF2',
    bg: 'bg-[#BF5AF2]/15',
    text: 'text-[#D9A6FF]',
  },
  UNRELEASED_DECRYPTED: {
    label: 'Decrypted',
    dot: '#0A84FF',
    bg: 'bg-[#0A84FF]/15',
    text: 'text-[#6BB6FF]',
  },
  TBD_PLACEHOLDER: {
    label: 'TBD / Test',
    dot: '#FFD60A',
    bg: 'bg-[#FFD60A]/15',
    text: 'text-[#FFE257]',
  },
  DEV_NPC_BOSS_ONLY: {
    label: 'NPC / Boss',
    dot: '#FF9F0A',
    bg: 'bg-[#FF9F0A]/15',
    text: 'text-[#FFB84D]',
  },
  SCRAPPED_REMOVED: {
    label: 'Scrapped',
    dot: '#FF453A',
    bg: 'bg-[#FF453A]/15',
    text: 'text-[#FF8078]',
  },
};

const ERA_OPTIONS = [
  { id: 'all', label: 'All Eras' },
  { id: 'OT_CERT', label: 'OT / Cert' },
  { id: 'CH1', label: 'Ch1' },
  { id: 'CH2', label: 'Ch2' },
  { id: 'CH3', label: 'Ch3' },
  { id: 'CH4', label: 'Ch4' },
  { id: 'CH5', label: 'Ch5' },
  { id: 'CH6', label: 'Ch6' },
  { id: 'CH7', label: 'Ch7' },
  { id: 'CH8_INF', label: 'Ch8 / Infinite' },
];

export function UnreleasedArchivePanel() {
  const [summary, setSummary] = useState<UnreleasedSummary | null>(null);
  const [items, setItems] = useState<UnreleasedItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);

  const [statusTab, setStatusTab] = useState<StatusTab>('ALL');
  const [category, setCategory] = useState<string>('all');
  const [chapterEra, setChapterEra] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');

  const [selectedItem, setSelectedItem] = useState<UnreleasedItem | null>(null);
  const [selectedVariantTag, setSelectedVariantTag] = useState<string | null>(null);
  const [equipNotice, setEquipNotice] = useState<string | null>(null);
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});
  const [togglingMode, setTogglingMode] = useState(false);
  const [equipping, setEquipping] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchQuery.trim());
      setPage(1);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const fetchSummary = useCallback(async () => {
    try {
      const resp = await fetch('/api/catalog/unreleased/summary');
      if (resp.ok) {
        const data = (await resp.json()) as UnreleasedSummary & { ok: boolean };
        setSummary(data);
      }
    } catch {
      // Non-fatal
    }
  }, []);

  const fetchItems = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (statusTab !== 'ALL') params.set('status', statusTab);
      if (category !== 'all') params.set('category', category);
      if (chapterEra !== 'all') params.set('chapter_era', chapterEra);
      if (debouncedQuery) params.set('q', debouncedQuery);
      params.set('page', String(page));
      params.set('limit', '36');

      const resp = await fetch(`/api/catalog/unreleased?${params.toString()}`);
      if (resp.ok) {
        const data = (await resp.json()) as {
          items: UnreleasedItem[];
          total: number;
          page: number;
          totalPages: number;
        };
        setItems(data.items || []);
        setTotal(data.total || 0);
        setTotalPages(data.totalPages || 1);
      }
    } finally {
      setLoading(false);
    }
  }, [statusTab, category, chapterEra, debouncedQuery, page]);

  useEffect(() => {
    void fetchSummary();
  }, [fetchSummary]);

  useEffect(() => {
    void fetchItems();
  }, [fetchItems]);

  const handleSync = async () => {
    setSyncing(true);
    try {
      const resp = await fetch('/api/catalog/unreleased/sync', { method: 'POST' });
      if (resp.ok) {
        const data = (await resp.json()) as UnreleasedSummary;
        setSummary(data);
        await fetchItems();
      }
    } finally {
      setSyncing(false);
    }
  };

  const handleToggleSandboxMode = async () => {
    if (!summary) return;
    setTogglingMode(true);
    try {
      const nextMode = summary.sandbox.lockerMode === 'unreleased_all' ? 'clean' : 'unreleased_all';
      const resp = await fetch('/api/catalog/unreleased/sandbox-mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: nextMode }),
      });
      if (resp.ok) {
        await fetchSummary();
      }
    } finally {
      setTogglingMode(false);
    }
  };

  const handleEquipToSandbox = async () => {
    if (!selectedItem) return;
    setEquipping(true);
    setEquipNotice(null);
    try {
      const resp = await fetch('/api/catalog/unreleased/equip', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          templateId: selectedItem.templateId,
          variantTag: selectedVariantTag,
        }),
      });
      const json = (await resp.json()) as {
        ok?: boolean;
        slot?: string;
        xmppEvent?: { profileRevision: number; type: string };
        error?: string;
      };
      if (json.ok) {
        setEquipNotice(
          `Equipped to ${json.slot || 'Locker'} · XMPP #${json.xmppEvent?.profileRevision ?? 1}`,
        );
        await fetchSummary();
      } else {
        setEquipNotice(json.error || 'Could not equip item.');
      }
    } finally {
      setEquipping(false);
    }
  };

  const categoryPills = useMemo(() => {
    const entries = Object.entries(summary?.categoryCounts || {})
      .sort((a, b) => b[1] - a[1])
      .map(([cat, count]) => ({ id: cat, label: cat, count }));
    return [{ id: 'all', label: 'All Types', count: summary?.totalRawItems || total }, ...entries];
  }, [summary, total]);

  const sandboxActive = summary?.sandbox.lockerMode === 'unreleased_all';

  const detailRows: DetailRow[] = selectedItem
    ? [
        {
          label: 'Status',
          value: STATUS_BADGE_MAP[selectedItem.releaseStatus]?.label || selectedItem.releaseStatus,
          dotColor: STATUS_BADGE_MAP[selectedItem.releaseStatus]?.dot || '#8E8E93',
        },
        { label: 'Template ID', value: selectedItem.templateId, mono: true },
        { label: 'Category', value: selectedItem.category },
        { label: 'Era', value: selectedItem.chapterEraLabel },
        { label: 'First Seen', value: selectedItem.firstSeenBuild, mono: true },
        { label: 'Last Seen', value: selectedItem.lastSeenBuild, mono: true },
        { label: 'Source', value: selectedItem.source },
        { label: 'Isolation', value: 'Sandbox Only (CleanAll Protected)' },
      ]
    : [];

  return (
    <div className="space-y-5 apple-fade-enter">
      {/* Header Card */}
      <div className="rounded-2xl bg-[#1C1C1E] border border-white/[0.08] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-[9px] bg-[#2C2C2E] flex items-center justify-center text-[#F5F5F7]">
              <Archive className="w-4 h-4" />
            </div>
            <h2 className="text-[19px] font-semibold tracking-[-0.02em] text-[#F5F5F7]">
              Unreleased &amp; TBD Archive
            </h2>
          </div>
          <p className="text-[13px] text-[#8E8E93]">
            Isolated sandbox archive of decrypted leaks, TBD placeholders, NPC/boss meshes, and scrapped assets.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={togglingMode}
            onClick={() => void handleToggleSandboxMode()}
            className={`h-9 px-3.5 rounded-xl border text-[13px] font-medium inline-flex items-center gap-2 transition-colors cursor-pointer ${
              sandboxActive
                ? 'bg-[#30D158]/15 border-[#30D158]/40 text-[#5BE37C]'
                : 'bg-[#2C2C2E] border-white/[0.08] text-[#F5F5F7] hover:bg-[#3A3A3C]'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            {sandboxActive ? 'Sandbox Mode: On' : 'Sandbox Mode: Off'}
          </button>

          <button
            type="button"
            disabled={syncing}
            onClick={() => void handleSync()}
            className="h-9 px-3.5 rounded-xl bg-[#2C2C2E] hover:bg-[#3A3A3C] border border-white/[0.08] text-[13px] font-medium text-[#F5F5F7] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            Sync
          </button>
        </div>
      </div>

      {/* Bento Summary Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <div className="rounded-2xl bg-[#1C1C1E] border border-white/[0.08] p-3.5">
          <div className="text-[11px] font-medium text-[#8E8E93]">Total Indexed</div>
          <div className="mt-1 text-[22px] font-semibold tabular-nums text-[#F5F5F7]">
            {(summary?.totalRawItems ?? 0).toLocaleString()}
          </div>
        </div>
        <div className="rounded-2xl bg-[#1C1C1E] border border-white/[0.08] p-3.5">
          <div className="text-[11px] font-medium text-[#8E8E93]">Decrypted Leaks</div>
          <div className="mt-1 text-[22px] font-semibold tabular-nums text-[#6BB6FF]">
            {(summary?.statusCounts.UNRELEASED_DECRYPTED ?? 0).toLocaleString()}
          </div>
        </div>
        <div className="rounded-2xl bg-[#1C1C1E] border border-white/[0.08] p-3.5">
          <div className="text-[11px] font-medium text-[#8E8E93]">TBD &amp; Test</div>
          <div className="mt-1 text-[22px] font-semibold tabular-nums text-[#FFE257]">
            {(summary?.statusCounts.TBD_PLACEHOLDER ?? 0).toLocaleString()}
          </div>
        </div>
        <div className="rounded-2xl bg-[#1C1C1E] border border-white/[0.08] p-3.5">
          <div className="text-[11px] font-medium text-[#8E8E93]">NPC / Boss / Cine</div>
          <div className="mt-1 text-[22px] font-semibold tabular-nums text-[#FFB84D]">
            {(summary?.statusCounts.DEV_NPC_BOSS_ONLY ?? 0).toLocaleString()}
          </div>
        </div>
        <div className="rounded-2xl bg-[#1C1C1E] border border-white/[0.08] p-3.5">
          <div className="text-[11px] font-medium text-[#8E8E93]">Scrapped</div>
          <div className="mt-1 text-[22px] font-semibold tabular-nums text-[#FF8078]">
            {(summary?.statusCounts.SCRAPPED_REMOVED ?? 0).toLocaleString()}
          </div>
        </div>
        <div className="rounded-2xl bg-[#1C1C1E] border border-white/[0.08] p-3.5">
          <div className="flex items-center gap-1 text-[11px] font-medium text-[#8E8E93]">
            <Lock className="w-3 h-3" />
            Latest Patch
          </div>
          <div className="mt-1 text-[22px] font-semibold tabular-nums text-[#F5F5F7]">
            {(summary?.latestPatchAdditions ?? 0).toLocaleString()}
          </div>
        </div>
      </div>

      {/* Segmented Status Control */}
      <div className="overflow-x-auto no-scrollbar">
        <AppleSegmentedControl<StatusTab>
          value={statusTab}
          onChange={(next) => {
            setStatusTab(next);
            setPage(1);
          }}
          options={[
            { id: 'ALL', label: 'All Unreleased' },
            { id: 'UNRELEASED_DECRYPTED', label: 'Decrypted' },
            { id: 'TBD_PLACEHOLDER', label: 'TBD & Test' },
            { id: 'DEV_NPC_BOSS_ONLY', label: 'NPC / Boss' },
            { id: 'SCRAPPED_REMOVED', label: 'Scrapped' },
          ]}
        />
      </div>

      {/* Search & Era Selector */}
      <div className="flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#8E8E93] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search name, templateId, NPC, TBD, or build…"
            className="w-full h-10 pl-10 pr-4 rounded-xl bg-[#1C1C1E] border border-white/[0.08] text-[13px] text-[#F5F5F7] placeholder-[#8E8E93] focus:outline-none focus:border-[#0A84FF]/60"
          />
        </div>

        <select
          value={chapterEra}
          onChange={(e) => {
            setChapterEra(e.target.value);
            setPage(1);
          }}
          aria-label="Filter by era"
          className="h-10 px-3.5 rounded-xl bg-[#1C1C1E] border border-white/[0.08] text-[13px] font-medium text-[#F5F5F7] focus:outline-none focus:border-[#0A84FF]/60 cursor-pointer"
        >
          {ERA_OPTIONS.map((era) => (
            <option key={era.id} value={era.id} className="bg-[#1C1C1E] text-[#F5F5F7]">
              {era.label}
            </option>
          ))}
        </select>
      </div>

      {/* Category Pills */}
      <AppleCategoryPills
        items={categoryPills}
        activeId={category}
        onSelect={(next) => {
          setCategory(next);
          setPage(1);
        }}
      />

      {/* Item Grid */}
      {loading ? (
        <div className="grid grid-cols-3 md:grid-cols-6 gap-2.5">
          {Array.from({ length: 12 }).map((_, idx) => (
            <div
              key={idx}
              className="aspect-[4/5] rounded-xl bg-[#1C1C1E] border border-white/[0.06] animate-pulse"
            />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl bg-[#1C1C1E] border border-white/[0.08] py-16 text-center">
          <Archive className="w-8 h-8 mx-auto text-[#8E8E93]/60 mb-2" />
          <div className="text-[15px] font-medium text-[#F5F5F7]">No matching archive items</div>
          <p className="mt-1 text-[13px] text-[#8E8E93]">Try clearing your search or switching status bucket.</p>
        </div>
      ) : (
        <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2.5">
          {items.map((item) => {
            const imgSrc = item.iconUrl || item.fallbackIconUrl;
            const imgBroken = Boolean(brokenImages[item.templateId]);
            const badge = STATUS_BADGE_MAP[item.releaseStatus] || STATUS_BADGE_MAP.UNRELEASED_DECRYPTED;

            return (
              <button
                key={item.templateId}
                type="button"
                onClick={() => {
                  setSelectedItem(item);
                  setSelectedVariantTag(item.variants[0]?.tag || null);
                  setEquipNotice(null);
                }}
                className="group w-full text-left rounded-xl bg-[#1C1C1E] border border-white/[0.08] hover:border-white/[0.18] hover:bg-[#232326] p-2 transition-all duration-200 cursor-pointer flex flex-col gap-2"
              >
                <div className="pr-pedestal relative aspect-square w-full rounded-lg flex items-center justify-center overflow-hidden p-1.5">
                  {imgSrc && !imgBroken ? (
                    <img
                      src={imgSrc}
                      alt={item.name}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      onError={() =>
                        setBrokenImages((prev) => ({ ...prev, [item.templateId]: true }))
                      }
                      className="w-full h-full object-contain transition-transform duration-200 group-hover:scale-[1.04]"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center text-center px-1.5">
                      <span className="text-[10px] font-mono text-[#8E8E93] break-all line-clamp-3 leading-tight">
                        {item.id}
                      </span>
                    </div>
                  )}

                  <span
                    className={`absolute top-1.5 left-1.5 w-[7px] h-[7px] rounded-full ring-2 ring-[#0B0B0D]/80`}
                    style={{ backgroundColor: badge.dot }}
                    title={badge.label}
                  />
                </div>

                <div className="min-w-0 px-0.5">
                  <div className="text-[12px] font-medium leading-tight text-[#F5F5F7] truncate">
                    {item.name}
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-1 text-[10px] text-[#8E8E93] tabular-nums">
                    <span className="inline-flex items-center gap-1 truncate">
                      <span
                        className="w-[5px] h-[5px] rounded-full shrink-0"
                        style={{ backgroundColor: rarityDotHex(item.rarity) }}
                      />
                      <span className="truncate">{item.chapterEraLabel}</span>
                    </span>
                    <span className="shrink-0 opacity-80">{item.firstSeenBuild}</span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 ? (
        <div className="flex items-center justify-between pt-2">
          <div className="text-[12px] text-[#8E8E93] tabular-nums">
            Page {page} of {totalPages} · {total.toLocaleString()} entries
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="h-9 px-3 rounded-xl bg-[#1C1C1E] border border-white/[0.08] text-[13px] text-[#F5F5F7] disabled:opacity-35 inline-flex items-center gap-1 cursor-pointer disabled:cursor-default hover:bg-[#2C2C2E]"
            >
              <ChevronLeft className="w-4 h-4" />
              Prev
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="h-9 px-3 rounded-xl bg-[#1C1C1E] border border-white/[0.08] text-[13px] text-[#F5F5F7] disabled:opacity-35 inline-flex items-center gap-1 cursor-pointer disabled:cursor-default hover:bg-[#2C2C2E]"
            >
              Next
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      ) : null}

      {/* Detail Inspector Sheet */}
      <AppleDetailSheet
        open={Boolean(selectedItem)}
        onClose={() => {
          setSelectedItem(null);
          setEquipNotice(null);
        }}
        title={selectedItem?.name || ''}
        subtitle={
          selectedItem
            ? `${STATUS_BADGE_MAP[selectedItem.releaseStatus]?.label || selectedItem.releaseStatus} · ${selectedItem.chapterEraLabel}`
            : undefined
        }
        rarity={selectedItem?.rarity || 'common'}
        iconUrl={selectedItem ? selectedItem.iconUrl || selectedItem.fallbackIconUrl : null}
        iconFallback="archive"
        rows={detailRows}
        primaryActionLabel={equipping ? 'Equipping…' : 'Equip to Sandbox Locker'}
        onPrimaryAction={() => void handleEquipToSandbox()}
        copyJsonPayload={selectedItem?.rawMetadata}
        extraSection={
          selectedItem ? (
            <div className="space-y-3">
              {selectedItem.variants.length > 0 ? (
                <div className="space-y-2">
                  <div className="text-[12px] font-medium text-[#8E8E93]">Variant Styles</div>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedItem.variants.map((v) => {
                      const active = selectedVariantTag === v.tag;
                      return (
                        <button
                          key={`${v.channel}-${v.tag}`}
                          type="button"
                          onClick={() => setSelectedVariantTag(v.tag)}
                          className={`h-8 px-3 rounded-lg text-[12px] font-medium border transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#0A84FF] border-[#0A84FF] text-white'
                              : 'bg-[#2C2C2E] border-white/[0.08] text-[#E5E5EA] hover:bg-[#3A3A3C]'
                          }`}
                        >
                          {v.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {equipNotice ? (
                <div className="rounded-xl bg-[#30D158]/15 border border-[#30D158]/30 px-3.5 py-2.5 text-[12px] font-medium text-[#5BE37C] flex items-center gap-2">
                  <Check className="w-4 h-4 shrink-0" />
                  <span>{equipNotice}</span>
                </div>
              ) : null}
            </div>
          ) : null
        }
      />
    </div>
  );
}
